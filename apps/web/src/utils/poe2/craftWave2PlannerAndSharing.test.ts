import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CalcOutput, Locale } from '@webpob/core';
import { getSampleBuild, registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem, DEFAULT_CRAFT_PRICES,
  simulateCraftRouteTrials, solveCraftingRoutes, type CraftDataContext, type CraftRouteGoal,
} from '@webpob/craft';
import { CraftMonteCarloResults, trialPresets } from '../../components/poe2/CraftMonteCarloDrawer';
import { CraftingFormulaBookModal, decodeSharedCraftPlan } from '../../components/poe2/CraftingFormulaBookModal';
import {
  canSuggestBuildModsForSlot, copyCraftPlan, CraftingRoutePlannerModal, evaluateBuildMods, topBuildMods,
} from '../../components/poe2/CraftingRoutePlannerModal';
import { reviewCraftShare } from '../../App';
import { useWebPobStore } from '../../store/useWebPobStore';
import { encodeCraftPlanShareCode, type SavedCraftPlanRecord } from '../../storage/craftStorage';
import * as client from '../../workers/calcWorkerClient';

vi.mock('../../components/SidebarStats', () => ({ SidebarStats: () => null }));
vi.mock('../../components/TopBar', () => ({ TopBar: () => null }));

let ctx: CraftDataContext;
const baseName = 'Vaal Gloves';
const itemLevel = 82;
const goal: CraftRouteGoal = { baseName, itemLevel, targets: [{ group: 'IncreasedLife', side: 'P', maxTierRank: 2 }] };
const plan: SavedCraftPlanRecord = {
  id: 'external', name: 'Gloves', createdAt: 1, updatedAt: 1, mode: 'route', baseName, itemLevel, slot: 'Gloves', goal,
};

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(['#craft=', '?craft='])('PoE 1 session safety on %s links', prefix => {
  const mismatch = 'eJxljjFrwzAUhP9KuFkevJSizdkCaSlpt9DhOXo2IpKekZ6TFOP_HpQsgW533HH3LRgkR1JYXLmfpG9OmQZtpkCpubQwqAp2gXewuMEgUWRYbLOcOcEgiqs-y6wMg54Kfz4rH74Un8bNlkpNvHLc84UD7PubQQlSb7v0B4NTZlJ2ncK2BvPkXtwoFCrBy_K3BMqbLs6B9f-yUh5ZC-xxQfEPui8YjFnmCRa7VN8Ku70fKlek24_nfKB0hm3X33Vd7xCgWoc';
  it('requests the protected game switch only on Load and hands over the validated starter', async () => {
    const code = await encodeCraftPlanShareCode(plan);
    const location = new URL('https://example.test/viewer/' + prefix + code);
    const replaceState = vi.fn();
    vi.stubGlobal('window', { location, history: { replaceState } });
    const previous = useWebPobStore.getState();
    const switchGame = vi.fn();
    try {
      const build = getSampleBuild('poe1');
      useWebPobStore.setState({ build, switchGame });
      const offer = await reviewCraftShare(() => true, vi.fn());
      expect(switchGame).not.toHaveBeenCalled();
      const accepted = offer!.decide(true);
      expect(switchGame).toHaveBeenCalledExactlyOnceWith('poe2');
      expect(replaceState).toHaveBeenCalledWith(undefined, '', '/viewer/');
      expect(accepted?.item).toMatchObject({ baseName, itemLevel });
      expect(accepted?.session?.goal).toEqual(goal);
    } finally {
      useWebPobStore.setState(previous, true);
    }
  });

  it.each(['mismatch', 'unknown', 'unsolvable', 'wrong starter', 'cancel route', 'cancel workbench'])(
    'preserves build identity and both history stacks on %s', async scenario => {
      const unknown = 'Missing Base';
      const starter = createBlankCraftingItem(baseName, ctx, { itemLevel });
      const code = scenario === 'mismatch' ? mismatch : await encodeCraftPlanShareCode(
        scenario === 'unknown' ? { ...plan, baseName: unknown, goal: { ...goal, baseName: unknown } }
          : scenario === 'unsolvable' ? { ...plan, goal: { ...goal, targets: [] } }
          : scenario === 'wrong starter' ? { ...plan, goal: { ...goal, startingItem: { ...starter, baseName: 'Solar Amulet' } } }
          : scenario === 'cancel workbench' ? { ...plan, mode: 'workbench', workbenchState: starter, goal: undefined }
          : plan);
      const location = new URL('https://example.test/viewer/' + prefix + code);
      const replaceState = vi.fn((_state, _title, url) => { location.href = new URL(url, location).href; });
      vi.stubGlobal('window', { location, history: { replaceState } });
      const previous = useWebPobStore.getState();
      const build = getSampleBuild('poe1');
      const past = [{ ...build, name: 'Before' }];
      const future = [{ ...build, name: 'After' }];
      const invalid = vi.fn();
      const assertUntouched = () => {
        const state = useWebPobStore.getState();
        expect(state.build).toBe(build);
        expect(state.past).toBe(past);
        expect(state.future).toBe(future);
        expect(state.canUndo && state.canRedo).toBe(true);
        expect(state.activeTab).toBe('items');
      };
      try {
        useWebPobStore.setState({ build, past, future, canUndo: true, canRedo: true, activeTab: 'items', locale: 'en' });
        const offer = await reviewCraftShare(() => true, invalid);
        assertUntouched();
        if (scenario.startsWith('cancel')) {
          expect(invalid).not.toHaveBeenCalled();
          expect(replaceState).not.toHaveBeenCalled();
          expect(offer?.name).toEqual(plan.name);
          expect(offer!.decide(false)).toBeNull();
          assertUntouched();
        } else {
          expect(offer).toBeNull();
          expect(invalid).toHaveBeenCalledWith(expect.stringContaining('Invalid craft plan'));
        }
        expect(location.href).toBe('https://example.test/viewer/');
      } finally {
        useWebPobStore.setState(previous, true);
      }
    });
});

describe('craft plan sharing', () => {
  it.each(['route', 'workbench'] as const)('round trips %s links and codes without copying local URL data or IDs', async mode => {
    const row = mode === 'route' ? plan : {
      ...plan, mode, goal: undefined, workbenchState: createBlankCraftingItem(baseName, ctx, { itemLevel }),
    };
    const writeText = vi.fn();
    vi.stubGlobal('window', { location: { origin: 'https://example.test', pathname: '/viewer/', search: '?lang=en', hash: '#old' } });
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyCraftPlan(row, 'link', 'en');
    await copyCraftPlan(row, 'code', 'zh-TW');
    const link = writeText.mock.calls[0]![0];
    const code = writeText.mock.calls[1]![0];
    expect(link).toBe('https://example.test/viewer/#craft=' + code);
    for (const input of [link, '  ' + code + '  ', 'https://example.test/?lang=en&craft=' + code + '#other']) {
      const decoded = await decodeSharedCraftPlan(input);
      expect(decoded).toMatchObject({ mode, baseName, name: plan.name, itemLevel });
      expect(decoded!.id).not.toBe(plan.id);
      expect(decoded!.goal).toEqual(row.goal);
      expect(decoded!.workbenchState).toEqual(row.workbenchState);
    }
    expect(window.location.hash).toBe('#old');
  });

  it.each(['', 'https://example.test/', 'https://example.test/#craft=bad', 'not a code', 'https://%'])(
    'rejects invalid input %s', async input => expect(await decodeSharedCraftPlan(input)).toBeNull(),
  );
});

function planner(locale: Locale, name = baseName, targetSlot: 'Gloves' | 'Boots' = 'Gloves') {
  return renderToStaticMarkup(createElement(CraftingRoutePlannerModal, {
    open: true, locale, ctx, activeBuild: getSampleBuild('poe2'), targetSlot, onClose: vi.fn(), onStartGuidedRoute: vi.fn(),
    currentWorkbenchItem: createBlankCraftingItem(name, ctx, { itemLevel }), initialSavedPlan: name === baseName ? plan : null,
  }));
}

it.each([
  ['en', 'Copy Share Link', 'Suggest Top Build Mods', 'Brick rate'],
  ['zh-CN', '复制分享链接', '按当前 BD 推荐目标词缀', '毁装率'],
  ['zh-TW', '複製分享連結', '依目前 BD 推薦目標詞綴', '毀裝率'],
] as const)('renders localized sharing, suggestions and simulation metrics in %s', (locale, share, suggest, brick) => {
  const book = renderToStaticMarkup(createElement(CraftingFormulaBookModal, {
    open: true, initialTab: 'saved', ctx, locale, recipes: [], savedPlans: [plan], onClose: vi.fn(),
    onLoadStarterIntoWorkbench: vi.fn(), onOpenRecipeInPlanner: vi.fn(),
  }));
  for (const value of [share, 'craft-plan-share-import-input', 'craft-plan-share-import-btn', 'craft-plan-share-code-btn']) {
    expect(book).toContain(value);
  }
  const html = planner(locale);
  for (const value of [suggest, 'craft-route-suggest-build-mods-btn', 'craft-route-share-link-btn', 'craft-mc-toggle-btn']) {
    expect(html).toContain(value);
  }
  const route = solveCraftingRoutes(goal, ctx).routes[0]!;
  const report = simulateCraftRouteTrials(route, goal, DEFAULT_CRAFT_PRICES, ctx, { trials: 100 });
  const metrics = renderToStaticMarkup(createElement(CraftMonteCarloResults, {
    locale, report: { ...report, brickRate: 0.125, truncatedTrials: 4, completedTrials: 96 }, divineToExalt: 200,
  }));
  for (const value of [brick, '12.5%', '96 / 4', ' Ex / ', ' Div', 'P10', 'P25', 'P50', 'P75', 'P90', 'P95', 'P99']) {
    expect(metrics).toContain(value);
  }
  expect(metrics.match(/width:/g)).toHaveLength(report.histogram.length);
  expect(book + html + metrics).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
});

it('provides all compressed and concrete presets', () => {
  expect(trialPresets.map(p => p.mode + ':' + p.trials)).toEqual([
    'compressed:1000', 'compressed:5000', 'compressed:10000', 'concrete:200', 'concrete:500',
  ]);
});

it('hides build picks on jewels, incompatible slots, and illegal PoE 2 Bow + Shield offhands', () => {
  expect(planner('en', 'Sapphire')).not.toContain('craft-route-suggest-build-mods-btn');
  expect(planner('en', baseName, 'Boots')).not.toContain('craft-route-suggest-build-mods-btn');
  const bowBuild = getSampleBuild('poe2');
  const bowItem = {
    id: 'test-bow', name: 'Test Bow', baseName: 'Warmonger Bow', rarity: 'RARE' as const,
    slotType: 'Weapon 1' as const, quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Bow' as const, twoHanded: true, physicalMin: 10, physicalMax: 20, critChance: 5, attacksPerSecond: 1.2 },
  };
  bowBuild.items = { ...bowBuild.items, [bowItem.id]: bowItem };
  bowBuild.equipped = { ...bowBuild.equipped, 'Weapon 1': bowItem.id };
  const shieldBase = Object.keys(ctx.bases).find(name => /Shield/i.test(ctx.bases[name]?.itemClass ?? ctx.bases[name]?.itemType ?? ''))!;
  const quiverBase = Object.keys(ctx.bases).find(name => (ctx.bases[name]?.itemClass ?? ctx.bases[name]?.itemType) === 'Quiver')!;
  expect(canSuggestBuildModsForSlot(bowBuild, 'Weapon 2', shieldBase, itemLevel, ctx)).toBe(false);
  expect(canSuggestBuildModsForSlot(bowBuild, 'Weapon 2', quiverBase, itemLevel, ctx)).toBe(true);
  const illegalShieldHtml = renderToStaticMarkup(createElement(CraftingRoutePlannerModal, {
    open: true, locale: 'en', ctx, activeBuild: bowBuild, targetSlot: 'Weapon 2', onClose: vi.fn(), onStartGuidedRoute: vi.fn(),
    currentWorkbenchItem: createBlankCraftingItem(shieldBase, ctx, { itemLevel }),
  }));
  expect(illegalShieldHtml).not.toContain('craft-route-suggest-build-mods-btn');
});

function calc(dps: number, ehp: number) {
  return { offence: { totalDps: dps }, defence: { effectiveHitPool: ehp, life: ehp, energyShield: ehp } } as CalcOutput;
}

it('previews one natural top tier per family, respects slot reservations and leaves the active build alone', async () => {
  const build = getSampleBuild('poe2');
  const original = structuredClone(build);
  const pool = computePoolProbabilities(createBlankCraftingItem(baseName, ctx, { itemLevel, rarity: 'RARE' }), ctx);
  const families = [...pool.prefixGroups, ...pool.suffixGroups];
  const worker = vi.spyOn(client, 'calculateBatchInWorker').mockImplementation(async rows => {
    expect(rows.length).toBeLessThanOrEqual(12);
    return Object.fromEntries(rows.map(({ key, build: preview }) => {
      const item = preview.items[preview.equipped.Gloves!]!;
      expect(item.baseName).toBe(baseName);
      expect(item.explicits.length === 0).toBe(key === 'blank');
      if (key === 'P:IncreasedLife') expect(item.explicits[0]).toContain('150');
      const dps = key === 'S:IncreasedAttackSpeed' || key === 'P:PhysicalDamage' ? 30 : 1;
      const ehp = key === 'P:IncreasedLife' ? 60 : 1;
      return [key, key === 'blank' ? calc(100, 100) : calc(100 + dps, 100 + ehp)];
    }));
  });
  const ranked = await evaluateBuildMods({ build, slot: 'Gloves', ctx, baseName, itemLevel, locale: 'en' },
    'balanced', new AbortController().signal);
  expect(worker).toHaveBeenCalledTimes(1 + Math.ceil(families.length / 12));
  expect(ranked).toHaveLength(families.length);
  expect(ranked[0]).toMatchObject({ target: { group: 'IncreasedLife', maxTierRank: 1 }, gain: { ehp: 60 } });
  const caps = { maxPrefixes: 3, maxSuffixes: 3, maxCrafted: 0 };
  expect(topBuildMods(ranked, caps, []).map(s => s.target.side)).toEqual(['P', 'P', 'S', 'S']);
  const picks = topBuildMods(ranked, { ...caps, maxPrefixes: 2, maxSuffixes: 1 }, [{
    id: 'flex', side: 'P', groups: ['IncreasedLife'], minCount: 1, maxTierRank: 1,
    labelEn: 'Life', labelZh: '生命', labelZhTw: '生命',
  }]);
  expect(picks.map(s => s.target.group)).toEqual(['PhysicalDamage', 'IncreasedAttackSpeed']);
  expect(build).toEqual(original);
});

it('aborts suggestions between batches', async () => {
  const abort = new AbortController();
  const worker = vi.spyOn(client, 'calculateBatchInWorker').mockImplementation(async () => {
    abort.abort();
    return { blank: calc(100, 100) };
  });
  await expect(evaluateBuildMods({ build: getSampleBuild('poe2'), slot: 'Gloves', ctx, baseName, itemLevel, locale: 'en' },
    'dps', abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(worker).toHaveBeenCalledOnce();
});

it('keeps Crafting Simulator PoE 2-only by ignoring PoE 1 openCraftingBench and redirecting activeTab away from craft on PoE 1 transitions', async () => {
  const previous = useWebPobStore.getState();
  try {
    const poe1Build = getSampleBuild('poe1');
    useWebPobStore.setState({ build: poe1Build, activeTab: 'items', craftHandoff: null });
    useWebPobStore.getState().openCraftingBench('Ring 1', null);
    expect(useWebPobStore.getState().activeTab).toBe('items');
    expect(useWebPobStore.getState().craftHandoff).toBeNull();

    const poe2Build = getSampleBuild('poe2');
    useWebPobStore.setState({ build: poe2Build, activeTab: 'craft', craftHandoff: null });
    await useWebPobStore.getState().replaceBuild(poe1Build, { skipBeforeReplaceBackup: true });
    expect(useWebPobStore.getState().build.game).toBe('poe1');
    expect(useWebPobStore.getState().activeTab).toBe('items');
  } finally {
    useWebPobStore.setState(previous, true);
  }
});
