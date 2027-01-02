import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameId, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { buildJumpAuthorizedNodeSet, canAllocateDisconnectedNode } from './passiveJumpAlloc';
import { getPoe2WeaponSetTokens } from './poe2/weaponSetPalette';
import {
  buildTreeEdgeBatches,
  computeDuplicateVisibleCoordMetrics,
  isPoe2AnyAttributeNode,
  precomputePoe2AnyAttributeNodeIds,
  type TreeRenderEdge,
} from './treeRenderCache';

function node(id: number, x: number, y = 0, kind: PassiveNode['kind'] = 'small'): PassiveNode {
  return { id, x, y, kind, name: { en: String(id), zh: String(id) }, stats: [], adjacent: [] };
}

describe('Tree geometry and attribute caches', () => {
  it('counts repeated rounded tenths beyond the first and ignores hidden coordinates', () => {
    const visible = [
      { x: 10, y: 20 }, { x: 10.04, y: 20 }, { x: 10, y: 20.02 }, { x: 10.06, y: 20 },
      { x: -90000, y: 1 }, { x: -90000, y: 1 }, { x: 0, y: -91000 }, { x: 0, y: -91000 },
      { x: 13, y: 24, ascendancyName: 'Oracle' }, { x: 11, y: 21, ascendancyId: 'Oracle' },
    ];
    expect(computeDuplicateVisibleCoordMetrics(visible, { x: 10, y: 20 })).toEqual({
      duplicateVisibleCoordCount: 2, ascMaxProjectedRadius: 5,
    });
    expect(computeDuplicateVisibleCoordMetrics([{ x: 4, y: 4, ascendancyId: 'Oracle' }], null))
      .toEqual({ duplicateVisibleCoordCount: 0, ascMaxProjectedRadius: 6 });
    expect(computeDuplicateVisibleCoordMetrics([])).toEqual({ duplicateVisibleCoordCount: 0, ascMaxProjectedRadius: 0 });
  });

  it('recognizes only whole any-attribute stat lines on PoE 2 small nodes', () => {
    const nodes = [
      { ...node(1, 0), stats: ['Other stat', ' +12  TO any Attribute '] },
      { ...node(2, 0), stats: ['+5 to any Attribute while moving'] },
      { ...node(3, 0, 0, 'notable'), stats: ['+5 to any Attribute'] },
      { ...node(4, 0), stats: ['+5 to Strength'] },
    ];
    expect(isPoe2AnyAttributeNode(nodes[0]!, 'poe1')).toBe(false);
    expect(precomputePoe2AnyAttributeNodeIds(nodes.values(), 'poe2')).toEqual(new Set([1]));
    expect(precomputePoe2AnyAttributeNodeIds(nodes, 'poe1')).toEqual(new Set());
  });
});

function edge(a: PassiveNode, b: PassiveNode, isAscEdge = false): TreeRenderEdge {
  return { a, b, isAscEdge, arc: null };
}

describe('World-space tree edge batches', () => {
  afterEach(() => vi.unstubAllGlobals());
  const shared = node(1, 0);
  const set1 = node(3, 50);
  const set2 = node(4, 100);
  const set3 = node(5, 150);
  const inputs = {
    allocatedSet: new Set([1, 2]), set1Set: new Set([3, 6]), set2Set: new Set([4]), set3Set: new Set([5]),
    activeWeaponSet: 1 as const, isPoe2: false,
    edges: [
      edge(shared, node(2, 20)), edge(shared, node(2, 10), true), edge(shared, node(7, 15), true),
      edge(shared, set1), edge(set2, shared), edge(shared, set3), edge(set1, node(6, 75)),
      edge(set1, set2), edge(node(10, 10, 10, 'start'), node(11, 11, 11, 'start')),
    ],
  };

  it('keeps indices without Path2D, skips hub pairs and ignores weapon sets in PoE 1', () => {
    const { inactiveMainChunks, inactiveAsc, activeBatches } = buildTreeEdgeBatches(inputs);
    expect(inactiveMainChunks.flatMap(c => c.edgeIndices).sort()).toEqual([3, 4, 5, 6, 7]);
    expect(inactiveMainChunks.every(c => c.path === null)).toBe(true);
    expect(inactiveAsc).toMatchObject({ path: null, edgeIndices: [2], strokeStyle: 'rgba(128, 114, 88, 0.38)' });
    expect(activeBatches).toMatchObject([
      { path: null, edgeIndices: [0], strokeStyle: '#e8bc72' },
      { path: null, edgeIndices: [1], strokeStyle: '#fbbf24' },
    ]);
  });

  it.each([1, 2, 3] as const)('batches solid set %i and dashes the remaining PoE 2 sets', activeWeaponSet => {
    const { inactiveMainChunks, activeBatches } = buildTreeEdgeBatches({ ...inputs, activeWeaponSet, isPoe2: true });
    expect(inactiveMainChunks.flatMap(c => c.edgeIndices)).toEqual([7]);
    expect(activeBatches).toHaveLength(5);
    for (const set of [1, 2, 3] as const) {
      const colors = getPoe2WeaponSetTokens(set);
      const active = set === activeWeaponSet;
      const batch = activeBatches.find(b => b.strokeStyle === (active ? colors.stroke : colors.inactiveEdge));
      expect(batch?.edgeIndices).toEqual(set === 1 ? [3, 6] : [set + 2]);
      expect(batch?.dashPattern).toEqual(active ? undefined : [7, 5]);
    }
  });

  it('partitions the world into 16 non-overlapping index groups covering every endpoint', () => {
    const edges = Array.from({ length: 64 }, (_, i) => {
      const x = i % 8 * 100 - 400;
      const y = Math.floor(i / 8) * 100 - 400;
      return edge(node(20, x, y), node(21, x + 5, y - 5));
    });
    const { inactiveMainChunks } = buildTreeEdgeBatches({ ...inputs, edges });
    expect(inactiveMainChunks).toHaveLength(16);
    expect(inactiveMainChunks.flatMap(c => c.edgeIndices).sort((a, b) => a - b)).toEqual([...edges.keys()]);
    for (const chunk of inactiveMainChunks) {
      expect(chunk.edgeIndices).toHaveLength(4);
      for (const i of chunk.edgeIndices) {
        const { a, b } = edges[i]!;
        expect(chunk.minX <= a.x && chunk.maxX >= b.x && chunk.minY <= b.y && chunk.maxY >= a.y).toBe(true);
      }
    }
  });

  it('starts a new subpath per edge and conservatively bounds curved orbit edges', () => {
    class RecordingPath {
      calls: unknown[][] = [];
      moveTo(...args: number[]) { this.calls.push(['move', ...args]); }
      lineTo(...args: number[]) { this.calls.push(['line', ...args]); }
      arc(...args: (number | boolean)[]) { this.calls.push(['arc', ...args]); }
    }
    vi.stubGlobal('Path2D', RecordingPath);
    const arc = { cx: 10, cy: 20, radius: 30, startAngle: 0, endAngle: -Math.PI / 2, anticlockwise: true };
    const curve = { ...edge(node(10, 40, 20), node(11, 10, -10)), arc };
    const edges = [curve, edge(curve.b, curve.a), edge(shared, node(2, 10))];
    const { inactiveMainChunks, activeBatches } = buildTreeEdgeBatches({ ...inputs, edges });
    expect(inactiveMainChunks).toMatchObject([{
      minX: -20, maxX: 40, minY: -10, maxY: 50, edgeIndices: [0, 1],
      path: { calls: [
        ['move', 40, 20], ['arc', 10, 20, 30, 0, -Math.PI / 2, true], ['move', 10, -10], ['line', 40, 20],
      ] },
    }]);
    expect(activeBatches[0]?.path).toMatchObject({ calls: [['move', 0, 0], ['line', 10, 0]] });
  });

  it('batches PoE 2 Abyssal and Kalguuran in-radius edges with common-owner gating, active weapon-set glow, and crossing neutrality', () => {
    const a1 = node(101, 0, 0);
    const a2 = node(102, 50, 0);
    const a3 = node(103, 100, 0);
    const aWs1 = node(104, 150, 0);
    const aWs2 = node(105, 175, 0);
    const k1 = node(201, 200, 0);
    const k2 = node(202, 250, 0);
    const k3 = node(203, 300, 0);
    const otherOwnerAbyss = node(401, 350, 0);
    const outside = node(301, 400, 0);
    const edges = [
      edge(a1, a2), // 0: allocated shared Abyssal edge (socket 10)
      edge(a2, a3), // 1: unallocated Abyssal edge (socket 10)
      edge(a1, outside), // 2: allocated edge crossing outside Abyssal radius -> normal gold
      edge(k1, k2), // 3: allocated Kalguuran small-to-small edge (socket 20)
      edge(k2, k3), // 4: unallocated Kalguuran small-to-small edge (socket 20)
      edge(k3, outside), // 5: unallocated edge crossing outside Kalguuran radius -> normal inactive
      edge(a1, aWs1), // 6: active weapon-set 1 edge inside Abyssal radius -> set1 stroke + Abyss glow
      edge(a1, aWs2), // 7: inactive weapon-set 2 edge inside Abyssal radius -> dashed inactive, no glow
      edge(a1, otherOwnerAbyss), // 8: allocated edge across two different Abyssal socket owners -> normal gold
    ];
    const timelessOwnerByNode = new Map([
      [101, { ownerSocketId: 10, theme: 'abyss' as const }],
      [102, { ownerSocketId: 10, theme: 'abyss' as const }],
      [103, { ownerSocketId: 10, theme: 'abyss' as const }],
      [104, { ownerSocketId: 10, theme: 'abyss' as const }],
      [105, { ownerSocketId: 10, theme: 'abyss' as const }],
      [201, { ownerSocketId: 20, theme: 'kalguur' as const }],
      [202, { ownerSocketId: 20, theme: 'kalguur' as const }],
      [203, { ownerSocketId: 20, theme: 'kalguur' as const }],
      [401, { ownerSocketId: 30, theme: 'abyss' as const }],
    ]);
    const result = buildTreeEdgeBatches({
      edges,
      allocatedSet: new Set([101, 102, 201, 202, 301, 401]),
      set1Set: new Set([104]),
      set2Set: new Set([105]),
      set3Set: new Set(),
      activeWeaponSet: 1,
      isPoe2: true,
      timelessOwnerByNode,
    });
    expect(result.activeBatches.find(b => b.strokeStyle === '#bef264')).toMatchObject({
      edgeIndices: [0],
      glowColor: '#84cc16',
    });
    expect(result.activeBatches.find(b => b.strokeStyle === '#7dd3fc')).toMatchObject({
      edgeIndices: [3],
      glowColor: '#38bdf8',
    });
    expect(result.activeBatches.find(b => b.strokeStyle === '#e8bc72')?.edgeIndices).toEqual([2, 8]);
    const ws1Colors = getPoe2WeaponSetTokens(1);
    const ws2Colors = getPoe2WeaponSetTokens(2);
    expect(result.activeBatches.find(b => b.strokeStyle === ws1Colors.stroke)).toMatchObject({
      edgeIndices: [6],
      glowColor: '#84cc16',
    });
    const inactiveWs2 = result.activeBatches.find(b => b.strokeStyle === ws2Colors.inactiveEdge);
    expect(inactiveWs2).toMatchObject({
      edgeIndices: [7],
      dashPattern: [7, 5],
    });
    expect(inactiveWs2?.glowColor).toBeUndefined();
    expect(result.inactiveThemedBatches).toMatchObject([
      { edgeIndices: [1], strokeStyle: 'rgba(34, 197, 94, 0.44)' },
      { edgeIndices: [4], strokeStyle: 'rgba(56, 189, 248, 0.36)' },
    ]);
    expect(result.inactiveMainChunks.flatMap(c => c.edgeIndices)).toEqual([5]);

    // Imported dual-weapon-set node (#104 in BOTH set 1 and set 2): active set 2 must win over inactive set 1.
    const dualSet2 = buildTreeEdgeBatches({
      edges: [edge(a1, aWs1)],
      allocatedSet: new Set([101]),
      set1Set: new Set([104]),
      set2Set: new Set([104]),
      set3Set: new Set(),
      activeWeaponSet: 2,
      isPoe2: true,
      timelessOwnerByNode,
    });
    expect(dualSet2.activeBatches).toHaveLength(1);
    expect(dualSet2.activeBatches[0]).toMatchObject({
      edgeIndices: [0],
      strokeStyle: ws2Colors.stroke,
      glowColor: '#84cc16',
    });
    expect(dualSet2.activeBatches[0]?.dashPattern).toBeUndefined();

    const dualSet3 = buildTreeEdgeBatches({
      edges: [edge(a1, aWs1)],
      allocatedSet: new Set([101]),
      set1Set: new Set([104]),
      set2Set: new Set([104]),
      set3Set: new Set(),
      activeWeaponSet: 3,
      isPoe2: true,
      timelessOwnerByNode,
    });
    expect(dualSet3.activeBatches).toHaveLength(1);
    expect(dualSet3.activeBatches[0]).toMatchObject({
      edgeIndices: [0],
      strokeStyle: ws1Colors.inactiveEdge,
      dashPattern: [7, 5],
    });
    expect(dualSet3.activeBatches[0]?.glowColor).toBeUndefined();
  });
});

function jumpFixture(game: GameId) {
  const build = createEmptyBuild(game);
  const tree: PassiveTreeData = {
    game, version: game === 'poe1' ? '3_30' : '0_5', classStartNodeIds: { Witch: 1 },
    bounds: { minX: -8000, maxX: 8000, minY: -8000, maxY: 8000 },
    nodes: {
      1: node(1, 0, 0, 'start'), 2: node(2, 0, 0, 'jewel'), 3: node(3, 6000, 0, 'jewel'),
      4: node(4, 100), 5: node(5, 110, 0, 'keystone'), 6: node(6, 120), 7: node(7, 6005),
      8: node(8, game === 'poe1' ? 1350 : 1850, 0, 'notable'),
      9: { ...node(9, 50), isClassOptionShadow: true },
      10: { ...node(10, -4000, 0, 'keystone'), name: { en: 'Chaos Inoculation', zh: '异灵之体' } },
      11: node(11, -3900), 12: node(12, -3890, 0, 'keystone'),
      13: { ...node(13, -3990), ascendancyId: 'Oracle' },
      14: { ...node(14, -3950), isClassOptionShadow: true },
      15: { ...node(15, 5, 0, 'notable'), ascendancyId: 'Oracle', name: { en: 'Entwined Realities', zh: '纠缠实相' } },
      16: { ...node(16, 10, 0, 'notable'), ascendancyId: 'Oracle', name: { en: 'The Unseen Path', zh: '无踪之道' } },
    },
  };
  return { build, tree };
}

describe('Disconnected jump allocation snapshot', () => {
  const remote = 'Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree';
  it.each([
    ['poe1', 'Intuitive Leap', 'Radius: Small', [4]],
    ['poe1', 'Thread of Hope', 'Only affects Passives in Medium Ring', [8]],
    ['poe1', 'Impossible Escape', remote, [11]],
    ['poe2', 'From Nothing', remote, [11, 12]],
    ['poe2', 'Controlled Metamorphosis', 'Only affects Passives in Large Ring', [8]],
    ['poe2', 'Entwined Realities', '', [11]],
  ] as const)('matches every %s node for %s', (game, name, mod, expected) => {
    const { build, tree } = jumpFixture(game);
    const allocated = new Set([1, 2, 6, 16]);
    if (name === 'Entwined Realities') {
      allocated.add(10);
      allocated.add(15);
    } else {
      const jewel: Item = {
        id: 'j', name, baseName: 'Diamond', slotType: 'Any', rarity: 'UNIQUE', quality: 0, implicits: [], explicits: [mod],
      };
      build.items.j = jewel;
      build.tree.socketedJewels = { 2: 'j', 3: 'j' };
    }
    const ids = buildJumpAuthorizedNodeSet(build, tree, allocated);
    expect(ids).toEqual(new Set(expected));
    for (const { id } of Object.values(tree.nodes)) {
      const direct = canAllocateDisconnectedNode(build, tree, id, allocated);
      expect(ids.has(id), String(id)).toBe(direct);
      expect(canAllocateDisconnectedNode(build, tree, id, allocated, ids)).toBe(direct);
      expect(canAllocateDisconnectedNode(id, build, tree, allocated, ids)).toBe(direct);
    }
    build.tree.socketedJewels = {};
    expect(canAllocateDisconnectedNode(expected[0], build, tree, allocated, ids)).toBe(true);
  });

  it('keeps The Unseen Path conditional on graph failure when using a snapshot', () => {
    const { build, tree } = jumpFixture('poe2');
    const allocated = new Set([1, 16]);
    const precomputedJumpSet = buildJumpAuthorizedNodeSet(build, tree, allocated);
    expect(precomputedJumpSet.size).toBe(0);
    expect(canAllocateDisconnectedNode(build, tree, 4, allocated, precomputedJumpSet)).toBe(false);
    const options = { precomputedJumpSet, graphUnreachable: true };
    expect(canAllocateDisconnectedNode(build, tree, 4, allocated, options)).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 5, allocated, options)).toBe(false);
  });
});
