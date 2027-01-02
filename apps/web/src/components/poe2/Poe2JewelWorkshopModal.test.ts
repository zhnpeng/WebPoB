import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseTimelessJewel, resolveActiveSocketedJewels } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import type { Build, Locale } from '@webpob/core';
import { createEmptyBuild, findShortestPathToNode, getTreeForGame, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { localizeStatLine, POE2_TIMELESS_DESECRATED_OVERRIDES, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS, toTraditionalZh } from '@webpob/i18n';
import { createItemModFormatter, resolveCraftingItem } from '../ItemsTab';
import {
  adornedEffectLine, adornedModes, adornedSourceLine, buildTimeLostExplicitLines, buildTimeLostItem, canAddTimeLostMod, filterTimeLostMods,
  POE2_TIME_LOST_MOD_CATALOG, POE2_TIME_LOST_MODS, POE2_WORKSHOP_JEWEL_BASE_NAMES,
  POE2_WORKSHOP_JEWEL_NAMES, POE2_WORKSHOP_KEYSTONE_NAMES, Poe2JewelWorkshopModal, workshopSeedInput,
} from './Poe2JewelWorkshopModal';

const hooks = vi.hoisted(() => ({
  cursor: 0, slots: [] as unknown[], effects: [] as { run: () => void; deps: unknown[] }[],
}));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: unknown) => {
      hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value;
    }];
  },
  useMemo: (factory: () => unknown, deps?: unknown[]) => {
    const index = hooks.cursor++;
    const prev = hooks.slots[index] as { value: unknown; deps?: unknown[] } | undefined;
    if (prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((dep, i) => Object.is(dep, prev.deps![i]))) {
      return prev.value;
    }
    const value = factory();
    hooks.slots[index] = { value, deps };
    return value;
  },
  useRef: (current: unknown) => ({ current }),
  useEffect: (run: () => void, deps: unknown[]) => hooks.effects.push({ run, deps }),
}));

let build: Build;
let locale: Locale = 'en';
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: () => ({
    build, locale, transformBuild: (update: (current: Build) => Build) => { build = update(build); },
  }),
}));
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBatchInWorker: async () => {
    const output = { offence: { totalDps: 1 }, defence: { effectiveHitPool: 1 } };
    return { before: output, after: output };
  },
}));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rawDataCache = new Map<string, any>();
const readData = (file: string) => {
  if (!rawDataCache.has(file)) {
    rawDataCache.set(file, JSON.parse(readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8')));
  }
  return rawDataCache.get(file);
};
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  loadOfficialTimelessJewels: async () => readData('poe2-timeless-jewels.json'),
}));

type WorkshopElement = ReactElement<Record<string, any>>;
function workshopElements(value: unknown): WorkshopElement[] {
  if (Array.isArray(value)) return value.flatMap(workshopElements);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as WorkshopElement;
  return [element, ...workshopElements(element.props.children)];
}

async function openTimelessWorkshop(treeVersion: '1_0' | '0_5', socketNodeId: number) {
  const tree = hydrateCompactTree(readData(`poe2-tree-${treeVersion}.json`));
  registerTreeData(tree);
  build = createEmptyBuild('poe2');
  build.classId = 'Witch';
  const allocated = new Set([tree.classStartNodeIds.Witch!]);
  for (const nodeId of findShortestPathToNode(tree, allocated, socketNodeId)) allocated.add(nodeId);
  build.tree = { ...build.tree, treeVersion, allocatedNodeIds: [...allocated] };

  hooks.slots = [];
  const onOpenTimelessFinder = vi.fn();
  const render = () => {
    hooks.cursor = 0;
    hooks.effects = [];
    const elements = workshopElements(Poe2JewelWorkshopModal({ socketNodeId, onClose: vi.fn(), onOpenTimelessFinder }));
    return (id: string) => elements.find(element => element.props['data-testid'] === `poe2-workshop-${id}`);
  };
  render();
  hooks.effects.find(effect => effect.deps.length === 0)!.run();
  await Promise.resolve();
  return { render, onOpenTimelessFinder };
}

it.each([
  ['en', "Pale Sovereign's Demand", 'No Greater Affinity', 'Grants Lesser Molten Affinity', 'Equipped Fire-tagged items: 2', '10% increased Fire Damage'],
  ['zh-CN', '苍白王谕', '无高阶亲和', '赋予低阶熔火亲和', '已装备【火焰】词缀物品：2 件', '火焰伤害提高 10%'],
  ['zh-TW', '蒼白君主的號令', '無高階親和', '賦予低階熔火親和', '已裝備【火焰】詞綴物品：2 件', '增加10%火焰傷害'],
] as const)('offers searchable Affinities and displays live tier thresholds in %s', async (language, name, empty, grants, equipped, bonus) => {
  locale = language;
  try {
    const { render } = await openTimelessWorkshop('1_0', 38615);
    const kind = "Pale Sovereign's Demand";
    const old = parseItemText('Rarity: UNIQUE\n蒼白君主的號令\n寶鑽\nImplicits: 0', 'old', 'poe2')!;
    const armour = parseItemText('Rarity: RARE\nArmour\nIron Cuirass\nImplicits: 0\n{tags:fire,attack}+12% to Fire Resistance', 'armour', 'poe2')!;
    const helmet = parseItemText('Rarity: RARE\nHelmet\nIron Hat\nImplicits: 0\n{tags:fire,attack}+12% to Fire Resistance', 'helmet', 'poe2')!;
    const otherSocket = 17820;
    build = {
      ...build,
      equipped: { 'Body Armour': 'armour', Helmet: 'helmet' },
      items: { armour, helmet, old },
      tree: { ...build.tree, socketedJewels: { [otherSocket]: old.id } },
    };

    const options = (id: string) => workshopElements(render()(id)).filter(el => el.type === 'option');
    const change = (id: string, value: string) => render()(id)!.props.onChange({ target: { value } });
    expect(options('kind').find(el => el.props.value === kind)?.props.children).toBe(name);
    change('kind', kind);
    expect(render()('limit-conflict')).toBeDefined();
    expect(options('affinity-lesser')).toHaveLength(19);
    expect(options('affinity-moderate')).toHaveLength(59);
    expect(options('affinity-greater')).toHaveLength(20);
    expect(options('affinity-greater')[0]?.props).toMatchObject({ value: '', children: empty });

    for (const query of ['中階豐碑親和', '攻击的消耗效能', 'Totems have 6% increased Attack Speed']) {
      change('search', query);
      expect(options('affinity-moderate').map(el => el.props.value)).toEqual(['Moderate Marksman Affinity', 'Moderate Monument Affinity']);
      expect(options('affinity-lesser').map(el => el.props.value)).toContain('Lesser Agility Affinity');
    }
    change('affinity-moderate', 'Moderate Monument Affinity');
    change('search', 'Fire');
    expect(options('affinity-lesser').map(el => el.props.value)).toEqual(expect.arrayContaining(['Lesser Molten Affinity', 'Lesser Agility Affinity']));
    change('affinity-lesser', 'Lesser Molten Affinity');
    change('affinity-greater', 'Greater Molten Affinity');

    const breakdown = render()('affinity-breakdown')!;
    const groups = workshopElements(breakdown).filter(el => el.type === 'ol');
    const thresholds = (list: WorkshopElement) => workshopElements(list).filter(el => el.type === 'li')
      .map(el => [el.props.value, el.props['data-active']]);
    expect(groups).toHaveLength(3);
    expect(thresholds(groups[0]!)).toEqual([[1, true], [2, true], [3, false]]);
    expect(thresholds(groups[1]!)).toEqual([[1, true], [2, true], [4, false], [5, false]]);
    expect(thresholds(groups[2]!)).toHaveLength(7);
    const html = renderToStaticMarkup(breakdown);
    expect(html.replace(/<[^>]+>/g, '')).toContain(`${grants} · ${equipped}`);
    expect(html).toContain(bonus);
    const preview = render()('item-preview')!.props.children;
    expect(preview).toContain(grants);
    const formatItemMod = createItemModFormatter(getTreeForGame('poe2', '1_0'), 'poe2', locale);
    expect(formatItemMod('Grants Lesser Molten Affinity')).toBe(grants);
    if (locale !== 'en') {
      expect(html.replace(/<[^>]+>/g, '')).not.toMatch(/[A-Za-z]|\[[^\]]+\|[^\]]+\]/);
      expect(preview).not.toMatch(/[A-Za-z]/);
    }

    build = { ...build, equipped: { 'Body Armour': 'armour' } };
    const updated = workshopElements(render()('affinity-breakdown')).filter(el => el.type === 'ol');
    expect(thresholds(updated[0]!)).toEqual([[1, true], [2, false], [3, false]]);
  } finally {
    locale = 'en';
  }
});

it.each([
  ['zh-CN', 'https://poe.game.qq.com', '查找理想种子', '市集直查此种子'],
  ['en', 'https://www.pathofexile.com', 'Find Ideal Seeds', 'Search This Seed on Trade'],
  ['zh-TW', 'https://www.pathofexile.com', '搜尋理想種子', '市集直查此種子'],
] as const)('opens the Finder with the workshop parameters and links to exact Trade2 seeds in %s', async (language, origin, finderText, tradeText) => {
  locale = language;
  try {
    const socketNodeId = 38615;
    const { render, onOpenTimelessFinder } = await openTimelessWorkshop('1_0', socketNodeId);
    const jewels = [
      { name: 'Heroic Tragedy', jewelKey: 'heroicTragedy', conquerors: [['Vorana', 21], ['Medved', 22], ['Olroth', 23]] },
      { name: 'Undying Hate', jewelKey: 'undyingHate', conquerors: [['Amanamu', 24], ['Kulemak', 25], ['Kurgal', 26], ['Tecrod', 27], ['Ulaman', 28]] },
    ] as const;
    let field = render();
    const change = (id: string, value: string) => {
      field(id)!.props.onChange({ target: { value }, currentTarget: { value } });
      field = render();
    };

    for (const { name, jewelKey, conquerors } of jewels) {
      change('kind', name);
      change('seed', '123');
      const overrides = jewelKey === 'undyingHate' ? [POE2_TIMELESS_DESECRATED_OVERRIDES[0]!.en] : [];
      if (overrides.length) change('desecrated-override-1', overrides[0]!);
      for (const [conqueror, statId] of conquerors) {
        change('conqueror', conqueror);
        const finder = field('open-timeless-finder')!;
        expect(finder.props.children).toBe(finderText);
        finder.props.onClick();
        expect(onOpenTimelessFinder).toHaveBeenLastCalledWith({
          socketNodeId, jewelKey, conqueror, seed: 123, desecratedOverrides: overrides, desecratedPassiveGrants: [],
        });

        const trade = field('trade-seed-link')!;
        expect(trade.type).toBe('a');
        expect(trade.props).toMatchObject({ children: tradeText, target: '_blank', rel: 'noopener noreferrer' });
        const url = new URL(trade.props.href);
        expect(url.origin).toBe(origin);
        expect(url.pathname).toBe('/trade2/search/poe2');
        expect(JSON.parse(url.searchParams.get('q')!).query.stats[0].filters).toEqual([
          { id: `explicit.stat_3418580811|${statId}`, value: { min: 123, max: 123 }, disabled: false },
        ]);
      }
    }

    change('seed', '');
    expect(field('trade-seed-link')).toBeUndefined();
    expect(field('trade-realm-tencent')).toBeUndefined();
    expect(field('trade-realm-intl')).toBeUndefined();
    field('open-timeless-finder')!.props.onClick();
    expect(onOpenTimelessFinder).toHaveBeenLastCalledWith(expect.objectContaining({ seed: undefined }));
  } finally {
    locale = 'en';
  }
});

it.each([
  ['zh-CN', 'tencent', 'intl', '国服', '国际服'],
  ['en', 'intl', 'tencent', 'CN', 'Intl'],
  ['zh-TW', 'intl', 'tencent', '國服', '國際服'],
] as const)('defaults the Trade2 realm and switches the seed query independently of the %s locale', async (language, defaultRealm, otherRealm, cnLabel, intlLabel) => {
  locale = language;
  try {
    const { render } = await openTimelessWorkshop('1_0', 38615);
    render()('kind')!.props.onChange({ target: { value: 'Undying Hate' } });
    const expectedTrade = {
      tencent: { origin: 'https://poe.game.qq.com', status: { option: 'securable' }, name: '不朽之恨', type: '永恒珠宝' },
      intl: { origin: 'https://www.pathofexile.com', status: { option: 'any' }, name: 'Undying Hate', type: 'Timeless Jewel' },
    };
    const expectTrade = (realm: keyof typeof expectedTrade) => {
      const field = render();
      expect(field('trade-realm-tencent')!.props).toMatchObject({ type: 'button', 'aria-pressed': realm === 'tencent', children: cnLabel });
      expect(field('trade-realm-intl')!.props).toMatchObject({ type: 'button', 'aria-pressed': realm === 'intl', children: intlLabel });
      const { origin, ...query } = expectedTrade[realm];
      const url = new URL(field('trade-seed-link')!.props.href);
      expect(`${url.origin}${url.pathname}`).toBe(`${origin}/trade2/search/poe2`);
      expect(JSON.parse(url.searchParams.get('q')!).query).toMatchObject(query);
    };

    expectTrade(defaultRealm);
    render()(`trade-realm-${otherRealm}`)!.props.onClick();
    expectTrade(otherRealm);
    render()(`trade-realm-${defaultRealm}`)!.props.onClick();
    expectTrade(defaultRealm);
  } finally {
    locale = 'en';
  }
});

it.each([
  ['zh-CN', '仅限: 1 史实'],
  ['zh-TW', '僅限: 1 史實'],
] as const)('renders official conqueror names and Historic terminology in %s', async (language, limit) => {
  locale = language;
  try {
    const { render } = await openTimelessWorkshop('1_0', 38615);
    const jewels = [
      ['Heroic Tragedy', [
        ['Vorana', '沃拉娜', '沃拉娜'],
        ['Medved', '梅德维德', '梅德韋德'],
        ['Olroth', '欧罗什', '歐羅什'],
      ]],
      ['Undying Hate', [
        ['Amanamu', '阿曼娜姆', '阿姆納姆'],
        ['Kulemak', '库勒马克', '庫勒馬克'],
        ['Kurgal', '古加尔', '古加爾'],
        ['Tecrod', '特克罗', '特克羅德'],
        ['Ulaman', '乌拉曼', '烏拉曼'],
      ]],
    ] as const;
    for (const [jewel, conquerors] of jewels) {
      render()('kind')!.props.onChange({ target: { value: jewel } });
      for (const [conqueror, zh, zhTw] of conquerors) {
        render()('conqueror')!.props.onChange({ target: { value: conqueror } });
        const field = render();
        const select = field('conqueror')!;
        expect(select.props.value).toBe(conqueror);
        const option = workshopElements(select).find(element => element.type === 'option' && element.props.value === select.props.value);
        const expectedLabel = language === 'zh-TW' ? zhTw : zh;
        expect(option?.props.children).toMatch(new RegExp(`^${expectedLabel} — `));

        const preview = field('item-preview')!.props.children;
        expect.soft(preview, conqueror).toContain(expectedLabel);
        expect(preview.split('\n')).toContain(limit);
        expect(preview).not.toMatch(/[A-Za-z{}|]/);
        if (language === 'zh-TW') expect(preview).toBe(toTraditionalZh(preview));
      }
    }
  } finally {
    locale = 'en';
  }
});

it.each([['en', 'en'], ['zh-CN', 'zhCn'], ['zh-TW', 'zhTw']] as const)('offers all catalog grants and clamps the edited rolls in %s', async (language, template) => {
  locale = language;
  try {
    const { render } = await openTimelessWorkshop('1_0', 38615);
    render()('kind')!.props.onChange({ target: { value: 'Undying Hate' } });
    for (const [scope, testId, count] of [['attribute', 'attr', 5], ['small', 'small', 13]] as const) {
      const selectId = `desecrated-${testId}-grant`;
      const valueId = `desecrated-${testId}-value`;
      const grants = POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.filter(grant => grant.scope === scope);
      const options = workshopElements(render()(selectId)).filter(element => element.type === 'option' && element.props.value);
      expect(options).toHaveLength(count);
      expect(options.map(option => [option.props.value, option.props.children])).toEqual(grants.map(grant => [
        grant.id, grant[template].replace('{0}', `(${grant.min}-${grant.max})`),
      ]));
      const grant = grants[0]!;
      render()(selectId)!.props.onChange({ target: { value: grant.id } });
      let view = render();
      expect(view(valueId)!.props).toMatchObject({ value: String(grant.max), min: grant.min, max: grant.max });
      for (const [entered, clamped] of [[grant.min - 1, grant.min], [grant.max + 1, grant.max]]) {
        const event = { currentTarget: { value: String(entered) } };
        view(valueId)!.props.onChange(event);
        view = render();
        expect(view(valueId)!.props.value).toBe(String(entered));
        view(valueId)!.props.onBlur(event);
        view = render();
        expect(view(valueId)!.props.value).toBe(String(clamped));
        expect(view('item-preview')!.props.children).toContain(grant[template].replace('{0}', String(clamped)));
      }
    }
    render()('kind')!.props.onChange({ target: { value: 'Heroic Tragedy' } });
    expect(render()('desecrated-attr-grant')).toBeUndefined();
    render()('kind')!.props.onChange({ target: { value: 'Undying Hate' } });
    expect(render()('desecrated-attr-grant')!.props.value).toBe('');
    expect(render()('desecrated-small-grant')!.props.value).toBe('');
  } finally {
    locale = 'en';
  }
});

it.each([
  ['en', 'selectable variants with repeated rolls', 'out-of-range corrupted'],
  ['zh-CN', '多变体与重复词缀', '腐化或自定义词缀'],
  ['zh-TW', '多變體與重複詞綴', '腐化或自訂詞綴'],
] as const)('explains selectable-variant stash preservation accurately in %s', async (language, expectedText, forbiddenText) => {
  locale = language;
  try {
    const socketNodeId = 38615;
    const tree = hydrateCompactTree(readData('poe2-tree-1_0.json'));
    registerTreeData(tree);
    build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    const allocated = new Set([tree.classStartNodeIds.Witch!]);
    for (const nodeId of findShortestPathToNode(tree, allocated, socketNodeId)) allocated.add(nodeId);
    const jewel = parseItemText([
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
      'Selected Variant: 1', 'Has Alt Variant: true', 'Selected Alt Variant: 1', 'Allow Duplicate Variants: true',
      'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{variant:1}Conquered Small Passive Skills also grant 4% increased Armour',
      '{variant:2}{desecrated}Conquered Attribute Passive Skills also grant +5 to Tribute',
    ].join('\n'), 'imp_item_1', 'poe2')!;
    build.items = { imp_item_1: jewel };
    build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [...allocated], socketedJewels: { [socketNodeId]: 'imp_item_1' } };

    hooks.slots = [];
    const render = () => {
      hooks.cursor = 0;
      hooks.effects = [];
      const elements = workshopElements(Poe2JewelWorkshopModal({ socketNodeId, onClose: vi.fn() }));
      return (id: string) => elements.find(element => element.props['data-testid'] === `poe2-workshop-${id}`);
    };
    render();
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();

    let view = render();
    expect(view('stash-preserve-notice')).toBeUndefined();
    view('desecrated-small-value')!.props.onChange({ currentTarget: { value: '3' } });
    view = render();
    const notice = view('stash-preserve-notice')!;
    expect(notice).toBeDefined();
    expect(String(notice.props.children)).toContain(expectedText);
    expect(String(notice.props.children)).not.toContain(forbiddenText);
  } finally {
    locale = 'en';
  }
});

it('hands the clamped Workshop grants to the Finder only for Undying Hate', async () => {
  const { render, onOpenTimelessFinder } = await openTimelessWorkshop('1_0', 38615);
  render()('kind')!.props.onChange({ target: { value: 'Undying Hate' } });
  const grants = [
    ['attr', 'Conquered Attribute Passive Skills also grant +{0} to Tribute', '5'],
    ['small', 'Conquered Small Passive Skills also grant {0}% increased Armour', '4'],
  ] as const;
  for (const [scope, template] of grants) {
    const grant = POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.find(entry => entry.en === template)!;
    render()(`desecrated-${scope}-grant`)!.props.onChange({ target: { value: grant.id } });
    render()(`desecrated-${scope}-value`)!.props.onChange({ currentTarget: { value: '99' } });
  }
  render()('open-timeless-finder')!.props.onClick();
  expect(onOpenTimelessFinder).toHaveBeenLastCalledWith(expect.objectContaining({
    jewelKey: 'undyingHate',
    desecratedPassiveGrants: grants.map(([, template, value]) => template.replace('{0}', value)),
  }));
  render()('kind')!.props.onChange({ target: { value: 'Heroic Tragedy' } });
  render()('open-timeless-finder')!.props.onClick();
  expect(onOpenTimelessFinder).toHaveBeenLastCalledWith(expect.objectContaining({
    jewelKey: 'heroicTragedy', desecratedPassiveGrants: [],
  }));
});

it('offers exact seed trade on historical trees without opening an unsupported Finder', async () => {
  const { render } = await openTimelessWorkshop('0_5', 38615);
  render()('kind')!.props.onChange({ target: { value: 'Heroic Tragedy' } });
  render()('conqueror')!.props.onChange({ target: { value: 'Medved' } });
  const field = render();
  expect(field('open-timeless-finder')).toBeUndefined();
  expect(field('trade-seed-link')?.props.href).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\/poe2\?q=/);
});

it.each([true, false])('edits the Historic jewel and reports socket conflicts with ignoreJewelLimits = %s', async ignoreJewelLimits => {
  const tree = hydrateCompactTree(readData('poe2-tree-1_0.json'));
  registerTreeData(tree);
  build = createEmptyBuild('poe2');
  build.classId = 'Witch';
  build.config.rawInputs = { ignoreJewelLimits };
  const allocated = new Set([tree.classStartNodeIds.Witch!]);
  for (const socket of [17820, 38615]) {
    for (const node of findShortestPathToNode(tree, allocated, socket)) allocated.add(node);
  }
  build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [...allocated], socketedJewels: { 17820: 'abyss', 38615: 'kalguur' } };
  build.items = {
    abyss: parseItemText('Rarity: UNIQUE\nUndying Hate\nTimeless Jewel\nGlorifying the defilement of 100 souls in tribute to Amanamu', 'abyss', 'poe2')!,
    kalguur: parseItemText('Rarity: UNIQUE\nHeroic Tragedy\nTimeless Jewel\nRemembrancing 100 songworthy deeds by the line of Medved', 'kalguur', 'poe2')!,
  };

  const close = vi.fn();
  const render = () => {
    hooks.cursor = 0;
    hooks.effects = [];
    const fields = workshopElements(Poe2JewelWorkshopModal({ socketNodeId: 38615, onClose: close }));
    return (id: string) => fields.find(field => field.props['data-testid'] === `poe2-workshop-${id}`);
  };
  hooks.slots = [];
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  try {
    const initial = render();
    expect(initial('seed')?.props.value).toBe('100');
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    initial('seed')!.props.onChange({ currentTarget: { value: '101' } });

    const edited = render();
    expect(edited('seed')?.props.value).toBe('101');
    const conflict = edited('historic-conflict');
    if (ignoreJewelLimits) expect(conflict).toBeUndefined();
    else expect(conflict?.props.children).toContain('#17820');
    hooks.effects.find(effect => effect.deps[0] === build)!.run();
    await vi.advanceTimersByTimeAsync(200);

    const equip = render()('equip')!;
    expect(equip.props.children).toBe('Update socketed jewel');
    expect(equip.props.disabled).toBe(false);
    equip.props.onClick();
    expect(build.tree.socketedJewels?.[17820]).toBe(ignoreJewelLimits ? 'abyss' : undefined);
    expect(build.tree.socketedJewels?.[38615]).toBe('kalguur');
    expect(parseTimelessJewel(build.items.kalguur!, 'poe2')?.seed).toBe(101);
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('warns and evicts conflicting non-Historic jewels on 1_0 and Historic jewels on 0_5 even with ignoreJewelLimits enabled', async () => {
  const tree10 = hydrateCompactTree(readData('poe2-tree-1_0.json'));
  const tree05 = hydrateCompactTree(readData('poe2-tree-0_5.json'));
  registerTreeData(tree10);
  registerTreeData(tree05);

  // Case 1: PoE 2 1_0 The Adorned with ignoreJewelLimits: true -> must warn and evict #17820 so #38615 (60%) is active
  build = createEmptyBuild('poe2');
  build.classId = 'Witch';
  build.config.rawInputs = { ignoreJewelLimits: true };
  const alloc10 = new Set([tree10.classStartNodeIds.Witch!]);
  for (const socket of [17820, 38615]) {
    for (const node of findShortestPathToNode(tree10, alloc10, socket)) alloc10.add(node);
  }
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [...alloc10], socketedJewels: { 17820: 'ad1', 38615: 'ad2' } };
  build.items = {
    ad1: parseItemText('Rarity: UNIQUE\nThe Adorned\nDiamond\nLimited to: 1\n25% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels', 'ad1', 'poe2')!,
    ad2: parseItemText('Rarity: UNIQUE\nThe Adorned\nDiamond\nLimited to: 1\n50% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels', 'ad2', 'poe2')!,
  };

  const renderFor = (socketId: number) => {
    hooks.cursor = 0;
    hooks.effects = [];
    const fields = workshopElements(Poe2JewelWorkshopModal({ socketNodeId: socketId, onClose: vi.fn() }));
    return (id: string) => fields.find(field => field.props['data-testid'] === `poe2-workshop-${id}`);
  };
  hooks.slots = [];
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  try {
    const initial = renderFor(38615);
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    initial('adorned-effect')!.props.onChange({ target: { value: '60' } });
    const edited = renderFor(38615);
    expect(edited('limit-conflict')).toBeDefined();
    hooks.effects.find(effect => effect.deps[0] === build)!.run();
    await vi.advanceTimersByTimeAsync(200);
    renderFor(38615)('equip')!.props.onClick();
    expect(build.tree.socketedJewels?.[17820]).toBeUndefined();
    expect(build.tree.socketedJewels?.[38615]).toBe('ad2');
    const active10 = resolveActiveSocketedJewels(build, tree10, new Set(build.tree.allocatedNodeIds));
    expect(active10.map(entry => entry.nodeId)).toEqual([38615]);
    expect(active10[0]!.jewel.explicits.join('\n')).toContain('60%');

    // Case 2: Historical 0_5 tree (no solver data) Historic jewels with ignoreJewelLimits: true -> must warn and evict #7960
    build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.config.rawInputs = { ignoreJewelLimits: true };
    const alloc05 = new Set([tree05.classStartNodeIds.Witch!]);
    for (const socket of [7960, 61419]) {
      for (const node of findShortestPathToNode(tree05, alloc05, socket)) alloc05.add(node);
    }
    build.tree = { ...build.tree, treeVersion: '0_5', allocatedNodeIds: [...alloc05], socketedJewels: { 7960: 'uh05', 61419: 'ht05' } };
    build.items = {
      uh05: parseItemText('Rarity: UNIQUE\nUndying Hate\nTimeless Jewel\nGlorifying the defilement of 100 souls in tribute to Amanamu', 'uh05', 'poe2')!,
      ht05: parseItemText('Rarity: UNIQUE\nHeroic Tragedy\nTimeless Jewel\nRemembrancing 100 songworthy deeds by the line of Medved', 'ht05', 'poe2')!,
    };
    hooks.slots = [];
    const init05 = renderFor(61419);
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    init05('seed')!.props.onChange({ currentTarget: { value: '101' } });
    const edited05 = renderFor(61419);
    expect(edited05('historic-conflict')?.props.children).toContain('#7960');
    hooks.effects.find(effect => effect.deps[0] === build)!.run();
    await vi.advanceTimersByTimeAsync(200);
    renderFor(61419)('equip')!.props.onClick();
    expect(build.tree.socketedJewels?.[7960]).toBeUndefined();
    expect(build.tree.socketedJewels?.[61419]).toBe('ht05');
    expect(parseTimelessJewel(build.items.ht05!, 'poe2')?.seed).toBe(101);
    const active05 = resolveActiveSocketedJewels(build, tree05, new Set(build.tree.allocatedNodeIds));
    expect(active05.map(entry => entry.nodeId)).toEqual([61419]);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('uses the official CN Emerald base and keeps the TW base label', () => {
  expect(POE2_WORKSHOP_JEWEL_BASE_NAMES.find(entry => entry[0] === 'Emerald')).toEqual(['Emerald', '翡翠', '翠綠']);
});

it.each([
  ['Flesh Crucible', '血肉玄炉', '血肉熔爐'],
  ['Heart of the Well', '泉井之心', '深井之心'],
])('shows the official CN label for %s and retains its TW label', (en, zh, zhTw) => {
  expect(POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === en)).toEqual([en, zh, zhTw]);
});

it.each([
  ['kalguur_keystone_1', '黑镰的训练', '黑镰训练'],
  ['kalguur_keystone_2', '循证的训诫', '循环教义'],
  ['kalguur_keystone_3', '骑士信条', '骑士信条'],
  ['abyss_keystone_1', '血肉牺牲', '血肉献祭'],
  ['abyss_keystone_2', '忠诚牺牲', '忠诚献祭'],
  ['abyss_keystone_3', '心智牺牲', '心智献祭'],
  ['abyss_keystone_4', '鲜血牺牲', '鲜血献祭'],
  ['abyss_keystone_5', '视觉牺牲', '视野献祭'],
])('shows official CN timeless keystone %s without altering TW', (id, zh, oldZh) => {
  expect(POE2_WORKSHOP_KEYSTONE_NAMES[id!]).toEqual({ zh, zhTw: toTraditionalZh(oldZh!) });
});

it('allows clearing and typing 712 without clamping intermediate input', () => {
  let value = '100';
  const input = () => workshopSeedInput(value, next => { value = next; });
  for (const text of ['', '7', '71', '712']) {
    input().onChange({ currentTarget: { value: text } });
    expect(input().value).toBe(text);
  }
  input().onBlur({ currentTarget: { value } });
  expect(value).toBe('712');
});

it.each([['', '100'], ['99', '100'], ['712.5', '712'], ['8001', '8000']])('normalizes %s only on blur', (value, expected) => {
  let next = value;
  workshopSeedInput(value, text => { next = text; }).onBlur({ currentTarget: { value } });
  expect(next).toBe(expected);
});

describe('Time-Lost jewel workshop', () => {
  const roll = (id: string, value: number) => ({
    mod: POE2_TIME_LOST_MOD_CATALOG.find(mod => mod.id === id)!,
    value: String(value),
  });
  const recharge = roll('JewelRadiusEnergyShieldDelay', 6);
  const effect = roll('JewelRadiusSmallNodeEffect', 24);
  const stun = roll('JewelRadiusStunThresholdfromEnergyShield', 1);
  const shield = roll('JewelRadiusEnergyShield', 2);
  const notable = roll('JewelRadiusNotableEffectNew', 20);

  it('matches every positive radius weight and affix side in the item data, including the 1.0 additions', () => {
    type Mod = { id: string; t: string; w: Record<string, number> };
    const { mods }: { mods: Mod[] } = JSON.parse(readFileSync(new URL('../../../public/data/poe2-item-mods.json', import.meta.url), 'utf8'));
    const catalog = POE2_TIME_LOST_MOD_CATALOG;
    expect(catalog.filter(mod => mod.source === 'normal')).toHaveLength(154);
    expect(catalog.filter(mod => mod.source === 'desecrated')).toHaveLength(12);
    expect(new Set(catalog.map(mod => mod.id)).size).toBe(168);
    expect(POE2_TIME_LOST_MODS).toHaveLength(168);
    for (const [base, tags] of [
      ['Ruby', ['str']], ['Emerald', ['dex']], ['Sapphire', ['int']], ['Diamond', ['str', 'int', 'dex']],
    ] as const) {
      const expected = mods.filter(({ id, w }) => !['JewelRadiusMediumSize', 'JewelRadiusLargeSize'].includes(id)
        && (w.radius_jewel || tags.some(tag => w[`${tag}_radius_jewel`])));
      const pool = filterTimeLostMods(base);
      expect(pool.map(m => m.id + m.side).sort()).toEqual(expected.map(m => m.id + m.t).sort());
      expect(pool.slice(0, 2).map(mod => mod.id)).toEqual([effect.mod.id, notable.mod.id]);
      for (const mod of pool.slice(0, 2)) {
        expect(mod).toMatchObject({ min: 16, max: 24, defaultVal: 20, side: 'S', source: 'radius_effect' });
      }
    }
  });

  it.each(['锻造', '鍛造', 'CoW', '小型天赋效果', '效果提高', '小型天賦', 'increased Effect of Small', 'Small Passive'])(
    'finds the effect suffix first from any UI language with %s', query => {
      expect(filterTimeLostMods('Sapphire', query)[0]).toBe(effect.mod);
    });

  it('searches localized names and sources without changing the selected base', () => {
    expect(filterTimeLostMods('Sapphire', '核心天赋')[0]).toBe(notable.mod);
    expect(filterTimeLostMods('Sapphire', '能量護盾開始充能')).toContain(recharge.mod);
    expect(filterTimeLostMods('Ruby', 'Energy Shield Recharge')).not.toContain(recharge.mod);
    for (const query of ['渎灵', '瀆靈', 'Desecrated']) expect(filterTimeLostMods('Sapphire', query)).toHaveLength(12);
  });

  it('recreates the four-affix Issue #45 Sapphire and hands it to Craft over the equipped gear', () => {
    const item = buildTimeLostItem('Sapphire', 'Medium', [recharge, effect, stun]);
    expect(item).toMatchObject({ baseName: 'Time-Lost Sapphire', baseNameZh: '失落的蓝玉', rarity: 'RARE' });
    expect(item.explicits).toEqual([
      'Upgrades Radius to Medium',
      'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
      '24% increased Effect of Small Passive Skills in Radius',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
    ]);
    expect(item.rawText).toContain(['Radius: Medium', '--------', ...item.explicits].join('\n'));
    const gear = { ...item, id: 'gear', baseName: 'Iron Helm' };
    expect(resolveCraftingItem({ item }, gear)).toBe(item);
    expect(resolveCraftingItem(null, gear)).toBe(gear);
    expect(resolveCraftingItem(null)).toBeNull();
  });

  it('counts the two Large lines as one prefix and Small as zero', () => {
    const large = buildTimeLostItem('Sapphire', 'Large', [recharge, effect, stun]);
    expect(large.explicits.slice(0, 2)).toEqual(['Upgrades Radius to Large', '25% reduced Effect of Small Passive Skills in Radius']);
    expect(large.explicits).toHaveLength(5);
    const full = [recharge, shield, effect, stun];
    const small = buildTimeLostItem('Sapphire', 'Small', full);
    expect(small.explicits).toHaveLength(4);
    expect(small.rawText).not.toContain('Upgrades Radius');
    expect(POE2_TIME_LOST_MOD_CATALOG.some(mod => canAddTimeLostMod('Small', full, mod))).toBe(false);
    for (const radius of ['Large', 'Medium'] as const) {
      expect(canAddTimeLostMod(radius, [recharge], shield.mod)).toBe(false);
      expect(() => buildTimeLostItem('Sapphire', radius, full)).toThrow(RangeError);
    }
    expect(canAddTimeLostMod('Small', [effect, stun], notable.mod)).toBe(false);
    expect(canAddTimeLostMod('Small', [effect], effect.mod)).toBe(false);
    expect(() => buildTimeLostItem('Ruby', 'Small', [recharge])).toThrow(RangeError);
    expect(() => buildTimeLostItem('Ruby', 'Small', [])).toThrow(RangeError);
  });

  it('clamps integer rolls and preserves fractional desecrated rolls and their source', () => {
    expect(buildTimeLostExplicitLines('Small', [{ ...effect, value: '1' }, { ...notable, value: '25' }])).toEqual([
      '16% increased Effect of Small Passive Skills in Radius',
      '24% increased Effect of Notable Passive Skills in Radius',
    ]);
    const regen = roll('AbyssModRadiusJewelPrefixRegeneratePercentLifePerSecond', 0.13);
    expect(buildTimeLostExplicitLines('Small', [regen])).toEqual([
      '{desecrated}Notable Passive Skills in Radius also grant Regenerate 0.13% of maximum Life per second',
    ]);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('renders every modifier and upgrade in %s without raw range literals', locale => {
    for (const mod of POE2_TIME_LOST_MOD_CATALOG) {
      const lines = buildTimeLostExplicitLines('Large', [roll(mod.id, mod.max)], locale);
      expect(lines.join('')).not.toMatch(/[a-z{}|]/i);
      expect(lines.join(''), mod.id).not.toMatch(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/);
      expect(lines.at(-1)).toContain(String(mod.max));
    }
    const projLine = buildTimeLostExplicitLines('Small', [roll('JewelRadiusProjectileDamageIfMeleeHitRecently', 3)], locale)[0]!;
    const meleeLine = buildTimeLostExplicitLines('Small', [roll('JewelRadiusMeleeDamageIfProjectileHitRecently', 3)], locale)[0]!;
    for (const line of [projLine, meleeLine]) {
      expect(line).toContain('8 秒');
      expect(line).toContain('3%');
      expect(line).not.toContain('(2-3)%');
    }
  });
});

describe('The Adorned workshop modes', () => {
  it.each([
    ['uncultivated', 'Magic', 13, 127],
    ['cultivated', 'Rare', 3, 29],
  ] as const)('clamps %s effects and marks only cultivated jewels', (mode, rarity, min, max) => {
    expect(adornedModes[mode]).toMatchObject({ min, max, variant: mode === 'cultivated' ? 2 : 1 });
    for (const [input, expected] of [[0, min], [200, max]] as const) {
      const line = adornedEffectLine(input, mode);
      const item = parseItemText(['Rarity: UNIQUE', 'The Adorned', 'Diamond', 'Implicits: 0', line].join('\n'), undefined, 'poe2')!;
      expect(!!item.modLines?.[0]?.mutated).toBe(mode === 'cultivated');
      expect(item.explicits).toEqual([expected + '% increased Effect of Jewel Socket Passive Skills containing Corrupted ' + rarity + ' Jewels']);
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(item.explicits[0]!, locale, 'poe2');
        expect(localized).toContain(expected + '%');
        expect(localized).toContain(mode === 'cultivated' ? '稀有' : '魔法');
        expect(localized).not.toMatch(/[A-Za-z]|\[|\]/);
      }
    }
  });

  it('emits current ranged source lines so 75% Magic never collides with legacy midpoints', () => {
    const source = adornedSourceLine(75, 'uncultivated');
    expect(source).toBe('{range:0.5439}(13-127)% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels');
    const parsed = parseItemText(['Rarity: UNIQUE', 'The Adorned', 'Diamond', 'Implicits: 0', 'Limited to: 1', source].join('\n'), undefined, 'poe2')!;
    expect(parsed.explicits).toEqual(['75% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']);
  });
});
