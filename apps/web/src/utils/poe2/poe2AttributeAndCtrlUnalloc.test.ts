import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, GameId, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltip';

// Exercise the real canvas handlers and store together without mounting browser effects.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[] }));
const annotations = vi.hoisted(() => ({ value: null as Map<number, TimelessNodeAnnotation> | null }));
vi.mock('../timelessNodeTooltip', async original => {
  const actual = await original<typeof import('../timelessNodeTooltip')>();
  return { ...actual, buildTimelessNodeAnnotations: (...args: Parameters<typeof actual.buildTimelessNodeAnnotations>) => annotations.value ?? actual.buildTimelessNodeAnnotations(...args) };
});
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
import { PassiveTreeCanvas, formatPoe2ChosenAttributeDisplay, isPoe2SelectableAttributeNode } from '../../components/PassiveTreeCanvas';
import { AscendancyChoicePopover, MobileAscendancyChoiceList } from '../../components/poe2/WarbandChoiceSelector';

const attributeNode: PassiveNode = {
  id: 2, kind: 'small', name: { en: 'Attribute', zh: '属性', zhTw: '屬性' },
  x: 500, y: 0, adjacent: [1, 3], stats: ['+10 to any Attribute', '+20 to maximum Life'],
  statsZh: ['+10 任意属性', '+20 最大生命'], statsZhTw: ['+10 任意屬性', '+20 最大生命'],
};

function seed(game: GameId = 'poe2'): Build {
  const build = createEmptyBuild(game);
  build.tree = { ...build.tree, treeVersion: 'attribute-regression', allocatedNodeIds: [1, 2, 3], weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: {}, attributeOverrides: { 2: 'str', 3: 'dex' } };
  const tree: PassiveTreeData = { game, version: build.tree.treeVersion, classStartNodeIds: { [build.classId]: 1 }, nodes: {
    1: { ...attributeNode, id: 1, kind: 'start', adjacent: [2, 4], stats: [] },
    2: { ...attributeNode, stats: ['+10 to any Attribute'] },
    3: { ...attributeNode, id: 3, adjacent: [2], stats: ['+5 to any Attribute'] },
    4: { ...attributeNode, id: 4, adjacent: [1], stats: [] },
    20: { ...attributeNode, id: 20, shadowOfNodeId: 2 },
    30: { ...attributeNode, id: 30, kind: 'start', name: { en: 'Stormweaver', zh: '风暴编织者' }, ascendancyId: 'Stormweaver', adjacent: [31], stats: [] },
    31: { ...attributeNode, id: 31, ascendancyId: 'Stormweaver', adjacent: [30], stats: [] },
  } };
  registerTreeData(tree);
  store.setState({ build, past: [], future: [], canUndo: false, canRedo: false, treePaintMode: 'shared', ensureOfficialDataLoaded: vi.fn(async () => {}) });
  return build;
}

beforeEach(() => { annotations.value = null; seed(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('selectable attribute display', () => {
  it('recognizes only PoE 2 small selectable travel nodes', () => {
    expect(isPoe2SelectableAttributeNode(attributeNode, 'poe2')).toBe(true);
    expect(isPoe2SelectableAttributeNode({ ...attributeNode, stats: [' +5 TO ANY ATTRIBUTE '] }, 'poe2')).toBe(true);
    expect(isPoe2SelectableAttributeNode(attributeNode, 'poe1')).toBe(false);
    expect(isPoe2SelectableAttributeNode({ ...attributeNode, kind: 'notable' }, 'poe2')).toBe(false);
    expect(isPoe2SelectableAttributeNode({ ...attributeNode, stats: ['+8 to Strength'] }, 'poe2')).toBe(false);
    expect(isPoe2SelectableAttributeNode(null, 'poe2')).toBe(false);
    expect(isPoe2SelectableAttributeNode(undefined, 'poe2')).toBe(false);
  });

  for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
    it.each(['str', 'dex', 'int'] as const)(`localizes %s in ${locale} without losing amounts or unrelated stats`, choice => {
      const label = locale === 'en' ? { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' }[choice] : { str: '力量', dex: '敏捷', int: '智慧' }[choice];
      const display = formatPoe2ChosenAttributeDisplay(attributeNode, choice, locale);
      expect(display.title).toBe(label);
      expect(display.secondaryTitle).toBe(locale === 'en' ? 'Original: Attribute' : locale === 'zh-CN' ? '原天赋：属性' : '原天賦：屬性');
      expect(display.stats).toEqual([locale === 'en' ? `+10 to ${label}` : `+10 ${label}`, locale === 'en' ? '+20 to maximum Life' : '+20 最大生命']);
      expect(formatPoe2ChosenAttributeDisplay({ ...attributeNode, stats: ['+5 to any Attribute'], statsZh: undefined, statsZhTw: undefined }, choice, locale).stats).toEqual([locale === 'en' ? `+5 to ${label}` : `+5 ${label}`]);
    });
  }

  it('retains the original display when there is no selected attribute', () => {
    expect(formatPoe2ChosenAttributeDisplay(attributeNode, undefined, 'en')).toEqual({ title: 'Attribute', secondaryTitle: null, stats: attributeNode.stats });
  });
});

describe('attribute store edits, calculation, and export', () => {
  it('canonicalizes edits, skips identical choices, synchronizes active specs, and supports undo/redo', () => {
    const original = store.getState().build;
    store.setState({ build: { ...original, treeSpecs: [original.tree], activeTreeSpecIndex: 0 } });
    store.getState().setAttributeOverride(20, 'int');
    expect(store.getState().build.tree.attributeOverrides).toEqual({ 2: 'int', 3: 'dex' });
    expect(store.getState().build.treeSpecs?.[0]?.attributeOverrides).toEqual({ 2: 'int', 3: 'dex' });
    const after = store.getState().build;
    store.getState().setAttributeOverride(2, 'int');
    expect(store.getState().build).toBe(after);
    expect(store.getState().past).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().build.tree.attributeOverrides?.[2]).toBe('str');
    store.getState().redo();
    expect(store.getState().build.tree.attributeOverrides?.[2]).toBe('int');
    store.getState().setAttributeOverride(20, null);
    expect(store.getState().build.tree.attributeOverrides).toEqual({ 3: 'dex' });
    const cleared = store.getState().build;
    store.getState().setAttributeOverride(2, null);
    expect(store.getState().build).toBe(cleared);
  });

  it.each(['str', 'dex', 'int'] as const)('applies %s to live calculations and preserves it in a PoB round-trip', choice => {
    const build = store.getState().build;
    build.tree.allocatedNodeIds = [1, 2];
    build.tree.attributeOverrides = {};
    const baselineBuild = { ...build, tree: { ...build.tree, allocatedNodeIds: [1] } };
    const baseline = calculateBuild(baselineBuild);
    store.getState().setAttributeOverride(2, choice);
    const chosen = store.getState().build;
    const result = calculateBuild(chosen);
    expect(result.defence[choice] - baseline.defence[choice]).toBe(10);
    for (const other of ['str', 'dex', 'int'] as const) if (other !== choice) expect(result.defence[other]).toBe(baseline.defence[other]);
    const imported = importBuildFromCode(encodeBuildToPobCode(chosen)).build;
    expect(imported.tree.attributeOverrides).toEqual({ 2: choice });
    expect(calculateBuild(imported).defence[choice]).toBe(result.defence[choice]);
  });
});

describe('unallocate-only action', () => {
  it.each(['shared', 'set1', 'set2'] as const)('removes %s nodes regardless of paint mode and prunes dependent overrides with Undo', mode => {
    const build = store.getState().build;
    const key = mode === 'shared' ? 'allocatedNodeIds' : mode === 'set1' ? 'weaponSet1NodeIds' : 'weaponSet2NodeIds';
    build.tree.allocatedNodeIds = mode === 'shared' ? [1, 2, 3] : [1];
    if (mode !== 'shared') build.tree[key] = [2, 3];
    store.setState({ treePaintMode: mode === 'set1' ? 'set2' : 'set1' });
    store.getState().unallocatePassiveNode(20);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
    expect(store.getState().build.tree.weaponSet1NodeIds).toEqual([]);
    expect(store.getState().build.tree.weaponSet2NodeIds).toEqual([]);
    expect(store.getState().build.tree.attributeOverrides).toEqual({});
    expect(build.tree.attributeOverrides).toEqual({ 2: 'str', 3: 'dex' });
    store.getState().undo();
    expect(store.getState().build).toBe(build);
    expect(store.getState().build.tree[key]).toContain(3);
    expect(store.getState().build.tree.attributeOverrides?.[2]).toBe('str');
  });

  it('prunes both weapon branches after removing their shared connection and retains unrelated choices', () => {
    const build = store.getState().build;
    build.tree.allocatedNodeIds = [1, 2, 4];
    build.tree.weaponSet1NodeIds = [3];
    build.tree.weaponSet2NodeIds = [3];
    build.tree.attributeOverrides = { 2: 'str', 3: 'dex', 4: 'int' };
    store.getState().unallocatePassiveNode(2);
    expect(store.getState().build.tree.attributeOverrides).toEqual({ 4: 'int' });
    expect(store.getState().build.tree.weaponSet1NodeIds).toEqual([]);
    expect(store.getState().build.tree.weaponSet2NodeIds).toEqual([]);
  });

  it.each(['poe1', 'poe2'] as const)('never allocates an unallocated node or removes class/ascendancy roots in %s', game => {
    const build = seed(game);
    build.ascendancyId = 'Stormweaver';
    build.tree.allocatedNodeIds.push(30, 31);
    for (const id of [1, 30, 4, 999999]) store.getState().unallocatePassiveNode(id);
    expect(store.getState().build).toBe(build);
    expect(store.getState().past).toEqual([]);
  });

  it.each(['shared', 'set1', 'set2'] as const)('cleans orphan overrides on legacy %s toggle deallocation too', mode => {
    const build = store.getState().build;
    if (mode !== 'shared') {
      build.tree.allocatedNodeIds = [1];
      build.tree[mode === 'set1' ? 'weaponSet1NodeIds' : 'weaponSet2NodeIds'] = [2, 3];
    }
    store.setState({ treePaintMode: mode });
    store.getState().togglePassiveNode(2);
    expect(store.getState().build.tree.attributeOverrides).toEqual({});
  });

  it('clears masteries and attribute choices on reset, with reversible history', () => {
    const build = store.getState().build;
    build.tree.masteryEffects = { 42: '+10 to maximum Life' };
    store.getState().resetPassiveTree();
    expect(store.getState().build.tree).toMatchObject({ allocatedNodeIds: [1], masteryEffects: {}, attributeOverrides: {} });
    store.getState().undo();
    expect(store.getState().build).toBe(build);
  });

  it('unallocates real cluster nodes and proxy sockets without toggling them back on', () => {
    const payload = JSON.parse(fs.readFileSync(new URL('../../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(payload));
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [54447, 32763];
    store.setState({ build, past: [] });
    store.getState().socketJewel(32763, { id: 'synthetic-cluster', name: 'Synthetic Cluster', baseName: 'Large Cluster Jewel', rarity: 'RARE', slotType: 'Any', quality: 0,
      implicits: ['Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets', 'Added Small Passive Skills grant: 12% increased Fire Damage'], explicits: ['1 Added Passive Skill is Cremator'] });
    const socketed = store.getState().build;
    const clusterId = socketed.tree.clusterNodeIds!.find(id => id >= 65536)!;
    expect(clusterId).toBeDefined();
    for (const id of [clusterId, 6910]) {
      store.setState({ build: socketed, past: [] });
      store.getState().unallocatePassiveNode(id);
      expect(store.getState().build.tree.clusterNodeIds).not.toContain(id);
      expect(store.getState().build.tree.allocatedNodeIds).not.toContain(id);
      const removed = store.getState().build;
      store.getState().unallocatePassiveNode(id);
      expect(store.getState().build).toBe(removed);
      store.getState().undo();
      expect(store.getState().build).toBe(socketed);
    }
    expect(getTreeForGame('poe1', '3_30').nodes[32763]?.kind).toBe('jewel');
  });
});

describe('canvas allocation gestures and picker controls', () => {
  let rendered: any;
  const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }), clientWidth: 1000, clientHeight: 600 };
  const elements = (node: any): any[] => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
  const byId = (id: string) => elements(rendered).find(node => node.props?.['data-testid'] === id);
  const canvas = () => elements(rendered).find(node => node.type === 'canvas');
  function render() {
    hooks.cursor = 0;
    rendered = PassiveTreeCanvas();
    rendered.props.ref.current = surface;
    canvas().props.ref.current = surface;
  }
  function mouse(id: number, down: Record<string, unknown> = {}, up = down) {
    const node = getTreeForGame(store.getState().build.game, store.getState().build.tree.treeVersion).nodes[id]!;
    const event = { currentTarget: surface, clientX: 500 + node.x * 0.08, clientY: 300 + node.y * 0.08, button: 0, ctrlKey: false, metaKey: false };
    canvas().props.onMouseDown({ ...event, ...down });
    canvas().props.onMouseUp({ ...event, ...up });
    render();
  }
  beforeEach(() => {
    hooks.cursor = 0; hooks.slots = [];
    vi.stubGlobal('window', { innerWidth: 1440 });
    const tree = getTreeForGame('poe2', store.getState().build.tree.treeVersion);
    for (const node of Object.values(tree.nodes)) node.x = (node.id - 1) * 500;
    tree.nodes[20]!.isClassOptionShadow = true;
    store.setState({ locale: 'en', calc: createEmptyCalcOutput(store.getState().build) });
    render();
  });

  it('opens the attribute picker without removing allocations and commits the selected choice', () => {
    const before = store.getState().build;
    mouse(2);
    expect(store.getState().build).toBe(before);
    expect(byId('poe2-attribute-picker-modal')).toBeDefined();
    byId('poe2-attr-option-int').props.onClick();
    render();
    expect(store.getState().build.tree.attributeOverrides?.[2]).toBe('int');
    expect(byId('poe2-attribute-picker-modal')).toBeUndefined();
    mouse(2);
    byId('poe2-attr-unallocate-btn').props.onClick();
    render();
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { ctrlKey: true, button: 2 }])('unallocates with modifier %j and never allocates an empty target', modifier => {
    mouse(2, modifier);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
    const before = store.getState().build;
    mouse(2, modifier);
    expect(store.getState().build).toBe(before);
    expect(byId('poe2-attribute-picker-modal')).toBeUndefined();
  });

  it('remembers modifiers from mouse-down and suppresses the macOS context menu', () => {
    mouse(2, { ctrlKey: true }, {});
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
    const preventDefault = vi.fn();
    canvas().props.onContextMenu({ ctrlKey: true, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('ignores plain right-click and toggles ordinary allocated nodes on desktop left-click', () => {
    mouse(4, { button: 2 });
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(4);
    for (const mode of ['shared', 'set1', 'set2'] as const) {
      store.setState({ treePaintMode: mode }); render();
      mouse(4);
      const afterAlloc = store.getState().build.tree;
      const isAllocated =
        afterAlloc.allocatedNodeIds.includes(4) ||
        afterAlloc.weaponSet1NodeIds.includes(4) ||
        afterAlloc.weaponSet2NodeIds.includes(4);
      expect(isAllocated).toBe(true);
      mouse(4);
      const afterUnalloc = store.getState().build.tree;
      expect(afterUnalloc.allocatedNodeIds).not.toContain(4);
      expect(afterUnalloc.weaponSet1NodeIds).not.toContain(4);
      expect(afterUnalloc.weaponSet2NodeIds).not.toContain(4);
    }
    // Cross-paint-mode desktop plain left-click must also unallocate regular nodes rather than preserving or promoting them.
    store.setState({ treePaintMode: 'shared' }); render();
    mouse(4);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(4);
    store.setState({ treePaintMode: 'set1' }); render();
    mouse(4);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(4);
    expect(store.getState().build.tree.weaponSet1NodeIds).not.toContain(4);

    store.setState({ treePaintMode: 'set1' }); render();
    mouse(4);
    expect(store.getState().build.tree.weaponSet1NodeIds).toContain(4);
    store.setState({ treePaintMode: 'shared' }); render();
    mouse(4);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(4);
    expect(store.getState().build.tree.weaponSet1NodeIds).not.toContain(4);
  });

  it('keeps allocated nodes on mobile taps, exposes inline choices, and closes details on explicit removal', () => {
    vi.stubGlobal('window', { innerWidth: 390 });
    const event = { currentTarget: surface, touches: [{ clientX: 540, clientY: 300 }], changedTouches: [{ clientX: 540, clientY: 300 }] };
    const before = store.getState().build;
    canvas().props.onTouchStart(event);
    canvas().props.onTouchEnd({ ...event, touches: [] });
    render();
    expect(store.getState().build).toBe(before);
    expect(byId('mobile-node-detail-card')).toBeDefined();
    expect(byId('poe2-attribute-picker-modal')).toBeUndefined();
    byId('mobile-attr-choice-dex').props.onClick();
    render();
    expect(store.getState().build.tree.attributeOverrides?.[2]).toBe('dex');
    byId('mobile-node-unallocate-btn').props.onClick();
    render();
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1]);
    expect(byId('mobile-node-detail-card')).toBeUndefined();
  });

  it('lets mobile users inspect and unallocate regular nodes without Ctrl while protecting start nodes', () => {
    vi.stubGlobal('window', { innerWidth: 390 });
    const tapRegular = { currentTarget: surface, touches: [{ clientX: 580, clientY: 300 }], changedTouches: [{ clientX: 580, clientY: 300 }] };
    const before = store.getState().build;
    canvas().props.onTouchStart(tapRegular);
    canvas().props.onTouchEnd({ ...tapRegular, touches: [] });
    render();
    // Tapping an allocated regular node on mobile opens the detail card instead of deleting it blindly.
    expect(store.getState().build).toBe(before);
    expect(byId('mobile-node-detail-card')).toBeDefined();
    expect(byId('mobile-node-unallocate-btn')).toBeDefined();
    // Synthetic mouseup on mobile viewport must also keep the node until the user taps the explicit button.
    mouse(3);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(3);
    byId('mobile-node-unallocate-btn').props.onClick();
    render();
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1, 2]);
    expect(byId('mobile-node-detail-card')).toBeUndefined();
    // Start node cannot be unallocated and never shows the unallocate button.
    const tapStart = { currentTarget: surface, touches: [{ clientX: 500, clientY: 300 }], changedTouches: [{ clientX: 500, clientY: 300 }] };
    canvas().props.onTouchStart(tapStart);
    canvas().props.onTouchEnd({ ...tapStart, touches: [] });
    render();
    expect(byId('mobile-node-detail-card')).toBeDefined();
    expect(byId('mobile-node-unallocate-btn')).toBeUndefined();
    expect(store.getState().build.tree.allocatedNodeIds).toContain(1);
  });

  it('clears chosen masteries with Ctrl-click without allocating or toggling the node', () => {
    const tree = getTreeForGame('poe2', store.getState().build.tree.treeVersion);
    tree.nodes[4]!.kind = 'mastery';
    tree.nodes[4]!.masteryEffects = [{ id: 1, stats: ['+20 to maximum Life'] }];
    store.getState().setMasteryEffect(4, '+20 to maximum Life');
    render();
    mouse(4, { ctrlKey: true });
    expect(store.getState().build.tree.masteryEffects).toEqual({});
    const after = store.getState().build;
    mouse(4, { metaKey: true });
    expect(store.getState().build).toBe(after);
  });

  it.each(['add', 'replace'] as const)('respects Timeless %s precedence on desktop tooltips and mobile choices', mode => {
    annotations.value = new Map([[2, { jewelNodeId: 4, jewelType: "Synthetic Timeless", mode, jewelName: 'Synthetic Timeless', jewelNameZh: '测试珠宝', newNameEn: 'Tribute', newNameZh: '贡品', stats: ['+3 to Tribute'], statsZh: ['+3 贡品'] }]]);
    store.setState({ locale: 'zh-CN' });
    render();
    canvas().props.onMouseMove({ currentTarget: surface, clientX: 540, clientY: 300 });
    render();
    const content = (node: any): string => Array.isArray(node) ? node.map(content).join(' ') : node && typeof node === 'object' ? content(node.props?.children) : String(node ?? '');
    const tooltip = content(byId('tree-node-tooltip'));
    expect(tooltip).toContain('+3 贡品');
    if (mode === 'add') {
      expect(tooltip).toContain('+10 力量');
      expect(tooltip).toContain('永恒珠宝附加效果');
    } else expect(tooltip).not.toContain('+10 力量');
    vi.stubGlobal('window', { innerWidth: 390 });
    mouse(2);
    expect(Boolean(byId('mobile-attr-choice-str'))).toBe(mode === 'add');
    expect(content(byId('mobile-node-detail-card'))).toContain('+3 贡品');
  });

  it('picks PoE 2 multi-choice ascendancy options in-place on the node without top-left toolbar dropdowns', () => {
    const tree = getTreeForGame('poe2', store.getState().build.tree.treeVersion);
    const build = store.getState().build;
    build.ascendancyId = 'Stormweaver';
    build.tree.allocatedNodeIds = [1, 30];
    build.tree.masteryEffects = {};
    tree.nodes[30]!.x = 0;
    tree.nodes[30]!.y = 0;
    tree.nodes[31]!.x = 600;
    tree.nodes[31]!.y = 0;
    tree.nodes[31]!.kind = 'notable';
    tree.nodes[31]!.name = { en: 'Formative Years', zh: '成长岁月', zhTw: '年少歷練' };
    tree.nodes[31]!.stats = ['Select a clever trick learned in your youth'];
    tree.nodes[31]!.statsZh = ['选择一个年少时习得的巧技'];
    tree.nodes[31]!.variantEffects = [
      { id: 19496, name: { en: 'Blackguard Training', zh: '乌旗守卫训练', zhTw: '烏旗守衛訓練' }, stats: ['Grants Skill: Blades of the Blackguard'] },
      { id: 49529, name: { en: 'Pit Fighter', zh: '巨坑斗士', zhTw: '巨坑鬥士' }, stats: ['Grants Skill: Blood of the Arena'] },
    ];
    store.setState({ build: structuredClone(build), locale: 'zh-CN' });
    render();

    // No top-left toolbar dropdown selector should be rendered anywhere on the canvas.
    expect(byId('poe2-warband-choice')).toBeUndefined();
    expect(byId('poe2-ascendancy-31-choice')).toBeUndefined();

    // Clicking unallocated reachable multi-choice ascendancy node allocates it and opens the anchored popover.
    mouse(31);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(31);
    const popover = elements(rendered).find(node => node.type === AscendancyChoicePopover);
    expect(popover).toBeDefined();
    expect(popover.props.parent.id).toBe(31);
    expect(popover.props.allocated).toBe(true);
    expect(popover.props.selectedId).toBeUndefined();
    expect(popover.props.left).toBeGreaterThanOrEqual(12);
    expect(popover.props.top).toBeGreaterThanOrEqual(12);

    // Selecting Pit Fighter commits masteryEffects[31] = '49529' and closes the popover.
    popover.props.onSelect('49529');
    render();
    expect(store.getState().build.tree.masteryEffects[31]).toBe('49529');
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeUndefined();

    // Clicking the already-allocated node reopens the popover without unallocating it.
    mouse(31);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(31);
    const reopened = elements(rendered).find(node => node.type === AscendancyChoicePopover);
    expect(reopened).toBeDefined();
    expect(reopened.props.selectedId).toBe('49529');

    // Clearing the option clears masteryEffects[31] while keeping the node allocated and popover open.
    reopened.props.onSelect('');
    render();
    expect(store.getState().build.tree.masteryEffects[31]).toBeUndefined();
    expect(store.getState().build.tree.allocatedNodeIds).toContain(31);
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeDefined();

    // Ctrl+Click unallocates the node and closes the popover.
    mouse(31, { ctrlKey: true });
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(31);
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeUndefined();

    // Undo after opening the picker must immediately clear picker suppression so hover tooltips work.
    mouse(31);
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeDefined();
    store.getState().undo();
    render();
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(31);
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeUndefined();
    canvas().props.onMouseMove({ currentTarget: surface, clientX: 500, clientY: 300 });
    render();
    expect(byId('tree-node-tooltip')).toBeDefined();

    // Keyboard-accessible launcher inside Allocated Passives drawer opens the picker for an already-allocated choice node.
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    mouse(31);
    elements(rendered).find(node => node.type === AscendancyChoicePopover).props.onClose();
    render();
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeUndefined();
    const allocatedBtn = elements(rendered).find(
      node => node.type === 'button' && node.props?.['aria-label'] === '已点总览',
    );
    expect(allocatedBtn).toBeDefined();
    allocatedBtn.props.onClick();
    render();
    const launcher = byId('allocated-ascendancy-choice-btn-31');
    expect(launcher).toBeDefined();
    launcher.props.onClick();
    render();
    const keyboardOpened = elements(rendered).find(node => node.type === AscendancyChoicePopover);
    expect(keyboardOpened).toBeDefined();
    expect(keyboardOpened.props.parent.id).toBe(31);
    expect(keyboardOpened.props.maxHeight).toBeGreaterThanOrEqual(160);
    expect(keyboardOpened.props.top + keyboardOpened.props.maxHeight).toBeLessThanOrEqual(600 - 12);

    // Re-click to allocate, then verify explicit unallocate button inside popover works.
    keyboardOpened.props.onUnallocate();
    render();
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(31);
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeUndefined();

    // Mobile tap allocates and renders inline MobileAscendancyChoiceList inside the bottom detail card.
    vi.stubGlobal('window', { innerWidth: 390 });
    const node31 = getTreeForGame('poe2', store.getState().build.tree.treeVersion).nodes[31]!;
    const tap = {
      currentTarget: surface,
      touches: [{ clientX: 500 + node31.x * 0.08, clientY: 300 + node31.y * 0.08 }],
      changedTouches: [{ clientX: 500 + node31.x * 0.08, clientY: 300 + node31.y * 0.08 }],
    };
    canvas().props.onTouchStart(tap);
    canvas().props.onTouchEnd({ ...tap, touches: [] });
    render();
    expect(store.getState().build.tree.allocatedNodeIds).toContain(31);
    expect(elements(rendered).find(node => node.type === AscendancyChoicePopover)).toBeUndefined();
    const mobileList = elements(rendered).find(node => node.type === MobileAscendancyChoiceList);
    expect(mobileList).toBeDefined();
    mobileList.props.onSelect('49529');
    render();
    expect(store.getState().build.tree.masteryEffects[31]).toBe('49529');
  });
});
