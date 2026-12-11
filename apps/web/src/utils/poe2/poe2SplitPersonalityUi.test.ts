import fs from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Locale } from '@webpob/core';
import { createEmptyBuild, findShortestPathToNode, hydrateCompactTree, registerTreeData, registerUniques, type CompactUniqueEntry } from '@webpob/data';
import { POE2_SPLIT_PERSONALITY_VARIANTS, createPoe2SplitPersonalityItem, detectPoe2SplitPersonalityClassId } from '@webpob/calc';
import { createEmptyCalcOutput } from '../emptyCalcOutput';

// Render parent controls and invoke their handlers without running browser effects.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[], effects: [] as Array<{ run: () => unknown; deps: unknown[] }> }));
const frames = vi.hoisted(() => [] as Array<{ id: number; state: string }>);
vi.mock('../treeNodeSprites', async original => {
  const actual = await original<typeof import('../treeNodeSprites')>();
  return { ...actual, resolveNodeSpriteDrawPlan: (options: Parameters<typeof actual.resolveNodeSpriteDrawPlan>[0]) => {
    frames.push({ id: options.node.id, state: options.state });
    return actual.resolveNodeSpriteDrawPlan(options);
  } };
});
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
vi.mock('../../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  warmCalcWorker: vi.fn(),
  pickBestSkillInWorker: vi.fn(),
}));
import { useWebPobStore as store } from '../../store/useWebPobStore';
import { Poe2JewelWorkshopModal } from '../../components/poe2/Poe2JewelWorkshopModal';
import { ItemsTab } from '../../components/ItemsTab';
import { PassiveTreeCanvas } from '../../components/PassiveTreeCanvas';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';

const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')));
const start = 44683, socket = 61834, warriorStart = 47175, warriorNode = 3936;
const trunk = [start, ...findShortestPathToNode(tree, new Set([start]), socket)];
const unique: CompactUniqueEntry = { en: 'Split Personality', zh: '人格分裂', zhTw: '人格分裂', b: 'Ruby', bz: '红玉', bzTw: '紅玉', s: 'Jewel', e: [POE2_SPLIT_PERSONALITY_VARIANTS[0].explicit], limit: 1 };

function seed(locale: Locale = 'en') {
  const build = createEmptyBuild('poe2');
  build.classId = 'Monk'; build.ascendancyId = 'Invoker';
  build.tree = { ...build.tree, treeVersion: '0_5', allocatedNodeIds: [...trunk], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: { [socket]: 'split' } };
  build.items = { split: createPoe2SplitPersonalityItem('Warrior', 'split') };
  store.setState({ build, locale, treePaintMode: 'shared', past: [], future: [], calc: createEmptyCalcOutput(build), calcReady: true, dataLoading: false, ensureOfficialDataLoaded: vi.fn(async () => {}) });
  return build;
}
type Element = ReactElement<Record<string, any>>;
function findElement(value: unknown, predicate: (el: Element) => boolean): Element | undefined {
  if (Array.isArray(value)) {
    for (const child of value) { const found = findElement(child, predicate); if (found) return found; }
  } else if (value && typeof value === 'object' && 'props' in value) {
    const el = value as Element;
    if (predicate(el)) return el;
    return findElement(el.props.children, predicate);
  }
  return undefined;
}
function byTestId(value: unknown, id: string): Element {
  const el = findElement(value, el => el.props['data-testid'] === id);
  expect(el, id).toBeDefined(); return el!;
}
function renderItems() { hooks.cursor = 0; return ItemsTab(); }
function renderCanvas() { hooks.cursor = 0; hooks.effects = []; return PassiveTreeCanvas(); }
function resetHooks() { hooks.cursor = 0; hooks.slots = []; hooks.effects = []; }
beforeEach(() => { registerTreeData(tree); registerUniques({ game: 'poe2', count: 1, uniques: [unique] }); resetHooks(); seed(); });
afterEach(() => vi.unstubAllGlobals());

function canvasHarness() {
  type Path = Array<{ op: string; args: number[] }>;
  const strokes: Array<{ color: unknown; dash: number[]; path: Path }> = [];
  let path: Path = [], dash: number[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, { get: (target, key: string) => {
    if (key === 'beginPath') return () => { path = []; };
    if (['moveTo', 'lineTo', 'arc'].includes(key)) return (...args: number[]) => { path.push({ op: key, args }); };
    if (key === 'setLineDash') return (value: number[]) => { dash = value; };
    if (key === 'stroke') return () => { strokes.push({ color: target.strokeStyle, dash: [...dash], path: [...path] }); };
    if (key.startsWith('create')) return () => ({ addColorStop: () => {} });
    if (key === 'measureText') return () => ({ width: 20 });
    return target[key] ?? (() => {});
  } });
  let view = renderCanvas();
  const canvas = findElement(view, el => el.type === 'canvas')!;
  const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 3000, height: 3000 }), getContext: () => ctx };
  canvas.props.ref.current = surface;
  view.props.ref.current = { clientWidth: 3000, clientHeight: 3000 };
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  return {
    draw: () => { frames.length = 0; strokes.length = 0; hooks.effects.reduce((a, b) => a.deps.length > b.deps.length ? a : b).run(); return strokes; },
    hover: (id: number) => {
      canvas.props.onMouseMove({ clientX: 1500 + tree.nodes[id]!.x * 0.08, clientY: 1500 + tree.nodes[id]!.y * 0.08, currentTarget: surface });
      view = renderCanvas(); return view;
    },
  };
}

describe('alternate start canvas visuals', () => {
  it.each(['shared', 'set1', 'set2'] as const)('lights the connector from the virtual start in %s mode', mode => {
    store.setState({ treePaintMode: mode, build: { ...store.getState().build, activeWeaponSet: mode === 'set2' ? 2 : 1 } });
    const harness = canvasHarness();
    harness.draw();
    expect(frames).toContainEqual({ id: warriorNode, state: 'canAllocate' });
    expect(frames).toContainEqual({ id: 38646, state: 'canAllocate' });
    const hasConnector = (stroke: { path: Array<{ op: string; args: number[] }> }) =>
      [warriorStart, warriorNode].every(id => stroke.path.some(part => ['moveTo', 'lineTo'].includes(part.op) && part.args[0] === tree.nodes[id]!.x && part.args[1] === tree.nodes[id]!.y));
    harness.hover(warriorNode);
    expect(harness.draw().some(stroke => hasConnector(stroke) && stroke.color === '#fbbf24' && stroke.dash.length > 0)).toBe(true);
    store.getState().togglePassiveNode(warriorNode);
    renderCanvas();
    const color = mode === 'shared' ? '#e8bc72' : mode === 'set1' ? '#22d3ee' : '#e879f9';
    expect(harness.draw().some(stroke => hasConnector(stroke) && stroke.color === color && stroke.dash.length === 0)).toBe(true);
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('draws an unlocked halo and localized badge in %s', locale => {
    seed(locale);
    const harness = canvasHarness();
    expect(harness.draw().some(stroke => stroke.color === '#fbbf24' && stroke.path.some(part => part.op === 'arc' && part.args[0] === tree.nodes[warriorStart]!.x && part.args[1] === tree.nodes[warriorStart]!.y))).toBe(true);
    const view = harness.hover(warriorStart);
    const badge = renderToStaticMarkup(byTestId(view, 'alternate-class-start-unlocked'));
    expect(badge).toContain(locale === 'en' ? 'Alternate Class Start Unlocked' : locale === 'zh-CN' ? '已解锁异职业起点' : '已解鎖異職業起點');
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(warriorStart);
  });
});

describe('Issue #16 real PoE 2 0_5 store allocation and pruning', () => {
  it('allocates exactly one point from Warrior, with all class starts remaining virtual', () => {
    store.getState().togglePassiveNode(warriorNode);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([...trunk, warriorNode]);
    for (const id of Object.values(tree.classStartNodeIds)) {
      store.getState().togglePassiveNode(id);
    }
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([...trunk, warriorNode]);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(warriorStart);
  });
  it.each(['set1', 'set2'] as const)('paints one point into %s without allocating the foreign start', mode => {
    store.setState({ treePaintMode: mode }); store.getState().togglePassiveNode(warriorNode);
    const result = store.getState().build.tree;
    expect(result.allocatedNodeIds).toEqual(trunk);
    expect(result.weaponSet1NodeIds).toEqual(mode === 'set1' ? [warriorNode] : []);
    expect(result.weaponSet2NodeIds).toEqual(mode === 'set2' ? [warriorNode] : []);
  });
  it.each(['shared', 'set1', 'set2'] as const)('respects the socket grant mode when painting %s', mode => {
    const build = store.getState().build;
    store.setState({ treePaintMode: mode, build: { ...build, tree: { ...build.tree,
      allocatedNodeIds: trunk.filter(id => id !== socket), weaponSet1NodeIds: [socket],
    } } });
    store.getState().togglePassiveNode(warriorNode);
    const result = store.getState().build.tree;
    const added = [...result.allocatedNodeIds, ...result.weaponSet1NodeIds, ...result.weaponSet2NodeIds].filter(id => !trunk.includes(id));
    if (mode === 'set1') expect(added).toEqual([warriorNode]);
    else expect(added.length).toBeGreaterThan(1);
    expect([...result.allocatedNodeIds, ...result.weaponSet1NodeIds, ...result.weaponSet2NodeIds]).not.toContain(warriorStart);
  });
  it('removing a Warrior leaf preserves its connected branch and grant', () => {
    store.getState().togglePassiveNode(warriorNode);
    const leaf = tree.nodes[warriorNode]!.adjacent.find(id => id !== warriorStart && tree.nodes[id]?.kind !== 'start')!;
    expect(leaf).toBeDefined();
    store.getState().togglePassiveNode(leaf); store.getState().unallocatePassiveNode(leaf);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([...trunk, warriorNode]);
    expect(store.getState().build.tree.socketedJewels?.[socket]).toBe('split');
  });
  it('cutting the Monk trunk prunes the socket and foreign branch', () => {
    store.getState().togglePassiveNode(warriorNode);
    store.getState().unallocatePassiveNode(trunk[1]!);
    const allocated = store.getState().build.tree.allocatedNodeIds;
    expect(allocated).not.toContain(socket); expect(allocated).not.toContain(warriorNode);
  });
  it('unsocketing revokes the foreign branch', () => {
    store.getState().togglePassiveNode(warriorNode); store.getState().socketJewel(socket, null);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual(trunk);
  });
  it('socketing a second variant enforces Limited to 1 and prunes the old start branch', () => {
    const nextSocket = Object.values(tree.nodes).find(node => node.kind === 'jewel' && node.id !== socket)!;
    const build = store.getState().build;
    const secondPath = findShortestPathToNode(tree, new Set(trunk), nextSocket.id);
    store.setState({ build: { ...build, tree: { ...build.tree, allocatedNodeIds: [...new Set([...trunk, ...secondPath])] } } });
    store.getState().togglePassiveNode(warriorNode);
    store.getState().socketJewel(nextSocket.id, createPoe2SplitPersonalityItem('Sorceress', 'replacement'));
    const result = store.getState().build.tree;
    expect(result.socketedJewels).toEqual({ [nextSocket.id]: 'replacement' });
    expect(result.allocatedNodeIds).not.toContain(warriorNode);
    expect(result.allocatedNodeIds).not.toContain(warriorStart);
  });
});

describe('Split Personality variant controls in all locales', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders and applies all six workshop and item variants in %s', locale => {
    seed(locale);
    let workshop = Poe2JewelWorkshopModal({ socketNodeId: socket, onClose: vi.fn() });
    const select = byTestId(workshop, 'poe2-workshop-split-class');
    const html = renderToStaticMarkup(select);
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) expect(html).toContain(locale === 'en' ? v.en : locale === 'zh-TW' ? v.zhTw : v.zh);
    expect(findElement(workshop, el => el.props['data-testid'] === 'poe2-workshop-affected')).toBeUndefined();
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) {
      byTestId(workshop, 'poe2-workshop-split-class').props.onChange({ target: { value: v.id } });
      hooks.cursor = 0;
      workshop = Poe2JewelWorkshopModal({ socketNodeId: socket, onClose: vi.fn() });
      const preview = renderToStaticMarkup(byTestId(workshop, 'poe2-workshop-split-preview'));
      expect(preview).toContain(locale === 'en' ? v.en : locale === 'zh-TW' ? (v.id === 'Shadow' ? '暗影' : v.zhTw) : v.zh);
      if (locale !== 'en') expect(preview).not.toMatch(/Can Allocate|starting point/);
    }
    resetHooks();
    let items = renderItems();
    byTestId(items, `jewel-socket-row-${socket}`).props.onClick();
    items = renderItems();
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) {
      const pill = byTestId(items, `items-unique-variant-${v.id.toLowerCase()}`);
      expect(renderToStaticMarkup(pill)).toContain(locale === 'en' ? v.en : locale === 'zh-TW' ? v.zhTw : v.zh);
      pill.props.onClick();
      const result = store.getState().build;
      expect(detectPoe2SplitPersonalityClassId(result.items[result.tree.socketedJewels![socket]!]!)).toBe(v.id);
      items = renderItems();
      const switcher = byTestId(items, `items-jewel-split-variant-${v.id.toLowerCase()}`);
      switcher.props.onClick();
      expect(detectPoe2SplitPersonalityClassId(store.getState().build.items[store.getState().build.tree.socketedJewels![socket]!]!)).toBe(v.id);
    }
  });
  it('renders metadata-backed variants as well as the pre-data fallback', () => {
    registerUniques({ game: 'poe2', count: 1, uniques: [{ ...unique, variants: POE2_SPLIT_PERSONALITY_VARIANTS.map(v => ({ ...v, e: [v.explicit] })) }] });
    const items = renderItems();
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) byTestId(items, `items-unique-variant-${v.id.toLowerCase()}`);
  });
  it('includes the limit replacement and branch pruning in the workshop worker preview', () => {
    vi.useFakeTimers();
    try {
      const secondSocket = Object.values(tree.nodes).find(node => node.kind === 'jewel' && node.id !== socket)!;
      const build = store.getState().build;
      const path = findShortestPathToNode(tree, new Set(trunk), secondSocket.id);
      store.setState({ build: { ...build, tree: { ...build.tree, allocatedNodeIds: [...new Set([...trunk, ...path])] } } });
      store.getState().togglePassiveNode(warriorNode);
      let workshop = Poe2JewelWorkshopModal({ socketNodeId: secondSocket.id, onClose: vi.fn() });
      byTestId(workshop, 'poe2-workshop-kind').props.onChange({ target: { value: 'Split Personality' } });
      hooks.cursor = 0; hooks.effects = [];
      workshop = Poe2JewelWorkshopModal({ socketNodeId: secondSocket.id, onClose: vi.fn() });
      byTestId(workshop, 'poe2-workshop-split-class').props.onChange({ target: { value: 'Sorceress' } });
      hooks.cursor = 0; hooks.effects = [];
      workshop = Poe2JewelWorkshopModal({ socketNodeId: secondSocket.id, onClose: vi.fn() });
      expect(renderToStaticMarkup(byTestId(workshop, 'poe2-workshop-split-conflict'))).toContain('Limited to: 1');
      vi.stubGlobal('window', { setTimeout, clearTimeout });
      hooks.effects.find(effect => effect.deps[0] === store.getState().build)!.run();
      vi.runAllTimers();
      const requests = vi.mocked(calculateBatchInWorker).mock.calls.at(-1)![0];
      const after = requests.find(request => request.key === 'after')!.build;
      expect(after.tree.socketedJewels).toEqual({ [secondSocket.id]: 'poe2-workshop-preview' });
      expect(after.tree.allocatedNodeIds).not.toContain(warriorNode);
      expect(after.items['poe2-workshop-preview']!.baseName).toBe('Ruby');
      expect(after.items['poe2-workshop-preview']!.rawText).not.toContain('Radius:');
      expect(detectPoe2SplitPersonalityClassId(after.items['poe2-workshop-preview']!)).toBe('Sorceress');
    } finally { vi.useRealTimers(); }
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('finds all six class variants by localized database searches in %s', locale => {
    seed(locale);
    let items = renderItems();
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) {
      byTestId(items, 'items-unique-search').props.onChange({ target: { value: locale === 'en' ? v.en : locale === 'zh-TW' ? v.zhTw : v.zh } });
      items = renderItems();
      byTestId(items, `items-unique-variant-${v.id.toLowerCase()}`);
    }
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('offers six socket picker and socketed variant switches in %s', locale => {
    seed(locale);
    let canvas = renderCanvas();
    byTestId(canvas, 'tree-tools-menu-btn').props.onClick();
    canvas = renderCanvas();
    byTestId(canvas, 'open-poe2-jewel-workshop-btn').props.onClick();
    canvas = renderCanvas();
    const workshop = findElement(canvas, el => typeof el.props.onOpenPicker === 'function')!;
    expect(workshop).toBeDefined();
    for (const v of POE2_SPLIT_PERSONALITY_VARIANTS) {
      workshop.props.onOpenPicker(socket); canvas = renderCanvas();
      const switcher = byTestId(canvas, `socketed-split-personality-variant-${v.id.toLowerCase()}`);
      const label = locale === 'en' ? v.en : locale === 'zh-TW' ? v.zhTw : v.zh;
      expect(renderToStaticMarkup(switcher)).toContain(label);
      switcher.props.onClick();
      expect(detectPoe2SplitPersonalityClassId(store.getState().build.items[store.getState().build.tree.socketedJewels![socket]!]!)).toBe(v.id);
      canvas = renderCanvas();
      const picker = byTestId(canvas, `socket-unique-variant-split-personality-${v.id.toLowerCase()}`);
      expect(renderToStaticMarkup(picker)).toContain(label);
      picker.props.onClick();
      expect(detectPoe2SplitPersonalityClassId(store.getState().build.items[store.getState().build.tree.socketedJewels![socket]!]!)).toBe(v.id);
      expect(findElement(renderCanvas(), el => el.props['data-testid'] === picker.props['data-testid'])).toBeUndefined();
    }
  });
});
