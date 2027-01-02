import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  adviseLiveNextStep, applyCraftAction, buildCraftDataContext, createBlankCraftingItem, createFormulaStarterItem,
  DEFAULT_CRAFT_PRICES, expandGoalTargets, getMaterialPriceEx, instantiateRolledMod, POE2_CRAFT_FORMULA_RECIPES,
  simulateCraftRouteTrials, solveCraftingRoutes,
  type CraftDataContext, type CraftRouteGoal, type CraftRouteSolution,
} from '../index.js';
import { previewRecombine } from '../endgameOps.js';
import { resolveAllEssenceConcreteMods } from '../operations.js';

let ctx: CraftDataContext;
const prices = DEFAULT_CRAFT_PRICES;
const base = { baseName: 'Crimson Amulet', itemLevel: 82 };
const prefix = (group: string) => ({ group, side: 'P' as const, maxTierRank: 1 });
const suffix = (group: string) => ({ group, side: 'S' as const, maxTierRank: 1 });

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

function mod(id: string, side: 'P' | 'S' = 'P', tag = 'life'): CraftDataContext['mods'][number] {
  return { id, p: 'item', t: side, lv: 1, g: id, s: ['+(1-10) to maximum Life'], w: { default: 1 }, tags: [tag] };
}

function tiny(mods: CraftDataContext['mods'], essences: CraftDataContext['essences'] = []): CraftDataContext {
  return {
    ...ctx, mods, modsByPool: undefined, modById: new Map(mods.map((m) => [m.id, m])),
    essences, essenceById: new Map(essences.map((e) => [e.id, e])),
    meta: { ...ctx.meta, familyWeights: {}, modWeights: {}, bones: [], catalysts: [], fluxes: [], marks: [] },
  };
}

function expectCompletePath(route: CraftRouteSolution, promotion: boolean) {
  const { startKey, stateActionByKey, transitionsByKey, stateValueByKey } = route.policy;
  let keys = new Set([startKey!]);
  for (const step of route.steps) {
    const next = new Set<string>();
    for (const key of keys) {
      if (stateActionByKey.get(key) !== step.actionSpec) continue;
      for (const edge of transitionsByKey!.get(key)!) if (edge.prob > 0) next.add(edge.key);
    }
    keys = next;
  }
  expect([...keys].some((key) => promotion ? key === 'PROMOTED_GOAL' :
    key.startsWith('R:63:') && !stateActionByKey.has(key) && stateValueByKey.get(key) === 0)).toBe(true);
}

describe('PoE 2 full six-affix roadmaps and cost distributions', () => {
  const goals: CraftRouteGoal[] = [
    {
      baseName: 'Warmonger Bow', itemLevel: 82,
      targets: [
        ...['LocalPhysicalDamage', 'LocalPhysicalDamagePercent', 'LocalIncreasedPhysicalDamagePercentAndAccuracyRating'].map(prefix),
        ...['LocalIncreasedAttackSpeed', 'LocalCriticalStrikeChance', 'GlobalIncreaseProjectileSkillGemLevelWeapon'].map(suffix),
      ],
    },
    {
      baseName: 'Solar Amulet', itemLevel: 82, promoteSkillPlusOneViaBreach: true,
      targets: [prefix('BaseSpirit'), prefix('IncreasedLife'), suffix('GlobalIncreaseSpellSkillGemLevel'),
        suffix('CriticalStrikeChance'), suffix('IncreasedCastSpeed')],
    },
  ];
  it.each(goals)('follows the policy through the rare finish on $baseName', (goal) => {
    const { routes } = solveCraftingRoutes(goal, ctx);
    const optimal = routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(optimal.steps.length).toBeGreaterThan(3);
    expect(optimal.steps.some((s) => s.phaseEn === 'Rare Endgame Finish')).toBe(true);
    if (goal.promoteSkillPlusOneViaBreach) {
      expect(optimal.expectedTotalActions).toBeGreaterThan(4000);
      expect(optimal.steps.at(-1)?.actionSpec.action?.kind).toBe('catalyst');
    }
    expect(routes.some((r) => r.strategyId === 'budget_progressive')).toBe(true);
    for (const route of routes) {
      expectCompletePath(route, !!goal.promoteSkillPlusOneViaBreach);
      expect(route.p50CostEx).toBeLessThanOrEqual(route.expectedCostEx * 1.05);
      expect(route.p50CostEx).toBeLessThanOrEqual(route.p90CostEx);
      const report = simulateCraftRouteTrials(route, goal, prices, ctx, { trials: 500 });
      expect(report.completedTrials).toBe(500);
      expect(report.p50CostEx).toBe(route.p50CostEx);
      expect(report.p90CostEx).toBe(route.p90CostEx);
      expect(Math.abs(report.meanCostEx / route.expectedCostEx - 1)).toBeLessThan(0.15);
      expect(Math.abs(report.avgActions / route.expectedTotalActions - 1)).toBeLessThan(0.15);
      if (route === optimal) expect(report.avgResets).toBeGreaterThan(0);
    }
  }, 45_000);
});

describe('Interactive trials', () => {
  it.each(['compressed', 'concrete'] as const)('honors seed, budget and histogram in %s mode', (mode) => {
    const data = tiny([mod('Hit'), mod('Miss')]);
    const goal = { ...base, targets: [prefix('Hit')] };
    const table = { ...prices, whiteBaseCost: 0.001, materials: { ...prices.materials, OrbofAlchemy: 100 } };
    const route = solveCraftingRoutes(goal, data, table).routes[0]!;
    const opts = { trials: 100, seed: 37, mode, maxStepsPerTrial: 50 };
    const report = simulateCraftRouteTrials(route, goal, table, data, opts);
    expect(report).toEqual(simulateCraftRouteTrials(route, goal, table, data, opts));
    expect(report.completedTrials).toBe(100);
    expect(report.avgResets).toBeGreaterThan(0);
    expect(report.brickRate).toBe(0);
    expect(report.meanCostEx).toBeCloseTo(route.expectedCostEx, 1);
    expect(report.histogram).toHaveLength(10);
    expect(report.histogram.reduce((sum, bin) => sum + bin.count, 0)).toBe(100);
    expect(report.histogram.reduce((sum, bin) => sum + bin.pct, 0)).toBeCloseTo(100);
    const q = [report.minCostEx, report.p10CostEx, report.p25CostEx, report.p50CostEx, report.p75CostEx,
      report.p90CostEx, report.p95CostEx, report.p99CostEx, report.maxCostEx];
    expect(q).toEqual([...q].sort((a, b) => a - b));
    const capped = simulateCraftRouteTrials(route, goal, table, data, { ...opts, maxStepsPerTrial: 1 });
    expect(capped.truncatedTrials).toBeGreaterThan(0);
    expect(capped.avgActions).toBe(1);
    expect(capped.maxCostEx).toBeCloseTo(0.021);
  });

  it('samples very long self-loops geometrically and charges each actual attempt', () => {
    const data = tiny([mod('Hit')]);
    const goal = { ...base, targets: [prefix('Hit')] };
    const route = solveCraftingRoutes(goal, data).routes[0]!;
    const key = route.policy.startKey!;
    const target = route.policy.transitionsByKey!.get(key)![0]!.key;
    route.policy.transitionsByKey = new Map([[key, [{ key, prob: 0.99999 }, { key: target, prob: 0.00001 }]]]);
    const report = simulateCraftRouteTrials(route, goal, prices, data, { trials: 10001 });
    expect(report.completedTrials).toBe(10000);
    expect(report.avgActions / 100000).toBeCloseTo(1, 1);
    expect(report.meanCostEx).toBeCloseTo(prices.whiteBaseCost + report.avgActions * route.steps[0]!.attemptCostEx);
    expect(report.p50CostEx).toBeLessThan(report.meanCostEx);
    const capped = simulateCraftRouteTrials(route, goal, prices, data, { trials: 1, maxStepsPerTrial: 3 });
    expect(capped).toMatchObject({ truncatedTrials: 1, avgActions: 3, brickRate: 0 });
  });

  it('starts concrete trials from the provided item without mutating or repurchasing it', () => {
    const data = tiny([mod('Keep'), mod('Finish', 'S')]);
    const startingItem = createBlankCraftingItem(base.baseName, data, { rarity: 'RARE' });
    startingItem.prefixes.push(instantiateRolledMod(data.mods[0]!, 'P', () => 0));
    const goal = { ...base, startingItem, targets: [prefix('Keep'), suffix('Finish')] };
    const routes = solveCraftingRoutes(goal, data).routes;
    for (const strategy of ['current_item_start', 'pre_fractured']) {
      const route = routes.find((r) => r.strategyId === strategy)!;
      const report = simulateCraftRouteTrials(route, goal, prices, data, { mode: 'concrete', trials: 3 });
      expect(report).toMatchObject({ completedTrials: 3, meanCostEx: route.expectedCostEx, avgActions: 1 });
    }
    expect(startingItem.suffixes).toHaveLength(0);
    const current = routes.find((r) => r.strategyId === 'current_item_start')!;
    const destroyed = { ...goal, startingItem: { ...startingItem, destroyed: true } };
    expect(simulateCraftRouteTrials(current, destroyed, prices, data, { mode: 'concrete', trials: 2 }).brickRate).toBe(1);
  });
});

describe('PoE 2 goal analysis and policy state', () => {
  it('prices the new materials and respects an explicit Divine price', () => {
    expect(prices.materials).toMatchObject({
      VaalInfuser: 25, ArchitectsOrb: 120, VaalCultivationOrb: 85, HinekorasLock: 350,
      OmenofRecombination: 180, OrbofChance: 2,
    });
    const edited = { ...prices, divineToExalt: 180 };
    expect(getMaterialPriceEx('DivineOrb', edited)).toBe(180);
    expect(getMaterialPriceEx('DivineOrb', { ...edited, materials: {} })).toBe(180);
    expect(getMaterialPriceEx('DivineOrb', { ...edited, materials: { DivineOrb: 125 } })).toBe(125);
  });

  it('requires two distinct resistance families and counts the union only once per roll', () => {
    const groups = ['FireResistance', 'ColdResistance', 'LightningResistance'];
    const data = tiny([...groups, 'Junk'].map((g) => mod(g, 'S')));
    const flex = { id: 'resist', side: 'S' as const, groups, minCount: 2, maxTierRank: 1,
      labelEn: 'Elemental resistances', labelZh: '元素抗性', labelZhTw: '元素抗性' };
    const goal = { ...base, targets: [], flexibleGroups: [flex] };
    expect(expandGoalTargets(goal)).toHaveLength(2);
    expect(expandGoalTargets({ ...goal, flexibleGroups: [{ ...flex, minCount: 10 }] })).toHaveLength(3);
    const table = { ...prices, materials: { ...prices.materials, OrbofAlchemy: 1000 } };
    const route = solveCraftingRoutes(goal, data, table).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const edges = route.policy.transitionsByKey!.get(route.policy.startKey!)!;
    expect(edges.find((e) => e.key === 'M:1:0:0:0')?.prob).toBeCloseTo(0.75);
    const state = createBlankCraftingItem(base.baseName, data, { rarity: 'RARE' });
    const affix = (idx: number) => instantiateRolledMod(data.mods[idx]!, 'S', () => 0, { tierRank: 1 });
    state.suffixes = [affix(0), affix(0)];
    expect(adviseLiveNextStep(state, route, goal, data).matchedTargetIndices).toEqual([0]);
    state.suffixes = [affix(0), affix(2)];
    expect(adviseLiveNextStep(state, route, goal, data).goalCompleted).toBe(true);
    expect(solveCraftingRoutes(goal, tiny([mod(groups[0]!, 'S')])).feasible).toBe(false);
  });

  it('keeps Serle and Thrud socket effects on the reference bow', () => {
    const baseName = 'Warmonger Bow';
    const item = createBlankCraftingItem(baseName, ctx, { rarity: 'RARE', itemLevel: 82 });
    const startingItem = { ...item, runes: ["Serle's Triumph", "Thrud's Might"], socketCount: 2 };
    const targets = ['DestructionInfluencePhysicalModifierEffect', 'Dexterity',
      'LocalCriticalStrikeChance', 'LocalIncreasedAttackSpeed'].map((group) => ({ ...suffix(group), maxTierRank: 99 }));
    const goal = { baseName, itemLevel: 82, targets };
    expect(solveCraftingRoutes(goal, ctx).feasible).toBe(false);
    expect(solveCraftingRoutes({ ...goal, startingItem }, ctx).feasible).toBe(true);
    expect(solveCraftingRoutes({ ...goal, startingItem: { ...item, suffixLimitBonus: 1 } }, ctx).feasible).toBe(false);
  });

  it('allows two exclusive swaps with Astrid or a crafted limit bonus', () => {
    const swaps = ['First', 'Second'].map((id) => ({ ...mod(id), p: 'essence' as const, t: 'E' as const }));
    const data = tiny([...swaps, mod('Junk'), mod('Other', 'S')], swaps.map(({ id }) => ({
      id, en: id, type: 'Test', tier: 'perfect', lv: 1, mods: { Amulet: id },
    })));
    const goal = { ...base, targets: swaps.map((m) => ({ ...prefix(m.g), sourcePool: 'essence' as const })) };
    expect(solveCraftingRoutes(goal, data).feasible).toBe(false);
    const item = createBlankCraftingItem(base.baseName, data, { rarity: 'RARE' });
    for (const bonus of [{ runes: ["Astrid's Creativity"], socketCount: 1 }, { craftedLimitBonus: 1 }]) {
      expect(solveCraftingRoutes({ ...goal, startingItem: { ...item, ...bonus } }, data).feasible).toBe(true);
    }
  });

  it.each(['perfect', 'corrupted', 'greater'] as const)('checks the natural rank of %s Essences', (tier) => {
    const data = tiny([mod('Low'), { ...mod('High'), lv: 70, g: 'Low' }, mod('Junk', 'S')], [
      { id: 'Test', en: 'Test', type: 'Test', tier, lv: 1, mods: { Amulet: 'Low' } },
    ]);
    const target = prefix('Low');
    const solve = (goal: CraftRouteGoal) => solveCraftingRoutes(goal, data).routes[0]!.policy.targetMeta[0]!;
    const field = tier === 'greater' ? 'upgradeEssences' : 'swapEssences';
    expect(solve({ ...base, targets: [target] })[field]).toHaveLength(0);
    expect(solve({ ...base, targets: [{ ...target, maxTierRank: 2 }] })[field][0]?.grantedTierRank).toBe(2);
    expect(solve({ ...base, targets: [{ ...target, sourcePool: 'essence' }] })[field]).toHaveLength(1);
  });

  it('only enables tag-filtered Coronation and Exaltation with legacy Omens opted in', () => {
    const data = tiny([mod('Keep'), mod('Hit', 'S'), mod('Miss', 'S', 'fire'), mod('Other', 'P', 'fire')]);
    const regal = 'OmenofHomogenisingCoronation', exalt = 'OmenofHomogenisingExaltation';
    const table = { ...prices, materials: { ...prices.materials, [regal]: 0.001, [exalt]: 0.001 } };
    const goal = { ...base, targets: [prefix('Keep'), suffix('Hit')] };
    for (const allowLegacyOmens of [undefined, false, true]) {
      const routes = solveCraftingRoutes({ ...goal, allowLegacyOmens }, data, table).routes;
      const policy = routes.find((r) => r.strategyId === 'optimal_mdp')!.policy;
      for (const [state, id] of [['M:1:0:1:0', regal], ['R:1:0:0:0', exalt]] as const) {
        expect(policy.stateActionByKey.get(state)?.omenIds.includes(id)).toBe(!!allowLegacyOmens);
        if (allowLegacyOmens) expect(policy.transitionsByKey!.get(state)).toHaveLength(1);
      }
    }
  });

  it.each(['OrbofAnnulment', 'ChaosOrb'] as const)('clears lost Desecrated and crafted targets after %s', (orb) => {
    const data = tiny([mod('Hit'), mod('Goal'), mod('Junk'), mod('Other', 'S')], [
      { id: 'Swap', en: 'Swap', type: 'Test', tier: 'perfect', lv: 1, mods: { Amulet: 'Hit' } },
    ]);
    data.meta.bones = [{ ...ctx.meta.bones[0]!, id: 'Bone', targetGroup: 'accessory', minLevel: 0, maxItemLevel: 100 }];
    const table = { ...prices, whiteBaseCost: 1000, materials: { ...prices.materials, [orb]: 0.001, Bone: 1000 } };
    const goal = { ...base, targets: [prefix('Hit'), prefix('Goal')] };
    const route = solveCraftingRoutes(goal, data, table).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    for (const key of ['R:1:2:3:2', 'R:1:2:3:0:c1']) {
      const { stateActionByKey, transitionsByKey } = route.policy;
      expect(stateActionByKey.get(key)?.action).toEqual({ kind: 'currency', id: orb });
      const lost = transitionsByKey!.get(key)!.filter((e) => !(Number(e.key.split(':')[1]) & 1));
      expect(lost.length).toBeGreaterThan(0);
      expect(lost.every((e) => e.key.endsWith(':0'))).toBe(true);
    }
  });

  it.each(['item', undefined, 'essence'] as const)(
    'evaluates +25 Essence Strength against the %s T1 goal in live advice and current-item routes',
    (sourcePool) => {
      const goal: CraftRouteGoal = {
        baseName: 'Gold Ring', itemLevel: 82, targets: [{ ...suffix('Strength'), sourcePool }],
      };
      const magic = createBlankCraftingItem(goal.baseName, ctx, { itemLevel: goal.itemLevel, rarity: 'MAGIC' });
      magic.prefixes.push(instantiateRolledMod(ctx.modById.get('IncreasedLife1')!, 'P', () => 0));
      const result = applyCraftAction(magic, { kind: 'essence', id: 'CurrencyGreaterEssenceAttribute' }, [], ctx, () => 0);
      expect(result.ok).toBe(true);
      const startingItem = result.nextState;
      expect(startingItem.suffixes[0]).toMatchObject({
        modId: 'EssenceDisplayAttributes3', pool: 'essence', isEssence: true, tierRank: 1, enLines: ['+25 to Strength'],
      });

      const optimal = solveCraftingRoutes(goal, ctx).routes.find(r => r.strategyId === 'optimal_mdp')!;
      const live = adviseLiveNextStep(startingItem, optimal, goal, ctx);
      const current = solveCraftingRoutes({ ...goal, startingItem }, ctx).routes.find(r => r.strategyId === 'current_item_start')!;
      expect(live.goalCompleted).toBe(sourcePool === 'essence');
      if (sourcePool === 'essence') {
        expect(current.steps).toHaveLength(0);
        expect(current.expectedCostEx).toBe(0);
      } else {
        expect(current.steps.length).toBeGreaterThan(0);
        expect(current.expectedCostEx).toBeGreaterThan(0);
      }
    },
  );

  it.each([
    { itemLevel: 82, maxTierRank: 2, expectedComplete: false },
    { itemLevel: 82, maxTierRank: 3, expectedComplete: true },
    { itemLevel: 82, maxTierRank: 99, expectedComplete: true },
    { itemLevel: 55, maxTierRank: 3, expectedComplete: true },
    { itemLevel: 55, maxTierRank: 99, expectedComplete: true },
  ] as const)(
    'matches concrete Essence attribute rolls to absolute natural tiers at iLvl $itemLevel (<= T$maxTierRank)',
    ({ itemLevel, maxTierRank, expectedComplete }) => {
      for (const [group, rngValue] of [
        ['Strength', 0],
        ['Dexterity', 0.5],
        ['Intelligence', 0.999],
      ] as const) {
        const magic = createBlankCraftingItem('Gold Ring', ctx, { itemLevel, rarity: 'MAGIC' });
        magic.prefixes.push(instantiateRolledMod(ctx.modById.get('IncreasedLife1')!, 'P', () => 0));
        const rolled = applyCraftAction(
          magic,
          { kind: 'essence', id: 'CurrencyGreaterEssenceAttribute' },
          [],
          ctx,
          () => rngValue,
        );
        expect(rolled.ok).toBe(true);
        const startingItem = rolled.nextState;
        expect(startingItem.suffixes[0]?.group).toBe(group);

        for (const sourcePool of [undefined, 'item'] as const) {
          const goal: CraftRouteGoal = {
            baseName: 'Gold Ring',
            itemLevel,
            targets: [{ side: 'S', group, maxTierRank, ...(sourcePool ? { sourcePool } : {}) }],
          };
          const optimal = solveCraftingRoutes(goal, ctx).routes.find((r) => r.strategyId === 'optimal_mdp')!;
          const live = adviseLiveNextStep(startingItem, optimal, goal, ctx);
          const current = solveCraftingRoutes({ ...goal, startingItem }, ctx).routes.find(
            (r) => r.strategyId === 'current_item_start',
          )!;
          expect(live.goalCompleted, `${group} iLvl=${itemLevel} T${maxTierRank} pool=${sourcePool}`).toBe(
            expectedComplete,
          );
          if (expectedComplete) {
            expect(current.steps).toHaveLength(0);
            expect(current.expectedCostEx).toBe(0);
          } else {
            expect(current.steps.length).toBeGreaterThan(0);
            expect(current.expectedCostEx).toBeGreaterThan(0);
          }
        }
      }
    },
  );

  it.each([['Gold Ring', 'Strength8'], ['Fine Belt', 'Strength9']])(
    'accepts natural T1 Strength on a %s in live advice and current-item routes',
    (baseName, modId) => {
      const goal: CraftRouteGoal = { baseName, itemLevel: 82, targets: [{ ...suffix('Strength'), sourcePool: 'item' }] };
      const optimal = solveCraftingRoutes(goal, ctx).routes.find(r => r.strategyId === 'optimal_mdp')!;
      const tier = optimal.policy.targetMeta[0]!.naturalTiers[0].find(t => t.rank === 1)!;
      expect(tier.mod.id).toBe(modId);
      const startingItem = createBlankCraftingItem(baseName, ctx, { itemLevel: 82, rarity: 'MAGIC' });
      startingItem.suffixes.push(instantiateRolledMod(tier.mod, 'S', () => 0, { tierRank: tier.rank }));
      expect(adviseLiveNextStep(startingItem, optimal, goal, ctx).goalCompleted).toBe(true);
      const current = solveCraftingRoutes({ ...goal, startingItem }, ctx).routes.find(r => r.strategyId === 'current_item_start')!;
      expect(current.steps).toHaveLength(0);
      expect(current.expectedCostEx).toBe(0);
    },
  );

  it('solves Recombinator routes for two flat Attribute Essence targets across all three tiers', () => {
    for (const [essId, maxTierRank] of [
      ['CurrencyLesserEssenceAttribute', 3],
      ['CurrencyEssenceAttribute', 2],
      ['CurrencyGreaterEssenceAttribute', 1],
    ] as const) {
      const goal: CraftRouteGoal = {
        baseName: 'Gold Ring',
        itemLevel: 82,
        targets: [
          { side: 'S', group: 'Strength', maxTierRank, sourcePool: 'essence' },
          { side: 'S', group: 'Dexterity', maxTierRank, sourcePool: 'essence' },
        ],
      };
      const solved = solveCraftingRoutes(goal, ctx, prices);
      expect(solved.feasible, essId).toBe(true);
      const recomb = solved.routes.find((r) => r.strategyId === 'recombinator');
      expect(recomb, essId).toBeDefined();
      expect(recomb!.steps.at(-1)!.stepProgressProb, essId).toBeGreaterThan(0.7);
    }
  });

  it('keeps percentage Attribute Essence rolls in their individual exclusion families', () => {
    const itemA = createBlankCraftingItem(base.baseName, ctx, { ...base, rarity: 'RARE' });
    const itemB = createBlankCraftingItem(base.baseName, ctx, { ...base, rarity: 'RARE' });
    const essence = ctx.essenceById.get('CurrencyPerfectEssenceAttribute')!;
    const outcomes = resolveAllEssenceConcreteMods(essence, itemA, ctx);
    const roll = (group: string) => instantiateRolledMod(outcomes.find(({ mod }) => mod.g === group)!.mod, 'S', () => 0.5);
    const strength = roll('PercentageStrength');
    const dexterity = roll('PercentageDexterity');
    itemA.suffixes.push(strength);
    expect(resolveAllEssenceConcreteMods(essence, itemA, ctx).map(({ mod, probability }) => [mod.g, probability]))
      .toEqual([['PercentageDexterity', 0.5], ['PercentageIntelligence', 0.5]]);
    itemB.suffixes.push(dexterity);
    const input = { itemA, itemB, selectedAUids: [strength.uid], selectedBUids: [dexterity.uid] };
    expect(previewRecombine(input, ctx).valid).toBe(true);
    const duplicate = roll('PercentageStrength');
    itemB.suffixes = [duplicate];
    expect(previewRecombine({ ...input, selectedBUids: [duplicate.uid] }, ctx)).toMatchObject({
      valid: false, reasonEn: 'Selected modifiers share a family.',
    });
  });

  it('rejects amulet skill-level targets whose different groups share a family', () => {
    const goal = { ...base, targets: [
      suffix('GlobalIncreaseSpellSkillGemLevel'),
      suffix('GlobalIncreaseProjectileSkillGemLevel'),
    ] };
    expect(solveCraftingRoutes(goal, ctx, prices)).toMatchObject({ feasible: false, routes: [] });
  });

  it('matches concrete sibling-attribute odds (50% Dex, 0% Str) and expected cost on a Magic Gold Ring with natural T1 Strength', () => {
    const strMod = ctx.mods.find((m) => m.id === 'Strength8')!;
    const startItem = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    startItem.suffixes.push(instantiateRolledMod(strMod, 'S', () => 0.5, { tierRank: 1 }));

    // Case 1: Targeting Lesser Essence Dexterity while holding natural T1 Strength -> 50% hit (not 33%).
    const dexGoal: CraftRouteGoal = {
      baseName: 'Gold Ring',
      itemLevel: 82,
      startingItem: startItem,
      targets: [{ side: 'S', group: 'Dexterity', maxTierRank: 3, sourcePool: 'essence' }],
    };
    const dexSolved = solveCraftingRoutes(dexGoal, ctx, prices);
    const dexCurrent = dexSolved.routes.find((r) => r.strategyId === 'current_item_start')!;
    const dexOptimal = dexSolved.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(dexCurrent.steps[0]?.stepProgressProb).toBeCloseTo(0.5, 4);
    expect(dexCurrent.steps[0]?.actionSpec.labelEn).toContain('50%');
    const dexLiveCurrent = adviseLiveNextStep(startItem, dexCurrent, dexGoal, ctx);
    const dexLiveOptimal = adviseLiveNextStep(startItem, dexOptimal, dexGoal, ctx);
    expect(dexLiveCurrent.stepProgressProb).toBeCloseTo(0.5, 4);
    expect(dexLiveOptimal.stepProgressProb).toBeCloseTo(0.5, 4);
    expect(dexLiveOptimal.recommendedSpec?.labelEn).toContain('50%');
    const dexConcrete = simulateCraftRouteTrials(dexCurrent, dexGoal, prices, ctx, {
      mode: 'concrete', trials: 800, seed: 42,
    });
    expect(dexConcrete.completedTrials).toBe(800);
    expect(Math.abs(dexCurrent.expectedCostEx - dexConcrete.meanCostEx) / dexConcrete.meanCostEx).toBeLessThan(0.08);

    // Case 2: Targeting Lesser Essence Strength while holding natural T1 Strength -> 0% hit -> resets base instead of rolling dead Essence.
    const strGoal: CraftRouteGoal = {
      baseName: 'Gold Ring',
      itemLevel: 82,
      startingItem: startItem,
      targets: [{ side: 'S', group: 'Strength', maxTierRank: 3, sourcePool: 'essence' }],
    };
    const strSolved = solveCraftingRoutes(strGoal, ctx, prices);
    const strCurrent = strSolved.routes.find((r) => r.strategyId === 'current_item_start')!;
    const strOptimal = strSolved.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(strCurrent.steps[0]?.actionSpec.kind).toBe('reset_base');
    const strLiveCurrent = adviseLiveNextStep(startItem, strCurrent, strGoal, ctx);
    const strLiveOptimal = adviseLiveNextStep(startItem, strOptimal, strGoal, ctx);
    expect(strLiveCurrent.recommendedSpec?.kind).toBe('reset_base');
    expect(strLiveOptimal.recommendedSpec?.kind).toBe('reset_base');
    expect(strLiveOptimal.stepProgressProb).toBe(0);
    const strConcrete = simulateCraftRouteTrials(strCurrent, strGoal, prices, ctx, {
      mode: 'concrete', trials: 800, seed: 42,
    });
    expect(strConcrete.completedTrials).toBe(800);
    expect(Math.abs(strCurrent.expectedCostEx - strConcrete.meanCostEx) / strConcrete.meanCostEx).toBeLessThan(0.08);
  }, 45_000);

  it('preserves sibling-attribute odds after target-hitting Augmentation and rejects essence_group_conflict on Magic starts', () => {
    const strMod = ctx.mods.find((m) => m.id === 'Strength8')!;
    const magicStr = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    magicStr.suffixes.push(instantiateRolledMod(strMod, 'S', () => 0.5, { tierRank: 1 }));
    const augHit = applyCraftAction(magicStr, { kind: 'currency', id: 'OrbofAugmentation' }, [], ctx, () => 0.189);
    expect(augHit.ok).toBe(true);
    expect(augHit.addedAffixes[0]?.group).toBe('IncreasedLife');

    // Case 1: Magic [Strength8] + Augmentation hitting IncreasedLife8 -> M:2:0:1:0:start_aug must preserve
    // 50% Dexterity odds (not 33%) and reject 0% Strength (switching to reset_base).
    const dexLifeGoal: CraftRouteGoal = {
      baseName: 'Gold Ring',
      itemLevel: 82,
      startingItem: magicStr,
      targets: [
        { side: 'S', group: 'Dexterity', maxTierRank: 3, sourcePool: 'essence' },
        { side: 'P', group: 'IncreasedLife', maxTierRank: 3, sourcePool: 'item' },
      ],
    };
    const dexLifeCurrent = solveCraftingRoutes(dexLifeGoal, ctx, prices).routes.find((r) => r.strategyId === 'current_item_start')!;
    const dexAugSpec = dexLifeCurrent.policy.stateActionByKey.get('M:2:0:1:0:start_aug');
    expect(dexAugSpec?.labelEn).toContain('50%');
    expect(dexLifeCurrent.policy.stateProgressProbByKey.get('M:2:0:1:0:start_aug')).toBeCloseTo(0.5, 4);
    const dexAugLive = adviseLiveNextStep(augHit.nextState, dexLifeCurrent, dexLifeGoal, ctx);
    expect(dexAugLive.stepProgressProb).toBeCloseTo(0.5, 4);
    expect(dexAugLive.recommendedSpec?.labelEn).toContain('50%');

    const strLifeGoal: CraftRouteGoal = {
      baseName: 'Gold Ring',
      itemLevel: 82,
      startingItem: magicStr,
      targets: [
        { side: 'S', group: 'Strength', maxTierRank: 3, sourcePool: 'essence' },
        { side: 'P', group: 'IncreasedLife', maxTierRank: 3, sourcePool: 'item' },
      ],
    };
    const strLifeCurrent = solveCraftingRoutes(strLifeGoal, ctx, prices).routes.find((r) => r.strategyId === 'current_item_start')!;
    expect(strLifeCurrent.policy.stateActionByKey.get('M:2:0:1:0:start_aug')?.kind).toBe('reset_base');
    expect(adviseLiveNextStep(augHit.nextState, strLifeCurrent, strLifeGoal, ctx).recommendedSpec?.kind).toBe('reset_base');

    // Case 2: Magic [FireResist1 T8] targeting S Essence FireResistance maxTierRank 3 must detect
    // `essence_group_conflict` (not promise CurrencyLesserEssenceFireResist at 100%) and match concrete trials.
    const fireLow = ctx.mods.find((m) => m.id === 'FireResist1')!;
    const magicFire = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    magicFire.suffixes.push(instantiateRolledMod(fireLow, 'S', () => 0.5, { tierRank: 8 }));
    const fireGoal: CraftRouteGoal = {
      baseName: 'Gold Ring',
      itemLevel: 82,
      startingItem: magicFire,
      targets: [{ side: 'S', group: 'FireResistance', maxTierRank: 3, sourcePool: 'essence' }],
    };
    const fireSolved = solveCraftingRoutes(fireGoal, ctx, prices);
    const fireCurrent = fireSolved.routes.find((r) => r.strategyId === 'current_item_start')!;
    const fireOptimal = fireSolved.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(fireCurrent.steps[0]?.actionSpec.kind).toBe('reset_base');
    expect(adviseLiveNextStep(magicFire, fireCurrent, fireGoal, ctx).recommendedSpec?.kind).toBe('reset_base');
    expect(adviseLiveNextStep(magicFire, fireOptimal, fireGoal, ctx).recommendedSpec?.kind).toBe('reset_base');
    const fireConcrete = simulateCraftRouteTrials(fireCurrent, fireGoal, prices, ctx, {
      mode: 'concrete', trials: 600, seed: 42,
    });
    const fireCompressed = simulateCraftRouteTrials(fireCurrent, fireGoal, prices, ctx, {
      mode: 'compressed', trials: 600, seed: 42,
    });
    expect(fireConcrete.completedTrials).toBe(600);
    expect(fireCompressed.completedTrials).toBe(600);
    expect(Math.abs(fireCurrent.expectedCostEx - fireConcrete.meanCostEx) / fireConcrete.meanCostEx).toBeLessThan(0.08);
    expect(Math.abs(fireCurrent.expectedCostEx - fireCompressed.meanCostEx) / fireCompressed.meanCostEx).toBeLessThan(0.08);
  }, 45_000);

  it('models CurrencyCorruptedEssenceAbyss on 1P 3S Sirenscale Gloves at exact 5/8 Prefix and 3/8 Suffix odds', () => {
    const glovesRecipe = POE2_CRAFT_FORMULA_RECIPES.find((r) => r.id === 'gloves-melee-plus2-eldra-endgame')!;
    const starter = createFormulaStarterItem(glovesRecipe, ctx);
    expect(starter.prefixes).toHaveLength(1);
    expect(starter.suffixes).toHaveLength(3);
    // Sanity check real applyCraftAction distribution across all 4 removal victims × 2 side draws = 8 combinations.
    let prefixHits = 0;
    let suffixHits = 0;
    for (let v = 0; v < 4; v++) {
      for (let s = 0; s < 2; s++) {
        let step = 0;
        const rolls = [(v + 0.5) / 4, (s + 0.5) / 2];
        const res = applyCraftAction(starter, { kind: 'essence', id: 'CurrencyCorruptedEssenceAbyss' }, [], ctx, () => rolls[step++] ?? 0.5);
        expect(res.ok).toBe(true);
        if (res.addedAffixes[0]?.side === 'P') prefixHits++;
        else if (res.addedAffixes[0]?.side === 'S') suffixHits++;
      }
    }
    expect(prefixHits).toBe(5);
    expect(suffixHits).toBe(3);

    // Verify MDP swapEssences transitions on 1P 3S without Omens predict 5/8 for Prefix and 3/8 for Suffix.
    const noOmenCtx: CraftDataContext = {
      ...ctx,
      meta: { ...ctx.meta, omens: [] },
    };
    const cheapAbyssPrices = {
      ...prices,
      whiteBaseCost: 1000,
      materials: { ...prices.materials, CurrencyCorruptedEssenceAbyss: 0.01 },
    };
    for (const [side, expectedProb] of [['P', 5 / 8], ['S', 3 / 8]] as const) {
      const goal: CraftRouteGoal = {
        baseName: starter.baseName,
        itemLevel: starter.itemLevel,
        startingItem: starter,
        targets: [{ side, group: 'AbyssTargetMod', maxTierRank: 1, sourcePool: 'essence' }],
      };
      const solved = solveCraftingRoutes(goal, noOmenCtx, cheapAbyssPrices);
      expect(solved.feasible, side).toBe(true);
      const current = solved.routes.find((r) => r.strategyId === 'current_item_start')!;
      expect(current.steps[0]?.actionSpec.action).toEqual({ kind: 'essence', id: 'CurrencyCorruptedEssenceAbyss' });
      expect(current.steps[0]?.stepProgressProb, side).toBeCloseTo(expectedProb, 6);
    }
  });
});
