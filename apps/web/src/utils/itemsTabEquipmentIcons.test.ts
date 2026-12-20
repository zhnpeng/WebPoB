import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Item, Locale } from '@webpob/core';
import { createEmptyBuild, registerPoe2RunesData, type CompactUniqueEntry } from '@webpob/data';
import { localizeStatLine, t, uiText } from '@webpob/i18n';
import { readFileSync } from 'node:fs';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { ItemsTab } from '../components/ItemsTab';
import { EquipmentPaperdoll } from '../components/EquipmentPaperdoll';
import { ItemIcon } from '../components/ItemIcon';
import { ItemSubSocketInspector } from '../components/ItemSubSocketInspector';
import { ItemCompareModal } from '../components/ItemCompareModal';
import { Poe2RuneEditorPanel } from '../components/poe2/Poe2RuneEditorPanel';
import type { EquipmentPaperdollProps } from './itemIconContract';
import { rankUniqueUpgradesInWorker } from '../workers/calcWorkerClient';

const state = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  treeRevision: 0,
  toggleFlaskActive: vi.fn(),
  setBuildMeta: vi.fn(),
  unequipSlot: vi.fn(),
}));

const catalog = vi.hoisted(() => ({ uniques: [] as CompactUniqueEntry[] }));
vi.mock('../store/useWebPobStore', async (importOriginal) => ({
  ...await importOriginal<typeof import('../store/useWebPobStore')>(),
  useWebPobStore: () => state,
}));
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));
vi.mock('@webpob/data', async (importOriginal) => ({
  ...await importOriginal<typeof import('@webpob/data')>(),
  getUniquesForGame: () => catalog.uniques,
}));
vi.mock('../workers/calcWorkerClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../workers/calcWorkerClient')>(),
  rankUniqueUpgradesInWorker: vi.fn(),
}));

// Keep ItemsTab's state between server renders so its actual selection callbacks
// and reset effects can be exercised without adding a browser/DOM dependency.
// Descendant components still use React's real hooks and render real markup.
const hooks = vi.hoisted(() => ({
  active: false,
  cursor: 0,
  values: [] as unknown[],
  dependencies: new Map<number, readonly unknown[] | undefined>(),
  effects: [] as Array<() => unknown>,
  dirty: false,
}));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hooks.active) return actual.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.values)) {
        hooks.values[index] = typeof initial === 'function' ? initial() : initial;
      }
      return [hooks.values[index], (value: unknown) => {
        const next = typeof value === 'function' ? value(hooks.values[index]) : value;
        hooks.dirty ||= !Object.is(next, hooks.values[index]);
        hooks.values[index] = next;
      }];
    },
    useEffect: (effect: () => unknown, deps?: readonly unknown[]) => {
      if (!hooks.active) return actual.useEffect(effect as () => void, deps);
      const index = hooks.cursor++;
      const previous = hooks.dependencies.get(index);
      if (!deps || !previous || deps.some((value, i) => !Object.is(value, previous[i]))) {
        hooks.effects.push(effect);
        hooks.dependencies.set(index, deps);
      }
    },
  };
});

type Element = ReactElement<Record<string, unknown>>;
let renderedTree: ReactNode;

function Probe() {
  hooks.cursor = 0;
  hooks.active = true;
  try {
    renderedTree = ItemsTab();
    return renderedTree;
  } finally {
    hooks.active = false;
  }
}

function renderTab() {
  for (let attempt = 0; attempt < 10; attempt++) {
    hooks.dirty = false;
    const html = renderToStaticMarkup(createElement(Probe));
    hooks.effects.splice(0).forEach((effect) => effect());
    if (!hooks.dirty) return html;
  }
  throw new Error('ItemsTab state did not settle');
}

function elements(node: ReactNode = renderedTree): Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => elements(child ?? null));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode ?? null)];
}

function byTestId(id: string) {
  const node = elements().find((element) => element.props['data-testid'] === id);
  expect(node, id).toBeDefined();
  return node!;
}

function paperdoll() {
  return elements().find((element) => element.type === EquipmentPaperdoll)!
    .props as unknown as EquipmentPaperdollProps;
}

function click(node: Element) {
  (node.props.onClick as (event: { stopPropagation: () => void }) => void)({ stopPropagation: vi.fn() });
}

function item(overrides: Partial<Item>): Item {
  return {
    id: 'synthetic-weapon', name: 'Synthetic Blade', nameZh: '测试之刃', nameZhTw: '測試之刃',
    baseName: 'Rusted Sword', rarity: 'UNIQUE', slotType: 'Weapon 1',
    quality: 0, implicits: [], explicits: [], ...overrides,
  };
}

function setup(game: GameId, locale: Locale = 'en') {
  state.build = createEmptyBuild(game);
  state.locale = locale;
  const weapon = item({});
  const jewel = item({ id: 'synthetic-jewel', name: 'Synthetic Jewel', nameZh: '测试珠宝', nameZhTw: '測試珠寶', baseName: game === 'poe1' ? 'Cobalt Jewel' : 'Sapphire', slotType: 'Any' });
  const belt = item({ id: 'synthetic-belt', name: 'Synthetic Belt', baseName: 'Leather Belt', slotType: 'Belt', explicits: [game === 'poe1' ? 'Has 1 Abyssal Socket' : 'Has 1 Jewel Socket'] });
  state.build.items = { [weapon.id]: weapon, [jewel.id]: jewel, [belt.id]: belt };
  state.build.equipped = { 'Weapon 1': weapon.id, Belt: belt.id };
  const subSocket = game === 'poe1' ? 'Belt Abyssal Socket 1' : 'Belt Jewel Socket 1';
  (state.build.equipped as Record<string, string>)[subSocket] = jewel.id;
  state.build.tree.socketedJewels = { 987654: jewel.id };
  state.build.tree.allocatedNodeIds = [987654];
  state.calc = createEmptyCalcOutput(state.build);
  catalog.uniques = [{ en: 'Synthetic Unique', zh: '测试传奇', zhTw: '測試傳奇', b: 'Leather Belt', s: 'Belt', i: [], e: [] }];
  return { weapon, jewel, subSocket };
}

beforeEach(() => {
  hooks.values = [];
  hooks.dependencies.clear();
  hooks.effects = [];
  hooks.active = false;
  vi.resetAllMocks();
});

describe('ItemsTab equipment artwork integration', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} removes starter presets but retains the official database and Ctrl+C parser in %s`, (locale) => {
      setup(game, locale);
      const html = renderTab().replaceAll('&amp;', '&');
      for (const title of ['Unique & Rare Presets', '暗金 / 稀有装备预设库', '傳奇 / 稀有裝備預設庫']) {
        expect(html).not.toContain(title);
      }
      expect(html).toContain(uiText(locale, '官方传奇暗金库', 'Official Unique Database'));
      expect(html).toContain(t(locale, 'items.pasteTitle'));
      expect(html).toContain('Ctrl+C');
      expect(elements().some((element) => element.type === 'textarea')).toBe(true);
      expect(html).toContain(t(locale, 'items.parseAndEquip'));
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} shows localized quality-only jewelry and base stats in %s without changing affix selectors`, (locale) => {
      setup(game, locale);
      const quality = uiText(locale, '品质', 'Quality', '品質');
      const catalyst = locale === 'en' ? 'Quality (Lightning Modifiers): +20%' : locale === 'zh-CN' ? '品质（闪电词缀）: +20%' : '品質（閃電詞綴）: +20%';
      for (const slot of ['Ring 1', 'Amulet'] as const) {
        const jewelry = item({ id: slot, baseName: 'Synthetic Jewelry', slotType: slot, quality: 20, catalyst: "Esh's", catalystQuality: 20 });
        state.build.items[slot] = jewelry;
        state.build.equipped[slot] = slot;
        renderTab();
        paperdoll().onSelectSlot(slot);
        const html = renderTab();
        const strip = renderToStaticMarkup(byTestId('equipped-item-stats-strip'));
        expect(strip).toContain(`${quality}: +20%`);
        expect(strip).toContain(catalyst);
        expect(strip).not.toContain('space-y-0.5');
        expect(renderToStaticMarkup(byTestId('equipped-item-quality-badge'))).toContain(`${quality} +20%`);
        expect(html).not.toContain('Q0%');
        state.build.items[slot] = { ...jewelry, quality: 0 };
        renderTab();
        expect(elements().some((e) => e.props['data-testid'] === 'equipped-item-quality-badge')).toBe(false);
        expect(renderToStaticMarkup(byTestId('equipped-item-stats-strip'))).toContain(catalyst);
        state.build.items[slot] = { ...jewelry, quality: 0, catalystQuality: 0 };
        renderTab();
        expect(elements().some((e) => e.props['data-testid'] === 'equipped-item-stats-strip')).toBe(false);
      }
      state.build.items.armour = item({ id: 'armour', slotType: 'Body Armour', baseName: 'Synthetic Armour', quality: 20, localStatsPrecomputed: true, armourStats: { armour: 100, evasion: 200, energyShield: 300, ward: 40, blockChance: 25 } });
      state.build.equipped['Body Armour'] = 'armour';
      paperdoll().onSelectSlot('Body Armour');
      renderTab();
      const strip = renderToStaticMarkup(byTestId('equipped-item-stats-strip'));
      for (const [cn, en, tw, value] of [['护甲', 'Armour', '護甲', '100'], ['闪避', 'Evasion', '閃避', '200'], ['能量护盾', 'Energy Shield', '能量護盾', '300'], ['结界', 'Ward', '結界', '40'], ['格挡', 'Block', '格擋', '25%']]) {
        expect(strip).toContain(`${uiText(locale, cn!, en!, tw!)}: ${value}`);
      }
      const affixContainers = elements().filter((e) => e.type === 'div' && /border-t.*space-y-0.5.*text-(sky-300|indigo-200)/.test(String(e.props.className)));
      expect(affixContainers).toHaveLength(1); // The existing empty explicit-affix block only.
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} separates elemental and chaos weapon ranges in %s`, (locale) => {
      const { weapon } = setup(game, locale);
      state.build.items[weapon.id] = { ...weapon, localStatsPrecomputed: true, weaponStats: { physicalMin: 0, physicalMax: 0, attacksPerSecond: 1.5, critChance: 5, weaponType: 'Sword', twoHanded: false, elementalDamage: { Fire: [10, 20], Cold: [30, 40], Lightning: [1, 50], Chaos: [60, 70] } } };
      renderTab();
      const strip = renderToStaticMarkup(byTestId('equipped-item-stats-strip'));
      expect(strip).toContain(`${uiText(locale, '元素伤害', 'Elemental Damage', '元素傷害')}: 10–20, 30–40, 1–50`);
      expect(strip).toContain(`${uiText(locale, '混沌伤害', 'Chaos Damage', '混沌傷害')}: 60–70`);
      expect(strip).not.toContain(`${uiText(locale, '物理伤害', 'Physical Damage', '物理傷害')}:`);
      expect(strip).toContain(`${uiText(locale, '暴击率', 'Critical Hit', '暴擊率')}: 5%`);
      expect(strip).toContain(`${uiText(locale, '攻速', 'APS', '攻速')}: 1.5`);
    });
  }

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders CJK Perfect Iron socket and bonded-only effects in %s', (locale) => {
    setup('poe2', locale);
    registerPoe2RunesData(JSON.parse(readFileSync(new URL('../../public/data/poe2-runes.json', import.meta.url), 'utf8')));
    const body = item({ slotType: 'Body Armour', baseName: 'Synthetic Armour', runes: ['完美钢铁符文', '完美鋼鐵符文'], sockets: 'S S' });
    const html = renderToStaticMarkup(createElement(Poe2RuneEditorPanel, { slot: 'Body Armour', item: body }));
    expect(html).toContain(locale === 'en' ? 'Perfect Iron Rune' : locale === 'zh-CN' ? '完美钢铁符文' : '完美鋼鐵符文');
    expect(html).toContain(localizeStatLine('20% increased Armour, Evasion and Energy Shield', locale));
    for (const line of ['+20 to maximum Life', '+20 to maximum Mana']) {
      expect(html).toContain(`${uiText(locale, '羁绊', 'Bonded', '羈絆')}: ${localizeStatLine(line, locale)}`);
    }
    expect(html).not.toContain(uiText(locale, '该槽位无直接词缀效果', 'No direct stat effect for this slot'));
    const wand = item({ baseName: 'Wand', runes: ['Adept Rune'], sockets: 'S' });
    const bondedOnly = renderToStaticMarkup(createElement(Poe2RuneEditorPanel, { slot: 'Weapon 1', item: wand }));
    expect(bondedOnly).toContain(`${uiText(locale, '羁绊', 'Bonded', '羈絆')}:`);
    expect(bondedOnly).not.toContain(uiText(locale, '该槽位无直接词缀效果', 'No direct stat effect for this slot'));
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('shows bonded modifiers in rune picker candidates in %s', (locale) => {
    setup('poe2', locale);
    registerPoe2RunesData(JSON.parse(readFileSync(new URL('../../public/data/poe2-runes.json', import.meta.url), 'utf8')));
    const wand = item({ baseName: 'Wand', sockets: 'S' });
    function RuneProbe() {
      hooks.cursor = 0;
      hooks.active = true;
      try {
        renderedTree = Poe2RuneEditorPanel({ slot: 'Weapon 1', item: wand });
        return renderedTree;
      } finally {
        hooks.active = false;
      }
    }
    const renderPanel = () => {
      const html = renderToStaticMarkup(createElement(RuneProbe));
      hooks.effects.splice(0).forEach((effect) => effect());
      return html;
    };
    renderPanel();
    click(byTestId('poe2-rune-add-btn'));
    renderPanel();
    const candidate = renderToStaticMarkup(byTestId('poe2-rune-option-Adept Rune'));
    expect(candidate).toContain(`${uiText(locale, '羁绊', 'Bonded', '羈絆')}:`);
    (byTestId('poe2-rune-search').props.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'Perfect Iron' } });
    renderPanel();
    const perfect = renderToStaticMarkup(byTestId('poe2-rune-option-Perfect Iron Rune'));
    expect(perfect).toContain(localizeStatLine('60% increased Spell Damage', locale));
    expect(perfect).toContain(`${uiText(locale, '羁绊', 'Bonded', '羈絆')}:`);
  });

  for (const game of ['poe1', 'poe2'] as const) {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} renders paperdoll and all item surfaces in %s`, (locale) => {
      const { weapon, jewel, subSocket } = setup(game, locale);
      const html = renderTab();
      expect(html).toContain('data-testid="equipment-paperdoll"');
      expect(html).toContain('data-testid="paperdoll-slot-Weapon 1"');
      expect(html).toContain(`data-testid="paperdoll-slot-${game === 'poe1' ? 'Flask 5' : 'Charm 1'}"`);
      expect(html).not.toContain(`data-testid="paperdoll-slot-${game === 'poe1' ? 'Charm 1' : 'Flask 5'}"`);
      for (const [id, expectedSize] of [
        ['equipment-slot-Weapon 1', 32], ['equipment-slot-Helmet', 32],
        [`sub-socket-row-${subSocket}`, 24], ['jewel-socket-row-987654', 24],
      ] as const) {
        const row = renderToStaticMarkup(byTestId(id));
        expect(row).toContain('data-testid="item-icon"');
        expect(row).toContain(`width:${expectedSize}px;height:${expectedSize}px`);
        expect(row).toContain('aria-hidden="true"');
        expect(row).toContain('min-w-0');
      }
      expect(html).toContain('width:48px;height:64px');
      expect(html).toContain(locale === 'en' ? weapon.name : locale === 'zh-CN' ? weapon.nameZh! : weapon.nameZhTw!);
      const icons = elements().filter((element) => element.type === ItemIcon);
      expect(icons.every((icon) => icon.props.game === game && icon.props.decorative === true)).toBe(true);
      expect(icons.find((icon) => (icon.props.item as Item)?.name === 'Synthetic Unique')?.props).toMatchObject({ size: 'sm', slotHint: 'Belt' });
      expect(html).toContain(locale === 'en' ? 'Synthetic Unique' : locale === 'zh-CN' ? '测试传奇' : '測試傳奇');
      expect(paperdoll().jewelEntries).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: 987654, item: jewel })]));
      expect(byTestId('equipment-compare-Weapon 1')).toBeDefined();
      expect(byTestId('items-workspace-split')).toBeDefined();

      paperdoll().onSelectJewelSocket!(987654);
      const jewelHtml = renderTab();
      expect(jewelHtml).toContain('width:44px;height:44px');
      expect(paperdoll().selectedJewelSocketId).toBe(987654);
      expect(jewelHtml).not.toContain('width:48px;height:64px');
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} renders advisor recommendation artwork in %s`, async (locale) => {
      const { weapon } = setup(game, locale);
      const recommendation = { ...catalog.uniques[0]!, en: 'Synthetic Recommendation', zh: '推荐传奇', zhTw: '推薦傳奇', s: 'Weapon 1' as const };
      vi.mocked(rankUniqueUpgradesInWorker).mockResolvedValueOnce([{
        unique: recommendation, item: weapon, dpsDelta: 100, dpsDeltaPct: 10,
        ehpDelta: 0, ehpDeltaPct: 0, lifeDelta: 0, esDelta: 0,
      }]);
      renderTab();
      const buttonLabel = uiText(locale, '计算最优暗金', 'Rank Best Uniques');
      click(elements().find((element) => element.type === 'button' && element.props.children === buttonLabel)!);
      renderTab();
      await Promise.resolve();
      const html = renderTab();
      const icon = elements().find((element) => element.type === ItemIcon && (element.props.item as Item)?.name === recommendation.en);
      expect(icon?.props).toMatchObject({ game, slotHint: 'Weapon 1', size: 'sm', decorative: true });
      expect(html).toContain(locale === 'en' ? recommendation.en : locale === 'zh-CN' ? recommendation.zh : recommendation.zhTw);
    });
  }

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('keeps nested PoE 1 cluster socket thumbnails and depth in %s', (locale) => {
    setup('poe1', locale);
    const cluster = item({ id: 'synthetic-cluster', name: 'Synthetic Cluster', baseName: 'Medium Cluster Jewel', slotType: 'Any' });
    state.build.items[cluster.id] = cluster;
    state.build.tree.socketedJewels![6910] = cluster.id;
    renderTab();
    const row = byTestId('jewel-socket-row-6910');
    expect(renderToStaticMarkup(row)).toContain('data-testid="item-icon"');
    expect(elements(row).find((element) => element.type === ItemIcon)?.props).toMatchObject({ item: cluster, slotHint: 'Jewel', size: 'xs' });
    expect(paperdoll().jewelEntries).toContainEqual(expect.objectContaining({ nodeId: 6910, depth: 1, item: cluster }));
  });

  it('routes paperdoll selections, sub-sockets, comparison, flasks and weapon sets through existing handlers', () => {
    const { subSocket } = setup('poe2');
    renderTab();
    click(byTestId(`sub-socket-row-${subSocket}`));
    renderTab();
    expect(elements().some((element) => element.type === ItemSubSocketInspector)).toBe(true);
    paperdoll().onSelectJewelSocket!(987654);
    renderTab();
    expect(elements().some((element) => element.type === ItemSubSocketInspector)).toBe(false);
    paperdoll().onSelectSlot('Weapon 1');
    renderTab();
    expect(paperdoll().selectedJewelSocketId).toBeNull();
    expect(paperdoll().selectedSlot).toBe('Weapon 1');
    paperdoll().onToggleFlaskActive!('Flask 1');
    paperdoll().onSwitchWeaponSet!(2);
    expect(state.toggleFlaskActive).toHaveBeenCalledWith('Flask 1');
    expect(state.setBuildMeta).toHaveBeenCalledWith({ activeWeaponSet: 2 });
    click(byTestId('equipment-compare-Weapon 1'));
    renderTab();
    expect(elements().find((element) => element.type === ItemCompareModal)?.props).toMatchObject({ open: true, slot: 'Weapon 1' });
  });

  it.each([
    ['poe2', 'Charm 1', 'poe1'], ['poe1', 'Flask 5', 'poe2'],
  ] as const)('resets the unavailable %s slot %s when switching to %s', (from, slot, to) => {
    setup(from);
    renderTab();
    paperdoll().onSelectSlot(slot);
    renderTab();
    expect(paperdoll().selectedSlot).toBe(slot);
    paperdoll().onSelectJewelSocket!(987654);
    renderTab();
    setup(to);
    const html = renderTab();
    expect(paperdoll().selectedSlot).toBe('Weapon 1');
    expect(paperdoll().selectedJewelSocketId).toBeNull();
    expect(html).toContain('width:48px;height:64px');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('passes the localized disabled body armour reason in %s', (locale) => {
    setup('poe1', locale);
    state.build.items.helmet = item({ id: 'helmet', name: 'The Bringer of Rain', slotType: 'Helmet', explicits: ["Can't use Body armour"] });
    state.build.equipped.Helmet = 'helmet';
    renderTab();
    expect(paperdoll().disabledSlots?.['Body Armour']).toBe(locale === 'en' ? 'Disabled by Bringer of Rain' : locale === 'zh-CN' ? '祭礼之雨已禁用' : '祭禮之雨已禁用');
  });
});
