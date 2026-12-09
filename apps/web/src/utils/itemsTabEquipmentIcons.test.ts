import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Item, Locale } from '@webpob/core';
import { createEmptyBuild, type CompactUniqueEntry } from '@webpob/data';
import { uiText } from '@webpob/i18n';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { ItemsTab } from '../components/ItemsTab';
import { EquipmentPaperdoll } from '../components/EquipmentPaperdoll';
import { ItemIcon } from '../components/ItemIcon';
import { ItemSubSocketInspector } from '../components/ItemSubSocketInspector';
import { ItemCompareModal } from '../components/ItemCompareModal';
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

const catalog = vi.hoisted(() => ({ uniques: [] as CompactUniqueEntry[], presets: [] as Item[] }));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));
vi.mock('@webpob/data', async (importOriginal) => ({
  ...await importOriginal<typeof import('@webpob/data')>(),
  getUniquesForGame: () => catalog.uniques,
  getPresetItemsForGame: () => catalog.presets,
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
  catalog.presets = [item({ id: 'synthetic-preset', name: 'Synthetic Preset' })];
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
      expect(icons.find((icon) => (icon.props.item as Item)?.id === 'synthetic-preset')?.props).toMatchObject({ size: 'sm', slotHint: 'Weapon 1' });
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
