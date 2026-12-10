import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Item, Locale } from '@webpob/core';
import { findSpectreCompanionEntry, POE1_SPECTRE_CATALOG, createEmptyBuild, type CompactUniqueEntry } from '@webpob/data';
import { getSlotLabel, t } from '@webpob/i18n';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { RareWorkbenchPanel } from '../../components/RareWorkbenchPanel';
import { inferItemSilhouetteCategory } from '../itemIcons';
import { localizeBreakdownSource } from '../breakdownSourceLabel';
import { ItemsTab } from '../../components/ItemsTab';
import { isPoe1WickermanActive, POE1_WICKERMAN_SLOTS, EquipmentPaperdoll } from '../../components/EquipmentPaperdoll';
import type { EquipmentPaperdollProps } from '../itemIconContract';

const state = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  treeRevision: 0,
  toggleFlaskActive: vi.fn(),
  setBuildMeta: vi.fn(),
  unequipSlot: vi.fn(),
  addItem: vi.fn(),
}));

const catalog = vi.hoisted(() => ({ uniques: [] as CompactUniqueEntry[] }));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: Object.assign(() => state, { getState: () => state }) }));
vi.mock('@webpob/calc/localItem', () => import('../../../../../packages/calc/src/localItem'));
vi.mock('@webpob/data', async (importOriginal) => ({
  ...await importOriginal<typeof import('@webpob/data')>(),
  getUniquesForGame: () => catalog.uniques,
}));
vi.mock('../../workers/calcWorkerClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../workers/calcWorkerClient')>(),
  rankUniqueUpgradesInWorker: vi.fn(),
  checkItemPasteInWorker: vi.fn(async () => ({ parsedGlobalCount: 1, output: state.calc })),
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


describe('PoE 1 Wickerman organs', () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
    it(`renders four selectable organs and a dedicated list group in ${locale}`, () => {
      setup('poe1', locale);
      state.build.tree.treeVersion = '3_30';
      let html = renderTab();
      expect(html).toContain('data-testid="poe1-wickerman-paperdoll"');
      expect(html).toContain('data-testid="items-list-wickerman-group"');
      expect(html).toContain('0/4');
      expect(html).toContain(locale === 'en' ? 'Wickerman' : locale === 'zh-CN' ? '柳条人' : '柳條人');
      for (const slot of POE1_WICKERMAN_SLOTS) {
        expect(html).toContain(getSlotLabel(locale, slot));
        expect(localizeBreakdownSource(`Item (${slot}): Synthetic Organ`, locale, 'poe1')).toContain(locale === 'en' ? slot : getSlotLabel(locale, slot));
        expect(html.match(new RegExp(`data-testid="paperdoll-slot-${slot}"`, 'g'))).toHaveLength(1);
        paperdoll().onSelectSlot(slot);
        html = renderTab();
        expect(html).toContain(locale === 'en' ? 'Viscera organ' : locale === 'zh-CN' ? '柳条人脏器' : '柳條人臟器');
        expect(elements().some(element => element.type === RareWorkbenchPanel)).toBe(false);
        const organ = item({ id: slot, name: 'Synthetic Organ', baseName: 'Synthetic Organ', slotType: slot });
        state.build = { ...state.build, items: { ...state.build.items, [slot]: organ }, equipped: { ...state.build.equipped, [slot]: slot } };
      }
      html = renderTab();
      expect(html).toContain('4/4');
      expect(html).toContain('data-testid="equipment-compare-Head"');
      expect(html).toContain('data-testid="equipment-compare-Leg"');
      click(byTestId('items-view-list'));
      html = renderTab();
      expect(html).not.toContain('poe1-wickerman-paperdoll');
      expect(html).toContain('data-testid="items-list-wickerman-group"');
      expect(html).toContain('4/4');
      for (const slot of POE1_WICKERMAN_SLOTS) expect(html).toContain(`data-testid="equipment-slot-${slot}"`);
      click(byTestId('items-view-visual'));
      expect(renderTab()).toContain('poe1-wickerman-paperdoll');
    });
  }

  it('keeps all four organs strictly hidden in PoE 2 even with imported equipment', () => {
    setup('poe2');
    state.build.tree.treeVersion = '3_30';
    state.build.equipped.Head = 'imported-organ';
    const html = renderTab();
    expect(html).not.toContain('poe1-wickerman-paperdoll');
    expect(html).not.toContain('items-list-wickerman-group');
    for (const slot of POE1_WICKERMAN_SLOTS) expect(html).not.toContain(`data-testid="paperdoll-slot-${slot}"`);
  });

  it('only activates historical PoE 1 trees when an organ is equipped, with a 3_30 default', () => {
    setup('poe1');
    state.build.tree.treeVersion = '3_29';
    expect(isPoe1WickermanActive(state.build)).toBe(false);
    expect(renderTab()).not.toContain('poe1-wickerman-paperdoll');
    state.build.equipped.Arm = 'organ';
    expect(isPoe1WickermanActive(state.build)).toBe(true);
    expect(renderTab()).toContain('poe1-wickerman-paperdoll');
    state.build.tree.treeVersion = '';
    state.build.equipped = {};
    expect(isPoe1WickermanActive(state.build)).toBe(true);
  });

  it('uses organ-specific silhouette fallbacks', () => {
    expect(POE1_WICKERMAN_SLOTS.map(slot => inferItemSilhouetteCategory(null, slot))).toEqual(['helmet', 'body', 'gloves', 'boots']);
  });

  it.each([
    ['Item Class: Viscera\nRarity: Normal\nSolar Shield\n--------\nUpper Limb\n--------\n+30 to maximum Life', 'Arm'],
    ['物品类别: 脏器\n稀 有 度: 普通\n巨型宝石灵躯干\n--------\n下肢\n--------\n+30 最大生命', 'Leg'],
    ['物品類別: 臟器\n稀有度: 普通\n巨型剝皮面容\n--------\n頭部\n--------\n+30 最大生命', 'Head'],
    ['物品類別: 臟器\n稀有度: 普通\n巨型寶石靈軀幹\n--------\n軀幹\n--------\n+30 最大生命', 'Body'],
  ] as const)('always routes pasted Viscera to its parsed organ slot (%s -> %s) regardless of selected slot', (rawClipboard, expectedOrganSlot) => {
    for (const selected of ['Head', 'Body', 'Arm', 'Leg', 'Weapon 1'] as const) {
      setup('poe1');
      state.build.tree.treeVersion = '3_30';
      state.addItem.mockClear();
      renderTab();
      paperdoll().onSelectSlot(selected);
      renderTab();
      const textarea = elements().find(element => element.type === 'textarea')!;
      (textarea.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: rawClipboard } });
      renderTab();
      const parse = elements().find(element => element.type === 'button' && element.props.children === t('en', 'items.parseAndEquip'))!;
      click(parse);
      expect(state.addItem).toHaveBeenCalledWith(
        expect.objectContaining({ slotType: expectedOrganSlot }),
        expectedOrganSlot,
      );
    }
  });

  it('finds the upstream Wicker Man spectre in all three languages', () => {
    for (const name of ['Wicker Man', '柳条人', '柳條人']) {
      const entry = findSpectreCompanionEntry('poe1', name);
      expect(entry?.id).toBe('Metadata/Monsters/WickerMan/WickerMan');
      expect(POE1_SPECTRE_CATALOG).toContain(entry);
      expect(findSpectreCompanionEntry('poe2', name)).toBeUndefined();
    }
  });
});
