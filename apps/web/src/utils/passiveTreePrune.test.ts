import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { importBuildFromCode } from '@webpob/codec';
import {
  collectEffectiveTreeRoots,
  createEmptyBuild,
  getAscendancyStartNodeId,
  getTreeForGame,
  hydrateCompactTree,
  registerTreeData,
  removePassiveNodeWithWeaponSets,
  type CompactTreePayload,
} from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';

vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Parameters<typeof createEmptyCalcOutput>[0]) =>
    createEmptyCalcOutput(build),
  ),
  computeHeatmapInWorker: vi.fn(async () => []),
  computeNodePowerInWorker: vi.fn(async () => ({ dpsDeltaPct: 0, ehpDeltaPct: 0 })),
  rankSupportGemsInWorker: vi.fn(async () => []),
  prewarmTimelessSearchWorker: vi.fn(),
  searchTimelessJewelsInWorker: vi.fn(async () => []),
}));

import { useWebPobStore } from '../store/useWebPobStore';

const DATA_DIR = path.resolve(process.cwd(), 'apps/web/public/data');
const NINJA_DIR = path.resolve(process.cwd(), 'fixtures/ninja');

function collectConnectedSubgraph(
  tree: ReturnType<typeof getTreeForGame>,
  startNodeId: number,
  targetCount: number,
  allowed?: (nodeId: number) => boolean,
): number[] {
  const visited = new Set<number>([startNodeId]);
  const queue: number[] = [startNodeId];
  const ordered: number[] = [];
  let head = 0;
  while (head < queue.length && ordered.length < targetCount) {
    const cur = queue[head++]!;
    if (cur !== startNodeId) ordered.push(cur);
    const node = tree.nodes[cur];
    if (!node) continue;
    for (const next of node.adjacent) {
      if (visited.has(next)) continue;
      if (allowed && !allowed(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return ordered;
}

describe('Passive tree deallocation anti-wipe 3-layer unit & real-fixture regressions', () => {
  beforeAll(() => {
    for (const file of fs.readdirSync(DATA_DIR).filter((f) => /^poe[12]-tree-.*\.json$/.test(f))) {
      const compact = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as CompactTreePayload;
      registerTreeData(hydrateCompactTree(compact));
    }
  });

  it('Scenario A: foreign-start Mercenary/Gemling 100+ node tree preserves main tree on ascendancy, leaf, and branch neck unallocation + undo', () => {
    const tree = getTreeForGame('poe2', '0_5');
    const mercStart = tree.classStartNodeIds['Mercenary']!;
    const witchStart = tree.classStartNodeIds['Witch']!;
    const gemlingStart = getAscendancyStartNodeId(tree, 'Gemling Legionnaire')!;

    // Collect 105 real main-tree nodes radiating from Witch start (Mercenary start 50986 has 0 allocated neighbors)
    const mainNodes = collectConnectedSubgraph(
      tree,
      witchStart,
      105,
      (id) => !tree.nodes[id]?.ascendancyId && tree.nodes[id]?.kind !== 'start' && id !== mercStart,
    );
    expect(mainNodes.length).toBeGreaterThanOrEqual(100);

    // Collect 8 real Gemling Legionnaire ascendancy nodes
    const ascNodes = collectConnectedSubgraph(
      tree,
      gemlingStart,
      8,
      (id) => Boolean(tree.nodes[id]?.ascendancyId),
    );
    expect(ascNodes.length).toBe(8);

    const build = createEmptyBuild('poe2');
    build.classId = 'Mercenary';
    build.ascendancyId = 'Gemling Legionnaire';
    build.tree = {
      title: 'Foreign Start Gemling',
      treeVersion: '0_5',
      allocatedNodeIds: [...mainNodes, ...ascNodes], // deliberately omit start IDs like real WeGame/PoB imports
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    };
    build.treeSpecs = [build.tree];
    build.activeTreeSpecIndex = 0;

    useWebPobStore.setState({ build, past: [], future: [], canUndo: false, canRedo: false, treePaintMode: 'shared' });

    const beforeTotal = useWebPobStore.getState().build.tree.allocatedNodeIds.length;
    const allocAndRoots = new Set([...mainNodes, ...ascNodes, witchStart, gemlingStart]);

    // 1. Unallocate a degree-1 ascendancy leaf -> ONLY that 1 ascendancy node removed; 100% of main tree intact
    const ascLeaf = ascNodes.find((id) => {
      const deg = tree.nodes[id]!.adjacent.filter((a) => allocAndRoots.has(a)).length;
      return deg === 1;
    })!;
    expect(ascLeaf).toBeDefined();
    useWebPobStore.getState().togglePassiveNode(ascLeaf);
    const afterAsc = useWebPobStore.getState().build.tree.allocatedNodeIds;
    expect(afterAsc).toHaveLength(beforeTotal - 1);
    expect(afterAsc).not.toContain(ascLeaf);
    for (const id of mainNodes) expect(afterAsc).toContain(id);

    // Undo restores ascendancy leaf
    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toHaveLength(beforeTotal);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(ascLeaf);

    // 2. Unallocate a degree-1 main-tree leaf -> ONLY that 1 leaf removed
    const mainLeaf = mainNodes.find((id) => {
      const deg = tree.nodes[id]!.adjacent.filter((a) => allocAndRoots.has(a)).length;
      return deg === 1;
    })!;
    expect(mainLeaf).toBeDefined();
    useWebPobStore.getState().togglePassiveNode(mainLeaf);
    const afterLeaf = useWebPobStore.getState().build.tree.allocatedNodeIds;
    expect(afterLeaf).toHaveLength(beforeTotal - 1);
    expect(afterLeaf).not.toContain(mainLeaf);

    // 3. Unallocate a branch neck node (neighbor of a leaf) -> prunes ONLY that small sub-branch, keeping > 90% of trunk & all ascendancy nodes
    const neckNode = tree.nodes[mainLeaf]!.adjacent.find(
      (id) => mainNodes.includes(id) && !tree.nodes[id]!.adjacent.includes(witchStart),
    )!;
    useWebPobStore.getState().undo();
    useWebPobStore.getState().togglePassiveNode(neckNode);
    const afterNeck = useWebPobStore.getState().build.tree.allocatedNodeIds;
    expect(afterNeck.length).toBeLessThan(beforeTotal);
    expect(afterNeck.length).toBeGreaterThan(80);
    for (const id of ascNodes) expect(afterNeck).toContain(id);
  });

  it('Scenario B: preserves isolated anointed, From Nothing / Thread of Hope / Unseen Path nodes when toggling unrelated nodes', () => {
    const tree = getTreeForGame('poe2', '0_5');
    const witchStart = tree.classStartNodeIds['Witch']!;
    const mainNodes = collectConnectedSubgraph(
      tree,
      witchStart,
      25,
      (id) => !tree.nodes[id]?.ascendancyId && tree.nodes[id]?.kind !== 'start',
    );
    const mainSet = new Set([witchStart, ...mainNodes]);
    // Pick 3 real distant notables completely disconnected from mainSet
    const isolatedNotables = Object.values(tree.nodes)
      .filter(
        (n) =>
          n.kind === 'notable' &&
          !n.ascendancyId &&
          !mainSet.has(n.id) &&
          n.adjacent.every((a) => !mainSet.has(a)),
      )
      .slice(0, 3)
      .map((n) => n.id);
    expect(isolatedNotables).toHaveLength(3);

    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.tree = {
      title: 'Isolated Nodes',
      treeVersion: '0_5',
      allocatedNodeIds: [witchStart, ...mainNodes, ...isolatedNotables],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    };
    useWebPobStore.setState({ build, past: [], future: [], canUndo: false, canRedo: false, treePaintMode: 'shared' });

    const leaf = mainNodes.find((id) => {
      const deg = tree.nodes[id]!.adjacent.filter((a) => mainSet.has(a)).length;
      return deg === 1;
    })!;
    useWebPobStore.getState().togglePassiveNode(leaf);
    const after = useWebPobStore.getState().build.tree.allocatedNodeIds;
    for (const iso of isolatedNotables) {
      expect(after).toContain(iso);
    }
    expect(after).not.toContain(leaf);
  });

  it('Scenario C: PoE 2 weapon-set bridged paths survive unrelated edits, prune cleanly on trunk sever, and restore via undo()', () => {
    const tree = getTreeForGame('poe2', '0_5');
    const witchStart = tree.classStartNodeIds['Witch']!;
    // Build a clean linear chain of 5 real adjacent main-tree nodes: witchStart -> n1 -> n2 -> n3 -> n4 -> n5
    const chain: number[] = [witchStart];
    for (let step = 0; step < 5; step++) {
      const prev = chain[chain.length - 1]!;
      const next = tree.nodes[prev]!.adjacent.find(
        (id) => !chain.includes(id) && !tree.nodes[id]?.ascendancyId && tree.nodes[id]?.kind !== 'start',
      )!;
      expect(next).toBeDefined();
      chain.push(next);
    }
    // Also grab an unrelated neighbor branch from witchStart
    const sideBranch = tree.nodes[witchStart]!.adjacent.find(
      (id) => !chain.includes(id) && !tree.nodes[id]?.ascendancyId && tree.nodes[id]?.kind !== 'start',
    )!;
    const [, n1, n2, n3, n4, n5] = chain;

    // Shared: witchStart, n1, n4, n5, sideBranch; WeaponSet1 bridges n1 -> n2 -> n3 -> n4
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.tree = {
      title: 'Weapon Set Bridge',
      treeVersion: '0_5',
      allocatedNodeIds: [witchStart, n1!, n4!, n5!, sideBranch],
      weaponSet1NodeIds: [n2!, n3!],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    };
    useWebPobStore.setState({ build, past: [], future: [], canUndo: false, canRedo: false, treePaintMode: 'shared' });

    // Unallocating unrelated sideBranch keeps ws1 bridge (n2, n3) and downstream shared (n4, n5) 100% intact
    useWebPobStore.getState().togglePassiveNode(sideBranch);
    let stateTree = useWebPobStore.getState().build.tree;
    expect(stateTree.allocatedNodeIds).toEqual([witchStart, n1, n4, n5]);
    expect(stateTree.weaponSet1NodeIds).toEqual([n2, n3]);

    // Severing shared trunk n1 cleanly prunes downstream shared (n4, n5) AND dangling ws1 bridge (n2, n3)
    useWebPobStore.getState().togglePassiveNode(n1!);
    stateTree = useWebPobStore.getState().build.tree;
    expect(stateTree.allocatedNodeIds).toEqual([witchStart]);
    expect(stateTree.weaponSet1NodeIds).toEqual([]);

    // Undo restores n1, n4, n5 AND ws1 bridge (n2, n3) in one step
    useWebPobStore.getState().undo();
    stateTree = useWebPobStore.getState().build.tree;
    expect(stateTree.allocatedNodeIds).toEqual([witchStart, n1, n4, n5]);
    expect(stateTree.weaponSet1NodeIds).toEqual([n2, n3]);
  });

  it('Layer 2 Real-Fixture Sweep: unallocating an ascendancy or leaf node across all fixtures/ninja PoE 1 & PoE 2 builds never wipes the tree', () => {
    const fixtureFiles = ['poe1-builds.json', 'poe2-builds.json', 'poe2-1_0-builds.json'];
    let tested = 0;

    for (const file of fixtureFiles) {
      const payload = JSON.parse(fs.readFileSync(path.join(NINJA_DIR, file), 'utf8')) as {
        builds: Array<{ id: string; pobCode: string }>;
      };
      for (const entry of payload.builds) {
        tested++;
        const { build } = importBuildFromCode(entry.pobCode);
        const tree = getTreeForGame(build.game, build.tree.treeVersion);
        const startId = tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
        const ascStartId = getAscendancyStartNodeId(tree, build.ascendancyId);
        const explicitRoots = ascStartId ? [startId, ascStartId] : [startId];
        const origCount = build.tree.allocatedNodeIds.length;
        expect(origCount, `${entry.id} should have rich allocated tree`).toBeGreaterThan(20);

        const fullSet = new Set([
          ...build.tree.allocatedNodeIds,
          ...build.tree.weaponSet1NodeIds,
          ...build.tree.weaponSet2NodeIds,
        ]);
        const roots = collectEffectiveTreeRoots(tree, fullSet, explicitRoots);
        const fullWithRoots = new Set([...fullSet, ...roots]);

        const mainBefore = build.tree.allocatedNodeIds.filter((id) => !tree.nodes[id]?.ascendancyId);
        // Exclude ascendancy unlock-gate notables (e.g. Oracle "The Unseen Path" or Spirit Walker
        // nodes referenced by another allocated node's unlockConstraint) whose removal intentionally
        // cascades to the nodes they unlock.
        const unlockGateIds = new Set<number>();
        for (const id of build.tree.allocatedNodeIds) {
          const constraintNodes = tree.nodes[id]?.unlockConstraint?.nodes;
          if (constraintNodes) {
            for (const reqId of constraintNodes) unlockGateIds.add(reqId);
          }
        }
        const ascLeaves = build.tree.allocatedNodeIds.filter((id) => {
          const n = tree.nodes[id];
          if (!n?.ascendancyId || id === ascStartId) return false;
          if (unlockGateIds.has(id)) return false;
          if (/the unseen path/i.test(n.name.en)) return false;
          return n.adjacent.filter((a) => fullWithRoots.has(a)).length === 1;
        });
        if (ascLeaves.length > 0) {
          const res = removePassiveNodeWithWeaponSets(tree, build.tree, explicitRoots, ascLeaves[0]!, 'shared');
          const mainAfter = res.allocatedNodeIds.filter((id) => !tree.nodes[id]?.ascendancyId);
          expect(mainAfter.length, `${entry.id} main tree must stay intact on ascendancy leaf removal`).toBe(
            mainBefore.length,
          );
          expect(origCount - res.allocatedNodeIds.length, `${entry.id} asc leaf delta`).toBe(1);
        }

        const mainLeaf = mainBefore.find((id) => {
          const n = tree.nodes[id];
          if (!n || n.kind === 'start') return false;
          return n.adjacent.filter((a) => fullWithRoots.has(a)).length === 1;
        });
        if (mainLeaf !== undefined) {
          const res = removePassiveNodeWithWeaponSets(tree, build.tree, explicitRoots, mainLeaf, 'shared');
          expect(origCount - res.allocatedNodeIds.length, `${entry.id} main leaf delta`).toBe(1);
          expect(res.allocatedNodeIds.length).toBeGreaterThan(10);
        }
      }
    }

    expect(tested).toBe(37);
  });
});
