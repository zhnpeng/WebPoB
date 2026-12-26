import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getSampleBuild, registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  applyCraftAction, buildCraftDataContext, createBlankCraftingItem, DEFAULT_CRAFT_PRICES, extractTargetsFromItemState,
  importCoreItemToCrafting, POE2_CRAFT_FORMULA_RECIPES, simulateCraftRouteTrials, solveCraftingRoutes,
  type CraftDataContext, type CraftTargetAffix,
} from '@webpob/craft';
import { CraftingFormulaBookModal } from '../../components/poe2/CraftingFormulaBookModal';
import { CraftingRoutePlannerModal } from '../../components/poe2/CraftingRoutePlannerModal';
import { buildRepairedRouteGoal, diagnoseRouteTargets } from './routeGoalRepair';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

function sampleWand() {
  const build = getSampleBuild('poe2');
  return importCoreItemToCrafting(build.items[build.equipped['Weapon 1']!]!, ctx);
}

const prefix = (group: string, maxTierRank = 1): CraftTargetAffix => ({ side: 'P', group, maxTierRank });
const fire: CraftTargetAffix = { side: 'S', group: 'FireResistance', maxTierRank: 1 };
const baseName = 'Crimson Amulet';

describe('PoE 2 route goal repair', () => {
  it('isolates the two legacy Stormweaver lines and keeps the three actual rolls', () => {
    const wand = sampleWand();
    expect(wand).toMatchObject({ baseName: 'Siphoning Wand', itemLevel: 82 });
    const targets = extractTargetsFromItemState(wand, ctx);
    const params = { baseName: wand.baseName, itemLevel: wand.itemLevel, targets, ctx };
    const diagnostic = diagnoseRouteTargets(params);
    expect(diagnostic).toMatchObject({ hasUncraftable: true, canAutoRepair: true, removalCount: 2 });
    expect([...diagnostic.issuesByTargetIndex].map(([i, issue]) => [targets[i]?.sampleEn, issue.kind])).toEqual([
      ['88% increased Spell Damage', 'uncraftable'],
      ['52% increased Lightning Damage', 'uncraftable'],
    ]);
    const repaired = buildRepairedRouteGoal({ ...params, strategy: 'auto' });
    expect(repaired).toMatchObject({ removedCount: 2, relaxedCount: 0, itemLevel: 82 });
    expect(repaired.targets.map(t => t.group)).toEqual(['IncreasedMana', 'IncreasedCastSpeed', 'Intelligence']);
    expect(repaired.targets).toEqual([targets[1], targets[3], targets[4]]);
    expect(targets).toHaveLength(5);
    expect(solveCraftingRoutes({ ...repaired, baseName: wand.baseName }, ctx).feasible).toBe(true);
  });

  it('uses absolute tier ranks at iLvl 70 and solves by either raising or relaxing', () => {
    const params = { baseName, ctx, itemLevel: 70, targets: [fire, prefix('IncreasedLife')] };
    const diagnostic = diagnoseRouteTargets(params);
    expect(diagnostic).toMatchObject({ hasIlvlConflict: true, suggestedMinIlvl: 82, canRelaxTiers: true });
    expect(diagnostic.issuesByTargetIndex.size).toBe(1);
    expect(diagnostic.issuesByTargetIndex.get(0)).toMatchObject({
      kind: 'ilvl_too_low', minRequiredIlvl: 82, bestReachableTierAtCurrentIlvl: 3,
    });
    const raised = buildRepairedRouteGoal({ ...params, strategy: 'raise_ilvl' });
    const relaxed = buildRepairedRouteGoal({ ...params, strategy: 'relax_tiers' });
    expect(raised).toMatchObject({ itemLevel: 82, raisedIlvlFrom: 70, targets: params.targets });
    expect(relaxed).toMatchObject({ itemLevel: 70, relaxedCount: 1, targets: [{ ...fire, maxTierRank: 3 }, params.targets[1]] });
    expect(buildRepairedRouteGoal({ ...params, strategy: 'auto' })).toEqual(raised);
    expect(buildRepairedRouteGoal({ ...params, strategy: 'remove_uncraftable' }).targets).toEqual(params.targets);
    for (const goal of [raised, relaxed]) expect(solveCraftingRoutes({ baseName, ...goal }, ctx).feasible).toBe(true);
  });

  it('relaxes instead of automatically raising beyond iLvl 86, while allowing a manual raise', () => {
    // Move only the T1 unlock in a copy of the decoded table. Live natural mods currently stop at 83.
    const mods = ctx.mods.map(mod => mod.g === fire.group && mod.lv === 82 ? { ...mod, lv: 90 } : mod);
    const highLevel = { ...ctx, mods, modsByPool: undefined, modById: new Map(mods.map(m => [m.id, m])) };
    const params = { baseName, ctx: highLevel, itemLevel: 82, targets: [fire] };
    expect(buildRepairedRouteGoal({ ...params, strategy: 'auto' })).toMatchObject({
      itemLevel: 82, relaxedCount: 1, targets: [{ ...fire, maxTierRank: 2 }],
    });
    expect(buildRepairedRouteGoal({ ...params, strategy: 'raise_ilvl' })).toMatchObject({
      itemLevel: 90, raisedIlvlFrom: 82, targets: [fire],
    });
  });

  it('skips duplicates before counting prefix capacity, including flexible reservations', () => {
    const targets = ['IncreasedLife', 'IncreasedLife', 'IncreasedMana', 'BaseSpirit', 'EnergyShield'].map(g => prefix(g, 99));
    const params = { baseName, ctx, itemLevel: 82, targets };
    const diagnostic = diagnoseRouteTargets(params);
    expect(diagnostic.hasCapacityOrDuplicateConflict).toBe(true);
    expect([...diagnostic.issuesByTargetIndex]).toEqual([[1, { kind: 'duplicate' }], [4, { kind: 'over_capacity' }]]);
    const repaired = buildRepairedRouteGoal({ ...params, strategy: 'remove_uncraftable' });
    expect(repaired.targets).toEqual([targets[0], targets[2], targets[3]]);
    expect(solveCraftingRoutes({ baseName, ...repaired }, ctx).feasible).toBe(true);
    const flexibleGroups = [{
      id: 'defence', groups: ['GlobalEnergyShieldPercent', 'EnergyShield'], side: 'P' as const,
      minCount: 2, maxTierRank: 99, labelEn: 'Defence', labelZh: '防御', labelZhTw: '防禦',
    }];
    const reserved = buildRepairedRouteGoal({ ...params, flexibleGroups, strategy: 'auto' });
    expect(reserved.targets).toEqual([targets[0]]);
    expect(solveCraftingRoutes({ baseName, flexibleGroups, ...reserved }, ctx).feasible).toBe(true);
  });

  it('distinguishes impossible tiers, incorrect pools and wrong sides without reserving invalid slots', () => {
    const params = { baseName, ctx, itemLevel: 82, targets: [
      { ...fire, sourcePool: 'jewel' as const }, prefix('FireResistance'), { ...fire, maxTierRank: 0 },
    ] };
    const diagnostic = diagnoseRouteTargets(params);
    expect(diagnostic.hasTierConflict).toBe(true);
    expect(diagnostic.suggestedMinIlvl).toBeUndefined();
    expect([...diagnostic.issuesByTargetIndex.values()]).toMatchObject([
      { kind: 'uncraftable' }, { kind: 'uncraftable' }, { kind: 'tier_unavailable', bestReachableTierAtMaxIlvl: 1 },
    ]);
    expect(buildRepairedRouteGoal({ ...params, strategy: 'auto' })).toMatchObject({ targets: [fire], relaxedCount: 1 });
    expect(diagnoseRouteTargets({ ...params, targets: [fire] }).canAutoRepair).toBe(false);
  });

  it('checks the base minimum and distinct crafted slots', () => {
    const params = { ctx, baseName: 'Siphoning Wand', itemLevel: 1, targets: [prefix('IncreasedMana', 99)] };
    expect(diagnoseRouteTargets(params).suggestedMinIlvl).toBe(11);
    const targets = ['GlobalRunicWardPercent', 'ArmourEnchantmentHeistResistanceModifierEffect']
      .map(group => ({ ...prefix(group, 99), sourcePool: 'alloy' as const }));
    const diagnostic = diagnoseRouteTargets({ baseName, itemLevel: 82, targets, ctx });
    expect([...diagnostic.issuesByTargetIndex]).toEqual([[1, { kind: 'over_capacity' }]]);
  });

  it('recognizes valid iLvl 35 Upgrading Forgemark routes without raising iLvl or relaxing tiers', () => {
    for (const id of ['weapon-sceptre-ilvl35-minion', 'helmet-ilvl35-minion-upgrade']) {
      const recipe = POE2_CRAFT_FORMULA_RECIPES.find(r => r.id === id)!;
      const diagnostic = diagnoseRouteTargets({
        baseName: recipe.baseName,
        itemLevel: recipe.recommendedIlvl,
        targets: recipe.plannerTargets,
        ctx,
      });
      expect(diagnostic.issuesByTargetIndex.size, id).toBe(0);
      expect(diagnostic.canAutoRepair, id).toBe(false);
      expect(diagnostic.suggestedMinIlvl, id).toBeUndefined();
    }
  });

  it('raises past the invalidated Upgrading Forgemark natural iLvl when two upgrades collide at iLvl 35', () => {
    const cases = [
      {
        id: 'weapon-sceptre-ilvl35-minion',
        targets: [
          { side: 'P' as const, group: 'GlobalIncreaseMinionSpellSkillGemLevelWeapon', maxTierRank: 2 },
          { side: 'P' as const, group: 'AlliesInPresenceAllDamage', maxTierRank: 4 },
        ],
        expectedIlvl: 55,
      },
      {
        id: 'helmet-ilvl35-minion-upgrade',
        targets: [
          { side: 'S' as const, group: 'GlobalIncreaseMinionSpellSkillGemLevel', maxTierRank: 1 },
          { side: 'S' as const, group: 'FireResistance', maxTierRank: 5 },
        ],
        expectedIlvl: 41,
      },
    ];
    for (const { id, targets, expectedIlvl } of cases) {
      const recipe = POE2_CRAFT_FORMULA_RECIPES.find(r => r.id === id)!;
      const params = { baseName: recipe.baseName, itemLevel: 35, targets, ctx };
      const diag = diagnoseRouteTargets(params);
      expect(diag.hasIlvlConflict, id).toBe(true);
      expect(diag.suggestedMinIlvl, id).toBe(expectedIlvl);

      for (const strategy of ['auto', 'raise_ilvl'] as const) {
        const repaired = buildRepairedRouteGoal({ ...params, strategy });
        expect(repaired.itemLevel, `${id} ${strategy}`).toBe(expectedIlvl);
        expect(repaired.raisedIlvlFrom, `${id} ${strategy}`).toBe(35);
        expect(repaired.relaxedCount, `${id} ${strategy}`).toBe(0);
        expect(repaired.removedCount, `${id} ${strategy}`).toBe(0);
        expect(diagnoseRouteTargets({ ...params, ...repaired }).issuesByTargetIndex.size, `${id} ${strategy} recheck`).toBe(0);
        expect(solveCraftingRoutes({ baseName: recipe.baseName, ...repaired }, ctx).feasible, `${id} ${strategy} solve`).toBe(true);
      }

      // Relax Tiers keeps iLvl 35 so the first target retains Upgrading Forgemark and only the second relaxes.
      const relaxed = buildRepairedRouteGoal({ ...params, strategy: 'relax_tiers' });
      expect(relaxed.itemLevel, `${id} relax`).toBe(35);
      expect(relaxed.relaxedCount, `${id} relax`).toBe(1);
      expect(diagnoseRouteTargets({ ...params, ...relaxed }).issuesByTargetIndex.size, `${id} relax recheck`).toBe(0);
      expect(solveCraftingRoutes({ baseName: recipe.baseName, ...relaxed }, ctx).feasible, `${id} relax solve`).toBe(true);
    }
  });

  it('accounts for implicit Breach prefix, fixed-vs-flexible family conflicts, and preserves unknown targets on Raise/Relax', () => {
    const plus4 = POE2_CRAFT_FORMULA_RECIPES.find(r => r.id === 'amulet-endgame-plus4-spirit')!;
    const breachParams = {
      baseName: plus4.baseName,
      itemLevel: 82,
      targets: [...plus4.plannerTargets, prefix('IncreasedLife', 2), prefix('IncreasedMana', 2)],
      promoteSkillPlusOneViaBreach: true,
      ctx,
    };
    const breachDiag = diagnoseRouteTargets(breachParams);
    expect(breachDiag.hasCapacityOrDuplicateConflict).toBe(true);
    expect(breachDiag.issuesByTargetIndex.get(breachParams.targets.length - 1)).toEqual({ kind: 'over_capacity' });
    const breachRepaired = buildRepairedRouteGoal({ ...breachParams, strategy: 'auto' });
    expect(solveCraftingRoutes({ baseName: plus4.baseName, promoteSkillPlusOneViaBreach: true, ...breachRepaired }, ctx).feasible).toBe(true);

    const flexOverlap = {
      baseName,
      itemLevel: 82,
      targets: [prefix('IncreasedLife', 2)],
      flexibleGroups: [{
        id: 'life-only', groups: ['IncreasedLife'], side: 'P' as const,
        minCount: 1, maxTierRank: 2, labelEn: 'Life', labelZh: '生命', labelZhTw: '生命',
      }],
      ctx,
    };
    const flexDiag = diagnoseRouteTargets(flexOverlap);
    expect(flexDiag.hasCapacityOrDuplicateConflict).toBe(true);
    expect(flexDiag.issuesByTargetIndex.get(0)).toEqual({ kind: 'duplicate' });
    const flexRepaired = buildRepairedRouteGoal({ ...flexOverlap, strategy: 'auto' });
    expect(flexRepaired.targets).toHaveLength(0);
    expect(solveCraftingRoutes({ baseName, flexibleGroups: flexOverlap.flexibleGroups, ...flexRepaired }, ctx).feasible).toBe(true);

    const unknownTarget = { side: 'P' as const, group: 'LegacyUnmatchedMod', maxTierRank: 1 };
    const mixed = { baseName, itemLevel: 70, targets: [fire, unknownTarget], ctx };
    const raised = buildRepairedRouteGoal({ ...mixed, strategy: 'raise_ilvl' });
    expect(raised.itemLevel).toBe(82);
    expect(raised.targets).toContainEqual(unknownTarget);
    const relaxed = buildRepairedRouteGoal({ ...mixed, strategy: 'relax_tiers' });
    expect(relaxed.targets).toContainEqual(unknownTarget);
    expect(relaxed.relaxedCount).toBe(1);
  });

  it('recognizes, keeps and solves all 9 Attribute Essence outcomes (Strength/Dexterity/Intelligence) and Perfect % Attribute Amulet outcomes', () => {
    const magicRing = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    const tiers = [
      ['CurrencyLesserEssenceAttribute', 3],
      ['CurrencyEssenceAttribute', 2],
      ['CurrencyGreaterEssenceAttribute', 1],
    ] as const;
    const rolls = [
      [0, 'Strength'],
      [0.5, 'Dexterity'],
      [0.999, 'Intelligence'],
    ] as const;
    for (const [essId, expectedRank] of tiers) {
      for (const [rollVal, expectedGroup] of rolls) {
        const applied = applyCraftAction(magicRing, { kind: 'essence', id: essId }, [], ctx, () => rollVal);
        expect(applied.ok, `${essId}@${rollVal}`).toBe(true);
        const extracted = extractTargetsFromItemState(applied.nextState, ctx);
        expect(extracted, `${essId}@${rollVal}`).toMatchObject([{
          side: 'S',
          group: expectedGroup,
          maxTierRank: expectedRank,
          sourcePool: 'essence',
        }]);
        const diag = diagnoseRouteTargets({ baseName: 'Gold Ring', itemLevel: 82, targets: extracted, ctx });
        expect(diag.issuesByTargetIndex.size, `${essId}@${rollVal} diag`).toBe(0);
        expect(diag.canAutoRepair, `${essId}@${rollVal} auto`).toBe(false);
        const auto = buildRepairedRouteGoal({ baseName: 'Gold Ring', itemLevel: 82, targets: extracted, ctx, strategy: 'auto' });
        expect(auto.removedCount, `${essId}@${rollVal} removed`).toBe(0);
        expect(auto.targets, `${essId}@${rollVal} targets`).toEqual(extracted);

        const goal = { baseName: 'Gold Ring', itemLevel: 82, targets: extracted };
        const solved = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
        expect(solved.feasible, `${essId}@${rollVal} solve`).toBe(true);
        expect(solved.routes.length, `${essId}@${rollVal} routes`).toBeGreaterThan(0);
        const concrete = simulateCraftRouteTrials(solved.routes[0]!, goal, DEFAULT_CRAFT_PRICES, ctx, {
          trials: 10,
          mode: 'concrete',
          maxStepsPerTrial: 40,
          seed: 7,
        });
        expect(concrete.completedTrials, `${essId}@${rollVal} concrete`).toBe(10);
      }
    }

    // Perfect Essence of the Infinite on Amulet rolls PercentageStrength / PercentageDexterity / PercentageIntelligence.
    for (const group of ['PercentageStrength', 'PercentageDexterity', 'PercentageIntelligence'] as const) {
      const targets: CraftTargetAffix[] = [{ side: 'S', group, maxTierRank: 1, sourcePool: 'essence' }];
      const diag = diagnoseRouteTargets({ baseName: 'Solar Amulet', itemLevel: 82, targets, ctx });
      expect(diag.issuesByTargetIndex.size, group).toBe(0);
      const solved = solveCraftingRoutes({ baseName: 'Solar Amulet', itemLevel: 82, targets }, ctx, DEFAULT_CRAFT_PRICES);
      expect(solved.feasible, group).toBe(true);
    }
  });
});

it.each([
  ['en', 'Official Formulas', 'Auto-Fix Goal &amp; Solve', 'Unavailable on this base'],
  ['zh-CN', '官方公式宝典', '一键修复目标并重新规划', '当前底材不可生成'],
  ['zh-TW', '官方公式寶典', '一鍵修復目標並重新規劃', '目前基底無法生成'],
] as const)('renders localized filters, recovery actions and quick start in %s', (locale, title, fix, badge) => {
  const props = { open: true, locale, ctx, onClose: vi.fn() };
  const book = renderToStaticMarkup(createElement(CraftingFormulaBookModal, {
    ...props, recipes: POE2_CRAFT_FORMULA_RECIPES, onLoadStarterIntoWorkbench: vi.fn(), onOpenRecipeInPlanner: vi.fn(),
  }));
  expect(book).toContain(`${title} (${POE2_CRAFT_FORMULA_RECIPES.length})`);
  expect(book).toMatch(/data-testid="formula-mobile-filters-toggle"[^>]*aria-expanded="false"/);
  const planner = { ...props, onOpenFormulaBook: vi.fn(), onStartGuidedRoute: vi.fn() };
  const failed = renderToStaticMarkup(createElement(CraftingRoutePlannerModal, {
    ...planner, currentWorkbenchItem: sampleWand(),
  }));
  expect(failed).toContain('craft-route-autofix-btn');
  expect(failed).toContain('craft-route-remove-uncraftable-btn');
  expect(failed).toContain(fix);
  expect(failed.split(badge)).toHaveLength(3);
  const lowLevel = renderToStaticMarkup(createElement(CraftingRoutePlannerModal, {
    ...planner, currentWorkbenchItem: createBlankCraftingItem(baseName, ctx),
    initialRecipe: { ...POE2_CRAFT_FORMULA_RECIPES[0]!, baseName, recommendedIlvl: 70, plannerTargets: [fire, prefix('IncreasedLife')] },
  }));
  expect(lowLevel).toContain('craft-route-raise-ilvl-btn');
  expect(lowLevel).toContain('craft-route-relax-tiers-btn');
  expect(lowLevel).not.toContain('craft-route-remove-uncraftable-btn');
  const empty = renderToStaticMarkup(createElement(CraftingRoutePlannerModal, {
    ...planner, currentWorkbenchItem: createBlankCraftingItem('Siphoning Wand', ctx),
  }));
  expect(empty).toContain('craft-route-quick-start');
  const wand = POE2_CRAFT_FORMULA_RECIPES.find(r => r.baseName === 'Attuned Wand')!;
  expect(empty).toContain(locale === 'en' ? wand.titleEn : locale === 'zh-CN' ? wand.titleZh : wand.titleZhTw);
  expect(empty).not.toContain('craft-route-autofix-btn');
  expect(book + failed + lowLevel + empty).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
});
