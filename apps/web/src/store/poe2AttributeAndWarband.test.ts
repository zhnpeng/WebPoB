import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, setLatestTreeVersion } from '@webpob/data';
import { buildToPobXml, parseMaxrollPoe2Planner, xmlToBuild } from '@webpob/codec';
import { selectWarbandChoice } from '../utils/poe2/warbandChoices';
import { useWebPobStore } from './useWebPobStore';

vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})), pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));

const node = (id: number, adjacent: number[], extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, adjacent, kind: 'small', name: { en: 'Attribute', zh: '属性' }, stats: ['+5 to any Attribute'], x: id * 10, y: 0, ...extra,
});
const tree: PassiveTreeData = {
  game: 'poe2', version: '1_0_attribute_multihop', isOfficialFull: true,
  classStartNodeIds: { Warrior: 1 }, nodes: {
    1: node(1, [2], { kind: 'start', classStartId: 'Warrior' }),
    2: node(2, [1, 3]), 3: node(3, [2, 4]), 4: node(4, [3]),
  },
};

function empty(): Build {
  const base = createEmptyBuild('poe2');
  return { ...base, classId: 'Warrior', ascendancyId: '', tree: { ...base.tree,
    treeVersion: tree.version, allocatedNodeIds: [1], weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [],
    attributeOverrides: {}, masteryEffects: {},
  } };
}

describe('PoE 2 attribute path allocation and override history', () => {
  beforeAll(() => registerTreeData(tree));
  beforeEach(() => useWebPobStore.setState({ build: empty(), treePaintMode: 'shared', showAllocationOrder: false,
    past: [], future: [], canUndo: false, canRedo: false }));

  it.each(['shared', 'set1', 'set2', 'set3'] as const)('preserves a multi-hop attribute path and its %s assignment through selection and undo', mode => {
    const initial = useWebPobStore.getState().build;
    // Set III requires an existing Set III state to remain an active paint mode.
    if (mode === 'set3') initial.tree.weaponSet3NodeIds = [2];
    useWebPobStore.setState({ treePaintMode: mode });
    useWebPobStore.getState().togglePassiveNode(4);
    const allocated = useWebPobStore.getState().build;
    const expectedShared = mode === 'shared' ? [1, 2, 3, 4] : [1];
    const expectedSets = { weaponSet1NodeIds: mode === 'set1' ? [2, 3, 4] : [],
      weaponSet2NodeIds: mode === 'set2' ? [2, 3, 4] : [],
      weaponSet3NodeIds: mode === 'set3' ? [2, 3, 4] : [] };
    expect(allocated.tree.allocatedNodeIds).toEqual(expectedShared);
    expect(allocated.tree).toMatchObject(expectedSets);
    useWebPobStore.getState().setAttributeOverride(4, 'int');
    const selected = useWebPobStore.getState().build;
    expect(selected.tree.attributeOverrides).toEqual({ 4: 'int' });
    expect(selected.tree.allocatedNodeIds).toEqual(expectedShared);
    expect(selected.tree).toMatchObject(expectedSets);

    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build).toBe(allocated);
    expect(useWebPobStore.getState().build.tree.attributeOverrides).toEqual({});
    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build).toBe(initial);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toEqual([1]);
    expect(useWebPobStore.getState().build.tree.attributeOverrides).toEqual({});
  });

  it('ignores overrides on unallocated nodes without adding undo history', () => {
    const initial = useWebPobStore.getState().build;
    useWebPobStore.getState().setAttributeOverride(4, 'dex');
    expect(useWebPobStore.getState().build).toBe(initial);
    expect(useWebPobStore.getState().past).toEqual([]);
  });

  it('allows clearing an orphaned override on an unallocated node', () => {
    const initial = empty();
    initial.tree.attributeOverrides = { 4: 'str' };
    useWebPobStore.setState({ build: initial });
    useWebPobStore.getState().setAttributeOverride(4, null);
    expect(useWebPobStore.getState().build.tree.attributeOverrides).toEqual({});
  });
});

describe('Master at Arms 1.0 tree editing', () => {
  const official = hydrateCompactTree(JSON.parse(readFileSync(
    new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
  )));
  const roots = [50986, 62386, 34463, 50042, 42459, 635];
  const branches = [
    ['19007', [15234, 15479, 29066, 52449]],
    ['19993', [26959, 38214, 40578, 54987]],
    ['20051', [2349, 5252, 9029, 62321]],
  ] as const;
  const state = useWebPobStore.getState;

  beforeAll(() => {
    registerTreeData(official);
    setLatestTreeVersion('poe2', official.version);
  });
  beforeEach(() => {
    const base = createEmptyBuild('poe2');
    const build = { ...base, classId: 'Duelist', ascendancyId: 'Master at Arms', tree: {
      ...base.tree, treeVersion: official.version, allocatedNodeIds: roots.slice(),
      weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], masteryEffects: {},
    } };
    useWebPobStore.setState({ build, treePaintMode: 'shared', showAllocationOrder: false,
      past: [], future: [], canUndo: false, canRedo: false });
  });

  it.each(branches)('switches from effect %s to either other Warband and back without losing valid nodes', (from, previous) => {
    const base = state().build;
    for (const [to, next] of branches) {
      if (from === to) continue;
      const start = { ...base, tree: { ...base.tree, allocatedNodeIds: [...roots, ...previous], masteryEffects: { 635: from } } };
      useWebPobStore.setState({ build: start });
      state().transformBuild(current => selectWarbandChoice(current, official, 635, to));
      expect(state().build.tree.allocatedNodeIds).toEqual(roots);
      for (const id of [...previous, ...next]) state().togglePassiveNode(id);
      const selected = state().build;
      expect(selected.tree.allocatedNodeIds).toEqual([...roots, ...next]);
      expect(selected.tree.masteryEffects).toEqual({ 635: to });
      state().transformBuild(current => selectWarbandChoice(current, official, 635, from));
      expect(state().build.tree.allocatedNodeIds).toEqual(roots);
      state().undo();
      expect(state().build).toBe(selected);
    }
  });

  it.each(branches)('keeps valid allocations for %s across all sets when pruning a mixed import', (effect, ids) => {
    const all = branches.flatMap(([, branch]) => [...branch]);
    const base = state().build;
    useWebPobStore.setState({ build: { ...base, tree: {
      ...base.tree, allocatedNodeIds: [...roots, ...all.filter((_, i) => i % 4 === 0), 65349],
      weaponSet1NodeIds: [...all.filter((_, i) => i % 4 === 1), 2714],
      weaponSet2NodeIds: [...all.filter((_, i) => i % 4 === 2), 56149],
      weaponSet3NodeIds: [...all.filter((_, i) => i % 4 === 3), 36093],
    } } });
    state().transformBuild(current => selectWarbandChoice(current, official, 635, effect));
    expect(state().build.tree).toMatchObject({
      allocatedNodeIds: [...roots, ids[0]], weaponSet1NodeIds: [ids[1]],
      weaponSet2NodeIds: [ids[2]], weaponSet3NodeIds: [ids[3]], masteryEffects: { 635: effect },
    });
  });

  it.each([8478, 13437, 18262, 18378, 32805, 46444, 49122])('edits mastery %i only in weapon-set mode', id => {
    const before = state().build;
    state().togglePassiveNode(id);
    expect(state().build).toBe(before);
    expect(state().past).toHaveLength(0);
    for (const set of [1, 2, 3] as const) {
      state().setTreePaintMode(`set${set}`);
      state().togglePassiveNode(id);
      expect(state().build.tree.allocatedNodeIds).toEqual(roots);
      expect(state().build.tree[`weaponSet${set}NodeIds`]).toEqual([id]);
      state().togglePassiveNode(id);
      expect(state().build.tree[`weaponSet${set}NodeIds`]).toEqual([]);
    }
  });

  it('replaces one mastery per set and refunds all three when Manifold Master is lost', () => {
    for (const [mode, id] of [['set1', 8478], ['set2', 13437], ['set3', 18262], ['set1', 49122]] as const) {
      state().setTreePaintMode(mode);
      state().togglePassiveNode(id);
    }
    const selected = state().build;
    expect(selected.tree).toMatchObject({
      allocatedNodeIds: roots, weaponSet1NodeIds: [49122], weaponSet2NodeIds: [13437], weaponSet3NodeIds: [18262],
    });
    state().unallocatePassiveNode(50042);
    const refunded = state().build;
    expect(refunded.tree).toMatchObject({
      allocatedNodeIds: roots.filter(id => id !== 50042), weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [],
    });
    state().togglePassiveNode(8478);
    expect(state().build).toBe(refunded);
    state().undo();
    expect(state().build).toBe(selected);
  });

  it('preserves legacy shared and dedicated Maxroll masteries through XML and ordinary edits until refunded', () => {
    const imported = parseMaxrollPoe2Planner({ profiles: [{
      class: 'Duelist', ascendancy: 'Master at Arms', level: 90, passives: { variants: [{
        history: [...roots, 2349, 8478, 13437, 18262, 49122], masteries: { 635: 20051 },
        weaponSet1: [13437], weaponSet2: [18262], weaponSet3: [49122],
      }] },
    }] });
    const expected = {
      allocatedNodeIds: [...roots, 2349, 8478], weaponSet1NodeIds: [13437],
      weaponSet2NodeIds: [18262], weaponSet3NodeIds: [49122], masteryEffects: { 635: '20051' },
    };
    expect(imported.tree).toMatchObject(expected);
    const restored = xmlToBuild(buildToPobXml(imported));
    expect(restored.tree).toMatchObject(expected);
    state().transformBuild(() => restored);
    state().togglePassiveNode(5252);
    expect(state().build.tree).toMatchObject({ ...expected, allocatedNodeIds: [...expected.allocatedNodeIds, 5252] });
    state().togglePassiveNode(8478);
    expect(state().build.tree.allocatedNodeIds).not.toContain(8478);
  });
});
