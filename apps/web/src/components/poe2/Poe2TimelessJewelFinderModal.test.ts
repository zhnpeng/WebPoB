import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listPoe2DesecratedOverrideOptions, parseTimelessJewel } from '@webpob/calc';
import type { Build, Locale, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import {
  createEmptyBuild, hydrateCompactTree, loadOfficialTimelessJewels, registerTimelessJewelData,
  registerTreeData, TimelessTimeoutError, type CompactTreePayload,
} from '@webpob/data';
import { createPoe2TimelessJewelItem, equipPoe2TimelessFinderItem, listPoe2FinderSocketOptions } from '../../utils/poe2/poe2TimelessFinderHelpers';
import type { Poe2TimelessLiveMatch } from '../../workers/calc.worker';
import { searchPoe2TimelessJewelsInWorker } from '../../workers/calcWorkerClient';
import { Poe2TimelessJewelFinderModal, type Poe2TimelessJewelFinderModalProps } from './Poe2TimelessJewelFinderModal';

// Exercise the modal's actual React elements and handlers in Vitest's Node environment.
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  pendingEffects: [] as Array<() => void>,
  cleanups: new Map<number, () => void>(),
}));
vi.mock('react', async original => {
  function memo<T>(factory: () => T, deps: readonly unknown[]): T {
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as { deps: readonly unknown[]; value: T } | undefined;
    if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return previous.value;
    const value = factory();
    hooks.slots[index] = { deps, value };
    return value;
  }
  return {
    ...await original<typeof import('react')>(),
    useId: () => `test-id-${hooks.cursor++}`,
    useState<T>(initial: T) {
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = initial;
      return [hooks.slots[index], (update: T) => { hooks.slots[index] = update; }];
    },
    useMemo: memo,
    useRef: (current: unknown) => memo(() => ({ current }), []),
    useEffect(effect: () => (() => void) | void, deps: readonly unknown[]) {
      memo(() => {
        const index = hooks.cursor;
        hooks.pendingEffects.push(() => {
          hooks.cleanups.get(index)?.();
          hooks.cleanups.delete(index);
          const cleanup = effect();
          if (cleanup) hooks.cleanups.set(index, cleanup);
        });
      }, deps);
    },
  };
});
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  loadOfficialTimelessJewels: vi.fn(),
}));
vi.mock('../../workers/calcWorkerClient', () => ({ searchPoe2TimelessJewelsInWorker: vi.fn() }));
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: () => ({ build, locale, transformBuild }),
}));

const loadMetadata = vi.mocked(loadOfficialTimelessJewels);
const searchWorker = vi.mocked(searchPoe2TimelessJewelsInWorker);
const transformBuild = vi.fn((update: (value: Build) => Build) => { build = update(build); });
const writeText = vi.fn<(value: string) => Promise<void>>();
const onClose = vi.fn();
const socketNodeId = 344;
let build: Build;
let locale: Locale;
let tree: PassiveTreeData;
let dataset: TimelessJewelDataset;
let allocatedNotableId: number;
let props: Poe2TimelessJewelFinderModalProps;

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`../../../public/data/${name}`, import.meta.url), 'utf8')) as T;
}

type Element = ReactElement<Record<string, unknown>>;
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as Element;
  return [element, ...elements(element.props.children)];
}

function render() {
  hooks.cursor = 0;
  const node = Poe2TimelessJewelFinderModal(props);
  const fields = elements(node);
  const byId = (id: string) => fields.find(el => el.props['data-testid'] === `poe2-timeless-${id}`);
  const field = (id: string) => {
    const found = byId(id);
    if (!found) throw new Error(`Missing finder element ${id}`);
    return found;
  };
  for (const effect of hooks.pendingEffects.splice(0)) effect();
  return {
    node, byId, field,
    html: () => renderToStaticMarkup(node),
    click: async (id: string) => {
      await (field(id).props.onClick as () => Promise<void> | void)();
    },
    change: (id: string, value: string | boolean) => {
      (field(id).props.onChange as (event: { target: { value: string | boolean; checked: string | boolean } }) => void)(
        { target: { value, checked: value } },
      );
    },
    options: (id: string) => elements(field(id).props.children).filter(el => el.type === 'option'),
  };
}

function cleanup() {
  for (const dispose of hooks.cleanups.values()) dispose();
  hooks.cleanups.clear();
}

async function mounted() {
  render();
  await Promise.resolve();
  return render();
}

function queryFrom(link: Element) {
  const url = new URL(String(link.props.href));
  const json = url.searchParams.get('q')!;
  return { url, json, query: JSON.parse(json).query };
}

function readSocketedJewel(socket = socketNodeId) {
  const id = build.tree.socketedJewels?.[socket];
  return id ? parseTimelessJewel(build.items[id]!, 'poe2') : null;
}

function match(seed: number): Poe2TimelessLiveMatch {
  return {
    seed, totalScore: 8, matchedCounts: { abyss_notable_7: 2 },
    totalMatchedNotables: 2, allocatedMatchedNotables: 1,
    notableChanges: [{
      nodeId: allocatedNotableId, nodeName: '旧核心天赋', replacementName: '永恒壁垒', allocated: true,
      passiveId: 'abyss_notable_7', source: 'desecrated_override', stats: ['最大生命提高 5%'],
    }],
    desecratedOverrideHits: [{
      slot: 1, targetNodeId: allocatedNotableId, targetNodeName: '旧核心天赋', inTargetScope: true, allocated: true,
      overrideId: 'abyss_notable_7', overrideName: '永恒壁垒', stats: ['最大生命提高 5%'],
    }],
    impact: { dpsDeltaPct: 12.5, ehpDeltaPct: -3, lifeDelta: 40, strDexIntDelta: { str: 3, dex: -2, int: 4 } },
  };
}

beforeAll(() => {
  tree = hydrateCompactTree(fixture<CompactTreePayload>('poe2-tree-1_0.json'));
  registerTreeData(tree);
  registerTreeData(hydrateCompactTree(fixture<CompactTreePayload>('poe2-tree-0_5.json')));
  dataset = fixture<TimelessJewelDataset>('poe2-timeless-jewels.json');
  allocatedNotableId = dataset.poe2SolverByTree!['1_0']!.sockets[String(socketNodeId)]!.candidates[0]!;
});

beforeEach(() => {
  vi.resetAllMocks();
  hooks.slots = [];
  hooks.pendingEffects = [];
  locale = 'en';
  props = { socketNodeId, onClose };
  build = createEmptyBuild('poe2');
  build.classId = 'Ranger';
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [tree.classStartNodeIds[build.classId]!, allocatedNotableId];
  registerTimelessJewelData('poe2', dataset);
  loadMetadata.mockResolvedValue(dataset);
  writeText.mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('document', { activeElement: null, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});

afterEach(() => {
  cleanup();
  registerTimelessJewelData('poe2', null);
  vi.unstubAllGlobals();
});

describe('PoE 2 Timeless Jewel Finder modal', () => {
  it.each([
    ['en', 'PoE 2 Timeless Jewel Finder', 'Heroic Tragedy', 'Allocated Notables', 'International'],
    ['zh-CN', 'PoE 2 永恒珠宝种子查找', '英雄的悲歌', '仅已分配核心天赋', '国服市集'],
    ['zh-TW', 'PoE 2 永恆珠寶種子搜尋', '英雄悲劇', '僅已配置核心天賦', '國際服市集'],
  ] as const)('renders controls and game data in %s', async (language, title, jewel, scope, realm) => {
    locale = language;
    props.initialConqueror = 'Vorana';
    const view = await mounted();
    view.change('mod-search', 'kalguur_notable35');
    await view.click('node-filter-toggle');
    const activeView = render();
    const html = activeView.html();
    expect(html).toContain('role="dialog" aria-modal="true"');
    for (const fragment of [title, jewel, scope, realm, '100–8000', '79–30977']) expect(html).toContain(fragment);
    expect(activeView.field('socket-select').props.value).toBe(socketNodeId);
    expect(activeView.field(`node-checkbox-${allocatedNotableId}`).props.checked).toBe(true);
    expect(activeView.field('mod-option-kalguur_notable35')).toBeDefined();
    expect(activeView.field(language === 'zh-CN' ? 'trade-realm-tencent' : 'trade-realm-intl').props['aria-pressed']).toBe(true);
    if (language !== 'en') {
      const visibleText = html.replace(/<[^>]*>/g, '');
      expect(visibleText).not.toMatch(/Heroic Tragedy|Vorana|Natural Energies|increased Energy Shield|kalguur_notable|\[[^\]]+\|[^\]]+\]/);
    }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('disables searches on a historical tree in %s', async language => {
    locale = language;
    build.tree.treeVersion = '0_5';
    const view = await mounted();
    expect(view.byId('unsupported-tree')).toBeDefined();
    expect(renderToStaticMarkup(view.field('unsupported-tree'))).toContain('PoE 2 1.0');
    expect(view.field('search-btn').props.disabled).toBe(true);
    await view.click('search-btn');
    expect(searchWorker).not.toHaveBeenCalled();
  });

  it('shows a localized metadata error after a failed load', async () => {
    locale = 'zh-CN';
    loadMetadata.mockResolvedValue(null);
    const loading = render();
    expect(loading.html()).toContain('正在加载永恒珠宝数据');
    expect(loading.field('search-btn').props.disabled).toBe(true);
    await Promise.resolve();
    expect(render().html()).toContain('无法加载永恒珠宝数据');
  });

  it('switches jewel type, previews the conqueror, and prevents duplicate override selections', async () => {
    const view = await mounted();
    expect(view.byId('override-trade-note')).toBeUndefined();
    view.change('conqueror-select', 'Vorana');
    expect(render().field('keystone-preview').props.children).toBeDefined();
    expect(render().html()).toContain('Black Scythe Training');
    render().change('jewel-select', 'undyingHate');
    const undying = render();
    expect(undying.field('conqueror-select').props.value).toBe('any');
    expect(undying.byId('keystone-preview')).toBeUndefined();
    expect(undying.html()).toContain('Desecrated override filters are unavailable');
    const [first, second] = listPoe2DesecratedOverrideOptions(locale, tree.version);
    undying.change('override-0', first!.id);
    expect(render().options('override-1').find(option => option.props.value === first!.id)?.props.disabled).toBe(true);
    render().change('override-1', second!.id);
    expect(render().options('override-0').find(option => option.props.value === second!.id)?.props.disabled).toBe(true);
    expect(render().field('override-require-target').props.disabled).toBe(false);
    render().change('override-require-target', true);
    expect(render().field('search-btn').props.disabled).toBe(false);
    render().change('jewel-select', 'heroicTragedy');
    expect(render().byId('override-0')).toBeUndefined();
    expect(render().field('search-btn').props.disabled).toBe(true);
  });

  it('hydrates an equipped Undying Hate unless the caller specifies an initial jewel', async () => {
    const item = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate', seed: 12345, conqueror: 'Kurgal', desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
    });
    build = equipPoe2TimelessFinderItem(build, socketNodeId, item);
    const hydrated = await mounted();
    expect(hydrated.field('jewel-select').props.value).toBe('undyingHate');
    expect(hydrated.field('conqueror-select').props.value).toBe('Kurgal');
    expect(hydrated.field('exact-seed').props.value).toBe('12345');
    const overrides = listPoe2DesecratedOverrideOptions('en', tree.version);
    expect(hydrated.field('override-0').props.value).toBe(overrides.find(option => option.nameEn === 'Spiritkeeper')?.id);
    expect(hydrated.field('override-1').props.value).toBe(overrides.find(option => option.nameEn === 'Kingslayer')?.id);

    props = { ...props, initialJewelKey: 'heroicTragedy', initialConqueror: 'Olroth', initialExactSeed: 4321 };
    const explicit = render();
    expect(explicit.field('jewel-select').props.value).toBe('heroicTragedy');
    expect(explicit.field('exact-seed').props.value).toBe('4321');
    expect(explicit.byId('override-trade-note')).toBeUndefined();
    await explicit.click('apply-seed-btn');
    expect(readSocketedJewel()).toMatchObject({ seed: 4321, conqueror: 'Olroth' });
  });

  it('runs the search with chosen notables and a weighted preset and equips the result', async () => {
    searchWorker.mockResolvedValue([match(1234)]);
    const view = await mounted();
    expect(view.html()).toContain('Add a target modifier or enter an exact seed');
    await view.click('search-btn');
    expect(searchWorker).not.toHaveBeenCalled();
    await view.click('scope-all');
    await render().click('node-filter-toggle');
    render().change(`node-checkbox-${allocatedNotableId}`, false);
    await render().click('preset-kalguur_notable35');
    expect(render().field('preset-kalguur_notable35').props['aria-pressed']).toBe(true);
    await render().click('search-btn');
    expect(searchWorker).toHaveBeenCalledWith(build, {
      jewelKey: 'heroicTragedy', conqueror: 'any', socketNodeId, scope: 'all_in_radius',
      selectedNodeIds: dataset.poe2SolverByTree!['1_0']!.sockets[String(socketNodeId)]!.candidates
        .filter(id => id !== allocatedNotableId)
        .sort((a, b) => tree.nodes[a]!.name.en.localeCompare(tree.nodes[b]!.name.en, 'en') || a - b),
      desiredMods: [{ passiveId: 'kalguur_notable35', weight: 1, minCount: 0 }], minTotalWeight: 0,
      exactSeed: undefined, desecratedOverrideNames: [], requireDesecratedOverrideOnTarget: false,
    }, 'en', expect.any(AbortSignal), 30_000);
    const result = render();
    expect(result.byId('result-1234')).toBeDefined();
    const html = result.html();
    for (const fragment of ['DPS +12.5%', 'EHP -3%', 'Life +40', 'Str +3', 'Dex -2', 'Int +4', 'View Notable Changes']) {
      expect(html).toContain(fragment);
    }
    const trade = queryFrom(result.field('trade-single-1234'));
    expect(trade.url.origin + trade.url.pathname).toBe('https://www.pathofexile.com/trade2/search/poe2');
    await result.click('equip-1234');
    expect(transformBuild).toHaveBeenCalledOnce();
    expect(readSocketedJewel()).toMatchObject({ seed: 1234, conqueror: 'Vorana' });
    expect(render().html()).toContain('Equipped seed 1234 (Vorana).');
  });

  it('renders override hits, packs Tencent Trade2 links, copies query JSON, and updates realm defaults', async () => {
    locale = 'zh-CN';
    props.initialJewelKey = 'undyingHate';
    props.initialDesecratedOverrides = ['Spiritkeeper'];
    searchWorker.mockResolvedValue(Array.from({ length: 11 }, (_, i) => match(12340 + i)));
    const view = await mounted();
    view.change('override-require-target', true);
    await render().click('search-btn');
    expect(searchWorker.mock.calls[0]?.[1]).toMatchObject({
      desiredMods: [], desecratedOverrideNames: [render().field('override-0').props.value],
      requireDesecratedOverrideOnTarget: true,
    });
    const result = render();
    const batch = queryFrom(result.field('trade-batch-btn'));
    expect(batch.url.origin + batch.url.pathname).toBe('https://poe.game.qq.com/trade2/search/poe2');
    expect(batch.url.href.length).toBeLessThanOrEqual(4600);
    expect(batch.json).toContain('explicit.stat_3418580811|');
    expect(batch.query.status.option).toBe('securable');
    expect(batch.query.stats[0].filters.length / 5).toBeLessThan(10);
    const html = result.html();
    expect(html).toContain('4600');
    expect(html).toContain('[渎灵覆盖] 旧核心天赋');
    expect(html).toContain('[已分配] · 属于目标');
    expect(html).toContain('秒伤 +12.5%');
    expect(result.byId('impact-12345')).toBeUndefined();
    await result.click('copy-json-btn');
    expect(writeText).toHaveBeenCalledWith(batch.json);
    expect(render().html()).toContain('已复制查询');
    await render().click('trade-realm-intl');
    const international = render();
    expect(international.field('trade-status').props.value).toBe('any');
    expect(renderToStaticMarkup(international.field('trade-status'))).toContain('value="online"');
    expect(renderToStaticMarkup(international.field('trade-status'))).toContain('value="any"');
    international.change('trade-league', 'standard');
    const standard = queryFrom(render().field('trade-single-12340'));
    expect(standard.url.origin + standard.url.pathname).toBe('https://www.pathofexile.com/trade2/search/poe2/Standard');
    expect(standard.query.status.option).toBe('any');
    expect(standard.query.stats[0].filters[0].value).toEqual({ min: 12340, max: 12340 });
    await render().click('trade-realm-tencent');
    const cnStatusSelect = render().field('trade-status');
    expect(cnStatusSelect.props.value).toBe('securable');
    const cnStatusHtml = renderToStaticMarkup(cnStatusSelect);
    expect(cnStatusHtml).toContain('value="securable"');
    expect(cnStatusHtml).not.toContain('value="online"');
    expect(cnStatusHtml).not.toContain('value="any"');
  });

  it('warns before replacing an equipped Historic jewel and honors the jewel limit setting', async () => {
    const otherSocket = listPoe2FinderSocketOptions(build, tree, locale).find(entry => entry.nodeId !== socketNodeId)!;
    const item = createPoe2TimelessJewelItem({ jewelKey: 'heroicTragedy', seed: 3456, conqueror: 'Vorana' });
    build = equipPoe2TimelessFinderItem(build, otherSocket.nodeId, item);
    props.initialJewelKey = 'heroicTragedy';
    props.initialConqueror = 'Medved';
    props.initialExactSeed = 4321;
    const view = await mounted();
    expect(renderToStaticMarkup(view.field('historic-conflict'))).toContain(`#${otherSocket.nodeId}`);
    build = { ...build, config: { ...build.config, rawInputs: { ...build.config?.rawInputs, ignoreJewelLimits: true } } };
    expect(render().byId('historic-conflict')).toBeUndefined();
    await render().click('apply-seed-btn');
    expect(readSocketedJewel(otherSocket.nodeId)).toMatchObject({ seed: 3456 });
    expect(readSocketedJewel()).toMatchObject({ seed: 4321, conqueror: 'Medved' });
  });

  it('rejects invalid seeds and handles timeout, retry, cancellation, and unmount', async () => {
    props.initialConqueror = 'Vorana';
    const view = await mounted();
    view.change('exact-seed', '8001');
    expect(render().field('apply-seed-btn').props.disabled).toBe(true);
    expect(render().html()).toContain('Enter a whole-number seed');
    render().change('exact-seed', '100');
    searchWorker.mockRejectedValueOnce(new TimelessTimeoutError());
    await render().click('search-btn');
    expect(render().html()).toContain('Seed search timed out.');

    let resolveCancelled!: (rows: Poe2TimelessLiveMatch[]) => void;
    searchWorker.mockReturnValueOnce(new Promise(resolve => { resolveCancelled = resolve; }));
    const pending = render().click('search-btn');
    expect(render().field('search-btn').props.disabled).toBe(true);
    const cancelledSignal = searchWorker.mock.calls[1]?.[3];
    await render().click('cancel-btn');
    expect(cancelledSignal?.aborted).toBe(true);
    expect(render().field('search-btn').props.disabled).toBe(false);
    resolveCancelled([match(100)]);
    await pending;
    expect(render().byId('result-100')).toBeUndefined();

    searchWorker.mockReturnValueOnce(new Promise(() => {}));
    void render().click('search-btn');
    const unmountedSignal = searchWorker.mock.calls[2]?.[3];
    cleanup();
    expect(unmountedSignal?.aborted).toBe(true);
  });

  it('closes the modifier dropdown on Escape before closing the dialog', async () => {
    const view = await mounted();
    view.change('mod-search', 'natural energies');
    expect(render().byId('mod-option-kalguur_notable35')).toBeDefined();
    const escape = () => {
      const dialog = elements(render().node).find(element => element.props.role === 'dialog')!;
      (dialog.props.onKeyDown as (event: { key: string; stopPropagation: () => void }) => void)(
        { key: 'Escape', stopPropagation: vi.fn() },
      );
    };
    escape();
    expect(render().byId('mod-option-kalguur_notable35')).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
    escape();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
