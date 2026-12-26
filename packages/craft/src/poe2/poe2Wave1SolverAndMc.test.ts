import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  adviseLiveNextStep, buildCraftDataContext, createBlankCraftingItem, DEFAULT_CRAFT_PRICES,
  expandGoalTargets, getMaterialPriceEx, instantiateRolledMod, simulateCraftRouteTrials, solveCraftingRoutes,
  type CraftDataContext, type CraftRouteGoal, type CraftRouteSolution,
} from '../index.js';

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
});
