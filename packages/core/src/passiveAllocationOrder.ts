import type { PassiveTreeData, TreeSpec } from './types.js';

export type AllocationOrderBadgeKind = 'shared' | 'set1' | 'set2' | 'set3' | 'asc' | 'bloodline';

export interface AllocationOrderBadge {
  /** 1-based step number within its sequence (primary: 1..N; primary Ascendancy: 1..N; Bloodline: 1..N). */
  step: number;
  /** Display label rendered on canvas & tooltip (e.g. "12", "A2", "B1"). */
  label: string;
  /** Visual category used to color-code Shared vs WS1 vs WS2 vs WS3 vs Ascendancy vs Bloodline badges. */
  kind: AllocationOrderBadgeKind;
  /** Explicit PoE 2 weapon set for weapon-set-only ascendancy leaves (e.g. Master at Arms Weapon Masteries). */
  weaponSet?: 1 | 2 | 3;
}

export interface ReconcileSpecAllocationOrderInput {
  tree: PassiveTreeData;
  spec: Pick<
    TreeSpec,
    | 'allocatedNodeIds'
    | 'weaponSet1NodeIds'
    | 'weaponSet2NodeIds'
    | 'weaponSet3NodeIds'
    | 'clusterNodeIds'
    | 'allocationOrder'
    | 'ascendancyAllocationOrder'
  >;
  /** Class start node ID plus any active alternate class start IDs (e.g. PoE 2 Split Personality). */
  primaryRootIds: readonly number[];
  /** Primary ascendancy start node ID plus optional PoE 1 Bloodline start node ID. */
  ascendancyRootIds: readonly number[];
  /** Optional newly allocated path in exact click order, appended directly after previousOrder. */
  appendedPath?: readonly number[];
}

export interface ReconcileSpecAllocationOrderResult {
  allocationOrder: number[];
  ascendancyAllocationOrder: number[];
}

type PrimaryNodeLane = 'shared' | 'set1' | 'set2' | 'set3' | 'cluster';

function isBloodlineAscId(ascendancyId: string | undefined): boolean {
  return Boolean(ascendancyId && /^bloodline_/i.test(ascendancyId));
}

function canonicalNodeId(tree: PassiveTreeData, rawId: number): number {
  const node = tree.nodes[rawId];
  if (node?.isClassOptionShadow && typeof node.shadowOfNodeId === 'number' && tree.nodes[node.shadowOfNodeId]) {
    return node.shadowOfNodeId;
  }
  return rawId;
}

function isStartNode(tree: PassiveTreeData, nodeId: number, rootSet: ReadonlySet<number>): boolean {
  if (rootSet.has(nodeId)) return true;
  return tree.nodes[nodeId]?.kind === 'start';
}

/**
 * Builds symmetric undirected adjacency map restricted to `relevantIds` so missing reverse edges
 * in any tree version cannot break connectivity checks.
 */
function buildSymmetricAdjacency(
  tree: PassiveTreeData,
  relevantIds: ReadonlySet<number>,
): Map<number, Set<number>> {
  const adj = new Map<number, Set<number>>();
  const ensure = (id: number) => {
    let set = adj.get(id);
    if (!set) {
      set = new Set<number>();
      adj.set(id, set);
    }
    return set;
  };
  for (const id of relevantIds) {
    const node = tree.nodes[id];
    if (!node) continue;
    for (const rawNb of node.adjacent) {
      const nb = canonicalNodeId(tree, rawNb);
      if (nb === id || !relevantIds.has(nb)) continue;
      ensure(id).add(nb);
      ensure(nb).add(id);
    }
  }
  return adj;
}

/**
 * Computes deterministic BFS rank from `roots` within `targetIds` (respecting `canStep` lane rules),
 * used as fallback priority for builds without prior allocationOrder metadata.
 */
function computeBfsFallbackRanks(
  roots: readonly number[],
  targetIds: ReadonlySet<number>,
  adj: Map<number, Set<number>>,
  canUnlock: (fromId: number, toId: number) => boolean,
): Map<number, number> {
  const ranks = new Map<number, number>();
  const visited = new Set<number>(roots);
  const queue: number[] = [...roots].sort((a, b) => a - b);
  let cursor = 0;
  let nextRank = 0;
  while (cursor < queue.length) {
    const cur = queue[cursor++]!;
    const neighbors = [...(adj.get(cur) ?? [])].sort((a, b) => a - b);
    for (const nb of neighbors) {
      if (!targetIds.has(nb) || visited.has(nb)) continue;
      if (!canUnlock(cur, nb)) continue;
      visited.add(nb);
      ranks.set(nb, nextRank++);
      queue.push(nb);
    }
  }
  // Deterministically rank any disconnected/jump/cluster nodes after connected nodes.
  const remaining = [...targetIds].filter((id) => !ranks.has(id)).sort((a, b) => a - b);
  for (const id of remaining) {
    ranks.set(id, nextRank++);
  }
  return ranks;
}

/**
 * Order-preserving priority-queue topological repair:
 * 1. Maintains a legal connected frontier from `roots` using `canUnlock(visitedNode, candidateNode)`.
 * 2. Always pops the frontier node with the smallest `rank(id)` (breaking ties by ascending node ID),
 *    preserving user order with minimal perturbation after deletions or cascade prunes.
 * 3. Preserves jump-allocated / disconnected / PoE 1 cluster components in Phase 2 by picking the
 *    lowest-rank unvisited node as component seed and expanding its internal edges with the same rule.
 */
function topologicalRepair(
  roots: readonly number[],
  targetIds: ReadonlySet<number>,
  previousOrder: readonly number[] | undefined,
  appendedPath: readonly number[] | undefined,
  adj: Map<number, Set<number>>,
  canUnlock: (fromId: number, toId: number) => boolean,
): number[] {
  if (targetIds.size === 0) return [];

  const fallbackBfs = computeBfsFallbackRanks(roots, targetIds, adj, canUnlock);
  const rank = new Map<number, number>();
  let nextRank = 0;
  if (previousOrder) {
    for (const id of previousOrder) {
      if (targetIds.has(id) && !rank.has(id)) {
        rank.set(id, nextRank++);
      }
    }
  }
  if (appendedPath) {
    for (const id of appendedPath) {
      if (targetIds.has(id) && !rank.has(id)) {
        rank.set(id, nextRank++);
      }
    }
  }
  const fallbackSorted = [...targetIds]
    .filter((id) => !rank.has(id))
    .sort((a, b) => (fallbackBfs.get(a)! - fallbackBfs.get(b)!) || (a - b));
  for (const id of fallbackSorted) {
    rank.set(id, nextRank++);
  }

  const compareIds = (a: number, b: number) => (rank.get(a)! - rank.get(b)!) || (a - b);

  const visited = new Set<number>(roots);
  const frontier = new Set<number>();
  const result: number[] = [];

  const expandFrom = (sourceId: number) => {
    const neighbors = adj.get(sourceId);
    if (!neighbors) return;
    for (const nb of neighbors) {
      if (!targetIds.has(nb) || visited.has(nb)) continue;
      if (canUnlock(sourceId, nb)) {
        frontier.add(nb);
      }
    }
  };

  for (const rootId of roots) {
    expandFrom(rootId);
  }

  const drainFrontier = () => {
    while (frontier.size > 0) {
      let best: number | undefined;
      for (const candidate of frontier) {
        if (best === undefined || compareIds(candidate, best) < 0) {
          best = candidate;
        }
      }
      if (best === undefined) break;
      frontier.delete(best);
      if (visited.has(best)) continue;
      visited.add(best);
      result.push(best);
      expandFrom(best);
    }
  };

  // Phase 1: all nodes legally reachable from start roots
  drainFrontier();

  // Phase 2: jump-allocated / disconnected / cluster subgraph components
  while (result.length < targetIds.size) {
    let seed: number | undefined;
    for (const id of targetIds) {
      if (visited.has(id)) continue;
      if (seed === undefined || compareIds(id, seed) < 0) {
        seed = id;
      }
    }
    if (seed === undefined) break;
    visited.add(seed);
    result.push(seed);
    expandFrom(seed);
    drainFrontier();
  }

  return result;
}

/**
 * Reconciles primary (shared + WS1 + WS2 + cluster) and ascendancy allocation sequences for a spec.
 * - Excludes all class & ascendancy start nodes.
 * - Unifies main tree shared + PoE 2 Weapon Set I/II into one continuous primary sequence `1..N`,
 *   while enforcing set-compatible prerequisites (WS2 never unlocks from WS1 and vice versa).
 * - Keeps Ascendancy nodes (primary A1..A4 & PoE 1 Bloodline B1..B4) in their own sequence.
 */
export function reconcileSpecAllocationOrder(
  input: ReconcileSpecAllocationOrderInput,
): ReconcileSpecAllocationOrderResult {
  const { tree, spec } = input;
  const primaryRoots = [...new Set(input.primaryRootIds.map((id) => canonicalNodeId(tree, id)))];
  const ascRoots = [...new Set(input.ascendancyRootIds.map((id) => canonicalNodeId(tree, id)))];
  const allRootSet = new Set<number>([...primaryRoots, ...ascRoots]);

  const primaryLanes = new Map<number, PrimaryNodeLane>();
  const primarySet = new Set<number>();
  const primaryAscSet = new Set<number>();
  const bloodlineAscSet = new Set<number>();

  const registerPrimary = (rawId: number, lane: PrimaryNodeLane) => {
    const cid = canonicalNodeId(tree, rawId);
    if (!Number.isInteger(cid) || cid <= 0) return;
    if (isStartNode(tree, cid, allRootSet)) return;
    const node = tree.nodes[cid];
    if (node?.ascendancyId) {
      if (isBloodlineAscId(node.ascendancyId)) bloodlineAscSet.add(cid);
      else primaryAscSet.add(cid);
      return;
    }
    primarySet.add(cid);
    // Shared lane takes precedence over weapon set lanes if an ID appears in both.
    const existing = primaryLanes.get(cid);
    if (!existing || lane === 'shared') {
      primaryLanes.set(cid, lane);
    }
  };

  for (const id of spec.allocatedNodeIds) registerPrimary(id, 'shared');
  for (const id of spec.weaponSet1NodeIds) registerPrimary(id, 'set1');
  for (const id of spec.weaponSet2NodeIds) registerPrimary(id, 'set2');
  for (const id of spec.weaponSet3NodeIds ?? []) registerPrimary(id, 'set3');
  for (const id of spec.clusterNodeIds ?? []) registerPrimary(id, 'cluster');

  const canonicalPrevPrimary = spec.allocationOrder?.map((id) => canonicalNodeId(tree, id));
  const canonicalPrevAsc = spec.ascendancyAllocationOrder?.map((id) => canonicalNodeId(tree, id));
  const canonicalAppended = input.appendedPath?.map((id) => canonicalNodeId(tree, id));

  const primaryRootSet = new Set(primaryRoots);
  const primaryRelevant = new Set<number>([...primaryRoots, ...primarySet]);
  const primaryAdj = buildSymmetricAdjacency(tree, primaryRelevant);

  const canUnlockPrimary = (fromId: number, toId: number): boolean => {
    const toLane = primaryLanes.get(toId);
    if (!toLane) return false;
    if (primaryRootSet.has(fromId)) return true;
    const fromLane = primaryLanes.get(fromId);
    if (!fromLane) return false;
    if (toLane === 'shared') return fromLane === 'shared';
    if (toLane === 'set1') return fromLane === 'shared' || fromLane === 'set1';
    if (toLane === 'set2') return fromLane === 'shared' || fromLane === 'set2';
    if (toLane === 'set3') return fromLane === 'shared' || fromLane === 'set3';
    return true;
  };

  const allocationOrder = topologicalRepair(
    primaryRoots,
    primarySet,
    canonicalPrevPrimary,
    canonicalAppended,
    primaryAdj,
    canUnlockPrimary,
  );

  // Separate primary Ascendancy roots from PoE 1 Bloodline roots so their sub-trees never cross-unlock.
  const mainAscRoots = ascRoots.filter((id) => !isBloodlineAscId(tree.nodes[id]?.ascendancyId));
  const bloodlineRoots = ascRoots.filter((id) => isBloodlineAscId(tree.nodes[id]?.ascendancyId));

  const mainAscRelevant = new Set<number>([...mainAscRoots, ...primaryAscSet]);
  const mainAscAdj = buildSymmetricAdjacency(tree, mainAscRelevant);
  const mainAscOrder = topologicalRepair(
    mainAscRoots,
    primaryAscSet,
    canonicalPrevAsc,
    canonicalAppended,
    mainAscAdj,
    () => true,
  );

  const bloodlineRelevant = new Set<number>([...bloodlineRoots, ...bloodlineAscSet]);
  const bloodlineAdj = buildSymmetricAdjacency(tree, bloodlineRelevant);
  const bloodlineOrder = topologicalRepair(
    bloodlineRoots,
    bloodlineAscSet,
    canonicalPrevAsc,
    canonicalAppended,
    bloodlineAdj,
    () => true,
  );

  // Merge primary ascendancy & bloodline orders while preserving relative order from previousOrder/appendedPath
  // when both exist, without breaking topological order inside each sub-tree.
  let ascendancyAllocationOrder: number[];
  if (bloodlineOrder.length === 0) {
    ascendancyAllocationOrder = mainAscOrder;
  } else if (mainAscOrder.length === 0) {
    ascendancyAllocationOrder = bloodlineOrder;
  } else {
    const pref = new Map<number, number>();
    let idx = 0;
    for (const id of canonicalPrevAsc ?? []) {
      if (!pref.has(id)) pref.set(id, idx++);
    }
    for (const id of canonicalAppended ?? []) {
      if (!pref.has(id)) pref.set(id, idx++);
    }
    ascendancyAllocationOrder = [];
    let i = 0;
    let j = 0;
    while (i < mainAscOrder.length && j < bloodlineOrder.length) {
      const a = mainAscOrder[i]!;
      const b = bloodlineOrder[j]!;
      const ra = pref.get(a) ?? Number.MAX_SAFE_INTEGER;
      const rb = pref.get(b) ?? Number.MAX_SAFE_INTEGER;
      if (ra <= rb) {
        ascendancyAllocationOrder.push(a);
        i++;
      } else {
        ascendancyAllocationOrder.push(b);
        j++;
      }
    }
    while (i < mainAscOrder.length) ascendancyAllocationOrder.push(mainAscOrder[i++]!);
    while (j < bloodlineOrder.length) ascendancyAllocationOrder.push(bloodlineOrder[j++]!);
  }

  return { allocationOrder, ascendancyAllocationOrder };
}

/**
 * Builds the canvas/tooltip badge map for a spec:
 * - Main tree shared + PoE 2 Weapon Set I/II + PoE 1 cluster nodes share continuous 1..N numbering
 *   with distinct visual kind (`shared` / `set1` / `set2`).
 * - Primary Ascendancy nodes use independent `A1..AN` labels (`kind: 'asc'`).
 * - PoE 1 Bloodline secondary Ascendancy nodes use independent `B1..BN` labels (`kind: 'bloodline'`).
 */
export function buildAllocationOrderBadgeMap(
  tree: PassiveTreeData,
  spec: Pick<
    TreeSpec,
    | 'allocatedNodeIds'
    | 'weaponSet1NodeIds'
    | 'weaponSet2NodeIds'
    | 'weaponSet3NodeIds'
    | 'clusterNodeIds'
    | 'allocationOrder'
    | 'ascendancyAllocationOrder'
  >,
  primaryRootIds: readonly number[],
  ascendancyRootIds: readonly number[],
): Map<number, AllocationOrderBadge> {
  const { allocationOrder, ascendancyAllocationOrder } = reconcileSpecAllocationOrder({
    tree,
    spec,
    primaryRootIds,
    ascendancyRootIds,
  });

  const sharedSet = new Set(spec.allocatedNodeIds.map((id) => canonicalNodeId(tree, id)));
  const ws1Set = new Set(spec.weaponSet1NodeIds.map((id) => canonicalNodeId(tree, id)));
  const ws2Set = new Set(spec.weaponSet2NodeIds.map((id) => canonicalNodeId(tree, id)));
  const ws3Set = new Set((spec.weaponSet3NodeIds ?? []).map((id) => canonicalNodeId(tree, id)));

  const badges = new Map<number, AllocationOrderBadge>();
  allocationOrder.forEach((nodeId, index) => {
    const step = index + 1;
    const kind: AllocationOrderBadgeKind = sharedSet.has(nodeId)
      ? 'shared'
      : ws1Set.has(nodeId)
        ? 'set1'
        : ws2Set.has(nodeId)
          ? 'set2'
          : ws3Set.has(nodeId)
            ? 'set3'
            : 'shared';
    badges.set(nodeId, { step, label: String(step), kind });
  });

  let ascStep = 0;
  let bloodlineStep = 0;
  for (const nodeId of ascendancyAllocationOrder) {
    if (isBloodlineAscId(tree.nodes[nodeId]?.ascendancyId)) {
      bloodlineStep++;
      badges.set(nodeId, { step: bloodlineStep, label: `B${bloodlineStep}`, kind: 'bloodline' });
    } else {
      ascStep++;
      const weaponSet: 1 | 2 | 3 | undefined = sharedSet.has(nodeId)
        ? undefined
        : ws1Set.has(nodeId)
          ? 1
          : ws2Set.has(nodeId)
            ? 2
            : ws3Set.has(nodeId)
              ? 3
              : undefined;
      badges.set(
        nodeId,
        weaponSet
          ? { step: ascStep, label: `A${ascStep}`, kind: 'asc', weaponSet }
          : { step: ascStep, label: `A${ascStep}`, kind: 'asc' },
      );
    }
  }

  return badges;
}

export function hasSpecAllocationOrder(
  spec: Pick<TreeSpec, 'allocationOrder' | 'ascendancyAllocationOrder'> | undefined,
): boolean {
  return Boolean(
    (spec?.allocationOrder && spec.allocationOrder.length > 0) ||
      (spec?.ascendancyAllocationOrder && spec.ascendancyAllocationOrder.length > 0),
  );
}

/**
 * Deduplicates and filters a serialized allocation-order integer list against the spec's allocated node IDs.
 * Safe to invoke even before the full official tree JSON is hydrated (e.g. cold `#pob=` URL decode).
 */
export function sanitizeOrderIdsForSpec(
  rawOrder: readonly number[] | undefined,
  allocatedSet: ReadonlySet<number>,
): number[] | undefined {
  if (!rawOrder || rawOrder.length === 0) return undefined;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const id of rawOrder) {
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (!allocatedSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length > 0 ? out : undefined;
}
