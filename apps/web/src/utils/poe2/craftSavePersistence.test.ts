import { readFileSync } from 'node:fs';
import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  buildCraftDataContext, createBlankCraftingItem, DEFAULT_CRAFT_PRICES, exportCraftingItemToCore,
  POE2_CRAFT_FORMULA_RECIPES, solveCraftingRoutes, type CraftDataContext, type CraftRouteGoal,
} from '@webpob/craft';
import {
  CRAFT_DRAFT_STORAGE_KEY, CRAFT_PRICE_STORAGE_KEY, deleteSavedCraftPlan, exportCraftPlanToJson,
  listSavedCraftPlans, parseCraftPlansFromJson, readCraftWorkbenchDraft, renameSavedCraftPlan,
  saveCraftPlanRecord, saveCraftPricesToStorage, writeCraftWorkbenchDraft, type SavedCraftPlanRecord,
} from '../../storage/craftStorage';
import {
  bindCraftDraftFlush, bootstrapWorkbench, restoreGuidedSession, toPersistedGuidedSessionRef,
} from '../../components/poe2/CraftingSimulatorTab';
import { CraftingFormulaBookModal, importCraftPlansWithDedup } from '../../components/poe2/CraftingFormulaBookModal';
import { CraftingRoutePlannerModal, loadSavedCraftPrices } from '../../components/poe2/CraftingRoutePlannerModal';

let ctx: CraftDataContext;
const goal: CraftRouteGoal = {
  baseName: 'Crimson Amulet', itemLevel: 82,
  targets: [{ side: 'S', group: 'GlobalIncreaseMeleeSkillGemLevel', maxTierRank: 1 }],
  flexibleGroups: [{
    id: 'any', side: 'S', groups: ['FireResistance', 'ColdResistance'], minCount: 1,
    maxTierRank: 2, labelEn: 'Resistance', labelZh: '抗性', labelZhTw: '抗性',
  }],
  promoteSkillPlusOneViaBreach: true, marketFinishedPriceEx: 431,
};
const plan: SavedCraftPlanRecord = {
  id: 'route', name: 'A [Test|Plan]', note: '[Note|Sample]', mode: 'route', baseName: goal.baseName,
  itemLevel: goal.itemLevel, slot: 'Amulet', goal, createdAt: 1, updatedAt: 1,
};

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i],
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

function draft() {
  const route = solveCraftingRoutes(goal, ctx).routes[0]!;
  const craftState = createBlankCraftingItem(goal.baseName, ctx, { itemLevel: goal.itemLevel, quality: 12 });
  return {
    targetSlot: 'Amulet' as const, selectedBaseName: goal.baseName, itemLevelInput: goal.itemLevel,
    craftState, consumption: { OrbofTransmutation: 4 }, activeOmenIds: ['OmenofWhittling'],
    craftLogs: [{ id: 2, en: 'Test', zh: '测试', zhTw: '測試' }], historyPast: [{ ...craftState, quality: 0 }],
    guidedSession: toPersistedGuidedSessionRef({ goal, route })!,
  };
}

describe('Craft workbench recovery', () => {
  it('serializes only a reference and rebuilds the policy with current prices', () => {
    const { guidedSession, craftState } = draft();
    const json = JSON.stringify(guidedSession);
    expect(json).not.toContain('policy');
    expect(Object.keys(guidedSession).sort()).toEqual(['goal', 'routeSummary', 'strategyId']);
    expect(JSON.parse(json)).toEqual(guidedSession);
    saveCraftPricesToStorage({ ...DEFAULT_CRAFT_PRICES, divineToExalt: 345 });
    const session = restoreGuidedSession(JSON.parse(json), craftState, ctx)!;
    expect(session.route.strategyId).toBe(guidedSession.strategyId);
    expect(session.route.policy.stateActionByKey).toBeInstanceOf(Map);
    expect(session.route.policy.prices?.divineToExalt).toBe(345);
    expect(restoreGuidedSession(guidedSession, { ...craftState, itemLevel: 81 }, ctx)).toBeNull();
    expect(restoreGuidedSession({ ...guidedSession, strategyId: 'current_item_start' }, craftState, ctx)?.route.recommended).toBe(true);
    expect(restoreGuidedSession({ ...guidedSession, goal: { ...goal, targets: [], flexibleGroups: [] } }, craftState, ctx)).toBeNull();
  });

  it('flushes the latest snapshot on hide and unmount, then prioritizes handoff over draft over equipment', () => {
    vi.stubGlobal('window', new EventTarget());
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('document', page);
    const snapshot = draft();
    const flush = vi.fn(() => writeCraftWorkbenchDraft(snapshot));
    const unmount = bindCraftDraftFlush(flush);
    page.dispatchEvent(new Event('visibilitychange'));
    expect(flush).not.toHaveBeenCalled();
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(readCraftWorkbenchDraft()).toMatchObject(snapshot);
    window.dispatchEvent(new Event('pagehide'));
    snapshot.consumption.OrbofTransmutation++;
    unmount();
    window.dispatchEvent(new Event('pagehide'));
    page.dispatchEvent(new Event('visibilitychange'));
    expect(flush).toHaveBeenCalledTimes(3);
    const equipped = exportCraftingItemToCore(createBlankCraftingItem('Attuned Wand', ctx, { itemLevel: 78 }));
    const mount = () => bootstrapWorkbench(ctx, null, 'Weapon 1', equipped, () => 'Attuned Wand');
    const restored = mount();
    expect(restored).toMatchObject(snapshot);
    expect(restoreGuidedSession(restored.guidedSession, restored.craftState, ctx)?.goal).toEqual(goal);
    const handed = bootstrapWorkbench(ctx, { slot: 'Weapon 1', item: equipped }, 'Amulet', undefined, () => goal.baseName);
    expect(handed).toMatchObject({ targetSlot: 'Weapon 1', guidedSession: null, historyPast: [], consumption: {},
      craftState: { baseName: 'Attuned Wand', itemLevel: 78 } });
    writeCraftWorkbenchDraft({ ...snapshot, craftState: { ...snapshot.craftState, baseName: 'Retired Base' } });
    expect(mount().craftState.baseName).toBe('Attuned Wand');
    expect(readCraftWorkbenchDraft()).toBeNull();
    localStorage.setItem(CRAFT_DRAFT_STORAGE_KEY, '{');
    expect(bootstrapWorkbench(ctx, null, 'Amulet', undefined, () => goal.baseName).craftState.rarity).toBe('NORMAL');
  });

  it('saves both modes, renames, exports, deletes and reimports a guided workbench', async () => {
    const { craftState, consumption, guidedSession } = draft();
    const bench: SavedCraftPlanRecord = { ...plan, id: 'bench', mode: 'workbench', workbenchState: craftState,
      consumption, guidedSession, routeSummary: guidedSession.routeSummary };
    for (const row of [plan, bench]) expect((await saveCraftPlanRecord(row)).ok).toBe(true);
    expect(await listSavedCraftPlans()).toHaveLength(2);
    const renamed = await renameSavedCraftPlan(bench.id, 'Saved item');
    const json = exportCraftPlanToJson(renamed!);
    expect(json).not.toContain('policy');
    expect(await deleteSavedCraftPlan(bench.id)).toBe(true);
    expect(await listSavedCraftPlans()).toMatchObject([plan]);
    const [copy] = parseCraftPlansFromJson(json);
    expect((await saveCraftPlanRecord(copy!)).ok).toBe(true);
    expect(renamed!.updatedAt).toBeGreaterThan(bench.updatedAt);
    expect((await listSavedCraftPlans())[0]).toEqual(renamed);
    expect(parseCraftPlansFromJson('invalid')).toEqual([]);
  });
});

describe('Formula book library', () => {
  const props = () => ({
    open: true, locale: 'en' as const, ctx, recipes: POE2_CRAFT_FORMULA_RECIPES,
    onClose: vi.fn(), onLoadStarterIntoWorkbench: vi.fn(), onOpenRecipeInPlanner: vi.fn(),
  });
  it('keeps the original API and opens official formulas by default', () => {
    const html = renderToStaticMarkup(createElement(CraftingFormulaBookModal, props()));
    expect(html).toContain(`Official Formulas (${POE2_CRAFT_FORMULA_RECIPES.length})`);
    expect(html).toContain('formula-open-planner');
    expect(html).toContain('My Craft Plans (0)');
    expect(html).not.toContain('craft-saved-plans-panel');
  });
  it.each([
    ['en', 'Official Formulas', 'My Craft Plans', 'Workbench Save', 'Route Plan'],
    ['zh-CN', '官方公式宝典', '我的做装方案', '半成品存档', '路线方案'],
    ['zh-TW', '官方公式寶典', '我的做裝方案', '半成品存檔', '路線方案'],
  ] as const)('renders both plan cards and controls in %s', (locale, official, saved, bench, route) => {
    const { craftState, guidedSession } = draft();
    const html = renderToStaticMarkup(createElement(CraftingFormulaBookModal, {
      ...props(), locale, initialTab: 'saved', savedPlans: [plan, {
        ...plan, mode: 'workbench', id: 'bench', workbenchState: craftState, routeSummary: guidedSession.routeSummary,
      }],
    }));
    for (const value of [official, saved + ' (2)', bench, route, 'A Plan', 'Sample', 'Ex', '.craft.json',
      'formula-tab-official', 'formula-tab-saved', 'craft-saved-plans-panel', 'craft-saved-plans-search',
      ...['import', 'export', 'rename', 'delete', 'load-bench', 'open-planner'].map(action => `craft-plan-${action}-btn`),
    ]) expect(html).toContain(value);
    expect(html.match(/craft-saved-plan-card/g)).toHaveLength(2);
    expect(html).not.toMatch(/\[[^\]|]+\|[^\]]+\]|\bcraft\.(?!json\b)\w+/);
  });
});

describe('Smart route planner saves', () => {
  it('shares the same price storage key and normalizer', () => {
    saveCraftPricesToStorage({ ...DEFAULT_CRAFT_PRICES, divineToExalt: 412 });
    expect(JSON.parse(localStorage.getItem(CRAFT_PRICE_STORAGE_KEY)!).divineToExalt).toBe(412);
    expect(loadSavedCraftPrices().divineToExalt).toBe(412);
    localStorage.setItem(CRAFT_PRICE_STORAGE_KEY, '{"whiteBaseCost":-1}');
    expect(loadSavedCraftPrices()).toEqual(DEFAULT_CRAFT_PRICES);
  });

  it('submits the actual planner save form with the saved goal, enriched samples and strategy', async () => {
    const changed = vi.fn();
    const { guidedSession } = draft();
    type Control = { children?: ReactNode; 'data-testid'?: string; onClick?: () => void; onSubmit?: (e: { preventDefault(): void }) => void };
    function controls(node: ReactNode): Control[] {
      return Children.toArray(node).flatMap(el => isValidElement<Control>(el)
        ? [el.props, ...controls(el.props.children)] : []);
    }
    let submit: Control['onSubmit'];
    renderToStaticMarkup(createElement(function Planner() {
      const view = CraftingRoutePlannerModal({
        open: true, locale: 'zh-CN', ctx, onClose: vi.fn(), onStartGuidedRoute: vi.fn(),
        currentWorkbenchItem: createBlankCraftingItem('Attuned Wand', ctx, { itemLevel: 72 }),
        initialSavedPlan: { ...plan, routeSummary: guidedSession.routeSummary }, targetSlot: 'Amulet',
        onSavedPlansChanged: changed,
      });
      const fields = controls(view);
      submit = fields.find(field => field.onSubmit)?.onSubmit;
      if (!submit) fields.find(field => field['data-testid'] === 'craft-route-save-plan-btn')!.onClick!();
      return view;
    }));
    submit!({ preventDefault() {} });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    const [record] = await listSavedCraftPlans();
    expect(record).toMatchObject({ mode: 'route', slot: 'Amulet', goal, routeSummary: { strategyId: guidedSession.strategyId } });
    expect(record!.goal!.targets[0]!.sampleZh).toMatch(/[\u4e00-\u9fff]/);
    expect(parseCraftPlansFromJson(exportCraftPlanToJson(record!))[0]).toEqual(record);
  });

  it('deduplicates repeated identical .craft.json imports in My Craft Plans', async () => {
    const json = exportCraftPlanToJson(plan);
    const first = await importCraftPlansWithDedup(json);
    expect(first).toEqual({ total: 1, imported: 1, skippedDuplicate: 0 });
    const second = await importCraftPlansWithDedup(json);
    expect(second).toEqual({ total: 1, imported: 0, skippedDuplicate: 1 });
    expect(await listSavedCraftPlans()).toHaveLength(1);
  });
});
