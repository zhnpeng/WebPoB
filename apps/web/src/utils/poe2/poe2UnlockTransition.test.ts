import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { useWebPobStore } from '../../store/useWebPobStore';
import { reconcilePoe2Unlocks } from './poe2UnlockTransition';
import { selectWarbandChoice } from './warbandChoices';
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

  it.each(['parent', 'ascendancy'] as const)('clears choices and branches after %s changes', mode => {
    const previous = chosenBuild();
    const candidate: Build = { ...previous, ascendancyId: mode === 'ascendancy' ? '' : previous.ascendancyId,
      tree: { ...previous.tree, allocatedNodeIds: mode === 'parent' ? [1, 2, 4] : previous.tree.allocatedNodeIds,
        masteryEffects: { 3: '101' } } };
    const next = reconcilePoe2Unlocks(previous, candidate, tree);
    expect(next.tree.masteryEffects).toEqual({});
    expect(next.tree.allocatedNodeIds).not.toContain(4);
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([]);
  });

  it('recovers an invalid explicit choice from a single allocated branch before pruning', () => {
    const previous = chosenBuild();
    const candidate = { ...previous, tree: { ...previous.tree, masteryEffects: { 3: '999' } } };
    const next = reconcilePoe2Unlocks(previous, candidate, tree);
    expect(next.tree.masteryEffects).toEqual({ 3: '101' });
    expect(next.tree.allocatedNodeIds).toContain(4);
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

describe('PoE 2 legacy Warband unlock reconciliation', () => {
  const official = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
  const legacy = (ids: number[], masteryEffects: Record<number, string> = {}): Build => {
    const base = createEmptyBuild('poe2');
    return { ...base, classId: 'Duelist', ascendancyId: 'Master at Arms', tree: { ...base.tree,
      treeVersion: official.version, allocatedNodeIds: [62386, 42459, ...ids],
      weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], masteryEffects,
    } };
  };

  it.each([[19007, 15234], [19993, 40578], [20051, 2349]])('recovers effect %i before pruning and removes previews in all sets', (effectId, notable) => {
    const build = legacy([635, notable, 65349]);
    build.tree.weaponSet1NodeIds = [2714];
    build.tree.weaponSet2NodeIds = [56149];
    build.tree.weaponSet3NodeIds = [36093];
    const next = reconcilePoe2Unlocks(build, build, official);
    expect(next.tree.masteryEffects).toEqual({ 635: String(effectId) });
    expect(next.tree.allocatedNodeIds).toContain(notable);
    expect(next.tree.allocatedNodeIds).not.toContain(65349);
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([]);
    expect(reconcilePoe2Unlocks(next, next, official)).toBe(next);
    expect(build.tree.masteryEffects).toEqual({});
  });

  it.each(['weaponSet1NodeIds', 'weaponSet2NodeIds', 'weaponSet3NodeIds'] as const)('infers from %s while preserving the branch assignment', key => {
    const build = legacy([635]);
    build.tree[key] = [2349];
    const next = reconcilePoe2Unlocks(build, build, official);
    expect(next.tree.masteryEffects).toEqual({ 635: '20051' });
    expect(next.tree[key]).toEqual([2349]);
  });

  it('honors explicit choices and prunes conflicting allocated branches', () => {
    const build = legacy([635, 2349, 65349], { 635: '19007' });
    const next = reconcilePoe2Unlocks(build, build, official);
    expect(next.tree.masteryEffects).toEqual({ 635: '19007' });
    expect(next.tree.allocatedNodeIds).not.toContain(2349);
    expect(next.tree.allocatedNodeIds).not.toContain(65349);
  });

  it.each([[635, 2349, 40578], [2349], [635, 65349]])('does not infer ambiguous or unsupported allocations %j', (...ids) => {
    const build = legacy(ids);
    const next = reconcilePoe2Unlocks(build, build, official);
    expect(next.tree.masteryEffects).toEqual({});
    expect(next.tree.allocatedNodeIds).not.toContain(2349);
    if (ids.includes(65349)) expect(next.tree.allocatedNodeIds).toContain(65349);
  });

  it('recovers a cold XML import after the versioned official tree arrives without losing its notable', () => {
    const version = '1_0_cold_warband_regression';
    // An exact sparse entry models the tree metadata available before asynchronous hydration.
    registerTreeData({ game: 'poe2', version, nodes: {}, classStartNodeIds: {} });
    const cold = xmlToBuild(`<PathOfBuilding2><Build className="Duelist" ascendClassName="Master at Arms" />
      <Tree><Spec treeVersion="${version}" nodes="635,2349,65349" /></Tree></PathOfBuilding2>`);
    expect(cold.tree.masteryEffects).toEqual({});
    expect(cold.tree.allocatedNodeIds).toContain(2349);
    const hydrated = { ...official, version };
    registerTreeData(hydrated);
    const next = reconcilePoe2Unlocks(cold, cold, hydrated);
    expect(next.tree.masteryEffects).toEqual({ 635: '20051' });
    expect(next.tree.allocatedNodeIds).toContain(2349);
    expect(next.tree.allocatedNodeIds).not.toContain(65349);
  });

  it('respects intentional clearing of a Warband choice and prunes branch notables across all sets', () => {
    const previous = legacy([635, 2349], { 635: '20051' });
    previous.tree.weaponSet1NodeIds = [5252];
    previous.tree.weaponSet2NodeIds = [9029];
    previous.tree.weaponSet3NodeIds = [62321];
    const cleared = selectWarbandChoice(previous, official, 635, '');
    const next = reconcilePoe2Unlocks(previous, cleared, official);
    expect(next.tree.masteryEffects[635]).toBeUndefined();
    expect(next.tree.allocatedNodeIds).toContain(635);
    expect(next.tree.allocatedNodeIds).not.toContain(2349);
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([]);
  });

  it('infers a legacy Warband choice when switching from a selected spec to an unhydrated spec of the same build', () => {
    const previous = legacy([635, 2349], { 635: '20051' });
    const incomingSpec = {
      ...previous.tree,
      title: 'Legacy Spec 2',
      allocatedNodeIds: [62386, 42459, 635, 40578],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      weaponSet3NodeIds: [],
      masteryEffects: {},
    };
    const previousWithSpecs = { ...previous, treeSpecs: [previous.tree, incomingSpec], activeTreeSpecIndex: 0 };
    const candidate = { ...previousWithSpecs, tree: incomingSpec, activeTreeSpecIndex: 1 };
    const next = reconcilePoe2Unlocks(previousWithSpecs, candidate, official);
    expect(next.tree.masteryEffects).toEqual({ 635: '19993' });
    expect(next.tree.allocatedNodeIds).toEqual([62386, 42459, 635, 40578]);
  });

  it('multi-pass cascades an indirectly disconnected prerequisite (60239 -> 49356 -> 42078) in a single reconcile call', () => {
    const base = createEmptyBuild('poe2');
    const fullNodes = [
      50459, 56651, 38143, 43746, 16460, 24825, 29479, 50469, 32701, 26598, 14658,
      12253, 32183, 49996, 33463, 58593, 26556, 59657, 18314, 60239, 49356, 42078,
    ];
    const previous: Build = {
      ...base,
      id: 'hollowkeeper-cascade',
      classId: 'Ranger',
      ascendancyId: '',
      tree: {
        ...base.tree,
        treeVersion: official.version,
        allocatedNodeIds: fullNodes,
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
      },
    };
    // Remove only 60239 (leaving 49356 disconnected and 42078 still adjacent to 59657):
    // Pass 1 drops 49356 via reachability; Pass 2 immediately drops 42078 via unlock constraint!
    const candidate: Build = {
      ...previous,
      tree: {
        ...previous.tree,
        allocatedNodeIds: fullNodes.filter((id) => id !== 60239),
      },
    };
    const next = reconcilePoe2Unlocks(previous, candidate, official);
    expect(next.tree.allocatedNodeIds).toContain(59657);
    expect(next.tree.allocatedNodeIds).not.toContain(49356);
    expect(next.tree.allocatedNodeIds).not.toContain(42078);
  });

  it('supports per-mode weapon-set unlocks for cyclic bridges while keeping shared-node prerequisite strictness intact', () => {
    const base = createEmptyBuild('poe2');
    const sharedTrunk = [
      54447, 44871, 56216, 9485, 60685, 42736, 4203, 30555, 53960, 8975,
      61196, 56045, 24647, 43691, 21746, 32701, 29517, 65009, 60505, 28050,
      21280, 30047, 18882, 26786, 42250, 16484, 18923, 24922, 34201, 20952, 23209, 53835,
    ];
    const ws1Bridged = [48549, 29530, 24344];
    const validWs1: Build = {
      ...base,
      id: 'ws1-sisters-bridge',
      classId: 'Witch',
      ascendancyId: '',
      tree: {
        ...base.tree,
        treeVersion: official.version,
        allocatedNodeIds: sharedTrunk,
        weaponSet1NodeIds: ws1Bridged,
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
      },
    };
    // Valid ws1 cyclic bridge survives reconciliation untouched (same reference)
    expect(reconcilePoe2Unlocks(validWs1, validWs1, official)).toBe(validWs1);

    // Invalid shared 48549 relying on ws1 prerequisites 29530 & 24344 MUST be pruned from shared
    const invalidShared: Build = {
      ...validWs1,
      tree: {
        ...validWs1.tree,
        allocatedNodeIds: [...sharedTrunk, 48549],
        weaponSet1NodeIds: [29530, 24344],
      },
    };
    const reconciled = reconcilePoe2Unlocks(invalidShared, invalidShared, official);
    expect(reconciled.tree.allocatedNodeIds).not.toContain(48549);
  });
});
