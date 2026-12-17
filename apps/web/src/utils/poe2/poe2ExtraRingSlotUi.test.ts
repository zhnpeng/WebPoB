import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POE2_EXTRA_RING_SLOT,
  POE2_UNFURLED_FINGER_NODE_ID,
  PROSPEROS_BLADE_NODE_ID,
  hasExtraRingSlotUiState,
  hasPoe2ExtraRingSlotUnlock,
  type Build,
  type CalcOutput,
  type EquipmentSlotId,
  type Item,
  type Locale,
} from '@webpob/core';
import { createEmptyBuild, type CompactUniqueEntry } from '@webpob/data';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import {
  ItemsTab,
  matchesUniqueSlotFilter,
  resolveRingTargetEquipSlot,
} from '../../components/ItemsTab';
import { EquipmentPaperdoll } from '../../components/EquipmentPaperdoll';
import { GearSummaryDrawer, buildGearTradeQuery } from '../../components/GearSummaryDrawer';
import { getEffectiveEquippedItems, hasCantUseBodyArmour } from '../itemSlotRules';

const state = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'zh-CN' as Locale,
  calcReady: true,
  dataLoading: false,
  treeRevision: 0,
  addItem: vi.fn(),
  updateItem: vi.fn(),
  equipItem: vi.fn(),
  unequipSlot: vi.fn(),
  socketJewel: vi.fn(),
  toggleFlaskActive: vi.fn(),
  setBuildMeta: vi.fn(),
  switchItemSet: vi.fn(),
  addItemSet: vi.fn(),
  deleteItemSet: vi.fn(),
  openCraftingBench: vi.fn(),
  ensureSecondaryDataLoaded: vi.fn(),
}));

const catalog = vi.hoisted(() => ({ uniques: [] as CompactUniqueEntry[] }));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@webpob/data')>()),
  getUniquesForGame: () => catalog.uniques,
}));
vi.mock('../../workers/calcWorkerClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workers/calcWorkerClient')>()),
  rankUniqueUpgradesInWorker: vi.fn().mockResolvedValue([]),
  calculateBuildInWorker: vi.fn(),
  checkItemPasteInWorker: vi.fn(),
}));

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
      return [
        hooks.values[index],
        (value: unknown) => {
          const next = typeof value === 'function' ? value(hooks.values[index]) : value;
          hooks.dirty ||= !Object.is(next, hooks.values[index]);
          hooks.values[index] = next;
        },
      ];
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

function renderItemsTab(): string {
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
  return [node, ...elements((node.props.children as ReactNode) ?? null)];
}

function buttonMarkup(html: string, testId: string): string {
  const start = html.indexOf(`data-testid="${testId}"`);
  expect(start, testId).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf('</button>', start));
}

function makeRing(id: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    name: 'Whispering Band',
    nameZh: '低语之戒',
    nameZhTw: '低語之戒',
    baseName: 'Sapphire Ring',
    baseNameZh: '蓝玉戒指',
    baseNameZhTw: '藍玉戒指',
    rarity: 'RARE',
    slotType: 'Ring 1',
    quality: 0,
    implicits: ['+25% to Cold Resistance'],
    explicits: ['+60 to maximum Life', '+30% to Fire Resistance'],
    ...overrides,
  };
}

function makeRitualistBuild(allocateUnfurledFinger: boolean): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Huntress';
  build.ascendancyId = 'Ritualist';
  build.tree.allocatedNodeIds = allocateUnfurledFinger ? [POE2_UNFURLED_FINGER_NODE_ID] : [];
  return build;
}

beforeEach(() => {
  hooks.values = [];
  hooks.dependencies.clear();
  hooks.effects = [];
  hooks.dirty = false;
  state.locale = 'zh-CN';
  state.calcReady = true;
  state.dataLoading = false;
  state.build = makeRitualistBuild(false);
  state.calc = createEmptyCalcOutput(state.build);
  state.addItem.mockReset();
  state.equipItem.mockReset();
  state.unequipSlot.mockReset();
  catalog.uniques = [
    {
      en: 'Polcirkeln',
      zh: '极圈',
      zhTw: '極圈',
      b: 'Sapphire Ring',
      bz: '蓝玉戒指',
      bzTw: '藍玉戒指',
      s: 'Ring 1',
      e: ['+30% to Cold Resistance'],
    },
    {
      en: 'Ingenuity',
      zh: '独创',
      zhTw: '獨創',
      b: 'Utility Belt',
      bz: '实用腰带',
      bzTw: '實用腰帶',
      s: 'Belt',
      e: ['+20 to Strength'],
    },
  ];
});

describe('PoE 2 Ritualist Unfurled Finger (Ring 3) UI & paperdoll integration', () => {
  it('renders empty Ring 3 with localized label in paperdoll and list view when node 34785 is allocated, and hides it when unallocated & empty', () => {
    // Unallocated & empty: Ring 3 must NOT render in either paperdoll or list view
    state.locale = 'zh-CN';
    state.build = makeRitualistBuild(false);
    expect(hasPoe2ExtraRingSlotUnlock(state.build)).toBe(false);
    expect(hasExtraRingSlotUiState(state.build)).toBe(false);

    const hiddenHtml = renderItemsTab();
    expect(hiddenHtml).not.toContain('data-testid="paperdoll-slot-Ring 3"');
    expect(hiddenHtml).not.toContain('data-testid="equipment-slot-Ring 3"');

    // Allocated & empty: Ring 3 MUST render immediately in both paperdoll and list view
    hooks.values = [];
    hooks.dependencies.clear();
    state.build = makeRitualistBuild(true);
    expect(hasPoe2ExtraRingSlotUnlock(state.build)).toBe(true);
    expect(hasExtraRingSlotUiState(state.build)).toBe(true);

    const shownHtml = renderItemsTab();
    const ring3Btn = buttonMarkup(shownHtml, 'paperdoll-slot-Ring 3');
    expect(ring3Btn).toContain('戒指 3');
    expect(ring3Btn).toContain('data-icon-state="empty"');
    expect(ring3Btn).not.toContain('border-rose-500/70');
    expect(shownHtml).toContain('data-testid="equipment-slot-Ring 3"');
    expect(shownHtml).not.toContain('data-testid="equipment-slot-disabled-Ring 3"');

    // Also verify en & zh-TW labels directly on EquipmentPaperdoll
    for (const [locale, label] of [
      ['en', 'Ring 3'],
      ['zh-CN', '戒指 3'],
      ['zh-TW', '戒指 3'],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(EquipmentPaperdoll, {
          build: state.build,
          locale,
          equipmentSlots: [
            'Weapon 1',
            'Weapon 2',
            'Helmet',
            'Body Armour',
            'Gloves',
            'Boots',
            'Amulet',
            'Ring 1',
            'Ring 2',
            POE2_EXTRA_RING_SLOT,
            'Belt',
          ],
          selectedSlot: 'Weapon 1',
          selectedJewelSocketId: null,
          onSelectSlot: () => {},
        }),
      );
      const cell = buttonMarkup(html, 'paperdoll-slot-Ring 3');
      expect(cell).toContain(label);
      expect(cell).toContain('data-icon-state="empty"');
    }
  });

  it.each([
    ['zh-CN', '已禁用', '需分配「伸展的手指」天赋'],
    ['en', 'Disabled', 'Requires Unfurled Finger passive'],
    ['zh-TW', '已停用', '需配置「展露之指」天賦'],
  ] as const)(
    'shows disabled tooltip, badge, and dimmed/strikethrough item title for Ring 3 when node 34785 is unallocated with a ring equipped (%s)',
    (locale, shortDisabled, reason) => {
      state.locale = locale;
      state.build = makeRitualistBuild(false);
      const ring = makeRing('ring-3');
      state.build.items[ring.id] = ring;
      state.build.equipped[POE2_EXTRA_RING_SLOT] = ring.id;

      expect(hasPoe2ExtraRingSlotUnlock(state.build)).toBe(false);
      expect(hasExtraRingSlotUiState(state.build)).toBe(true);

      const html = renderItemsTab();
      const ring3PaperdollBtn = buttonMarkup(html, 'paperdoll-slot-Ring 3');
      expect(ring3PaperdollBtn).toContain('border-rose-500/70');
      expect(ring3PaperdollBtn).toContain(shortDisabled);
      expect(ring3PaperdollBtn).toContain(reason);

      // List view slot card shows the disabled badge and dimmed strikethrough title
      expect(html).toContain('data-testid="equipment-slot-Ring 3"');
      expect(html).toContain('data-testid="equipment-slot-disabled-Ring 3"');
      expect(html).toContain(reason);
      const listSlotStart = html.indexOf('data-testid="equipment-slot-Ring 3"');
      const listSlotSnippet = html.slice(listSlotStart, listSlotStart + 2500);
      expect(listSlotSnippet).toContain('opacity-50 line-through');
    },
  );

  it('also shows disabled badge and strikethrough in List view for locked Prospero Coin slots', () => {
    state.locale = 'en';
    state.build = makeRitualistBuild(false);
    const coin: Item = {
      id: 'coin-1',
      name: "Prospero's Coin",
      baseName: "Prospero's Coin",
      rarity: 'MAGIC',
      slotType: "Prospero's Coin 1",
      quality: 0,
      implicits: [],
      explicits: ['+10 to maximum Life'],
    };
    state.build.items[coin.id] = coin;
    state.build.equipped["Prospero's Coin 1"] = coin.id;
    expect(state.build.tree.allocatedNodeIds).not.toContain(PROSPEROS_BLADE_NODE_ID);

    const html = renderItemsTab();
    expect(html).toContain(`data-testid="equipment-slot-disabled-Prospero&#x27;s Coin 1"`);
    expect(html).toContain(`Requires Prospero&#x27;s Blade passive`);
    const slotStart = html.indexOf(`data-testid="equipment-slot-Prospero&#x27;s Coin 1"`);
    expect(html.slice(slotStart, slotStart + 2500)).toContain('opacity-50 line-through');
  });
});

describe('itemSlotRules.ts getEffectiveEquippedItems Ring 3 gating', () => {
  it('includes Ring 3 in PoE 2 only when node 34785 is allocated, while keeping PoE 1 Ring 3 included', () => {
    const ring3 = makeRing('ring-3', { explicits: ["Can't use Body armour"] });

    // PoE 2 without Unfurled Finger: Ring 3 excluded
    const poe2Locked = makeRitualistBuild(false);
    poe2Locked.items[ring3.id] = ring3;
    poe2Locked.equipped[POE2_EXTRA_RING_SLOT] = ring3.id;
    expect(getEffectiveEquippedItems(poe2Locked).map((entry) => entry.slot)).not.toContain(POE2_EXTRA_RING_SLOT);
    expect(hasCantUseBodyArmour(poe2Locked)).toBe(false);

    // PoE 2 with Unfurled Finger (34785): Ring 3 included
    const poe2Unlocked = makeRitualistBuild(true);
    poe2Unlocked.items[ring3.id] = ring3;
    poe2Unlocked.equipped[POE2_EXTRA_RING_SLOT] = ring3.id;
    expect(getEffectiveEquippedItems(poe2Unlocked).map((entry) => entry.slot)).toContain(POE2_EXTRA_RING_SLOT);
    expect(hasCantUseBodyArmour(poe2Unlocked)).toBe(true);

    // PoE 1 with Ring 3 equipped stays included (unchanged behavior)
    const poe1Build = createEmptyBuild('poe1');
    poe1Build.items[ring3.id] = ring3;
    poe1Build.equipped[POE2_EXTRA_RING_SLOT] = ring3.id;
    expect(getEffectiveEquippedItems(poe1Build).map((entry) => entry.slot)).toContain(POE2_EXTRA_RING_SLOT);
    expect(hasCantUseBodyArmour(poe1Build)).toBe(true);
  });
});

describe('ItemsTab ring targeting & unique filter compatibility for Ring 3', () => {
  it('routes rings to preferred Ring 1/2/3 slot or first empty unlocked ring slot', () => {
    const unlocked = makeRitualistBuild(true);
    const locked = makeRitualistBuild(false);

    // Respects explicit ring slot selection including Ring 3
    expect(resolveRingTargetEquipSlot(unlocked, 'Ring 1')).toBe('Ring 1');
    expect(resolveRingTargetEquipSlot(unlocked, 'Ring 2')).toBe('Ring 2');
    expect(resolveRingTargetEquipSlot(unlocked, 'Ring 3')).toBe('Ring 3');

    // When a non-ring slot is selected, picks first empty unlocked ring slot
    expect(resolveRingTargetEquipSlot(unlocked, 'Weapon 1')).toBe('Ring 1');
    unlocked.equipped['Ring 1'] = 'r1';
    expect(resolveRingTargetEquipSlot(unlocked, 'Weapon 1')).toBe('Ring 2');
    unlocked.equipped['Ring 2'] = 'r2';
    expect(resolveRingTargetEquipSlot(unlocked, 'Weapon 1')).toBe('Ring 3');
    unlocked.equipped['Ring 3'] = 'r3';
    expect(resolveRingTargetEquipSlot(unlocked, 'Weapon 1')).toBe('Ring 1');

    // Without Unfurled Finger, Ring 3 is NOT chosen automatically; falls back to Ring 1
    locked.equipped['Ring 1'] = 'r1';
    locked.equipped['Ring 2'] = 'r2';
    expect(resolveRingTargetEquipSlot(locked, 'Weapon 1')).toBe('Ring 1');
  });

  it('matches ring uniques across Ring 1 / Ring 2 / Ring 3 filters and equips selected unique into Ring 3', () => {
    expect(matchesUniqueSlotFilter('Ring 1', 'ALL')).toBe(true);
    expect(matchesUniqueSlotFilter('Ring 1', 'Ring 1')).toBe(true);
    expect(matchesUniqueSlotFilter('Ring 1', 'Ring 2')).toBe(true);
    expect(matchesUniqueSlotFilter('Ring 1', 'Ring 3')).toBe(true);
    expect(matchesUniqueSlotFilter('Ring 3', 'Ring 1')).toBe(true);
    expect(matchesUniqueSlotFilter('Belt', 'Ring 3')).toBe(false);
    expect(matchesUniqueSlotFilter('Ring 1', 'Belt')).toBe(false);

    // End-to-end check inside ItemsTab: select Ring 3 in paperdoll, click Equip on unique ring -> equips to Ring 3
    state.locale = 'en';
    state.build = makeRitualistBuild(true);
    renderItemsTab();
    const paperdollEl = elements().find((el) => el.type === EquipmentPaperdoll);
    expect(paperdollEl).toBeDefined();
    (paperdollEl!.props.onSelectSlot as (slot: EquipmentSlotId) => void)('Ring 3');
    renderItemsTab();

    // Find the Equip button for Polcirkeln in the unique browser
    const equipButton = elements().find(
      (el) =>
        el.type === 'button' &&
        typeof el.props.onClick === 'function' &&
        el.props.children === 'Equip',
    );
    expect(equipButton).toBeDefined();
    (equipButton!.props.onClick as () => void)();
    expect(state.equipItem).toHaveBeenCalledWith('Ring 3', expect.any(String));
  });
});

describe('GearSummaryDrawer Ring 3 display and trade query support', () => {
  it('shows Ring 3 when unlocked/equipped, includes its stats only when unlocked, and builds valid ring trade queries', () => {
    const ring3 = makeRing('ring-3', {
      implicits: ['+25% to Cold Resistance'],
      explicits: ['+80 to maximum Life'],
    });

    // Unlocked + equipped: Ring 3 appears in Per-Slot Overview and contributes +80 Life
    state.locale = 'zh-CN';
    state.build = makeRitualistBuild(true);
    state.build.items[ring3.id] = ring3;
    state.build.equipped[POE2_EXTRA_RING_SLOT] = ring3.id;

    const unlockedHtml = renderToStaticMarkup(
      createElement(GearSummaryDrawer, {
        open: true,
        onClose: () => {},
        selectedSlot: 'Ring 3',
        onSelectSlot: () => {},
      }),
    );
    expect(unlockedHtml).toContain('戒指 3');
    expect(unlockedHtml).toContain('低语之戒');
    expect(unlockedHtml).toContain('>80<');

    // Locked + equipped: Ring 3 stays visible with Disabled indicator and does NOT contribute +80 Life
    state.build = makeRitualistBuild(false);
    state.build.items[ring3.id] = ring3;
    state.build.equipped[POE2_EXTRA_RING_SLOT] = ring3.id;
    const lockedHtml = renderToStaticMarkup(
      createElement(GearSummaryDrawer, {
        open: true,
        onClose: () => {},
        selectedSlot: 'Ring 3',
        onSelectSlot: () => {},
      }),
    );
    expect(lockedHtml).toContain('戒指 3');
    expect(lockedHtml).toContain('已禁用');
    expect(lockedHtml).not.toContain('>80<');

    // Trade query for Ring 3 uses accessory.ring category and supports chaosRes
    const query = buildGearTradeQuery('poe2', 'Ring 3', {
      life: { enabled: true, value: 60 },
      eleRes: { enabled: true, value: 50 },
      chaosRes: { enabled: true, value: 20 },
      energyShield: { enabled: false, value: 0 },
      armour: { enabled: false, value: 0 },
      movementSpeed: { enabled: false, value: 0 },
      gemLevels: { enabled: false, value: 0 },
      dps: { enabled: false, value: 0 },
      attackSpeed: { enabled: false, value: 0 },
    });
    expect(query.query.filters.type_filters).toEqual({
      filters: { category: { option: 'accessory.ring' } },
    });
    expect(query.query.stats[0]!.filters.map((f) => f.id)).toContain('pseudo.pseudo_total_chaos_resistance');
  });
});
