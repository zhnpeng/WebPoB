import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Build, Item, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, findShortestPathToNode, hydrateCompactTree, removePassiveNodeWithWeaponSets } from '@webpob/data';
import { createPoe2SplitPersonalityItem } from '@webpob/calc';
import {
  canAllocateDisconnectedNode,
  hasEntwinedRealitiesAllocated,
  hasTheUnseenPathAllocated,
  pruneInvalidJumpNodes,
  resolveEntwinedRealitiesRings,
} from './passiveJumpAlloc';
import { socketJewelInBuild } from './itemBuildTransition';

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
  function splitFixture() {
    const tree = makeTree('poe2');
    tree.classStartNodeIds = { Monk: 1, Warrior: 40, Sorceress: 50 };
    tree.nodes[2]!.adjacent = [1, 3];
    tree.nodes[3] = { ...tree.nodes[2]!, id: 3, adjacent: [2] };
    for (const [id, kind, adjacent] of [
      [40, 'start', [41]], [41, 'small', [40, 42, 43]], [42, 'small', [41]],
      [43, 'small', [41]], [50, 'start', [51]], [51, 'small', [50]],
    ] as const) tree.nodes[id] = { ...tree.nodes[1]!, id, kind, adjacent: [...adjacent] };
    const build = createEmptyBuild('poe2');
    build.classId = 'Monk';
    const item = createPoe2SplitPersonalityItem('Warrior', 'split');
    build.items[item.id] = item;
    build.tree = { ...build.tree, allocatedNodeIds: [1, 2, 3, 41, 12], weaponSet1NodeIds: [42], weaponSet2NodeIds: [43], socketedJewels: { 3: item.id } };
    return { tree, build };
  }

  it('revokes unallocated alternate roots on unsocket and preserves unrelated orphans/anoints', () => {
    const { tree, build } = splitFixture();
    const next = { ...build, tree: { ...build.tree, socketedJewels: {} } };
    expect(pruneInvalidJumpNodes(build, next, tree, [1])).toEqual({ allocatedNodeIds: [1, 2, 3, 12], weaponSet1NodeIds: [], weaponSet2NodeIds: [] });
    // While the grant remains active, its unallocated virtual root supports all three branches.
    expect(pruneInvalidJumpNodes(build, build, tree, [1]).allocatedNodeIds).toEqual(build.tree.allocatedNodeIds);
  });

  it('prunes Set III alternate-start branches while preserving unrelated historical orphans', () => {
    const { tree, build } = splitFixture();
    build.tree.weaponSet3NodeIds = [43, 12];
    const next = { ...build, tree: { ...build.tree, socketedJewels: {} } };
    expect(pruneInvalidJumpNodes(build, next, tree, [1]).weaponSet3NodeIds).toEqual([12]);
    expect(pruneInvalidJumpNodes(build, build, tree, [1]).weaponSet3NodeIds).toEqual([43, 12]);
  });

  it('returns an explicit empty Set III array when only the previous build had one', () => {
    const { tree, build } = splitFixture();
    build.tree.weaponSet3NodeIds = [43];
    const next = { ...build, tree: { ...build.tree, weaponSet3NodeIds: undefined } };
    expect(pruneInvalidJumpNodes(build, next, tree, [1]).weaponSet3NodeIds).toEqual([]);
  });

  it('prunes the old class branch when the jewel changes variant', () => {
    const { tree, build } = splitFixture();
    const next = { ...build, items: { ...build.items, split: createPoe2SplitPersonalityItem('Sorceress', 'split') } };
    expect(pruneInvalidJumpNodes(build, next, tree, [1])).toEqual({ allocatedNodeIds: [1, 2, 3, 12], weaponSet1NodeIds: [], weaponSet2NodeIds: [] });
  });

  it('cutting the primary trunk revokes socket support and cannot bootstrap the foreign branch', () => {
    const { tree, build } = splitFixture();
    const next = { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 2) } };
    expect(pruneInvalidJumpNodes(build, next, tree, [1])).toEqual({ allocatedNodeIds: [1, 12], weaponSet1NodeIds: [], weaponSet2NodeIds: [] });
  });

  it('preserves historical foreign branches that never had an active start grant', () => {
    const { tree, build } = splitFixture();
    build.tree.socketedJewels = {};
    const next = { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 2) } };
    const pruned = pruneInvalidJumpNodes(build, next, tree, [1]);
    expect(pruned.allocatedNodeIds).toEqual([1, 41, 12]);
    expect(pruned.weaponSet1NodeIds).toEqual([42]);
    expect(pruned.weaponSet2NodeIds).toEqual([43]);
  });

  it('cascade-prunes a downstream jump ring after revoking its foreign-start socket', () => {
    const { tree, build } = splitFixture();
    tree.nodes[41]!.adjacent.push(44);
    tree.nodes[44] = { ...tree.nodes[2]!, id: 44, adjacent: [41], x: 3000 };
    build.tree.allocatedNodeIds.push(44, 11);
    build.items.jump = makeJewel({ id: 'jump', explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'] });
    build.tree.socketedJewels![44] = 'jump';
    const next = { ...build, tree: { ...build.tree, socketedJewels: { 44: 'jump' } } };
    expect(pruneInvalidJumpNodes(build, next, tree, [1])).toEqual({ allocatedNodeIds: [1, 2, 3, 12], weaponSet1NodeIds: [], weaponSet2NodeIds: [] });
  });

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

    // Unallocating Entwined Realities prunes disconnected node 11 around connected Keystone 10, keeping connected nodes & unrelated 12
    const prevOracle: Build = createEmptyBuild('poe2');
    prevOracle.tree.allocatedNodeIds = [1, 2, 10, 11, 12, 30];
    // Connect Keystone 10 to socket 2, while leaving 11 disconnected so 11 is reachable only via Entwined Realities
    tree.nodes[2]!.adjacent = [1, 10];
    tree.nodes[10]!.adjacent = [2];
    tree.nodes[11]!.adjacent = [];
    const nextNoOracle: Build = {
      ...prevOracle,
      tree: { ...prevOracle.tree, allocatedNodeIds: [1, 2, 10, 11, 12] },
    };
    const prunedOracle = pruneInvalidJumpNodes(prevOracle, nextNoOracle, tree, [1]);
    expect(prunedOracle.allocatedNodeIds).toEqual([1, 2, 10, 12]);

    // Disconnected Keystone 10 + adjacent node 11 under Entwined Realities MUST NOT self-bootstrap
    // after unsocketing the From Nothing jewel that originally bridged Keystone 10.
    const selfBootstrapTree = makeTree('poe2');
    const prevCmOracle: Build = createEmptyBuild('poe2');
    prevCmOracle.tree.allocatedNodeIds = [1, 2, 10, 11, 30];
    prevCmOracle.items['j-fn-ks'] = makeJewel({
      id: 'j-fn-ks',
      name: 'From Nothing',
      explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
    });
    prevCmOracle.tree.socketedJewels = { 2: 'j-fn-ks' };
    const nextCmUnsocketed: Build = {
      ...prevCmOracle,
      tree: { ...prevCmOracle.tree, socketedJewels: {} },
    };
    const prunedCmOracle = pruneInvalidJumpNodes(prevCmOracle, nextCmUnsocketed, selfBootstrapTree, [1]);
    expect(prunedCmOracle.allocatedNodeIds).toEqual([1, 2, 30]);
  });

  it('prunes a Split-rooted branch containing From Nothing when Split Personality is unsocketed and rejects invalid shared sockets for set1 (Review P2 #1 & #2)', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      bounds: { minX: -5000, maxX: 5000, minY: -5000, maxY: 5000 },
      classStartNodeIds: { Druid: 1, Ranger: 100 },
      nodes: {
        1: { id: 1, name: { en: 'Druid', zh: '德鲁伊' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [2] },
        2: { id: 2, name: { en: 'Primary Socket', zh: '主插槽' }, kind: 'jewel', x: 200, y: 0, stats: [], adjacent: [1, 3] },
        3: { id: 3, name: { en: 'Downstream Socket', zh: '下游插槽' }, kind: 'jewel', x: 400, y: 0, stats: [], adjacent: [2] },
        10: { id: 10, name: { en: 'Chaos Inoculation', zh: '异灵之体' }, kind: 'keystone', x: 3000, y: 0, stats: [], adjacent: [] },
        100: { id: 100, name: { en: 'Ranger', zh: '游侠' }, kind: 'start', x: 2800, y: 0, stats: [], adjacent: [101] },
        101: { id: 101, name: { en: 'Ranger Small', zh: '游侠小点' }, kind: 'small', x: 3100, y: 0, stats: [], adjacent: [100, 102] },
        102: { id: 102, name: { en: 'Foreign Socket', zh: '异起点插槽' }, kind: 'jewel', x: 3800, y: 0, stats: [], adjacent: [101] },
      },
    };
    const split = createPoe2SplitPersonalityItem('Ranger', 'split-ranger');
    const fromNothing = makeJewel({
      id: 'fn-ci',
      name: 'From Nothing',
      rawText: 'Radius: Small',
      explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
    });
    const base = createEmptyBuild('poe2');
    const withBoth: Build = {
      ...base,
      classId: 'Druid',
      items: { [split.id]: split, [fromNothing.id]: fromNothing },
      tree: {
        ...base.tree,
        allocatedNodeIds: [1, 2, 101, 102],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        socketedJewels: { 2: split.id, 102: fromNothing.id },
      },
    };
    // Unsocketing Split Personality at 2 must prune [101, 102]: From Nothing at 102 cannot self-sustain via 101!
    const afterUnsocket = socketJewelInBuild(withBoth, 2, null, tree);
    expect(afterUnsocket.tree.allocatedNodeIds).toEqual([1, 2]);

    // Mode isolation: if shared socket 3 is bridged by set1 node 2, cutting shared status of 2 prunes both 3 and set1 101.
    const validModeBuild: Build = {
      ...base,
      classId: 'Druid',
      items: { [split.id]: split },
      tree: {
        ...base.tree,
        allocatedNodeIds: [1, 2, 3],
        weaponSet1NodeIds: [101],
        weaponSet2NodeIds: [],
        socketedJewels: { 3: split.id },
      },
    };
    const invalidSharedSocketBuild: Build = {
      ...validModeBuild,
      tree: {
        ...validModeBuild.tree,
        allocatedNodeIds: [1, 3],
        weaponSet1NodeIds: [2, 101],
      },
    };
    const modePruned = pruneInvalidJumpNodes(validModeBuild, invalidSharedSocketBuild, tree, [1]);
    expect(modePruned.allocatedNodeIds).toEqual([1]);
    expect(modePruned.weaponSet1NodeIds).toEqual([2]);

    // Stage-B full-respec via From Nothing -> small 104 -> Split Personality socket 103:
    // unsocketing From Nothing at 102 collapses and prunes [101, 102, 103, 104] down to [1].
    const fullRespecTree: PassiveTreeData = {
      ...tree,
      nodes: {
        ...tree.nodes,
        103: { id: 103, name: { en: 'Split Socket', zh: '人格插槽' }, kind: 'jewel', x: 4800, y: 0, stats: [], adjacent: [104] },
        104: { id: 104, name: { en: 'Jump Small', zh: '跳跃小点' }, kind: 'small', x: 3150, y: 0, stats: [], adjacent: [103] },
      },
    };
    const fullRespecViaJump: Build = {
      ...base,
      classId: 'Druid',
      items: { [split.id]: split, [fromNothing.id]: fromNothing },
      tree: {
        ...base.tree,
        allocatedNodeIds: [1, 101, 102, 103, 104],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        socketedJewels: { 102: fromNothing.id, 103: split.id },
      },
    };
    const afterUnsocketJump = socketJewelInBuild(fullRespecViaJump, 102, null, fullRespecTree);
    expect(afterUnsocketJump.tree.allocatedNodeIds).toEqual([1]);
  });

  it('preserves cyclic unlock-bridge notables in pruneInvalidJumpNodes while cascading broken prerequisites and refusing disconnected jump-jewel self-bootstrap', () => {
    const bridgeTree: PassiveTreeData = {
      game: 'poe2',
      version: '1_0',
      bounds: { minX: -5000, maxX: 5000, minY: -5000, maxY: 5000 },
      classStartNodeIds: { Witch: 1 },
      nodes: {
        1: { id: 1, name: { en: 'Start', zh: '起点' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [2, 6] },
        2: { id: 2, name: { en: 'Trunk A', zh: '干道 A' }, kind: 'small', x: 100, y: 0, stats: [], adjacent: [1, 3] },
        3: { id: 3, name: { en: 'Prereq A', zh: '前置 A' }, kind: 'notable', x: 200, y: 0, stats: [], adjacent: [2, 4] },
        4: {
          id: 4,
          name: { en: 'Bridge Notable', zh: '桥接核心' },
          kind: 'notable',
          x: 300,
          y: 0,
          stats: [],
          adjacent: [3, 5],
          unlockConstraint: { nodes: [3, 5] },
        },
        5: { id: 5, name: { en: 'Prereq B', zh: '前置 B' }, kind: 'notable', x: 400, y: 0, stats: [], adjacent: [4, 6] },
        6: { id: 6, name: { en: 'Outer Travel B', zh: '外侧通路 B' }, kind: 'small', x: 400, y: 100, stats: [], adjacent: [1, 5] },
        7: {
          id: 7,
          name: { en: 'Hidden Ascendancy', zh: '隐藏升华' },
          kind: 'notable',
          ascendancyId: 'Spirit Walker',
          x: -500,
          y: -500,
          stats: [],
          adjacent: [],
          unlockConstraint: { nodes: [3] },
        },
        // Disconnected From Nothing cycle: keystone 10 near node 11 -> jewel socket 12 holding From Nothing(10)
        10: { id: 10, name: { en: 'Chaos Inoculation', zh: '异灵之体' }, kind: 'keystone', x: 3000, y: 0, stats: [], adjacent: [] },
        11: { id: 11, name: { en: 'Cycle Small', zh: '循环小点' }, kind: 'small', x: 3100, y: 0, stats: [], adjacent: [12] },
        12: { id: 12, name: { en: 'Cycle Socket', zh: '循环插槽' }, kind: 'jewel', x: 3800, y: 0, stats: [], adjacent: [11] },
      },
    };
    const fromNothing = makeJewel({
      id: 'fn-cycle',
      name: 'From Nothing',
      rawText: 'Radius: Small',
      explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
    });
    const base = createEmptyBuild('poe2');
    const prevBuild: Build = {
      ...base,
      classId: 'Witch',
      items: { [fromNothing.id]: fromNothing },
      tree: {
        ...base.tree,
        treeVersion: '1_0',
        allocatedNodeIds: [1, 2, 3, 4, 5, 6],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        socketedJewels: {},
      },
    };

    // 1. Refunding outer travel 6 leaves 5 bridged solely via 4 (which requires [3, 5]) -> all of [1,2,3,4,5] survive!
    const afterRefundOuter: Build = {
      ...prevBuild,
      tree: { ...prevBuild.tree, allocatedNodeIds: [1, 2, 3, 4, 5] },
    };
    expect(pruneInvalidJumpNodes(prevBuild, afterRefundOuter, bridgeTree, [1]).allocatedNodeIds).toEqual([1, 2, 3, 4, 5]);

    // 2. Severing remaining trunk 2 collapses the entire bridge cluster [3, 4, 5]
    const afterSeverTrunk: Build = {
      ...prevBuild,
      tree: { ...prevBuild.tree, allocatedNodeIds: [1, 3, 4, 5] },
    };
    expect(pruneInvalidJumpNodes(afterRefundOuter, afterSeverTrunk, bridgeTree, [1]).allocatedNodeIds).toEqual([1]);

    // 3. Removing prereq 5 directly cascades bridge 4
    const afterRemovePrereq: Build = {
      ...prevBuild,
      tree: { ...prevBuild.tree, allocatedNodeIds: [1, 2, 3, 4] },
    };
    expect(pruneInvalidJumpNodes(afterRefundOuter, afterRemovePrereq, bridgeTree, [1]).allocatedNodeIds).toEqual([1, 2, 3]);

    // 4. Disconnected From Nothing cycle cannot self-bootstrap when severed from root
    bridgeTree.nodes[2]!.adjacent = [1, 3, 12];
    bridgeTree.nodes[12]!.adjacent = [11, 2];
    const prevWithJump: Build = {
      ...prevBuild,
      tree: {
        ...prevBuild.tree,
        allocatedNodeIds: [1, 2, 11, 12],
        socketedJewels: { 12: fromNothing.id },
      },
    };
    const severedJump: Build = {
      ...prevWithJump,
      tree: { ...prevWithJump.tree, allocatedNodeIds: [1, 11, 12] },
    };
    expect(pruneInvalidJumpNodes(prevWithJump, severedJump, bridgeTree, [1]).allocatedNodeIds).toEqual([1]);
  });
});

describe('PoE 2 1.0 allocation regressions', () => {
  const tree = hydrateCompactTree(JSON.parse(readFileSync('apps/web/public/data/poe2-tree-1_0.json', 'utf8')));

  it('validates an imported Aspect of the Sisters bridge from the path to Lunaris alone', () => {
    const baseline = createEmptyBuild('poe2');
    baseline.classId = 'Ranger';
    baseline.ascendancyId = '';
    baseline.tree.treeVersion = '1_0';
    const start = tree.classStartNodeIds.Ranger!;
    const [aspect, viridi, solaris, lunaris] = [48549, 24344, 29530, 53835];
    const path = [start, ...findShortestPathToNode(tree, new Set([start]), lunaris)];
    expect(path.at(-1)).toBe(lunaris);
    for (const id of [aspect, viridi, solaris]) expect(path).not.toContain(id);
    baseline.tree.allocatedNodeIds = path;

    const imported = { ...baseline, tree: { ...baseline.tree, allocatedNodeIds: [...path, aspect, viridi, solaris] } };
    expect(pruneInvalidJumpNodes(baseline, imported, tree, [start]).allocatedNodeIds).toEqual(imported.tree.allocatedNodeIds);
    const missingViridi = { ...baseline, tree: { ...baseline.tree, allocatedNodeIds: [...path, aspect, solaris] } };
    expect(pruneInvalidJumpNodes(baseline, missingViridi, tree, [start]).allocatedNodeIds).toEqual(path);
  });

  it('preserves a radius allocation only while the nearby keystone is allocated', () => {
    const baseline = createEmptyBuild('poe2');
    baseline.classId = 'Druid';
    baseline.ascendancyId = 'Oracle';
    baseline.tree.treeVersion = '1_0';
    const [entwined, oracleStart, keystone, orphan] = [32905, 42761, 56349, 1022];
    const classStart = tree.classStartNodeIds.Druid!;
    const roots = [classStart, oracleStart];
    const ascendancyPath = findShortestPathToNode(tree, new Set([oracleStart]), entwined);
    expect(ascendancyPath.at(-1)).toBe(entwined);
    baseline.tree.allocatedNodeIds = [...roots, ...ascendancyPath];
    const toKeystone = findShortestPathToNode(tree, new Set([classStart]), keystone);
    expect(toKeystone.at(-1)).toBe(keystone);
    const keystoneTree = { ...baseline.tree, allocatedNodeIds: [...baseline.tree.allocatedNodeIds, ...toKeystone] };
    const withKeystone = { ...baseline, tree: keystoneTree };
    const center = tree.nodes[keystone]!;
    const path = new Set(keystoneTree.allocatedNodeIds);
    const shadeDamage = tree.nodes[orphan]!;
    expect(shadeDamage.adjacent.some(id => path.has(id))).toBe(false);
    expect(Math.hypot(shadeDamage.x - center.x, shadeDamage.y - center.y)).toBeLessThan(1000);
    const withOrphan = (build: Build): Build => ({
      ...build, tree: { ...build.tree, allocatedNodeIds: [...build.tree.allocatedNodeIds, orphan] },
    });

    expect(hasEntwinedRealitiesAllocated(baseline, tree)).toBe(true);
    expect(hasTheUnseenPathAllocated(baseline, tree)).toBe(true);
    expect(canAllocateDisconnectedNode(baseline, tree, orphan, undefined, { graphUnreachable: true })).toBe(false);
    expect(pruneInvalidJumpNodes(baseline, withOrphan(baseline), tree, roots).allocatedNodeIds).toEqual(baseline.tree.allocatedNodeIds);
    expect(canAllocateDisconnectedNode(withKeystone, tree, orphan)).toBe(true);
    const allocated = withOrphan(withKeystone);
    expect(pruneInvalidJumpNodes(withKeystone, allocated, tree, roots).allocatedNodeIds).toEqual(allocated.tree.allocatedNodeIds);

    const refunded = removePassiveNodeWithWeaponSets(tree, allocated.tree, roots, keystone, 'shared');
    expect(refunded.allocatedNodeIds).toContain(orphan);
    const result = pruneInvalidJumpNodes(allocated, { ...allocated, tree: { ...allocated.tree, ...refunded } }, tree, roots);
    expect(result.allocatedNodeIds).toEqual(keystoneTree.allocatedNodeIds.filter(id => id !== keystone));
  });
});
