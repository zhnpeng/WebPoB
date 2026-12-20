import fs from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAllocationOrderBadgeMap, type Build, type GameId, type Locale, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { createEmptyBuild, findShortestPathToNode, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { synthesizePoE1ClusterSubgraphs } from './poe1/clusterSubgraphLayout';

// Invoke the real controls while retaining hook state; browser effects run only on demand.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[], effects: [] as Array<{ run: () => unknown; deps: unknown[] }> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: (run: () => unknown, deps: unknown[] = []) => { hooks.effects.push({ run, deps }); },
  useLayoutEffect: () => {},
}));
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  computeHeatmapInWorker: vi.fn(), computeNodePowerInWorker: vi.fn(),
  warmCalcWorker: vi.fn(), pickBestSkillInWorker: vi.fn(),
}));
import { useWebPobStore as store } from '../store/useWebPobStore';
import { PassiveTreeCanvas } from '../components/PassiveTreeCanvas';

function makeTree(game: GameId): PassiveTreeData {
  const classId = game === 'poe1' ? 'Witch' : 'Monk';
  const asc = game === 'poe1' ? 'Occultist' : 'Invoker';
  const node = (id: number, adjacent: number[], extra: Partial<PassiveNode> = {}): PassiveNode => ({
    id, name: { en: `Passive ${id}`, zh: `天赋 ${id}`, zhTw: `天賦 ${id}` }, kind: 'small',
    x: id * 200, y: 0, stats: [], adjacent, ...extra,
  });
  return { game, version: 'allocation-test', isOfficialFull: true, classStartNodeIds: { [classId]: 1 }, nodes: {
    1: node(1, [2, 6], { kind: 'start', classStartId: classId }),
    2: node(2, [1, 3, 5]), 3: node(3, [2, 4]), 4: node(4, [3]), 5: node(5, [2]),
    6: node(6, [1, 7]), 7: node(7, [6], { kind: 'notable' }),
    10: node(10, [11], { kind: 'start', ascendancyId: asc, name: { en: asc, zh: '升华', zhTw: '昇華' } }),
    11: node(11, [10, 12], { ascendancyId: asc }), 12: node(12, [11], { ascendancyId: asc }),
    20: node(20, [21], { kind: 'start', ascendancyId: 'bloodline_test', name: { en: 'bloodline_test', zh: '血脉', zhTw: '血脈' } }),
    21: node(21, [20], { ascendancyId: 'bloodline_test' }),
  } };
}
let tree: PassiveTreeData;
function seed(game: GameId = 'poe1', allocatedNodeIds = [1], locale: Locale = 'en') {
  tree = makeTree(game);
  registerTreeData(tree);
  const base = createEmptyBuild(game);
  const build: Build = { ...base, classId: game === 'poe1' ? 'Witch' : 'Monk', ascendancyId: game === 'poe1' ? 'Occultist' : 'Invoker',
    secondaryAscendancyId: game === 'poe1' ? 'bloodline_test' : undefined,
    tree: { ...base.tree, treeVersion: tree.version, allocatedNodeIds, weaponSet1NodeIds: [], weaponSet2NodeIds: [],
      allocationOrder: undefined, ascendancyAllocationOrder: undefined },
  };
  build.treeSpecs = [build.tree]; build.activeTreeSpecIndex = 0;
  store.setState({ build, locale, showAllocationOrder: false, past: [], future: [], canUndo: false, canRedo: false,
    activeTab: 'tree', treePaintMode: 'shared', treeFocusMode: false, calc: createEmptyCalcOutput(build),
    calcReady: true, dataLoading: false, ensureOfficialDataLoaded: vi.fn(async () => {}) });
  return build;
}
function badges() { return buildAllocationOrderBadgeMap(tree, store.getState().build.tree, [1], [10, 20]); }
function expectLegalOrder(expected: number[]) {
  const spec = store.getState().build.tree;
  expect(spec.allocationOrder).toEqual(expected);
  expect(store.getState().build.treeSpecs?.[store.getState().build.activeTreeSpecIndex ?? 0]?.allocationOrder).toEqual(expected);
  const prefix = new Set([1]);
  for (const [index, id] of expected.entries()) {
    expect(tree.nodes[id]!.adjacent.some(neighbor => prefix.has(neighbor))).toBe(true);
    expect(badges().get(id)?.step).toBe(index + 1);
    prefix.add(id);
  }
}
type Element = ReactElement<Record<string, any>>;
function find(value: unknown, predicate: (el: Element) => boolean): Element | undefined {
  if (Array.isArray(value)) {
    for (const child of value) { const found = find(child, predicate); if (found) return found; }
  } else if (value && typeof value === 'object' && 'props' in value) {
    const element = value as Element;
    return predicate(element) ? element : find(element.props.children, predicate);
  }
  return undefined;
}
function byId(value: unknown, id: string): Element {
  const element = find(value, el => el.props['data-testid'] === id);
  expect(element, id).toBeDefined(); return element!;
}
function render() { hooks.cursor = 0; hooks.effects = []; return PassiveTreeCanvas(); }
function exposeMetrics() {
  vi.stubGlobal('window', {});
  const effect = hooks.effects.find(effect => effect.run.toString().includes('__WEBPOB_TREE_METRICS__'));
  expect(effect).toBeDefined(); effect!.run();
  return (window as unknown as { __WEBPOB_TREE_METRICS__: {
    inspectNode: (id: number) => void;
    getAllocationOrderMap: () => Record<string, { label: string; kind: string; step: number }>;
  } }).__WEBPOB_TREE_METRICS__;
}
beforeEach(() => { hooks.cursor = 0; hooks.slots = []; hooks.effects = []; seed(); });
afterEach(() => vi.unstubAllGlobals());

describe('allocation order store lifecycle', () => {
  it('starts disabled for defaults and leaves ordinary edits free of metadata', () => {
    expect(store.getInitialState().showAllocationOrder).toBe(false);
    store.getState().togglePassiveNode(4);
    expect(store.getState().build.tree.allocationOrder).toBeUndefined();
  });
  it.each<GameId>(['poe1', 'poe2'])('materializes and persists existing %s allocations without an undo step', game => {
    seed(game, [1, 4, 3, 2, 10, 12, 11]);
    const setItem = vi.fn(); vi.stubGlobal('localStorage', { setItem });
    store.getState().toggleAllocationOrder();
    expect(store.getState().showAllocationOrder).toBe(true);
    expectLegalOrder([2, 3, 4]);
    expect(store.getState().build.tree.ascendancyAllocationOrder).toEqual([11, 12]);
    expect(store.getState().past).toEqual([]);
    const persisted = JSON.parse(setItem.mock.calls.find(([key]) => key === 'webpob_state_v1')![1]);
    expect(persisted.build.tree.allocationOrder).toEqual([2, 3, 4]);
    expect(badges().has(1)).toBe(false); expect(badges().has(10)).toBe(false);
  });
  it.each<GameId>(['poe1', 'poe2'])('appends adjacent and exact shortest-path clicks in %s', game => {
    seed(game); store.getState().setShowAllocationOrder(true);
    store.getState().togglePassiveNode(6); expectLegalOrder([6]);
    store.getState().togglePassiveNode(4); expectLegalOrder([6, 2, 3, 4]);
    store.getState().togglePassiveNode(5); expectLegalOrder([6, 2, 3, 4, 5]);
    store.getState().togglePassiveNode(12);
    expect(store.getState().build.tree.ascendancyAllocationOrder).toEqual([11, 12]);
  });
  it.each<GameId>(['poe1', 'poe2'])('repairs middle and trunk cascade deletions without gaps in %s', game => {
    seed(game); store.getState().setShowAllocationOrder(true);
    for (const id of [7, 4, 5]) store.getState().togglePassiveNode(id);
    expectLegalOrder([6, 7, 2, 3, 4, 5]);
    store.getState().unallocatePassiveNode(3); expectLegalOrder([6, 7, 2, 5]);
    store.getState().unallocatePassiveNode(2); expectLegalOrder([6, 7]);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(4);
  });
  it('numbers both weapon sets continuously with shared allocations and repairs set deletion', () => {
    seed('poe2'); store.getState().setShowAllocationOrder(true);
    store.getState().togglePassiveNode(2);
    store.setState({ treePaintMode: 'set1' }); store.getState().togglePassiveNode(4);
    store.setState({ treePaintMode: 'set2' }); store.getState().togglePassiveNode(7);
    expectLegalOrder([2, 3, 4, 6, 7]);
    expect([...badges().values()].map(badge => badge.kind)).toEqual(['shared', 'set1', 'set1', 'set2', 'set2']);
    store.getState().unallocatePassiveNode(3); expectLegalOrder([2, 6, 7]);
  });
  it('restores exact order through undo and redo and clears both sequences on reset', () => {
    store.getState().setShowAllocationOrder(true);
    store.getState().togglePassiveNode(7); store.getState().togglePassiveNode(4);
    store.getState().undo(); expectLegalOrder([6, 7]);
    store.getState().redo(); expectLegalOrder([6, 7, 2, 3, 4]);
    store.getState().togglePassiveNode(12); store.getState().resetPassiveTree();
    expect(store.getState().build.tree.allocationOrder).toBeUndefined();
    expect(store.getState().build.tree.ascendancyAllocationOrder).toBeUndefined();
    expect(store.getState().build.treeSpecs?.[0]?.allocationOrder).toBeUndefined();
  });
  it('auto-enables only ordered imports and resets for unordered imports', async () => {
    const build = seed('poe1', [1, 2]);
    await store.getState().replaceBuild({ ...build, tree: { ...build.tree, allocationOrder: [2] } });
    expect(store.getState().showAllocationOrder).toBe(true);
    await store.getState().replaceBuild(build); expect(store.getState().showAllocationOrder).toBe(false);
    await store.getState().replaceBuild({ ...build, tree: { ...build.tree, allocatedNodeIds: [1, 10, 11], ascendancyAllocationOrder: [11] } });
    expect(store.getState().showAllocationOrder).toBe(true);
  });
  it('retains guides while hidden and repairs subsequent edits', () => {
    store.getState().setShowAllocationOrder(true); store.getState().togglePassiveNode(4);
    store.getState().setShowAllocationOrder(false); store.getState().unallocatePassiveNode(3);
    expectLegalOrder([2]); expect(store.getState().showAllocationOrder).toBe(false);
  });
  it('keeps the view toggle stable on spec switches and materializes only when enabled', () => {
    const build = seed('poe1', [1, 2]);
    const target = { ...build.tree, allocatedNodeIds: [1, 6, 7], allocationOrder: [6, 7] };
    store.setState({ build: { ...build, treeSpecs: [build.tree, target] } });
    store.getState().switchTreeSpec(1); expect(store.getState().showAllocationOrder).toBe(false);
    expectLegalOrder([6, 7]);
    store.getState().setShowAllocationOrder(true); store.getState().switchTreeSpec(0);
    expect(store.getState().showAllocationOrder).toBe(true); expectLegalOrder([2]);
  });
  it('repairs stale order when enabling and preserves independent Bloodline numbering', () => {
    const build = seed('poe1', [1, 2, 3, 10, 11, 20, 21]);
    store.setState({ build: { ...build, tree: { ...build.tree, allocationOrder: [3, 999, 2, 2], ascendancyAllocationOrder: [21, 11] } } });
    store.getState().setShowAllocationOrder(true); expectLegalOrder([2, 3]);
    expect(badges().get(11)?.label).toBe('A1'); expect(badges().get(21)?.label).toBe('B1');
    expect(badges().has(20)).toBe(false);
  });
  it('drops previous ascendancy order when changing ascendancy', () => {
    seed('poe1', [1, 2, 10, 11, 20, 21]); store.getState().setShowAllocationOrder(true);
    store.getState().setBuildMeta({ ascendancyId: '' });
    expectLegalOrder([2]); expect(store.getState().build.tree.ascendancyAllocationOrder).toEqual([21]);
    store.getState().setBuildMeta({ secondaryAscendancyId: '' });
    expect(store.getState().build.tree.ascendancyAllocationOrder).toBeUndefined();
  });
  it('reconciles cluster allocation, cascade removal, and unsocketing in the primary sequence', () => {
    tree = hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')));
    registerTreeData(tree);
    const base = store.getState().build;
    const start = tree.classStartNodeIds[base.classId]!;
    const trunk = findShortestPathToNode(tree, new Set([start]), 32763);
    store.setState({ build: { ...base, tree: { ...base.tree, treeVersion: tree.version, allocatedNodeIds: [start, ...trunk] } } });
    store.getState().setShowAllocationOrder(true);
    store.getState().socketJewel(32763, {
      id: 'order-cluster', name: 'Order Cluster', baseName: 'Large Cluster Jewel', rarity: 'RARE', slotType: 'Any', quality: 0,
      implicits: ['Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets', 'Added Small Passive Skills grant: 12% increased Fire Damage'],
      explicits: ['1 Added Passive Skill is Cremator'],
    });
    const allocated = store.getState().build.tree;
    expect(allocated.clusterNodeIds!.length).toBeGreaterThan(0);
    for (const id of allocated.clusterNodeIds!) expect(allocated.allocationOrder).toContain(id);
    const expectClusterPrefix = () => {
      const current = store.getState().build;
      const edges = synthesizePoE1ClusterSubgraphs(current, tree).flatMap(graph => graph.connectors);
      const prefix = new Set([start, ...trunk]);
      for (const id of current.tree.allocationOrder!) {
        if (!trunk.includes(id)) expect(edges.some(edge => (edge.fromId === id && prefix.has(edge.toId)) ||
          (edge.toId === id && prefix.has(edge.fromId))), `cluster prefix at ${id}`).toBe(true);
        prefix.add(id);
      }
    };
    expectClusterPrefix();
    const removed = allocated.clusterNodeIds!.at(-1)!;
    store.getState().unallocatePassiveNode(removed);
    expect(store.getState().build.tree.allocationOrder).not.toContain(removed);
    store.getState().togglePassiveNode(removed);
    expect(store.getState().build.tree.allocationOrder).toContain(removed);
    expectClusterPrefix();
    // Remove every generated passive, then allocate a distant node with a multi-node path.
    store.getState().transformBuild(current => ({ ...current, tree: { ...current.tree,
      allocatedNodeIds: [start, ...trunk], clusterNodeIds: [], allocationOrder: trunk,
    } }));
    store.getState().togglePassiveNode(removed);
    expect(store.getState().build.tree.allocationOrder!.length).toBeGreaterThan(2);
    expectClusterPrefix();
    // Add a real main-tree branch after the cluster and verify the canvas uses the stored sequence.
    const mainLeaf = [start, ...trunk].flatMap(id => tree.nodes[id]!.adjacent)
      .find(id => tree.nodes[id]?.kind !== 'start' && !trunk.includes(id))!;
    store.getState().togglePassiveNode(mainLeaf);
    render();
    const map = exposeMetrics().getAllocationOrderMap();
    store.getState().build.tree.allocationOrder!.forEach((id, index) => expect(map[String(id)]?.step).toBe(index + 1));
    store.getState().socketJewel(32763, null);
    expect(store.getState().build.tree.clusterNodeIds).toEqual([]);
    expect(store.getState().build.tree.allocationOrder).toEqual([...trunk, mainLeaf]);
  });
  it('materializes order metadata when Undo/Redo crosses unordered history snapshots while Allocation Order is enabled', () => {
    seed('poe2', [1]);
    store.getState().togglePassiveNode(2);
    store.getState().togglePassiveNode(3);
    expect(store.getState().build.tree.allocationOrder).toBeUndefined();
    expect(store.getState().past.every(snapshot => snapshot.tree.allocationOrder === undefined)).toBe(true);

    store.getState().setShowAllocationOrder(true);
    expect(store.getState().build.tree.allocationOrder).toEqual([2, 3]);

    // Undo into an unordered past snapshot must still materialize persisted & shareable order metadata.
    store.getState().undo();
    const afterUndo = store.getState().build;
    expect(store.getState().showAllocationOrder).toBe(true);
    expect(afterUndo.tree.allocatedNodeIds).toEqual([1, 2]);
    expect(afterUndo.tree.allocationOrder).toEqual([2]);
    expect(afterUndo.treeSpecs?.[afterUndo.activeTreeSpecIndex ?? 0]?.allocationOrder).toEqual([2]);
    render();
    expect(exposeMetrics().getAllocationOrderMap()['2']?.step).toBe(1);
    const undoXml = buildToPobXml(afterUndo);
    expect(undoXml).toContain('webpobAllocationOrder="2"');
    expect(xmlToBuild(undoXml).tree.allocationOrder).toEqual([2]);

    // Redo counterpart: undo while mode is OFF, enable mode, then redo into an unordered future snapshot.
    seed('poe2', [1]);
    store.getState().togglePassiveNode(2);
    store.getState().togglePassiveNode(3);
    store.getState().undo();
    expect(store.getState().future[0]?.tree.allocationOrder).toBeUndefined();
    store.getState().setShowAllocationOrder(true);
    store.getState().redo();
    const afterRedo = store.getState().build;
    expect(store.getState().showAllocationOrder).toBe(true);
    expect(afterRedo.tree.allocatedNodeIds).toEqual([1, 2, 3]);
    expect(afterRedo.tree.allocationOrder).toEqual([2, 3]);
    expect(afterRedo.treeSpecs?.[afterRedo.activeTreeSpecIndex ?? 0]?.allocationOrder).toEqual([2, 3]);
    const redoXml = buildToPobXml(afterRedo);
    expect(redoXml).toContain('webpobAllocationOrder="2,3"');
    expect(xmlToBuild(redoXml).tree.allocationOrder).toEqual([2, 3]);
  });

  it.each(['createNewBuild', 'loadSampleBuild', 'switchGame'] as const)('resets the view on %s', action => {
    store.getState().setShowAllocationOrder(true);
    store.getState()[action]('poe2'); expect(store.getState().showAllocationOrder).toBe(false);
  });
});

describe('allocation order canvas drawing', () => {
  it('numbers shared and weapon-set badges continuously in gold, red, green and blue', () => {
    const build = seed('poe2', [1, 2]);
    store.setState({ showAllocationOrder: true, build: { ...build, activeWeaponSet: 3,
      tree: { ...build.tree, weaponSet1NodeIds: [3], weaponSet2NodeIds: [6], weaponSet3NodeIds: [7],
        allocationOrder: [2, 3, 6, 7] } } });
    expect([...badges().values()].map(badge => [badge.step, badge.kind])).toEqual([
      [1, 'shared'], [2, 'set1'], [3, 'set2'], [4, 'set3'],
    ]);
    const drawn: Array<{ label: string; text: unknown; border: unknown }> = [];
    let border: unknown;
    const ctx = new Proxy({} as Record<string, unknown>, { get: (state, key: string) => {
      if (key === 'fillText') return (label: string) => { drawn.push({ label, text: state.fillStyle, border }); };
      if (key === 'stroke') return () => { border = state.strokeStyle; };
      if (key === 'measureText') return (label: string) => ({ width: label.length * 100 });
      if (key.startsWith('create')) return () => ({ addColorStop: () => {} });
      return state[key] ?? (() => {});
    } });
    const view = render();
    find(view, el => el.type === 'canvas')!.props.ref.current = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 3000, height: 3000 }), getContext: () => ctx,
    };
    view.props.ref.current = { clientWidth: 3000, clientHeight: 3000 };
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    hooks.effects.find(effect => effect.run.toString().includes('pendingOrderBadges'))!.run();
    expect(drawn).toEqual(expect.arrayContaining([
      { label: '1', text: '#fef3c7', border: '#f59e0b' },
      { label: '2', text: '#fee2e2', border: '#f87171' },
      { label: '3', text: '#dcfce7', border: '#4ade80' },
      { label: '4', text: '#dbeafe', border: '#60a5fa' },
    ]));
    const map = exposeMetrics().getAllocationOrderMap();
    expect(map[7]).toMatchObject({ step: 4, kind: 'set3', label: '4' });
  });
  it('draws weapon-set ascendancy badges in red, green and blue while keeping ordinary ascendancy gold', () => {
    const build = seed('poe2', [1, 10, 11]);
    tree.nodes[11]!.adjacent.push(12, 13, 14);
    tree.nodes[12] = { ...tree.nodes[11]!, id: 12, x: 2400, y: 0, adjacent: [11] };
    tree.nodes[13] = { ...tree.nodes[11]!, id: 13, x: 2600, y: 0, adjacent: [11] };
    tree.nodes[14] = { ...tree.nodes[11]!, id: 14, x: 2800, y: 0, adjacent: [11] };
    store.setState({
      showAllocationOrder: true,
      build: {
        ...build,
        activeWeaponSet: 3,
        tree: {
          ...build.tree,
          allocatedNodeIds: [1, 10, 11],
          weaponSet1NodeIds: [12],
          weaponSet2NodeIds: [13],
          weaponSet3NodeIds: [14],
          ascendancyAllocationOrder: [11, 12, 13, 14],
        },
      },
    });
    const drawn: Array<{ label: string; text: unknown; border: unknown }> = [];
    let border: unknown;
    const ctx = new Proxy({} as Record<string, unknown>, { get: (state, key: string) => {
      if (key === 'fillText') return (label: string) => { drawn.push({ label, text: state.fillStyle, border }); };
      if (key === 'stroke') return () => { border = state.strokeStyle; };
      if (key === 'measureText') return (label: string) => ({ width: label.length * 100 });
      if (key.startsWith('create')) return () => ({ addColorStop: () => {} });
      return state[key] ?? (() => {});
    } });
    const view = render();
    find(view, el => el.type === 'canvas')!.props.ref.current = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 3000, height: 3000 }), getContext: () => ctx,
    };
    view.props.ref.current = { clientWidth: 3000, clientHeight: 3000 };
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    hooks.effects.find(effect => effect.run.toString().includes('pendingOrderBadges'))!.run();
    expect(drawn).toEqual(expect.arrayContaining([
      { label: 'A1', text: '#fde68a', border: '#fbbf24' },
      { label: 'A2', text: '#fee2e2', border: '#f87171' },
      { label: 'A3', text: '#dcfce7', border: '#4ade80' },
      { label: 'A4', text: '#dbeafe', border: '#60a5fa' },
    ]));
    const metrics = exposeMetrics();
    metrics.inspectNode(13);
    const pill = byId(render(), 'tree-node-order-badge');
    const pillHtml = renderToStaticMarkup(pill);
    expect(pillHtml).toContain('Ascendancy A3');
    expect(pillHtml).toContain('II');
    expect(pill.props.style).toEqual({ borderColor: '#4ade80', color: '#dcfce7' });
  });
  it('draws every step near the tree and declutters overview while retaining milestones and important nodes', () => {
    seed('poe1', [1, 2, 3, 4, 5, 6, 7, 10, 11, 20, 21]);
    for (let id = 100; id <= 105; id++) {
      tree.nodes[id] = { ...tree.nodes[2]!, id, x: 200 * (id - 99), y: 300,
        kind: id === 100 ? 'jewel' : 'small', adjacent: [id === 100 ? 4 : id - 1, ...(id < 105 ? [id + 1] : [])] };
    }
    tree.nodes[4]!.adjacent.push(100);
    const build = store.getState().build;
    store.setState({ build: { ...build, tree: { ...build.tree, allocatedNodeIds: [...build.tree.allocatedNodeIds, 100, 101, 102, 103, 104, 105],
      allocationOrder: [2, 3, 4, 5, 6, 7, 100, 101, 102, 103, 104, 105] } } });
    store.getState().setShowAllocationOrder(true);
    const drawn: Array<{ label: string; color: unknown }> = [];
    const ctx = new Proxy({} as Record<string, unknown>, { get: (state, key: string) => {
      if (key === 'fillText') return (label: string) => { drawn.push({ label, color: state.fillStyle }); };
      if (key === 'measureText') return (label: string) => ({ width: label.length * 100 });
      if (key.startsWith('create')) return () => ({ addColorStop: () => {} });
      return state[key] ?? (() => {});
    } });
    const view = render();
    find(view, el => el.type === 'canvas')!.props.ref.current = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 3000, height: 3000 }), getContext: () => ctx,
    };
    view.props.ref.current = { clientWidth: 3000, clientHeight: 3000 };
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const draw = () => {
      drawn.length = 0;
      hooks.effects.find(effect => effect.run.toString().includes('pendingOrderBadges'))!.run();
      return drawn.filter(entry => /^(?:\d+|[AB]\d+)$/.test(entry.label));
    };
    expect(draw().map(entry => entry.label)).toEqual(expect.arrayContaining(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', 'A1', 'B1']));
    const cameraIndex = hooks.slots.findIndex(value => value && typeof value === 'object' && 'zoom' in value);
    hooks.slots[cameraIndex] = { x: 0, y: 0, zoom: 0.04 }; render();
    const distant = draw();
    expect(distant.map(entry => entry.label)).toEqual(expect.arrayContaining(['1', '6', '7', '10', '12', 'A1', 'B1']));
    expect(distant.map(entry => entry.label)).not.toContain('2');
    expect(distant.find(entry => entry.label === 'A1')?.color).toBe('#fde68a');
    expect(distant.find(entry => entry.label === 'B1')?.color).toBe('#ffe4e6');
    store.getState().setShowAllocationOrder(false); render(); expect(draw()).toEqual([]);
  });
});

describe.each<GameId>(['poe1', 'poe2'])('%s allocation order controls', game => {
  it.each<Locale>(['en', 'zh-CN', 'zh-TW'])('renders and toggles desktop and mobile controls in %s without playback', locale => {
    seed(game, [1, 2], locale);
    const label = locale === 'en' ? 'Allocation Order' : locale === 'zh-CN' ? '加点顺序' : '點法順序';
    let view = render();
    const button = byId(byId(view, 'tree-top-bar'), 'tree-allocation-order-btn');
    expect(button.props['aria-label']).toBe(label); expect(button.props['aria-pressed']).toBe(false);
    expect(find(button, el => el.type === 'span')?.props.className).toBe('hidden 2xl:inline');
    expect(renderToStaticMarkup(button)).toContain(label);
    expect(button.props.className).toContain('h-[30px]'); expect(button.props.className).toContain('shrink-0');
    button.props.onClick(); view = render(); expect(byId(view, 'tree-allocation-order-btn').props['aria-pressed']).toBe(true);
    expect(find(view, el => el.type === 'input' && el.props.type === 'range')).toBeUndefined();
    byId(view, 'mobile-tree-tools-btn').props.onClick(); view = render();
    const mobile = byId(view, 'mobile-tree-allocation-order-btn');
    expect(renderToStaticMarkup(mobile)).toContain(label); expect(mobile.props['aria-pressed']).toBe(true);
    mobile.props.onClick(); view = render(); expect(store.getState().showAllocationOrder).toBe(false);
    expect(find(view, el => el.props['data-testid'] === 'mobile-tree-allocation-order-btn')).toBeUndefined();
    expect(fs.readFileSync(new URL('../components/PassiveTreeCanvas.tsx', import.meta.url), 'utf8')).not.toMatch(/type=["']range["']/);
  });
  it.each<Locale>(['en', 'zh-CN', 'zh-TW'])('shows localized step pills in desktop and mobile details in %s', locale => {
    seed(game, [1, 2, 10, 11, ...(game === 'poe1' ? [20, 21] : [])], locale);
    store.getState().setShowAllocationOrder(true); render();
    const metrics = exposeMetrics();
    for (const id of game === 'poe1' ? [2, 11, 21] : [2, 11]) {
      metrics.inspectNode(id); const view = render();
      const text = id === 2 ? (locale === 'en' ? 'Order #1' : locale === 'zh-CN' ? '加点顺序 #1' : '點法順序 #1')
        : id === 11 ? (locale === 'en' ? 'Ascendancy A1' : locale === 'zh-CN' ? '升华顺序 A1' : '昇華順序 A1')
          : (locale === 'en' ? 'Bloodline B1' : locale === 'zh-CN' ? '血脉顺序 B1' : '血脈順序 B1');
      for (const card of ['tree-node-tooltip', 'mobile-node-detail-card']) {
        expect(renderToStaticMarkup(byId(byId(view, card), 'tree-node-order-badge'))).toContain(text);
      }
    }
    const map = metrics.getAllocationOrderMap(); map['2']!.label = 'modified';
    expect(metrics.getAllocationOrderMap()['2']!.label).toBe('1');
    store.getState().setShowAllocationOrder(false); const hidden = render();
    expect(exposeMetrics().getAllocationOrderMap()).toEqual({});
    expect(find(hidden, el => el.props['data-testid'] === 'tree-node-order-badge')).toBeUndefined();
  });
});
