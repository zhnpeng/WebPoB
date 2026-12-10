import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  areNodeUnlockConstraintsMet, createEmptyBuild, findShortestPathToNode,
  hydrateCompactTree, registerTreeData, removePassiveNodeWithWeaponSets,
  POE2_DISTILLED_ANOINT_NOTABLES,
  type CompactTreePayload,
} from '@webpob/data';
import { resolveActiveTreeReachability } from '../../../../../packages/calc/src/alternateClassStart';
import { collectSetupTree, resolveActiveTreeNodes } from '../../../../../packages/calc/src/setupTreeCollection';
import { canAllocateDisconnectedNode, pruneInvalidJumpNodes } from '../passiveJumpAlloc';
import { useWebPobStore } from '../../store/useWebPobStore';
import { isPassiveNodeUnlockedForDisplay } from '../../components/PassiveTreeCanvas';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})),
  pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));

const payload = JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')) as CompactTreePayload;
const floatingIds = [3663, 10169, 11184, 13844, 17696, 20495, 20686, 21251, 22726, 26214, 27704, 27779, 35046, 37846, 37967, 39568, 56666];
const constraint = { ascendancy: 'Oracle', nodes: [5571] };
const node = (id: number, adjacent: number[], extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, name: { en: `Node ${id}`, zh: `天赋 ${id}` }, kind: 'small', x: 0, y: 0, stats: [], adjacent, ...extra,
});

function fixture(unlocked = true, ascendancyId = 'Oracle') {
  const tree: PassiveTreeData = {
    game: 'poe2', version: 'hidden-passives-regression', classStartNodeIds: { Druid: 1 },
    nodes: {
      1: node(1, [6744], { kind: 'start', classStartId: 'Druid' }),
      2: node(2, [5571], { kind: 'start', ascendancyId: 'Oracle' }),
      3: node(3, [], { kind: 'start', ascendancyId: 'Shaman' }),
      5571: node(5571, [2], { ascendancyId: 'Oracle', name: { en: 'The Unseen Path', zh: '无踪之道' }, stats: ['Walk the Paths Not Taken'] }),
      6744: node(6744, [1, 483]),
      483: node(483, [6744, 479], { unlockConstraint: constraint }),
      479: node(479, [483, 5, 6, 7], { unlockConstraint: constraint, kind: 'notable', name: { en: 'Hidden Forms', zh: '隐秘形态' }, stats: ['+17 to Strength'] }),
      5: node(5, [479]),
      6: node(6, [479], { unlockConstraint: constraint }),
      7: node(7, [479]),
    },
  };
  const build = createEmptyBuild('poe2');
  Object.assign(build, { classId: 'Druid', ascendancyId, items: {}, equipped: {}, skills: [] });
  build.tree = { ...build.tree, treeVersion: tree.version,
    allocatedNodeIds: [1, 2, 6744, ...(unlocked ? [5571] : [])], weaponSet1NodeIds: [], weaponSet2NodeIds: [],
  };
  registerTreeData(tree);
  return { tree, build };
}

function setStore(build: Build, treePaintMode: 'shared' | 'set1' | 'set2' = 'shared') {
  useWebPobStore.setState({ build, treePaintMode });
  return useWebPobStore.getState();
}

describe('PoE 2 hidden passive compact contract and trilingual hydration', () => {
  it('preserves all 179 upstream constraints, including 176 Oracle nodes and three normal prerequisites', () => {
    const tree = hydrateCompactTree(payload);
    const constrained = Object.values(tree.nodes).filter(n => n.unlockConstraint);
    expect(constrained).toHaveLength(179);
    const oracle = constrained.filter(n => n.unlockConstraint?.ascendancy === 'Oracle');
    expect(oracle).toHaveLength(176);
    for (const n of oracle) expect(n.unlockConstraint).toEqual(constraint);
    for (const [id, required] of [[28254, [41401, 62743, 46070]], [42078, [59657, 49356]], [51850, [50239, 9535, 61309]]] as const) {
      expect(tree.nodes[id]!.unlockConstraint).toEqual({ nodes: [...required] });
      expect(areNodeUnlockConstraintsMet(tree.nodes[id], new Set(required), 'Shaman')).toBe(true);
      expect(areNodeUnlockConstraintsMet(tree.nodes[id], new Set(required.slice(1)), 'Shaman')).toBe(false);
    }
    const compact = payload.nodes.find(n => n.uc?.asc === 'Oracle')!;
    expect(tree.nodes[compact.id]!.unlockConstraint!.nodes).not.toBe(compact.uc!.n);
  });

  it.each(['0_1', '0_2', '0_3', '0_4', '0_5'])('restores all 17 real center nodes in historical/cached %s payloads', version => {
    const tree = hydrateCompactTree({ ...payload, version, nodes: payload.nodes.filter(n => !floatingIds.includes(n.id)) });
    for (const id of floatingIds) {
      const n = tree.nodes[id]!;
      expect(n.kind).toBe('notable');
      expect(n.adjacent).toEqual([]);
      expect(n.orbit).toBe(0);
      expect(n.x).toBeGreaterThan(-90000);
      expect(n.y).toBeGreaterThan(-90000);
      expect(tree.groups?.[n.group!]).toEqual({ x: n.x, y: n.y });
      for (const text of [n.name.zh, n.name.zhTw, ...n.statsZh!, ...n.statsZhTw!]) {
        expect(text).toMatch(/[\u4e00-\u9fff]/);
        expect(text).not.toMatch(/[A-Za-z]|\[[^\]]*\|/);
      }
      expect(n.statsZh).toHaveLength(n.stats.length);
      expect(n.statsZhTw).toHaveLength(n.stats.length);
    }
    expect(tree.nodes[20686]).toMatchObject({ x: 1349, y: 2325, name: { zh: '典范', zhTw: '典範' } });
    expect(tree.nodes[11184]!.statsZhTw).toEqual(['惡劣珠寶插槽']);
  });

  it('ships all 17 notables and localizes already-present compact nodes after overlay hydration', () => {
    const tree = hydrateCompactTree(payload);
    for (const id of floatingIds) {
      expect(payload.nodes.find(n => n.id === id)).toMatchObject({ k: 'n', o: 0, adj: [] });
      const fallback = POE2_DISTILLED_ANOINT_NOTABLES.find(n => n.id === id)!;
      expect(payload.nodes.find(n => n.id === id)).toMatchObject({ st: fallback.stats, sz: fallback.statsZh });
      expect(tree.nodes[id]!.name.zhTw).toMatch(/[\u4e00-\u9fff]/);
      expect(tree.nodes[id]!.statsZhTw!.every(s => /[\u4e00-\u9fff]/.test(s))).toBe(true);
    }
    for (const id of [3367, 23960, 26178, 39087, 62152]) expect(tree.nodes[id]).toBeUndefined();
    expect(findShortestPathToNode(tree, new Set([6744, 5571]), 20686)).toEqual([]);
  });
});

describe('Oracle unlock pathing, allocation, stat collection, and cascade', () => {
  it('blocks locked BFS paths and requires every prerequisite with normalized ascendancy', () => {
    const { tree, build } = fixture(false);
    expect(findShortestPathToNode(tree, new Set(build.tree.allocatedNodeIds), 479)).toEqual([]);
    expect(areNodeUnlockConstraintsMet(tree.nodes[479], new Set([5571]), '  ORACLE ')).toBe(true);
    expect(areNodeUnlockConstraintsMet(tree.nodes[479], new Set([5571]), 'Shaman')).toBe(false);
    expect(areNodeUnlockConstraintsMet(undefined, new Set())).toBe(true);
    expect(findShortestPathToNode(tree, new Set([1, 6744, 5571]), 479)).toEqual([483, 479]);
    expect(findShortestPathToNode(tree, new Set([483]), 5)).toEqual([]);
  });

  it.each(['shared', 'set1', 'set2'] as const)('refuses locked %s allocations even with jump authorization, then allows Oracle unlock', mode => {
    const { tree, build } = fixture(false);
    // Place a jump-capable jewel at an anchored socket next to the hidden node.
    tree.nodes[6744]!.kind = 'jewel';
    build.items.jump = { id: 'jump', name: 'Controlled Metamorphosis', baseName: 'Diamond', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: ['Passive Skills in Radius can be Allocated without being connected to your tree'], rawText: 'Radius: Small' } as Item;
    build.tree.socketedJewels = { 6744: 'jump' };
    expect(canAllocateDisconnectedNode(build, tree, 479, new Set(build.tree.allocatedNodeIds))).toBe(true);
    setStore(build, mode).togglePassiveNode(479);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(479);
    expect(useWebPobStore.getState().build.tree.weaponSet1NodeIds).not.toContain(479);
    expect(useWebPobStore.getState().build.tree.weaponSet2NodeIds).not.toContain(479);
    build.tree.allocatedNodeIds.push(5571);
    setStore(build, mode).togglePassiveNode(479);
    const result = useWebPobStore.getState().build.tree;
    expect(mode === 'shared' ? result.allocatedNodeIds : mode === 'set1' ? result.weaponSet1NodeIds : result.weaponSet2NodeIds).toContain(479);
    build.ascendancyId = 'Shaman';
    setStore(build, mode).togglePassiveNode(479);
    expect(useWebPobStore.getState().build).toBe(build);
  });

  it.each(['shared', 'set1', 'set2'] as const)('guards forced-injected %s Hidden Forms stats on wrong ascendancy or missing shared prerequisite', mode => {
    const { tree, build } = fixture();
    const baseline = collectSetupTree({ build }).db.sum('BASE', 'Str');
    for (let id = 10000; id < 10051; id++) tree.nodes[id] = node(id, []);
    build.tree.allocatedNodeIds.push(483);
    if (mode === 'shared') build.tree.allocatedNodeIds.push(479);
    else if (mode === 'set1') build.tree.weaponSet1NodeIds = [479];
    else { build.tree.weaponSet2NodeIds = [479]; build.activeWeaponSet = 2; }
    expect(collectSetupTree({ build }).db.sum('BASE', 'Str')).toBe(baseline + 17);
    build.ascendancyId = 'Shaman';
    expect(collectSetupTree({ build }).db.sum('BASE', 'Str')).toBe(baseline);
    expect(resolveActiveTreeReachability(build, tree).reachable.has(479)).toBe(false);
    build.ascendancyId = 'Oracle';
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 5571);
    // A weapon-set annotation cannot satisfy a shared unlock prerequisite.
    build.tree.weaponSet1NodeIds.push(5571);
    expect(resolveActiveTreeNodes(build, tree).has(479)).toBe(false);
    expect(collectSetupTree({ build }).db.sum('BASE', 'Str')).toBe(baseline);
  });

  it('does not apply allocation constraints to amulet anoints', () => {
    const { build } = fixture(false, 'Shaman');
    const baseline = collectSetupTree({ build }).db.sum('BASE', 'Str');
    build.items.amulet = { id: 'amulet', name: 'Synthetic Amulet', baseName: 'Amber Amulet', rarity: 'RARE', slotType: 'Amulet', quality: 0, implicits: [], explicits: ['Allocates Hidden Forms'] };
    build.equipped.Amulet = 'amulet';
    expect(collectSetupTree({ build }).db.sum('BASE', 'Str')).toBe(baseline + 17);
  });

  it.each(['refund', 'switch'] as const)('%s prunes shared and both weapon-set hidden branches and attribute overrides', action => {
    const { tree, build } = fixture();
    build.tree.allocatedNodeIds.push(483, 479, 5);
    build.tree.weaponSet1NodeIds = [6];
    build.tree.weaponSet2NodeIds = [7];
    build.tree.attributeOverrides = { 5: 'str', 6: 'dex', 7: 'int' };
    if (action === 'refund') {
      const result = removePassiveNodeWithWeaponSets(tree, build.tree, [1, 2], 5571);
      expect(result.allocatedNodeIds).toEqual([1, 2, 6744]);
      expect(result.weaponSet1NodeIds).toEqual([]);
      expect(result.weaponSet2NodeIds).toEqual([]);
      setStore(build).unallocatePassiveNode(5571);
    } else setStore(build).setBuildMeta({ ascendancyId: 'Shaman' });
    const result = useWebPobStore.getState().build.tree;
    for (const ids of [result.allocatedNodeIds, result.weaponSet1NodeIds, result.weaponSet2NodeIds]) {
      expect(ids.some(id => [5571, 483, 479, 5, 6, 7].includes(id))).toBe(false);
    }
    expect(result.attributeOverrides).toEqual({});
  });

  it('refund also prunes isolated hidden allocations and ordinary descendants', () => {
    const { tree, build } = fixture();
    tree.nodes[483]!.adjacent = [479];
    tree.nodes[6744]!.adjacent = [1];
    build.tree.allocatedNodeIds.push(483, 479, 5);
    expect(removePassiveNodeWithWeaponSets(tree, build.tree, [1, 2], 5571).allocatedNodeIds).toEqual([1, 2, 6744]);
  });
});

describe('Floating notables UI and calc integration', () => {
  it('hides all Oracle nodes and boundary edges until unlocked or previewed, while always showing center notables', () => {
    const tree = hydrateCompactTree(payload);
    const oracleIds = new Set(Object.values(tree.nodes).filter(n => n.unlockConstraint?.ascendancy === 'Oracle').map(n => n.id));
    const boundaryEdges = [...oracleIds].flatMap(id => tree.nodes[id]!.adjacent.filter(other => !oracleIds.has(other)).map(other => [id, other]));
    // The other three upstream constraints account for the remaining three of 44 constrained boundary edges.
    expect(boundaryEdges).toHaveLength(41);
    const visibleIds = (asc: string, shared: number[], preview: number | null) => new Set(Object.values(tree.nodes)
      .filter(n => isPassiveNodeUnlockedForDisplay(n, new Set(shared), asc, preview)).map(n => n.id));
    for (const visible of [visibleIds('shaman', [], null), visibleIds('oracle', [], null), visibleIds('shaman', [5571], 5571)]) {
      expect([...oracleIds].filter(id => visible.has(id))).toEqual([]);
      expect(boundaryEdges.filter(([a, b]) => visible.has(a!) && visible.has(b!))).toEqual([]);
      expect(floatingIds.every(id => visible.has(id))).toBe(true);
    }
    for (const visible of [visibleIds('oracle', [], 5571), visibleIds('oracle', [5571], null)]) {
      expect([...oracleIds].every(id => visible.has(id))).toBe(true);
      expect(boundaryEdges.every(([a, b]) => visible.has(a!) && visible.has(b!))).toBe(true);
      expect(floatingIds.every(id => visible.has(id))).toBe(true);
    }
    expect(isPassiveNodeUnlockedForDisplay(tree.nodes[28254]!, new Set([41401, 62743]), 'shaman', null)).toBe(false);
    expect(isPassiveNodeUnlockedForDisplay(tree.nodes[28254]!, new Set([41401, 62743, 46070]), 'shaman', null)).toBe(true);
  });

  it.each(['Controlled Metamorphosis', 'From Nothing'])('%s jump-allocates real-coordinate Paragon and grants quality and attributes', name => {
    const { tree, build } = fixture(false, 'Shaman');
    const paragon = hydrateCompactTree(payload).nodes[20686]!;
    tree.nodes[20686] = paragon;
    tree.nodes[6744] = node(6744, [1], { kind: 'jewel', x: paragon.x - 100, y: paragon.y });
    tree.nodes[8] = node(8, [], { kind: 'keystone', name: { en: 'Test Keystone', zh: '测试核心' }, x: paragon.x, y: paragon.y });
    const explicit = name === 'From Nothing'
      ? 'Passive Skills in Radius of Test Keystone can be Allocated without being connected to your tree'
      : 'Passive Skills in Radius can be Allocated without being connected to your tree';
    build.items.jump = { id: 'jump', name, baseName: 'Diamond', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: [explicit], rawText: 'Radius: Small' } as Item;
    build.tree.socketedJewels = { 6744: 'jump' };
    const before = collectSetupTree({ build }).db;
    expect(findShortestPathToNode(tree, new Set(build.tree.allocatedNodeIds), 20686)).toEqual([]);
    expect(canAllocateDisconnectedNode(build, tree, 20686, new Set(build.tree.allocatedNodeIds))).toBe(true);
    setStore(build).togglePassiveNode(20686);
    const next = useWebPobStore.getState().build;
    expect(next.tree.allocatedNodeIds).toContain(20686);
    const after = collectSetupTree({ build: next }).db;
    for (const stat of ['Str', 'Dex', 'Int']) expect(after.sum('BASE', stat)).toBe(before.sum('BASE', stat) + 5);
    expect(after.sum('BASE', 'GemQuality:all')).toBe(before.sum('BASE', 'GemQuality:all') + 5);
  });

  it('keeps the Oracle hover/mobile preview primitive in the visible-node memo dependency', () => {
    const source = fs.readFileSync(new URL('../../components/PassiveTreeCanvas.tsx', import.meta.url), 'utf8');
    const preview = source.slice(source.indexOf('const previewUnlockNodeId'), source.indexOf('const visibleNodeMap'));
    expect(preview).toContain('hoveredNodeId === 5571 || mobileInspectedNodeId === 5571');
    expect(preview).toContain('isPassiveNodeUnlockedForDisplay(n, allocatedSet, ascTreeKey, previewUnlockNodeId)');
    const dependencies = preview.slice(preview.lastIndexOf('}, ['));
    expect(dependencies).toContain('previewUnlockNodeId,');
    expect(dependencies).not.toMatch(/\b(?:hoveredNodeId|mobileInspectedNodeId),/);
  });

  it('cascade-prunes constrained notables (e.g. #42078 The Hollowkeeper) when an indirect prerequisite is refunded in shared or weapon-set modes', () => {
    const tree = hydrateCompactTree(payload);
    registerTreeData(tree);
    const sharedPath = [
      50459, 56651, 38143, 43746, 16460, 24825, 29479, 50469, 32701, 26598, 14658,
      12253, 32183, 49996, 33463, 58593, 26556, 59657, 18314, 60239, 49356, 42078,
    ];

    // 1. Direct shared refund of 60239 disconnects prerequisite 49356 -> must cascade-prune 42078 too
    const removedShared = removePassiveNodeWithWeaponSets(
      tree,
      { allocatedNodeIds: sharedPath, weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      50459,
      60239,
      'shared',
    );
    expect(removedShared.allocatedNodeIds).toContain(59657);
    expect(removedShared.allocatedNodeIds).not.toContain(60239);
    expect(removedShared.allocatedNodeIds).not.toContain(49356);
    expect(removedShared.allocatedNodeIds).not.toContain(42078);

    // 2. Jump pruner must also refuse to retain 42078 via 59657 once prerequisite 49356 is gone
    const prevBuild = {
      ...createEmptyBuild('poe2'),
      classId: 'Ranger',
      ascendancyId: '',
      tree: {
        ...createEmptyBuild('poe2').tree,
        treeVersion: '0_5',
        allocatedNodeIds: sharedPath,
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
      },
    };
    const staleNextBuild = {
      ...prevBuild,
      tree: {
        ...prevBuild.tree,
        allocatedNodeIds: sharedPath.filter((id) => id !== 60239 && id !== 49356),
      },
    };
    const prunedJump = pruneInvalidJumpNodes(prevBuild, staleNextBuild, tree, [50459]);
    expect(prunedJump.allocatedNodeIds).toContain(59657);
    expect(prunedJump.allocatedNodeIds).not.toContain(42078);

    // 3. Weapon-set variant A: refunding 60239 in set1 cascades 49356 -> 42078 in set1
    const baseShared = sharedPath.filter((id) => id !== 60239 && id !== 49356 && id !== 42078);
    const removedWs1 = removePassiveNodeWithWeaponSets(
      tree,
      { allocatedNodeIds: baseShared, weaponSet1NodeIds: [60239, 49356, 42078], weaponSet2NodeIds: [] },
      50459,
      60239,
      'set1',
    );
    expect(removedWs1.weaponSet1NodeIds).toEqual([]);

    // 4. Weapon-set variant B: refunding shared 60239 cascades into set1 prerequisite 49356 and set1 notable 42078
    const removedSharedIntoWs1 = removePassiveNodeWithWeaponSets(
      tree,
      {
        allocatedNodeIds: [...baseShared, 60239],
        weaponSet1NodeIds: [49356, 42078],
        weaponSet2NodeIds: [],
      },
      50459,
      60239,
      'shared',
    );
    expect(removedSharedIntoWs1.allocatedNodeIds).not.toContain(60239);
    expect(removedSharedIntoWs1.weaponSet1NodeIds).toEqual([]);
  });
});
