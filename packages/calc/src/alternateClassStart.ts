import type { Build, GameId, Item, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';

export const POE2_SPLIT_PERSONALITY_VARIANTS = [
  {
    id: 'Warrior',
    en: 'Warrior',
    zh: '战士',
    zhTw: '戰士',
    explicit: "Can Allocate Passive Skills from the Warrior's starting point",
  },
  {
    id: 'Ranger',
    en: 'Ranger',
    zh: '游侠',
    zhTw: '遊俠',
    explicit: "Can Allocate Passive Skills from the Ranger's starting point",
  },
  {
    id: 'Sorceress',
    en: 'Sorceress',
    zh: '魔巫',
    zhTw: '女術者',
    explicit: "Can Allocate Passive Skills from the Sorceress's starting point",
  },
  {
    id: 'Mercenary',
    en: 'Mercenary',
    zh: '佣兵',
    zhTw: '傭兵',
    explicit: "Can Allocate Passive Skills from the Mercenary's starting point",
  },
  {
    id: 'Templar',
    en: 'Templar',
    zh: '圣堂武僧',
    zhTw: '聖堂僧侶',
    explicit: "Can Allocate Passive Skills from the Templar's starting point",
  },
  {
    id: 'Shadow',
    en: 'Shadow',
    zh: '暗影',
    zhTw: '暗影刺客',
    explicit: "Can Allocate Passive Skills from the Shadow's starting point",
  },
] as const;

export type Poe2SplitPersonalityClassId = (typeof POE2_SPLIT_PERSONALITY_VARIANTS)[number]['id'];

export interface ActiveAlternateClassStartGrant {
  /** Resolved start node ID on `tree` (e.g. 47175 for Warrior in PoE 2 0_5). */
  startNodeId: number;
  /** Canonical class key matched on `tree.classStartNodeIds` (e.g. 'Warrior', 'Sorceress', 'Shadow'). */
  className: string;
  /** Grant origin: 'passive' (e.g. Path of the Warrior / Scion Path of the *) or 'jewel' (PoE 2 Split Personality). */
  sourceKind: 'passive' | 'jewel';
  /** Source passive node ID or jewel socket node ID. */
  sourceNodeId: number;
  /** Jewel item ID when `sourceKind === 'jewel'`. */
  itemId?: string;
}

export interface AlternateClassStartResolveOptions {
  /**
   * Graph traversal mode:
   * - `0`: shared allocations only (`allocatedNodeIds`)
   * - `1`: shared + Weapon Set 1 (`allocatedNodeIds` + `weaponSet1NodeIds`)
   * - `2`: shared + Weapon Set 2 (`allocatedNodeIds` + `weaponSet2NodeIds`)
   * - `'all'` (default): union of shared + Weapon Set 1 + Weapon Set 2
   */
  mode?: 0 | 1 | 2 | 'all';
}

const CLASS_ALIAS_GROUPS: ReadonlyArray<readonly string[]> = [
  ['Warrior', 'Marauder'],
  ['Ranger', 'Huntress'],
  ['Sorceress', 'Witch'],
  ['Mercenary', 'Duelist'],
  ['Templar', 'Druid'],
  ['Shadow', 'Monk'],
  ['Scion'],
];

const ALTERNATE_START_LINE_RE =
  /^Can Allocate (?:Passive Skills|Passives) from (?:the )?(.+?)(?:'s)? starting point$/i;

export function parseAlternateClassStartLine(line: string): string | null {
  const cleaned = normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, '').trim()).trim();
  const match = cleaned.match(ALTERNATE_START_LINE_RE);
  return match ? match[1]!.trim() : null;
}

export function resolveClassStartNodeIdByAlias(
  tree: PassiveTreeData,
  rawClassName: string,
): number | undefined {
  const target = rawClassName.trim().toLowerCase();
  if (!target) return undefined;
  const direct = Object.entries(tree.classStartNodeIds).find(
    ([name]) => name.toLowerCase() === target,
  );
  if (direct) return direct[1];
  const aliasGroup = CLASS_ALIAS_GROUPS.find((group) =>
    group.some((alias) => alias.toLowerCase() === target),
  );
  if (!aliasGroup) return undefined;
  for (const candidate of aliasGroup) {
    const found = Object.entries(tree.classStartNodeIds).find(
      ([name]) => name.toLowerCase() === candidate.toLowerCase(),
    );
    if (found) return found[1];
  }
  return undefined;
}

export function detectPoe2SplitPersonalityClassId(
  item: Pick<Item, 'implicits' | 'explicits' | 'rawText'>,
): Poe2SplitPersonalityClassId | null {
  const lines = [
    ...(item.implicits ?? []),
    ...(item.explicits ?? []),
    ...(item.rawText ? item.rawText.split(/\r?\n/) : []),
  ];
  for (const line of lines) {
    const parsed = parseAlternateClassStartLine(line);
    if (!parsed) continue;
    const lower = parsed.toLowerCase();
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) {
      if (v.id.toLowerCase() === lower) return v.id;
    }
    if (lower === 'marauder') return 'Warrior';
    if (lower === 'huntress') return 'Ranger';
    if (lower === 'witch') return 'Sorceress';
    if (lower === 'duelist') return 'Mercenary';
    if (lower === 'druid') return 'Templar';
    if (lower === 'monk') return 'Shadow';
  }
  return null;
}

export function isPoe2SplitPersonalityJewel(item: Item, game: GameId): boolean {
  if (game !== 'poe2') return false;
  if (detectPoe2SplitPersonalityClassId(item) !== null) return true;
  const nameLower = item.name.trim().toLowerCase();
  return nameLower === 'split personality' || item.name.trim() === '人格分裂';
}

export function createPoe2SplitPersonalityItem(
  classId: Poe2SplitPersonalityClassId,
  id = `poe2_split_personality_${classId.toLowerCase()}_${Date.now()}`,
): Item {
  const variant =
    POE2_SPLIT_PERSONALITY_VARIANTS.find((v) => v.id === classId) ??
    POE2_SPLIT_PERSONALITY_VARIANTS[0];
  return {
    id,
    name: 'Split Personality',
    nameZh: '人格分裂',
    nameZhTw: '人格分裂',
    baseName: 'Ruby',
    baseNameZh: '红玉',
    baseNameZhTw: '紅玉',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    corrupted: true,
    implicits: [],
    explicits: [variant.explicit],
    rawText: [
      'Rarity: UNIQUE',
      'Split Personality',
      'Ruby',
      'Limited to: 1',
      'Implicits: 0',
      variant.explicit,
      'Corrupted',
    ].join('\n'),
    localStatsPrecomputed: false,
  };
}

export function resolveActiveAlternateClassStarts(
  build: Build,
  tree: PassiveTreeData,
  options?: AlternateClassStartResolveOptions,
): ActiveAlternateClassStartGrant[] {
  const mode = options?.mode ?? 'all';
  const traversable = new Set<number>(build.tree.allocatedNodeIds);
  if (build.game === 'poe2') {
    if (mode === 1 || mode === 'all') {
      for (const id of build.tree.weaponSet1NodeIds) traversable.add(id);
    }
    if (mode === 2 || mode === 'all') {
      for (const id of build.tree.weaponSet2NodeIds) traversable.add(id);
    }
  }

  const primaryClassStart = resolveClassStartNodeIdByAlias(tree, build.classId);
  const seedRoots = new Set<number>();
  if (primaryClassStart !== undefined && traversable.has(primaryClassStart)) {
    seedRoots.add(primaryClassStart);
  }
  const ascRoot = getAscendancyStartNodeId(tree, build.ascendancyId);
  if (ascRoot !== undefined && traversable.has(ascRoot)) {
    seedRoots.add(ascRoot);
  }
  if (build.game === 'poe1' && build.secondaryAscendancyId) {
    const secRoot = getAscendancyStartNodeId(tree, build.secondaryAscendancyId);
    if (secRoot !== undefined && traversable.has(secRoot)) {
      seedRoots.add(secRoot);
    }
  }

  if (seedRoots.size === 0) return [];

  const sortedSockets = Object.entries(build.tree.socketedJewels ?? {})
    .map(([s, itemId]) => ({ socketNodeId: Number(s), itemId }))
    .filter((entry) => Number.isFinite(entry.socketNodeId))
    .sort((a, b) => a.socketNodeId - b.socketNodeId);

  const activeRoots = new Set<number>(seedRoots);
  let grants: ActiveAlternateClassStartGrant[] = [];

  for (let pass = 0; pass < 4; pass++) {
    const reachable = new Set<number>();
    const queue = [...activeRoots];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      for (const adj of tree.nodes[id]?.adjacent ?? []) {
        if (traversable.has(adj) && !reachable.has(adj)) {
          queue.push(adj);
        }
      }
    }

    const nextGrants: ActiveAlternateClassStartGrant[] = [];
    const seenGrantKeys = new Set<string>();

    for (const id of reachable) {
      if (!traversable.has(id)) continue;
      const node = tree.nodes[id];
      if (!node) continue;
      for (const stat of node.stats) {
        const className = parseAlternateClassStartLine(stat);
        if (!className) continue;
        const startNodeId = resolveClassStartNodeIdByAlias(tree, className);
        if (startNodeId === undefined || startNodeId === primaryClassStart) continue;
        const key = `passive:${id}:${startNodeId}`;
        if (!seenGrantKeys.has(key)) {
          seenGrantKeys.add(key);
          nextGrants.push({
            startNodeId,
            className,
            sourceKind: 'passive',
            sourceNodeId: id,
          });
        }
      }
    }

    let splitPersonalityUsed = 0;
    for (const { socketNodeId, itemId } of sortedSockets) {
      if (!traversable.has(socketNodeId) || !reachable.has(socketNodeId)) continue;
      const item = build.items[itemId];
      if (!item) continue;
      const isSplit = isPoe2SplitPersonalityJewel(item, build.game);
      if (isSplit && splitPersonalityUsed >= 1) continue;
      const lines = [
        ...item.implicits,
        ...item.explicits,
        ...(item.rawText ? item.rawText.split(/\r?\n/) : []),
      ];
      let grantedThisJewel = false;
      for (const line of lines) {
        const className = parseAlternateClassStartLine(line);
        if (!className) continue;
        const startNodeId = resolveClassStartNodeIdByAlias(tree, className);
        if (startNodeId === undefined) continue;
        grantedThisJewel = true;
        if (startNodeId === primaryClassStart) continue;
        const key = `jewel:${socketNodeId}:${startNodeId}`;
        if (!seenGrantKeys.has(key)) {
          seenGrantKeys.add(key);
          nextGrants.push({
            startNodeId,
            className,
            sourceKind: 'jewel',
            sourceNodeId: socketNodeId,
            itemId,
          });
        }
      }
      if (isSplit && grantedThisJewel) {
        splitPersonalityUsed += 1;
      }
    }

    grants = nextGrants;
    let added = false;
    for (const g of nextGrants) {
      if (!activeRoots.has(g.startNodeId)) {
        activeRoots.add(g.startNodeId);
        added = true;
      }
    }
    if (!added) break;
  }

  return grants;
}

export function resolveActiveAlternateClassStartIds(
  build: Build,
  tree: PassiveTreeData,
  options?: AlternateClassStartResolveOptions,
): Set<number> {
  return new Set(resolveActiveAlternateClassStarts(build, tree, options).map((g) => g.startNodeId));
}
