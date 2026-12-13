import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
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
