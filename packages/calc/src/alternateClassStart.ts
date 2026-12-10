import type { Build, GameId, Item, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { getPoe2JewelRadiusBounds, getPoe2JewelRadiusPx } from './poe2/jewelAndTreePoe2.js';
import { getJewelRadiusPx, type JewelRadiusLabel } from './jewelAndTreeSetup.js';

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

/**
 * Forward closure from real, allocated roots. A disconnected grant never enters
 * the queue, so neither alternate starts nor radius jewels can sustain a cycle.
 * Shared and weapon-set modes use exactly the same rules as orphan pruning.
 */
export function resolveActiveTreeReachability(
  build: Build,
  tree: PassiveTreeData,
  options?: AlternateClassStartResolveOptions,
): { reachable: Set<number>; grants: ActiveAlternateClassStartGrant[] } {
  const mode = options?.mode ?? 'all';
  const ws1 = new Set(build.tree.weaponSet1NodeIds);
  const ws2 = new Set(build.tree.weaponSet2NodeIds);
  const nodeMode = (id: number) => ws2.has(id) ? 2 : ws1.has(id) ? 1 : 0;
  const traversable = new Set(build.tree.allocatedNodeIds);
  if (build.game === 'poe2') {
    for (const id of [...ws1, ...ws2]) {
      if (mode === 'all' || nodeMode(id) === mode) traversable.add(id);
    }
    // Weapon-set annotations take precedence over a duplicate shared entry.
    if (mode !== 'all') for (const id of traversable) {
      if (nodeMode(id) !== 0 && nodeMode(id) !== mode) traversable.delete(id);
    }
  }
  const reachable = new Set<number>();
  const queue: number[] = [];
  const add = (id: number) => {
    if (tree.nodes[id] && !reachable.has(id)) {
      reachable.add(id);
      queue.push(id);
    }
  };
  const primaryClassStart = resolveClassStartNodeIdByAlias(tree, build.classId);
  if (primaryClassStart !== undefined && traversable.has(primaryClassStart)) add(primaryClassStart);
  const ascendancies = new Set([
    build.ascendancyId,
    ...(build.game === 'poe1' ? [build.secondaryAscendancyId] : []),
    ...[...traversable].map(id => tree.nodes[id]?.ascendancyId),
  ]);
  for (const asc of ascendancies) {
    const root = getAscendancyStartNodeId(tree, asc);
    if (root !== undefined && traversable.has(root)) add(root);
  }
  const grants: ActiveAlternateClassStartGrant[] = [];
  if (!queue.length) return { reachable, grants };
  const sortedSockets = Object.entries(build.tree.socketedJewels ?? {})
    .map(([socket, itemId]) => ({ socketNodeId: Number(socket), itemId }))
    .filter(entry => Number.isFinite(entry.socketNodeId))
    .sort((a, b) => a.socketNodeId - b.socketNodeId);
  const granted = new Set<string>();
  let selectedSplitSocket: number | undefined;
  let entwined = false;
  let unseen = false;
  const linesFor = (item: Item) => {
    // Parsed modifiers already apply the selected PoB variant. Re-reading all
    // variant-tagged raw modifiers would grant all six classes at once.
    const parsed = [...item.implicits, ...item.explicits];
    const raw = item.rawText?.split(/\r?\n/) ?? [];
    const selectedVariant = item.variant ?? item.selectedVariant;
    const lines = parsed.length ? parsed : raw.filter(line => {
      const variants = /\{variant:([\d,\s]+)\}/i.exec(line);
      return !variants || (selectedVariant !== undefined &&
        variants[1]!.split(',').some(value => Number(value.trim()) === selectedVariant));
    });
    return lines.map(line => normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, '').trim()));
  };
  const addGrant = (line: string, sourceKind: 'passive' | 'jewel' | 'item', sourceNodeId: number, itemId?: string) => {
    const className = parseAlternateClassStartLine(line);
    if (!className) return;
    const startNodeId = resolveClassStartNodeIdByAlias(tree, className);
    if (startNodeId === undefined || startNodeId === primaryClassStart) return;
    const key = `${sourceKind}:${itemId ?? sourceNodeId}:${startNodeId}`;
    if (granted.has(key)) return;
    granted.add(key);
    grants.push({ startNodeId, className, sourceKind, sourceNodeId, ...(itemId ? { itemId } : {}) });
    add(startNodeId); // Virtual root: never write it into saved allocations.
  };
  for (const [slot, itemId] of Object.entries(build.equipped ?? {})) {
    if (!itemId) continue;
    if (build.game === 'poe2') {
      if (build.activeWeaponSet === 2 && (slot === 'Weapon 1' || slot === 'Weapon 2')) continue;
      if (build.activeWeaponSet !== 2 && (slot === 'Weapon 1 Swap' || slot === 'Weapon 2 Swap')) continue;
    }
    const eqItem = build.items[itemId];
    if (!eqItem) continue;
    for (const line of linesFor(eqItem)) {
      addGrant(line, 'item', 0, itemId);
      const allocates = /^Allocates (.+)$/i.exec(line);
      if (allocates) for (const allocated of traversable) {
        if (tree.nodes[allocated]?.name.en.toLowerCase() === allocates[1]!.toLowerCase()) add(allocated);
      }
      if (build.game === 'poe2') {
        entwined ||= /Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be Allocated/i.test(line);
        unseen ||= /Walk the Paths Not Taken/i.test(line);
      }
    }
  }
  const radius = (centerId: number, inner: number, outer: number, allowKeystones: boolean) => {
    const center = tree.nodes[centerId];
    if (!center) return;
    for (const id of traversable) {
      const node = tree.nodes[id];
      if (!node || node.ascendancyId || node.kind === 'start' || node.kind === 'mastery') continue;
      if (!allowKeystones && node.kind === 'keystone') continue;
      const distance = Math.hypot(node.x - center.x, node.y - center.y);
      if (distance >= inner && distance <= outer) add(id);
    }
  };
  let graphConnected: Set<number> | undefined;
  let processed = 0;
  // Every successful iteration adds a real node or a virtual start; no arbitrary
  // pass limit truncates chained grants.
  for (;;) {
    while (processed < queue.length) {
      const id = queue[processed++]!;
      for (const adj of tree.nodes[id]?.adjacent ?? []) if (traversable.has(adj)) add(adj);
      if (!traversable.has(id)) continue;
      for (const raw of tree.nodes[id]?.stats ?? []) {
        const line = normalizeStatLineToEn(raw);
        addGrant(line, 'passive', id);
        const allocates = /^Allocates (.+)$/i.exec(line);
        if (allocates) for (const allocated of traversable) {
          if (tree.nodes[allocated]?.name.en.toLowerCase() === allocates[1]!.toLowerCase()) add(allocated);
        }
        if (build.game === 'poe2') {
          entwined ||= /Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be Allocated/i.test(line);
          unseen ||= /Walk the Paths Not Taken/i.test(line);
        }
      }
    }
    const sizeBefore = reachable.size;
    // First close all non-limited jump and passive grants. A low-ID socket may
    // be reached by a higher-ID radius jewel later in this scan.
    for (const { socketNodeId, itemId } of sortedSockets) {
      if (!traversable.has(socketNodeId) || !reachable.has(socketNodeId)) continue;
      const item = build.items[itemId];
      if (!item) continue;
      const lines = linesFor(item);
      const split = isPoe2SplitPersonalityJewel(item, build.game);
      if (split && selectedSplitSocket === undefined) continue;
      const selected = !split || selectedSplitSocket === socketNodeId;
      // PoE 1 Split Personality never grants an alternate start.
      if (build.game === 'poe2' && selected) {
        for (const line of lines) addGrant(line, 'jewel', socketNodeId, itemId);
      }
      if (!selected) continue;
      const bounds = build.game === 'poe2' ? getPoe2JewelRadiusBounds(item) : {
        inner: 0,
        outer: getJewelRadiusPx(
          (/Radius:\s*(Very Large|Massive|Small|Medium|Large)/i.exec([...lines, item.rawText ?? ''].join('\n'))?.[1] ?? 'Small') as JewelRadiusLabel,
          'poe1', tree.version,
        ),
      };
      for (const line of lines) {
        if (build.game === 'poe2') entwined ||= /Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be Allocated/i.test(line);
        const remote = /^(?:Passive Skills|Passives) in Radius of (.+?) can be Allocated without/i.exec(line);
        if (remote) {
          const center = Object.values(tree.nodes).find(node =>
            node.kind === 'keystone' && node.name.en.toLowerCase() === remote[1]!.toLowerCase());
          if (center) radius(center.id, bounds.inner, bounds.outer, false);
        } else if (/^(?:Non-Keystone )?(?:Passive Skills|Passives) in Radius can be Allocated without/i.test(line)) {
          radius(socketNodeId, bounds.inner, bounds.outer,
            /^(?:Thread of Hope|Controlled Metamorphosis)$/i.test(item.name) && !/Non-Keystone/i.test(line));
        }
        const allocates = /^Allocates (.+)$/i.exec(line);
        if (allocates) for (const id of traversable) {
          if (tree.nodes[id]?.name.en.toLowerCase() === allocates[1]!.toLowerCase()) add(id);
        }
      }
    }
    if (entwined) for (const id of [...reachable]) {
      if (traversable.has(id) && tree.nodes[id]?.kind === 'keystone') {
        radius(id, 0, getPoe2JewelRadiusPx('Medium'), false);
      }
    }
    if (unseen) {
      if (!graphConnected) {
        // Unseen Path affects passives with no path in the underlying main tree.
        graphConnected = new Set<number>();
        const graphQueue = Object.values(tree.classStartNodeIds);
        for (let i = 0; i < graphQueue.length; i++) {
          const id = graphQueue[i]!;
          if (graphConnected.has(id)) continue;
          graphConnected.add(id);
          for (const adj of tree.nodes[id]?.adjacent ?? []) if (!graphConnected.has(adj)) graphQueue.push(adj);
        }
      }
      for (const id of traversable) {
        const node = tree.nodes[id];
        if (node && !node.ascendancyId && !graphConnected.has(id) &&
            node.kind !== 'start' && node.kind !== 'keystone' && node.kind !== 'mastery') add(id);
      }
    }
    if (processed !== queue.length || reachable.size !== sizeBefore) continue;
    if (selectedSplitSocket === undefined) {
      const first = sortedSockets.find(({ socketNodeId, itemId }) =>
        traversable.has(socketNodeId) && reachable.has(socketNodeId) &&
        build.items[itemId] && isPoe2SplitPersonalityJewel(build.items[itemId]!, build.game));
      if (first) {
        selectedSplitSocket = first.socketNodeId;
        for (const line of linesFor(build.items[first.itemId]!)) {
          addGrant(line, 'jewel', first.socketNodeId, first.itemId);
        }
        // Keep this first independently reachable jewel selected: a socket
        // unlocked by its own alternate root cannot displace its grant source.
        if (processed !== queue.length) continue;
      }
    }
    break;
  }
  return { reachable, grants };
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
