import { getCleanItemModLines, stripItemModTags, type GameId, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, getPoe2JewelRadiusBounds, resolveJewelRadiusLabel } from '@webpob/calc';
import { normalizeStatLineToEn } from '@webpob/i18n';

export interface JewelRadiusSpec {
  centerX: number;
  centerY: number;
  outerRadius: number;
  innerRadius?: number;
  color: string;
  label: string;
  affectedNodeIds: number[];
}

/** World-space geometry; pass the socket for ordinary jewels, while remote jewels resolve their own center. */
export function resolveJewelRadiusSpec(item: Item, game: GameId, tree: PassiveTreeData,
  socket?: Pick<PassiveNode, 'x' | 'y'>): JewelRadiusSpec | null {
  const lines = [...getCleanItemModLines(item), stripItemModTags(item.rawText ?? '')]
    .filter(Boolean)
    .map(line => normalizeStatLineToEn(line)).join('\n');
  const timeless = /^(Lethal Pride|Brutal Restraint|Militant Faith|Elegant Hubris|Glorious Vanity|Heroic Tragedy|Undying Hate)$/i.test(item.name);
  if (!timeless && !/radius|\bRing\b/i.test(lines) && !/Time-Lost|Against the Darkness|Intuitive Leap|Lioneye's Fall|Energy From Within|Unnatural Instinct/i.test(`${item.name} ${item.baseName}`)) return null;
  const remote = lines.match(/(?:Passive Skills|Passives) in Radius of (.+?) can be Allocated without/i);
  const center = remote ? Object.values(tree.nodes).find(node => node.kind === 'keystone' &&
    [node.name.en, node.name.zh, node.name.zhTw].some(name => name?.toLowerCase() === remote[1]!.trim().toLowerCase())) : socket;
  if (!center) return null;
  let label = resolveJewelRadiusLabel(item, game);
  // Upstream PoB 2 Data/Uniques/jewel.lua + WeGame jewel_data: PoE 2 Heroic Tragedy uses Very Large (1800px); PoE 1 uses Large (1800px).
  if (item.name === 'Heroic Tragedy' && !/Radius\s*:/i.test(lines)) {
    label = game === 'poe2' ? 'Very Large' : 'Large';
  }
  let outerRadius = getJewelRadiusPx(label, game, tree.version);
  let innerRadius = 0;
  if (game === 'poe2') {
    const bounds = getPoe2JewelRadiusBounds(item);
    if (/\bRing\b/i.test(lines)) { innerRadius = bounds.inner; outerRadius = bounds.outer; }
  } else {
    // Official PoB Modules/Data.lua jewelRadii; Thread of Hope uses annuli, not the ordinary discs.
    const ring = lines.match(/(?:Radius\s*:\s*|Only affects Passives in |Only affects Passives in a?\s*)(Small|Medium|Large|Very Large|Massive)(?:\s+Ring|\s+Radius)/i);
    if (ring && (item.name === 'Thread of Hope' || /\bRing\b/i.test(lines))) {
      const labels = ['Small', 'Medium', 'Large', 'Very Large', 'Massive'];
      const index = labels.findIndex(value => value.toLowerCase() === ring[1]!.toLowerCase());
      const legacy = getJewelRadiusPx('Small', game, tree.version) === 800;
      const bounds = (legacy ? [[850,1100],[1150,1400],[1450,1700],[1750,2000],[1750,2000]] :
        [[960,1320],[1320,1680],[1680,2040],[2040,2400],[2400,2880]])[index]!;
      [innerRadius, outerRadius] = bounds as [number, number];
    }
  }
  const affectedNodeIds = Object.values(tree.nodes).filter(node => {
    if (node.ascendancyId || !['small', 'notable', 'keystone'].includes(node.kind)) return false;
    const distance = Math.hypot(node.x - center.x, node.y - center.y);
    return distance >= innerRadius && distance <= outerRadius;
  }).map(node => node.id);
  return { centerX: center.x, centerY: center.y, outerRadius, ...(innerRadius ? { innerRadius } : {}),
    color: timeless ? '#c084fc' : remote ? '#67e8f9' : '#fbbf24', label: item.name, affectedNodeIds };
}
