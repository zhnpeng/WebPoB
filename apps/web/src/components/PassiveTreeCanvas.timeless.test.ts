import { beforeEach, expect, it, vi } from 'vitest';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import type { Build, PassiveTreeData } from '@webpob/core';
import { useWebPobStore as store } from '../store/useWebPobStore';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { Poe2ConqueredNotableModal } from './poe2/Poe2ConqueredNotableModal';
import {
  ConqueredNotableNotice, formatTimelessJewelLabel, formatTimelessNodeTitle,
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

// Exercise canvas gestures and picker state with the real store, without browser effects.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[i], (value: any) => { hooks.slots[i] = typeof value === 'function' ? value(hooks.slots[i]) : value; }];
  },
  useRef: (initial: unknown) => hooks.slots[hooks.cursor++] ??= { current: initial },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {}, useLayoutEffect: () => {},
}));
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
}));

function elements(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  return Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
}
const byId = (root: any, id: string) => elements(root).find(n => n.props?.['data-testid'] === id);
const content = (root: any): string => Array.isArray(root) ? root.map(content).join('')
  : typeof root === 'string' ? root : root?.props ? content(root.props.children) : '';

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
    expect(content(byId(notice, 'timeless-conquered-pending-hint'))).toContain('种子 100');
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
    expect(content(byId(modal(), 'poe2-conquered-node-select'))).toContain('勇者之心 → 炽炎之地 ✓');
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
