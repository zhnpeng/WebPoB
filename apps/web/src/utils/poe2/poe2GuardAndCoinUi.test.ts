import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasProsperosBladeUnlock, hasProsperosCoinsUiState, type Build, type BuildConfig, type CalcOutput, type Locale } from '@webpob/core';
import { createEmptyBuild, type BaseItemStatsEntry } from '@webpob/data';
import { ConfigTab } from '../../components/ConfigTab';
import { SidebarStats } from '../../components/SidebarStats';
import { analyzeConfigRelevance } from '../configRelevance';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { buildCraftedRareItem, getBaseAffixSlotLimits, getDefaultSlotsForBase, isCatalystSlot, loadEquippedItemIntoWorkbench, type ActiveWorkbenchAffix } from '../rareWorkbench';
import { candidateFitsSlot } from '../tradeCandidate';
import { hasCantUseBodyArmour } from '../itemSlotRules';

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  calcReady: false,
  dataLoading: false,
  treeRevision: 0,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));
const inspect = vi.hoisted(() => vi.fn());
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('../../components/BuildInspector', () => ({ useBuildInspector: () => inspect }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));
vi.mock('../../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));

// Preserve only the probed component's local state between SSR passes so its real
// Show All, search and input callbacks can be exercised without a browser.
const hooks = vi.hoisted(() => ({ active: false, cursor: 0, values: [] as unknown[] }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  return { ...actual, useState: (initial: unknown) => {
    if (!hooks.active) return actual.useState(initial);
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }];
  } };
});

type Element = ReactElement<Record<string, unknown>>;
let rendered: ReactNode;
function render(component: typeof ConfigTab | typeof SidebarStats = ConfigTab): string {
  function Probe() {
    hooks.cursor = 0;
    hooks.active = true;
    try { rendered = component(); return rendered; }
    finally { hooks.active = false; }
  }
  return renderToStaticMarkup(createElement(Probe));
}
function elements(node: ReactNode = rendered): Element[] {
  if (Array.isArray(node)) return node.flatMap(child => elements(child));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode ?? null)];
}
function byId(id: string): Element {
  const element = elements().find(node => node.props['data-testid'] === id);
  expect(element, id).toBeDefined();
  return element!;
}
function change(value: string) {
  (byId('config-guardAmount').props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
  render();
}
function showAll() {
  render();
  (byId('config-show-all-toggle').props.onClick as () => void)();
  return render();
}
const coinBase: BaseItemStatsEntry = { itemType: "Prospero's Coin" };
function coin() {
  return buildCraftedRareItem({ id: 'coin', baseName: "Prospero's Coin", slot: "Prospero's Coin 1", quality: 0, affixes: [] });
}
beforeEach(() => {
  hooks.values = [];
  store.locale = 'en';
  store.calcReady = true;
  store.build = createEmptyBuild('poe2');
  store.calc = createEmptyCalcOutput(store.build);
  store.updateConfig.mockReset();
  store.updateConfig.mockImplementation((patch: Partial<BuildConfig>) => {
    store.build = { ...store.build, config: { ...store.build.config, ...patch } };
  });
  inspect.mockReset();
});

describe('PoE 2 Guard controls and sidebar', () => {
  it.each([
    ['zh-CN', '护卫', '护卫在能量护盾与生命之前吸收击中伤害；填入当前护卫数值（上限为最大生命或能量护盾的 200%）。'],
    ['zh-TW', '防衛', '防衛在能量護盾與生命之前吸收擊中傷害；填入當前防衛數值（上限為最大生命或能量護盾的 200%）。'],
    ['en', 'Guard', 'Guard absorbs damage from Hits before your Energy Shield and Life. Enter the amount of your current Guard buff.'],
  ] as const)('exposes Guard in Show All, search and the sidebar in %s', (locale, label, tooltip) => {
    store.locale = locale;
    expect(analyzeConfigRelevance(store.build).byId.guardAmount?.visible).toBe(false);
    expect(render()).not.toContain('data-testid="config-guardAmount"');
    const html = showAll();
    expect(html).toContain('data-testid="config-guardAmount"');
    const control = byId('config-guardAmount');
    const parent = elements().find(node => node.type === 'label' && elements(node).includes(control))!;
    expect(parent.props.title).toBe(tooltip);
    expect(renderToStaticMarkup(parent).replace(/<[^>]*>/g, '')).toBe(label);
    expect(control.props).toMatchObject({ min: 0, step: 1, value: 0 });
    (byId('config-search-input').props.onChange as (event: { target: { value: string } }) => void)({ target: { value: label } });
    expect(render()).toContain('data-testid="config-guardAmount"');
    expect(analyzeConfigRelevance(store.build, null, { relevantOnly: false, searchQuery: label }).byId.guardAmount?.visible).toBe(true);
    store.calc.defence.guard = 123.6;
    expect(render(SidebarStats)).toContain('data-testid="sidebar-guard-row"');
    const rowHtml = renderToStaticMarkup(byId('sidebar-inspect-guard'));
    expect(rowHtml).toContain(label);
    expect(rowHtml).toContain('>124<');
    (byId('sidebar-inspect-guard').props.onClick as () => void)();
    expect(inspect).toHaveBeenCalledWith('Guard');
    store.calc.defence.guard = 0;
    expect(render(SidebarStats)).not.toContain('data-testid="sidebar-guard-row"');
    store.build.game = 'poe1';
    store.calc.defence.guard = 124;
    expect(render(SidebarStats)).not.toContain('data-testid="sidebar-guard-row"');
    expect(analyzeConfigRelevance(store.build, null, { relevantOnly: false }).byId.guardAmount).toBeUndefined();
    expect(render()).not.toContain('data-testid="config-guardAmount"');
  });

  it.each(['Gain 100 Guard on Hit', '护卫提高 20%', '防衛提高 20%'])('recognizes Guard-related equipment: %s', mod => {
    const item = { ...coin(), explicits: [mod] };
    store.build.items[item.id] = item;
    store.build.equipped['Flask 1'] = item.id;
    expect(analyzeConfigRelevance(store.build).byId.guardAmount?.visible).toBe(true);
    expect(render()).toContain('data-testid="config-guardAmount"');
  });

  it.each([['12', 12], ['3.8', 3], ['0', 0], ['', 0], ['-5', 0], ['Infinity', 0], ['invalid', 0]] as const)(
    'synchronizes typed and raw Guard for %s without changing siblings', (input, expected) => {
      store.build.config.guardAmount = 50;
      const original = Object.freeze({ guardAmount: 40, enemyDistance: 30 });
      store.build.config.rawInputs = original;
      showAll();
      expect(byId('config-guardAmount').props.value).toBe(50);
      change(input);
      expect(store.build.config.guardAmount).toBe(expected || undefined);
      expect(store.build.config.rawInputs).toEqual(expected > 0 ? { guardAmount: expected, enemyDistance: 30 } : { enemyDistance: 30 });
      expect(original.guardAmount).toBe(40);
      expect(byId('config-guardAmount').props.value).toBe(expected);
    },
  );

  it('reads an imported raw Guard amount and keeps it visible in Relevant Only', () => {
    store.build.config.rawInputs = { guardAmount: 321 };
    render();
    expect(byId('config-guardAmount').props.value).toBe(321);
    expect(analyzeConfigRelevance(store.build).byId.guardAmount?.isCustomized).toBe(true);
  });
});

describe("Prospero's Coin UI and workbench contracts", () => {
  it('distinguishes active unlock, recoverable equipped Coins, and absent state', () => {
    const build = store.build;
    expect(hasProsperosBladeUnlock(build)).toBe(false);
    expect(hasProsperosCoinsUiState(build)).toBe(false);
    build.tree.allocatedNodeIds.push(1053);
    expect(hasProsperosBladeUnlock(build)).toBe(true);
    expect(hasProsperosCoinsUiState(build)).toBe(true);
    build.tree.allocatedNodeIds = [];
    build.equipped["Prospero's Coin 1"] = 'coin';
    expect(hasProsperosBladeUnlock(build)).toBe(false);
    expect(hasProsperosCoinsUiState(build)).toBe(true);
    build.game = 'poe1';
    expect(hasProsperosCoinsUiState(build)).toBe(false);
  });

  it('uses modifiers from equipped Coins only while the passive unlock is active', () => {
    const item = { ...coin(), explicits: ["Can't use Body armour"] };
    store.build.items[item.id] = item;
    store.build.equipped["Prospero's Coin 1"] = item.id;
    expect(hasCantUseBodyArmour(store.build)).toBe(false);
    store.build.tree.allocatedNodeIds.push(1053);
    expect(hasCantUseBodyArmour(store.build)).toBe(true);
  });

  it('caps Coins at one prefix and one suffix across base, slot, initial and loaded drafts', () => {
    expect(getBaseAffixSlotLimits(coinBase)).toEqual({ prefixes: 1, suffixes: 1 });
    expect(getBaseAffixSlotLimits(undefined, undefined, "Prospero's Coin 1")).toEqual({ prefixes: 1, suffixes: 1 });
    const draft = getDefaultSlotsForBase('poe2', "Prospero's Coin 2");
    expect(draft.prefixes).toHaveLength(1);
    expect(draft.suffixes).toHaveLength(1);
    const loaded = loadEquippedItemIntoWorkbench(coin(), 'poe2', "Prospero's Coin 1");
    expect(loaded.prefixes).toHaveLength(1);
    expect(loaded.suffixes).toHaveLength(1);
  });

  it('crafts Magic Coins without raw text or catalysts and caps serialized affixes', () => {
    const affixes: ActiveWorkbenchAffix[] = [
      { defId: 'p1', tags: [], crafted: false, kind: 'prefix', template: '+10 to maximum Life', roll: 100 },
      { defId: 'p2', tags: [], crafted: false, kind: 'prefix', template: '+20 to maximum Mana', roll: 100 },
      { defId: 's1', tags: [], crafted: false, kind: 'suffix', template: '+10 to Strength', roll: 100 },
      { defId: 's2', tags: [], crafted: false, kind: 'suffix', template: '+20 to Dexterity', roll: 100 },
    ];
    for (const slot of ["Prospero's Coin 1", "Prospero's Coin 2"] as const) {
      expect(isCatalystSlot(slot)).toBe(false);
      const item = buildCraftedRareItem({ baseName: "Prospero's Coin", slot, quality: 0, affixes, catalyst: 'Fertile', catalystQuality: 20 });
      expect(item.rarity).toBe('MAGIC');
      expect(item.rawText).toBeUndefined();
      expect(item.explicits).toEqual(['+10 to maximum Life', '+10 to Strength']);
      expect(item.catalyst).toBeUndefined();
    }
    expect(buildCraftedRareItem({ baseName: "Prospero's Coin", baseEntry: coinBase, slot: 'Amulet', quality: 0, affixes: [] }).rarity).toBe('MAGIC');
  });

  it('compares Coins across both slots when official base metadata is unavailable', () => {
    expect(candidateFitsSlot(coin(), undefined, "Prospero's Coin 2", 'poe2', false)).toBe(true);
    expect(candidateFitsSlot({ ...coin(), slotType: "Prospero's Coin 2" }, undefined, "Prospero's Coin 1", 'poe2', false)).toBe(true);
    expect(candidateFitsSlot(coin(), undefined, 'Ring 1', 'poe2', false)).toBe(false);
  });
});
