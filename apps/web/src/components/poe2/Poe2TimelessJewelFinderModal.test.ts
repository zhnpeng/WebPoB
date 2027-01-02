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
import {
  createPoe2TimelessJewelItem, detectEquippedPoe2TimelessJewel, equipPoe2TimelessFinderItem, listPoe2FinderSocketOptions,
} from '../../utils/poe2/poe2TimelessFinderHelpers';
import { estimatePoe2TradeQueryComplexity } from '../../utils/poe2/poe2TimelessJewelFinder';
import { loadTreeNodeSprites, type TreeNodeSpriteManifest } from '../../utils/treeNodeSprites';
import type { Poe2TimelessLiveMatch } from '../../workers/calc.worker';
import { prewarmTimelessSearchWorker, scorePoe2TimelessModsInWorker, searchPoe2TimelessJewelsInWorker } from '../../workers/calcWorkerClient';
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
    useState<T>(initial: T | (() => T)) {
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) {
        hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      return [
        hooks.slots[index],
        (update: T | ((prev: T) => T)) => {
          hooks.slots[index] = typeof update === 'function'
            ? (update as (prev: T) => T)(hooks.slots[index] as T)
            : update;
        },
      ];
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
vi.mock('../../workers/calcWorkerClient', () => ({
  prewarmTimelessSearchWorker: vi.fn(),
  searchPoe2TimelessJewelsInWorker: vi.fn(),
  scorePoe2TimelessModsInWorker: vi.fn(),
}));
vi.mock('../../utils/treeNodeSprites', async original => ({
  ...await original<typeof import('../../utils/treeNodeSprites')>(),
  getLoadedTreeNodeSprites: () => spriteManifest,
  loadTreeNodeSprites: vi.fn(async () => spriteManifest),
}));
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: Object.assign(
    () => ({ build, locale, transformBuild, buildSessionEpoch }),
    { getState: () => ({ build, locale, transformBuild, buildSessionEpoch }) },
  ),
}));

const loadMetadata = vi.mocked(loadOfficialTimelessJewels);
const loadSprites = vi.mocked(loadTreeNodeSprites);
const searchWorker = vi.mocked(searchPoe2TimelessJewelsInWorker);
const scoreModsWorker = vi.mocked(scorePoe2TimelessModsInWorker);
const transformBuild = vi.fn((update: (value: Build) => Build) => { build = update(build); });
const writeText = vi.fn<(value: string) => Promise<void>>();
const onClose = vi.fn();
const socketNodeId = 344;
let build: Build;
let locale: Locale;
let buildSessionEpoch = 0;
let tree: PassiveTreeData;
let dataset: TimelessJewelDataset;
let spriteManifest: TreeNodeSpriteManifest;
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
  spriteManifest = fixture<TreeNodeSpriteManifest>('sprites/poe2-tree-sprites.json');
  allocatedNotableId = dataset.poe2SolverByTree!['1_0']!.sockets[String(socketNodeId)]!.candidates[0]!;
});

beforeEach(() => {
  vi.resetAllMocks();
  hooks.slots = [];
  hooks.pendingEffects = [];
  locale = 'en';
  buildSessionEpoch = 0;
  props = { socketNodeId, onClose };
  build = createEmptyBuild('poe2');
  build.classId = 'Ranger';
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [tree.classStartNodeIds[build.classId]!, allocatedNotableId];
  registerTimelessJewelData('poe2', dataset);
  loadMetadata.mockResolvedValue(dataset);
  loadSprites.mockResolvedValue(spriteManifest);
  scoreModsWorker.mockResolvedValue({});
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
    expect(prewarmTimelessSearchWorker).toHaveBeenCalledWith('poe2', '1_0', language);
    expect(scoreModsWorker).toHaveBeenCalledWith(build, expect.objectContaining({ socketNodeId }), language, expect.any(AbortSignal), 60_000);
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

  it.each([
    ['en', '80 seeds split into'],
    ['zh-CN', '共 80 颗种子'],
    ['zh-TW', '共 80 顆種子'],
  ] as const)('pages through the complete Trade2 search in %s', async (language, summary) => {
    locale = language;
    const seeds = Array.from({ length: 80 }, (_, i) => 12345 + i);
    props.initialJewelKey = 'undyingHate';
    props.initialConqueror = 'any';
    props.initialResults = seeds.map(match);
    const first = await mounted();
    expect(first.html()).toContain(summary);
    expect(first.field('trade-batch-prev').props.disabled).toBe(true);
    const firstHref = first.field('trade-batch-btn').props.href;
    const searched: number[] = [];
    for (let page = 0; page < seeds.length; page++) {
      const view = render();
      const batch = queryFrom(view.field('trade-batch-btn'));
      expect(estimatePoe2TradeQueryComplexity(batch.query)).toBeLessThanOrEqual(250);
      if (language === 'zh-CN') {
        expect(batch.url.href.length).toBeLessThanOrEqual(4600);
      } else {
        expect(estimatePoe2TradeQueryComplexity(batch.query)).toBe(235);
        expect(batch.query.stats[0].filters).toHaveLength(40);
      }
      searched.push(...batch.query.stats[0].filters.map((filter: { value: { min: number } }) => filter.value.min));
      if (view.field('trade-batch-next').props.disabled) break;
      await view.click('trade-batch-next');
    }
    expect(searched).toEqual(seeds.flatMap(seed => Array<number>(5).fill(seed)));
    const last = render();
    expect(last.field('trade-batch-btn').props.href).not.toBe(firstHref);
    await last.click('trade-batch-prev');
    expect(render().field('trade-batch-next').props.disabled).toBe(false);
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

  it('shows localized modifier stat lines and official game icons in Obsidian Black-Gold theme on presets, selected rows, and all-effects browser', async () => {
    locale = 'zh-CN';
    props.initialConqueror = 'Vorana';
    const view = await mounted();
    const modalHtml = view.html();
    // Uses Scheme A Obsidian & Champagne Gold tokens with zero leftover violet classes
    expect(modalHtml).toContain('bg-[var(--plate)]');
    expect(modalHtml).toContain('pob-panel');
    expect(modalHtml).toContain('pob-primary');
    expect(modalHtml).not.toContain('violet-');
    // Conqueror keystone preview renders its official Kalguur keystone game icon
    expect(renderToStaticMarkup(view.field('keystone-preview'))).toContain('poe2-timeless-icons.jpg');

    // Preset card visibly shows both the official game icon and localized stat effects right on the button
    const presetHtml = renderToStaticMarkup(view.field('preset-kalguur_notable35'));
    expect(presetHtml).toContain('自然精力');
    expect(presetHtml).toContain('能量护盾');
    expect(presetHtml).toContain('poe2-timeless-icons.jpg');

    // Selecting the preset shows both official icon and full localized stat effects on the selected row too
    await view.click('preset-kalguur_notable35');
    const selectedView = render();
    const selectedRowHtml = renderToStaticMarkup(selectedView.field('selected-mod-kalguur_notable35'));
    expect(selectedRowHtml).toContain('自然精力');
    expect(selectedRowHtml).toContain('能量护盾');
    expect(selectedRowHtml).toContain('poe2-timeless-icons.jpg');

    // Browse-all toggle shows all 37 Kalguur effects and lets the user pick another without closing
    await selectedView.click('browse-all-mods-btn');
    const browsing = render();
    expect(browsing.byId('mod-option-kalguur_notable1')).toBeDefined();
    await browsing.click('mod-option-kalguur_notable1');
    const afterPick = render();
    expect(afterPick.byId('selected-mod-kalguur_notable1')).toBeDefined();
    expect(afterPick.byId('mod-option-kalguur_notable1')).toBeDefined();

    // Advanced weights panel stays tucked away until expanded, then reveals weight/minCount/minScore
    expect(afterPick.byId('min-score')).toBeUndefined();
    await afterPick.click('advanced-toggle');
    const advanced = render();
    expect(advanced.byId('min-score')).toBeDefined();
    expect(advanced.byId('weight-kalguur_notable35')).toBeDefined();
    expect(advanced.byId('mincount-kalguur_notable35')).toBeDefined();
    const advancedHtml = advanced.html();
    expect(advancedHtml).toContain('最低总分（默认 0；要求总分 ≥ 该值）');
    expect(advancedHtml).not.toContain('不限制最低分');
  });

  it('hydrates an equipped Undying Hate in effects mode without hijacking full-seed search, and opens exact mode on demand or explicit seed', async () => {
    const item = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate', seed: 12345, conqueror: 'Kurgal', desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
    });
    build = equipPoe2TimelessFinderItem(build, socketNodeId, item);
    const hydrated = await mounted();
    expect(hydrated.field('mode-effects').props['aria-pressed']).toBe(true);
    expect(hydrated.field('jewel-select').props.value).toBe('undyingHate');
    expect(hydrated.field('conqueror-select').props.value).toBe('Kurgal');
    const overrides = listPoe2DesecratedOverrideOptions('en', tree.version);
    expect(hydrated.field('override-0').props.value).toBe(overrides.find(option => option.nameEn === 'Spiritkeeper')?.id);
    expect(hydrated.field('override-1').props.value).toBe(overrides.find(option => option.nameEn === 'Kingslayer')?.id);

    // Searching in effects mode scans ALL seeds (exactSeed: undefined) instead of silently locking to #12345
    searchWorker.mockResolvedValueOnce([match(9999)]);
    await hydrated.click('preset-abyss_notable_7');
    await render().click('search-btn');
    expect(searchWorker.mock.calls[0]?.[1]).toMatchObject({
      jewelKey: 'undyingHate',
      conqueror: 'Kurgal',
      exactSeed: undefined,
    });

    // Clicking "Inspect Equipped Seed" switches to exact mode with #12345 pre-filled
    await render().click('inspect-equipped-btn');
    const exactHydrated = render();
    expect(exactHydrated.field('mode-exact').props['aria-pressed']).toBe(true);
    expect(exactHydrated.field('exact-seed').props.value).toBe('12345');

    // Explicit initialExactSeed (e.g. Workshop handoff) opens directly in exact mode
    hooks.slots = [];
    props = { ...props, initialJewelKey: 'heroicTragedy', initialConqueror: 'Olroth', initialExactSeed: 4321 };
    const explicit = await mounted();
    expect(explicit.field('mode-exact').props['aria-pressed']).toBe(true);
    expect(explicit.field('jewel-select').props.value).toBe('heroicTragedy');
    expect(explicit.field('exact-seed').props.value).toBe('4321');
    expect(explicit.byId('override-trade-note')).toBeUndefined();
    await explicit.click('apply-seed-btn');
    expect(readSocketedJewel()).toMatchObject({ seed: 4321, conqueror: 'Olroth' });
  });

  it.each([
    ['zh-CN', ['稀有度: 传奇', '不朽之恨', '永恒珠宝', '赞颂以特克罗之名亵渎的 712 个灵魂'],
      ['被抑制的属性天赋技能还会提供 +5 贡品', '被抑制的小型天赋技能还会使护甲提高 4%'], '特克罗'],
    ['zh-TW', ['稀有度: 傳奇', '不朽恨意', '永恆珠寶', '贊頌以特克羅之名褻瀆的 712 個靈魂'],
      ['被征服的能力值天賦技能也會賦予+5貢禮', '被征服的小型天賦也會賦予增加4%護甲值'], '特克羅德'],
  ] as const)('previews and equips both grants from a %s paste', async (language, header, lines, conquerorLabel) => {
    locale = language;
    await mounted();
    await render().click('paste-toggle');
    render().change('paste-input', [...header, ...lines].join('\n'));
    await render().click('paste-apply');
    const pasted = render();
    expect(pasted.field('exact-seed').props.value).toBe('712');
    expect(pasted.options('conqueror-select').find(option => option.props.value === 'Tecrod')?.props.children)
      .toEqual(expect.arrayContaining([conquerorLabel]));
    const shown = elements(pasted.field('desecrated-passive-grants').props.children).map(element => element.props.children);
    expect(shown).toEqual(lines);

    searchWorker.mockResolvedValueOnce([match(712)]);
    await pasted.click('search-btn');
    await render().click('apply-seed-btn');
    const equipped = build.items[build.tree.socketedJewels![socketNodeId]!]!;
    expect(equipped.rawText).toContain('{desecrated}Conquered Attribute Passive Skills also grant +5 to Tribute');
    expect(equipped.rawText).toContain('{desecrated}Conquered Small Passive Skills also grant 4% increased Armour');
    expect(readSocketedJewel()).toMatchObject({ seed: 712, conqueror: 'Tecrod' });

    render().change('jewel-select', 'heroicTragedy');
    expect(render().byId('desecrated-passive-grants')).toBeUndefined();
    render().change('jewel-select', 'undyingHate');
    expect(render().byId('desecrated-passive-grants')).toBeUndefined();
  });

  it('runs the search with chosen notables and a weighted preset, renders matched summary pills, and equips the result', async () => {
    const heroMatch: Poe2TimelessLiveMatch = {
      ...match(1234),
      matchedCounts: { kalguur_notable35: 3 },
      totalMatchedNotables: 3,
    };
    searchWorker.mockResolvedValue([heroMatch]);
    const view = await mounted();
    expect(view.html()).toContain('Pick at least one desired notable effect below');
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
    }, 'en', expect.any(AbortSignal), 120_000);
    const result = render();
    expect(result.byId('result-1234')).toBeDefined();
    expect(renderToStaticMarkup(result.field('matched-summary-1234'))).toContain('Natural Energies');
    expect(renderToStaticMarkup(result.field('matched-summary-1234'))).toContain('×3');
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
    searchWorker.mockResolvedValue(Array.from({ length: 11 }, (_, i) => {
      const row = match(12340 + i);
      return i < 5 ? row : { ...row, impact: undefined };
    }));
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

  it('rejects invalid seeds in exact mode and handles timeout, retry, cancellation, and unmount', async () => {
    props.initialConqueror = 'Vorana';
    const view = await mounted();
    await view.click('mode-exact');
    render().change('exact-seed', '8001');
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

  it('closes the modifier dropdown on Escape before closing the dialog, and closes immediately in exact mode after Browse All was open', async () => {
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

    // Opening Browse All Effects and switching to exact mode must not swallow the first Escape press
    onClose.mockClear();
    render().change('mod-search', '');
    await render().click('browse-all-mods-btn');
    expect(render().byId('mod-option-kalguur_notable1')).toBeDefined();
    await render().click('mode-exact');
    expect(render().field('mode-exact').props['aria-pressed']).toBe(true);
    escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('preserves desecrated overrides, resets cross-socket targets, and clears incompatible effects on Inspect Equipped Seed', async () => {
    locale = 'zh-CN';
    const otherSocketId = 31683;
    const otherSocketNotable = dataset.poe2SolverByTree!['1_0']!.sockets[String(otherSocketId)]!.candidates[0]!;
    const item = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate', seed: 12345, conqueror: 'Kurgal', desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
    });
    build = equipPoe2TimelessFinderItem(build, socketNodeId, item);
    const overrides = listPoe2DesecratedOverrideOptions('zh-CN', tree.version);
    const spiritkeeperId = overrides.find(option => option.nameEn === 'Spiritkeeper')!.id;
    const kingslayerId = overrides.find(option => option.nameEn === 'Kingslayer')!.id;

    // Switch jewel to Heroic Tragedy, pick a Kalguur effect, switch to another socket and pick a foreign notable
    const view = await mounted();
    view.change('jewel-select', 'heroicTragedy');
    await render().click('preset-kalguur_notable35');
    expect(render().byId('selected-mod-kalguur_notable35')).toBeDefined();
    render().change('socket-select', String(otherSocketId));
    await render().click('node-filter-toggle');
    await render().click('scope-all');
    const foreignNotables = dataset.poe2SolverByTree!['1_0']!.sockets[String(otherSocketId)]!.candidates;
    for (const id of foreignNotables) {
      if (id !== otherSocketNotable) render().change(`node-checkbox-${id}`, false);
    }

    // Click Inspect Equipped Seed -> must restore Undying Hate, Kurgal, #344, #12345, AND both overrides
    await render().click('inspect-equipped-btn');
    const inspected = render();
    expect(inspected.field('mode-exact').props['aria-pressed']).toBe(true);
    expect(inspected.field('jewel-select').props.value).toBe('undyingHate');
    expect(inspected.field('conqueror-select').props.value).toBe('Kurgal');
    expect(inspected.field('socket-select').props.value).toBe(socketNodeId);
    expect(inspected.field('exact-seed').props.value).toBe('12345');
    expect(inspected.field('override-0').props.value).toBe(spiritkeeperId);
    expect(inspected.field('override-1').props.value).toBe(kingslayerId);

    // Search request uses socket #344 with reset scope (no stale #31683 node IDs) and both overrides
    searchWorker.mockResolvedValueOnce([match(12345)]);
    await inspected.click('search-btn');
    expect(searchWorker).toHaveBeenCalledWith(build, expect.objectContaining({
      jewelKey: 'undyingHate',
      conqueror: 'Kurgal',
      socketNodeId,
      exactSeed: 12345,
      selectedNodeIds: undefined,
      desecratedOverrideNames: [spiritkeeperId, kingslayerId],
    }), 'zh-CN', expect.any(AbortSignal), 120_000);

    // Applying exact seed preserves both Spiritkeeper and Kingslayer on the equipped jewel
    await render().click('apply-seed-btn');
    const reEquippedId = build.tree.socketedJewels?.[socketNodeId]!;
    const reEquippedRaw = build.items[reEquippedId]!.rawText ?? '';
    expect(reEquippedRaw).toContain('Spiritkeeper');
    expect(reEquippedRaw).toContain('Kingslayer');
    expect(readSocketedJewel()).toMatchObject({
      seed: 12345,
      conqueror: 'Kurgal',
    });
    expect(detectEquippedPoe2TimelessJewel(build, listPoe2FinderSocketOptions(build, tree, locale), socketNodeId)).toMatchObject({
      seed: 12345,
      conqueror: 'Kurgal',
      desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
    });

    // Returning to effects mode must not show stale incompatible Heroic Tragedy raw keys
    await render().click('mode-effects');
    const effectsView = render();
    expect(effectsView.byId('selected-mod-kalguur_notable35')).toBeUndefined();
    expect(effectsView.html()).not.toContain('kalguur_notable35');
  });

  it('supports Best DPS / Best EHP auto-ranking, scatter map view, inline steppers, jewel paste, and paginated Picked Trade2 batches', async () => {
    locale = 'zh-CN';
    scoreModsWorker.mockResolvedValue({
      kalguur_notable35: { dpsDeltaPct: 0, ehpDeltaPct: 3.4, dpsDelta: 0, ehpDelta: 1200, lifeDelta: 0 },
      kalguur_notable16: { dpsDeltaPct: 4.8, ehpDeltaPct: 0.2, dpsDelta: 18000, ehpDelta: 80, lifeDelta: 0 },
    });
    const view = await mounted();
    await Promise.resolve();
    const scoredView = render();

    // Per-notable real DPS/EHP deltas appear on preset cards
    const atkPresetHtml = renderToStaticMarkup(scoredView.field('preset-kalguur_notable16'));
    expect(atkPresetHtml).toContain('+4.8%');
    expect(atkPresetHtml).toContain('秒伤');

    // Inline −/+ stepper on preset card updates minCount and removes when stepped below 0
    await scoredView.click('preset-kalguur_notable35');
    await render().click('stepper-inc-kalguur_notable35');
    await render().click('stepper-inc-kalguur_notable35');
    expect(render().html()).toContain('至少 2 个');
    await render().click('stepper-dec-kalguur_notable35');
    expect(render().html()).toContain('至少 1 个');

    // Switching to Best DPS shows top-scored notables and invokes worker with rankBy: 'dps'
    await render().click('mode-best-dps');
    const dpsMode = render();
    expect(dpsMode.field('mode-best-dps').props['aria-pressed']).toBe(true);
    expect(dpsMode.byId('top-scored-mods')).toBeDefined();
    searchWorker.mockResolvedValueOnce([
      { ...match(5112), impact: { dpsDeltaPct: 18.4, ehpDeltaPct: 1.2, dpsDelta: 65000, ehpDelta: 500, lifeDelta: 0, strDexIntDelta: { str: 0, dex: 0, int: 0 } } },
      { ...match(5497), impact: { dpsDeltaPct: 11.2, ehpDeltaPct: 9.8, dpsDelta: 38000, ehpDelta: 4200, lifeDelta: 60, strDexIntDelta: { str: 0, dex: 0, int: 0 } } },
    ]);
    await dpsMode.click('search-btn');
    expect(searchWorker).toHaveBeenLastCalledWith(build, expect.objectContaining({
      jewelKey: 'heroicTragedy',
      rankBy: 'dps',
      desiredMods: [],
    }), 'zh-CN', expect.any(AbortSignal), 120_000);

    // Best DPS results default to scatter Map view and allow switching to List + Picking seeds for Trade2
    const mapResult = render();
    expect(mapResult.field('view-map').props['aria-pressed']).toBe(true);
    expect(mapResult.html()).toContain('poe2-timeless-scatter-chart');
    await mapResult.click('view-list');
    const listResult = render();
    await listResult.click('pick-5497');
    await render().click('trade-scope-picked');
    const pickedBatch = queryFrom(render().field('trade-batch-btn'));
    expect(pickedBatch.query.stats[0].filters.every((f: { value: { min: number; max: number } }) => f.value.min === 5497 && f.value.max === 5497)).toBe(true);

    // Paginated Trade2 batches step through all seeds when Tencent URL limit splits batches
    searchWorker.mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => match(100 + i)));
    await render().click('mode-best-ehp');
    await render().click('search-btn');
    await render().click('trade-scope-results');
    const page1 = render();
    if (page1.byId('trade-batch-next')) {
      const firstHref = String(page1.field('trade-batch-btn').props.href);
      await page1.click('trade-batch-next');
      const secondHref = String(render().field('trade-batch-btn').props.href);
      expect(secondHref).not.toBe(firstHref);
      expect(secondHref.length).toBeLessThanOrEqual(4600);
    }

    // Paste Jewel parses in-game Undying Hate text with desecrated override and switches to exact mode
    await render().click('paste-toggle');
    render().change('paste-input', [
      'Rarity: Unique',
      'Undying Hate',
      'Timeless Jewel',
      'Radius: Very Large',
      'Glorifying the defilement of 12345 souls in tribute to Kurgal',
      'Passives in radius are Conquered by the Abyssals',
      'One Conquered Notable Passive Skill becomes Spiritkeeper',
    ].join('\n'));
    await render().click('paste-apply');
    const pasted = render();
    expect(pasted.field('mode-exact').props['aria-pressed']).toBe(true);
    expect(pasted.field('jewel-select').props.value).toBe('undyingHate');
    expect(pasted.field('conqueror-select').props.value).toBe('Kurgal');
    expect(pasted.field('exact-seed').props.value).toBe('12345');
    const spiritId = listPoe2DesecratedOverrideOptions('zh-CN', tree.version).find(o => o.nameEn === 'Spiritkeeper')?.id;
    expect(pasted.field('override-0').props.value).toBe(spiritId);
  });

  it('aborts in-flight searches on jewel switch, aligns simulated conqueror with Trade2/Equip, and restores focus on Escape from Paste', async () => {
    locale = 'en';
    const view = await mounted();

    // P1-1: Start an Undying Hate exact seed 12345 search, then switch to Heroic Tragedy before it resolves.
    view.change('jewel-select', 'undyingHate');
    await render().click('mode-exact');
    render().change('exact-seed', '12345');
    let resolveStale!: (rows: Poe2TimelessLiveMatch[]) => void;
    searchWorker.mockReturnValueOnce(new Promise(resolve => { resolveStale = resolve; }));
    const pendingSearch = render().click('search-btn');
    const staleSignal = searchWorker.mock.calls[0]?.[3];
    expect(staleSignal?.aborted).toBe(false);

    render().change('jewel-select', 'heroicTragedy');
    expect(staleSignal?.aborted).toBe(true);
    resolveStale([match(12345)]);
    await pendingSearch;
    expect(() => render()).not.toThrow();
    expect(render().byId('result-12345')).toBeUndefined();

    // P1-3: When Any Conqueror search returns a resolved simulatedConqueror (Medved), Trade2 & Equip use Medved only.
    render().change('exact-seed', '100');
    searchWorker.mockResolvedValueOnce([{ ...match(100), simulatedConqueror: 'Medved' }]);
    await render().click('search-btn');
    const resolved = render();
    expect(renderToStaticMarkup(resolved.field('sim-conqueror-100'))).toContain('Medved');
    const single = queryFrom(resolved.field('trade-single-100'));
    expect(single.query.stats[0].filters).toEqual([
      { id: 'explicit.stat_3418580811|22', value: { min: 100, max: 100 }, disabled: false },
    ]);
    const batch = queryFrom(resolved.field('trade-batch-btn'));
    expect(batch.query.stats[0].filters).toEqual([
      { id: 'explicit.stat_3418580811|22', value: { min: 100, max: 100 }, disabled: false },
    ]);
    await resolved.click('equip-100');
    expect(readSocketedJewel()).toMatchObject({ seed: 100, conqueror: 'Medved' });

    // P2-3: Closing Paste panel via Escape restores focus to the paste toggle inside the dialog.
    await render().click('paste-toggle');
    const pasteToggle = render().field('paste-toggle');
    const focusSpy = vi.fn();
    (pasteToggle.props.ref as { current: { focus: () => void } | null }).current = { focus: focusSpy };
    const dialog = elements(render().node).find(element => element.props.role === 'dialog')!;
    (dialog.props.onKeyDown as (event: { key: string; stopPropagation: () => void }) => void)(
      { key: 'Escape', stopPropagation: vi.fn() },
    );
    expect(render().byId('paste-panel')).toBeUndefined();
    expect(focusSpy).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('supports Tree-docked non-blocking layout, live Canvas preview sync, click-to-locate, Canvas node toggling, and ItemsTab handoff', async () => {
    locale = 'zh-CN';
    const onPreviewChange = vi.fn();
    const onLocateNode = vi.fn();
    let registeredCanvasToggle: ((nodeId: number) => void) | null = null;
    const onRegisterCanvasNodeToggle = vi.fn((fn: ((nodeId: number) => void) | null) => {
      registeredCanvasToggle = fn;
    });

    props = {
      socketNodeId,
      dockedToTree: true,
      initialFocusNodeId: allocatedNotableId,
      onPreviewChange,
      onLocateNode,
      onRegisterCanvasNodeToggle,
      onClose,
    };

    const view = await mounted();
    const html = view.html();
    // Desktop docked shell uses non-blocking outer overlay + responsive left panel and zero retired minimap markup
    expect(html).toContain('lg:pointer-events-none');
    expect(html).toContain('lg:w-[min(440px,calc(100%-280px))] xl:w-[min(500px,calc(100%-360px))]');
    expect(html).not.toContain('poe2-timeless-minimap');
    expect(html).not.toContain('violet-');

    // Initial mount honors initialFocusNodeId with node_focus and publishes selection-mode preview
    expect(onLocateNode).toHaveBeenCalledWith(allocatedNotableId, 'node_focus');
    expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({
      socketNodeId,
      jewelKey: 'heroicTragedy',
      targetNodeIds: [allocatedNotableId],
      previewSeed: null,
    }));
    // Parent re-renders with identical inputs must NOT re-emit onPreviewChange (prevents infinite render loops)
    const previewCallsBeforeRerender = onPreviewChange.mock.calls.length;
    render();
    expect(onPreviewChange).toHaveBeenCalledTimes(previewCallsBeforeRerender);

    // Canvas node toggle callback adds/removes target notables without mutating the build
    expect(registeredCanvasToggle).toBeTypeOf('function');
    const secondNotable = dataset.poe2SolverByTree!['1_0']!.sockets[String(socketNodeId)]!.candidates[1]!;
    registeredCanvasToggle!(secondNotable);
    render();
    expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({
      targetNodeIds: [allocatedNotableId, secondNotable],
    }));

    // Switching socket triggers socket_radius framing
    const otherSocketId = 31683;
    render().change('socket-select', String(otherSocketId));
    render();
    expect(onLocateNode).toHaveBeenLastCalledWith(otherSocketId, 'socket_radius');
    render().change('socket-select', String(socketNodeId));
    render();

    // Searching publishes lossless previewSeed & matchedNodeIds, and Active Preview Bar steps/locates/equips
    searchWorker.mockResolvedValueOnce([
      { ...match(5112), simulatedConqueror: 'Vorana' },
      { ...match(5497), simulatedConqueror: 'Medved' },
    ]);
    await render().click('mode-best-dps');
    await render().click('search-btn');
    const withResults = render();
    expect(withResults.byId('active-preview-bar')).toBeDefined();
    expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({
      socketNodeId,
      previewSeed: { seed: 5112, conqueror: 'Vorana', desecratedOverrideNames: [] },
      matchedNodeIds: [allocatedNotableId],
    }));

    // Stepping to next candidate updates live preview seed & simulated conqueror
    await withResults.click('preview-next');
    const secondActive = render();
    expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({
      previewSeed: { seed: 5497, conqueror: 'Medved', desecratedOverrideNames: [] },
    }));

    // Clicking Locate chip in Active Preview Bar flies Canvas to that node
    await secondActive.click(`preview-locate-${allocatedNotableId}`);
    expect(onLocateNode).toHaveBeenLastCalledWith(allocatedNotableId, 'node_focus');

    // Clicking Locate Socket centers the Very Large radius
    await render().click('locate-socket-btn');
    expect(onLocateNode).toHaveBeenLastCalledWith(socketNodeId, 'socket_radius');

    // Unmounting clears preview and canvas toggle callback
    cleanup();
    expect(onPreviewChange).toHaveBeenLastCalledWith(null);
    expect(onRegisterCanvasNodeToggle).toHaveBeenLastCalledWith(null);

    // Non-docked ItemsTab mode renders "Dock on Tree" button and hands off current jewel/seed/focusNodeId
    hooks.slots = [];
    const onDockOnTree = vi.fn();
    props = {
      socketNodeId,
      initialJewelKey: 'undyingHate',
      initialConqueror: 'Kurgal',
      initialExactSeed: 12345,
      initialDesecratedOverrides: ['Spiritkeeper'],
      onDockOnTree,
      onClose,
    };
    const modalView = await mounted();
    expect(modalView.byId('dock-on-tree-btn')).toBeDefined();
    await modalView.click('dock-on-tree-btn');
    expect(onDockOnTree).toHaveBeenCalledWith(expect.objectContaining({
      socketNodeId,
      initialJewelKey: 'undyingHate',
      initialConqueror: 'Kurgal',
      initialExactSeed: 12345,
    }));
  });

  it.each(['undyingHate', 'heroicTragedy'] as const)('hands off and scores only grants compatible with %s', async jewelKey => {
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const grants = ['{unscalable}' + armour, 'Conquered Attribute Passive Skills also grant +5 to Tribute'];
    const onDockOnTree = vi.fn();
    props = {
      ...props, initialJewelKey: jewelKey, initialConqueror: jewelKey === 'undyingHate' ? 'Amanamu' : 'Medved',
      initialExactSeed: 100, initialDesecratedPassiveGrants: grants, onDockOnTree,
    };
    const expected = jewelKey === 'undyingHate' ? grants : undefined;
    const view = await mounted();
    if (expected) {
      const list = view.field('desecrated-passive-grants');
      expect(renderToStaticMarkup(list)).toContain(armour);
      expect(renderToStaticMarkup(list)).not.toContain('{unscalable}');
    } else {
      expect(view.byId('desecrated-passive-grants')).toBeUndefined();
    }
    expect(scoreModsWorker).toHaveBeenLastCalledWith(build, { jewelKey, socketNodeId, desecratedPassiveGrants: expected },
      locale, expect.any(AbortSignal), 60_000);
    const scoreRequests = scoreModsWorker.mock.calls.length;
    props = { ...props, initialDesecratedPassiveGrants: [...grants] };
    render();
    expect(scoreModsWorker).toHaveBeenCalledTimes(scoreRequests);
    searchWorker.mockResolvedValueOnce([match(100)]);
    await view.click('search-btn');
    expect(searchWorker).toHaveBeenLastCalledWith(build, expect.objectContaining({ jewelKey, desecratedPassiveGrants: expected }),
      locale, expect.any(AbortSignal), 120_000);
    await render().click('dock-on-tree-btn');
    const [handoff] = onDockOnTree.mock.lastCall!;
    expect(handoff.initialDesecratedPassiveGrants).toEqual(expected);
    if (expected) expect(handoff.initialDesecratedPassiveGrants).not.toBe(grants);
  });

  it.each([
    ['en', 'best_ehp', 'Complex builds may take a moment.'],
    ['zh-CN', 'best_dps', '复杂构筑可能需要多等一会儿。'],
    ['zh-TW', 'best_ehp', '複雜的配置可能需要多等一下。'],
  ] as const)('cancels background scoring and keeps Cancel available while ranking in %s', async (language, mode, message) => {
    locale = language;
    props = { ...props, initialMode: mode, initialJewelKey: 'undyingHate', initialDesecratedPassiveGrants: [
      'Conquered Attribute Passive Skills also grant +5 to Tribute',
    ] };
    scoreModsWorker.mockImplementation((_build, _options, _locale, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    searchWorker.mockImplementation((_build, _options, _locale, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const view = await mounted();
    const scoreSignal = scoreModsWorker.mock.lastCall?.[3];
    expect(scoreSignal?.aborted).toBe(false);
    expect(scoreModsWorker.mock.lastCall?.[4]).toBe(60_000);

    const search = view.click('search-btn');
    expect(scoreSignal?.aborted).toBe(true);
    expect(searchWorker.mock.lastCall?.[4]).toBe(120_000);
    const searching = render();
    expect(searching.html()).toContain(message);
    expect(searching.field('search-btn').props.disabled).toBe(true);
    expect(searching.field('cancel-btn').props.disabled).toBeUndefined();
    await searching.click('cancel-btn');
    await search;
    expect(searchWorker.mock.lastCall?.[3]?.aborted).toBe(true);
    expect(render().byId('cancel-btn')).toBeUndefined();
  });

  it('carries an explicitly empty Undying Hate grant list through docking', async () => {
    build = equipPoe2TimelessFinderItem(build, socketNodeId, createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate', conqueror: 'Amanamu', seed: 100, dataset,
      desecratedPassiveGrants: ['Conquered Attribute Passive Skills also grant +5 to Tribute'],
    }), dataset, tree);
    const onDockOnTree = vi.fn();
    props = { ...props, initialJewelKey: 'undyingHate', initialDesecratedPassiveGrants: [], onDockOnTree };
    const view = await mounted();
    expect(view.byId('desecrated-passive-grants')).toBeUndefined();
    await view.click('dock-on-tree-btn');
    expect(onDockOnTree).toHaveBeenCalledWith(expect.objectContaining({ initialDesecratedPassiveGrants: [] }));
  });

  it('transfers and restores active seed results on Items->Tree Locate, rejects ineligible Sinister Jewel Socket toggles, and disables aria-modal/Tab trap in desktop dock', async () => {
    locale = 'en';
    const onDockOnTree = vi.fn();
    props = {
      socketNodeId: 28544,
      initialJewelKey: 'heroicTragedy',
      initialConqueror: 'Vorana',
      initialExactSeed: 500,
      onDockOnTree,
      onClose,
    };
    const itemsView = await mounted();
    const seed500Match: Poe2TimelessLiveMatch = {
      ...match(500),
      notableChanges: [{
        nodeId: 8483, nodeName: 'Ruin', replacementName: "Triskelion's Light", allocated: false,
        passiveId: 'kalguur_notable12', source: 'conquered', stats: ['Empowered Attacks deal 50% increased Damage'],
      }],
    };
    searchWorker.mockResolvedValueOnce([seed500Match]);
    await itemsView.click('scope-all');
    await render().click('search-btn');
    const itemsWithResult = render();
    expect(itemsWithResult.byId('active-preview-bar')).toBeDefined();

    // P2-1: Clicking Locate on Triskelion's Light from Items modal hands off active result + focusNodeId
    await itemsWithResult.click('preview-locate-8483');
    expect(onDockOnTree).toHaveBeenCalledWith(expect.objectContaining({
      socketNodeId: 28544,
      initialMode: 'exact',
      initialScope: 'all_in_radius',
      initialExactSeed: 500,
      initialActiveSeed: 500,
      initialLastSearchMode: 'exact',
      initialResults: [seed500Match],
      focusNodeId: 8483,
    }));

    // Hydrating the Tree-docked Finder from that handoff immediately restores the active preview bar, seed #500 preview, and node focus
    const handoff = onDockOnTree.mock.calls[0]![0];
    hooks.slots = [];
    const onPreviewChange = vi.fn();
    const onLocateNode = vi.fn();
    let canvasToggle: ((nodeId: number) => void) | null = null;
    vi.stubGlobal('window', { innerWidth: 1440, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    props = {
      socketNodeId: handoff.socketNodeId,
      initialMode: handoff.initialMode,
      initialJewelKey: handoff.initialJewelKey,
      initialConqueror: handoff.initialConqueror,
      initialScope: handoff.initialScope,
      initialExactSeed: handoff.initialExactSeed,
      initialResults: handoff.initialResults,
      initialActiveSeed: handoff.initialActiveSeed,
      initialLastSearchMode: handoff.initialLastSearchMode,
      initialFocusNodeId: handoff.focusNodeId,
      dockedToTree: true,
      onPreviewChange,
      onLocateNode,
      onRegisterCanvasNodeToggle: fn => { canvasToggle = fn; },
      onClose,
    };
    const dockedView = await mounted();
    expect(dockedView.byId('active-preview-bar')).toBeDefined();
    expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({
      socketNodeId: 28544,
      previewSeed: { seed: 500, conqueror: 'Vorana', desecratedOverrideNames: [] },
    }));
    expect(onLocateNode).toHaveBeenCalledWith(8483, 'node_focus');

    // P2-4: Desktop non-blocking dock omits aria-modal and allows native Tab traversal out of the panel
    const dialog = elements(dockedView.node).find(el => el.props.role === 'dialog')!;
    expect(dialog.props['aria-modal']).toBeUndefined();
    const tabEvent = {
      key: 'Tab',
      shiftKey: true,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      currentTarget: { querySelectorAll: vi.fn(() => []) },
    };
    (dialog.props.onKeyDown as (event: typeof tabEvent) => void)(tabEvent);
    expect(tabEvent.preventDefault).not.toHaveBeenCalled();
    expect(tabEvent.currentTarget.querySelectorAll).not.toHaveBeenCalled();

    // P2-2: Switching to socket #33631 excludes Zarokh's Gift (#11184 Sinister Jewel Socket) from eligible targets
    render().change('socket-select', '33631');
    await render().click('scope-all');
    const socket33631View = render();
    const lastPreview = onPreviewChange.mock.calls.at(-1)?.[0];
    expect(lastPreview.eligibleNodeIds).not.toContain(11184);
    const eligibleCount = lastPreview.eligibleNodeIds.length;
    expect(socket33631View.html()).toContain(`(${eligibleCount}/${eligibleCount})`);
    canvasToggle!(11184);
    const afterIneligibleToggle = render();
    expect(afterIneligibleToggle.html()).toContain(`(${eligibleCount}/${eligibleCount})`);
    expect(onPreviewChange.mock.calls.at(-1)?.[0]?.targetNodeIds).not.toContain(11184);
  });

  it('filters the 60 PoE 2 jewel sockets by ID, notable inside radius, or quick filter chips, and closes socket picker on Escape', async () => {
    locale = 'zh-CN';
    const view = await mounted();
    const trigger = view.field('socket-picker-trigger');
    expect(trigger.props['aria-label']).toContain('珠宝插槽');
    expect(trigger.props['aria-controls']).toBeUndefined();

    await view.click('socket-picker-trigger');
    const opened = render();
    expect(opened.byId('socket-picker-panel')).toBeDefined();
    const listboxId = opened.field('socket-picker-trigger').props['aria-controls'];
    expect(typeof listboxId).toBe('string');
    const searchInput = opened.field('socket-search');
    expect(searchInput.props['aria-label']).toBe('搜索珠宝插槽');
    expect(searchInput.props['aria-controls']).toBe(listboxId);

    // P2 #5: Hash-prefixed numeric query "#14" matches only socket IDs containing 14, not "0/14 核心天赋"
    opened.change('socket-search', '#14');
    const hashFiltered = render();
    expect(hashFiltered.byId('socket-option-61419')).toBeDefined();
    expect(hashFiltered.byId('socket-option-31683')).toBeUndefined();

    // Search by a notable inside socket #28544's radius ("武装力量" / Armed Force #49088)
    hashFiltered.change('socket-search', '武装力量');
    const byNotable = render();
    expect(byNotable.byId('socket-option-28544')).toBeDefined();
    expect(byNotable.byId('socket-option-344')).toBeUndefined();
    expect(renderToStaticMarkup(byNotable.field('socket-option-28544'))).toContain('含：武装力量');

    // Selecting the matched socket updates value, closes the popover, and clears query
    await byNotable.click('socket-option-28544');
    const afterPick = render();
    expect(afterPick.byId('socket-picker-panel')).toBeUndefined();
    expect(afterPick.field('socket-select').props.value).toBe(28544);

    // P2 #1: Check seed #500, re-select the ALREADY active socket #28544, and confirm results/preview stay intact
    searchWorker.mockResolvedValueOnce([match(500)]);
    await afterPick.click('mode-exact');
    render().change('exact-seed', '500');
    await render().click('search-btn');
    expect(render().byId('active-preview-bar')).toBeDefined();
    await render().click('socket-picker-trigger');
    await render().click('socket-option-28544');
    const afterReselect = render();
    expect(afterReselect.byId('socket-picker-panel')).toBeUndefined();
    expect(afterReselect.byId('active-preview-bar')).toBeDefined();

    // P2 #4: Typing a query and dismissing via outside pointerdown clears the stale query before next reopen
    const docListeners = new Map<string, (event: unknown) => void>();
    vi.stubGlobal('Node', class FakeNode {});
    vi.stubGlobal('document', {
      activeElement: null,
      addEventListener: (type: string, fn: (event: unknown) => void) => { docListeners.set(type, fn); },
      removeEventListener: vi.fn(),
    });
    await afterReselect.click('socket-picker-trigger');
    render().change('socket-search', '武装力量');
    render();
    const fakeOutsideTarget = new (globalThis.Node as unknown as new () => object)();
    docListeners.get('pointerdown')?.({ target: fakeOutsideTarget });
    expect(render().byId('socket-picker-panel')).toBeUndefined();
    await render().click('socket-picker-trigger');
    expect(render().field('socket-search').props.value).toBe('');

    // P2 #3: Activate "Allocated" filter while #28544 is allocated, then unallocate all sockets -> filter reverts to All
    build = { ...build, tree: { ...build.tree, allocatedNodeIds: [...build.tree.allocatedNodeIds, 28544] } };
    await render().click('socket-filter-allocated');
    expect(render().field('socket-filter-allocated').props['aria-pressed']).toBe(true);
    build = { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 28544) } };
    const afterDealloc = render();
    expect(afterDealloc.field('socket-filter-allocated').props.disabled).toBe(true);
    expect(afterDealloc.field('socket-filter-allocated').props['aria-pressed']).toBe(false);
    expect(afterDealloc.field('socket-filter-all').props['aria-pressed']).toBe(true);
    expect(afterDealloc.byId('socket-option-28544')).toBeDefined();

    // P2 #2: Option buttons support ArrowDown/ArrowUp/Home/End, and Escape closes the socket popover BEFORE closing the Finder dialog
    const optButtons = elements(afterDealloc.node).filter(el => String(el.props['data-testid'] ?? '').startsWith('poe2-timeless-socket-option-'));
    expect(optButtons.length).toBeGreaterThan(2);
    expect(typeof optButtons[0]!.props.onKeyDown).toBe('function');
    const dlg = elements(afterDealloc.node).find(el => el.props.role === 'dialog')!;
    (dlg.props.onKeyDown as (event: { key: string; stopPropagation: () => void }) => void)(
      { key: 'Escape', stopPropagation: vi.fn() },
    );
    expect(render().byId('socket-picker-panel')).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();

    // Session replacement (buildSessionEpoch bump) clears seed #500 results, aborts in-flight worker searches, and drops late completions
    let resolveLate!: (rows: Poe2TimelessLiveMatch[]) => void;
    let capturedSignal: AbortSignal | undefined;
    searchWorker.mockImplementationOnce((_build, _opts, _loc, signal) => {
      capturedSignal = signal;
      return new Promise(resolve => { resolveLate = resolve; });
    });
    const pendingSearch = render().click('search-btn');
    expect(capturedSignal?.aborted).toBe(false);
    buildSessionEpoch += 1;
    build = { ...createEmptyBuild('poe2'), tree: { ...build.tree, allocatedNodeIds: [allocatedNotableId] } };
    const afterEpoch = render();
    expect(capturedSignal?.aborted).toBe(true);
    expect(afterEpoch.byId('active-preview-bar')).toBeUndefined();
    resolveLate([match(500)]);
    await pendingSearch;
    expect(render().byId('active-preview-bar')).toBeUndefined();
  });

  it.each([
    ['en', 'Unable to load Timeless Jewel data.', 'Retry', 'Loading Timeless Jewel data…'],
    ['zh-CN', '无法加载永恒珠宝数据。', '重新加载', '正在加载永恒珠宝数据…'],
    ['zh-TW', '無法載入永恆珠寶資料。', '重新載入', '正在載入永恆珠寶資料…'],
  ] as const)('hides disabled Search placeholder on loadError and recovers in-place via Retry in %s', async (language, errText, retryLabel, loadingLabel) => {
    locale = language;
    registerTimelessJewelData('poe2', null);
    loadMetadata.mockResolvedValueOnce(null);

    const failedView = await mounted();
    expect(failedView.byId('load-error')).toBeDefined();
    expect(failedView.byId('retry-load-btn')).toBeDefined();
    expect(renderToStaticMarkup(failedView.field('retry-load-btn'))).toContain(retryLabel);
    expect(failedView.html()).toContain(errText);
    // Misleading disabled gray Search button must be hidden while loadError is active
    expect(failedView.byId('search-btn')).toBeUndefined();

    // Clicking Retry immediately returns to loading state (with placeholder disabled Search) and re-fetches /data
    let resolveRetry!: (data: TimelessJewelDataset | null) => void;
    loadMetadata.mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }));
    await failedView.click('retry-load-btn');
    const loadingView = render();
    expect(loadingView.byId('load-error')).toBeUndefined();
    expect(loadingView.html()).toContain(loadingLabel);
    expect(loadingView.field('search-btn').props.disabled).toBe(true);
    expect(loadMetadata).toHaveBeenCalledTimes(2);
    expect(loadMetadata).toHaveBeenNthCalledWith(2, 'poe2', '/data');

    // Completing the retry populates dataset and unlocks interactive controls without closing/reloading
    registerTimelessJewelData('poe2', dataset);
    resolveRetry(dataset);
    await Promise.resolve();
    const recoveredView = render();
    expect(recoveredView.byId('load-error')).toBeUndefined();
    expect(recoveredView.byId('retry-load-btn')).toBeUndefined();
    expect(recoveredView.byId('socket-select')).toBeDefined();
    expect(recoveredView.byId('search-btn')).toBeDefined();
  });
});
