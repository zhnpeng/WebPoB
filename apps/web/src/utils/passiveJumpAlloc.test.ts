import { describe, expect, it } from 'vitest';
import type { Build, Item, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import {
  canAllocateDisconnectedNode,
  hasEntwinedRealitiesAllocated,
  pruneInvalidJumpNodes,
  resolveEntwinedRealitiesRings,
} from './passiveJumpAlloc';

function makeTree(game: 'poe1' | 'poe2'): PassiveTreeData {
  return {
    game,
    version: game === 'poe2' ? '0_5' : '3_30',
    bounds: { minX: -5000, maxX: 5000, minY: -5000, maxY: 5000 },
    classStartNodeIds: { Druid: 1, Witch: 1 },
    nodes: {
      1: { id: 1, name: { en: 'Start', zh: '起点' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [2] },
      2: { id: 2, name: { en: 'Jewel Socket', zh: '珠宝插槽' }, kind: 'jewel', x: 500, y: 0, stats: [], adjacent: [1] },
      10: { id: 10, name: { en: 'Chaos Inoculation', zh: '异灵之体' }, kind: 'keystone', x: 3000, y: 0, stats: [], adjacent: [11] },
      11: { id: 11, name: { en: 'Near Keystone Small', zh: '基石旁小点' }, kind: 'small', x: 3400, y: 0, stats: [], adjacent: [10] },
      12: { id: 12, name: { en: 'Far From Keystone', zh: '远离基石' }, kind: 'notable', x: 4900, y: 0, stats: [], adjacent: [] },
      20: { id: 20, name: { en: 'Inside Ring', zh: '圆环内节点' }, kind: 'notable', x: game === 'poe2' ? 2350 : 1850, y: 0, stats: [], adjacent: [] },
      21: { id: 21, name: { en: 'Inside Hole', zh: '圆环内空洞' }, kind: 'small', x: 900, y: 0, stats: [], adjacent: [] },
      30: {
        id: 30,
        name: { en: 'Entwined Realities', zh: '纠缠实相' },
        kind: 'notable',
        ascendancyId: 'Oracle',
        x: -2000,
        y: -2000,
        stats: ['Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree'],
        adjacent: [],
      },
      31: {
        id: 31,
        name: { en: 'The Unseen Path', zh: '无踪之道' },
        kind: 'notable',
        ascendancyId: 'Oracle',
        x: -2100,
        y: -2000,
        stats: ['Walk the Paths Not Taken'],
        adjacent: [],
      },
    },
  };
}

function makeJewel(overrides: Partial<Item>): Item {
  return {
    id: 'jewel-1',
    name: 'From Nothing',
    baseName: 'Diamond',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [],
    ...overrides,
  };
}

describe('passiveJumpAlloc', () => {
  it('allows 1-point jump allocation inside From Nothing keystone radius without allocating the keystone itself', () => {
    const tree = makeTree('poe2');
    const build: Build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [1, 2];
    build.items['j-fn'] = makeJewel({
      id: 'j-fn',
      name: 'From Nothing',
      explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
    });
    build.tree.socketedJewels = { 2: 'j-fn' };

    expect(canAllocateDisconnectedNode(build, tree, 11)).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 10)).toBe(false); // keystone itself is not jump-allocated
    expect(canAllocateDisconnectedNode(build, tree, 12)).toBe(false); // outside radius
  });

  it('respects Controlled Metamorphosis annulus bounds (ring only, not inner hole)', () => {
    const tree = makeTree('poe2');
    const build: Build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [1, 2];
    build.items['j-cm'] = makeJewel({
      id: 'j-cm',
      name: 'Controlled Metamorphosis',
      explicits: [
        'Only affects Passives in Large Ring',
        'Passives in Radius can be Allocated without being connected to your tree',
      ],
    });
    build.tree.socketedJewels = { 2: 'j-cm' };

    // Socket at x=500; Large Ring in PoE 2 is [1025, 1650] -> node 20 at x=1850 (dist=1350) is inside ring; node 21 at x=900 (dist=400) is inside inner hole
    expect(canAllocateDisconnectedNode(build, tree, 20)).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 21)).toBe(false);
  });

  it('allows PoE 2 Oracle Entwined Realities jump allocation in Medium Radius of allocated Keystones and emits canvas rings', () => {
    const tree = makeTree('poe2');
    const build: Build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [1, 10, 30]; // Start + Chaos Inoculation Keystone + Entwined Realities

    expect(hasEntwinedRealitiesAllocated(build, tree)).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 11)).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 12)).toBe(false);
    const rings = resolveEntwinedRealitiesRings(build, tree);
    expect(rings).toHaveLength(1);
    expect(rings[0]!.affectedNodeIds).toContain(11);
  });

  it('allows PoE 2 Oracle The Unseen Path jump allocation for graph-unreachable nodes', () => {
    const tree = makeTree('poe2');
    const build: Build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [1, 31]; // Start + The Unseen Path

    expect(canAllocateDisconnectedNode(build, tree, 12, undefined, { graphUnreachable: true })).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 12, undefined, { graphUnreachable: false })).toBe(false);
  });

  it('allows PoE 1 Thread of Hope annulus jump allocation and ignores unallocated sockets', () => {
    const tree = makeTree('poe1');
    const build: Build = createEmptyBuild('poe1');
    build.tree.allocatedNodeIds = [1, 2];
    build.items['j-toh'] = makeJewel({
      id: 'j-toh',
      name: 'Thread of Hope',
      baseName: 'Crimson Jewel',
      explicits: [
        'Only affects Passives in Medium Ring',
        'Passives in Radius can be Allocated without being connected to your tree',
      ],
    });
    build.tree.socketedJewels = { 2: 'j-toh' };

    // PoE 1 3_30 Medium Ring is [1320, 1680]; socket at x=500 -> node 20 at x=1850 (dist=1350) is inside ring!
    expect(canAllocateDisconnectedNode(build, tree, 20)).toBe(true);
    expect(canAllocateDisconnectedNode(build, tree, 21)).toBe(false);

    // Unallocated socket does NOT grant jump
    build.tree.allocatedNodeIds = [1];
    expect(canAllocateDisconnectedNode(build, tree, 20)).toBe(false);
  });

  it('incrementally prunes disconnected jump nodes when unsocketing jump jewel or unallocating Entwined Realities without touching unrelated orphans or cluster nodes', () => {
    const tree = makeTree('poe2');
    // Unrelated pre-existing orphan (e.g. anointed notable) at node 12, and cluster node at 65540
    const prevBuild: Build = createEmptyBuild('poe2');
    prevBuild.tree.allocatedNodeIds = [1, 2, 11, 12, 65540];
    prevBuild.items['j-fn'] = makeJewel({
      id: 'j-fn',
      name: 'From Nothing',
      explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
    });
    prevBuild.tree.socketedJewels = { 2: 'j-fn' };

    // Unsocket From Nothing -> node 11 (depended on From Nothing) must be pruned, while 1, 2, unrelated 12, and cluster 65540 stay!
    const nextUnsocketed: Build = {
      ...prevBuild,
      tree: { ...prevBuild.tree, socketedJewels: {} },
    };
    const prunedAfterUnsocket = pruneInvalidJumpNodes(prevBuild, nextUnsocketed, tree, [1]);
    expect(prunedAfterUnsocket.allocatedNodeIds).toEqual([1, 2, 12, 65540]);

    // Unallocating Entwined Realities prunes disconnected node 11 around allocated Keystone 10, keeping connected nodes & unrelated 12
    const prevOracle: Build = createEmptyBuild('poe2');
    prevOracle.tree.allocatedNodeIds = [1, 10, 11, 12, 30];
    // Disconnect 10 from 11 in graph check by making 11 unreachable except via Entwined Realities
    tree.nodes[10]!.adjacent = [];
    tree.nodes[11]!.adjacent = [];
    const nextNoOracle: Build = {
      ...prevOracle,
      tree: { ...prevOracle.tree, allocatedNodeIds: [1, 10, 11, 12] },
    };
    const prunedOracle = pruneInvalidJumpNodes(prevOracle, nextNoOracle, tree, [1]);
    expect(prunedOracle.allocatedNodeIds).toEqual([1, 10, 12]);
  });
});
