import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  reconcileSpecAllocationOrder,
  type Build,
  type GameId,
  type PassiveTreeData,
} from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
  createEmptyBuild,
  findShortestPathToNode,
  hydrateCompactTree,
  registerTreeData,
  resolveCanonicalPassiveNodeId,
  resolvePassiveUnlockSet,
  type CompactTreePayload,
} from '@webpob/data';
import { buildToPobXml, decodePobCodeToXml, encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { resolveActiveTreeReachability } from '@webpob/calc';
import { reconcilePoe2Unlocks } from './poe2/poe2UnlockTransition';
import { useWebPobStore } from '../store/useWebPobStore';

vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})),
  calculateBatchInWorker: vi.fn(async () => ({})),
  computeHeatmapInWorker: vi.fn(),
  computeNodePowerInWorker: vi.fn(),
  pickBestSkillInWorker: vi.fn(),
  warmCalcWorker: vi.fn(),
}));

const poe2Payload = JSON.parse(
  fs.readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
) as CompactTreePayload;
const poe1Payload = JSON.parse(
  fs.readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8'),
) as CompactTreePayload;

const treePoe2 = hydrateCompactTree(poe2Payload);
const treePoe1 = hydrateCompactTree(poe1Payload);
registerTreeData(treePoe2);
registerTreeData(treePoe1);

type PaintMode = 'shared' | 'set1' | 'set2';

interface TreeLaneSnapshot {
  allocatedNodeIds: number[];
  weaponSet1NodeIds: number[];
  weaponSet2NodeIds: number[];
  allocationOrder: number[] | undefined;
}

interface DiscoveredSimpleRing {
  trunk: number[];
  lca: number;
  sideA: number[];
  sideB: number[];
  cycle: number[];
}

function sortedCanonical(tree: PassiveTreeData, ids: readonly number[]): number[] {
  return [...new Set(ids.map((id) => resolveCanonicalPassiveNodeId(tree, id)))].sort((a, b) => a - b);
}

function captureSnapshot(build: Build): TreeLaneSnapshot {
  return {
    allocatedNodeIds: [...build.tree.allocatedNodeIds],
    weaponSet1NodeIds: [...build.tree.weaponSet1NodeIds],
    weaponSet2NodeIds: [...build.tree.weaponSet2NodeIds],
    allocationOrder: build.tree.allocationOrder ? [...build.tree.allocationOrder] : undefined,
  };
}

function makeBuild(
  game: GameId,
  tree: PassiveTreeData,
  classId: string,
  allocatedNodeIds: number[],
  weaponSet1NodeIds: number[] = [],
  weaponSet2NodeIds: number[] = [],
): Build {
  registerTreeData(tree);
  const build = createEmptyBuild(game);
  build.classId = classId;
  build.ascendancyId = '';
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.tree = {
    ...build.tree,
    treeVersion: tree.version,
    allocatedNodeIds: [...new Set(allocatedNodeIds)],
    weaponSet1NodeIds: [...new Set(weaponSet1NodeIds)],
    weaponSet2NodeIds: [...new Set(weaponSet2NodeIds)],
    weaponSet3NodeIds: [],
    masteryEffects: {},
    allocationOrder: undefined,
    ascendancyAllocationOrder: undefined,
  };
  build.treeSpecs = [build.tree];
  build.activeTreeSpecIndex = 0;
  return build;
}

function resetStore(
  build: Build,
  opts: { treePaintMode?: PaintMode } = {},
) {
  useWebPobStore.setState({
    build,
    treePaintMode: opts.treePaintMode ?? 'shared',
    past: [],
    future: [],
    canUndo: false,
    canRedo: false,
    ensureOfficialDataLoaded: vi.fn(async () => {}),
  });
  return useWebPobStore.getState();
}

/**
 * Mirrors store-side `reconcileBuildAllocationOrder(build, tree, { force: true })`
 * using the shared core `reconcileSpecAllocationOrder` engine.
 */
function reconcileAllocationOrderForBuild(build: Build, tree: PassiveTreeData): number[] {
  const startId = tree.classStartNodeIds[build.classId];
  const primaryRootIds = startId !== undefined ? [startId] : [];
  return reconcileSpecAllocationOrder({
    tree,
    spec: build.tree,
    primaryRootIds,
    ascendancyRootIds: [],
  }).allocationOrder;
}

/**
 * Verifies all 5 global passive-tree invariants on `build`:
 * 1. Lane disjointness (zero duplicates within lanes, zero overlap across lanes)
 * 2. Per-mode graph connectivity via `resolveActiveTreeReachability`
 * 3. Per-mode unlock-constraint soundness via `resolvePassiveUnlockSet` + `areNodeUnlockConstraintsMet`
 * 4. Allocation-order soundness (exact 1-to-1 match against non-start primary nodes)
 * 5. Optional PoB export -> import -> `reconcilePoe2Unlocks` round-trip preservation
 */
function assertAllGlobalInvariants(
  build: Build,
  tree: PassiveTreeData,
  opts: { label?: string; checkRoundTrip?: boolean } = {},
): void {
  const ctx = opts.label ? `[${opts.label}] ` : '';
  const shared = build.tree.allocatedNodeIds;
  const ws1 = build.tree.weaponSet1NodeIds;
  const ws2 = build.tree.weaponSet2NodeIds;
  const ws3 = build.tree.weaponSet3NodeIds ?? [];

  // 1. Lane disjointness & intra-lane uniqueness
  const sharedCanon = shared.map((id) => resolveCanonicalPassiveNodeId(tree, id));
  const ws1Canon = ws1.map((id) => resolveCanonicalPassiveNodeId(tree, id));
  const ws2Canon = ws2.map((id) => resolveCanonicalPassiveNodeId(tree, id));
  const ws3Canon = ws3.map((id) => resolveCanonicalPassiveNodeId(tree, id));

  const sharedSet = new Set(sharedCanon);
  const ws1Set = new Set(ws1Canon);
  const ws2Set = new Set(ws2Canon);
  const ws3Set = new Set(ws3Canon);

  expect(sharedSet.size, `${ctx}duplicate in allocatedNodeIds`).toBe(sharedCanon.length);
  expect(ws1Set.size, `${ctx}duplicate in weaponSet1NodeIds`).toBe(ws1Canon.length);
  expect(ws2Set.size, `${ctx}duplicate in weaponSet2NodeIds`).toBe(ws2Canon.length);
  expect(ws3Set.size, `${ctx}duplicate in weaponSet3NodeIds`).toBe(ws3Canon.length);

  for (const id of ws1Set) {
    expect(sharedSet.has(id), `${ctx}overlap shared/ws1 on ${id}`).toBe(false);
    expect(ws2Set.has(id), `${ctx}overlap ws1/ws2 on ${id}`).toBe(false);
    expect(ws3Set.has(id), `${ctx}overlap ws1/ws3 on ${id}`).toBe(false);
  }
  for (const id of ws2Set) {
    expect(sharedSet.has(id), `${ctx}overlap shared/ws2 on ${id}`).toBe(false);
    expect(ws3Set.has(id), `${ctx}overlap ws2/ws3 on ${id}`).toBe(false);
  }
  for (const id of ws3Set) {
    expect(sharedSet.has(id), `${ctx}overlap shared/ws3 on ${id}`).toBe(false);
  }

  // 2. Per-mode graph connectivity
  const mode0 = resolveActiveTreeReachability(build, tree, { mode: 0 }).reachable;
  for (const id of sharedSet) {
    if (tree.nodes[id]?.kind === 'start') continue;
    expect(mode0.has(id), `${ctx}shared node ${id} unreachable in mode 0`).toBe(true);
  }
  if (build.game === 'poe2') {
    if (ws1Set.size > 0) {
      const mode1 = resolveActiveTreeReachability(build, tree, { mode: 1 }).reachable;
      for (const id of ws1Set) {
        expect(mode1.has(id), `${ctx}ws1 node ${id} unreachable in mode 1`).toBe(true);
      }
    }
    if (ws2Set.size > 0) {
      const mode2 = resolveActiveTreeReachability(build, tree, { mode: 2 }).reachable;
      for (const id of ws2Set) {
        expect(mode2.has(id), `${ctx}ws2 node ${id} unreachable in mode 2`).toBe(true);
      }
    }
  }

  // 3. Per-mode unlock-constraint soundness
  const sharedUnlocks = resolvePassiveUnlockSet(tree, sharedSet, build.tree.masteryEffects, build.ascendancyId);
  for (const id of sharedSet) {
    expect(
      areNodeUnlockConstraintsMet(tree.nodes[id], sharedUnlocks, build.ascendancyId),
      `${ctx}shared unlock constraint unmet for ${id}`,
    ).toBe(true);
  }
  const ws1Unlocks = resolvePassiveUnlockSet(
    tree,
    new Set([...sharedSet, ...ws1Set]),
    build.tree.masteryEffects,
    build.ascendancyId,
  );
  for (const id of ws1Set) {
    expect(
      areNodeUnlockConstraintsMet(tree.nodes[id], ws1Unlocks, build.ascendancyId),
      `${ctx}ws1 unlock constraint unmet for ${id}`,
    ).toBe(true);
  }
  const ws2Unlocks = resolvePassiveUnlockSet(
    tree,
    new Set([...sharedSet, ...ws2Set]),
    build.tree.masteryEffects,
    build.ascendancyId,
  );
  for (const id of ws2Set) {
    expect(
      areNodeUnlockConstraintsMet(tree.nodes[id], ws2Unlocks, build.ascendancyId),
      `${ctx}ws2 unlock constraint unmet for ${id}`,
    ).toBe(true);
  }

  // 4. Allocation-order soundness (exact 1-to-1 match against non-start primary nodes)
  const startId = tree.classStartNodeIds[build.classId];
  const expectedPrimary = new Set<number>();
  for (const id of [...sharedSet, ...ws1Set, ...ws2Set, ...ws3Set]) {
    const node = tree.nodes[id];
    if (id === startId || node?.kind === 'start' || node?.ascendancyId) continue;
    expectedPrimary.add(id);
  }
  const reconciledOrder = reconcileAllocationOrderForBuild(build, tree);
  expect(new Set(reconciledOrder).size, `${ctx}duplicate in reconciled allocationOrder`).toBe(reconciledOrder.length);
  expect(reconciledOrder.length, `${ctx}reconciled allocationOrder size mismatch`).toBe(expectedPrimary.size);
  for (const id of reconciledOrder) {
    expect(expectedPrimary.has(id), `${ctx}extra node ${id} in reconciled allocationOrder`).toBe(true);
  }
  if (build.tree.allocationOrder !== undefined) {
    const storeOrder = build.tree.allocationOrder;
    expect(new Set(storeOrder).size, `${ctx}duplicate in store allocationOrder`).toBe(storeOrder.length);
    expect(storeOrder.length, `${ctx}store allocationOrder size mismatch`).toBe(expectedPrimary.size);
    for (const id of storeOrder) {
      expect(expectedPrimary.has(id), `${ctx}extra node ${id} in store allocationOrder`).toBe(true);
    }
  }

  // 5. PoB round-trip preservation
  if (opts.checkRoundTrip) {
    const code = encodeBuildToPobCode(build);
    const { build: decoded } = importBuildFromCode(code);
    const reconciled = build.game === 'poe2' ? reconcilePoe2Unlocks(decoded, decoded, tree) : decoded;
    expect(sortedCanonical(tree, reconciled.tree.allocatedNodeIds), `${ctx}round-trip allocatedNodeIds`).toEqual(
      sortedCanonical(tree, shared),
    );
    expect(sortedCanonical(tree, reconciled.tree.weaponSet1NodeIds), `${ctx}round-trip weaponSet1NodeIds`).toEqual(
      sortedCanonical(tree, ws1),
    );
    expect(sortedCanonical(tree, reconciled.tree.weaponSet2NodeIds), `${ctx}round-trip weaponSet2NodeIds`).toEqual(
      sortedCanonical(tree, ws2),
    );
  }
}

/**
 * Deterministically discovers a real simple cycle (length 4..10) attached to a
 * non-empty trunk from `classId`'s start node using normal small/notable nodes.
 */
function findSimpleRingFromClassStart(
  tree: PassiveTreeData,
  classId: string,
  minSideLen = 2,
): DiscoveredSimpleRing {
  const startId = tree.classStartNodeIds[classId];
  expect(startId).toBeDefined();
  const isNormal = (id: number): boolean => {
    const n = tree.nodes[id];
    return Boolean(n && (n.kind === 'small' || n.kind === 'notable') && !n.ascendancyId && !n.unlockConstraint);
  };

  const dist = new Map<number, number>([[startId!, 0]]);
  const parent = new Map<number, number | null>([[startId!, null]]);
  const queue: number[] = [startId!];

  while (queue.length > 0) {
    const u = queue.shift()!;
    if (dist.get(u)! > 12) continue;
    const node = tree.nodes[u];
    if (!node) continue;

    for (const v of node.adjacent) {
      if (!isNormal(v)) continue;
      if (!dist.has(v)) {
        dist.set(v, dist.get(u)! + 1);
        parent.set(v, u);
        queue.push(v);
      } else if (parent.get(u) !== v && parent.get(v) !== u) {
        const pathU: number[] = [];
        for (let x: number | null = u; x !== null; x = parent.get(x) ?? null) pathU.push(x);
        const setU = new Set(pathU);
        const pathV: number[] = [];
        let lca = v;
        while (!setU.has(lca)) {
          pathV.push(lca);
          lca = parent.get(lca)!;
        }
        const idx = pathU.indexOf(lca);
        const sideA = pathU.slice(0, idx).reverse();
        const sideB = pathV.reverse();
        const cycle = [lca, ...sideA, ...[...sideB].reverse()];
        if (
          lca !== startId &&
          isNormal(lca) &&
          cycle.length >= 4 &&
          cycle.length <= 10 &&
          sideA.length >= minSideLen &&
          sideB.length >= minSideLen
        ) {
          const trunk: number[] = [];
          for (let x: number | null = lca; x !== null; x = parent.get(x) ?? null) trunk.push(x);
          trunk.reverse();
          const trunkBeforeLca = new Set(trunk.slice(0, -1));
          const cycleWithoutLca = cycle.slice(1);
          const clean = cycleWithoutLca.every(
            (cid) => !(tree.nodes[cid]?.adjacent ?? []).some((nb) => trunkBeforeLca.has(nb)),
          );
          if (clean && trunk.length >= 2) {
            return { trunk, lca, sideA, sideB, cycle };
          }
        }
      }
    }
  }
  throw new Error(`No simple ring found from ${classId} start on ${tree.game} ${tree.version}`);
}

/**
 * Deterministically discovers a BFS path of normal unblocked nodes from `starts` to `target`.
 */
function findNormalPath(tree: PassiveTreeData, starts: number[], target: number): number[] {
  const queue = [...starts];
  const parent = new Map<number, number | null>(starts.map((s) => [s, null]));
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === target) {
      const path: number[] = [];
      for (let x: number | null = cur; x !== null; x = parent.get(x) ?? null) path.push(x);
      return path.reverse();
    }
    const node = tree.nodes[cur];
    if (!node) continue;
    for (const nb of node.adjacent) {
      if (parent.has(nb)) continue;
      const nn = tree.nodes[nb];
      if (!nn || nn.kind === 'start' || nn.ascendancyId || nn.unlockConstraint) continue;
      parent.set(nb, cur);
      queue.push(nb);
    }
  }
  throw new Error(`No normal path found to ${target} on ${tree.game} ${tree.version}`);
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Section 1: Deterministic Multi-Node Selection & Cycle Scenarios', () => {
  it('1. Locked hidden notable bypass on multi-node click (48549 Aspect of the Sisters) + outward bridged extension', () => {
    const witchStart = treePoe2.classStartNodeIds.Witch!;
    const build = makeBuild('poe2', treePoe2, 'Witch', [witchStart]);
    resetStore(build, { treePaintMode: 'shared' });

    // Allocate class start -> 23209 -> 53835 (Lunaris' Despair only; 48549 is still locked)
    useWebPobStore.getState().togglePassiveNode(23209);
    useWebPobStore.getState().togglePassiveNode(53835);
    let current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(23209);
    expect(current.tree.allocatedNodeIds).toContain(53835);
    expect(current.tree.allocatedNodeIds).not.toContain(48549);

    // Direct click on locked 48549 is rejected
    useWebPobStore.getState().togglePassiveNode(48549);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(48549);

    // Multi-node one-click to 29530 (Solaris' Wrath): routes around outer ring (23162), NEVER allocates locked 48549
    useWebPobStore.getState().togglePassiveNode(29530);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(29530);
    expect(current.tree.allocatedNodeIds).toContain(23162);
    expect(current.tree.allocatedNodeIds).not.toContain(48549);
    assertAllGlobalInvariants(current, treePoe2, { label: 'sisters-after-29530' });

    // Multi-node one-click to 24344 (Viridi's Will): routes around outer ring (47939), still NEVER allocates 48549
    useWebPobStore.getState().togglePassiveNode(24344);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(24344);
    expect(current.tree.allocatedNodeIds).toContain(47939);
    expect(current.tree.allocatedNodeIds).not.toContain(48549);
    assertAllGlobalInvariants(current, treePoe2, { label: 'sisters-after-24344' });

    // All 3 prerequisites allocated -> togglePassiveNode(48549) succeeds
    useWebPobStore.getState().togglePassiveNode(48549);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(48549);

    // Refund outer travel nodes 23162 & 47939 -> all 4 Sisters stay alive via cyclic bridge
    useWebPobStore.getState().unallocatePassiveNode(23162);
    useWebPobStore.getState().unallocatePassiveNode(47939);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).not.toContain(23162);
    expect(current.tree.allocatedNodeIds).not.toContain(47939);
    for (const id of [53835, 48549, 29530, 24344]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    // Also trim leaf 38463 if allocated so 29530 is the SOLE allocated neighbor of 23162
    if (current.tree.allocatedNodeIds.includes(38463)) {
      useWebPobStore.getState().unallocatePassiveNode(38463);
      current = useWebPobStore.getState().build;
      expect(current.tree.allocatedNodeIds).not.toContain(38463);
    }
    assertAllGlobalInvariants(current, treePoe2, { label: 'sisters-bridged' });

    // Outward multi-node extension from bridged cluster:
    // Dynamically BFS from 29530 excluding allocated nodes & 48549 to find a 2-hop target
    const allocSet = new Set(current.tree.allocatedNodeIds);
    const dist = new Map<number, number>([[29530, 0]]);
    const parent = new Map<number, number | null>([[29530, null]]);
    const q: number[] = [29530];
    let outwardTarget: number | undefined;
    let outwardTravel: number | undefined;

    while (q.length > 0 && outwardTarget === undefined) {
      const cur = q.shift()!;
      const d = dist.get(cur)!;
      if (d >= 2) continue;
      for (const nb of treePoe2.nodes[cur]?.adjacent ?? []) {
        if (nb === 48549 || allocSet.has(nb) || dist.has(nb)) continue;
        const n = treePoe2.nodes[nb];
        if (!n || n.kind === 'start' || n.ascendancyId || n.unlockConstraint) continue;
        dist.set(nb, d + 1);
        parent.set(nb, cur);
        if (d + 1 === 2) {
          const fullShortest = findShortestPathToNode(treePoe2, allocSet, nb);
          if (fullShortest.length === 2 && fullShortest[0] === cur) {
            outwardTravel = cur;
            outwardTarget = nb;
            break;
          }
        } else {
          q.push(nb);
        }
      }
    }

    expect(outwardTravel).toBeDefined();
    expect(outwardTarget).toBeDefined();
    expect(treePoe2.nodes[29530]!.adjacent).toContain(outwardTravel);

    // One-click allocate the 2-hop outward target cleanly through bridged 29530
    useWebPobStore.getState().togglePassiveNode(outwardTarget!);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(outwardTravel);
    expect(current.tree.allocatedNodeIds).toContain(outwardTarget);
    for (const id of [53835, 48549, 29530, 24344]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, treePoe2, { label: 'sisters-outward-extended' });

    // Refund the newly added travel node -> outward target cascades, all 4 Sisters stay intact
    useWebPobStore.getState().unallocatePassiveNode(outwardTravel!);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).not.toContain(outwardTravel);
    expect(current.tree.allocatedNodeIds).not.toContain(outwardTarget);
    for (const id of [53835, 48549, 29530, 24344]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, treePoe2, {
      label: 'sisters-outward-refunded',
      checkRoundTrip: true,
    });
  });

  it('2. Unlocked hidden bridge direct multi-node routing (55483 Master of the Arena)', () => {
    const socketPath = [
      50986, 59779, 42350, 61438, 28510, 45969, 25374, 53589, 48670, 51299,
      35265, 31903, 37258, 28304, 21762, 28175, 48026, 10835, 53367, 20785,
    ];
    const champsPath = [
      50986, 59915, 7741, 42500, 59881, 54417, 49657, 63526, 48635, 21755,
      56608, 54282, 52125, 2847, 54099, 8493, 64471, 7094,
    ];

    // Negative control: with only 23537 + 20785 (missing 43370), 55483 is locked so clicking 40318 must NOT route through 55483
    const lockedBuild = makeBuild('poe2', treePoe2, 'Duelist', [
      ...socketPath,
      ...champsPath,
      48811,
      23537,
    ]);
    const lockedPath = findShortestPathToNode(treePoe2, new Set(lockedBuild.tree.allocatedNodeIds), 40318);
    expect(lockedPath).not.toContain(55483);
    expect(lockedPath).toEqual([38971, 40318]);

    // Unlocked case: allocate [23537, 43370] + 20785 (with 20785 seeded before 23537/43370 and 38971/60831 unallocated)
    const unlockedBuild = makeBuild('poe2', treePoe2, 'Duelist', [
      ...socketPath,
      ...champsPath,
      48811,
      23537,
      49326,
      43370,
    ]);
    resetStore(unlockedBuild, { treePaintMode: 'shared' });
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(55483);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(40318);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(38971);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(60831);

    // One-click togglePassiveNode(40318) allocates BOTH 55483 and 40318 directly via 20785 -> 55483 -> 40318
    useWebPobStore.getState().togglePassiveNode(40318);
    const after = useWebPobStore.getState().build;
    expect(after.tree.allocatedNodeIds).toContain(55483);
    expect(after.tree.allocatedNodeIds).toContain(40318);
    expect(after.tree.allocatedNodeIds).not.toContain(38971);
    expect(after.tree.allocatedNodeIds).not.toContain(60831);
    assertAllGlobalInvariants(after, treePoe2, {
      label: 'arena-direct-bridge',
      checkRoundTrip: true,
    });
  });

  it('3. Two-tier chained hidden cluster (20677 Oath -> 10451 Teachings -> 49819 Commandments of Silence)', () => {
    const shadowStart = treePoe2.classStartNodeIds.Shadow!;
    const build = makeBuild('poe2', treePoe2, 'Shadow', [shadowStart]);
    resetStore(build, { treePaintMode: 'shared' });

    // Before 20677 is allocated, both Tier 1 (10451) and Tier 2 (49819) are rejected
    useWebPobStore.getState().togglePassiveNode(10451);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toEqual([shadowStart]);
    useWebPobStore.getState().togglePassiveNode(49819);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toEqual([shadowStart]);

    // Allocate path to 20677 (Oath of the Brotherhood)
    useWebPobStore.getState().togglePassiveNode(20677);
    let current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(20677);

    // Before 10451 is allocated, Tier 2 (49819) is STILL refused
    const before49819 = current.tree.allocatedNodeIds.length;
    useWebPobStore.getState().togglePassiveNode(49819);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toHaveLength(before49819);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(49819);

    // One-click 10451 allocates Tier 1 path ([25226, 12080 or 40171, 10451]) in one click
    useWebPobStore.getState().togglePassiveNode(10451);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(25226);
    expect(current.tree.allocatedNodeIds).toContain(10451);
    const has12080 = current.tree.allocatedNodeIds.includes(12080);
    const has40171 = current.tree.allocatedNodeIds.includes(40171);
    expect(Number(has12080) + Number(has40171)).toBe(1);
    assertAllGlobalInvariants(current, treePoe2, { label: 'brotherhood-tier1' });

    // Now one-click 49819 allocates Tier 2 path ([35965, 2024 or 20445, 49819]) in one click
    useWebPobStore.getState().togglePassiveNode(49819);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(35965);
    expect(current.tree.allocatedNodeIds).toContain(49819);
    const has2024 = current.tree.allocatedNodeIds.includes(2024);
    const has20445 = current.tree.allocatedNodeIds.includes(20445);
    expect(Number(has2024) + Number(has20445)).toBe(1);
    assertAllGlobalInvariants(current, treePoe2, { label: 'brotherhood-tier2' });

    // Close both internal diamonds (12080 + 40171 and 2024 + 20445)
    if (!has12080) useWebPobStore.getState().togglePassiveNode(12080);
    if (!has40171) useWebPobStore.getState().togglePassiveNode(40171);
    if (!has2024) useWebPobStore.getState().togglePassiveNode(2024);
    if (!has20445) useWebPobStore.getState().togglePassiveNode(20445);
    current = useWebPobStore.getState().build;
    for (const id of [25226, 12080, 40171, 10451, 35965, 2024, 20445, 49819]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }

    // Break one side of each diamond -> 10451 & 49819 stay alive
    useWebPobStore.getState().unallocatePassiveNode(12080);
    useWebPobStore.getState().unallocatePassiveNode(2024);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).not.toContain(12080);
    expect(current.tree.allocatedNodeIds).not.toContain(2024);
    for (const id of [20677, 25226, 40171, 10451, 35965, 20445, 49819]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, treePoe2, { label: 'brotherhood-diamonds-opened' });

    const beforeCascadeTier2 = captureSnapshot(current);

    // Unallocate 10451 -> Tier 2 (35965, 20445, 49819) cleanly cascades
    useWebPobStore.getState().unallocatePassiveNode(10451);
    current = useWebPobStore.getState().build;
    for (const id of [10451, 35965, 20445, 49819]) {
      expect(current.tree.allocatedNodeIds).not.toContain(id);
    }
    for (const id of [20677, 25226, 40171]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, treePoe2, { label: 'brotherhood-tier2-cascaded' });

    // undo() -> restores 10451 + Tier 2 cleanly
    useWebPobStore.getState().undo();
    current = useWebPobStore.getState().build;
    expect(captureSnapshot(current)).toEqual(beforeCascadeTier2);
    assertAllGlobalInvariants(current, treePoe2, { label: 'brotherhood-after-undo' });

    // Unallocate 20677 -> BOTH Tier 1 and Tier 2 cleanly cascade
    useWebPobStore.getState().unallocatePassiveNode(20677);
    current = useWebPobStore.getState().build;
    for (const id of [20677, 25226, 12080, 40171, 10451, 35965, 2024, 20445, 49819]) {
      expect(current.tree.allocatedNodeIds).not.toContain(id);
    }
    assertAllGlobalInvariants(current, treePoe2, {
      label: 'brotherhood-full-cascade',
      checkRoundTrip: true,
    });
  });

  it.each([
    { game: 'poe1' as const, tree: treePoe1, classId: 'Witch' },
    { game: 'poe2' as const, tree: treePoe2, classId: 'Witch' },
  ])('4. Normal non-hidden double-path ring ($game) + Undo/Redo + allocationOrder', ({ game, tree, classId }) => {
    const ring = findSimpleRingFromClassStart(tree, classId, 2);
    const startId = tree.classStartNodeIds[classId]!;
    const build = makeBuild(game, tree, classId, [startId]);
    resetStore(build, { treePaintMode: 'shared' });

    // One-click allocate trunk -> sideA -> sideB to close the ring
    useWebPobStore.getState().togglePassiveNode(ring.lca);
    for (const id of ring.sideA) useWebPobStore.getState().togglePassiveNode(id);
    for (const id of ring.sideB) useWebPobStore.getState().togglePassiveNode(id);

    let current = useWebPobStore.getState().build;
    for (const id of [...ring.trunk, ...ring.sideA, ...ring.sideB]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, tree, { label: `${game}-ring-closed` });

    // Break one side of the ring -> ONLY that 1 node is removed; rest stays connected via sideB
    const countBeforeBreak = current.tree.allocatedNodeIds.length;
    const removedSideNode = ring.sideA[0]!;
    useWebPobStore.getState().unallocatePassiveNode(removedSideNode);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toHaveLength(countBeforeBreak - 1);
    expect(current.tree.allocatedNodeIds).not.toContain(removedSideNode);
    for (const id of [...ring.sideA.slice(1), ...ring.sideB, ring.lca]) {
      expect(current.tree.allocatedNodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, tree, { label: `${game}-ring-one-side-broken` });

    // Re-close the ring so trunk sever tests pruning the entire closed ring
    useWebPobStore.getState().togglePassiveNode(removedSideNode);
    current = useWebPobStore.getState().build;
    const fullRingSnap = captureSnapshot(current);
    assertAllGlobalInvariants(current, tree, { label: `${game}-ring-reclosed` });

    // Unallocate trunk node feeding the ring (first non-start trunk node, or lca) -> ENTIRE ring pruned
    const trunkCutNode = ring.trunk[1]!;
    useWebPobStore.getState().unallocatePassiveNode(trunkCutNode);
    current = useWebPobStore.getState().build;
    const prunedSnap = captureSnapshot(current);
    for (const id of [trunkCutNode, ring.lca, ...ring.sideA, ...ring.sideB]) {
      expect(current.tree.allocatedNodeIds).not.toContain(id);
    }
    assertAllGlobalInvariants(current, tree, { label: `${game}-ring-trunk-pruned` });

    // undo() -> exact ring + trunk restored
    useWebPobStore.getState().undo();
    current = useWebPobStore.getState().build;
    expect(captureSnapshot(current)).toEqual(fullRingSnap);
    assertAllGlobalInvariants(current, tree, { label: `${game}-ring-undo` });

    // redo() -> exact pruned state restored
    useWebPobStore.getState().redo();
    current = useWebPobStore.getState().build;
    expect(captureSnapshot(current)).toEqual(prunedSnap);
    assertAllGlobalInvariants(current, tree, {
      label: `${game}-ring-redo`,
      checkRoundTrip: true,
    });
  });

  it('5. Mixed Shared + Weapon Set 1 Cycle & Promotion (PoE 2 1_0)', () => {
    const ring = findSimpleRingFromClassStart(treePoe2, 'Witch', 2);
    const startId = treePoe2.classStartNodeIds.Witch!;
    const build = makeBuild('poe2', treePoe2, 'Witch', [startId]);
    resetStore(build, { treePaintMode: 'shared' });

    // Build trunk + sideA in shared mode (top node = sideA[sideA.length - 1])
    useWebPobStore.getState().togglePassiveNode(ring.lca);
    for (const id of ring.sideA) useWebPobStore.getState().togglePassiveNode(id);
    const sharedTopNode = ring.sideA[ring.sideA.length - 1]!;
    const sharedSideCut = ring.sideA[0]!;

    // Switch to set1 paint mode and allocate sideB so it reconnects to sharedTopNode
    useWebPobStore.getState().setTreePaintMode('set1');
    for (const id of ring.sideB) useWebPobStore.getState().togglePassiveNode(id);

    let current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).toContain(sharedSideCut);
    expect(current.tree.allocatedNodeIds).toContain(sharedTopNode);
    for (const id of ring.sideB) {
      expect(current.tree.weaponSet1NodeIds).toContain(id);
    }
    const mixedRingSnap = captureSnapshot(current);
    assertAllGlobalInvariants(current, treePoe2, { label: 'mixed-ring-built' });

    // Unallocate shared node on side A -> disconnected shared top node MUST be pruned from allocatedNodeIds
    // (never falsely sustained as shared by set1!)
    useWebPobStore.getState().unallocatePassiveNode(sharedSideCut);
    current = useWebPobStore.getState().build;
    expect(current.tree.allocatedNodeIds).not.toContain(sharedSideCut);
    expect(current.tree.allocatedNodeIds).not.toContain(sharedTopNode);
    for (const id of ring.sideB) {
      expect(current.tree.weaponSet1NodeIds).toContain(id);
    }
    assertAllGlobalInvariants(current, treePoe2, { label: 'mixed-ring-shared-cut' });

    // Undo restores exact mixed ring
    useWebPobStore.getState().undo();
    current = useWebPobStore.getState().build;
    expect(captureSnapshot(current)).toEqual(mixedRingSnap);
    assertAllGlobalInvariants(current, treePoe2, { label: 'mixed-ring-undo' });

    // Switch to shared paint mode and one-click a node reached by promoting/crossing multiple set1 nodes
    useWebPobStore.getState().setTreePaintMode('shared');
    const ws1BeforePromote = new Set(current.tree.weaponSet1NodeIds);
    const promotionTarget = ring.sideB[Math.floor(ring.sideB.length / 2)]!;
    useWebPobStore.getState().togglePassiveNode(promotionTarget);
    current = useWebPobStore.getState().build;

    const promotedFromWs1 = [...ws1BeforePromote].filter(
      (id) => current.tree.allocatedNodeIds.includes(id) && !current.tree.weaponSet1NodeIds.includes(id),
    );
    expect(current.tree.allocatedNodeIds).toContain(promotionTarget);
    expect(current.tree.weaponSet1NodeIds).not.toContain(promotionTarget);
    expect(promotedFromWs1.length).toBeGreaterThanOrEqual(2);
    // Verify zero overlap and full mode 0 + mode 1 connectivity
    const sharedSet = new Set(current.tree.allocatedNodeIds);
    for (const ws1Id of current.tree.weaponSet1NodeIds) {
      expect(sharedSet.has(ws1Id)).toBe(false);
    }
    assertAllGlobalInvariants(current, treePoe2, {
      label: 'mixed-ring-promoted',
      checkRoundTrip: true,
    });
  });
});

describe('Section 2: Deterministic Seeded Property / Invariant Fuzz Suite', () => {
  it('PoE 2 1_0 Fuzz (80 mixed ops across rings, Sisters, Viridi, Brotherhood, weapon sets, undo/redo)', () => {
    const shadowStart = treePoe2.classStartNodeIds.Shadow!;
    const pathOath = findNormalPath(treePoe2, [shadowStart], 20677);
    const pathSisters = findNormalPath(treePoe2, [shadowStart], 23209);
    const pathViridi1 = findNormalPath(treePoe2, pathSisters, 1594);
    const pathViridi2 = findNormalPath(treePoe2, [...pathSisters, ...pathViridi1], 28272);

    const brotherhoodNodes = [20677, 25226, 12080, 40171, 10451, 35965, 2024, 20445, 49819];
    const sistersNodes = [23209, 53835, 38463, 23162, 29530, 37973, 49778, 47939, 24344, 48549, 21409, 47957];
    const viridiNodes = [1594, 28272, 27512, 34282, 3597, 62438, 44553, 1990];
    const shadowRingNodes = [
      10364, 42857, 20024, 44223, 55342, 17248, 53960, 49220,
      52980, 18970, 11938, 39964, 17366, 29361, 48198,
    ];

    const subgraph = [
      ...new Set([
        ...pathOath,
        ...pathSisters,
        ...pathViridi1,
        ...pathViridi2,
        ...brotherhoodNodes,
        ...sistersNodes,
        ...viridiNodes,
        ...shadowRingNodes,
      ]),
    ].filter((id) => id !== shadowStart);

    // Prerequisite & hidden targets so 80 randomized steps genuinely unlock, bridge,
    // cycle, weapon-set paint, unallocate, undo, and redo inside all 3 hidden clusters
    const prereqTargets = [20677, 53835, 29530, 24344, 1594, 28272];
    const hiddenUnlockTargets = [48549, 27512, 10451, 49819, 25226, 35965];
    const priorityTargets = [
      ...brotherhoodNodes,
      ...sistersNodes,
      ...viridiNodes,
      ...shadowRingNodes,
    ];

    const build = makeBuild('poe2', treePoe2, 'Shadow', [shadowStart]);
    resetStore(build, { treePaintMode: 'shared' });

    const rand = createMulberry32(0x5eed2026);
    const paintModes: PaintMode[] = ['shared', 'set1', 'set2'];
    const expectedPast: TreeLaneSnapshot[] = [];
    const expectedFuture: TreeLaneSnapshot[] = [];
    const MAX_HISTORY = 40;

    let undoCount = 0;
    let redoCount = 0;
    let mutations = 0;
    let sawWs1 = false;
    let sawWs2 = false;
    const allocatedHiddenSeen = new Set<number>();

    for (let step = 1; step <= 80; step++) {
      const state = useWebPobStore.getState();
      const prevBuild = state.build;
      const prevSnap = captureSnapshot(prevBuild);
      const roll = rand();

      if (expectedFuture.length > 0 && roll < 0.42) {
        // Redo & verify exact snapshot restoration
        state.redo();
        const expected = expectedFuture.pop()!;
        expectedPast.push(prevSnap);
        if (expectedPast.length > MAX_HISTORY) expectedPast.shift();
        const after = useWebPobStore.getState().build;
        expect(captureSnapshot(after), `poe2 fuzz step ${step} redo mismatch`).toEqual(expected);
        redoCount++;
      } else if (expectedPast.length > 0 && roll < 0.14) {
        // Undo & verify exact snapshot restoration
        state.undo();
        const expected = expectedPast.pop()!;
        expectedFuture.push(prevSnap);
        const after = useWebPobStore.getState().build;
        expect(captureSnapshot(after), `poe2 fuzz step ${step} undo mismatch`).toEqual(expected);
        undoCount++;
      } else if (roll < 0.34) {
        // Unallocate a currently allocated non-start node
        const allocatedNonStart = [
          ...prevBuild.tree.allocatedNodeIds.filter((id) => id !== shadowStart),
          ...prevBuild.tree.weaponSet1NodeIds,
          ...prevBuild.tree.weaponSet2NodeIds,
        ];
        if (allocatedNonStart.length > 0) {
          const target = allocatedNonStart[Math.floor(rand() * allocatedNonStart.length)]!;
          state.unallocatePassiveNode(target);
        } else {
          const target = prereqTargets[Math.floor(rand() * prereqTargets.length)]!;
          state.setTreePaintMode('shared');
          state.togglePassiveNode(target);
        }
        const nextBuild = useWebPobStore.getState().build;
        if (nextBuild !== prevBuild) {
          expectedPast.push(prevSnap);
          if (expectedPast.length > MAX_HISTORY) expectedPast.shift();
          expectedFuture.length = 0;
          mutations++;
        }
      } else {
        // Toggle passive node (multi-node allocate OR unallocate) in shared / set1 / set2
        const modeRoll = rand();
        const nextMode: PaintMode =
          modeRoll < 0.58 ? 'shared' : modeRoll < 0.8 ? paintModes[1]! : paintModes[2]!;
        state.setTreePaintMode(nextMode);

        const activeLaneIds =
          nextMode === 'shared'
            ? prevBuild.tree.allocatedNodeIds
            : nextMode === 'set1'
              ? [...prevBuild.tree.allocatedNodeIds, ...prevBuild.tree.weaponSet1NodeIds]
              : [...prevBuild.tree.allocatedNodeIds, ...prevBuild.tree.weaponSet2NodeIds];
        const activeUnlockSet = resolvePassiveUnlockSet(
          treePoe2,
          new Set(activeLaneIds),
          prevBuild.tree.masteryEffects,
          prevBuild.ascendancyId,
        );
        const allAllocated = new Set([
          ...prevBuild.tree.allocatedNodeIds,
          ...prevBuild.tree.weaponSet1NodeIds,
          ...prevBuild.tree.weaponSet2NodeIds,
        ]);
        const readyHidden = hiddenUnlockTargets.filter(
          (id) =>
            !allAllocated.has(id) &&
            areNodeUnlockConstraintsMet(treePoe2.nodes[id], activeUnlockSet, prevBuild.ascendancyId),
        );

        let target: number;
        const targetRoll = rand();
        if (readyHidden.length > 0 && targetRoll < 0.5) {
          target = readyHidden[Math.floor(rand() * readyHidden.length)]!;
        } else if (targetRoll < 0.35) {
          target = prereqTargets[Math.floor(rand() * prereqTargets.length)]!;
        } else {
          const pool = rand() < 0.75 ? priorityTargets : subgraph;
          target = pool[Math.floor(rand() * pool.length)]!;
        }
        useWebPobStore.getState().togglePassiveNode(target);

        const nextBuild = useWebPobStore.getState().build;
        if (nextBuild !== prevBuild) {
          expectedPast.push(prevSnap);
          if (expectedPast.length > MAX_HISTORY) expectedPast.shift();
          expectedFuture.length = 0;
          mutations++;
        }
      }

      const afterStep = useWebPobStore.getState().build;
      if (afterStep.tree.weaponSet1NodeIds.length > 0) sawWs1 = true;
      if (afterStep.tree.weaponSet2NodeIds.length > 0) sawWs2 = true;
      for (const id of [
        ...afterStep.tree.allocatedNodeIds,
        ...afterStep.tree.weaponSet1NodeIds,
        ...afterStep.tree.weaponSet2NodeIds,
      ]) {
        if (hiddenUnlockTargets.includes(id)) allocatedHiddenSeen.add(id);
      }
      assertAllGlobalInvariants(afterStep, treePoe2, {
        label: `poe2-fuzz-step-${step}`,
        checkRoundTrip: step % 10 === 0 || step === 80,
      });
    }

    expect(mutations).toBeGreaterThan(20);
    expect(undoCount).toBeGreaterThanOrEqual(3);
    expect(redoCount).toBeGreaterThanOrEqual(2);
    expect(sawWs1).toBe(true);
    expect(sawWs2).toBe(true);
    expect(allocatedHiddenSeen.size).toBeGreaterThanOrEqual(2);
  });

  it('PoE 1 3_30 Fuzz (60 mixed ops across Witch multi-ring subgraph with undo/redo)', () => {
    const witchStart = treePoe1.classStartNodeIds.Witch!;

    // Collect a deterministic ~50-node real multi-ring subgraph around Witch start
    const subgraph: number[] = [];
    const visited = new Set<number>([witchStart]);
    const queue: number[] = [witchStart];
    while (queue.length > 0 && subgraph.length < 52) {
      const cur = queue.shift()!;
      for (const nb of treePoe1.nodes[cur]?.adjacent ?? []) {
        if (visited.has(nb)) continue;
        const node = treePoe1.nodes[nb];
        if (!node || node.kind === 'start' || node.ascendancyId) continue;
        visited.add(nb);
        subgraph.push(nb);
        queue.push(nb);
        if (subgraph.length >= 52) break;
      }
    }
    expect(subgraph.length).toBeGreaterThanOrEqual(45);

    const build = makeBuild('poe1', treePoe1, 'Witch', [witchStart]);
    resetStore(build, { treePaintMode: 'shared' });

    const rand = createMulberry32(0x5eed1030);
    const expectedPast: TreeLaneSnapshot[] = [];
    const expectedFuture: TreeLaneSnapshot[] = [];
    const MAX_HISTORY = 40;

    let undoCount = 0;
    let redoCount = 0;
    let mutations = 0;

    for (let step = 1; step <= 60; step++) {
      const state = useWebPobStore.getState();
      const prevBuild = state.build;
      const prevSnap = captureSnapshot(prevBuild);
      const roll = rand();

      if (expectedFuture.length > 0 && roll < 0.45) {
        state.redo();
        const expected = expectedFuture.pop()!;
        expectedPast.push(prevSnap);
        if (expectedPast.length > MAX_HISTORY) expectedPast.shift();
        const after = useWebPobStore.getState().build;
        expect(captureSnapshot(after), `poe1 fuzz step ${step} redo mismatch`).toEqual(expected);
        redoCount++;
      } else if (expectedPast.length > 0 && roll < 0.18) {
        state.undo();
        const expected = expectedPast.pop()!;
        expectedFuture.push(prevSnap);
        const after = useWebPobStore.getState().build;
        expect(captureSnapshot(after), `poe1 fuzz step ${step} undo mismatch`).toEqual(expected);
        undoCount++;
      } else if (roll < 0.5) {
        const allocatedNonStart = prevBuild.tree.allocatedNodeIds.filter((id) => id !== witchStart);
        if (allocatedNonStart.length > 0) {
          const target = allocatedNonStart[Math.floor(rand() * allocatedNonStart.length)]!;
          state.unallocatePassiveNode(target);
        } else {
          const target = subgraph[Math.floor(rand() * subgraph.length)]!;
          state.togglePassiveNode(target);
        }
        const nextBuild = useWebPobStore.getState().build;
        if (nextBuild !== prevBuild) {
          expectedPast.push(prevSnap);
          if (expectedPast.length > MAX_HISTORY) expectedPast.shift();
          expectedFuture.length = 0;
          mutations++;
        }
      } else {
        const target = subgraph[Math.floor(rand() * subgraph.length)]!;
        state.togglePassiveNode(target);
        const nextBuild = useWebPobStore.getState().build;
        if (nextBuild !== prevBuild) {
          expectedPast.push(prevSnap);
          if (expectedPast.length > MAX_HISTORY) expectedPast.shift();
          expectedFuture.length = 0;
          mutations++;
        }
      }

      const afterStep = useWebPobStore.getState().build;
      assertAllGlobalInvariants(afterStep, treePoe1, {
        label: `poe1-fuzz-step-${step}`,
        checkRoundTrip: step % 10 === 0 || step === 60,
      });
    }

    expect(mutations).toBeGreaterThan(20);
    expect(undoCount).toBeGreaterThanOrEqual(3);
    expect(redoCount).toBeGreaterThanOrEqual(2);
  });

  it('never synthesizes allocationOrder metadata on plain PoE 1 or PoE 2 builds across edits, history, spec switches, and share XML export', () => {
    const cases: Array<{ game: GameId; tree: PassiveTreeData; classId: string }> = [
      { game: 'poe1', tree: treePoe1, classId: 'Witch' },
      { game: 'poe2', tree: treePoe2, classId: 'Warrior' },
    ];

    const assertNoOrderMetadataAndCleanXml = (stage: string) => {
      const b = useWebPobStore.getState().build;
      expect(b.tree.allocationOrder, `${stage}: active tree.allocationOrder`).toBeUndefined();
      expect(b.tree.ascendancyAllocationOrder, `${stage}: active tree.ascendancyAllocationOrder`).toBeUndefined();
      for (const [idx, spec] of (b.treeSpecs ?? []).entries()) {
        expect(spec.allocationOrder, `${stage}: treeSpecs[${idx}].allocationOrder`).toBeUndefined();
        expect(spec.ascendancyAllocationOrder, `${stage}: treeSpecs[${idx}].ascendancyAllocationOrder`).toBeUndefined();
      }

      const directXml = buildToPobXml(b);
      const shareCode = encodeBuildToPobCode(b);
      const decodedXml = decodePobCodeToXml(shareCode);
      expect(directXml, `${stage}: direct XML webpobAllocationOrder`).not.toContain('webpobAllocationOrder');
      expect(directXml, `${stage}: direct XML webpobAscendancyOrder`).not.toContain('webpobAscendancyOrder');
      expect(decodedXml, `${stage}: decoded XML webpobAllocationOrder`).not.toContain('webpobAllocationOrder');
      expect(decodedXml, `${stage}: decoded XML webpobAscendancyOrder`).not.toContain('webpobAscendancyOrder');

      const roundTripped = importBuildFromCode(shareCode).build;
      expect(roundTripped.tree.allocationOrder, `${stage}: round-trip tree.allocationOrder`).toBeUndefined();
      expect(
        roundTripped.tree.ascendancyAllocationOrder,
        `${stage}: round-trip tree.ascendancyAllocationOrder`,
      ).toBeUndefined();
      for (const [idx, spec] of (roundTripped.treeSpecs ?? []).entries()) {
        expect(spec.allocationOrder, `${stage}: round-trip treeSpecs[${idx}].allocationOrder`).toBeUndefined();
        expect(
          spec.ascendancyAllocationOrder,
          `${stage}: round-trip treeSpecs[${idx}].ascendancyAllocationOrder`,
        ).toBeUndefined();
      }
    };

    for (const { game, tree, classId } of cases) {
      const startId = tree.classStartNodeIds[classId]!;
      const neighbors = tree.nodes[startId]!.adjacent.filter((id) => {
        const node = tree.nodes[id];
        return Boolean(node && node.kind !== 'start' && !node.ascendancyId && !node.unlockConstraint);
      });
      expect(neighbors.length).toBeGreaterThanOrEqual(2);
      const [nodeA, nodeB] = neighbors as [number, number];

      resetStore(makeBuild(game, tree, classId, [startId]), { treePaintMode: 'shared' });
      assertNoOrderMetadataAndCleanXml(`${game}:initial`);

      useWebPobStore.getState().togglePassiveNode(nodeA);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:allocate`);

      useWebPobStore.getState().unallocatePassiveNode(nodeA);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:unallocate`);

      useWebPobStore.getState().undo();
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:undo`);

      useWebPobStore.getState().redo();
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:redo`);

      // Allocate nodeA on Spec 0, add a clean Spec B with distinct nodeB, and verify real spec transitions.
      useWebPobStore.getState().togglePassiveNode(nodeA);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:spec0-allocate`);

      useWebPobStore.getState().addTreeSpec('Spec B', false);
      expect(useWebPobStore.getState().build.activeTreeSpecIndex).toBe(1);
      expect(useWebPobStore.getState().build.treeSpecs).toHaveLength(2);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(nodeA);

      useWebPobStore.getState().togglePassiveNode(nodeB);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(nodeB);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:specB-allocate`);

      useWebPobStore.getState().switchTreeSpec(0);
      expect(useWebPobStore.getState().build.activeTreeSpecIndex).toBe(0);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(nodeA);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(nodeB);
      assertNoOrderMetadataAndCleanXml(`${game}:switch-spec0`);

      useWebPobStore.getState().switchTreeSpec(1);
      expect(useWebPobStore.getState().build.activeTreeSpecIndex).toBe(1);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(nodeB);
      expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(nodeA);
      assertNoOrderMetadataAndCleanXml(`${game}:switch-spec1`);
    }
  });
});
