import {
  getCleanItemModLines,
  hasPoe2ExtraRingSlotUnlock,
  isPoe2SquireSlot,
  isProsperoCoinSlot,
  isSlotActiveForWeaponSet,
  POE2_EXTRA_RING_SLOT,
} from '@webpob/core';
import type { Build, GameId, Item, PassiveTreeData } from '@webpob/core';
import {
  resolvePassiveUnlockSet,
  areNodeUnlockConstraintsMet,
  getAscendancyStartNodeId,
  getSelectedPassiveVariantEffect,
  resolveCanonicalPassiveNodeId,
  resolvePassiveNodeForClass,
} from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { filterPoe2LimitedJewels, getPoe2JewelRadiusBounds, getPoe2JewelRadiusPx } from './poe2/jewelAndTreePoe2.js';
import { hasPoe2ProsperosCoins } from './poe2/prosperosCoins.js';
import { getJewelRadiusPx, resolveJewelRadiusLabel, type JewelRadiusLabel } from './jewelAndTreeSetup.js';
import { filterActiveHistoricJewels } from './timelessTreeRuntime.js';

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
  /** Grant origin: 'passive' (tree/ascendancy), 'jewel' (socketed jewel), or 'item' (actively equipped gear). */
  sourceKind: 'passive' | 'jewel' | 'item';
  /** Source passive node ID or jewel socket node ID (0 for equipped gear). */
  sourceNodeId: number;
  /** Item ID when `sourceKind === 'jewel'` or `'item'`. */
  itemId?: string;
}

export interface AlternateClassStartResolveOptions {
  /**
   * Graph traversal mode:
   * - `0`: shared allocations only (`allocatedNodeIds`)
   * - `1`: shared + Weapon Set 1 (`allocatedNodeIds` + `weaponSet1NodeIds`)
   * - `2`: shared + Weapon Set 2 (`allocatedNodeIds` + `weaponSet2NodeIds`)
   * - `3`: shared + Weapon Set 3 (`allocatedNodeIds` + `weaponSet3NodeIds`)
   * - `'all'` (default): union of shared + Weapon Set 1 + Weapon Set 2
   */
  mode?: 0 | 1 | 2 | 3 | 'all';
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

const linesFor = (item: Item, game?: GameId) => {
  const parsed = [...item.implicits, ...item.explicits];
  const raw = item.rawText?.split(/\r?\n/) ?? [];
  const selectedVariant = item.variant ?? item.selectedVariant;
  const lines = parsed.length
    ? parsed
    : raw.filter((line) => {
        const variants = /\{variant:([\d,\s]+)\}/i.exec(line);
        return (
          !variants ||
          (selectedVariant !== undefined &&
            variants[1]!.split(',').some((value) => Number(value.trim()) === selectedVariant))
        );
      });
  return lines.map((line) => normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, '').trim(), game));
};

const ENTWINED_RADIUS = /Non-Keystone Passive Skills in (Small|Medium|Large|Very Large|Massive) Radius of allocated Keystone Passive Skills can be Allocated/i;
const ENTWINED_LABELS: readonly JewelRadiusLabel[] = ['Small', 'Medium', 'Large', 'Very Large', 'Massive'];

const THREAD_OF_HOPE_RING = /^(?:Only )?affects Passives in (Small|Medium|Large|Very Large|Massive) Ring$/i;
// PoB 1 Data.lua defines separate annuli for trees before and after 3.16.
const THREAD_OF_HOPE_RINGS = [[960, 1320], [1320, 1680], [1680, 2040], [2040, 2400], [2400, 2880]] as const;
const LEGACY_THREAD_OF_HOPE_RINGS = [[850, 1100], [1150, 1400], [1450, 1700], [1750, 2000], [1750, 2000]] as const;

function getPoe1JumpRadiusBounds(item: Item, lines: readonly string[], treeVersion: string) {
  const rawText = item.rawText ?? '';
  const selectedVariant = item.variant ?? item.selectedVariant ?? Number(/^Selected Variant:\s*(\d+)$/im.exec(rawText)?.[1]);
  const rawRingLines = rawText.split(/\r?\n/).filter(line => {
    const variants = /\{variant:([\d,\s]+)\}/i.exec(line);
    return !variants || variants[1]!.split(',').some(variant => Number(variant) === selectedVariant);
  }).map(line => normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, '').trim(), 'poe1'));
  const ring = [...lines, ...rawRingLines].map(line => THREAD_OF_HOPE_RING.exec(line)?.[1]).find(Boolean);
  if (ring) {
    const [major = 3, minor = 16] = treeVersion.split(/[_.]/).map(Number);
    const rings = major < 3 || (major === 3 && minor <= 15) ? LEGACY_THREAD_OF_HOPE_RINGS : THREAD_OF_HOPE_RINGS;
    const index = ENTWINED_LABELS.findIndex(label => label.toLowerCase() === ring.toLowerCase());
    const [inner, outer] = rings[index]!;
    return { inner, outer };
  }
  return { inner: 0, outer: getJewelRadiusPx(resolveJewelRadiusLabel(item, 'poe1'), 'poe1', treeVersion) };
}

function isActiveEquippedSlotForTreeGrants(
  build: Build,
  tree: PassiveTreeData,
  slot: string,
  coinsEnabled: boolean,
  ring3Enabled: boolean,
): boolean {
  if (build.game !== 'poe2') return true;
  if (isPoe2SquireSlot(slot)) return false;
  if (isProsperoCoinSlot(slot) && !coinsEnabled) return false;
  if (slot === POE2_EXTRA_RING_SLOT && !ring3Enabled) return false;
  return isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game);
}

/** The canvas passes its supported set and the calculator passes its current reachable frontier. */
export function resolveEntwinedRealitiesRadiusPx(
  build: Build,
  tree: PassiveTreeData,
  allocated: ReadonlySet<number>,
  allowedSockets?: ReadonlySet<number>,
): number {
  if (build.game !== 'poe2') return 0;
  let radius = 0;
  const include = (stats: readonly string[], official = false) => {
    // 1.0.1 changed Oracle's unmodified grant before the 1_0 tree export caught up.
    if (official && tree.version.startsWith('1_')) {
      radius = Math.max(radius, getPoe2JewelRadiusPx('Very Large', tree.version));
      return;
    }
    let found = false;
    for (const line of stats) {
      const match = ENTWINED_RADIUS.exec(line);
      if (!match) continue;
      found = true;
      const label = ENTWINED_LABELS.find(l => l.toLowerCase() === match[1]!.toLowerCase());
      radius = Math.max(radius, getPoe2JewelRadiusPx(label ?? 'Medium', tree.version));
    }
    if (official && !found) radius = Math.max(radius, getPoe2JewelRadiusPx('Medium', tree.version));
  };
  const includeGrantLines = (lines: readonly string[]) => {
    include(lines, false);
    for (const line of lines) {
      const allocates = /^Allocates (.+)$/i.exec(line);
      if (!allocates) continue;
      const targetLower = allocates[1]!.trim().toLowerCase();
      for (const node of Object.values(tree.nodes)) {
        if (node.kind !== 'notable') continue;
        if (![node.name.en, node.name.zh, node.name.zhTw].some(n => n?.trim().toLowerCase() === targetLower)) continue;
        const overrideStats = build.tree.nodeOverrides?.[node.id]?.stats;
        include(overrideStats ?? node.stats, node.name.en === 'Entwined Realities' && !overrideStats);
      }
    }
  };
  for (const id of allocated) {
    const node = tree.nodes[id];
    if (!node) continue;
    const variant = getSelectedPassiveVariantEffect(node, build.tree.masteryEffects?.[id]);
    const overrideStats = build.tree.nodeOverrides?.[id]?.stats;
    const isUnmodifiedOfficial = node.name.en === 'Entwined Realities' && !variant && !overrideStats;
    include(variant?.stats ?? overrideStats ?? node.stats, isUnmodifiedOfficial);
  }
  const coinsEnabled = hasPoe2ProsperosCoins(build, tree);
  const ring3Enabled = hasPoe2ExtraRingSlotUnlock(build);
  for (const [slot, id] of Object.entries(build.equipped ?? {})) {
    const item = id && build.items[id];
    if (item && isActiveEquippedSlotForTreeGrants(build, tree, slot, coinsEnabled, ring3Enabled)) {
      includeGrantLines(linesFor(item, build.game));
    }
  }
  const customLines = (build.config?.customMods ?? '')
    .split(/\r?\n/)
    .map(l => normalizeStatLineToEn(l.replace(/\{[^}]+\}/g, '').trim(), build.game))
    .filter(Boolean);
  if (customLines.length > 0) includeGrantLines(customLines);
  const sockets = [];
  for (const [socket, id] of Object.entries(build.tree.socketedJewels ?? {})) {
    const nodeId = resolveCanonicalPassiveNodeId(tree, Number(socket));
    if (!allocated.has(nodeId) || (allowedSockets && !allowedSockets.has(nodeId))) continue;
    const jewel = build.items[id];
    if (jewel) sockets.push({ nodeId, jewel });
  }
  const ignoreJewelLimits = Boolean(build.config?.rawInputs?.ignoreJewelLimits);
  for (const { jewel } of (allowedSockets || ignoreJewelLimits) ? sockets : filterPoe2LimitedJewels(sockets)) {
    if (!isPoe2SplitPersonalityJewel(jewel, build.game)) includeGrantLines(linesFor(jewel, build.game));
  }
  return radius;
}

/**
 * Two-stage PoB2 `PassiveSpec:BuildAllDependsAndPaths` reachability per mode:
 * - **Stage A (Anchored Forward Closure)**: Starts strictly from `primaryClassStart`,
 *   allocated `AscendClassStart` roots, and actively equipped gear (`build.equipped`).
 *   Expands passive edges, anchored `Path of the *` passives, forward jump rings
 *   (`From Nothing`, `Thread of Hope`, `Controlled Metamorphosis`, `Intuitive Leap`,
 *   `Impossible Escape`, `Entwined Realities`, `The Unseen Path`), and selects at most
 *   one reachable PoE 2 `Split Personality` (`Limited to: 1`, ascending `socketNodeId`).
 * - **Stage B (PoE 2 Full-Respec `Split Personality` Fallback)**: In PoE 2 (and upstream
 *   PoB2 `PassiveSpec.lua:1495-1506`), players can connect a `Split Personality` socket
 *   to its granted foreign `ClassStart` and then refund 100% of their primary-start
 *   neighbors at The Hooded One. When Stage A did not already consume the `Limited to: 1`
 *   `Split Personality` slot, Stage B tests surviving allocated `Split Personality`
 *   sockets in ascending `socketNodeId` order and activates the first one whose own
 *   granted `ClassStart` reaches that socket (without allowing unanchored main-tree
 *   passives to form mutual bootstrap cycles), rejecting floating or severed sockets.
 */
export function resolveActiveTreeReachability(
  build: Build,
  tree: PassiveTreeData,
  options?: AlternateClassStartResolveOptions,
): { reachable: Set<number>; grants: ActiveAlternateClassStartGrant[] } {
  const mode = options?.mode ?? 'all';
  const canon = (id: number) => (build.game === 'poe2' ? resolveCanonicalPassiveNodeId(tree, id) : id);
  const ws1 = new Set(build.tree.weaponSet1NodeIds.map(canon));
  const ws2 = new Set(build.tree.weaponSet2NodeIds.map(canon));
  const ws3 = new Set((build.tree.weaponSet3NodeIds ?? []).map(canon));
  const nodeMode = (id: number): 0 | 1 | 2 | 3 => (ws3.has(id) ? 3 : ws2.has(id) ? 2 : ws1.has(id) ? 1 : 0);
  const canonicalAllocated = new Set(build.tree.allocatedNodeIds.map(canon));
  const traversable = new Set(canonicalAllocated);
  if (build.game === 'poe2') {
    for (const id of [...ws1, ...ws2, ...ws3]) {
      if (mode === 'all' || nodeMode(id) === mode) traversable.add(id);
    }
    // Weapon-set annotations take precedence over a duplicate shared entry.
    if (mode !== 'all') {
      for (const id of traversable) {
        if (nodeMode(id) !== 0 && nodeMode(id) !== mode) traversable.delete(id);
      }
    }
  }

  const canonicalMasteryEffects: Record<number, string> = {};
  for (const [rawKey, effect] of Object.entries(build.tree.masteryEffects ?? {})) {
    const rawId = Number(rawKey);
    if (!Number.isFinite(rawId)) continue;
    const canonicalId = canon(rawId);
    if (rawId === canonicalId || canonicalMasteryEffects[canonicalId] === undefined) {
      canonicalMasteryEffects[canonicalId] = effect;
    }
  }
  const sharedAllocated =
    build.game === 'poe2' && (ws1.size > 0 || ws2.size > 0 || ws3.size > 0)
      ? new Set([...canonicalAllocated].filter((id) => nodeMode(id) === 0))
      : canonicalAllocated;
  let sharedUnlocks: ReadonlySet<number> | undefined;
  let ws1Unlocks: ReadonlySet<number> | undefined;
  let ws2Unlocks: ReadonlySet<number> | undefined;
  let ws3Unlocks: ReadonlySet<number> | undefined;
  const getUnlocksForMode = (targetMode: 0 | 1 | 2 | 3): ReadonlySet<number> => {
    if (targetMode === 0 || build.game !== 'poe2') {
      return (sharedUnlocks ??= resolvePassiveUnlockSet(
        tree,
        sharedAllocated,
        canonicalMasteryEffects,
        build.ascendancyId,
      ));
    }
    if (targetMode === 1) {
      if (ws1.size === 0) return getUnlocksForMode(0);
      return (ws1Unlocks ??= resolvePassiveUnlockSet(
        tree,
        new Set([...sharedAllocated, ...[...ws1].filter((id) => nodeMode(id) === 1)]),
        canonicalMasteryEffects,
        build.ascendancyId,
      ));
    }
    if (targetMode === 2) {
      if (ws2.size === 0) return getUnlocksForMode(0);
      return (ws2Unlocks ??= resolvePassiveUnlockSet(
        tree,
        new Set([...sharedAllocated, ...[...ws2].filter((id) => nodeMode(id) === 2)]),
        canonicalMasteryEffects,
        build.ascendancyId,
      ));
    }
    if (ws3.size === 0) return getUnlocksForMode(0);
    return (ws3Unlocks ??= resolvePassiveUnlockSet(
      tree,
      new Set([...sharedAllocated, ...ws3]),
      canonicalMasteryEffects,
      build.ascendancyId,
    ));
  };
  const isUnlocked = (id: number) => {
    const node = tree.nodes[id];
    if (!node?.unlockConstraint) return true;
    return areNodeUnlockConstraintsMet(
      node,
      getUnlocksForMode(build.game === 'poe2' ? nodeMode(id) : 0),
      build.ascendancyId,
    );
  };
  if (build.game === 'poe2') {
    for (const id of traversable) if (!isUnlocked(id)) traversable.delete(id);
  }

  const primaryClassStart = resolveClassStartNodeIdByAlias(tree, build.classId);
  const hasPrimaryRoot = primaryClassStart !== undefined && traversable.has(primaryClassStart);
  const ascendancies = new Set([
    build.ascendancyId,
    ...(build.game === 'poe1' ? [build.secondaryAscendancyId] : []),
    ...[...traversable].map((id) => tree.nodes[id]?.ascendancyId),
  ]);
  const ascRoots: number[] = [];
  for (const asc of ascendancies) {
    const root = getAscendancyStartNodeId(tree, asc);
    if (root !== undefined && traversable.has(root)) ascRoots.push(root);
  }
  if (!hasPrimaryRoot && ascRoots.length === 0) {
    return { reachable: new Set(), grants: [] };
  }

  const canonicalSockets = new Map<number, string>();
  for (const [socket, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
    const rawId = Number(socket);
    if (!Number.isFinite(rawId)) continue;
    const canonicalId = canon(rawId);
    if (rawId === canonicalId || !canonicalSockets.has(canonicalId)) {
      canonicalSockets.set(canonicalId, itemId);
    }
  }
  const sortedSockets = [...canonicalSockets.entries()]
    .map(([socketNodeId, itemId]) => ({ socketNodeId, itemId }))
    .sort((a, b) => a.socketNodeId - b.socketNodeId);

  const allocatedSocketItems = sortedSockets
    .filter(entry => traversable.has(entry.socketNodeId) && build.items[entry.itemId])
    .map(entry => ({ nodeId: entry.socketNodeId, jewel: build.items[entry.itemId]! }));
  const ignoreJewelLimits = Boolean(build.config?.rawInputs?.ignoreJewelLimits);
  const limitAllowed = new Set((ignoreJewelLimits
    ? allocatedSocketItems
    : build.game === 'poe2'
      ? filterPoe2LimitedJewels(allocatedSocketItems)
      : filterActiveHistoricJewels(allocatedSocketItems, 'poe1')).map(entry => entry.nodeId));

  const isAllocatableByName = (id: number, targetNameLower: string): boolean => {
    const baseNode = tree.nodes[id];
    if (!baseNode || baseNode.kind === 'start' || baseNode.kind === 'jewel' || baseNode.kind === 'mastery') {
      return false;
    }
    const node = resolvePassiveNodeForClass(baseNode, build.game, build.classId, build.ascendancyId);
    return node.name.en.toLowerCase() === targetNameLower;
  };

  let graphConnected: Set<number> | undefined;

  const runClosure = (
    initialReachable: ReadonlySet<number>,
    initialGrants: readonly ActiveAlternateClassStartGrant[],
    initialUnseen: boolean,
    allowPassiveAlternateGrants: boolean,
    allowedSplitSocket: number | 'auto' | 'none',
  ): {
    reachable: Set<number>;
    grants: ActiveAlternateClassStartGrant[];
    selectedSplitSocket: number | undefined;
    unseen: boolean;
  } => {
    const reachable = new Set<number>(initialReachable);
    const queue: number[] = [...initialReachable];
    const grants: ActiveAlternateClassStartGrant[] = [...initialGrants];
    const granted = new Set<string>(
      initialGrants.map((g) => `${g.sourceKind}:${g.itemId ?? g.sourceNodeId}:${g.startNodeId}`),
    );
    let unseen = initialUnseen;
    let selectedSplitSocket = typeof allowedSplitSocket === 'number' ? allowedSplitSocket : undefined;

    const add = (id: number) => {
      if (tree.nodes[id] && !reachable.has(id) && isUnlocked(id)) {
        reachable.add(id);
        queue.push(id);
      }
    };

    const addGrant = (
      line: string,
      sourceKind: 'passive' | 'jewel' | 'item',
      sourceNodeId: number,
      itemId?: string,
    ): boolean => {
      const className = parseAlternateClassStartLine(line);
      if (!className) return false;
      const startNodeId = resolveClassStartNodeIdByAlias(tree, className);
      if (startNodeId === undefined) return false;
      if (startNodeId === primaryClassStart) return true;
      const key = `${sourceKind}:${itemId ?? sourceNodeId}:${startNodeId}`;
      if (!granted.has(key)) {
        granted.add(key);
        grants.push({
          startNodeId,
          className,
          sourceKind,
          sourceNodeId,
          ...(itemId ? { itemId } : {}),
        });
        add(startNodeId); // Virtual root: never write it into saved allocations.
      }
      return true;
    };

    const radius = (centerId: number, inner: number, outer: number, allowKeystones: boolean, keystonesOnly = false) => {
      const center = tree.nodes[centerId];
      if (!center) return;
      for (const id of traversable) {
        const node = tree.nodes[id];
        // Upstream PassiveSpec.lua:1543 & UI passiveJumpAlloc.ts:142 explicitly exclude
        // jewel sockets (`Socket`), starts, masteries, and ascendancy nodes from jump radii.
        if (
          !node ||
          id === centerId ||
          node.ascendancyId ||
          node.isClassOptionShadow ||
          (node.kind !== 'small' && node.kind !== 'notable' && node.kind !== 'keystone')
        ) {
          continue;
        }
        if (node.kind === 'keystone' ? !allowKeystones : keystonesOnly) continue;
        const distance = Math.hypot(node.x - center.x, node.y - center.y);
        if (distance >= inner && distance <= outer) add(id);
      }
    };

    let processed = 0;
    for (;;) {
      while (processed < queue.length) {
        const id = queue[processed++]!;
        for (const adj of tree.nodes[id]?.adjacent ?? []) {
          if (traversable.has(adj)) add(adj);
        }
        if (!traversable.has(id)) continue;
        const baseNode = tree.nodes[id];
        const node = baseNode
          ? resolvePassiveNodeForClass(baseNode, build.game, build.classId, build.ascendancyId)
          : undefined;
        const variantStats = build.game === 'poe2'
          ? getSelectedPassiveVariantEffect(node, canonicalMasteryEffects[id])?.stats ?? []
          : [];
        for (const raw of [...(node?.stats ?? []), ...variantStats]) {
          const line = normalizeStatLineToEn(raw);
          if (allowPassiveAlternateGrants || Boolean(tree.nodes[id]?.ascendancyId)) {
            addGrant(line, 'passive', id);
          }
          const allocates = /^Allocates (.+)$/i.exec(line);
          if (allocates) {
            const targetLower = allocates[1]!.toLowerCase();
            for (const allocated of traversable) {
              if (isAllocatableByName(allocated, targetLower)) {
                add(allocated);
              }
            }
          }
          if (build.game === 'poe2') {
            unseen ||= /Walk the Paths Not Taken/i.test(line);
          }
        }
      }

      const sizeBefore = reachable.size;
      for (const { socketNodeId, itemId } of sortedSockets) {
        if (!traversable.has(socketNodeId) || !reachable.has(socketNodeId) || !limitAllowed.has(socketNodeId)) continue;
        const item = build.items[itemId];
        if (!item) continue;
        const split = isPoe2SplitPersonalityJewel(item, build.game);
        if (split) continue;
        const lines = build.game === 'poe1' && (item.implicits.length || item.explicits.length)
          ? getCleanItemModLines(item).map(line => normalizeStatLineToEn(line, 'poe1'))
          : linesFor(item);
        const bounds =
          build.game === 'poe2'
            ? getPoe2JewelRadiusBounds(item, tree.version)
            : getPoe1JumpRadiusBounds(item, lines, tree.version);
        const keystonesOnly = build.game === 'poe1' && lines.some(line =>
          /^Keystone Passive Skills in Radius can be Allocated without/i.test(line));
        for (const line of lines) {
          const remote = /^(?:Passive Skills|Passives) in Radius of (.+?) can be Allocated without/i.exec(line);
          if (remote) {
            const center = Object.values(tree.nodes).find(
              (node) => node.kind === 'keystone' && [node.name.en, node.name.zh, node.name.zhTw].some(name => name?.toLowerCase() === remote[1]!.toLowerCase()),
            );
            if (center) radius(center.id, bounds.inner, bounds.outer, true);
          } else if (/^(?:Non-Keystone )?(?:Passive Skills|Passives) in Radius can be Allocated without/i.test(line) ||
            (keystonesOnly && /^Keystone Passive Skills in Radius can be Allocated without/i.test(line))) {
            radius(
              socketNodeId,
              bounds.inner,
              bounds.outer,
              !/^Non-Keystone /i.test(line) && (build.game === 'poe1' || /^(?:Thread of Hope|Controlled Metamorphosis|可控变形|可控變形)$/i.test(item.name)),
              keystonesOnly,
            );
          }
          const allocates = /^Allocates (.+)$/i.exec(line);
          if (allocates) {
            const targetLower = allocates[1]!.toLowerCase();
            for (const id of traversable) {
              if (isAllocatableByName(id, targetLower)) add(id);
            }
          }
        }
      }
      const radiusPx = resolveEntwinedRealitiesRadiusPx(build, tree, reachable, limitAllowed);
      if (radiusPx > 0) {
        for (const id of [...reachable]) {
          if (traversable.has(id) && tree.nodes[id]?.kind === 'keystone' && !tree.nodes[id]?.ascendancyId) {
            radius(id, 0, radiusPx, false);
          }
        }
      }
      if (unseen) {
        if (!graphConnected) {
          graphConnected = new Set<number>();
          const graphQueue = Object.values(tree.classStartNodeIds);
          for (let i = 0; i < graphQueue.length; i++) {
            const id = graphQueue[i]!;
            if (graphConnected.has(id)) continue;
            graphConnected.add(id);
            for (const adj of tree.nodes[id]?.adjacent ?? []) {
              if (!graphConnected.has(adj)) graphQueue.push(adj);
            }
          }
        }
        for (const id of traversable) {
          const node = tree.nodes[id];
          if (
            node &&
            !node.ascendancyId &&
            !graphConnected.has(id) &&
            (node.kind === 'small' || node.kind === 'notable')
          ) {
            add(id);
          }
        }
      }

      if (processed < queue.length || reachable.size !== sizeBefore) continue;

      // After closing all graph + jump paths at the current horizon, select the lowest-ID
      // reachable PoE 2 Split Personality jewel (`Limited to: 1`) if not yet selected.
      if (build.game === 'poe2' && allowedSplitSocket === 'auto' && selectedSplitSocket === undefined) {
        for (const { socketNodeId, itemId } of sortedSockets) {
          if (!traversable.has(socketNodeId) || !reachable.has(socketNodeId) || !limitAllowed.has(socketNodeId)) continue;
          const item = build.items[itemId];
          if (!item || !isPoe2SplitPersonalityJewel(item, build.game)) continue;
          selectedSplitSocket = socketNodeId;
          for (const line of linesFor(item)) {
            addGrant(line, 'jewel', socketNodeId, itemId);
          }
          break;
        }
        if (processed < queue.length) continue;
      }
      break;
    }

    return { reachable, grants, selectedSplitSocket, unseen };
  };

  // Seed Stage A from primary class start, allocated ascendancy starts, and actively equipped gear.
  const baseSeeds = new Set<number>();
  const baseGrants: ActiveAlternateClassStartGrant[] = [];
  const baseGranted = new Set<string>();
  let baseUnseen = false;

  if (hasPrimaryRoot && primaryClassStart !== undefined) baseSeeds.add(primaryClassStart);
  for (const root of ascRoots) baseSeeds.add(root);

  const baseCoinsEnabled = build.game === 'poe2' && hasPoe2ProsperosCoins(build, tree);
  const baseRing3Enabled = build.game === 'poe2' ? hasPoe2ExtraRingSlotUnlock(build) : true;
  for (const [slot, itemId] of Object.entries(build.equipped ?? {})) {
    if (!itemId) continue;
    if (build.game === 'poe2') {
      if (!isActiveEquippedSlotForTreeGrants(build, tree, slot, baseCoinsEnabled, baseRing3Enabled)) continue;
    }
    const eqItem = build.items[itemId];
    if (!eqItem) continue;
    for (const line of linesFor(eqItem)) {
      const className = parseAlternateClassStartLine(line);
      if (className) {
        const startNodeId = resolveClassStartNodeIdByAlias(tree, className);
        if (startNodeId !== undefined && startNodeId !== primaryClassStart && tree.nodes[startNodeId]) {
          const key = `item:${itemId}:${startNodeId}`;
          if (!baseGranted.has(key)) {
            baseGranted.add(key);
            baseGrants.push({ startNodeId, className, sourceKind: 'item', sourceNodeId: 0, itemId });
            baseSeeds.add(startNodeId);
          }
        }
      }
      const allocates = /^Allocates (.+)$/i.exec(line);
      if (allocates) {
        const targetLower = allocates[1]!.toLowerCase();
        for (const allocated of traversable) {
          if (isAllocatableByName(allocated, targetLower)) {
            baseSeeds.add(allocated);
          }
        }
      }
      if (build.game === 'poe2') {
        baseUnseen ||= /Walk the Paths Not Taken/i.test(line);
      }
    }
  }

  const stageA = runClosure(baseSeeds, baseGrants, baseUnseen, true, 'auto');
  if (build.game !== 'poe2' || stageA.selectedSplitSocket !== undefined) {
    return { reachable: stageA.reachable, grants: stageA.grants };
  }

  // Stage B: PoE 2 full-respec fallback (`PassiveSpec.lua:1495-1506`). Test allocated
  // Split Personality sockets in ascending `socketNodeId` order; accept the first socket
  // that is actually reachable from its own granted `ClassStart` without unanchored
  // main-tree passive `AlternateClassStart` cycles.
  for (const { socketNodeId, itemId } of sortedSockets) {
    if (!traversable.has(socketNodeId)) continue;
    const item = build.items[itemId];
    if (!item || !isPoe2SplitPersonalityJewel(item, build.game)) continue;
    const candidateSeeds = new Set<number>(stageA.reachable);
    const candidateGrants: ActiveAlternateClassStartGrant[] = [...stageA.grants];
    let addedOwnStart = false;
    for (const line of linesFor(item)) {
      const className = parseAlternateClassStartLine(line);
      if (!className) continue;
      const startNodeId = resolveClassStartNodeIdByAlias(tree, className);
      if (startNodeId === undefined || startNodeId === primaryClassStart || !tree.nodes[startNodeId]) continue;
      candidateGrants.push({
        startNodeId,
        className,
        sourceKind: 'jewel',
        sourceNodeId: socketNodeId,
        itemId,
      });
      candidateSeeds.add(startNodeId);
      addedOwnStart = true;
    }
    if (!addedOwnStart) {
      // Even a primary-class Split Personality cannot self-root if Stage A couldn't reach it.
      continue;
    }
    const stageB = runClosure(
      candidateSeeds,
      candidateGrants,
      stageA.unseen,
      false,
      socketNodeId,
    );
    if (stageB.reachable.has(socketNodeId)) {
      return { reachable: stageB.reachable, grants: stageB.grants };
    }
  }

  return { reachable: stageA.reachable, grants: stageA.grants };
}

export function resolveActiveAlternateClassStarts(
  build: Build,
  tree: PassiveTreeData,
  options?: AlternateClassStartResolveOptions,
): ActiveAlternateClassStartGrant[] {
  return resolveActiveTreeReachability(build, tree, options).grants;
}

export function resolveActiveAlternateClassStartIds(
  build: Build,
  tree: PassiveTreeData,
  options?: AlternateClassStartResolveOptions,
): Set<number> {
  return new Set(resolveActiveAlternateClassStarts(build, tree, options).map((g) => g.startNodeId));
}
