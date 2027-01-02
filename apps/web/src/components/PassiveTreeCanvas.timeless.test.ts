import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyBuild, findShortestPathToNode, hydrateCompactTree, registerTimelessJewelData, registerTreeData } from '@webpob/data';
import { createPoe2SplitPersonalityItem } from '@webpob/calc';
import type { Build, Item, Locale, PassiveTreeData } from '@webpob/core';
import { useWebPobStore as store } from '../store/useWebPobStore';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { Poe2ConqueredNotableModal } from './poe2/Poe2ConqueredNotableModal';
import { Poe2JewelWorkshopModal } from './poe2/Poe2JewelWorkshopModal';
import { POE2_TIMELESS_MARKER_COLORS } from '../utils/poe2/poe2TimelessVisuals';
import {
  ConqueredNotableNotice, formatPassiveEffectStats, formatTimelessJewelLabel, formatTimelessNodeTitle,
  loadTimelessAnnotations, PassiveTreeCanvas, TimelessSocketSummary,
} from './PassiveTreeCanvas';

const loaders = vi.hoisted(() => ({
  loadOfficialTimelessJewels: vi.fn(),
  loadTimelessLutBuffer: vi.fn(),
}));
vi.mock('@webpob/data', async original => ({ ...await original<typeof import('@webpob/data')>(), ...loaders }));
beforeEach(() => {
  loaders.loadOfficialTimelessJewels.mockReset().mockResolvedValue({});
  loaders.loadTimelessLutBuffer.mockReset().mockResolvedValue(new Uint8Array([1]));
});

it('contains background metadata failures and skips shard requests', async () => {
  loaders.loadOfficialTimelessJewels.mockRejectedValueOnce(new Error('offline'));
  await expect(loadTimelessAnnotations('poe1', () => ['one'])).resolves.toBe(false);
  expect(loaders.loadTimelessLutBuffer).not.toHaveBeenCalled();
});

it('waits for usable annotations even when a sibling shard times out', async () => {
  let finish!: (value: Uint8Array) => void;
  const pending = new Promise<Uint8Array>(resolve => { finish = resolve; });
  loaders.loadTimelessLutBuffer.mockRejectedValueOnce(new Error('timeout')).mockReturnValueOnce(pending);
  const refresh = vi.fn();
  const result = loadTimelessAnnotations('poe1', () => ['failed', 'usable']).then(refresh);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(refresh).not.toHaveBeenCalled();
  finish(new Uint8Array([1]));
  await result;
  expect(refresh).toHaveBeenCalledWith(false);
  loaders.loadTimelessLutBuffer.mockResolvedValueOnce(null);
  await expect(loadTimelessAnnotations('poe1', () => ['missing'])).resolves.toBe(false);
  await expect(loadTimelessAnnotations('poe1', () => ['usable'])).resolves.toBe(true);
});

it('loads PoE 2 metadata without requesting binary shards', async () => {
  await expect(loadTimelessAnnotations('poe2', () => ['unused'])).resolves.toBe(true);
  expect(loaders.loadOfficialTimelessJewels).toHaveBeenCalledWith('poe2', '/data');
  expect(loaders.loadTimelessLutBuffer).not.toHaveBeenCalled();
});

// Keep hook identity across renders, including the dependency checks on the passive search index.
type Effect = { run: () => void | (() => void); deps?: unknown[] };
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as Effect[] }));
function unchanged(deps?: unknown[], previous?: unknown[]) {
  return deps && previous && deps.length === previous.length && deps.every((dep, i) => Object.is(dep, previous[i]));
}
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const i = hooks.cursor++;
    const { slots } = hooks;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
  },
  useRef: (initial: unknown) => hooks.slots[hooks.cursor++] ??= { current: initial },
  useMemo: (factory: () => unknown, deps: unknown[]) => {
    const i = hooks.cursor++;
    const previous = hooks.slots[i];
    if (!unchanged(deps, previous?.deps)) {
      hooks.slots[i] = { deps, value: factory() };
    }
    return hooks.slots[i].value;
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (run: Effect['run'], deps?: unknown[]) => { hooks.effects.push({ run, deps }); },
  useLayoutEffect: () => {},
}));
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../workers/calcWorkerClient', () => ({
  warmCalcWorker: vi.fn(),
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async (batch: Array<{ key: string; build: Build }>) =>
    Object.fromEntries(batch.map(({ key, build }) => [key, createEmptyCalcOutput(build)]))),
}));

afterEach(() => {
  hooks.effects = [];
  vi.unstubAllGlobals();
});

function elements(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  return Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
}
const byId = (root: any, id: string) => elements(root).find(n => n.props?.['data-testid'] === id);
const content = (root: any): string => Array.isArray(root) ? root.map(content).join('')
  : typeof root === 'string' || typeof root === 'number' ? String(root) : root?.props ? content(root.props.children) : '';

it.each([false, true])('opens the focused picker from the tree and applies, undoes and resets a selection (mobile = %s)', mobile => {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = 'conquered-test';
  const tree: PassiveTreeData = {
    game: 'poe2', isOfficialFull: true, version: build.tree.treeVersion, classStartNodeIds: { [build.classId]: 1 },
    nodes: {
      1: { id: 1, kind: 'start', x: -500, y: 0, adjacent: [2], name: { en: 'Start', zh: '起点' }, stats: [] },
      2: { id: 2, kind: 'jewel', x: 0, y: 0, adjacent: [1, 3], name: { en: 'Socket', zh: '插槽' }, stats: [] },
      3: { id: 3, kind: 'notable', x: 500, y: 0, adjacent: [2], name: { en: 'Heart of the Brave', zh: '勇者之心' }, stats: ['+10 to Strength'] },
      4: { id: 4, kind: 'keystone', x: 800, y: 0, adjacent: [], name: { en: 'Pain Attunement', zh: '苦痛灵曲' }, stats: [] },
    },
  };
  registerTreeData(tree);
  build.tree.allocatedNodeIds = [1, 3];
  build.tree.weaponSet1NodeIds = [2];
  build.activeWeaponSet = 1;
  build.tree.socketedJewels = { 2: 'j' };
  build.items.j = {
    id: 'j', name: 'Heroic Tragedy', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0,
    implicits: [], explicits: ['Remembrancing 100 songworthy deeds by the line of Medved'],
  };
  store.setState({ build, locale: 'zh-CN', calc: createEmptyCalcOutput(build), past: [], future: [], canUndo: false, canRedo: false });
  const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }), clientWidth: 1000, clientHeight: 600 };
  const canvasSlots: any[] = [], modalSlots: any[] = [];
  const render = () => {
    hooks.cursor = 0;
    hooks.slots = canvasSlots;
    const root = PassiveTreeCanvas();
    root.props.ref.current = surface;
    const canvas = elements(root).find(n => n.type === 'canvas');
    canvas.props.ref.current = surface;
    return { root, surfaceProps: canvas.props };
  };
  const gesture = (x: number, button = 0) => {
    const { surfaceProps } = render();
    const event = { currentTarget: surface, clientX: x, clientY: 300, button, pointerType: mobile ? 'touch' : 'mouse' };
    if (mobile || button) {
      if (button === 2) {
        const preventDefault = vi.fn();
        surfaceProps.onContextMenu({ ...event, preventDefault });
        expect(preventDefault).toHaveBeenCalledOnce();
      }
      surfaceProps.onPointerDown(event);
      surfaceProps.onPointerUp(event);
    } else surfaceProps.onPointerMove(event);
    return render().root;
  };
  const modal = () => {
    const picker = elements(render().root).find(n => n.props?.initialNodeId === 3);
    expect(picker).toBeDefined();
    hooks.cursor = 0;
    hooks.slots = modalSlots;
    return Poe2ConqueredNotableModal(picker.props);
  };
  vi.stubGlobal('window', { innerWidth: mobile ? 390 : 1440, clearTimeout, setTimeout });
  try {
    const card = mobile ? 'mobile-node-detail-card' : 'tree-node-tooltip';
    const summary = elements(byId(gesture(500), card)).find(n => n.type === TimelessSocketSummary);
    expect(content(TimelessSocketSummary(summary.props))).toContain('已指定 0 / 1');
    const panel = byId(gesture(540), card);
    if (!mobile) expect(panel.props.className).toContain('pointer-events-auto');
    const action = elements(panel).find(n => n.type === ConqueredNotableNotice);
    const notice = ConqueredNotableNotice(action.props);
    expect(content(byId(notice, 'timeless-conquered-pending-badge'))).toBe('✦ 卡古兰征服核心天赋（待指定）· 英雄的悲歌');
    expect(content(byId(notice, 'timeless-conquered-pending-hint'))).toContain('缺少推算数据');
    expect(formatTimelessJewelLabel(action.props.ann, 'zh-TW')).toBe('英雄悲劇');
    const ks = summary.props.annotations.get(4);
    expect(formatTimelessNodeTitle(tree.nodes[4]!.name, ks, 'zh-TW')).toBe('循環教義');
    if (mobile) byId(notice, 'open-conquered-notable-picker-btn').props.onClick();
    else gesture(540, 2);
    expect(store.getState().build).toBe(build);
    expect(elements(modal()).filter(n => n.props?.['data-testid'] === 'poe2-conquered-option')).toHaveLength(37);
    const search = (value: string) => byId(modal(), 'poe2-conquered-search-input').props.onChange({ target: { value } });
    for (const name of ['Scorched Earth', '炽炎之地', '焦土']) {
      search(name);
      expect(content(byId(modal(), 'poe2-conquered-option'))).toContain('炽炎之地');
    }
    const option = byId(modal(), 'poe2-conquered-option');
    option.props.onClick();
    byId(modal(), 'poe2-conquered-apply-btn').props.onClick();
    const current = () => store.getState().build.tree.nodeOverrides?.[3];
    const medved = {
      name: 'Scorched Earth', stats: ['40% increased Fire Damage', '+15 to Intelligence'],
      conqueredBy: 'Heroic Tragedy:Medved:100:2',
    };
    expect(current()).toEqual(medved);
    expect(content(byId(modal(), 'poe2-conquered-node-select'))).toContain('勇者之心 → 炽炎之地（手动） ✓');
    store.getState().undo();
    expect(current()).toBeUndefined();
    store.getState().redo();
    expect(current()).toEqual(medved);

    const detail = () => byId(gesture(540), card);
    const expectNative = () => {
      expect(current()).toEqual(medved);
      const native = detail();
      expect(content(native)).toContain('勇者之心');
      expect(content(native)).not.toMatch(/炽炎之地|Scorched Earth|原天赋|火焰伤害/);
      expect(native.props.className).not.toContain('border-teal');
      expect(elements(native).some(n => n.type === ConqueredNotableNotice)).toBe(false);
    };
    expect(content(detail())).toContain('炽炎之地');
    store.getState().socketJewel(2, null);
    expectNative();
    store.getState().undo();
    expect(content(detail())).toContain('炽炎之地');
    store.getState().setBuildMeta({ activeWeaponSet: 2 });
    expectNative();
    store.getState().setBuildMeta({ activeWeaponSet: 1 });
    expect(content(detail())).toContain('炽炎之地');

    store.getState().socketJewel(2, {
      ...build.items.j!, id: 'abyss', name: 'Undying Hate',
      explicits: ['Glorifying the defilement of 79 souls in tribute to Amanamu'],
    });
    expect(current()).toEqual(medved);
    expect(content(byId(modal(), 'poe2-conquered-node-select'))).toContain('勇者之心（待指定）');
    expect(byId(modal(), 'poe2-conquered-clear-btn')).toBeUndefined();
    expect(elements(detail()).find(n => n.type === ConqueredNotableNotice).props.ann.mode).toBe('conquered_pending');
    search('黑暗门徒');
    const abyss = byId(modal(), 'poe2-conquered-option');
    expect(content(abyss)).toContain('黑暗狂信者');
    abyss.props.onDoubleClick();
    expect(current()).toEqual({
      name: 'Disciple of Darkness', stats: ['20% increased Tribute'], conqueredBy: 'Undying Hate:Amanamu:79:2',
    });
    expect(content(detail())).toContain('黑暗狂信者');
    store.getState().undo();
    expect(current()).toEqual(medved);
    expect(byId(modal(), 'poe2-conquered-clear-btn')).toBeUndefined();
    store.getState().undo();
    expect(content(detail())).toContain('炽炎之地');
    byId(modal(), 'poe2-conquered-clear-btn').props.onClick();
    expect(current()).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

const kalguurPending = { color: POE2_TIMELESS_MARKER_COLORS.kalguur.pending, dashed: true };
const kalguurConverted = { color: POE2_TIMELESS_MARKER_COLORS.kalguur.converted, dashed: false };
const abyssPending = { color: POE2_TIMELESS_MARKER_COLORS.abyss.pending, dashed: true };
const abyssConverted = { color: POE2_TIMELESS_MARKER_COLORS.abyss.converted, dashed: false };
const abyssAdditive = { color: POE2_TIMELESS_MARKER_COLORS.abyss.additiveUnallocated, dashed: false };
const allMarkerColors: readonly string[] = [
  kalguurPending.color, kalguurConverted.color,
  abyssPending.color, abyssConverted.color,
  POE2_TIMELESS_MARKER_COLORS.abyss.additiveAllocated, abyssAdditive.color,
];
const searchHit = '#facc15';

// Record stroke state at the arc itself. Edges and radius overlays can also use dashes.
function recordingContext() {
  const rings: Array<{ x: number; y: number; color: string; dash: number[] }> = [];
  const labels: Array<{ text: string; x: number }> = [];
  const stack: Array<{ strokeStyle: string; dash: number[] }> = [];
  let arc: { x: number; y: number } | undefined;
  const noop = () => {};
  const gradient = () => ({ addColorStop: noop });
  return {
    rings, labels, strokeStyle: '', dash: [] as number[],
    save() { stack.push({ strokeStyle: this.strokeStyle, dash: this.dash }); },
    restore() { Object.assign(this, stack.pop()); },
    setLineDash(dash: number[]) { this.dash = [...dash]; },
    beginPath() { arc = undefined; },
    arc(x: number, y: number) { arc = { x, y }; },
    stroke() { if (arc) rings.push({ ...arc, color: this.strokeStyle, dash: this.dash }); },
    fillText(text: string, x: number) { labels.push({ text, x }); },
    measureText: (text: string) => ({ width: text.length * 8 }),
    createRadialGradient: gradient, createLinearGradient: gradient,
    setTransform: noop, translate: noop, scale: noop, clearRect: noop, fillRect: noop,
    closePath: noop, moveTo: noop, lineTo: noop, roundRect: noop, fill: noop, clip: noop,
    drawImage: noop, strokeText: noop,
  };
}

function renderWithHooks<T>(slots: any[], render: () => T) {
  hooks.slots = slots;
  hooks.cursor = 0;
  hooks.effects = [];
  return render();
}

function heroic(seed = 100, leader = 'Medved'): Item {
  return {
    id: 'historic', name: 'Heroic Tragedy', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
    slotType: 'Any', quality: 0, implicits: [],
    explicits: [`Remembrancing ${seed} songworthy deeds by the line of ${leader}`],
  };
}

it('opens each socket summary and the second socket’s conquered notable in the owning picker', () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL('../../public/data/' + file, import.meta.url), 'utf8'));
  const tree = hydrateCompactTree(read('poe2-tree-1_0.json'));
  registerTreeData(tree);
  registerTimelessJewelData('poe2', read('poe2-timeless-jewels.json'));
  const build = createEmptyBuild('poe2');
  build.classId = 'Witch';
  build.tree.treeVersion = tree.version;
  const allocated = new Set([tree.classStartNodeIds.Witch!]);
  for (const id of [38615, 17820, 33722]) {
    for (const node of findShortestPathToNode(tree, allocated, id)) allocated.add(node);
  }
  build.tree.allocatedNodeIds = [...allocated];
  build.items.historic = heroic();
  build.items.abyss = {
    ...heroic(), id: 'abyss', name: 'Undying Hate', explicits: ['Glorifying the defilement of 100 souls in tribute to Amanamu'],
  };
  build.tree.socketedJewels = { 38615: 'historic', 17820: 'abyss' };
  build.config.rawInputs = { ignoreJewelLimits: true };
  store.setState({ build, locale: 'zh-CN', calc: createEmptyCalcOutput(build), past: [], future: [], canUndo: false, canRedo: false });
  vi.stubGlobal('window', { innerWidth: 1440, clearTimeout, setTimeout });
  const surface = {
    clientWidth: 1440, clientHeight: 1200,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 1200 }),
  };
  const canvasSlots: any[] = [];
  const render = () => {
    const root = renderWithHooks(canvasSlots, PassiveTreeCanvas);
    root.props.ref.current = surface;
    const canvas = elements(root).find(n => n.type === 'canvas');
    canvas.props.ref.current = surface;
    return { root, canvas };
  };
  const eventFor = (id: number, button: number) => ({
    currentTarget: surface, clientX: surface.clientWidth / 2 + tree.nodes[id]!.x * 0.08,
    clientY: surface.clientHeight / 2 + tree.nodes[id]!.y * 0.08,
    pointerType: 'mouse', button, preventDefault: vi.fn(),
  });
  const hover = (id: number) => {
    render().canvas.props.onPointerMove(eventFor(id, 0));
    return byId(render().root, 'tree-node-tooltip');
  };
  const picker = () => elements(render().root).find(el => el.props?.context && el.props?.onClose);
  const summary = (id: number) => elements(hover(id)).find(el => el.type === TimelessSocketSummary);
  try {
    for (const [id, jewelType, text] of [
      [17820, 'Undying Hate', '属性小点 +3 贡品'],
      [38615, 'Heroic Tragedy', '保持原效果'],
    ] as const) {
      const { props } = summary(id);
      expect(props.context).toMatchObject({ socketNodeId: id, parsed: { jewelType } });
      expect(content(TimelessSocketSummary(props))).toContain(text);
      props.onOpen();
      expect(picker()?.props.context.socketNodeId).toBe(id);
      picker().props.onClose();
    }

    const tooltip = hover(28267);
    expect(content(tooltip)).toContain('德鲁伊同盟');
    byId(render().root, 'tree-search-input').props.onChange({ target: { value: '德鲁伊同盟' } });
    expect(byId(render().root, 'tree-search-next-btn')).toBeDefined();
    const notice = elements(tooltip).find(el => el.type === ConqueredNotableNotice);
    notice.props.onOpen();
    expect(picker()?.props).toMatchObject({ initialNodeId: 28267, context: { socketNodeId: 38615 } });
    picker().props.onClose();

    const event = eventFor(28267, 2);
    const { props: canvas } = render().canvas;
    canvas.onContextMenu(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    canvas.onPointerDown(event);
    canvas.onPointerUp(event);
    const modal = picker();
    expect(modal?.props).toMatchObject({ initialNodeId: 28267, context: { socketNodeId: 38615 } });
    const dialog = renderWithHooks([], () => Poe2ConqueredNotableModal(modal.props));
    expect(content(dialog)).toContain('插槽 #38615');
    expect(content(byId(dialog, 'poe2-conquered-active-result'))).toContain('德鲁伊同盟');
    expect(content(byId(dialog, 'poe2-conquered-node-select'))).not.toContain('勇者之心');

    const limited = { ...build, config: { ...build.config, rawInputs: { ignoreJewelLimits: false } } };
    store.setState({ build: limited });
    expect(picker()).toBeUndefined();
    expect(summary(38615)).toBeUndefined();
    expect(summary(17820)?.props.context.socketNodeId).toBe(17820);
    expect(content(hover(28267))).not.toContain('德鲁伊同盟');
    expect(byId(render().root, 'tree-search-next-btn')).toBeUndefined();
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

function mountTree(locale: Locale = 'zh-CN', live = false) {
  const socketId = live ? 60735 : 2;
  const focusId = live ? 63086 : 3;
  const otherId = live ? 61104 : 5;
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = live ? '1_0' : 'manual-conquest';
  build.tree.allocatedNodeIds = [1, focusId];
  build.tree.weaponSet1NodeIds = [socketId];
  build.activeWeaponSet = 1;
  const tree: PassiveTreeData = {
    game: 'poe2', isOfficialFull: true, version: build.tree.treeVersion, classStartNodeIds: { [build.classId]: 1 },
    nodes: {
      1: { id: 1, kind: 'start', x: -500, y: 0, adjacent: [socketId, focusId], name: { en: 'Start', zh: '起点' }, stats: [] },
      [socketId]: { id: socketId, kind: 'jewel', x: 0, y: 0, adjacent: [1, focusId], name: { en: 'Socket', zh: '插槽' }, stats: [] },
      [focusId]: { id: focusId, kind: 'notable', x: 500, y: 0, adjacent: [1, socketId], name: live
        ? { en: 'Strike Fast', zh: '快速打击', zhTw: '快速打擊' }
        : { en: 'Heart of the Brave', zh: '勇者之心' }, stats: ['+10 to Strength'] },
      4: { id: 4, kind: 'keystone', x: 800, y: 0, adjacent: [], name: { en: 'Pain Attunement', zh: '苦痛灵曲' }, stats: [] },
      [otherId]: { id: otherId, kind: 'notable', x: -800, y: 0, adjacent: [], name: { en: 'Holy Defender', zh: '神圣捍卫者' }, stats: [] },
      6: { id: 6, kind: 'small', x: -250, y: 400, adjacent: [], name: { en: 'Armour', zh: '护甲' }, stats: ['8% increased Armour'] },
      7: { id: 7, kind: 'small', x: 250, y: 400, adjacent: [], name: { en: 'Strength', zh: '力量' }, stats: ['+5 to Strength'] },
    },
  };
  registerTreeData(tree);
  expect(build.tree.nodeOverrides).toBeUndefined();
  expect(build.tree.socketedJewels?.[socketId]).toBeUndefined();
  store.setState({ build, locale, calc: createEmptyCalcOutput(build), past: [], future: [], canUndo: false, canRedo: false });
  vi.stubGlobal('window', { innerWidth: 1440, clearTimeout, setTimeout });
  const canvasSlots: any[] = [], pickerSlots: any[] = [];
  const surface = {
    clientWidth: 1000, clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }),
    getContext: (type: string) => type === '2d' ? ctx : null,
  };
  let ctx = recordingContext();
  const render = () => {
    const root = renderWithHooks(canvasSlots, PassiveTreeCanvas);
    root.props.ref.current = surface;
    const canvas = elements(root).find(n => n.type === 'canvas');
    canvas.props.ref.current = surface;
    return { root, canvas };
  };
  const draw = () => {
    render();
    const effect = hooks.effects.find(({ run }) => run.toString().includes('getContext('))!;
    const cleanup = effect.run();
    // Capture a fresh full-quality frame above both the small and notable label thresholds.
    ctx = recordingContext();
    const drawCanvasRef = canvasSlots.find(slot => typeof slot?.current === 'function');
    drawCanvasRef.current({ x: 0, y: 0, zoom: 0.4 }, true);
    cleanup?.();
    const { rings, labels } = ctx;
    return {
      label: (id: number) => labels.filter(l => l.x === tree.nodes[id]!.x).map(l => l.text),
      markers: (id: number) => rings.filter(r =>
        r.x === tree.nodes[id]!.x && r.y === tree.nodes[id]!.y &&
        allMarkerColors.includes(r.color)
      ).map(r => ({ color: r.color, dashed: r.dash.length > 0 })),
      hits: rings.filter(r => r.color === searchHit).map(r =>
        Object.values(tree.nodes).find(node => node.x === r.x && node.y === r.y)?.id),
    };
  };
  const hover = (id: number) => {
    const { x, y } = tree.nodes[id]!;
    render().canvas.props.onPointerMove({
      currentTarget: surface, clientX: 500 + x * 0.08, clientY: 300 + y * 0.08, pointerType: 'mouse', button: 0,
    });
    return byId(render().root, 'tree-node-tooltip');
  };
  const notice = () => ConqueredNotableNotice(elements(hover(focusId)).find(n => n.type === ConqueredNotableNotice).props);
  const open = () => byId(notice(), 'open-conquered-notable-picker-btn').props.onClick();
  const picker = (id: string) => {
    const modal = elements(render().root).find(n => n.props?.initialNodeId === focusId);
    return byId(renderWithHooks(pickerSlots, () => Poe2ConqueredNotableModal(modal.props)), 'poe2-conquered-' + id);
  };
  const option = (value: string) => {
    picker('search-input').props.onChange({ target: { value } });
    return picker('option').props;
  };
  const search = (value: string) => byId(render().root, 'tree-search-input').props.onChange({ target: { value } });
  return { draw, hover, notice, open, picker, option, search };
}

it('indexes live names and localized stats and restores the desecrated result from the picker', () => {
  registerTimelessJewelData('poe2', JSON.parse(readFileSync(
    new URL('../../public/data/poe2-timeless-jewels.json', import.meta.url), 'utf8',
  )));
  try {
    const ui = mountTree('zh-CN', true);
    store.getState().socketJewel(60735, heroic(5998));
    expect(store.getState().build.tree.nodeOverrides).toBeUndefined();
    for (const query of ['Natural Energies', '自然精力', '自然能量', 'maximum Energy Shield', '能量护盾上限提高 40%', '最大能量護盾']) {
      ui.search(query);
      expect(ui.draw().hits).toEqual([61104]);
    }
    const solvedNotice = elements(ui.hover(61104)).find(el => el.type === ConqueredNotableNotice);
    expect(byId(ConqueredNotableNotice(solvedNotice.props), 'timeless-auto-solved-badge')).toBeDefined();
    store.getState().socketJewel(60735, {
      ...heroic(), name: 'Undying Hate', explicits: [
        'Glorifying the defilement of 15242 souls in tribute to Amanamu',
        '{desecrated}One Conquered Notable Passive Skill becomes Kingslayer',
      ],
    });
    for (const query of ['Kingslayer', '弑君者', '弒君者', 'Rare and Unique Enemies', '稀有和传奇敌人', '稀有和傳奇敵人']) {
      ui.search(query);
      expect(ui.draw().hits).toEqual([63086]);
    }
    const notice = ui.notice();
    expect(content(byId(notice, 'timeless-desecrated-override-badge'))).toContain('渎灵覆盖落点');
    expect(byId(notice, 'timeless-conquered-pending-badge')).toBeUndefined();
    const summary = elements(ui.hover(60735)).find(el => el.type === TimelessSocketSummary);
    expect(content(TimelessSocketSummary(summary.props))).toContain('渎灵覆盖：弑君者 → 快速打击');
    ui.open();
    expect(content(ui.picker('node-select'))).toContain('快速打击 → 弑君者（渎灵）');
    expect(content(ui.picker('active-result'))).toContain('弑君者 · 渎灵');
    ui.option('Disciple of Darkness').onDoubleClick();
    expect(content(ui.picker('active-result'))).toContain('黑暗狂信者 · 手动');
    expect(content(ui.picker('clear-btn'))).toBe('恢复自动推算结果');
    expect(byId(ui.notice(), 'timeless-manual-override-badge')).toBeDefined();
    expect(ui.draw().hits).toEqual([]);
    ui.picker('clear-btn').props.onClick();
    expect(content(ui.picker('active-result'))).toContain('弑君者 · 渎灵');
    expect(ui.draw().hits).toEqual([63086]);
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it('draws pending and converted arcs per node, including a second unallocated notable and a reset', () => {
  const ui = mountTree();
  expect(ui.draw().label(4)).toEqual(['苦痛灵曲']);
  store.getState().socketJewel(2, heroic());
  const before = ui.draw();
  for (const id of [3, 5]) expect(before.markers(id)).toEqual([kalguurPending]);
  expect(before.label(3)).toEqual(['勇者之心']);
  expect(before.label(5)).toEqual(['神圣捍卫者']);
  expect(before.markers(4)).toEqual([kalguurConverted]);
  expect(before.label(4)).toEqual(['循证的训诫']);

  ui.open();
  ui.option('Scorched Earth').onClick();
  const apply = ui.picker('apply-btn');
  expect(apply.props.disabled).toBe(false);
  apply.props.onClick();
  ui.picker('node-select').props.onChange({ target: { value: '5' } });
  expect(ui.picker('node-select').props.value).toBe(5);
  ui.option('War Tactics').onDoubleClick();
  expect(store.getState().build.tree.allocatedNodeIds).not.toContain(5);
  const after = ui.draw();
  for (const id of [3, 5]) expect(after.markers(id)).toEqual([kalguurConverted]);
  expect(after.label(3)).toEqual(['炽炎之地']);
  expect(after.label(5)).toEqual(['战争军略']);
  const summary = elements(ui.hover(2)).find(n => n.type === TimelessSocketSummary);
  expect(content(TimelessSocketSummary(summary.props))).toContain('已指定 2 / 2');

  store.getState().setBuildMeta({ activeWeaponSet: 2 });
  const dormant = ui.draw();
  expect(dormant.label(3)).toEqual(['勇者之心']);
  expect(dormant.label(5)).toEqual(['神圣捍卫者']);
  expect(dormant.label(4)).toEqual(['苦痛灵曲']);
  for (const id of [3, 4, 5]) expect(dormant.markers(id)).toEqual([]);
  store.getState().setBuildMeta({ activeWeaponSet: 1 });
  ui.picker('clear-btn').props.onClick();
  const reset = ui.draw();
  expect(reset.markers(5)).toEqual([kalguurPending]);
  expect(reset.label(5)).toEqual(['神圣捍卫者']);
  expect(reset.label(3)).toEqual(['炽炎之地']);
});

it.each(['zh-CN', 'zh-TW', 'en'] as const)('refreshes an open tree search across every conquest transition in %s', locale => {
  const ui = mountTree(locale);
  const state = store.getState;
  state().socketJewel(2, heroic());
  ui.search('炽炎之地');
  expect(ui.draw().hits).toEqual([]);
  ui.open();
  ui.option('Scorched Earth').onDoubleClick();
  // Keep the query unchanged during store updates to catch stale memoized results.
  const active = () => expect(ui.draw().hits).toEqual([3]);
  const native = () => {
    expect(ui.draw().hits).toEqual([]);
    ui.search('勇者之心');
    expect(ui.draw().hits).toEqual([3]);
    ui.search('炽炎之地');
    expect(ui.draw().hits).toEqual([]);
  };
  active();
  ui.search('勇者之心');
  expect(ui.draw().hits).toEqual([]);
  for (const query of ['焦土', 'Scorched Earth', '火焰伤害', '炽炎之地', '/^#3$\\nScorched Earth\\n炽炎之地$/']) {
    ui.search(query);
    active();
  }
  state().undo();
  native();
  state().redo();
  active();
  ui.picker('clear-btn').props.onClick();
  native();
  state().undo();
  active();
  for (const replacement of [null, heroic(2500), heroic(100, 'Vorana')]) {
    state().socketJewel(2, replacement);
    expect(state().build.tree.nodeOverrides?.[3]?.name).toBe('Scorched Earth');
    native();
    state().undo();
    active();
  }
  state().setBuildMeta({ activeWeaponSet: 2 });
  native();
  state().setBuildMeta({ activeWeaponSet: 1 });
  active();
});

it('draws automatic Tribute and merges the desecrated Undying Hate bonus with a manual assignment', () => {
  const ui = mountTree();
  store.getState().socketJewel(2, {
    ...heroic(), name: 'Undying Hate', explicits: [
      'Glorifying the defilement of 79 souls in tribute to Amanamu',
      '{desecrated}Conquered Notable Passive Skills also grant +8 to Strength',
    ],
  });
  const before = ui.draw();
  expect(before.label(6)).toEqual(['贡品']);
  expect(before.markers(6)).toEqual([abyssConverted]);
  expect(before.label(7)).toEqual(['力量']);
  expect(before.markers(7)).toEqual([abyssAdditive]);
  expect(content(ui.hover(7))).toContain('+3 贡品');
  expect(before.markers(3)).toEqual([abyssPending]);
  const notice = ui.notice();
  expect(content(notice)).toContain('不朽之恨');
  expect(content(notice)).toContain('固定加成');
  expect(content(notice)).toContain('+8 力量');
  store.setState({ locale: 'zh-TW' });
  expect(ui.draw().label(6)).toEqual(['貢禮']);
  expect(content(ui.hover(7))).toContain('+3貢禮');
  store.setState({ locale: 'zh-CN' });
  ui.open();
  ui.option('Disciple of Darkness').onDoubleClick();
  const after = ui.draw();
  expect(after.label(3)).toEqual(['黑暗狂信者']);
  expect(after.markers(3)).toEqual([abyssConverted]);
  const stats = content(byId(ui.hover(3), 'timeless-tooltip-section'));
  expect(stats).toContain('贡品提高 20%');
  expect(stats).toContain('+8 力量');
  expect(store.getState().build.tree.nodeOverrides?.[3]?.stats).toEqual(['20% increased Tribute']);
});

it.each([
  ['Heroic Tragedy', 'Medved', '2500', 'Remembrancing 2500 songworthy deeds by the line of Medved'],
  ['Undying Hate', 'Amanamu', '712', 'Glorifying the defilement of 712 souls in tribute to Amanamu'],
])('crafts and equips %s through the workshop preview', async (name, leader, seed, explicit) => {
  const ui = mountTree();
  const slots: any[] = [];
  const onClose = vi.fn();
  const mounted: Array<{ deps?: unknown[]; cleanup: ReturnType<Effect['run']> }> = [];
  const workshop = () => {
    const view = renderWithHooks(slots, () => Poe2JewelWorkshopModal({ socketNodeId: 2, onClose }));
    // Let the real preview effect cancel stale drafts as the kind, conqueror and seed change.
    hooks.effects.forEach(({ run, deps }, i) => {
      if (unchanged(deps, mounted[i]?.deps)) return;
      mounted[i]?.cleanup?.();
      mounted[i] = { deps, cleanup: run() };
    });
    return view;
  };
  loaders.loadOfficialTimelessJewels.mockResolvedValue(JSON.parse(readFileSync(
    new URL('../../public/data/poe2-timeless-jewels.json', import.meta.url), 'utf8',
  )));
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.useFakeTimers();
  vi.stubGlobal('window', { innerWidth: 1440, setTimeout, clearTimeout });
  try {
    const initial = workshop();
    await Promise.resolve();
    byId(initial, 'poe2-workshop-kind').props.onChange({ target: { value: name } });
    const fields = elements(workshop());
    const select = fields.find(n => n.type === 'select' && elements(n).some(o => o.props?.value === leader));
    select.props.onChange({ target: { value: leader } });
    fields.find(n => n.type === 'input' && n.props.type === 'number').props.onChange({ currentTarget: { value: seed } });
    expect(byId(workshop(), 'poe2-workshop-equip').props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    const ready = workshop();
    expect(byId(ready, 'poe2-workshop-worker-preview').props['data-ready']).toBe(true);
    const equip = byId(ready, 'poe2-workshop-equip');
    expect(equip.props.disabled).toBe(false);
    equip.props.onClick();
    expect(onClose).toHaveBeenCalledOnce();
    const { build } = store.getState();
    const item = build.items[build.tree.socketedJewels![2]!];
    expect(item?.name).toBe(name);
    expect(item?.explicits).toContain(explicit);
    expect(build.tree.nodeOverrides).toBeUndefined();
    const frame = ui.draw();
    expect(frame.markers(3)).toEqual([name === 'Heroic Tragedy' ? kalguurPending : abyssPending]);
    expect(frame.label(3)).toEqual(['勇者之心']);
    if (name === 'Heroic Tragedy') expect(frame.label(4)).toEqual(['循证的训诫']);
    else expect(frame.label(6)).toEqual(['贡品']);
  } finally {
    for (const effect of mounted) effect.cleanup?.();
    vi.useRealTimers();
  }
});

it('keeps Finder seed preview lossless on right-click and outside-circle clicks, validates modal owner, and clears Locate tooltip on close', async () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL('../../public/data/' + file, import.meta.url), 'utf8'));
  const tree = hydrateCompactTree(read('poe2-tree-1_0.json'));
  registerTreeData(tree);
  registerTimelessJewelData('poe2', read('poe2-timeless-jewels.json'));
  const build = createEmptyBuild('poe2');
  build.classId = 'Witch';
  build.tree.treeVersion = tree.version;
  const startId = tree.classStartNodeIds.Witch!;
  const outsideAllocated = tree.nodes[startId]!.adjacent[0]!;
  build.tree.allocatedNodeIds = [startId, outsideAllocated];
  build.tree.socketedJewels = {};
  store.setState({ build, locale: 'en', calc: createEmptyCalcOutput(build), past: [], future: [], canUndo: false, canRedo: false });
  vi.stubGlobal('window', { innerWidth: 1440, clearTimeout, setTimeout });
  const surface = {
    clientWidth: 1440, clientHeight: 1200,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 1200 }),
    querySelector: () => null,
  };
  const canvasSlots: any[] = [];
  const render = () => {
    const root = renderWithHooks(canvasSlots, PassiveTreeCanvas);
    root.props.ref.current = surface;
    const canvas = elements(root).find(n => n.type === 'canvas');
    canvas.props.ref.current = surface;
    return { root, canvas };
  };
  const finderProps = () => elements(render().root).find(el => el.props?.dockedToTree && el.props?.onPreviewChange)?.props;
  const conqueredModal = () => elements(render().root).find(el => el.props?.context && el.props?.annotations && el.props?.onClose);
  const eventFor = (id: number, button: number) => ({
    currentTarget: surface, clientX: surface.clientWidth / 2 + tree.nodes[id]!.x * 0.08,
    clientY: surface.clientHeight / 2 + tree.nodes[id]!.y * 0.08,
    pointerType: 'mouse', button, preventDefault: vi.fn(),
  });
  try {
    // Round 3 P2: Unlocked alternate class start hides allocation prompt during preview, and shows it in normal mode
    const warriorStartId = tree.classStartNodeIds.Warrior!;
    const splitSocketId = 344;
    const allocatedWithSocket = new Set(store.getState().build.tree.allocatedNodeIds);
    for (const step of findShortestPathToNode(tree, allocatedWithSocket, splitSocketId)) allocatedWithSocket.add(step);
    allocatedWithSocket.add(splitSocketId);
    const splitJewel = createPoe2SplitPersonalityItem('Warrior', 'split-warrior');
    const withSplit = {
      ...store.getState().build,
      items: { ...store.getState().build.items, [splitJewel.id]: splitJewel },
      tree: {
        ...store.getState().build.tree,
        allocatedNodeIds: [...allocatedWithSocket],
        socketedJewels: { ...store.getState().build.tree.socketedJewels, [splitSocketId]: splitJewel.id },
      },
    };
    store.setState({ build: withSplit });
    // Normal mode (before seed preview): unlocked alternate start advertises direct allocation
    render().canvas.props.onPointerMove(eventFor(warriorStartId, 0));
    const normalAltStart = byId(render().root, 'alternate-class-start-unlocked');
    expect(content(normalAltStart)).toContain('allocate passives directly from here');

    // Top-level & bottom HUD quick Timeless Jewel Finder buttons open the docked Finder in 1 click without opening Tools menu
    expect(byId(render().root, 'tree-quick-timeless-finder-btn')).toBeDefined();
    expect(byId(render().root, 'mobile-tree-quick-timeless-finder-btn')).toBeDefined();
    expect(byId(render().root, 'tree-hud-timeless-finder-btn')).toBeDefined();
    byId(render().root, 'tree-hud-timeless-finder-btn').props.onClick();
    const fp = finderProps();
    expect(fp).toBeDefined();
    fp.onPreviewChange({
      socketNodeId: 28544,
      jewelKey: 'heroicTragedy',
      eligibleNodeIds: [49088, 8483],
      targetNodeIds: [49088, 8483],
      matchedNodeIds: [49088],
      previewSeed: { seed: 500, conqueror: 'Vorana', desecratedOverrideNames: [] },
    });

    // Seed preview mode: unlocked alternate start keeps its status but omits the allocation instruction
    finderProps().onLocateNode(warriorStartId, 'node_focus');
    const previewAltStart = byId(render().root, 'alternate-class-start-unlocked');
    expect(content(previewAltStart)).toBe('Alternate Class Start Unlocked');
    expect(content(previewAltStart)).not.toContain('allocate passives directly from here');

    // P1-1: Right-clicking preview-owned notable Armed Force (#49088) must NOT open Conquered Notable modal or mutate build
    const rightClick = eventFor(49088, 2);
    const { props: canvas } = render().canvas;
    canvas.onPointerDown(rightClick);
    canvas.onPointerUp(rightClick);
    expect(conqueredModal()).toBeUndefined();
    expect(store.getState().build.tree.nodeOverrides).toBeUndefined();
    expect(store.getState().canUndo).toBe(false);

    // P1-1 defense-in-depth: Poe2ConqueredNotableModal refuses writes AND disables Undo/Redo when context.jewel is not equipped
    const priorOverride = { name: 'Prior Override', stats: ['+10 to Strength'] };
    store.getState().setPassiveNodeOverride(outsideAllocated, priorOverride);
    expect(store.getState().canUndo).toBe(true);
    const virtualJewel = heroic(500, 'Vorana');
    const virtualContext = {
      jewel: virtualJewel,
      socketNodeId: 28544,
      parsed: { jewelType: 'Heroic Tragedy', conqueror: 'Vorana', seed: 500, radiusLabel: 'Very Large' },
      radiusPx: 1260,
      allocated: new Set([28544]),
      nodesInRadius: [tree.nodes[49088]!],
      keystones: [],
      keystone: undefined,
      notables: [tree.nodes[49088]!],
      candidates: [{ id: 'kalguur_notable1', en: 'Scorched Earth', zhCn: '炽炎之地', zhTw: '焦土', stats: ['40% increased Fire Damage'] }],
      desecratedOverrides: [],
      solved: null,
    } as any;
    const guardModal = renderWithHooks([], () => Poe2ConqueredNotableModal({
      context: virtualContext,
      annotations: new Map(),
      initialNodeId: 49088,
      onClose: vi.fn(),
    }));
    byId(guardModal, 'poe2-conquered-option').props.onDoubleClick();
    expect(store.getState().build.tree.nodeOverrides?.[49088]).toBeUndefined();
    const undoBtn = elements(guardModal).find(el => el.type === 'button' && content(el) === 'Undo');
    const redoBtn = elements(guardModal).find(el => el.type === 'button' && content(el) === 'Redo');
    expect(undoBtn.props.disabled).toBe(true);
    expect(redoBtn.props.disabled).toBe(true);
    undoBtn.props.onClick();
    redoBtn.props.onClick();
    expect(store.getState().build.tree.nodeOverrides?.[outsideAllocated]).toEqual(priorOverride);
    expect(store.getState().past).toHaveLength(1);
    expect(store.getState().future).toHaveLength(0);

    // P1-2 & Round 2 P2: Left-clicking an allocated passive OUTSIDE the circle during seed preview preserves it AND hides edit instructions in tooltip
    const allocatedBeforeClick = [...store.getState().build.tree.allocatedNodeIds];
    const outsideClick = eventFor(outsideAllocated, 0);
    render().canvas.props.onPointerDown(outsideClick);
    render().canvas.props.onPointerUp(outsideClick);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual(allocatedBeforeClick);
    const outsideTooltip = byId(render().root, 'tree-node-tooltip');
    expect(outsideTooltip).toBeDefined();
    expect(content(outsideTooltip)).not.toContain('Click to unallocate passive');
    expect(content(outsideTooltip)).toContain('Seed preview: inspect only');

    // P2-3: Locate displays the node tooltip, and closing the Finder clears it immediately
    finderProps().onLocateNode(49088, 'node_focus');
    expect(byId(render().root, 'tree-node-tooltip')).toBeDefined();
    finderProps().onClose();
    expect(byId(render().root, 'tree-node-tooltip')).toBeUndefined();

    // Round 4 P2 #7: Opening from the desktop toolbar shortcut saves the trigger and restores focus after closing
    const toolbarFocusSpy = vi.fn();
    const syntheticTrigger = { isConnected: true, focus: toolbarFocusSpy };
    byId(render().root, 'tree-quick-timeless-finder-btn').props.onClick({ currentTarget: syntheticTrigger });
    render();
    for (const effect of hooks.effects) {
      if (effect.run.toString().includes('poe2FinderReturnFocusRef')) effect.run();
    }
    finderProps().onClose();
    const afterClose = render();
    expect(byId(afterClose.root, 'tree-top-bar').props.className).toContain('hidden xl:flex');
    for (const effect of hooks.effects) {
      if (effect.run.toString().includes('poe2FinderReturnFocusRef')) effect.run();
    }
    expect(toolbarFocusSpy).toHaveBeenCalledTimes(1);

    // Round 4 P2 #6 & game-switch carryover: PoE 1 desktop shortcut uses generic copy (no PoE 2 Best DPS/EHP promise) and never stays hidden
    byId(render().root, 'tree-quick-timeless-finder-btn').props.onClick({ currentTarget: syntheticTrigger });
    render();
    const poe1Build = createEmptyBuild('poe1');
    store.setState({ build: poe1Build, locale: 'en' });
    const poe1Root = render().root;
    expect(byId(poe1Root, 'tree-top-bar').props.className).toContain('hidden xl:flex');
    expect(byId(poe1Root, 'tree-quick-timeless-finder-btn').props.title).toBe('Open Timeless Jewel Finder');

    // Session replacement (replaceBuild advancing buildSessionEpoch) clears pending handoffs for either game AND closes a mounted PoE 2 dock previewing seed #500
    store.setState({ build: withSplit, locale: 'en' });
    byId(render().root, 'tree-hud-timeless-finder-btn').props.onClick();
    finderProps().onPreviewChange({
      socketNodeId: 28544,
      jewelKey: 'heroicTragedy',
      eligibleNodeIds: [49088, 8483],
      targetNodeIds: [49088, 8483],
      matchedNodeIds: [49088],
      previewSeed: { seed: 500, conqueror: 'Vorana', desecratedOverrideNames: [] },
    });
    expect(byId(render().root, 'poe2-timeless-canvas-hud')).toBeDefined();
    store.getState().openPoe2TimelessFinderOnTree({ socketNodeId: 28544, initialExactSeed: 500 });
    expect(store.getState().pendingPoe2TimelessFinder).not.toBeNull();
    await store.getState().replaceBuild({ ...withSplit, id: 'poe2-replaced-session' }, { skipBeforeReplaceBackup: true });
    expect(store.getState().pendingPoe2TimelessFinder).toBeNull();
    const afterPoe2Replace = render();
    expect(finderProps()).toBeUndefined();
    expect(byId(afterPoe2Replace.root, 'poe2-timeless-canvas-hud')).toBeUndefined();

    store.getState().openPoe2TimelessFinderOnTree({ socketNodeId: 28544, initialExactSeed: 500 });
    await store.getState().replaceBuild({ ...createEmptyBuild('poe1'), id: 'poe1-replaced-session' }, { skipBeforeReplaceBackup: true });
    expect(store.getState().pendingPoe2TimelessFinder).toBeNull();
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it('strips Chinese equipment wording from supplied and fallback PoE 2 passive stats while keeping PoE 1 socket tooltips legacy', () => {
  expect(formatPassiveEffectStats({
    stats: ['85% increased Armour'],
    statsZh: ['该装备的护甲提高 85%'],
    statsZhTw: ['該裝備的護甲提高 85%'],
  }, 'zh-CN', 'poe2')).toEqual(['护甲提高 85%']);
  expect(formatPassiveEffectStats({
    stats: ['85% increased Armour'],
    statsZh: ['该装备的护甲提高 85%'],
    statsZhTw: ['該裝備的護甲提高 85%'],
  }, 'zh-TW', 'poe2')).toEqual(['護甲提高 85%']);
  const twFallback = formatPassiveEffectStats({ stats: ['9% increased Energy Shield'] }, 'zh-TW', 'poe2')[0]!;
  expect(twFallback).not.toContain('該裝備的');

  // PoE 1 socketed Lethal Pride keeps emerald title color (not PoE 2 Unique orange) and legacy mobile card body.
  const poe1Tree: PassiveTreeData = {
    game: 'poe1', isOfficialFull: true, version: 'poe1-socket-test', classStartNodeIds: { Marauder: 1 },
    nodes: {
      1: { id: 1, kind: 'start', x: -500, y: 0, adjacent: [2], name: { en: 'Start', zh: '起点' }, stats: [] },
      2: { id: 2, kind: 'jewel', x: 0, y: 0, adjacent: [1], name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [] },
    },
  };
  registerTreeData(poe1Tree);
  const build = createEmptyBuild('poe1');
  build.classId = 'Marauder';
  build.tree.treeVersion = poe1Tree.version;
  build.tree.allocatedNodeIds = [1, 2];
  build.tree.socketedJewels = { 2: 'lp' };
  build.items.lp = {
    id: 'lp', name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0,
    implicits: [], explicits: ['Commanded leadership over 12345 warriors under Kaom', 'Limited to: 1 Historic'],
  };
  store.setState({ build, locale: 'zh-CN', calc: createEmptyCalcOutput(build), past: [], future: [], canUndo: false, canRedo: false });
  const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }), clientWidth: 1000, clientHeight: 600 };
  const slots: any[] = [];
  const render = () => {
    hooks.cursor = 0;
    hooks.slots = slots;
    const root = PassiveTreeCanvas();
    root.props.ref.current = surface;
    const canvas = elements(root).find(n => n.type === 'canvas');
    canvas.props.ref.current = surface;
    return { root, canvas };
  };
  vi.stubGlobal('window', { innerWidth: 1440, clearTimeout, setTimeout });
  try {
    render().canvas.props.onPointerMove({ currentTarget: surface, clientX: 500, clientY: 300, pointerType: 'mouse', button: 0 });
    const tip = byId(render().root, 'tree-node-tooltip');
    const titleEl = elements(tip).find(el => el.type === 'div' && content(el) === '致命的骄傲');
    expect(titleEl?.props.className).toContain('text-emerald-300');
    expect(titleEl?.props.className).not.toContain('text-[#e89149]');
    expect(content(tip)).not.toContain('仅限: 1 史实 · 范围: 极大');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('renders a single engine-accurate Tribute HUD pill across Hulking Form, unreachable nodes, and mobile/desktop layouts', () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL('../../public/data/' + file, import.meta.url), 'utf8'));
  const tree = hydrateCompactTree(read('poe2-tree-1_0.json'));
  const dataset = read('poe2-timeless-jewels.json');
  registerTreeData(tree);
  registerTimelessJewelData('poe2', dataset);
  const titanRoute = [
    47175, 38646, 23570, 41031, 54232, 16168, 25374, 45969, 28510, 10247,
    28370, 63526, 48635, 21755, 56608, 56978, 21274, 1019, 45037, 9736,
    61318, 2843, 36044,
  ];
  const hulkingRoute = [32534, 19424, 60634, 27418, 30115];
  const makeBuild = (nodes: number[]) => {
    const b = createEmptyBuild('poe2');
    b.classId = 'Warrior';
    b.ascendancyId = 'Titan';
    b.tree.treeVersion = '1_0';
    b.tree.allocatedNodeIds = nodes;
    b.tree.socketedJewels = { 36044: 'uh' };
    b.items.uh = {
      id: 'uh', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0,
      implicits: [], explicits: ['Glorifying the defilement of 18850 souls in tribute to Amanamu'],
    };
    return b;
  };
  const renderAtWidth = (nodes: number[], innerWidth: number) => {
    vi.stubGlobal('window', { innerWidth, clearTimeout, setTimeout });
    const build = makeBuild(nodes);
    store.setState({ build, locale: 'zh-CN', calc: createEmptyCalcOutput(build), past: [], future: [], canUndo: false, canRedo: false });
    const slots: any[] = [];
    hooks.cursor = 0;
    hooks.slots = slots;
    return PassiveTreeCanvas();
  };
  try {
    const desktopBase = renderAtWidth(titanRoute, 1440);
    expect(elements(desktopBase).filter(el => el.props?.['data-testid'] === 'poe2-tribute-hud-pill')).toHaveLength(1);
    expect(content(byId(desktopBase, 'poe2-tribute-hud-pill'))).toBe('贡品18');

    const desktopHulking = renderAtWidth([...titanRoute, ...hulkingRoute], 1440);
    expect(content(byId(desktopHulking, 'poe2-tribute-hud-pill'))).toBe('贡品24');

    const desktopOrphan = renderAtWidth([...titanRoute, 5295], 1440);
    expect(content(byId(desktopOrphan, 'poe2-tribute-hud-pill'))).toBe('贡品18');

    // Mobile & tablet (< xl) render the single Tribute pill inside mobile-tree-top-overlay Row 2 (above drawers & tools).
    const mobileRoot = renderAtWidth(titanRoute, 390);
    expect(elements(mobileRoot).filter(el => el.props?.['data-testid'] === 'poe2-tribute-hud-pill')).toHaveLength(1);
    const mobileOverlay = byId(mobileRoot, 'mobile-tree-top-overlay');
    expect(byId(mobileOverlay, 'poe2-tribute-hud-pill')).toBeDefined();
    expect(content(byId(mobileOverlay, 'poe2-tribute-hud-pill'))).toBe('贡品18');
  } finally {
    registerTimelessJewelData('poe2', null);
    vi.unstubAllGlobals();
  }
});
