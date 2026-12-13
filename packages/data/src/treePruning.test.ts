import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  collectEffectiveTreeRoots,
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
});
