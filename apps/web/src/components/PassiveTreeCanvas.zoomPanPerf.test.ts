import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PassiveNode } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { getCachedCircularMedallionCanvas } from '../utils/ascendancyArt';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { buildPassiveSearchIndex } from '../utils/passiveTreeSearch';
import { useWebPobStore as store } from '../store/useWebPobStore';
import { PassiveTreeCanvas } from './PassiveTreeCanvas';

// Drive the real canvas handlers and draw effect without a DOM or a wall-clock animation.
const hooks = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>,
  setState: vi.fn(),
  baked: true,
  queries: [] as string[],
  refs: [] as { current: unknown }[],
  memos: [] as { deps: unknown[]; value: unknown }[],
  refIndex: 0,
  memoIndex: 0,
  stateful: false,
  states: [] as unknown[],
  stateIndex: 0,
}));
vi.mock('../utils/passiveTreeSearch', { spy: true });
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    if (hooks.stateful) {
      const index = hooks.stateIndex++;
      if (!(index in hooks.states)) {
        hooks.states[index] = initial === '' ? hooks.queries.shift() ?? '' : typeof initial === 'function' ? initial() : initial;
      }
      return [
        hooks.states[index],
        (next: unknown) => {
          hooks.setState(next);
          hooks.states[index] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(hooks.states[index]) : next;
        },
      ];
    }
    return [
      initial === '' ? hooks.queries.shift() ?? '' : typeof initial === 'function' ? initial() : initial,
      hooks.setState,
    ];
  },
  useRef: (current: unknown) => hooks.refs[hooks.refIndex++] ??= { current },
  useMemo: (factory: () => unknown, deps: unknown[]) => {
    const index = hooks.memoIndex++;
    const prev = hooks.memos[index];
    if (prev && deps.length === prev.deps.length && deps.every((dep, i) => Object.is(dep, prev.deps[i]))) {
      return prev.value;
    }
    const value = factory();
    hooks.memos[index] = { deps, value };
    return value;
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (run: () => unknown) => { hooks.effects.push(run); },
  useLayoutEffect: () => {},
}));
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../utils/treeNodeSprites', async original => ({
  ...await original<typeof import('../utils/treeNodeSprites')>(),
  resolveNodeSpriteDrawPlan: ({ node }: { node: { id: number } }) => node.id !== 2 ? null : {
    iconRadiusScale: 1,
    icon: { image: 'atlas', sx: 0, sy: 0, sw: 20, sh: 20, preClippedCircle: hooks.baked },
  },
}));

class TestPath {
  moveTo = vi.fn();
  lineTo = vi.fn();
  arc = vi.fn();
}

function mount({ search = '', jump = '', extraHits = 0, oracle = false, allocationOrder, stateful = false }:
  { search?: string; jump?: string; extraHits?: number; oracle?: boolean; allocationOrder?: number[]; stateful?: boolean } = {}) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = 'canvas-motion';
  build.tree.allocatedNodeIds = [1, 2];
  if (allocationOrder) build.tree.allocationOrder = allocationOrder;
  const nodes: Record<number, PassiveNode> = {
    1: { id: 1, name: { en: 'Start', zh: '起点' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [2] },
    2: { id: 2, name: { en: 'Test', zh: '测试' }, kind: 'keystone', x: 500, y: 0, stats: [], adjacent: [1, 3] },
    3: { id: 3, name: { en: 'Small', zh: '小点' }, kind: 'small', x: 900, y: 0, stats: [], adjacent: [2] },
  };
  if (oracle) {
    build.ascendancyId = 'Oracle';
    build.tree.nodeOverrides = { 2: { name: 'Override', stats: ['+10 to Strength'] } };
    nodes[5571] = {
      id: 5571, kind: 'notable', x: 1200, y: 800, stats: [], adjacent: [], ascendancyId: 'Oracle',
      name: { en: 'Default', zh: '默认' }, classOptions: { Oracle: { name: 'Projected', stats: [] } },
    };
    nodes[5572] = {
      id: 5572, kind: 'small', x: 1100, y: 200, stats: [], adjacent: [],
      name: { en: 'Hidden', zh: '隐藏' }, unlockConstraint: { nodes: [5571] },
    };
  }
  for (let i = 0; i < extraHits; i++) {
    nodes[4 + i] = { ...nodes[3]!, id: 4 + i, x: 100 + i * 10, y: 100, adjacent: [] };
  }
  registerTreeData({
    game: build.game, version: build.tree.treeVersion, isOfficialFull: true,
    classStartNodeIds: { [build.classId]: 1 }, nodes,
  });
  store.setState({ build, locale: 'zh-CN', calc: createEmptyCalcOutput(build), treePaintMode: 'shared' });
  const frames: FrameRequestCallback[] = [];
  const rect = { width: 901, height: 601, left: 10, top: 20 };
  vi.stubGlobal('window', { devicePixelRatio: 1.5, innerWidth: 1440 });
  vi.stubGlobal('Path2D', TestPath);
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
  });
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
  const calls = {
    searchRing: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    stroke: vi.fn(), clip: vi.fn(), drawImage: vi.fn(), setTransform: vi.fn(), strokeText: vi.fn(),
    fillText: vi.fn(), roundRect: vi.fn(),
  };
  const ctx = new Proxy<Record<string, unknown>>({ ...calls }, {
    get: (obj, key: string) => obj[key] ?? (() => {}),
    set: (obj, key, value) => {
      if (key === 'strokeStyle' && value === '#facc15') calls.searchRing();
      return Reflect.set(obj, key, value);
    },
  });
  const resizes = vi.fn();
  const surface = new Proxy({
    width: 0, height: 0, style: {}, getContext: () => ctx,
    getBoundingClientRect: vi.fn(() => rect), addEventListener: vi.fn(),
    setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => true,
  }, {
    set: (obj, key, value) => {
      if (key === 'width' || key === 'height') resizes(key, value);
      return Reflect.set(obj, key, value);
    },
  });
  hooks.memos = [];
  hooks.refs = [];
  hooks.stateful = stateful;
  hooks.states = [];
  hooks.stateIndex = 0;
  hooks.setState.mockClear();
  hooks.baked = true;
  vi.mocked(buildPassiveSearchIndex).mockClear();
  const render = () => {
    hooks.effects = [];
    hooks.refIndex = hooks.memoIndex = hooks.stateIndex = 0;
    // Empty-string state fields in render order: search, jewel, cluster, jump.
    hooks.queries = [search, '', '', jump];
    return PassiveTreeCanvas();
  };
  const view = render();
  const children = view.props.children as ReactElement<Record<string, any>>[];
  const canvas = children.find(el => el?.type === 'canvas')!.props;
  const controls = children.find(el => el?.props?.['data-testid'] === 'tree-camera-controls')!.props.children;
  view.props.ref.current = surface;
  canvas.ref.current = surface;
  for (const key of ['__WEBPOB_TREE_METRICS__', 'drawCanvasRef.current = drawCanvas', 'new ResizeObserver', "addEventListener('wheel'"]) {
    hooks.effects.find(run => run.toString().replaceAll('"', "'").includes(key))!();
  }
  const metrics = (window as any).__WEBPOB_TREE_METRICS__;
  let now = performance.now();
  const frame = () => {
    expect(frames).toHaveLength(1);
    frames.shift()!(now += 16);
  };
  frame();
  const pointer = (clientX: number, pointerId = 1, pointerType = 'mouse') => ({
    currentTarget: surface, clientX, clientY: 200, pointerId, pointerType, button: 0,
  });
  const wheel = surface.addEventListener.mock.calls.find(([name]) => name === 'wheel')![1];
  return { view, canvas, surface, calls, frame, frames, resizes, resize, metrics, pointer, controls, wheel, rect, render };
}

afterEach(() => vi.unstubAllGlobals());

describe('passive tree camera and render loop', () => {
  it('preserves projected nodes and overrides on normal allocations and reindexes Oracle unlocks', () => {
    const { render } = mount({ search: 'Projected', oracle: true });
    const calls = vi.mocked(buildPassiveSearchIndex).mock.calls;
    expect(calls[0]![0].find(n => n.id === 5571)?.name.en).toBe('Projected');
    expect(calls[0]![0].some(n => n.id === 5572)).toBe(false);
    const { build } = store.getState();
    const allocate = (...ids: number[]) => {
      store.setState({ build: { ...build, tree: { ...build.tree, allocatedNodeIds: ids,
        nodeOverrides: { ...build.tree.nodeOverrides } } } });
      render();
    };
    allocate(1, 2, 3);
    allocate(1, 2);
    expect(calls).toHaveLength(1);
    allocate(1, 2, 5571);
    expect(calls).toHaveLength(2);
    expect(calls[1]![0].some(n => n.id === 5572)).toBe(true);
  });

  it('skips whitespace queries and builds the index for jump-only searches', () => {
    mount({ search: '  ', jump: '  ' });
    expect(buildPassiveSearchIndex).not.toHaveBeenCalled();
    mount({ jump: 'Test' });
    expect(buildPassiveSearchIndex).toHaveBeenCalledTimes(1);
    expect(vi.mocked(buildPassiveSearchIndex).mock.calls[0]![0]).toHaveLength(3);
  });

  it('keeps all search rings and limits only broad small-node labels at overview zoom', () => {
    const narrow = mount({ search: '小', extraHits: 63 });
    expect(narrow.calls.searchRing).toHaveBeenCalledTimes(64);
    expect(narrow.calls.strokeText.mock.calls.filter(([text]) => text === '小点')).toHaveLength(64);
    const { calls, frame, metrics } = mount({ search: '小', extraHits: 64 });
    expect(calls.searchRing).toHaveBeenCalledTimes(65);
    expect(calls.strokeText.mock.calls.some(([text]) => text === '小点')).toBe(false);
    metrics.centerOnNode(2);
    frame();
    expect(calls.strokeText.mock.calls.filter(([text]) => text === '小点')).toHaveLength(65);
  });

  it('coalesces captured pan events and redraws existing paths without React, resize, clipping or layout reads', () => {
    const { surface, canvas, calls, frame, resizes, metrics, pointer } = mount();
    expect(buildPassiveSearchIndex).not.toHaveBeenCalled();
    expect(surface).toMatchObject({ width: 1352, height: 902 });
    expect(metrics.duplicateVisibleCoordCount).toBe(0);
    expect(metrics).not.toHaveProperty('getAllocationOrderMap');
    const paths = calls.stroke.mock.calls.map(([path]) => path).filter(path => path instanceof TestPath);
    expect(paths).toHaveLength(2);
    expect(calls.drawImage.mock.calls.some(([image]) => image === 'atlas')).toBe(true);
    const gradients = calls.createRadialGradient.mock.calls.length;
    calls.strokeText.mockClear();
    canvas.onPointerDown(pointer(100));
    expect(surface.setPointerCapture).toHaveBeenCalledWith(1);
    surface.getBoundingClientRect.mockClear();
    canvas.onPointerMove(pointer(120));
    canvas.onPointerLeave(pointer(120));
    canvas.onPointerMove(pointer(180));
    frame();
    expect(hooks.setState).not.toHaveBeenCalled();
    expect(metrics.camera).toMatchObject({ x: 80, viewWorldX: -1000 });
    expect(surface.getBoundingClientRect).not.toHaveBeenCalled();
    expect(calls.setTransform).toHaveBeenCalledTimes(2);
    expect(calls.createRadialGradient).toHaveBeenCalledTimes(gradients);
    expect(calls.strokeText).not.toHaveBeenCalled();
    expect(calls.clip).not.toHaveBeenCalled();
    expect(buildPassiveSearchIndex).not.toHaveBeenCalled();
    for (const path of paths) expect(calls.stroke.mock.calls.filter(([item]) => item === path)).toHaveLength(2);
    canvas.onPointerUp(pointer(180));
    frame();
    expect(surface.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(hooks.setState).toHaveBeenCalledExactlyOnceWith({ x: 80, y: 0, zoom: 0.08 });
    expect(calls.strokeText).toHaveBeenCalled();
    expect(resizes).toHaveBeenCalledTimes(2);
  });

  it('anchors damped wheel bursts to the cursor and commits once, restoring outlines at rest', () => {
    const { canvas, surface, wheel, frame, frames, metrics, calls, pointer } = mount();
    surface.getBoundingClientRect.mockClear();
    calls.strokeText.mockClear();
    for (let i = 0; i < 4; i++) {
      wheel({ clientX: 500.5, clientY: 320.5, deltaMode: 0, deltaY: -30, preventDefault: vi.fn() });
    }
    canvas.onPointerMove({ ...pointer(500.5), clientY: 320.5 });
    frame();
    expect(surface.getBoundingClientRect).toHaveBeenCalledTimes(1);
    expect(hooks.setState).not.toHaveBeenCalled();
    expect(calls.strokeText).not.toHaveBeenCalled();
    expect(metrics.camera.zoom).toBeGreaterThan(0.08);
    expect(calls.clip).not.toHaveBeenCalled();
    expect(buildPassiveSearchIndex).not.toHaveBeenCalled();
    expect(metrics.camera.zoom).toBeLessThan(0.08 * 1.16);
    expect(metrics.getNodeClientPos(2).x).toBeCloseTo(500.5);
    for (let i = 0; frames.length && i < 40; i++) frame();
    expect(frames).toHaveLength(0);
    expect(metrics.camera.zoom).toBeCloseTo(0.08 * 1.16, 8);
    expect(metrics.getNodeClientPos(2).x).toBeCloseTo(500.5);
    expect(hooks.setState).toHaveBeenCalledTimes(1);
    expect(calls.strokeText).toHaveBeenCalled();
  });

  it('keeps focused nodes centered on both toolbar zoom buttons and clips only unbaked sprites', () => {
    const { controls, frame, metrics, calls, rect, resizes, resize } = mount();
    expect(metrics.centerOnNode(2)).toBe(true);
    frame();
    for (const index of [0, 1]) {
      controls[index].props.onClick();
      frame();
      expect(metrics.camera.viewWorldX).toBe(500);
      expect(metrics.camera.zoom).toBeCloseTo(index === 0 ? 0.3125 : 0.25);
    }
    expect(calls.clip).not.toHaveBeenCalled();
    rect.width = 1000;
    hooks.baked = false;
    resize();
    frame();
    expect(calls.clip).toHaveBeenCalledTimes(1);
    expect(resizes).toHaveBeenCalledWith('width', 1500);
  });

  it('animates Fit Allocated using the same frame queue and commits only the final camera', () => {
    const { controls, frame, frames, metrics } = mount();
    controls[4].props.onClick();
    frame();
    expect(metrics.camera.x).toBeLessThan(0);
    expect(hooks.setState).not.toHaveBeenCalled();
    for (let i = 0; frames.length && i < 40; i++) frame();
    expect(frames).toHaveLength(0);
    expect(hooks.setState).toHaveBeenCalledTimes(1);
    expect(metrics.camera.viewWorldX).toBe(250);
  });

  it('caches individual PoE 1 portraits separately when they share a sheet', () => {
    const image = { complete: true, naturalWidth: 800, naturalHeight: 400 } as HTMLImageElement;
    const drawImage = vi.fn();
    const ctx = { drawImage, save() {}, restore() {}, beginPath() {}, arc() {}, clip() {}, fillRect() {},
      createRadialGradient: () => ({ addColorStop() {} }) };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    const rect = { x: 0, y: 0, w: 400, h: 400 };
    const first = getCachedCircularMedallionCanvas(image, 512, rect);
    expect(getCachedCircularMedallionCanvas(image, 512, { ...rect })).toBe(first);
    expect(getCachedCircularMedallionCanvas(image, 512, { ...rect, x: 400 })).not.toBe(first);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage).toHaveBeenLastCalledWith(image, 400, 0, 400, 400, 0, 0, 512, 512);
  });

  it('continues a pinch as a pan and cancels without allocating on release', () => {
    const { canvas, pointer, frame, metrics } = mount();
    canvas.onPointerDown(pointer(300, 1, 'touch'));
    canvas.onPointerDown(pointer(500, 2, 'touch'));
    canvas.onPointerMove(pointer(600, 2, 'touch'));
    frame();
    expect(metrics.camera.zoom).toBeCloseTo(0.12);
    canvas.onPointerUp(pointer(600, 2, 'touch'));
    const before = metrics.camera.x;
    canvas.onPointerMove(pointer(325, 1, 'touch'));
    frame();
    expect(metrics.camera.x).toBeCloseTo(before + 25);
    expect(hooks.setState).not.toHaveBeenCalled();
    canvas.onPointerCancel(pointer(325, 1, 'touch'));
    expect(hooks.setState).toHaveBeenCalledTimes(1);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1, 2]);
  });

  it('omits allocation-order controls, tooltip/card pills, mobile drawer button, and step capsules even when internal allocationOrder exists', () => {
    const { view, calls, frame, metrics, render } = mount({ allocationOrder: [2], stateful: true });
    const findNode = (
      node: unknown,
      predicate: (el: ReactElement<Record<string, any>>) => boolean,
    ): ReactElement<Record<string, any>> | null => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = findNode(item, predicate);
          if (hit) return hit;
        }
        return null;
      }
      const el = node as ReactElement<Record<string, any>>;
      if (predicate(el)) return el;
      return findNode(el.props?.children, predicate);
    };
    const findByTestId = (node: unknown, target: string) =>
      findNode(node, (el) => el.props?.['data-testid'] === target);
    const collectTreeInfo = (
      node: unknown,
      out: { testIds: Set<string>; text: string[] } = { testIds: new Set(), text: [] },
    ) => {
      if (node === null || node === undefined || typeof node === 'boolean') return out;
      if (typeof node === 'string' || typeof node === 'number') {
        out.text.push(String(node));
        return out;
      }
      if (Array.isArray(node)) {
        for (const item of node) collectTreeInfo(item, out);
        return out;
      }
      if (typeof node === 'object') {
        const el = node as { props?: { 'data-testid'?: string; title?: string; 'aria-label'?: string; children?: unknown } };
        if (typeof el.props?.['data-testid'] === 'string') out.testIds.add(el.props['data-testid']);
        if (typeof el.props?.title === 'string') out.text.push(el.props.title);
        if (typeof el.props?.['aria-label'] === 'string') out.text.push(el.props['aria-label']);
        collectTreeInfo(el.props?.children, out);
      }
      return out;
    };

    // Before clicking mobile Tools, the mobile drawer grid is closed and Fit ('框选') is absent.
    expect(collectTreeInfo(view).text).not.toContain('框选');

    // Exercise interactive hover/mobile inspection and open the mobile tools drawer so every conditional branch renders.
    metrics.inspectNode(2);
    const mobileToolsBtn = findByTestId(view, 'mobile-tree-tools-btn');
    expect(mobileToolsBtn).not.toBeNull();
    mobileToolsBtn!.props.onClick();

    const activeView = render();
    const { testIds, text } = collectTreeInfo(activeView);
    const joinedText = text.join('\n');

    // Verify the desktop tooltip, mobile detail card, and open mobile tools drawer body actually mounted.
    const tooltipEl = findByTestId(activeView, 'tree-node-tooltip');
    const mobileCardEl = findByTestId(activeView, 'mobile-node-detail-card');
    expect(tooltipEl).not.toBeNull();
    expect(mobileCardEl).not.toBeNull();
    expect(collectTreeInfo(tooltipEl).text.join('\n')).toContain('测试');
    expect(collectTreeInfo(mobileCardEl).text.join('\n')).toContain('测试');
    expect(findByTestId(activeView, 'mobile-tree-tools-btn')?.props['aria-expanded']).toBe(true);
    const mobileDrawerGrid = findNode(
      activeView,
      (el) =>
        typeof el.props?.className === 'string' &&
        el.props.className.includes('grid-cols-3') &&
        collectTreeInfo(el).text.includes('框选'),
    );
    expect(mobileDrawerGrid).not.toBeNull();
    const drawerInfo = collectTreeInfo(mobileDrawerGrid);
    expect(drawerInfo.text).toContain('框选');
    expect(drawerInfo.text).toContain('定位BD');
    expect(drawerInfo.testIds.has('mobile-tree-allocation-order-btn')).toBe(false);

    // Execute the refreshed canvas draw effect & animation frame AFTER inspection (hoveredNodeId === 2).
    const paintsBeforeHoverDraw = calls.setTransform.mock.calls.length;
    hooks.effects.find(run => run.toString().replaceAll('"', "'").includes('drawCanvasRef.current = drawCanvas'))!();
    frame();
    expect(calls.setTransform.mock.calls.length).toBeGreaterThan(paintsBeforeHoverDraw);

    expect(testIds.has('tree-allocation-order-btn')).toBe(false);
    expect(testIds.has('mobile-tree-allocation-order-btn')).toBe(false);
    expect(testIds.has('tree-node-order-badge')).toBe(false);
    expect(joinedText).not.toMatch(/加点顺序|點法順序|点法顺序|Order #|Allocation Order/i);
    expect(metrics).not.toHaveProperty('getAllocationOrderMap');
    expect(calls.roundRect).not.toHaveBeenCalled();
    expect(calls.fillText.mock.calls.some(([label]) => /^(?:[AB]?\d+)$/.test(String(label)))).toBe(false);
  });
});
