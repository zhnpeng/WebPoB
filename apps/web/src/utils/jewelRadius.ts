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
 * `Modules/Data.lua jewelRadii`, accounting for legacy (<= 3.15, Small=800) vs 3.16+ (Small=960) scales.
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
  const trimmedName = item.name.trim();
  const isTohName =
    /^Thread of Hope$/i.test(trimmedName) ||
    trimmedName === '希望之线' ||
    trimmedName === '希望之線' ||
    item.nameZh === '希望之线' ||
    item.nameZh === '希望之線';
  const rawLines = [...getCleanItemModLines(item), stripItemModTags(item.rawText ?? '')].filter(Boolean);
  const rawJoined = rawLines.join('\n');
  const lines = rawLines.map(line => normalizeStatLineToEn(line)).join('\n');
  const hasZhRingLine = /(?:仅影响|僅影響|只影响|只影響).*(?:圆环|圓環|环形|環形|环|環)|(?:小环|中环|大环|极大环|巨环|小環|中環|大環|極大環|巨環)/.test(rawJoined);
  if (!isTohName && !/Only affects Passives in .*\bRing\b/i.test(lines) && !hasZhRingLine) {
    return null;
  }
  const match = lines.match(
    /(?:Radius\s*:\s*|Only affects Passives in (?:a\s+)?|\b)(Small|Medium|Large|Very Large|Massive)(?:\s+Ring|\s+Radius)\b/i,
  );
  if (match) {
    const canonical = POE1_THREAD_OF_HOPE_RING_SIZES.find(
      size => size.toLowerCase() === match[1]!.toLowerCase(),
    );
    if (canonical) return canonical;
  }
  // Consistent 5-tier CN/TW ring size mapping matching official PoE translations & UI labels:
  // Massive = 巨环/巨大/巨型/超大; Very Large = 极大环/极大/非常大/特大; Large = 大环/大型/大范围; Medium = 中环/中型/中范围; Small = 小环/小型/小范围.
  if (/巨环|巨環|巨大|巨型|超大/.test(rawJoined)) return 'Massive';
  if (/极大|極大|非常大|特大/.test(rawJoined)) return 'Very Large';
  if (/大(?:型|范围|範圍|环|環)/.test(rawJoined)) return 'Large';
  if (/中(?:型|范围|範圍|环|環)/.test(rawJoined)) return 'Medium';
  if (/小(?:型|范围|範圍|环|環)/.test(rawJoined)) return 'Small';
  return null;
}

export interface JewelRadiusSpec {
  centerX: number;
  centerY: number;
  outerRadius: number;
  innerRadius?: number;
  color: string;
  timelessTheme?: 'abyss' | 'kalguur' | 'legion';
  label: string;
  affectedNodeIds: number[];
}

const radiusSpecCache = new WeakMap<PassiveTreeData, WeakMap<Item, Map<string, JewelRadiusSpec | null>>>();

/** World-space geometry; pass the socket for ordinary jewels, while remote jewels resolve their own center. */
export function resolveJewelRadiusSpec(item: Item, game: GameId, tree: PassiveTreeData,
  socket?: Pick<PassiveNode, 'x' | 'y'> & { id?: number }, allocatedNodeIds?: ReadonlySet<number>): JewelRadiusSpec | null {
  const hasBaryanic = game === 'poe2' && Boolean(allocatedNodeIds?.has(36891));
  const cacheKey = `${game}\0${tree.version ?? ''}\0${item.name}\0${item.nameZh ?? ''}\0${item.baseName}\0${item.rarity}\0${item.implicits.join('\n')}\0${item.explicits.join('\n')}\0${item.rawText ?? ''}\0${socket?.id ?? `${socket?.x ?? ''},${socket?.y ?? ''}`}\0${hasBaryanic ? 1 : 0}`;
  let byItem = radiusSpecCache.get(tree);
  if (!byItem) {
    byItem = new WeakMap();
    radiusSpecCache.set(tree, byItem);
  }
  let byKey = byItem.get(item);
  if (!byKey) {
    byKey = new Map();
    byItem.set(item, byKey);
  }
  if (byKey.has(cacheKey)) return byKey.get(cacheKey)!;
  const computed = computeJewelRadiusSpec(item, game, tree, socket, hasBaryanic);
  byKey.set(cacheKey, computed);
  return computed;
}

function computeJewelRadiusSpec(item: Item, game: GameId, tree: PassiveTreeData,
  socket: (Pick<PassiveNode, 'x' | 'y'> & { id?: number }) | undefined, hasBaryanic: boolean): JewelRadiusSpec | null {
  if (game === 'poe2' && socket?.id !== undefined && (socket.id === 11184 || socket.id === 17788 || socket.id === 3367)) {
    return null;
  }
  const lines = [...getCleanItemModLines(item), stripItemModTags(item.rawText ?? '')]
    .filter(Boolean)
    .map(line => normalizeStatLineToEn(line)).join('\n');
  const identity = [item.name, item.nameZh, item.baseName].filter(Boolean).join(' ');
  const fallbackSmall = game === 'poe2' && /From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有|Against the Darkness|抗衡黑暗|Time-Lost|失落的|时迭|時迭/i.test(identity);
  const cjkRadius = lines.match(/(?:影响范围|影響範圍|范围|範圍)\s*[:：]\s*(极大型|極大型|非常大型|极大|極大|非常大|巨型|巨大|小型|小|中型|中|大型|大)(?![\u4e00-\u9fff]*[圈环環])/);
  const poe2Bounds = game === 'poe2' ? getPoe2JewelRadiusBounds(item, tree.version) : null;
  const timeless = /^(英雄悲剧|英雄悲劇|英雄的悲歌|不朽恨意|不朽之恨|Lethal Pride|Brutal Restraint|Militant Faith|Elegant Hubris|Glorious Vanity|Heroic Tragedy|Undying Hate)$/i.test(item.name);
  if (!poe2Bounds?.inner && !fallbackSmall && !cjkRadius && !timeless && !/radius|\bRing\b/i.test(lines) && !/Time-Lost|Against the Darkness|Intuitive Leap|Lioneye's Fall|Energy From Within|Unnatural Instinct/i.test(`${item.name} ${item.baseName}`)) return null;
  const remote = lines.match(/(?:Passive Skills|Passives) in Radius of (.+?) can be Allocated without/i);
  const center = remote ? Object.values(tree.nodes).find(node => node.kind === 'keystone' &&
    [node.name.en, node.name.zh, node.name.zhTw].some(name => name?.toLowerCase() === remote[1]!.trim().toLowerCase())) : socket;
  if (!center) return null;
  const hasRadiusUpgrade = /Upgrades Radius to|将范围升级为|將範圍升級為/i.test(lines);
  const cjkLabelMap: Record<string, ReturnType<typeof resolveJewelRadiusLabel>> = {
    小: 'Small', 小型: 'Small',
    中: 'Medium', 中型: 'Medium',
    大: 'Large', 大型: 'Large',
    极大: 'Very Large', 極大: 'Very Large', 非常大: 'Very Large',
    极大型: 'Very Large', 極大型: 'Very Large', 非常大型: 'Very Large',
    巨型: 'Massive', 巨大: 'Massive',
  };
  let label = !hasRadiusUpgrade && cjkRadius
    ? cjkLabelMap[cjkRadius[1]!]!
    : fallbackSmall && !hasRadiusUpgrade && !/Radius\s*:/i.test(lines)
      ? 'Small'
      : resolveJewelRadiusLabel(item, game);
  const explicitLabel = lines.match(/(?:^|\n)Radius\s*:\s*(Small|Medium|Large|Very Large|Massive)(?:\n|$)/i);
  if (explicitLabel && !hasRadiusUpgrade) label = ['Small', 'Medium', 'Large', 'Very Large', 'Massive'].find(value => value.toLowerCase() === explicitLabel[1]!.toLowerCase()) as ReturnType<typeof resolveJewelRadiusLabel>;
  // Upstream PoB 2 Data/Uniques/jewel.lua:96-108 fixes PoE 2 Heroic Tragedy & Undying Hate to Very Large (0_5: 1800px / 1_0: 1260px),
  // healing historical Workshop items that stamped `Radius: Large`; PoE 1 Heroic Tragedy uses Large (1800px).
  if (game === 'poe2' && (/^(?:Heroic Tragedy|Undying Hate|英雄悲剧|英雄悲劇|英雄的悲歌|不朽恨意|不朽之恨)$/i.test(item.name.trim()) ||
      /(?:Remembrancing \d+ songworthy deeds|Glorifying the defilement of \d+ souls|Honouring \d+ souls desecrated)/i.test(lines))) {
    label = 'Very Large';
  } else if (item.name === 'Heroic Tragedy' && !/Radius\s*:/i.test(lines)) {
    label = 'Large';
  }
  let outerRadius = getJewelRadiusPx(label, game, tree.version);
  let innerRadius = 0;
  if (game === 'poe2') {
    const bounds = poe2Bounds!;
    if (bounds.inner > 0 || /\bRing\b/i.test(lines)) { innerRadius = bounds.inner; outerRadius = bounds.outer; }
  } else {
    // Official PoB Modules/Data.lua jewelRadii; Thread of Hope uses annuli, not the ordinary discs.
    const parsedRingSize = parsePoe1ThreadOfHopeRingSize(item);
    if (parsedRingSize) {
      const bounds = getPoe1ThreadOfHopeRingBounds(parsedRingSize, tree.version);
      innerRadius = bounds.inner;
      outerRadius = bounds.outer;
    }
  }
  // Baryanic Leylines applies only to non-unique Time-Lost jewels.
  if (game === 'poe2' && item.rarity !== 'UNIQUE' && /Time-Lost|失落的|时迭|時迭/i.test(identity) && hasBaryanic) outerRadius *= 1.4;
  const affectedNodeIds = Object.values(tree.nodes).filter(node => {
    if (remote && 'id' in center && node.id === center.id) return false;
    if (node.isClassOptionShadow || node.ascendancyId || !['small', 'notable', 'keystone'].includes(node.kind)) return false;
    const distance = Math.hypot(node.x - center.x, node.y - center.y);
    return distance >= innerRadius && distance <= outerRadius;
  }).map(node => node.id);
  const isPoe2UndyingHate = game === 'poe2' && (
    /^(?:Undying Hate|不朽恨意|不朽之恨)$/i.test(item.name.trim()) ||
    /^(?:Undying Hate|不朽恨意|不朽之恨)$/i.test((item.nameZh ?? '').trim()) ||
    /(?:Glorifying the defilement of \d+ souls|Honouring \d+ souls desecrated|Conquered by the Abyss)/i.test(lines)
  );
  const isPoe2HeroicTragedy = game === 'poe2' && !isPoe2UndyingHate && (
    /^(?:Heroic Tragedy|英雄悲剧|英雄悲劇|英雄的悲歌|英勇悲剧|英勇的悲劇)$/i.test(item.name.trim()) ||
    /^(?:Heroic Tragedy|英雄悲剧|英雄悲劇|英雄的悲歌|英勇悲剧|英勇的悲劇)$/i.test((item.nameZh ?? '').trim()) ||
    /(?:Remembrancing \d+ songworthy deeds|Conquered by the Kalguur)/i.test(lines)
  );
  const timelessTheme: JewelRadiusSpec['timelessTheme'] = isPoe2UndyingHate
    ? 'abyss'
    : isPoe2HeroicTragedy
      ? 'kalguur'
      : timeless
        ? 'legion'
        : undefined;
  const color = timelessTheme === 'abyss'
    ? '#a3e635'
    : timelessTheme === 'kalguur'
      ? '#38bdf8'
      : timeless
        ? '#c084fc'
        : remote
          ? '#67e8f9'
          : '#fbbf24';
  return { centerX: center.x, centerY: center.y, outerRadius, ...(innerRadius ? { innerRadius } : {}),
    color, ...(timelessTheme ? { timelessTheme } : {}), label: item.name, affectedNodeIds };
}
