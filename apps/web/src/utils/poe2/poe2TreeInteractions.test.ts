import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, GameId, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { computeMainTreeCenterCamera, computeAllocatedCamera } from '../treeCameraFocus';
import { collectCanonicalSpecNodeSet, computeTreeSpecNodeDiff } from '../treeSpecCompare';
import { buildSameNameNodeIndex, getSameNameSiblingIds, resolveClickTreePaintMode } from './poe2TreeInteractions';

// Exercise the actual canvas event handlers with the real store, without browser effects.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: any) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
vi.mock('../../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
}));
import { useWebPobStore as store } from '../../store/useWebPobStore';
import { PassiveTreeCanvas } from '../../components/PassiveTreeCanvas';

function makeNode(id: number, name: string, extra: Partial<PassiveNode> = {}): PassiveNode {
  return { id, name: { en: name, zh: '本地化名称' }, kind: 'small', x: id * 10, y: 0, stats: [], adjacent: [], ...extra };
}

function makeTree(game: GameId = 'poe2'): PassiveTreeData {
  const nodes = [
    makeNode(1, ' Attack Damage '),
    makeNode(2, 'ATTACK DAMAGE', { kind: 'notable' }),
    makeNode(3, 'attack damage'),
    makeNode(4, 'Unique Keystone', { kind: 'keystone' }),
    makeNode(5, 'Attack Damage', { kind: 'start' }),
    makeNode(6, 'Attack Damage', { kind: 'mastery' }),
    makeNode(7, 'Attack Damage', { kind: 'jewel' }),
    makeNode(8, '   '),
    makeNode(9, ''),
    makeNode(10, 'Attack Damage', { classStartId: 'Warrior' }),
    makeNode(11, 'Attack Damage'),
    makeNode(12, 'Attack Damage', { isClassOptionShadow: true, shadowOfNodeId: 1 }),
    makeNode(13, 'Critical Chance'),
    makeNode(14, 'Critical Chance'),
  ];
  return { game, version: 'test', nodes: Object.fromEntries(nodes.map(node => [node.id, node])), classStartNodeIds: { Warrior: 11 } };
}

describe('same-name passive node highlighting', () => {
  it.each(['poe1', 'poe2'] as const)('normalizes English names and indexes multiple matching nodes in %s', game => {
    expect(buildSameNameNodeIndex(makeTree(game))).toEqual(new Map([
      ['attack damage', [1, 2, 3]],
      ['critical chance', [13, 14]],
    ]));
  });

  it('excludes unique names, empty names, starts, masteries, sockets and hidden class shadows', () => {
    const index = buildSameNameNodeIndex(makeTree());
    expect(index.has('unique keystone')).toBe(false);
    expect(index.has('')).toBe(false);
    expect([...index.values()].flat()).toEqual([1, 2, 3, 13, 14]);
  });

  it('returns only other siblings without mutating the index', () => {
    const tree = makeTree();
    const index = buildSameNameNodeIndex(tree);
    expect(getSameNameSiblingIds(tree, index, 1)).toEqual(new Set([2, 3]));
    expect(getSameNameSiblingIds(tree, index, 2)).toEqual(new Set([1, 3]));
    expect(getSameNameSiblingIds(tree, index, 13)).toEqual(new Set([14]));
    expect(index.get('attack damage')).toEqual([1, 2, 3]);
  });

  it.each([null, 4, 5, 6, 7, 8, 9, 10, 11, 12, 999])('returns no siblings for absent, unique or excluded hover %s', id => {
    const tree = makeTree();
    expect(getSameNameSiblingIds(tree, buildSameNameNodeIndex(tree), id)).toEqual(new Set());
  });

  it('handles a tree with no nodes', () => {
    const tree: PassiveTreeData = { game: 'poe2', version: 'empty', nodes: {}, classStartNodeIds: {} };
    const index = buildSameNameNodeIndex(tree);
    expect(index.size).toBe(0);
    expect(getSameNameSiblingIds(tree, index, null).size).toBe(0);
  });
});

describe('PoE 2 click paint mode shortcut', () => {
  const paintModes = ['shared', 'ws1', 'ws2', 'ws3'] as const;
  const modifiers = [
    { label: 'Ctrl+Shift', ctrlKey: true, metaKey: false, shiftKey: true },
    { label: 'Cmd+Shift', ctrlKey: false, metaKey: true, shiftKey: true },
    { label: 'Ctrl', ctrlKey: true, metaKey: false, shiftKey: false },
    { label: 'Cmd', ctrlKey: false, metaKey: true, shiftKey: false },
    { label: 'Shift', ctrlKey: false, metaKey: false, shiftKey: true },
    { label: 'plain click', ctrlKey: false, metaKey: false, shiftKey: false },
  ];
  for (const game of ['poe1', 'poe2'] as const) {
    for (const activeWeaponSet of [1, 2, 3] as const) {
      for (const currentPaintMode of paintModes) {
        it.each(modifiers)(`${game}, active set ${activeWeaponSet}, ${currentPaintMode}: $label`, modifiers => {
          const ctrlOrMetaKey = modifiers.ctrlKey || modifiers.metaKey;
          const expected = game === 'poe2' && ctrlOrMetaKey && modifiers.shiftKey
            ? activeWeaponSet === 3 ? 'ws3' : activeWeaponSet === 2 ? 'ws2' : 'ws1'
            : currentPaintMode;
          expect(resolveClickTreePaintMode({ game, currentPaintMode, activeWeaponSet, ctrlOrMetaKey, shiftKey: modifiers.shiftKey })).toBe(expected);
        });
      }
    }
  }
});

describe('canvas weapon-set shortcut integration', () => {
  const originalToggle = store.getState().togglePassiveNode;
  const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }), clientWidth: 1000, clientHeight: 600 };
  const elements = (node: any): any[] => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];

  function seed(game: GameId = 'poe2') {
    const build = createEmptyBuild(game);
    build.tree = { ...build.tree, treeVersion: 'click-shortcut-test', allocatedNodeIds: [1], weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: {} };
    registerTreeData({ game, version: build.tree.treeVersion, classStartNodeIds: { [build.classId]: 1 }, nodes: {
      1: makeNode(1, 'Start', { kind: 'start', x: 0, adjacent: [2] }),
      2: makeNode(2, 'Damage', { x: 500, adjacent: [1] }),
      30: makeNode(30, 'Stormweaver', { kind: 'start', x: 1500, ascendancyId: 'Stormweaver', adjacent: [31] }),
      31: makeNode(31, 'Ascendancy Damage', { x: 2000, ascendancyId: 'Stormweaver', adjacent: [30] }),
    } });
    store.setState({ build, locale: 'en', calc: createEmptyCalcOutput(build), treePaintMode: 'shared', past: [], future: [], togglePassiveNode: originalToggle });
  }

  function click(id: number, modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) {
    hooks.cursor = 0;
    const rendered: any = PassiveTreeCanvas();
    rendered.props.ref.current = surface;
    const canvas = elements(rendered).find(node => node.type === 'canvas');
    canvas.props.ref.current = surface;
    const x = id === 31 ? 2000 : 500;
    const event = { currentTarget: surface, clientX: 500 + x * 0.08, clientY: 300, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers };
    canvas.props.onMouseDown(event);
    canvas.props.onMouseUp(event);
  }

  beforeEach(() => {
    hooks.cursor = 0;
    hooks.slots = [];
    vi.stubGlobal('window', { innerWidth: 1440 });
    seed();
  });
  afterEach(() => { store.setState({ togglePassiveNode: originalToggle }); vi.unstubAllGlobals(); });

  for (const activeWeaponSet of [1, 2] as const) {
    for (const previousMode of ['shared', 'set1', 'set2'] as const) {
      it.each(['ctrlKey', 'metaKey'] as const)(`active set ${activeWeaponSet}, paint ${previousMode}: %s+Shift allocates and toggles with one undo step`, key => {
        store.setState({ build: { ...store.getState().build, activeWeaponSet }, treePaintMode: previousMode });
        const target = activeWeaponSet === 2 ? 'weaponSet2NodeIds' : 'weaponSet1NodeIds';
        const other = activeWeaponSet === 2 ? 'weaponSet1NodeIds' : 'weaponSet2NodeIds';
        click(2, { [key]: true, shiftKey: true });
        expect(store.getState().build.tree[target]).toEqual([2]);
        expect(store.getState().build.tree[other]).toEqual([]);
        expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
        expect(store.getState().treePaintMode).toBe(previousMode);
        expect(store.getState().past).toHaveLength(1);
        click(2, { [key]: true, shiftKey: true });
        expect(store.getState().build.tree[target]).toEqual([]);
        expect(store.getState().treePaintMode).toBe(previousMode);
        store.getState().undo();
        expect(store.getState().build.tree[target]).toEqual([2]);
      });
    }
  }

  it.each(['ctrlKey', 'metaKey'] as const)('passes active Set III through the canvas %s+Shift shortcut and restores paint mode', key => {
    const modes: string[] = [];
    store.setState({ build: { ...store.getState().build, activeWeaponSet: 3 }, treePaintMode: 'set2',
      togglePassiveNode: vi.fn(() => { modes.push(store.getState().treePaintMode); }) });
    click(2, { [key]: true, shiftKey: true });
    expect(modes).toEqual(['set3']);
    expect(store.getState().treePaintMode).toBe('set2');
    store.setState({ treePaintMode: 'set3' });
    click(2);
    expect(modes).toEqual(['set3', 'set3']);
    expect(store.getState().treePaintMode).toBe('set3');
  });

  it.each(['poe1', 'poe2'] as const)('preserves plain clicks and Ctrl unallocation in %s', game => {
    seed(game);
    click(2);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1, 2]);
    click(2, { ctrlKey: true });
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
    click(2, { ctrlKey: true });
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
  });

  it('keeps ascendancy allocation shared with the shortcut', () => {
    store.setState({ build: { ...store.getState().build, ascendancyId: 'Stormweaver', activeWeaponSet: 2 } });
    click(31, { metaKey: true, shiftKey: true });
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1, 30, 31]);
    expect(store.getState().build.tree.weaponSet2NodeIds).toEqual([]);
    expect(store.getState().treePaintMode).toBe('shared');
  });

  it('restores the selected paint mode if allocation throws', () => {
    store.setState({ treePaintMode: 'set2', togglePassiveNode: () => { throw new Error('Synthetic allocation failure'); } });
    expect(() => click(2, { ctrlKey: true, shiftKey: true })).toThrow('Synthetic allocation failure');
    expect(store.getState().treePaintMode).toBe('set2');
  });
});

describe('Set III camera and spec comparisons', () => {
  it('frames Set III-only allocations while preserving PoE 1 camera behavior', () => {
    const tree = makeTree();
    tree.nodes[2] = makeNode(2, 'Set III', { x: 1200, y: 600 });
    const params = { tree, game: 'poe2' as const, classId: 'Duelist', allocatedNodeIds: [], weaponSet3NodeIds: [2], isOfficialFull: false };
    expect(computeMainTreeCenterCamera(params)).toEqual({ x: -744, y: -372, zoom: 0.62 });
    const frame = computeAllocatedCamera({ ...params, visibleNodeMap: new Map([[2, tree.nodes[2]!]]),
      bloodlineAllocatedCount: 0, viewportWidth: 1000, viewportHeight: 600 });
    expect(frame).not.toBeNull();
    expect(frame!.x).toBe(-1200 * frame!.zoom);
    expect(frame!.y).toBe(-600 * frame!.zoom);
    expect(computeAllocatedCamera({ ...params, game: 'poe1', visibleNodeMap: new Map(),
      bloodlineAllocatedCount: 0, viewportWidth: 1000, viewportHeight: 600 })).toBeNull();
  });
  it('counts Set III canonical additions, removals and reassignment independently', () => {
    const tree = makeTree();
    tree.nodes[30] = makeNode(30, 'Shadow', { shadowOfNodeId: 2 });
    const base = createEmptyBuild('poe2').tree;
    const before = { ...base, allocatedNodeIds: [1], weaponSet1NodeIds: [], weaponSet2NodeIds: [3], weaponSet3NodeIds: [30] };
    const after = { ...before, weaponSet2NodeIds: [], weaponSet3NodeIds: [2, 3, 4] };
    expect([...collectCanonicalSpecNodeSet(before, tree)].sort()).toEqual([1, 2, 3]);
    const diff = computeTreeSpecNodeDiff(after, before, tree);
    expect([...diff.added]).toEqual([4]);
    expect(diff.removed.size).toBe(0);
    expect(diff.ws2ChangedCount).toBe(1);
    expect(diff.ws3ChangedCount).toBe(2);
    expect(computeTreeSpecNodeDiff(base, before, tree).ws3ChangedCount).toBe(1);
  });
});
