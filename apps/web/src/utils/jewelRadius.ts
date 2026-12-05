import { getCleanItemModLines, stripItemModTags, type GameId, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, getPoe2JewelRadiusBounds, resolveJewelRadiusLabel } from '@webpob/calc';
import { normalizeStatLineToEn } from '@webpob/i18n';

export type Poe1ThreadOfHopeRingSize = 'Small' | 'Medium' | 'Large' | 'Very Large' | 'Massive';

export const POE1_THREAD_OF_HOPE_RING_SIZES: readonly Poe1ThreadOfHopeRingSize[] = [
  'Small',
  'Medium',
  'Large',
  'Very Large',
  'Massive',
];

/**
 * Authoritative PoE 1 Thread of Hope annulus inner/outer radii (world px) from official PoB
 * `Modules/Data.lua jewelRadii`, accounting for legacy (Small=800) vs 3.24+ (Small=960) scales.
 */
export function getPoe1ThreadOfHopeRingBounds(
  size: Poe1ThreadOfHopeRingSize,
  treeVersion?: string,
): { inner: number; outer: number } {
  const index = Math.max(0, POE1_THREAD_OF_HOPE_RING_SIZES.indexOf(size));
  const legacy = getJewelRadiusPx('Small', 'poe1', treeVersion) === 800;
  const table: ReadonlyArray<readonly [number, number]> = legacy
    ? [[850, 1100], [1150, 1400], [1450, 1700], [1750, 2000], [1750, 2000]]
    : [[960, 1320], [1320, 1680], [1680, 2040], [2040, 2400], [2400, 2880]];
  const [inner, outer] = table[index]!;
  return { inner, outer };
}

/**
 * Extracts the PoE 1 Thread of Hope ring size from an item's mod lines / rawText.
 * Returns `null` when the item is not a Thread of Hope or has no recognizable ring size.
 */
export function parsePoe1ThreadOfHopeRingSize(item: Item): Poe1ThreadOfHopeRingSize | null {
  const isTohName =
    /^Thread of Hope$/i.test(item.name.trim()) ||
    item.nameZh === '希望之线' ||
    item.nameZh === '希望之線';
  const rawLines = [...getCleanItemModLines(item), stripItemModTags(item.rawText ?? '')].filter(Boolean);
  const rawJoined = rawLines.join('\n');
  const lines = rawLines.map(line => normalizeStatLineToEn(line)).join('\n');
  const hasZhRingLine = /(?:仅影响|僅影響|只影响|只影響).*(?:圆环|圓環|环形|環形)/.test(rawJoined);
  if (!isTohName && !/Only affects Passives in .*\bRing\b/i.test(lines) && !hasZhRingLine) {
    return null;
  }
  const match = lines.match(
    /(?:Radius\s*:\s*|Only affects Passives in (?:a\s+)?)(Small|Medium|Large|Very Large|Massive)(?:\s+Ring|\s+Radius)?/i,
  );
  if (match) {
    const canonical = POE1_THREAD_OF_HOPE_RING_SIZES.find(
      size => size.toLowerCase() === match[1]!.toLowerCase(),
    );
    if (canonical) return canonical;
  }
  if (/巨大|巨型|超大|極大|极大/.test(rawJoined)) return 'Massive';
  if (/非常大|特大/.test(rawJoined)) return 'Very Large';
  if (/大(?:型|范围|範圍)/.test(rawJoined)) return 'Large';
  if (/中(?:型|范围|範圍)/.test(rawJoined)) return 'Medium';
  if (/小(?:型|范围|範圍)/.test(rawJoined)) return 'Small';
  return isTohName ? 'Large' : null;
}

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
      const size = POE1_THREAD_OF_HOPE_RING_SIZES.find(value => value.toLowerCase() === ring[1]!.toLowerCase()) ?? 'Large';
      const bounds = getPoe1ThreadOfHopeRingBounds(size, tree.version);
      innerRadius = bounds.inner;
      outerRadius = bounds.outer;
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
