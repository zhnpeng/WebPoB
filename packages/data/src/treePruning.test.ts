import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  collectEffectiveTreeRoots,
  findShortestPathToNode,
  getAscendancyStartNodeId,
  hydrateCompactTree,
  removeNodeAndPruneDisconnected,
  removePassiveNodeWithWeaponSets,
  type CompactTreePayload,
} from './index.js';

function mkNode(
  id: number,
  adjacent: number[],
  opts?: Partial<Pick<PassiveNode, 'kind' | 'ascendancyId' | 'name'>>,
): PassiveNode {
  return {
    id,
    name: opts?.name ?? { en: `Node ${id}`, zh: `节点 ${id}` },
    kind: opts?.kind ?? 'small',
    x: id * 10,
    y: 0,
    stats: [],
    adjacent,
    ...(opts?.ascendancyId ? { ascendancyId: opts.ascendancyId } : {}),
  };
}

function buildSyntheticTree(): PassiveTreeData {
  // Primary class start: 100 (Mercenary, unused neighborhood)
  // Foreign class start: 200 (Witch) -> 201 -> 202 -> 203
  //                                        \-> 204 -> 205
  // Weapon-set bridge: 201 -> 301 (set1) -> 302 (set1) -> 303 (shared downstream)
  // Weapon-set 2 branch: 201 -> 351 (set2) -> 352 (set2)
  // Ascendancy start: 400 -> 401 -> 402
  // Isolated anointed / From Nothing / Unseen Path nodes: 901, 902 (not connected to any root)
  const nodes: Record<number, PassiveNode> = {
    100: mkNode(100, [101], { kind: 'start', name: { en: 'Mercenary', zh: '佣兵' } }),
    101: mkNode(101, [100]),
    200: mkNode(200, [201], { kind: 'start', name: { en: 'Witch', zh: '女巫' } }),
    201: mkNode(201, [200, 202, 204, 301, 351]),
    202: mkNode(202, [201, 203]),
    203: mkNode(203, [202]),
    204: mkNode(204, [201, 205]),
    205: mkNode(205, [204]),
    301: mkNode(301, [201, 302]),
    302: mkNode(302, [301, 303]),
    303: mkNode(303, [302]),
    351: mkNode(351, [201, 352]),
    352: mkNode(352, [351]),
    400: mkNode(400, [401], { ascendancyId: 'gemling', name: { en: 'Gemling Legionnaire', zh: '古灵使徒斗士' } }),
    401: mkNode(401, [400, 402], { ascendancyId: 'gemling' }),
    402: mkNode(402, [401], { ascendancyId: 'gemling', kind: 'notable' }),
    901: mkNode(901, [999], { kind: 'notable', name: { en: 'Anointed Notable', zh: '涂油大点' } }),
    902: mkNode(902, [998], { kind: 'notable', name: { en: 'From Nothing Notable', zh: '无中生有大点' } }),
  };

  return {
    game: 'poe2',
    version: '0_5',
    classStartNodeIds: { Mercenary: 100, Witch: 200 },
    nodes,
  };
}

describe('Passive tree incremental disconnect pruning & foreign-start/weapon-set connectivity', () => {
  it('preserves a foreign-class-start main tree when toggling an ascendancy node or branch leaf', () => {
    const tree = buildSyntheticTree();
    // Mercenary (class start 100 unused) starting from Witch (200 omitted from allocatedNodeIds, neighbor 201 allocated)
    const allocated = [201, 202, 203, 204, 205, 400, 401, 402];

    const roots = collectEffectiveTreeRoots(tree, new Set(allocated), [100, 400]);
    expect(roots).toContain(100);
    expect(roots).toContain(400);
    expect(roots).toContain(200);

    // Unallocating ascendancy node 401 removes 401 & 402 ONLY, keeping all main-tree nodes intact
    const afterAscRemove = removeNodeAndPruneDisconnected(tree, allocated, [100, 400], 401);
    expect(afterAscRemove).toEqual([201, 202, 203, 204, 205, 400]);

    // Unallocating main-tree branch node 202 removes 202 & 203 ONLY, keeping 201, 204, 205 & ascendancy intact
    const afterBranchRemove = removeNodeAndPruneDisconnected(tree, allocated, [100, 400], 202);
    expect(afterBranchRemove).toEqual([201, 204, 205, 400, 401, 402]);

    // Attempting to remove a start node itself is a no-op
    expect(removeNodeAndPruneDisconnected(tree, [200, ...allocated], [100, 400], 200)).toEqual([200, ...allocated]);
  });

  it('preserves isolated anointed and radius-jewel nodes when removing unrelated passives, and allows removing them directly', () => {
    const tree = buildSyntheticTree();
    const allocated = [200, 201, 202, 203, 901, 902];

    // Removing 202 prunes 202 & 203, while 901 (anoint) and 902 (From Nothing / Unseen Path) remain 100% intact
    const afterRegularRemove = removeNodeAndPruneDisconnected(tree, allocated, [100, 400], 202);
    expect(afterRegularRemove).toEqual([200, 201, 901, 902]);

    // Directly unallocating isolated node 901 removes ONLY 901
    const afterIsolatedRemove = removeNodeAndPruneDisconnected(tree, allocated, [100, 400], 901);
    expect(afterIsolatedRemove).toEqual([200, 201, 202, 203, 902]);
  });

  it('preserves PoE 2 weapon-set bridged paths and incrementally prunes dangling weapon-set sub-branches', () => {
    const tree = buildSyntheticTree();
    const state = {
      allocatedNodeIds: [200, 201, 202, 203, 303, 901],
      weaponSet1NodeIds: [301, 302],
      weaponSet2NodeIds: [351, 352],
    };

    // Removing unrelated branch node 202 keeps weapon-set bridge (301, 302), downstream shared node (303), set2, and anoint (901)
    const afterUnrelated = removePassiveNodeWithWeaponSets(tree, state, [100, 400], 202, 'shared');
    expect(afterUnrelated.allocatedNodeIds).toEqual([200, 201, 303, 901]);
    expect(afterUnrelated.weaponSet1NodeIds).toEqual([301, 302]);
    expect(afterUnrelated.weaponSet2NodeIds).toEqual([351, 352]);

    // Removing shared trunk node 201 severs downstream shared (202, 203, 303) AND dangling weapon-set sub-branches (301, 302, 351, 352),
    // while still preserving isolated anoint 901
    const afterTrunkRemove = removePassiveNodeWithWeaponSets(tree, state, [100, 400], 201, 'shared');
    expect(afterTrunkRemove.allocatedNodeIds).toEqual([200, 901]);
    expect(afterTrunkRemove.weaponSet1NodeIds).toEqual([]);
    expect(afterTrunkRemove.weaponSet2NodeIds).toEqual([]);

    // Removing weapon-set 1 node 301 in set1 mode incrementally prunes 301 & 302 without wiping shared nodes or set2
    const afterSet1Remove = removePassiveNodeWithWeaponSets(tree, state, [100, 400], 301, 'set1');
    expect(afterSet1Remove.weaponSet1NodeIds).toEqual([]);
    expect(afterSet1Remove.weaponSet2NodeIds).toEqual([351, 352]);
    expect(afterSet1Remove.allocatedNodeIds).toEqual(state.allocatedNodeIds);

    // Weapon Set 3 removal & shared trunk cascade isolation
    const stateWithSet3 = {
      allocatedNodeIds: [200, 201],
      weaponSet1NodeIds: [301],
      weaponSet2NodeIds: [351],
      weaponSet3NodeIds: [202, 203],
    };
    const afterSet3Remove = removePassiveNodeWithWeaponSets(tree, stateWithSet3, [100, 400], 202, 'set3');
    expect(afterSet3Remove.weaponSet3NodeIds).toEqual([]);
    expect(afterSet3Remove.weaponSet1NodeIds).toEqual([301]);
    expect(afterSet3Remove.weaponSet2NodeIds).toEqual([351]);
    expect(afterSet3Remove.allocatedNodeIds).toEqual([200, 201]);

    const afterSharedTrunkWithSet3 = removePassiveNodeWithWeaponSets(tree, stateWithSet3, [100, 400], 201, 'shared');
    expect(afterSharedTrunkWithSet3.weaponSet3NodeIds).toEqual([]);
    expect(afterSharedTrunkWithSet3.weaponSet1NodeIds).toEqual([]);
    expect(afterSharedTrunkWithSet3.weaponSet2NodeIds).toEqual([]);
  });

  it('handles foreign-start unallocation cleanly on the official PoE 2 0_5 tree', () => {
    const treePath = path.resolve(process.cwd(), 'apps/web/public/data/poe2-tree-0_5.json');
    const compact = JSON.parse(fs.readFileSync(treePath, 'utf8')) as CompactTreePayload;
    const tree = hydrateCompactTree(compact);

    const mercStart = tree.classStartNodeIds['Mercenary']!;
    const witchStart = tree.classStartNodeIds['Witch']!;
    const gemlingAscStart = getAscendancyStartNodeId(tree, 'Gemling Legionnaire')!;
    expect(mercStart).toBeDefined();
    expect(witchStart).toBeDefined();
    expect(gemlingAscStart).toBeDefined();

    // Build a real 4-node path out of Witch start while class is Mercenary + 2 Gemling ascendancy nodes
    const witchAdj1 = tree.nodes[witchStart]!.adjacent[0]!;
    const witchAdj2 = tree.nodes[witchAdj1]!.adjacent.find((id) => id !== witchStart)!;
    const ascAdj1 = tree.nodes[gemlingAscStart]!.adjacent[0]!;
    const ascAdj2 = tree.nodes[ascAdj1]!.adjacent.find((id) => id !== gemlingAscStart && tree.nodes[id]?.ascendancyId)!;

    const allocated = [witchAdj1, witchAdj2, gemlingAscStart, ascAdj1, ascAdj2];
    const afterAscUnalloc = removeNodeAndPruneDisconnected(
      tree,
      allocated,
      [mercStart, gemlingAscStart],
      ascAdj2,
    );

    expect(afterAscUnalloc).toContain(witchAdj1);
    expect(afterAscUnalloc).toContain(witchAdj2);
    expect(afterAscUnalloc).toContain(ascAdj1);
    expect(afterAscUnalloc).not.toContain(ascAdj2);
  });

  describe('PoE 2 1_0 hidden passive bridge pruning via removePassiveNodeWithWeaponSets (Issue #39)', () => {
    const treePath = path.resolve(process.cwd(), 'apps/web/public/data/poe2-tree-1_0.json');
    const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(treePath, 'utf8')) as CompactTreePayload);

    const RANGER_TO_23209 = [50459, 13828, 1140, 15507, 48401, 10909, 16489, 48568, 26786, 42250, 16484, 18923, 24922, 34201, 20952, 23209];
    const RANGER_TO_62438 = [50459, 13828, 1140, 15507, 48401, 61312, 21280, 28050, 63888, 35901, 27500, 11825, 54984, 18055, 62438];
    const WARRIOR_TO_28175 = [47175, 38646, 23570, 41031, 54232, 16168, 25374, 53589, 48670, 51299, 35265, 31903, 37258, 28304, 21762, 28175];
    const MONK_TO_58593 = [44683, 10364, 55342, 17248, 53960, 8975, 61196, 56045, 11604, 17088, 16387, 24958, 41877, 33463, 58593];

    it('prunes the imported Aspect of the Sisters bridge when either outer prerequisite is refunded', () => {
      const start = tree.classStartNodeIds.Ranger!;
      const [aspect, viridi, solaris, lunaris] = [48549, 24344, 29530, 53835];
      expect(tree.nodes[aspect]!.unlockConstraint?.nodes).toEqual([viridi, solaris, lunaris]);
      const path = findShortestPathToNode(tree, new Set([start]), lunaris);
      expect(path.at(-1)).toBe(lunaris);
      for (const id of [aspect, viridi, solaris]) expect(path).not.toContain(id);
      const state = {
        allocatedNodeIds: [start, ...path, aspect, viridi, solaris],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
      };
      for (const removed of [solaris, viridi]) {
        const result = removePassiveNodeWithWeaponSets(tree, state, [start], removed, 'shared');
        expect(result.allocatedNodeIds).toEqual([start, ...path]);
      }
    });

    it('handles Aspect of the Sisters (48549 / 姐妹之相) outer travel refunding, trunk severing, prerequisite cascade, and direct bridge refund', () => {
      const fullAllocated = [
        ...RANGER_TO_23209,
        53835,
        38463, 23162, 29530,
        37973, 49778, 47939, 24344,
        48549,
      ];
      const initialState = { allocatedNodeIds: fullAllocated, weaponSet1NodeIds: [], weaponSet2NodeIds: [] };

      // 1) Refunding 23162 (Flammability Magnitude) then 47939 (Shock Chance) keeps all 4 notables intact and reduces node count.
      const after23162 = removePassiveNodeWithWeaponSets(tree, initialState, [50459], 23162, 'shared');
      expect(after23162.allocatedNodeIds).not.toContain(23162);
      expect(after23162.allocatedNodeIds.length).toBeLessThan(fullAllocated.length);
      for (const id of [53835, 48549, 29530, 24344]) {
        expect(after23162.allocatedNodeIds).toContain(id);
      }

      const after47939 = removePassiveNodeWithWeaponSets(tree, after23162, [50459], 47939, 'shared');
      expect(after47939.allocatedNodeIds).not.toContain(47939);
      expect(after47939.allocatedNodeIds.length).toBeLessThan(after23162.allocatedNodeIds.length);
      for (const id of [53835, 48549, 29530, 24344]) {
        expect(after47939.allocatedNodeIds).toContain(id);
      }

      // 2) Refunding 23209 (last route to Class Start) prunes all 4 notables.
      const after23209 = removePassiveNodeWithWeaponSets(tree, after47939, [50459], 23209, 'shared');
      for (const id of [23209, 53835, 48549, 29530, 24344]) {
        expect(after23209.allocatedNodeIds).not.toContain(id);
      }

      // 3) Refunding prerequisite 29530 directly cascades 48549 and 24344 (which hung only off 48549), keeping 53835.
      const after29530 = removePassiveNodeWithWeaponSets(tree, after47939, [50459], 29530, 'shared');
      expect(after29530.allocatedNodeIds).toContain(53835);
      expect(after29530.allocatedNodeIds).not.toContain(29530);
      expect(after29530.allocatedNodeIds).not.toContain(48549);
      expect(after29530.allocatedNodeIds).not.toContain(24344);

      // 4) Refunding 48549 directly (after outer paths were refunded) prunes 29530 and 24344, keeping 53835.
      const after48549 = removePassiveNodeWithWeaponSets(tree, after47939, [50459], 48549, 'shared');
      expect(after48549.allocatedNodeIds).toContain(53835);
      expect(after48549.allocatedNodeIds).not.toContain(48549);
      expect(after48549.allocatedNodeIds).not.toContain(29530);
      expect(after48549.allocatedNodeIds).not.toContain(24344);
    });

    it("handles Viridi's Boon (27512 / 翠绿恩典) and Vial of Tainted Blood (22247 / 污血之瓶) outer travel refunding and bridge pruning", () => {
      // Viridi's Boon (27512): both branches connected -> refund 34282 keeps 28272, 27512, 1594; refunding 27512 then prunes 1594.
      const viridiFull = {
        allocatedNodeIds: [...RANGER_TO_62438, 3597, 28272, 34282, 1594, 27512],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
      };
      const viridiAfter34282 = removePassiveNodeWithWeaponSets(tree, viridiFull, [50459], 34282, 'shared');
      expect(viridiAfter34282.allocatedNodeIds).not.toContain(34282);
      for (const id of [28272, 27512, 1594]) {
        expect(viridiAfter34282.allocatedNodeIds).toContain(id);
      }
      const viridiAfterBridge = removePassiveNodeWithWeaponSets(tree, viridiAfter34282, [50459], 27512, 'shared');
      expect(viridiAfterBridge.allocatedNodeIds).toContain(28272);
      expect(viridiAfterBridge.allocatedNodeIds).not.toContain(27512);
      expect(viridiAfterBridge.allocatedNodeIds).not.toContain(1594);

      // Vial of Tainted Blood (22247): both branches connected -> refund 16358 keeps 8827, 22247, 6475; refunding 22247 then prunes 6475.
      const vialFull = {
        allocatedNodeIds: [...WARRIOR_TO_28175, 21716, 16691, 8827, 63725, 64757, 16358, 6475, 22247],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
      };
      const vialAfter16358 = removePassiveNodeWithWeaponSets(tree, vialFull, [47175], 16358, 'shared');
      expect(vialAfter16358.allocatedNodeIds).not.toContain(16358);
      for (const id of [8827, 22247, 6475]) {
        expect(vialAfter16358.allocatedNodeIds).toContain(id);
      }
      const vialAfterBridge = removePassiveNodeWithWeaponSets(tree, vialAfter16358, [47175], 22247, 'shared');
      expect(vialAfterBridge.allocatedNodeIds).toContain(8827);
      expect(vialAfterBridge.allocatedNodeIds).not.toContain(22247);
      expect(vialAfterBridge.allocatedNodeIds).not.toContain(6475);
    });

    it('prunes shared cycle nodes that lose their shared path even when a weapon-set branch also touches them', () => {
      // Mixed cycle: Start(10) — A(11, shared) — C(12, shared)
      //           \+ Start(10) — W1(13, ws1)  — C(12, shared)
      // Plus pre-existing WS1-bridged shared branch (Scenario C style):
      //   Start(10) — n1(21, shared) — n2(22, ws1) — n4(23, shared)
      //   Start(10) — side(24, shared)
      const cycleTree: PassiveTreeData = {
        game: 'poe2',
        version: '1_0',
        classStartNodeIds: { Ranger: 10 },
        nodes: {
          10: mkNode(10, [11, 13, 21, 24], { kind: 'start', name: { en: 'Ranger', zh: '游侠' } }),
          11: mkNode(11, [10, 12]),
          12: mkNode(12, [11, 13]),
          13: mkNode(13, [10, 12]),
          21: mkNode(21, [10, 22]),
          22: mkNode(22, [21, 23]),
          23: mkNode(23, [22]),
          24: mkNode(24, [10]),
        },
      };

      // 1) Mixed Shared + WS1 cycle: removing A(11, shared) must prune C(12, shared) while keeping W1(13, ws1).
      const mixedCycleState = {
        allocatedNodeIds: [10, 11, 12],
        weaponSet1NodeIds: [13],
        weaponSet2NodeIds: [],
      };
      const afterRemoveA = removePassiveNodeWithWeaponSets(cycleTree, mixedCycleState, [10], 11, 'shared');
      expect(afterRemoveA.allocatedNodeIds).toEqual([10]);
      expect(afterRemoveA.weaponSet1NodeIds).toEqual([13]);

      // 2) Pre-existing WS1-bridged shared branch (Scenario C style):
      //    - Removing unrelated side(24, shared) preserves n4(23, shared) and n2(22, ws1).
      //    - Removing trunk n1(21, shared) prunes both n2(22, ws1) and downstream n4(23, shared).
      const bridgedState = {
        allocatedNodeIds: [10, 21, 23, 24],
        weaponSet1NodeIds: [22],
        weaponSet2NodeIds: [],
      };
      const afterRemoveSide = removePassiveNodeWithWeaponSets(cycleTree, bridgedState, [10], 24, 'shared');
      expect(afterRemoveSide.allocatedNodeIds).toEqual([10, 21, 23]);
      expect(afterRemoveSide.weaponSet1NodeIds).toEqual([22]);

      const afterRemoveTrunk = removePassiveNodeWithWeaponSets(cycleTree, afterRemoveSide, [10], 21, 'shared');
      expect(afterRemoveTrunk.allocatedNodeIds).toEqual([10]);
      expect(afterRemoveTrunk.weaponSet1NodeIds).toEqual([]);
    });

    it('routes multi-node findShortestPathToNode across PoE 2 1_0 locked/unlocked hidden bridges and chained tiers', () => {
      // 1) Locked hidden node bypass: with only 53835 allocated (48549 locked), pathing to 29530 or 24344
      //    routes around the outer ring and NEVER traverses locked 48549.
      const only53835 = new Set<number>([...RANGER_TO_23209, 53835]);
      const pathTo29530 = findShortestPathToNode(tree, only53835, 29530);
      expect(pathTo29530.length).toBeGreaterThan(1);
      expect(pathTo29530[pathTo29530.length - 1]).toBe(29530);
      expect(pathTo29530).not.toContain(48549);

      const pathTo24344 = findShortestPathToNode(tree, only53835, 24344);
      expect(pathTo24344.length).toBeGreaterThan(1);
      expect(pathTo24344[pathTo24344.length - 1]).toBe(24344);
      expect(pathTo24344).not.toContain(48549);

      // 2) Unlocked hidden bridge routing: Master of the Arena (55483, prereqs [23537, 43370]) with 20785 allocated
      //    routes directly through [55483, 40318], whereas without both prereqs 55483 is blocked.
      expect(findShortestPathToNode(tree, new Set([20785, 23537]), 55483)).toEqual([]);
      const arenaBridgePath = findShortestPathToNode(tree, new Set([20785, 23537, 43370]), 40318);
      expect(arenaBridgePath).toEqual([55483, 40318]);

      // 3) Outward multi-node extension from bridged 48549 (outer ring 23162 & 47939 refunded):
      //    pathing to 21409 (2 hops outside 29530 via 23162) extends cleanly through [23162, 21409].
      const bridgedSisters = new Set<number>([...RANGER_TO_23209, 53835, 48549, 29530, 24344]);
      const outwardPath = findShortestPathToNode(tree, bridgedSisters, 21409);
      expect(outwardPath).toEqual([23162, 21409]);

      // 4) Two-tier chained Brotherhood hidden cluster (20677 -> ... -> 10451 -> ... -> 49819):
      //    - Refuses Tier 1 (10451) without 20677
      expect(findShortestPathToNode(tree, new Set([4346]), 10451)).toEqual([]);
      //    - Finds multi-node path to Tier 1 (10451) once 20677 is allocated
      const tier1Path = findShortestPathToNode(tree, new Set([4346, 20677]), 10451);
      expect(tier1Path.length).toBe(3);
      expect(tier1Path[0]).toBe(25226);
      expect(tier1Path[tier1Path.length - 1]).toBe(10451);
      //    - Refuses Tier 2 (49819) without 10451
      expect(findShortestPathToNode(tree, new Set([4346, 20677, 25226, 12080]), 49819)).toEqual([]);
      //    - Finds multi-node path to Tier 2 (49819) once 10451 is allocated
      const tier2Path = findShortestPathToNode(tree, new Set([4346, 20677, ...tier1Path]), 49819);
      expect(tier2Path.length).toBe(3);
      expect(tier2Path[0]).toBe(35965);
      expect(tier2Path[tier2Path.length - 1]).toBe(49819);
    });

    it('cascades 49356 and The Hollowkeeper (42078 / 虚空守护者) when indirect prereq branch 60239 is refunded', () => {
      const hollowFull = {
        allocatedNodeIds: [...MONK_TO_58593, 26556, 59657, 42078, 18314, 60239, 49356],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
      };
      const after60239 = removePassiveNodeWithWeaponSets(tree, hollowFull, [44683], 60239, 'shared');
      expect(after60239.allocatedNodeIds).toContain(59657);
      expect(after60239.allocatedNodeIds).not.toContain(60239);
      expect(after60239.allocatedNodeIds).not.toContain(49356);
      expect(after60239.allocatedNodeIds).not.toContain(42078);
    });
  });
});
