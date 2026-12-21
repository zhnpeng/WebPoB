import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { createEmptyBuild, getAscendancyStartNodeId, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { useWebPobStore as store } from '../../store/useWebPobStore';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { computePoe2PassivePoints } from './poe2PassivePoints';

vi.mock('../../workers/calcClient', () => ({
  getCalcClient: () => ({ calculate: async (build: Build) => createEmptyCalcOutput(build) }),
}));

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
const current = () => store.getState().build;

beforeEach(() => {
  registerTreeData(tree);
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.ascendancyId = 'Master at Arms';
  build.tree = { ...build.tree, treeVersion: '1_0',
    allocatedNodeIds: [tree.classStartNodeIds.Duelist!, getAscendancyStartNodeId(tree, build.ascendancyId)!] };
  store.setState({ build, treePaintMode: 'shared', calc: createEmptyCalcOutput(build), past: [], future: [] });
});

describe('PoE 2 reward and weapon set editing', () => {
  it('allocates, changes and refunds detached rewards without spending points', () => {
    const state = store.getState();
    const before = computePoe2PassivePoints(current(), tree);
    state.setTreePaintMode('set1');
    state.togglePassiveNode(46213);
    state.togglePassiveNode(52660);
    expect(current().tree.allocatedNodeIds).toEqual(expect.arrayContaining([46213, 52660]));
    expect(current().tree.masteryEffects[52660]).toBe('51539');
    state.setMasteryEffect(52660, '23584');
    expect(current().tree.masteryEffects[52660]).toBe('23584');
    expect(computePoe2PassivePoints(current(), tree)).toEqual(before);
    state.togglePassiveNode(52660);
    expect(current().tree.masteryEffects[52660]).toBeUndefined();
    expect(current().tree.allocatedNodeIds).not.toContain(52660);
    expect(current().tree.allocatedNodeIds).toContain(46213);
    state.undo();
    expect(current().tree.masteryEffects[52660]).toBe('23584');
  });

  it('rejects shared allocation and replaces only the current set sibling in a single undo step', () => {
    const state = store.getState();
    state.togglePassiveNode(50042);
    const parent = current();
    state.togglePassiveNode(8478);
    expect(current()).toBe(parent);
    state.setTreePaintMode('set1');
    state.togglePassiveNode(8478);
    state.setTreePaintMode('set2');
    state.togglePassiveNode(13437);
    state.togglePassiveNode(18262);
    expect(current().tree).toMatchObject({ weaponSet1NodeIds: [8478], weaponSet2NodeIds: [18262] });
    expect(computePoe2PassivePoints(current(), tree)).toEqual(computePoe2PassivePoints(parent, tree));
    state.undo();
    expect(current().tree).toMatchObject({ weaponSet1NodeIds: [8478], weaponSet2NodeIds: [13437] });
    expect(current().tree.allocatedNodeIds).toContain(50042);
  });
});

describe('PoE 2 charm capacity', () => {
  const belt = (charmSlots: number): Item => ({ id: 'belt', name: 'Rawhide Belt', baseName: 'Rawhide Belt',
    rarity: 'NORMAL', quality: 0, implicits: [], explicits: [], slotType: 'Belt', charmSlots });
  it('parks excess items on a capacity drop and restores the original activation state', () => {
    const state = store.getState();
    state.addItem(belt(6), 'Belt');
    for (const slot of ['Charm 5', 'Charm 6'] as const) {
      state.addItem({ ...belt(0), id: slot, slotType: slot, name: 'Ruby Charm', baseName: 'Ruby Charm' }, slot);
    }
    state.toggleFlaskActive('Charm 6');
    state.updateItem(belt(4));
    for (const slot of ['Charm 5', 'Charm 6'] as const) {
      expect(current().equipped[slot]).toBeUndefined();
      expect(current().activeFlaskSlots?.[slot]).toBeFalsy();
      expect(current().items[slot]).toBeDefined();
    }
    state.updateItem(belt(6));
    expect(current().equipped).toMatchObject({ 'Charm 5': 'Charm 5', 'Charm 6': 'Charm 6' });
    expect(current().activeFlaskSlots).toMatchObject({ 'Charm 5': false, 'Charm 6': true });
    state.updateItem(belt(5));
    state.togglePassiveNode(22820);
    expect(current().equipped['Charm 6']).toBe('Charm 6');
    state.unallocatePassiveNode(22820);
    expect(current().equipped['Charm 6']).toBeUndefined();
    state.undo();
    expect(current().equipped['Charm 6']).toBe('Charm 6');
  });
});
