import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { useWebPobStore } from '../../store/useWebPobStore';
import { reconcilePoe2Unlocks } from './poe2UnlockTransition';
import { pruneInvalidJumpNodes } from '../passiveJumpAlloc';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})), pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));

const node = (id: number, adjacent: number[], extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, adjacent, kind: 'small', name: { en: `Node ${id}`, zh: `节点 ${id}` }, stats: [], x: id * 10, y: 0, ...extra,
});
const tree: PassiveTreeData = {
  game: 'poe2', version: '1_0_variant_regression', isOfficialFull: true,
  classStartNodeIds: { Duelist: 1 }, bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
  nodes: {
    1: node(1, [], { kind: 'start', classStartId: 'Duelist' }),
    2: node(2, [3, 4, 6], { kind: 'start', ascendancyId: 'Knight', name: { en: 'Knight', zh: '骑士' } }),
    3: node(3, [2], { ascendancyId: 'Knight', variantEffects: [
      { id: 101, name: { en: 'First', zh: '第一' }, stats: [] },
      { id: 102, name: { en: 'Second', zh: '第二' }, stats: [] },
    ] }),
    4: node(4, [2, 5, 7, 8, 9], { unlockConstraint: { ascendancy: 'Knight', nodes: [101] } }),
    5: node(5, [4]),
    6: node(6, [2], { unlockConstraint: { ascendancy: 'Knight', nodes: [102] } }),
    7: node(7, [4]), 8: node(8, [4]), 9: node(9, [4]), 99: node(99, []),
  },
};

function chosenBuild(): Build {
  const build = createEmptyBuild('poe2');
  return { ...build, id: 'variant-regression', classId: 'Duelist', ascendancyId: 'Knight', tree: {
    ...build.tree, treeVersion: tree.version, allocatedNodeIds: [1, 2, 3, 4],
    weaponSet1NodeIds: [4], weaponSet2NodeIds: [4], weaponSet3NodeIds: [4, 9], masteryEffects: { 3: '101' },
    attributeOverrides: { 4: 'str' }, socketedJewels: { 4: 'jewel-kept-in-items' },
  } };
}

describe('PoE 2 effect-choice store invariants', () => {
  beforeAll(() => registerTreeData(tree));
  beforeEach(() => useWebPobStore.setState({ build: chosenBuild(), past: [], future: [] }));

  it('keeps the selected effect as metadata and never an allocation', () => {
    const build = chosenBuild();
    expect(reconcilePoe2Unlocks(build, build, tree)).toBe(build);
    expect(build.tree.allocatedNodeIds).not.toContain(101);
  });

  it('removes imported effect IDs and refuses their branches without a valid parent choice', () => {
    const base = chosenBuild();
    const injected = { ...base, tree: { ...base.tree, allocatedNodeIds: [1, 2, 101, 4],
      weaponSet1NodeIds: [101, 4], weaponSet2NodeIds: [101, 4], weaponSet3NodeIds: [101, 4], masteryEffects: {} } };
    const next = reconcilePoe2Unlocks(injected, injected, tree);
    expect(next.tree.allocatedNodeIds).toEqual([1, 2]);
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([]);
  });

  it('cleans all sets and node metadata on a transformBuild choice change and restores exact undo references', () => {
    const prior = useWebPobStore.getState().build;
    useWebPobStore.getState().transformBuild(cur => ({ ...cur, tree: { ...cur.tree, masteryEffects: { 3: '102' } } }));
    const state = useWebPobStore.getState();
    expect(state.build.tree.masteryEffects).toEqual({ 3: '102' });
    expect(state.build.tree.allocatedNodeIds).not.toContain(4);
    expect(state.build.tree.weaponSet1NodeIds).toEqual([]);
    expect(state.build.tree.weaponSet2NodeIds).toEqual([]);
    expect(state.build.tree.weaponSet3NodeIds).toEqual([]);
    expect(state.build.tree.attributeOverrides).toEqual({});
    expect(state.build.tree.socketedJewels).toEqual({});
    expect(state.past[0]).toBe(prior);
    state.undo();
    expect(useWebPobStore.getState().build).toBe(prior);
    useWebPobStore.getState().redo();
    expect(useWebPobStore.getState().build).toBe(state.build);
  });

  it.each(['parent', 'ascendancy', 'invalid choice'] as const)('clears choices and branches after %s changes', mode => {
    const previous = chosenBuild();
    const candidate: Build = { ...previous, ascendancyId: mode === 'ascendancy' ? '' : previous.ascendancyId,
      tree: { ...previous.tree, allocatedNodeIds: mode === 'parent' ? [1, 2, 4] : previous.tree.allocatedNodeIds,
        masteryEffects: { 3: mode === 'invalid choice' ? '999' : '101' } } };
    const next = reconcilePoe2Unlocks(previous, candidate, tree);
    expect(next.tree.masteryEffects).toEqual({});
    expect(next.tree.allocatedNodeIds).not.toContain(4);
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([]);
  });

  it('accepts the selected effect in allocation gates and rejects a different effect branch', () => {
    const previous = chosenBuild();
    useWebPobStore.setState({ build: { ...previous, tree: { ...previous.tree, allocatedNodeIds: [1, 2, 3], weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [] } } });
    useWebPobStore.getState().togglePassiveNode(4);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(4);
    const before = useWebPobStore.getState().build;
    useWebPobStore.getState().togglePassiveNode(6);
    expect(useWebPobStore.getState().build).toBe(before);
  });

  it('preserves a valid selected-effect branch during jump pruning, then removes it when its parent is refunded', () => {
    const previous = chosenBuild();
    expect(pruneInvalidJumpNodes(previous, previous, tree, [1, 2]).allocatedNodeIds).toContain(4);
    const candidate = { ...previous, tree: { ...previous.tree, allocatedNodeIds: [1, 2, 4] } };
    expect(pruneInvalidJumpNodes(previous, candidate, tree, [1, 2]).allocatedNodeIds).not.toContain(4);
  });

  it.each(['choice', 'parent', 'bridge'] as const)('prunes newly disconnected shared/weapon branches after %s loss and keeps unrelated floating nodes', mode => {
    const base = chosenBuild();
    const previous = { ...base, tree: { ...base.tree, allocatedNodeIds: [1, 2, 3, 4, 5, 99], weaponSet1NodeIds: [7], weaponSet2NodeIds: [8], weaponSet3NodeIds: [9] } };
    const candidate = { ...previous, tree: { ...previous.tree,
      allocatedNodeIds: previous.tree.allocatedNodeIds.filter(id => id !== (mode === 'parent' ? 3 : mode === 'bridge' ? 4 : -1)),
      masteryEffects: { 3: mode === 'choice' ? '102' : '101' },
    } };
    const next = reconcilePoe2Unlocks(previous, candidate, tree);
    expect(next.tree.allocatedNodeIds).not.toContain(4);
    expect(next.tree.allocatedNodeIds).not.toContain(5);
    expect(next.tree.allocatedNodeIds).toContain(99);
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([]);
  });
});
