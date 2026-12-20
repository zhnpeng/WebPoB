import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PassiveNode, PassiveTreeData, TreeSpec } from './types.js';
import {
  buildAllocationOrderBadgeMap,
  hasSpecAllocationOrder,
  reconcileSpecAllocationOrder,
  sanitizeOrderIdsForSpec,
} from './passiveAllocationOrder.js';

function node(id: number, overrides: Partial<PassiveNode> = {}): PassiveNode {
  return { id, name: { en: `Node ${id}`, zh: `节点 ${id}` }, kind: 'small',
    x: 0, y: 0, stats: [], adjacent: [], ...overrides };
}

function graph(edges: readonly (readonly [number, number])[], overrides: PassiveNode[] = []): PassiveTreeData {
  const nodes: Record<number, PassiveNode> = { 1: node(1, { kind: 'start' }) };
  for (const override of overrides) nodes[override.id] = override;
  for (const [a, b] of edges) {
    nodes[a] ??= node(a);
    nodes[b] ??= node(b);
    nodes[a]!.adjacent.push(b);
    nodes[b]!.adjacent.push(a);
  }
  return { game: 'poe2', version: 'test', nodes, classStartNodeIds: { Test: 1 } };
}

function spec(allocatedNodeIds: number[], overrides: Partial<TreeSpec> = {}): TreeSpec {
  return { title: 'Test', treeVersion: 'test', allocatedNodeIds, weaponSet1NodeIds: [],
    weaponSet2NodeIds: [], masteryEffects: {}, ...overrides };
}

function reconcile(tree: PassiveTreeData, value: TreeSpec, appendedPath?: number[]) {
  return reconcileSpecAllocationOrder({ tree, spec: value, primaryRootIds: [1],
    ascendancyRootIds: [], appendedPath });
}

// Inductive connectivity check independent of the repair implementation: every next node must
// touch a legal predecessor in the already connected prefix (or an explicit start root).
function expectConnectedPrefixes(
  tree: PassiveTreeData, order: readonly number[], roots: readonly number[],
  canUnlock: (from: number, to: number) => boolean = () => true,
): void {
  const visited = new Set(roots);
  for (const id of order) {
    expect(visited.has(id), `duplicate or start node ${id}`).toBe(false);
    expect([...visited].some(from => canUnlock(from, id) && (
      tree.nodes[from]?.adjacent.includes(id) || tree.nodes[id]?.adjacent.includes(from)
    )), `node ${id} must connect to its preceding prefix`).toBe(true);
    visited.add(id);
  }
}

describe('passive allocation order: append and minimal deletion repair', () => {
  const tree = graph([[1, 2], [2, 3], [3, 4], [1, 5], [5, 6]]);

  it('appends a single adjacent click at N+1 without changing earlier steps', () => {
    const value = spec([1, 2, 5, 3], { allocationOrder: [2, 5] });
    const result = reconcile(tree, value, [3]);
    expect(result.allocationOrder).toEqual([2, 5, 3]);
    expectConnectedPrefixes(tree, result.allocationOrder, [1]);
    const badges = buildAllocationOrderBadgeMap(tree, { ...value, ...result }, [1], []);
    expect(badges.get(3)).toEqual({ step: 3, label: '3', kind: 'shared' });
    expect(value.allocationOrder).toEqual([2, 5]);
  });

  it('appends every newly allocated shortest-path node in click path order', () => {
    const value = spec([1, 5, 2, 3, 4], { allocationOrder: [5] });
    const result = reconcile(tree, value, [2, 3, 4]);
    expect(result.allocationOrder).toEqual([5, 2, 3, 4]);
    expectConnectedPrefixes(tree, result.allocationOrder, [1]);
  });

  it('compresses leaf deletion while preserving every surviving relative rank', () => {
    const value = spec([1, 2, 5, 3], { allocationOrder: [2, 5, 3, 4] });
    const result = reconcile(tree, value);
    expect(result.allocationOrder).toEqual([2, 5, 3]);
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], []).values()].map(b => b.step))
      .toEqual([1, 2, 3]);
    expectConnectedPrefixes(tree, result.allocationOrder, [1]);
  });

  it('removes a deleted trunk and its caller-pruned descendants from the sequence', () => {
    // Allocation mutation owns reachability pruning; the helper also supports intentional jumps.
    const value = spec([1, 5, 6], { allocationOrder: [2, 5, 3, 6, 4] });
    const result = reconcile(tree, value);
    expect(result.allocationOrder).toEqual([5, 6]);
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], []).values()].map(b => b.label))
      .toEqual(['1', '2']);
    expectConnectedPrefixes(tree, result.allocationOrder, [1]);
  });

  it('moves alternate bridge W ahead of Z after deleting a cycle bridge, preserving other branches', () => {
    // Cycle: start -> deleted bridge 2 -> Z (3) -> W (4) -> start.
    const cycle = graph([[1, 2], [2, 3], [3, 4], [4, 1], [1, 5], [5, 6]]);
    const previous = [2, 3, 5, 4, 6];
    expectConnectedPrefixes(cycle, previous, [1]);
    const result = reconcile(cycle, spec([1, 3, 4, 5, 6], { allocationOrder: previous }));
    expect(result.allocationOrder).toEqual([5, 4, 3, 6]);
    expect(result.allocationOrder.filter(id => id === 5 || id === 6)).toEqual([5, 6]);
    expectConnectedPrefixes(cycle, result.allocationOrder, [1]);
    expect(reconcile(cycle, spec([1, 3, 4, 5, 6], result))).toEqual(result);
  });
});

describe('passive allocation order: weapon sets and ascendancies', () => {
  it('numbers shared, WS1, WS2, and WS3 nodes with one continuous primary sequence and isolates WS3 prerequisites', () => {
    const tree = graph([[1, 2], [2, 3], [2, 4], [2, 5], [2, 8], [3, 6], [4, 7], [8, 9], [3, 9]]);
    const value = spec([1, 2, 5], {
      weaponSet1NodeIds: [3, 6],
      weaponSet2NodeIds: [4, 7],
      weaponSet3NodeIds: [8, 9],
      allocationOrder: [2, 3, 9, 4, 8, 5, 7, 6],
    });
    // Node 9 (WS3) cannot unlock via node 3 (WS1); it must wait until node 8 (WS3) unlocks it.
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], [])]).toEqual([
      [2, { step: 1, label: '1', kind: 'shared' }],
      [3, { step: 2, label: '2', kind: 'set1' }],
      [4, { step: 3, label: '3', kind: 'set2' }],
      [8, { step: 4, label: '4', kind: 'set3' }],
      [9, { step: 5, label: '5', kind: 'set3' }],
      [5, { step: 6, label: '6', kind: 'shared' }],
      [7, { step: 7, label: '7', kind: 'set2' }],
      [6, { step: 8, label: '8', kind: 'set1' }],
    ]);
  });

  it('numbers shared, WS1, and WS2 nodes with one continuous primary sequence', () => {
    const tree = graph([[1, 2], [2, 3], [2, 4], [2, 5], [3, 6], [4, 7]]);
    const value = spec([1, 2, 5], { weaponSet1NodeIds: [3, 6], weaponSet2NodeIds: [4, 7],
      allocationOrder: [2, 3, 4, 5, 7, 6] });
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], [])]).toEqual([
      [2, { step: 1, label: '1', kind: 'shared' }],
      [3, { step: 2, label: '2', kind: 'set1' }],
      [4, { step: 3, label: '3', kind: 'set2' }],
      [5, { step: 4, label: '4', kind: 'shared' }],
      [7, { step: 5, label: '5', kind: 'set2' }],
      [6, { step: 6, label: '6', kind: 'set1' }],
    ]);
  });

  it.each([1, 2] as const)('WS%s cannot unlock the opposite set before its shared prerequisite', set => {
    const tree = graph([[1, 2], [2, 3], [3, 4], [2, 5], [5, 4]]);
    const value = spec([1, 2, 5], {
      weaponSet1NodeIds: set === 1 ? [3] : [4],
      weaponSet2NodeIds: set === 2 ? [3] : [4], allocationOrder: [2, 3, 4, 5],
    });
    const result = reconcile(tree, value);
    expect(result.allocationOrder).toEqual([2, 3, 5, 4]);
    const shared = new Set([1, ...value.allocatedNodeIds]);
    const lane = (id: number) => value.weaponSet1NodeIds.includes(id) ? 1 : 2;
    expectConnectedPrefixes(tree, result.allocationOrder, [1],
      (from, to) => shared.has(from) || (!shared.has(to) && lane(from) === lane(to)));
  });

  it('never unlocks a shared node through an exclusive weapon-set node', () => {
    const tree = graph([[1, 2], [2, 3], [3, 4], [2, 5], [5, 4]]);
    const value = spec([1, 2, 4, 5], { weaponSet1NodeIds: [3], allocationOrder: [2, 3, 4, 5] });
    expect(reconcile(tree, value).allocationOrder).toEqual([2, 3, 5, 4]);
  });

  it('preserves ascendancy A-numbering while tagging weapon-set-only ascendancy leaves with weaponSet', () => {
    const tree = graph([[1, 2], [10, 11], [11, 12], [12, 13], [12, 14], [12, 15]], [
      node(10, { kind: 'start', ascendancyId: 'MasterAtArms' }),
      node(11, { ascendancyId: 'MasterAtArms' }),
      node(12, { kind: 'notable', ascendancyId: 'MasterAtArms' }),
      node(13, { ascendancyId: 'MasterAtArms' }),
      node(14, { ascendancyId: 'MasterAtArms' }),
      node(15, { ascendancyId: 'MasterAtArms' }),
    ]);
    const value = spec([1, 10, 11, 12], {
      weaponSet1NodeIds: [13],
      weaponSet2NodeIds: [14],
      weaponSet3NodeIds: [15],
      ascendancyAllocationOrder: [11, 12, 13, 14, 15],
    });
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], [10])]).toEqual([
      [11, { step: 1, label: 'A1', kind: 'asc' }],
      [12, { step: 2, label: 'A2', kind: 'asc' }],
      [13, { step: 3, label: 'A3', kind: 'asc', weaponSet: 1 }],
      [14, { step: 4, label: 'A4', kind: 'asc', weaponSet: 2 }],
      [15, { step: 5, label: 'A5', kind: 'asc', weaponSet: 3 }],
    ]);
  });

  it('gives shared membership precedence when a node is also in a weapon set', () => {
    const tree = graph([[1, 2], [2, 3]]);
    const value = spec([1, 2], { weaponSet1NodeIds: [2], weaponSet2NodeIds: [3] });
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], [])]).toEqual([
      [2, { step: 1, label: '1', kind: 'shared' }], [3, { step: 2, label: '2', kind: 'set2' }],
    ]);
  });

  it('numbers primary Ascendancy and Bloodline independently and never cross-unlocks them', () => {
    const main = [100, 101, 102, 103].map(id => node(id, {
      kind: id === 100 ? 'start' : 'notable', ascendancyId: 'TestAscendancy',
    }));
    const bloodline = [200, 201, 202, 203].map(id => node(id, {
      kind: id === 200 ? 'start' : 'notable', ascendancyId: 'bloodline_test',
    }));
    const tree = graph([[1, 2], [100, 101], [100, 103], [103, 102],
      [200, 201], [200, 203], [203, 202], [101, 202], [201, 102]], [...main, ...bloodline]);
    tree.game = 'poe1';
    const value = spec([1, 2, ...main.map(n => n.id), ...bloodline.map(n => n.id)], {
      allocationOrder: [1, 2, 101], ascendancyAllocationOrder: [100, 200, 101, 201, 102, 202, 103, 203],
    });
    const result = reconcileSpecAllocationOrder({ tree, spec: value,
      primaryRootIds: [1], ascendancyRootIds: [100, 200] });
    expect(result.allocationOrder).toEqual([2]);
    expect(result.ascendancyAllocationOrder).toEqual([101, 201, 103, 102, 203, 202]);
    expectConnectedPrefixes(tree, result.ascendancyAllocationOrder.filter(id => id < 200), [100]);
    expectConnectedPrefixes(tree, result.ascendancyAllocationOrder.filter(id => id > 200), [200]);
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], [100, 200])]).toEqual([
      [2, { step: 1, label: '1', kind: 'shared' }],
      [101, { step: 1, label: 'A1', kind: 'asc' }],
      [201, { step: 1, label: 'B1', kind: 'bloodline' }],
      [103, { step: 2, label: 'A2', kind: 'asc' }],
      [102, { step: 3, label: 'A3', kind: 'asc' }],
      [203, { step: 2, label: 'B2', kind: 'bloodline' }],
      [202, { step: 3, label: 'B3', kind: 'bloodline' }],
    ]);
  });
});

describe('passive allocation order: initialization and exceptional nodes', () => {
  it('preserves jump-allocated notables and unknown cluster IDs after the connected phase', () => {
    const tree = graph([[1, 2], [2, 3], [20, 21]], [node(20, { kind: 'notable' }), node(30, { kind: 'notable' })]);
    tree.game = 'poe1';
    const value = spec([1, 2, 3, 20, 21, 30], { clusterNodeIds: [65536, 65537],
      allocationOrder: [30, 2, 3, 65537, 20, 21, 65536] });
    expect(reconcile(tree, value).allocationOrder).toEqual([2, 3, 30, 65537, 20, 21, 65536]);
    expect([...buildAllocationOrderBadgeMap(tree, value, [1], []).keys()]).toContain(65537);
  });

  it('initializes old builds with deterministic primary and Ascendancy BFS orders', () => {
    const tree = graph([[1, 5], [1, 2], [2, 4], [5, 3], [100, 103], [100, 101], [101, 102]],
      [100, 101, 102, 103].map(id => node(id, { kind: id === 100 ? 'start' : 'small', ascendancyId: 'Test' })));
    const value = spec([103, 3, 5, 102, 1, 4, 2, 101, 100]);
    const input = { tree, spec: value, primaryRootIds: [1], ascendancyRootIds: [100] };
    const result = reconcileSpecAllocationOrder(input);
    expect(result).toEqual({ allocationOrder: [2, 5, 4, 3], ascendancyAllocationOrder: [101, 103, 102] });
    expectConnectedPrefixes(tree, result.allocationOrder, [1]);
    expectConnectedPrefixes(tree, result.ascendancyAllocationOrder, [100]);
    expect(reconcileSpecAllocationOrder({ ...input, spec: { ...value, allocatedNodeIds: [...value.allocatedNodeIds].reverse() } }))
      .toEqual(result);
  });

  it('initializes from all active class roots regardless of root input order', () => {
    const tree = graph([[1, 2], [10, 11], [2, 3], [11, 12]], [node(10, { kind: 'start' })]);
    const value = spec([1, 10, 12, 3, 11, 2]);
    const result = reconcileSpecAllocationOrder({ tree, spec: value, primaryRootIds: [10, 1], ascendancyRootIds: [] });
    expect(result.allocationOrder).toEqual([2, 11, 3, 12]);
    expectConnectedPrefixes(tree, result.allocationOrder, [1, 10]);
  });

  it('canonicalizes shadow allocations, prior ranks, appended paths, and roots without duplicates', () => {
    const tree = graph([[1, 20], [2, 30]], [
      node(10, { kind: 'start', isClassOptionShadow: true, shadowOfNodeId: 1 }),
      node(20, { isClassOptionShadow: true, shadowOfNodeId: 2 }),
      node(30, { isClassOptionShadow: true, shadowOfNodeId: 3 }), node(3),
    ]);
    const value = spec([10, 1, 20, 2, 30, 3], { allocationOrder: [20, 2] });
    const result = reconcileSpecAllocationOrder({ tree, spec: value, primaryRootIds: [10, 1],
      ascendancyRootIds: [], appendedPath: [30, 3] });
    expect(result.allocationOrder).toEqual([2, 3]);
    expect([...buildAllocationOrderBadgeMap(tree, value, [10], [])]).toEqual([
      [2, { step: 1, label: '1', kind: 'shared' }], [3, { step: 2, label: '2', kind: 'shared' }],
    ]);
  });

  it('accepts one-way adjacency and excludes unlisted start nodes and invalid allocations', () => {
    const tree = graph([], [node(2, { adjacent: [1, 3] }), node(3), node(9, { kind: 'start' })]);
    const result = reconcile(tree, spec([1, 9, 3, 2, 0, -1, 1.5, NaN]));
    expect(result.allocationOrder).toEqual([2, 3]);
    expectConnectedPrefixes(tree, result.allocationOrder, [1]);
    expect(reconcile(tree, spec([1, 9]))).toEqual({ allocationOrder: [], ascendancyAllocationOrder: [] });
  });
});

describe('serialized allocation metadata helpers', () => {
  it('filters unsafe, non-positive, non-allocated and duplicate IDs without reordering or mutation', () => {
    const raw = [3, 2, 3, 0, -1, 2.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 99, 65536];
    const before = [...raw];
    expect(sanitizeOrderIdsForSpec(raw, new Set([...raw.filter(Number.isFinite), 1])))
      .toEqual([3, 2, 99, 65536]);
    expect(sanitizeOrderIdsForSpec(raw, new Set([2, 3, 65536]))).toEqual([3, 2, 65536]);
    expect(raw).toEqual(before);
  });

  it('omits absent and fully filtered metadata, and detects either nonempty order', () => {
    for (const raw of [undefined, [], [0, -1, 9]]) {
      expect(sanitizeOrderIdsForSpec(raw, new Set([1, 2]))).toBeUndefined();
    }
    expect(hasSpecAllocationOrder(undefined)).toBe(false);
    expect(hasSpecAllocationOrder({})).toBe(false);
    expect(hasSpecAllocationOrder({ allocationOrder: [], ascendancyAllocationOrder: [] })).toBe(false);
    expect(hasSpecAllocationOrder({ allocationOrder: [2] })).toBe(true);
    expect(hasSpecAllocationOrder({ ascendancyAllocationOrder: [101] })).toBe(true);
  });
});

// Read just the graph contract from the shipped compact payload, keeping core tests independent
// of the data package (which itself depends on core).
function shippedTree(game: 'poe1' | 'poe2', version: string): PassiveTreeData {
  const payload = JSON.parse(readFileSync(new URL(
    `../../../apps/web/public/data/${game}-tree-${version}.json`, import.meta.url,
  ), 'utf8')) as { classStartNodeIds: Record<string, number>; nodes: Array<{
    id: number; k: string; adj: number[]; asc?: string;
  }> };
  const starts = new Set(Object.values(payload.classStartNodeIds));
  return { game, version, classStartNodeIds: payload.classStartNodeIds,
    nodes: Object.fromEntries(payload.nodes.map(n => [n.id, node(n.id, {
      adjacent: n.adj, ascendancyId: n.asc,
      kind: starts.has(n.id) || n.k === 'S' ? 'start' : n.k === 'M' ? 'mastery' : 'small',
    })])) };
}

describe('shipped passive tree allocation order smoke checks', () => {
  it.each([['poe1', '3_30'], ['poe2', '1_0']] as const)(
    '%s %s keeps every path and repaired deletion prefix connected', (game, version) => {
      const tree = shippedTree(game, version);
      const root = tree.classStartNodeIds.Witch!;
      expect(root).toBeGreaterThan(0);
      expect(Object.keys(tree.nodes).length).toBeGreaterThan(1000);
      const parent = new Map<number, number | undefined>([[root, undefined]]);
      const queue = [root];
      let path: number[] = [];
      for (let cursor = 0; cursor < queue.length && path.length < 10; cursor++) {
        const id = queue[cursor]!;
        for (const neighbor of [...tree.nodes[id]!.adjacent].sort((a, b) => a - b)) {
          const next = tree.nodes[neighbor];
          if (!next || next.ascendancyId || next.kind === 'start' || next.kind === 'mastery' || parent.has(neighbor)) continue;
          parent.set(neighbor, id);
          queue.push(neighbor);
          const candidate: number[] = [];
          for (let step: number | undefined = neighbor; step !== undefined && step !== root; step = parent.get(step)) {
            candidate.unshift(step);
          }
          if (candidate.length > path.length) path = candidate;
        }
      }
      expect(path.length).toBeGreaterThanOrEqual(10);
      const initial = path.slice(0, 3);
      const value = spec([root, ...path], { treeVersion: version, allocationOrder: initial });
      const input = { tree, spec: value, primaryRootIds: [root], ascendancyRootIds: [] };
      const result = reconcileSpecAllocationOrder({ ...input, appendedPath: path.slice(3) });
      expect(result.allocationOrder).toEqual(path);
      expectConnectedPrefixes(tree, result.allocationOrder, [root]);

      // Delete a middle node and cascade-prune its descendants on this shortest path.
      const surviving = path.slice(0, 5);
      const repaired = reconcileSpecAllocationOrder({ ...input,
        spec: { ...value, ...result, allocatedNodeIds: [root, ...surviving] } });
      expect(repaired.allocationOrder).toEqual(surviving);
      expectConnectedPrefixes(tree, repaired.allocationOrder, [root]);
      expect([...buildAllocationOrderBadgeMap(tree,
        { ...value, ...repaired, allocatedNodeIds: [root, ...surviving] }, [root], [],
      ).values()].map(b => b.step)).toEqual([1, 2, 3, 4, 5]);
    },
  );
});
