import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  registerBaseItems,
  registerCraftMeta,
  registerItemMods,
  type CompactBaseItemsPayload,
  type CompactItemModsPayload,
  type CraftMetaPayload,
} from '@webpob/data';
import {
  adviseLiveNextStep,
  analyzeOptimalItemLevels,
  buildRouteDecisionTree,
  POE2_CRAFT_FORMULA_RECIPES,
  applyCraftAction,
  computePoolProbabilities,
  buildCraftDataContext,
  createBlankCraftingItem,
  DEFAULT_CRAFT_PRICES,
  extractTargetsFromItemState,
  getMaterialPriceEx,
  validateCraftAction,
  instantiateRolledMod,
  listAvailableGoalGroups,
  listAvailableTargetGroups,
  solveCraftingRoutes,
  type CraftDataContext,
} from './index.js';

let ctx: CraftDataContext;

beforeAll(() => {
  const dataDir = new URL('../../../apps/web/public/data/', import.meta.url);
  const bases = JSON.parse(
    fs.readFileSync(new URL('poe2-bases.json', dataDir), 'utf8'),
  ) as CompactBaseItemsPayload;
  const itemMods = JSON.parse(
    fs.readFileSync(new URL('poe2-item-mods.json', dataDir), 'utf8'),
  ) as CompactItemModsPayload;
  const craftMeta = JSON.parse(
    fs.readFileSync(new URL('poe2-craft-meta.json', dataDir), 'utf8'),
  ) as CraftMetaPayload;

  registerBaseItems(bases);
  registerItemMods(itemMods);
  registerCraftMeta(craftMeta);

  const built = buildCraftDataContext();
  if (!built) throw new Error('Failed to build CraftDataContext');
  ctx = built;
});

describe('@webpob/craft/solver — Compressed-State MDP Crafting Route Solver (PoE 2 1.0)', () => {
  it('lists normal, Perfect Essence, and Desecrated goal groups and solves a 4-affix PoE 2 1.0 Wand route cleanly with fractured break-even price', () => {
    const available = listAvailableGoalGroups('Attuned Wand', 82, ctx);
    expect(available.length).toBeGreaterThan(20);
    expect(available.some((g) => g.origin === 'normal')).toBe(true);
    expect(available.some((g) => g.origin === 'essence')).toBe(true);
    expect(available.some((g) => g.origin === 'desecrated')).toBe(true);

    const report = solveCraftingRoutes(
      {
        baseName: 'Attuned Wand',
        itemLevel: 82,
        targets: [
          { side: 'P', group: 'WandMoreSpellDamage', maxTierRank: 2 },
          { side: 'P', group: 'GlobalIncreaseLightningSpellSkillGemLevelWeapon', maxTierRank: 1 },
          { side: 'S', group: 'SpellCriticalStrikeChance', maxTierRank: 2 },
          { side: 'S', group: 'IncreasedCastSpeed', maxTierRank: 2 },
        ],
      },
      ctx,
      DEFAULT_CRAFT_PRICES,
    );

    expect(report.feasible).toBe(true);
    expect(report.computeTimeMs).toBeLessThan(5000);
    expect(report.routes.length).toBeGreaterThanOrEqual(2);
    expect(report.routes[0]?.recommended).toBe(true);

    for (const r of report.routes) {
      expect(r.expectedCostEx).toBeGreaterThan(0);
      expect(Number.isFinite(r.expectedCostEx)).toBe(true);
      expect(r.p90CostEx).toBeGreaterThanOrEqual(r.p50CostEx);
      expect(r.steps.length).toBeGreaterThan(0);
      expect(r.shoppingList.length).toBeGreaterThan(0);
    }

    const fracRoute = report.routes.find((r) => r.strategyId === 'pre_fractured');
    expect(fracRoute).toBeDefined();
    // Scarcest target on PoE 2 1.0 Wand should be T1 +Lightning Spell Skill Level (`weight = 50`)
    expect(fracRoute?.fracturedTargetIndex).toBe(1);
    expect(typeof fracRoute?.fracturedBreakEvenEx).toBe('number');
    expect((fracRoute?.fracturedBreakEvenEx ?? 0) > 0).toBe(true);
  });

  it('automatically discovers Void Flux resistance shortcut for T1 Chaos Resistance and guides live Flux conversion on workbench', () => {
    const goal = {
      baseName: 'Crimson Amulet',
      itemLevel: 82,
      targets: [
        { side: 'P' as const, group: 'IncreasedLife', maxTierRank: 2 },
        { side: 'S' as const, group: 'ChaosResistance', maxTierRank: 1 },
      ],
    };
    const report = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
    expect(report.feasible).toBe(true);
    const best = report.routes[0]!;
    expect(best.insights.some((ins) => ins.zh.includes('抗性溶剂捷径'))).toBe(true);
    const optRoute = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const fluxEntry = optRoute.shoppingList.find((m) => m.materialId === 'VoidFlux');
    expect(fluxEntry?.expectedCount ?? 0).toBeGreaterThan(0);
    const optListSum = optRoute.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0);
    expect(optListSum / optRoute.expectedCostEx).toBeCloseTo(1, 2);

    // Zero white-base cost must keep exact parity between expectedCostEx and shoppingList total (R6-P2-2)
    // and fallback off-graph reset advice must use actual base price & material key (R7-P2-2)
    const zeroBasePrices = { ...DEFAULT_CRAFT_PRICES, whiteBaseCost: 0 };
    const zeroBaseReport = solveCraftingRoutes(goal, ctx, zeroBasePrices);
    const zeroBaseOpt = zeroBaseReport.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const zeroBaseSum = zeroBaseOpt.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0);
    expect(zeroBaseSum / zeroBaseOpt.expectedCostEx).toBeCloseTo(1, 3);

    const fiveBasePrices = { ...DEFAULT_CRAFT_PRICES, whiteBaseCost: 5 };
    const fiveBaseOpt = solveCraftingRoutes(goal, ctx, fiveBasePrices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const offGraphAmu = createBlankCraftingItem('Crimson Amulet', ctx, { itemLevel: 82, rarity: 'RARE' });
    const fracLife = ctx.mods
      .filter((m) => m.p === 'item' && m.t === 'P' && m.g === 'IncreasedLife' && m.lv <= 82)
      .sort((a, b) => b.lv - a.lv)[0]!;
    offGraphAmu.prefixes.push(instantiateRolledMod(fracLife, 'P', () => 0.5, { tierRank: 1, isFractured: true }));
    expect(adviseLiveNextStep(offGraphAmu, zeroBaseOpt, goal, ctx).recommendedSpec).toMatchObject({
      kind: 'reset_base',
      attemptCostEx: 0,
      materialsPerAttempt: { __white_base__: 1 },
    });
    expect(adviseLiveNextStep(offGraphAmu, fiveBaseOpt, goal, ctx).recommendedSpec).toMatchObject({
      kind: 'reset_base',
      attemptCostEx: 5,
      materialsPerAttempt: { __white_base__: 1 },
    });

    // Round 8 P2 regressions:
    // 1. Pre-fractured route honors `materials.__fractured_base__` override consistently in cost, list & subtitles,
    //    and off-graph advice names the required fractured target instead of telling players to reset to Normal.
    const overrideFracPrices = {
      ...DEFAULT_CRAFT_PRICES,
      whiteBaseCost: 5,
      fracturedBaseCost: 37,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, __fractured_base__: 47 },
    };
    const overrideFracRoute = solveCraftingRoutes(goal, ctx, overrideFracPrices).routes.find((r) => r.strategyId === 'pre_fractured')!;
    const overrideFracSum = overrideFracRoute.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0);
    expect(overrideFracSum / overrideFracRoute.expectedCostEx).toBeCloseTo(1, 3);
    expect(overrideFracRoute.subtitleEn).toContain('(47 Ex)');
    expect(overrideFracRoute.subtitleZh).toContain('47 Ex');
    expect(overrideFracRoute.subtitleZhTw).toContain('47 Ex');
    const fracOffGraphAdvice = adviseLiveNextStep(offGraphAmu, overrideFracRoute, goal, ctx);
    expect(fracOffGraphAdvice.recommendedSpec).toMatchObject({
      kind: 'reset_base',
      attemptCostEx: 47,
      materialsPerAttempt: { __fractured_base__: 1 },
    });
    expect(fracOffGraphAdvice.recommendedSpec?.labelEn).not.toContain('Normal');
    expect(fracOffGraphAdvice.recommendedSpec?.labelEn).toContain('Chaos Resistance');
    expect(fracOffGraphAdvice.headlineZh).toContain('混沌抗性');
    expect(fracOffGraphAdvice.headlineZhTw).toContain('混沌抗性');

    // 2. Missed bench reveal reset uses actual whiteBaseCost (not hardcoded 0 Ex)
    const markGoal = {
      baseName: 'Crimson Amulet',
      itemLevel: 82,
      targets: [
        { side: 'P' as const, group: 'IncreasedLife', maxTierRank: 1 },
        { side: 'P' as const, group: 'BaseSpirit', maxTierRank: 1 },
      ],
    };
    const markPrices = {
      ...DEFAULT_CRAFT_PRICES,
      whiteBaseCost: 5,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, ConquerorsReforgeJewelleryHigh: 10 },
    };
    const markOpt = solveCraftingRoutes(markGoal, ctx, markPrices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const markMissAdvice = adviseLiveNextStep(offGraphAmu, markOpt, markGoal, ctx);
    expect(markMissAdvice.recommendedSpec).toMatchObject({
      kind: 'reset_base',
      attemptCostEx: 5,
      materialsPerAttempt: { __white_base__: 1 },
    });

    // Simulate a live workbench item that already hit T1 Life + T1 Cold Resistance:
    // Live Next-Step Advisor should immediately recommend 100% deterministic `VoidFlux`!
    const amulet = createBlankCraftingItem('Crimson Amulet', ctx, {
      itemLevel: 82,
      rarity: 'RARE',
    });
    const topLife = ctx.mods
      .filter((m) => m.p === 'item' && m.t === 'P' && m.g === 'IncreasedLife' && m.lv <= 82)
      .sort((a, b) => b.lv - a.lv)[0]!;
    const topColdRes = ctx.mods
      .filter((m) => m.p === 'item' && m.t === 'S' && m.g === 'ColdResistance' && m.lv <= 82)
      .sort((a, b) => b.lv - a.lv)[0]!;

    amulet.prefixes.push(instantiateRolledMod(topLife, 'P', () => 0.5, { tierRank: 1 }));
    amulet.suffixes.push(instantiateRolledMod(topColdRes, 'S', () => 0.5, { tierRank: 1 }));

    const advice = adviseLiveNextStep(amulet, best, goal, ctx);
    expect(advice.goalCompleted).toBe(false);
    expect(advice.stepProgressProb).toBe(1);
    expect(advice.recommendedSpec?.action).toEqual({ kind: 'flux', id: 'VoidFlux' });

    // Extract targets reverse-engineering check
    const extracted = extractTargetsFromItemState(amulet, ctx);
    expect(extracted).toHaveLength(2);
    expect(extracted[0]?.group).toBe('IncreasedLife');
    expect(extracted[1]?.group).toBe('ColdResistance');
  });

  it('uses deterministic Upgrade Essence (Magic->Rare) and Perfect Swap Essence when matching PoE 2 1.0 Wand target affixes', () => {
    const report = solveCraftingRoutes(
      {
        baseName: 'Attuned Wand',
        itemLevel: 82,
        targets: [
          // PoE 2 1.0 Perfect Essence of Sorcery exclusive Wand Prefix (`EssenceSpellSkillLevel`: +2 to Level of all Spell Skills)
          { side: 'P', group: 'EssenceSpellSkillLevel', maxTierRank: 1 },
          // Relaxed More Spell Damage (≤T3) so Greater Essence of Sorcery satisfies it 100%
          { side: 'P', group: 'WandMoreSpellDamage', maxTierRank: 3 },
        ],
      },
      ctx,
      DEFAULT_CRAFT_PRICES,
    );

    expect(report.feasible).toBe(true);
    const optimal = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(optimal).toBeDefined();
    expect(
      optimal.steps.some((s) => s.actionSpec.action?.kind === 'essence'),
    ).toBe(true);
  });

  it('solves PoE 2 1.0 Two Hand Sword (Claymore) and split Shield (Blacksteel Tower Shield) target routes with Essences', () => {
    const claymoreGroups = listAvailableGoalGroups('Claymore', 82, ctx);
    expect(claymoreGroups.some((g) => g.group === 'LocalPhysicalDamage')).toBe(true);
    expect(claymoreGroups.some((g) => g.group === 'LocalIncreasedAttackSpeed')).toBe(true);

    const swordReport = solveCraftingRoutes(
      {
        baseName: 'Claymore',
        itemLevel: 82,
        targets: [
          { side: 'P', group: 'LocalPhysicalDamage', maxTierRank: 3 },
          { side: 'S', group: 'LocalIncreasedAttackSpeed', maxTierRank: 2 },
        ],
      },
      ctx,
      DEFAULT_CRAFT_PRICES,
    );
    expect(swordReport.feasible).toBe(true);
    expect(swordReport.routes.length).toBeGreaterThanOrEqual(1);
    expect(swordReport.routes[0]!.expectedCostEx).toBeGreaterThan(0);

    const shieldReport = solveCraftingRoutes(
      {
        baseName: 'Blacksteel Tower Shield',
        itemLevel: 82,
        targets: [
          { side: 'P', group: 'IncreasedLife', maxTierRank: 2 },
          { side: 'P', group: 'LocalPhysicalDamageReductionRatingPercent', maxTierRank: 2 },
          { side: 'S', group: 'ChaosResistance', maxTierRank: 2 },
        ],
      },
      ctx,
      DEFAULT_CRAFT_PRICES,
    );
    expect(shieldReport.feasible).toBe(true);
    expect(shieldReport.routes.length).toBeGreaterThanOrEqual(2);
    expect(shieldReport.routes[0]!.steps.length).toBeGreaterThan(0);
  });

  it('rejects infeasible multi-Desecrated-only goals cleanly with trilingual explanation', () => {
    const desOptions = listAvailableGoalGroups('Attuned Wand', 82, ctx).filter(
      (g) => g.origin === 'desecrated',
    );
    expect(desOptions.length).toBeGreaterThanOrEqual(2);

    const report = solveCraftingRoutes(
      {
        baseName: 'Attuned Wand',
        itemLevel: 82,
        targets: [
          { side: desOptions[0]!.side, group: desOptions[0]!.group, maxTierRank: 1 },
          { side: desOptions[1]!.side, group: desOptions[1]!.group, maxTierRank: 1 },
        ],
      },
      ctx,
    );

    expect(report.feasible).toBe(false);
    expect(report.infeasibleReasonZh).toContain('1 条深渊亵渎');
  });
});

function tinySolverContext(mods: CraftDataContext['mods']): CraftDataContext {
  return {
    ...ctx, mods, modById: new Map(mods.map((m) => [m.id, m])), essences: [], essenceById: new Map(),
    meta: { ...ctx.meta, familyWeights: {}, modWeights: {}, bones: [], catalysts: [], fluxes: [], marks: [] },
  };
}

function solverMod(id: string, side: 'P' | 'S', level = 1, pool: 'item' | 'bloodforged' | 'desecrated' | 'jewel' | 'alloy' = 'item', group = id): CraftDataContext['mods'][number] {
  return { id, p: pool, t: side, lv: level, g: group, s: ['+(1-10) to maximum Life'], w: { default: 1 }, tags: ['life'] };
}

function cheapPrices(overrides: Record<string, number> = {}) {
  return {
    ...DEFAULT_CRAFT_PRICES, whiteBaseCost: 0.01, fracturedBaseCost: 1e8,
    materials: { ...DEFAULT_CRAFT_PRICES.materials, ...overrides },
  };
}

describe('PoE 2 1.0 smart crafting', () => {
  const base = { baseName: 'Crimson Amulet', itemLevel: 82 };
  const rare = (data: CraftDataContext) => createBlankCraftingItem(base.baseName, data, { itemLevel: 82, rarity: 'RARE' });
  const mark = () => ctx.meta.marks!.find((entry) => entry.id === 'ConquerorsReforgeJewellery')!;

  it('prices every mark and omen explicitly and supports both Alloy price keys', () => {
    expect(ctx.meta.marks).toHaveLength(18);
    for (const { id } of [...ctx.meta.marks!, ...ctx.meta.omens]) {
      expect(DEFAULT_CRAFT_PRICES.materials[id], id).toBeGreaterThan(1);
    }
    expect(DEFAULT_CRAFT_PRICES.materials.CurrencyCorrupt).toBe(3);
    const data = tinySolverContext([solverMod('Metal', 'P', 1, 'alloy')]);
    expect(getMaterialPriceEx('Metal', DEFAULT_CRAFT_PRICES, data)).toBe(40);
    expect(getMaterialPriceEx('alloy:Metal', { ...DEFAULT_CRAFT_PRICES, materials: {} })).toBe(40);
    expect(getMaterialPriceEx('alloy:Metal', cheapPrices({ 'alloy:default': 17 }))).toBe(17);
    expect(getMaterialPriceEx('alloy:Metal', cheapPrices({ 'alloy:Metal': 9 }))).toBe(9);
  });

  it('shares one crafted slot across two cheap Perfect Essences and honors a live crafted affix', () => {
    const swaps = ['First', 'Second'].map((group) => ({
      ...solverMod(group + 'Mod', 'P', 1, 'item', group), p: 'essence' as const, t: 'E' as const,
    }));
    const data = tinySolverContext([...swaps, solverMod('Carrier', 'S'), solverMod('Other', 'P'),
      solverMod('Natural', 'P', 1, 'item', 'First')]);
    data.essences = swaps.map((mod) => ({
      id: mod.g, en: mod.g, type: 'Test', tier: 'perfect', lv: 1, mods: { Amulet: mod.id },
    }));
    data.essenceById = new Map(data.essences.map((e) => [e.id, e]));
    const goal = { ...base, targets: swaps.map((m) => ({ side: 'P' as const, group: m.g, maxTierRank: 1 })) };
    const prices = cheapPrices({ First: 0.001, Second: 0.001 });
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(route.steps.filter((s) => s.actionSpec.action?.kind === 'essence')).toHaveLength(1);
    expect(route.policy.stateActionByKey.get('R:1:0:1:0')?.action).toEqual({ kind: 'essence', id: 'Second' });
    // At cap, operations reject Perfect Essences (`crafted_cap`), so the MDP must NOT plan an illegal capped Essence swap.
    const capped = 'R:2:0:1:0:c1';
    expect(route.policy.stateActionByKey.get(capped)?.action?.kind).not.toBe('essence');
    const state = rare(data);
    state.prefixes.push(instantiateRolledMod(swaps[0]!, 'P', () => 0.5, { isCrafted: true }));
    state.suffixes.push(instantiateRolledMod(data.modById.get('Carrier')!, 'S', () => 0.5));
    const advice = adviseLiveNextStep(state, route, goal, data);
    const live = advice.recommendedSpec!;
    if (live.action) expect(validateCraftAction(state, live.action, live.omenIds, data).valid).toBe(true);
    expect(live.action?.kind).not.toBe('essence');
    const exclusive = goal.targets.map((t) => ({ ...t, sourcePool: 'essence' as const }));
    expect(solveCraftingRoutes({ ...base, targets: exclusive }, data, prices).feasible).toBe(false);
  });

  it('replaces a crafted junk affix at cap with a shipped Gold Ring Alloy', () => {
    const data = buildCraftDataContext()!;
    const baseName = 'Gold Ring';
    const group = listAvailableTargetGroups(baseName, 82, data).find((g) =>
      g.origin === 'alloy' && g.group === 'GlobalMaximumRunicWard')!;
    expect(group).toMatchObject({ side: 'P', bestModId: 'AlloyMaximumRunicWard1' });
    const goal = { baseName, itemLevel: 82, targets: [
      { side: group.side, group: group.group, maxTierRank: 1, sourcePool: 'alloy' as const },
    ] };
    const report = solveCraftingRoutes(goal, data);
    expect(report.feasible).toBe(true);
    const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const item = createBlankCraftingItem(baseName, data, { itemLevel: 82, rarity: 'RARE' });
    const other = listAvailableTargetGroups(baseName, 82, data).find((g) => g.origin === 'alloy' && g.group !== group.group)!;
    const carrier = instantiateRolledMod(data.modById.get(other.bestModId)!, other.side, () => 0, { isCrafted: true });
    (other.side === 'P' ? item.prefixes : item.suffixes).push(carrier);
    const key = `R:0:${item.prefixes.length}:${item.suffixes.length}:0:c1`;
    const action = { kind: 'alloy', modId: group.bestModId };
    expect(route.policy.stateActionByKey.get(key)?.action).toEqual(action);
    const spec = adviseLiveNextStep(item, route, goal, data).recommendedSpec!;
    expect(spec.action).toEqual(action);
    expect(validateCraftAction(item, spec.action!, spec.omenIds, data).valid).toBe(true);
    const result = applyCraftAction(item, spec.action!, spec.omenIds, data, () => 0);
    expect(result.removedAffixes[0]?.uid).toBe(carrier.uid);
    expect(adviseLiveNextStep(result.nextState, route, goal, data).goalCompleted).toBe(true);
  });

  it('does not plan a capped Perfect Essence swap at maxCrafted because operations reject crafted_cap', () => {
    const essenceMod = { ...solverMod('ExclusiveSuffix', 'S'), p: 'essence' as const, t: 'E' as const, s: ['+1 to Level of all Spell Skills'] };
    const data = tinySolverContext([solverMod('JunkP', 'P'), solverMod('JunkS', 'S'), essenceMod]);
    const essence = { id: 'CappedEssence', en: 'Capped Essence', type: 'Test', tier: 'perfect' as const, lv: 1, mods: { Amulet: 'ExclusiveSuffix' } };
    data.essences = [essence];
    data.essenceById = new Map([[essence.id, essence]]);
    const goal = { ...base, targets: [{ side: 'S' as const, group: 'ExclusiveSuffix', maxTierRank: 1, sourcePool: 'essence' as const }] };
    const route = solveCraftingRoutes(goal, data, cheapPrices({ CappedEssence: 0.1 })).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(route.policy.stateActionByKey.get('R:0:1:0:0:c1')?.action?.kind).not.toBe('essence');
    const item = rare(data);
    item.prefixes.push(instantiateRolledMod(data.modById.get('JunkP')!, 'P', () => 0, { isCrafted: true }));
    const advice = adviseLiveNextStep(item, route, goal, data);
    expect(advice.recommendedSpec?.action?.kind).not.toBe('essence');
    if (advice.recommendedSpec?.action) {
      expect(validateCraftAction(item, advice.recommendedSpec.action, advice.recommendedSpec.omenIds, data).valid).toBe(true);
    }
  });

  it('executes an Alloy finish on the opposite side and preserves the Alloy source on extraction', () => {
    const alloy = solverMod('Metal', 'S', 20, 'alloy');
    const data = tinySolverContext([solverMod('Keep', 'S'), solverMod('Carrier', 'P'), alloy,
      solverMod('TooHigh', 'S', 90, 'alloy', 'Metal'), solverMod('Ordinary', 'S', 1, 'item', 'Metal')]);
    const goal = { ...base, targets: [
      { side: 'S' as const, group: 'Keep', maxTierRank: 1 },
      { side: 'S' as const, group: 'Metal', maxTierRank: 1, sourcePool: 'alloy' as const },
    ] };
    const report = solveCraftingRoutes(goal, data, cheapPrices({ 'alloy:Metal': 1, OmenofSinistralCrystallisation: 0.001 }));
    expect(report.feasible).toBe(true);
    const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(route.steps.some((s) => s.actionSpec.action?.kind === 'alloy')).toBe(true);
    const state = rare(data);
    state.suffixes.push(instantiateRolledMod(data.modById.get('Keep')!, 'S', () => 0.5));
    state.prefixes.push(instantiateRolledMod(data.modById.get('Carrier')!, 'P', () => 0.5));
    const spec = adviseLiveNextStep(state, route, goal, data).recommendedSpec!;
    expect(spec.action).toEqual({ kind: 'alloy', modId: 'Metal' });
    expect(spec.materialsPerAttempt).toEqual({ 'alloy:Metal': 1, OmenofSinistralCrystallisation: 1 });
    expect(validateCraftAction(state, spec.action!, spec.omenIds, data).valid).toBe(true);
    state.suffixes.push(instantiateRolledMod(data.modById.get('Ordinary')!, 'S', () => 0.5));
    const conflict = adviseLiveNextStep(state, route, goal, data);
    expect(conflict.goalCompleted).toBe(false);
    const recovery = conflict.recommendedSpec!;
    expect(recovery.action).toEqual({ kind: 'alloy', modId: 'Metal' });
    expect(validateCraftAction(state, recovery.action!, recovery.omenIds, data).valid).toBe(true);
    expect(recovery.omenIds).toEqual(['OmenofDextralCrystallisation']);
    expect(recovery.materialsPerAttempt).toEqual({ 'alloy:Metal': 1, OmenofDextralCrystallisation: 1 });
    expect(recovery.attemptCostEx).toBeCloseTo(1 + DEFAULT_CRAFT_PRICES.materials.OmenofDextralCrystallisation!);
    state.suffixes[1] = instantiateRolledMod(alloy, 'S', () => 0.5, { isCrafted: true });
    expect(adviseLiveNextStep(state, route, goal, data).goalCompleted).toBe(true);
    expect(extractTargetsFromItemState(state, data)[2]?.sourcePool).toBe('alloy');
  });

  it('keeps Whittling for an unrevealed mark and removes its price and labels when it would snipe a hit', () => {
    const data = tinySolverContext([solverMod('Keep', 'P', 72), solverMod('Junk', 'P', 80), solverMod('Wanted', 'S', 70)]);
    const goal = { ...base, targets: [
      { side: 'P' as const, group: 'Keep', maxTierRank: 1 },
      { side: 'S' as const, group: 'Wanted', maxTierRank: 1 },
    ] };
    const prices = cheapPrices({ OmenofWhittling: 17, GreaterChaosOrb: 3 });
    const solved = solveCraftingRoutes(goal, data, prices).routes[0]!;
    const chaos = {
      kind: 'craft_action' as const, action: { kind: 'currency' as const, id: 'GreaterChaosOrb' },
      omenIds: ['OmenofWhittling'], materialsPerAttempt: { OmenofWhittling: 1, GreaterChaosOrb: 1 },
      attemptCostEx: 20, labelEn: 'Omen of Whittling → Greater Chaos Orb',
      labelZh: '消减预兆 → 高阶混沌石', labelZhTw: '削切預兆 → 高階混沌石',
    };
    const route = { ...solved, policy: { ...solved.policy, stateActionByKey: new Map([['R:1:1:0:0', chaos]]) } };
    const item = rare(data);
    const hit = instantiateRolledMod(data.modById.get('Keep')!, 'P', () => 0);
    const junk = instantiateRolledMod(data.modById.get('Junk')!, 'P', () => 0);
    item.prefixes = [hit, junk];
    junk.forgemark = { kind: 'forgemark', markId: mark().id, minLevel: 0 };
    const advice = adviseLiveNextStep(item, route, goal, data);
    const spec = advice.recommendedSpec!;
    expect(spec.omenIds).toEqual(['OmenofWhittling']);
    expect(advice.stepProgressProb).toBeCloseTo(0.5);
    const rolled = applyCraftAction(item, spec.action!, spec.omenIds, data, () => 0);
    expect(rolled.removedAffixes.map((a) => a.uid)).toEqual([junk.uid]);
    expect(rolled.nextState.prefixes.some((a) => a.uid === hit.uid)).toBe(true);
    delete junk.forgemark;
    const stripped = adviseLiveNextStep(item, route, goal, data).recommendedSpec!;
    expect(stripped.omenIds).toEqual([]);
    expect(stripped.materialsPerAttempt).toEqual({ GreaterChaosOrb: 1 });
    expect(stripped.attemptCostEx).toBe(3);
    const orb = data.meta.currencies.find((c) => c.id === 'GreaterChaosOrb')!;
    expect([stripped.labelEn, stripped.labelZh, stripped.labelZhTw]).toEqual([orb.en, orb.zh, orb.zhTw]);
  });

  it('reuses the second suffix carrying the planned Maraketh Bloodmark', () => {
    const goal = { ...base, targets: [
      { side: 'S' as const, group: 'ModType:13162', maxTierRank: 1, sourcePool: 'bloodforged' as const },
    ] };
    const id = 'ConquerorsReforgeMaraketh';
    const markPrice = 42;
    const route = solveCraftingRoutes(goal, ctx, cheapPrices({ [id]: markPrice, ReforgingBench: 0 })).routes[0]!;
    const item = rare(ctx);
    item.suffixes = ['FireResistance', 'ColdResistance'].map((group) =>
      instantiateRolledMod(ctx.mods.find((m) => m.p === 'item' && m.g === group && m.t === 'S')!, 'S', () => 0));
    const beforeMark = adviseLiveNextStep(item, route, goal, ctx);
    const marked = applyCraftAction(item, { kind: 'mark', id, targetUid: item.suffixes[1]!.uid }, [], ctx, () => 0);
    expect(marked.ok).toBe(true);
    const afterMark = adviseLiveNextStep(marked.nextState, route, goal, ctx);
    const spec = afterMark.recommendedSpec!;
    expect(spec.markPlan?.[0]?.markId).toBe(id);
    expect(spec.action).toEqual({ kind: 'reforge_marks' });
    expect(spec.materialsPerAttempt[id]).toBeUndefined();
    expect(spec.attemptCostEx).toBeCloseTo(0, 6);
    expect(afterMark.expectedRemainingCostEx).toBeCloseTo(beforeMark.expectedRemainingCostEx - markPrice, 6);
    expect(validateCraftAction(marked.nextState, spec.action!, spec.omenIds, ctx).valid).toBe(true);
    expect(marked.nextState.suffixes[0]?.forgemark).toBeUndefined();
    // Zero-priced reused Bloodmark must still be removed from bench materialsPerAttempt.
    const freeRoute = solveCraftingRoutes(goal, ctx, cheapPrices({ [id]: 0, ReforgingBench: 0 })).routes[0]!;
    const freeSpec = adviseLiveNextStep(marked.nextState, freeRoute, goal, ctx).recommendedSpec!;
    expect(freeSpec.action).toEqual({ kind: 'reforge_marks' });
    expect(freeSpec.materialsPerAttempt[id]).toBeUndefined();
    expect(freeSpec.attemptCostEx).toBe(0);
    const conflicting = { ...marked.nextState, suffixes: marked.nextState.suffixes.map((a) =>
      a.forgemark ? { ...a, forgemark: { ...a.forgemark, markId: 'ConquerorsReforgeKarui' } } : a) };
    expect(adviseLiveNextStep(conflicting, route, goal, ctx).recommendedSpec?.kind).toBe('reset_base');
  });

  it('annuls non-fractured junk on a Breach + pre-fractured Amulet instead of reset_base wiping Breach', () => {
    const goal = {
      baseName: 'Crimson Amulet',
      itemLevel: 82,
      targets: [
        { side: 'S' as const, group: 'GlobalIncreaseMeleeSkillGemLevel', maxTierRank: 1 },
        { side: 'P' as const, group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' as const },
        { side: 'P' as const, group: 'IncreasedLife', maxTierRank: 1 },
      ],
    };
    const prices = {
      ...cheapPrices({
        OrbofAnnulment: 0.5,
        CurrencyCorruptedEssenceBreach: 0.5,
        ChaosOrb: 500,
        GreaterChaosOrb: 500,
        PerfectChaosOrb: 500,
        OmenofWhittling: 500,
        OmenofSinistralErasure: 500,
      }),
      whiteBaseCost: 1000,
      fracturedBaseCost: 100,
    };
    const report = solveCraftingRoutes(goal, ctx, prices);
    const route = report.routes.find((r) => r.strategyId === 'pre_fractured')!;
    expect(route).toBeDefined();
    expect(route.policy.fracturedTargetIdx).toBe(0);
    const item = createBlankCraftingItem('Crimson Amulet', ctx, { itemLevel: 82, rarity: 'RARE' });
    const fracMelee = instantiateRolledMod(ctx.modById.get('GlobalMeleeSkillGemLevel3')!, 'S', () => 0, { isFractured: true, tierRank: 1 });
    const t5Life = instantiateRolledMod(ctx.modById.get('IncreasedLife5')!, 'P', () => 0, { tierRank: 5 });
    const tempJunk = instantiateRolledMod(ctx.modById.get('IncreasedMana1')!, 'P', () => 0, { tierRank: 8 });
    item.suffixes.push(fracMelee);
    item.prefixes.push(tempJunk);
    const breeched = applyCraftAction(item, { kind: 'essence', id: 'CurrencyCorruptedEssenceBreach' }, [], ctx, () => 0);
    expect(breeched.ok).toBe(true);
    const liveItem = { ...breeched.nextState, prefixes: [...breeched.nextState.prefixes, t5Life] };
    const advice = adviseLiveNextStep(liveItem, route, goal, ctx);
    const spec = advice.recommendedSpec!;
    expect(spec.kind).toBe('craft_action');
    expect(spec.action).toEqual({ kind: 'currency', id: 'OrbofAnnulment' });
    expect(spec.materialsPerAttempt).toEqual({ OrbofAnnulment: 1 });
    expect(validateCraftAction(liveItem, spec.action!, spec.omenIds, ctx).valid).toBe(true);
    const cleaned = applyCraftAction(liveItem, spec.action!, spec.omenIds, ctx, () => 0);
    expect(cleaned.ok).toBe(true);
    expect(cleaned.removedAffixes.map((a) => a.uid)).toEqual([t5Life.uid]);
    expect(cleaned.nextState.suffixes.some((a) => a.isFractured && a.group === 'GlobalIncreaseMeleeSkillGemLevel')).toBe(true);
    expect(cleaned.nextState.prefixes.some((a) => a.isFractured && a.group === 'LocalMaximumQuality')).toBe(true);
    // If T5 Life is also fractured (`no_removable`), advice must report blocked instead of `reset_base` rebuilding the base.
    const allFractured = {
      ...breeched.nextState,
      prefixes: [...breeched.nextState.prefixes, { ...t5Life, isFractured: true }],
    };
    const blocked = adviseLiveNextStep(allFractured, route, goal, ctx);
    expect(blocked.goalCompleted).toBe(false);
    expect(blocked.recommendedSpec).toBeNull();
    expect(blocked.stepProgressProb).toBe(0);
  });

  it('does not complete a natural T1 +2 MaximumElementalInfusion Wand target using +1 AlloyMaximumElementalInfusions1', () => {
    for (const sourcePool of [undefined, 'item'] as const) {
      const goal = {
        baseName: 'Attuned Wand',
        itemLevel: 82,
        targets: [
          { side: 'S' as const, group: 'MaximumElementalInfusion', maxTierRank: 1, ...(sourcePool ? { sourcePool } : {}) },
        ],
      };
      const report = solveCraftingRoutes(goal, ctx, cheapPrices({ 'alloy:AlloyMaximumElementalInfusions1': 0.01 }));
      expect(report.feasible).toBe(true);
      const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
      expect(route.policy.targetMeta[0]?.alloyOptions).toEqual([]);
      expect(route.steps.some((s) => s.actionSpec.action?.kind === 'alloy')).toBe(false);
      const wand = createBlankCraftingItem('Attuned Wand', ctx, { itemLevel: 82, rarity: 'RARE' });
      const alloyInfusion = instantiateRolledMod(ctx.modById.get('AlloyMaximumElementalInfusions1')!, 'S', () => 0, { isCrafted: true, tierRank: 1 });
      wand.suffixes.push(alloyInfusion);
      const advice = adviseLiveNextStep(wand, route, goal, ctx);
      expect(advice.goalCompleted).toBe(false);
      expect(advice.matchedTargetIndices).toEqual([]);
      const naturalT1 = instantiateRolledMod(ctx.modById.get('MaximumInfusions2')!, 'S', () => 0, { tierRank: 1 });
      wand.suffixes = [naturalT1];
      expect(adviseLiveNextStep(wand, route, goal, ctx).goalCompleted).toBe(true);
    }
    // Explicit Alloy target still completes cleanly with AlloyMaximumElementalInfusions1
    const alloyGoal = {
      baseName: 'Attuned Wand',
      itemLevel: 82,
      targets: [{ side: 'S' as const, group: 'MaximumElementalInfusion', maxTierRank: 1, sourcePool: 'alloy' as const }],
    };
    const alloyRoute = solveCraftingRoutes(alloyGoal, ctx).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const wand = createBlankCraftingItem('Attuned Wand', ctx, { itemLevel: 82, rarity: 'RARE' });
    wand.suffixes.push(instantiateRolledMod(ctx.modById.get('AlloyMaximumElementalInfusions1')!, 'S', () => 0, { isCrafted: true, tierRank: 1 }));
    expect(adviseLiveNextStep(wand, alloyRoute, alloyGoal, ctx).goalCompleted).toBe(true);

    // At ilvl 78 (below natural T1 +2 lv 79), an omitted-source T1 MaximumElementalInfusion target must NOT fall back to +1 Alloy.
    const ilvl78Goal = {
      baseName: 'Attuned Wand',
      itemLevel: 78,
      targets: [{ side: 'S' as const, group: 'MaximumElementalInfusion', maxTierRank: 1 }],
    };
    const ilvl78Report = solveCraftingRoutes(ilvl78Goal, ctx, cheapPrices({ 'alloy:AlloyMaximumElementalInfusions1': 0.01 }));
    expect(ilvl78Report.feasible).toBe(false);
    expect(ilvl78Report.routes.flatMap((r) => r.steps).some((s) => s.actionSpec.action?.kind === 'alloy')).toBe(false);
  });

  it('wipes missed Desecration with the cheapest eligible Forgemark and resolves its UID', () => {
    const data = tinySolverContext([solverMod('Keep', 'S'), solverMod('Junk', 'P'),
      solverMod('Abyss', 'P', 1, 'desecrated'), solverMod('Miss', 'P', 1, 'desecrated')]);
    data.meta.marks = [{ ...mark(), id: 'Capped', maxItemLevel: 35 }, mark()];
    data.meta.bones = [{ ...ctx.meta.bones[0]!, id: 'Bone', targetGroup: 'accessory', minLevel: 0, maxItemLevel: undefined }];
    const goal = { ...base, targets: [
      { side: 'S' as const, group: 'Keep', maxTierRank: 1 },
      { side: 'P' as const, group: 'Abyss', maxTierRank: 1, sourcePool: 'desecrated' as const },
    ] };
    const prices = { ...cheapPrices({ Bone: 1, OmenofLight: 1680, OrbofAnnulment: 200, Capped: 1,
      ChaosOrb: 200, GreaterChaosOrb: 200, PerfectChaosOrb: 200 }), whiteBaseCost: 1000 };
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const state = rare(data);
    state.suffixes.push(instantiateRolledMod(data.modById.get('Keep')!, 'S', () => 0.5));
    const miss = instantiateRolledMod(data.modById.get('Miss')!, 'P', () => 0.5, { isDesecrated: true });
    const pick = adviseLiveNextStep({ ...state, pendingDesecration: {
      side: 'P', boneId: 'Bone', minLevel: 0, revealedChoices: [miss], rerollsRemaining: 0,
    } }, route, goal, data);
    expect(pick.recommendedSpec?.action).toEqual({ kind: 'pick_reveal', choiceIndex: 0 });
    const labels = [pick.recommendedSpec!.labelEn, pick.recommendedSpec!.labelZh, pick.recommendedSpec!.labelZhTw,
      pick.headlineEn, pick.headlineZh, pick.headlineZhTw];
    for (const label of labels) {
      expect(label).toMatch(/Forgemark|印记|印記/);
      expect(label).not.toMatch(/Omen of Light|光明之兆/);
    }
    state.prefixes.push(miss);
    const spec = adviseLiveNextStep(state, route, goal, data).recommendedSpec!;
    expect(spec.action).toEqual({ kind: 'mark', id: mark().id, targetUid: state.prefixes[0]!.uid });
    expect(spec.attemptCostEx).toBe(80);
    expect(spec.omenIds).toEqual([]);
    expect(route.policy.stateActionByKey.get('R:1:1:0:1')?.action).toMatchObject({ targetUid: '__desecrated__' });
    expect(route.policy.stateValueByKey.get('R:1:1:0:1')).toBeCloseTo(route.policy.stateValueByKey.get('R:1:1:0:0')! + 80);
  });

  it('uses a single Perfect Exalt to roll both open slots sequentially', () => {
    const data = tinySolverContext([
      solverMod('A', 'P', 70), solverMod('B', 'P', 70),
      solverMod('LowA', 'P', 1, 'item', 'A'), solverMod('LowB', 'P', 1, 'item', 'B'),
      solverMod('Other', 'S'),
    ]);
    const goal = { ...base, targets: ['A', 'B'].map((group) => ({ side: 'P' as const, group, maxTierRank: 1 })) };
    const prices = { ...cheapPrices({
      ExaltedOrb: 500, GreaterExaltedOrb: 500, PerfectExaltedOrb: 35, OmenofGreaterExaltation: 1,
      ChaosOrb: 500, GreaterChaosOrb: 500, PerfectChaosOrb: 500, OrbofAnnulment: 500,
    }), whiteBaseCost: 1000 };
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const key = 'R:0:1:3:0';
    const spec = route.policy.stateActionByKey.get(key)!;
    expect(spec.action).toEqual({ kind: 'currency', id: 'PerfectExaltedOrb' });
    expect(spec.omenIds).toEqual(['OmenofGreaterExaltation']);
    expect(route.policy.stateValueByKey.get(key)).toBeCloseTo(36);
    expect(route.policy.stateActionByKey.get('R:1:1:3:0')?.omenIds).not.toContain('OmenofGreaterExaltation');
  });

  it.each([['Crimson Amulet', 40], ['Breach Ring', 60]] as const)(
    'keeps the permanent Breach fracture on %s and prepares %i%% quality for Life',
    (baseName, quality) => {
      const goal = { baseName, itemLevel: 82, targets: [
        { side: 'P' as const, group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' as const },
        { side: 'P' as const, group: 'IncreasedLife', maxTierRank: 1 },
      ] };
      const prices = { ...cheapPrices({
        ExaltedOrb: 500, PerfectExaltedOrb: 500, GreaterExaltedOrb: 1, OmenofCatalysingExaltation: 0.01,
        FleshCatalyst: 0.001, OmenofSinistralExaltation: 0.01, CurrencyCorruptedEssenceBreach: 0.1,
      }), whiteBaseCost: 1000 };
      const route = solveCraftingRoutes(goal, ctx, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
      const item = createBlankCraftingItem(baseName, ctx, { itemLevel: 82, rarity: 'RARE' });
      item.prefixes.push(instantiateRolledMod(ctx.modById.get('IncreasedLife5')!, 'P', () => 0, { tierRank: 5 }));
      const breach = applyCraftAction(item, { kind: 'essence', id: 'CurrencyCorruptedEssenceBreach' }, [], ctx, () => 0);
      expect(breach.addedAffixes[0]).toMatchObject({ group: 'LocalMaximumQuality', isCrafted: true, isFractured: true });
      const key = 'R:1:0:0:0:c1:f1';
      const plan = route.policy.stateActionByKey.get(key)!;
      expect(route.policy.stateValueByKey.has('R:1:0:0:0:f1')).toBe(false);
      expect(plan.action).toEqual({ kind: 'currency', id: 'GreaterExaltedOrb' });
      expect(plan.materialsPerAttempt.FleshCatalyst).toBe(quality / 5);
      expect(plan.catalystPrepCostEx).toBeCloseTo(quality / 5 * 0.001);
      const advice = adviseLiveNextStep(breach.nextState, route, goal, ctx);
      expect(advice.expectedRemainingCostEx).toBe(route.policy.stateValueByKey.get(key));
      const prep = advice.recommendedSpec!;
      expect(prep.action).toEqual({ kind: 'catalyst', id: 'FleshCatalyst', amount: quality });
      expect(prep.materialsPerAttempt.FleshCatalyst).toBe(quality / 5);
      const multiplier = 1 + quality / 10;
      expect(advice.detailEn).toContain(`${multiplier}×`);
      const prepared = applyCraftAction(breach.nextState, prep.action!, prep.omenIds, ctx, () => 0);
      expect(prepared.nextState.catalystQuality).toBe(quality);
      const exalt = adviseLiveNextStep(prepared.nextState, route, goal, ctx).recommendedSpec!;
      expect(exalt.action).toEqual(plan.action);
      expect(validateCraftAction(prepared.nextState, exalt.action!, exalt.omenIds, ctx).valid).toBe(true);
      const pool = computePoolProbabilities(prepared.nextState, ctx, {
        allowedSides: plan.omenIds.includes('OmenofSinistralExaltation') ? ['P'] : ['P', 'S'],
        minLevel: ctx.meta.currencies.find((c) => c.id === 'GreaterExaltedOrb')!.minLevel,
        catalystMatchTags: ctx.meta.catalysts.find((c) => c.id === 'FleshCatalyst')!.matchTags,
        catalystMultiplier: multiplier,
      });
      const life = pool.prefixGroups.find((g) => g.group === 'IncreasedLife')!;
      expect(route.policy.stateProgressProbByKey.get(key)).toBeCloseTo(life.tiers[0]!.probability, 6);
    },
  );

  it('prepares eight Catalysts on a 40% base for Catalysing Greater Exaltation', () => {
    const data = tinySolverContext([solverMod('Goal', 'P', 60),
      { ...solverMod('Junk', 'P', 60), tags: ['mana'] }, solverMod('Other', 'S')]);
    data.bases = { ...data.bases, [base.baseName]: { ...data.bases[base.baseName]!, implicit: '+20% to Maximum Quality' } };
    data.meta.catalysts = [{ ...ctx.meta.catalysts[0]!, id: 'Cat', matchTags: ['life'], targetCategory: 'jewellery' }];
    const goal = { ...base, targets: [{ side: 'P' as const, group: 'Goal', maxTierRank: 1 }] };
    const prices = { ...cheapPrices({
      ExaltedOrb: 500, PerfectExaltedOrb: 500, GreaterExaltedOrb: 1, OmenofCatalysingExaltation: 0.01, Cat: 0.001,
    }), whiteBaseCost: 1000 };
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const spec = route.policy.stateActionByKey.get('R:0:0:3:0')!;
    expect(spec.action).toEqual({ kind: 'currency', id: 'GreaterExaltedOrb' });
    expect(spec.materialsPerAttempt.Cat).toBe(8);
    expect(route.policy.stateProgressProbByKey.get('R:0:0:3:0')).toBeCloseTo(5 / 6);
    const state = rare(data);
    state.suffixes = Array.from({ length: 3 }, () => instantiateRolledMod(data.modById.get('Other')!, 'S', () => 0.5));
    state.catalystId = 'Cat';
    state.catalystQuality = 20;
    const advice = adviseLiveNextStep(state, route, goal, data);
    expect(advice.recommendedSpec?.action).toEqual({ kind: 'catalyst', id: 'Cat', amount: 20 });
    expect(advice.recommendedSpec?.materialsPerAttempt.Cat).toBe(4);
  });

  it('sums acceptable tiers, excludes the kept group and marks only the remaining carrier', () => {
    const data = tinySolverContext([solverMod('Keep', 'P'), solverMod('High', 'P', 70, 'item', 'Goal'),
      solverMod('Low', 'P', 60, 'item', 'Goal'), solverMod('Carrier', 'P'), solverMod('Other', 'S')]);
    data.meta.marks = [{ ...mark(), id: 'Capped', maxItemLevel: 35 }, mark()];
    const goal = { ...base, targets: [
      { side: 'P' as const, group: 'Keep', maxTierRank: 1 },
      { side: 'P' as const, group: 'Goal', maxTierRank: 2 },
    ] };
    const prices = cheapPrices({ Capped: 0, [mark().id]: 0.0001 });
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const state = rare(data);
    state.prefixes = ['Keep', 'Carrier'].map((id) => ({ ...instantiateRolledMod(data.modById.get(id)!, 'P', () => 0.5), uid: id }));
    const advice = adviseLiveNextStep(state, route, goal, data);
    expect(advice.recommendedSpec?.markPlan).toEqual([{ markId: mark().id, side: 'P', targetIndex: 1 }]);
    expect(advice.recommendedSpec?.action).toEqual({ kind: 'mark', id: mark().id, targetUid: 'Carrier' });
    expect(advice.stepProgressProb).toBeCloseTo(2 / 3);
  });
});

describe('PoE 2 1.0 bounded MDP regressions', () => {
  it('evaluates directed Coronation and uses the cheaper side-specific Regal policy', () => {
    const testCtx = tinySolverContext([
      solverMod('PrefixGoal', 'P'), solverMod('PrefixJunk', 'P'),
      solverMod('SuffixGoal', 'S'), solverMod('SuffixJunk', 'S'),
    ]);
    const omen = { ...ctx.meta.omens[0]!, id: 'OmenofSinistralCoronation', operation: 'regal' as const, addSide: 'P' as const };
    testCtx.meta = { ...testCtx.meta, omens: [...testCtx.meta.omens, omen] };
    const prices = cheapPrices({ OmenofSinistralCoronation: 0.001, OrbofAugmentation: 1000, GreaterOrbofAugmentation: 1000, PerfectOrbofAugmentation: 1000, ExaltedOrb: 1000, GreaterExaltedOrb: 1000, PerfectExaltedOrb: 1000, OrbofAlchemy: 1000 });
    const report = solveCraftingRoutes({ baseName: 'Crimson Amulet', itemLevel: 82, targets: [
      { side: 'P', group: 'PrefixGoal', maxTierRank: 1 }, { side: 'S', group: 'SuffixGoal', maxTierRank: 1 },
    ] }, testCtx, prices);
    const policy = report.routes.find((r) => r.strategyId === 'optimal_mdp')!.policy;
    expect(policy.stateActionByKey.get('M:2:0:0:0')?.omenIds).toContain('OmenofSinistralCoronation');
    expect(policy.stateActionByKey.get('M:2:0:0:0')?.action).toEqual({ kind: 'currency', id: 'RegalOrb' });
  });

  it('uses sequential Greater Annulment for two junk modifiers when cheaper than two annuls', () => {
    const testCtx = tinySolverContext([solverMod('Goal', 'P'), solverMod('Goal2', 'P'), solverMod('Junk', 'P'), solverMod('Suffix', 'S')]);
    testCtx.meta.modWeights = { Suffix: 1 };
    testCtx.meta.omens = [...testCtx.meta.omens, { ...ctx.meta.omens[0]!, id: 'OmenofGreaterAnnulment', operation: 'annul', removeCount: 2 }];
    const report = solveCraftingRoutes({ baseName: 'Crimson Amulet', itemLevel: 82, targets: [
      { side: 'P', group: 'Goal', maxTierRank: 1 }, { side: 'P', group: 'Goal2', maxTierRank: 1 }, { side: 'S', group: 'Suffix', maxTierRank: 1 },
    ] }, testCtx, cheapPrices({ OmenofGreaterAnnulment: 0.001, OrbofAnnulment: 0.01, ChaosOrb: 10000, GreaterChaosOrb: 10000, PerfectChaosOrb: 10000 }));
    const policy = report.routes.find((r) => r.strategyId === 'pre_fractured')!.policy;
    expect([...policy.stateActionByKey.values()].some((a) => a.omenIds.includes('OmenofGreaterAnnulment'))).toBe(true);
  });

  it('preserves a low-level family under Perfect currency minimum-level fallback', () => {
    const testCtx = tinySolverContext([solverMod('OnlyLowTier', 'P', 10), solverMod('Other', 'S', 80)]);
    const prices = cheapPrices({ OrbofTransmutation: 1000, GreaterOrbofTransmutation: 1000, PerfectOrbofTransmutation: 0.001, OrbofAlchemy: 1000 });
    const report = solveCraftingRoutes({ baseName: 'Crimson Amulet', itemLevel: 82,
      targets: [{ side: 'P', group: 'OnlyLowTier', maxTierRank: 1 }] }, testCtx, prices);
    expect(report.feasible).toBe(true);
    expect(report.routes[0]!.steps[0]!.actionSpec.action).toEqual({ kind: 'currency', id: 'PerfectOrbofTransmutation' });
    expect(report.computeTimeMs).toBeLessThan(150);
  });

  it('keeps shared Flask/Charm families available to the solver', () => {
    const shared = { ...solverMod('Shared', 'P'), p: 'flask' as const, pools: ['flask' as const, 'charm' as const] };
    const testCtx = tinySolverContext([shared]);
    testCtx.bases = { ...testCtx.bases, 'Synthetic Charm': { ...ctx.bases['Crimson Amulet']!, itemClass: 'Charm', tags: ['charm'] } };
    expect(listAvailableGoalGroups('Synthetic Charm', 82, testCtx).some((g) => g.group === 'Shared')).toBe(true);
  });

  it('discovers a Forgemark multi-fracture restart macro and prices it against standard routes', () => {
    const testCtx = tinySolverContext([
      solverMod('GoalAHigh', 'P', 70, 'item', 'GoalA'), solverMod('GoalALow', 'P', 1, 'item', 'GoalA'),
      solverMod('GoalBHigh', 'P', 70, 'item', 'GoalB'), solverMod('GoalBLow', 'P', 1, 'item', 'GoalB'),
      solverMod('JunkP', 'P'), solverMod('JunkS', 'S'),
    ]);
    testCtx.meta.marks = [{ id: 'TestForgemark', kind: 'forgemark', minLevel: 50, targetGroup: 'jewellery',
      en: 'Test Forgemark', zh: '测试锻印', zhTw: '測試鍛印', descEn: '', descZh: '', descZhTw: '' }];
    const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [
      { side: 'P' as const, group: 'GoalA', maxTierRank: 1 }, { side: 'P' as const, group: 'GoalB', maxTierRank: 1 },
    ] };
    const prices = cheapPrices({ TestForgemark: 0.0001, OrbofAlchemy: 0.001, ExaltedOrb: 1000, GreaterExaltedOrb: 1000, PerfectExaltedOrb: 1000 });
    const withMarks = solveCraftingRoutes(goal, testCtx, prices);
    const withoutMarks = solveCraftingRoutes(goal, { ...testCtx, meta: { ...testCtx.meta, marks: [] } }, prices);
    const optimal = withMarks.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect([...optimal.policy.stateActionByKey.values()].some((a) => a.markPlan?.length === 2)).toBe(true);
    expect(optimal.expectedCostEx).toBeLessThan(withoutMarks.routes.find((r) => r.strategyId === 'optimal_mdp')!.expectedCostEx);
    expect(withMarks.computeTimeMs).toBeLessThan(150);
    const carrier = createBlankCraftingItem('Crimson Amulet', testCtx, { itemLevel: 82, rarity: 'RARE' });
    carrier.prefixes = [0, 1].map((i) => ({ ...instantiateRolledMod(testCtx.modById.get('JunkP')!, 'P', () => 0.5), uid: `carrier-${i}` }));
    const advice = adviseLiveNextStep(carrier, optimal, goal, testCtx);
    expect(advice.recommendedSpec?.action).toEqual({ kind: 'mark', id: 'TestForgemark', targetUid: 'carrier-0' });
  });

  it('discovers a Bloodmark route for a Bloodforged suffix and rejects it without Bloodmarks', () => {
    const testCtx = tinySolverContext([solverMod('NormalPrefix', 'P'), solverMod('Carrier', 'S'), solverMod('BloodGoal', 'S', 1, 'bloodforged')]);
    testCtx.meta.marks = [{ id: 'TestBloodmark', kind: 'bloodmark', minLevel: 0, targetGroup: 'jewellery', sideRestriction: 'S',
      en: 'Test Bloodmark', zh: '测试血印', zhTw: '測試血印', descEn: '', descZh: '', descZhTw: '' }];
    const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [{ side: 'S' as const, group: 'BloodGoal', maxTierRank: 1, sourcePool: 'bloodforged' as const }] };
    const prices = cheapPrices({ TestBloodmark: 0.01 });
    const report = solveCraftingRoutes(goal, testCtx, prices);
    expect(report.feasible).toBe(true);
    expect(report.routes[0]!.steps.some((s) => s.actionSpec.markPlan?.[0]?.markId === 'TestBloodmark')).toBe(true);
    const expensive = solveCraftingRoutes(goal, testCtx, cheapPrices({ TestBloodmark: 100 }));
    expect(report.routes[0]!.expectedCostEx).toBeLessThan(expensive.routes[0]!.expectedCostEx);
    expect(solveCraftingRoutes(goal, { ...testCtx, meta: { ...testCtx.meta, marks: [] } }, prices).feasible).toBe(false);
  });
});

it('models a directed Bone on a full target side by removing an ordinary modifier first', () => {
  const testCtx = tinySolverContext([
    solverMod('NormalGoal', 'S'), solverMod('JunkP', 'P'), solverMod('JunkS', 'S'),
    solverMod('DesecratedGoal', 'P', 1, 'desecrated'),
  ]);
  testCtx.meta.bones = [{ ...ctx.meta.bones[0]!, id: 'TestBone', targetGroup: 'accessory', minLevel: 0, maxItemLevel: undefined }];
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [
    { side: 'S' as const, group: 'NormalGoal', maxTierRank: 1 },
    { side: 'P' as const, group: 'DesecratedGoal', maxTierRank: 1 },
  ] };
  const report = solveCraftingRoutes(goal, testCtx, cheapPrices({ TestBone: 0.001, OmenofSinistralNecromancy: 0.001 }));
  const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
  const spec = route.policy.stateActionByKey.get('R:1:3:2:0');
  expect(spec?.action).toEqual({ kind: 'bone', id: 'TestBone' });
  const base = createBlankCraftingItem('Crimson Amulet', testCtx, { itemLevel: 82, rarity: 'RARE' });
  base.destroyed = true;
  expect(adviseLiveNextStep(base, route, goal, testCtx).recommendedSpec).toBeNull();
});

it('selects Refined Jewel catalysts and excludes jewellery catalysts on Jewels', () => {
  const testCtx = tinySolverContext([solverMod('JewelGoal', 'P', 1, 'jewel'), solverMod('JewelOther', 'S', 1, 'jewel')]);
  testCtx.bases = { ...testCtx.bases, 'Synthetic Jewel': { ...ctx.bases['Crimson Amulet']!, itemClass: 'Jewel', tags: ['jewel'] } };
  const catalyst = { ...ctx.meta.catalysts[0]!, matchTags: ['life'], qualityTag: 'life' };
  testCtx.meta.catalysts = [{ ...catalyst, id: 'Ordinary', targetCategory: 'jewellery' }, { ...catalyst, id: 'Refined', targetCategory: 'jewel' }];
  const report = solveCraftingRoutes({ baseName: 'Synthetic Jewel', itemLevel: 82,
    targets: [{ side: 'P', group: 'JewelGoal', maxTierRank: 1 }] }, testCtx);
  expect(report.routes[0]!.policy.targetMeta[0]!.bestCatalystId).toBe('Refined');
});

it('continues a multi-fracture phase through a mixed ordinary and Desecrated goal', () => {
  const testCtx = tinySolverContext([
    solverMod('FirstHigh', 'P', 70, 'item', 'First'), solverMod('FirstLow', 'P', 1, 'item', 'First'),
    solverMod('SecondHigh', 'P', 70, 'item', 'Second'), solverMod('SecondLow', 'P', 1, 'item', 'Second'),
    solverMod('JunkP', 'P'), solverMod('JunkS', 'S'), solverMod('AbyssGoal', 'S', 1, 'desecrated'),
  ]);
  testCtx.meta.marks = [{ id: 'MixedMark', kind: 'forgemark', minLevel: 50, targetGroup: 'jewellery',
    en: 'Mixed Mark', zh: '测试锻印', zhTw: '測試鍛印', descEn: '', descZh: '', descZhTw: '' }];
  testCtx.meta.bones = [{ ...ctx.meta.bones[0]!, id: 'MixedBone', targetGroup: 'accessory', minLevel: 0, maxItemLevel: undefined }];
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [
    { side: 'P' as const, group: 'First', maxTierRank: 1 },
    { side: 'S' as const, group: 'AbyssGoal', maxTierRank: 1, sourcePool: 'desecrated' as const },
    { side: 'P' as const, group: 'Second', maxTierRank: 1 },
  ] };
  const prices = cheapPrices({ MixedMark: 0.00001, MixedBone: 0.001, OrbofAlchemy: 0.001 });
  const withMarks = solveCraftingRoutes(goal, testCtx, prices);
  const withoutMarks = solveCraftingRoutes(goal, { ...testCtx, meta: { ...testCtx.meta, marks: [] } }, prices);
  const route = withMarks.routes.find((r) => r.strategyId === 'optimal_mdp')!;
  expect(route.expectedCostEx).toBeLessThan(withoutMarks.routes.find((r) => r.strategyId === 'optimal_mdp')!.expectedCostEx);
  const macro = [...route.policy.stateActionByKey.values()].find((spec) => spec.markPlan);
  expect(macro?.markPlan?.map((entry) => entry.targetIndex)).toEqual([0, 2]);
  expect(route.policy.stateActionByKey.get('R:5:0:0:0:f5')?.action).toEqual({ kind: 'bone', id: 'MixedBone' });
  const afterBench = createBlankCraftingItem('Crimson Amulet', testCtx, { itemLevel: 82, rarity: 'RARE' });
  afterBench.prefixes = ['FirstHigh', 'SecondHigh'].map((id) => instantiateRolledMod(testCtx.modById.get(id)!, 'P', () => 0.5, { tierRank: 1, isFractured: true }));
  expect(adviseLiveNextStep(afterBench, route, goal, testCtx).recommendedSpec?.action).toEqual({ kind: 'bone', id: 'MixedBone' });
  expect(withMarks.computeTimeMs).toBeLessThan(1500);
});

it('honors Bloodforged sourcePool when an ordinary family has the same name', () => {
  const testCtx = tinySolverContext([solverMod('Ordinary', 'S', 1, 'item', 'SharedName'), solverMod('Blood', 'S', 1, 'bloodforged', 'SharedName'), solverMod('JunkP', 'P')]);
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82,
    targets: [{ side: 'S' as const, group: 'SharedName', maxTierRank: 1, sourcePool: 'bloodforged' as const }] };
  expect(solveCraftingRoutes(goal, testCtx).feasible).toBe(false);
  testCtx.meta.marks = [{ id: 'SourceBloodmark', kind: 'bloodmark', minLevel: 0, targetGroup: 'jewellery', sideRestriction: 'S',
    en: 'Bloodmark', zh: '血印', zhTw: '血印', descEn: '', descZh: '', descZhTw: '' }];
  const report = solveCraftingRoutes(goal, testCtx);
  expect(report.feasible).toBe(true);
  const item = createBlankCraftingItem('Crimson Amulet', testCtx, { itemLevel: 82, rarity: 'RARE' });
  item.suffixes = [instantiateRolledMod(testCtx.modById.get('Ordinary')!, 'S', () => 0.5)];
  const advice = adviseLiveNextStep(item, report.routes[0]!, goal, testCtx);
  expect(advice.goalCompleted).toBe(false);
  expect(advice.recommendedSpec?.action?.kind).toBe('mark');
});

it('recomputes live Chaos replacement probability without the removed modifier dynamic tags (P2-1)', () => {
  const blocker = { ...solverMod('Blocker', 'P'), at: ['no_cold_mods'] };
  const cold = { ...solverMod('ColdGoal', 'P'), wk: [['no_cold_mods', 0], ['default', 1]] as Array<[string, number]> };
  const testCtx = tinySolverContext([blocker, cold]);
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [{ side: 'P' as const, group: 'ColdGoal', maxTierRank: 1 }] };
  const report = solveCraftingRoutes(goal, testCtx);
  const route = report.routes[0]!;
  const state = createBlankCraftingItem('Crimson Amulet', testCtx, { itemLevel: 82, rarity: 'RARE' });
  state.prefixes = [instantiateRolledMod(blocker, 'P', () => 0.5)];
  const chaosSpec = { kind: 'craft_action' as const, action: { kind: 'currency' as const, id: 'ChaosOrb' }, omenIds: [],
    attemptCostEx: 2, materialsPerAttempt: { ChaosOrb: 1 }, labelEn: 'Chaos', labelZh: '混沌', labelZhTw: '混沌' };
  const liveRoute = { ...route, policy: { ...route.policy,
    stateActionByKey: new Map([['R:0:1:0:0', chaosSpec]]),
    stateProgressProbByKey: new Map([['R:0:1:0:0', 0]]),
  } };
  const advice = adviseLiveNextStep(state, liveRoute, goal, testCtx);
  expect(advice.recommendedSpec?.action).toEqual({ kind: 'currency', id: 'ChaosOrb' });
  expect(advice.stepProgressProb).toBeCloseTo(0.5);
  expect(state.prefixes[0]!.addsTags).toEqual(['no_cold_mods']);
});

it('keeps both ordinary fractures while finishing a mixed Perfect Essence goal', () => {
  const essenceMod = { ...solverMod('ExclusiveSuffix', 'S'), p: 'essence' as const, t: 'E' as const, s: ['+1 to Level of all Spell Skills'] };
  const testCtx = tinySolverContext([
    solverMod('FirstHigh', 'P', 70, 'item', 'First'), solverMod('FirstLow', 'P', 1, 'item', 'First'),
    solverMod('SecondHigh', 'P', 70, 'item', 'Second'), solverMod('SecondLow', 'P', 1, 'item', 'Second'),
    solverMod('JunkP', 'P'), solverMod('JunkS', 'S'), essenceMod,
  ]);
  const essence = { id: 'MixedEssence', en: 'Mixed Essence', type: 'Test', tier: 'perfect' as const, lv: 1, mods: { Amulet: 'ExclusiveSuffix' } };
  testCtx.essences = [essence]; testCtx.essenceById = new Map([[essence.id, essence]]);
  testCtx.meta.marks = [{ id: 'EssenceRouteMark', kind: 'forgemark', minLevel: 50, targetGroup: 'jewellery',
    en: 'Mark', zh: '锻印', zhTw: '鍛印', descEn: '', descZh: '', descZhTw: '' }];
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [
    { side: 'S' as const, group: 'ExclusiveSuffix', maxTierRank: 1, sourcePool: 'essence' as const },
    { side: 'P' as const, group: 'First', maxTierRank: 1 },
    { side: 'P' as const, group: 'Second', maxTierRank: 1 },
  ] };
  const report = solveCraftingRoutes(goal, testCtx, cheapPrices({ EssenceRouteMark: 0.00001, MixedEssence: 0.001, OrbofAlchemy: 0.001 }));
  const route = report.routes.find((entry) => entry.strategyId === 'optimal_mdp')!;
  expect([...route.policy.stateActionByKey.values()].some((spec) => spec.markPlan?.length === 2)).toBe(true);
  expect(route.policy.stateActionByKey.get('R:6:0:1:0:f6')?.action).toEqual({ kind: 'essence', id: essence.id });
  expect(report.computeTimeMs).toBeLessThan(150);
});

it('uses preserved target addsTags in cached DP pools and removes those tags with the target', () => {
  const blocker = { ...solverMod('BlockingTarget', 'P'), at: ['no_cold_mods'] };
  const cold = { ...solverMod('ColdTarget', 'P'), wk: [['no_cold_mods', 0], ['default', 1]] as Array<[string, number]> };
  const testCtx = tinySolverContext([blocker, cold]);
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [
    { side: 'P' as const, group: 'BlockingTarget', maxTierRank: 1 },
    { side: 'P' as const, group: 'ColdTarget', maxTierRank: 1 },
  ] };
  const report = solveCraftingRoutes(goal, testCtx);
  const policy = report.routes.find((route) => route.strategyId === 'optimal_mdp')!.policy;
  // Cold cannot be added after the blocker. Starting over permits the legal reverse order.
  expect(policy.stateActionByKey.get('R:1:0:0:0')?.kind).toBe('reset_base');
  expect(policy.stateActionByKey.get('R:2:0:0:0')?.action?.kind).toBe('currency');
  expect(report.feasible).toBe(true);
});

it('does not inflate unrelated target probabilities with a mismatched catalyst and records 4 catalyst units per +20% prep', () => {
  const lifeMod = { ...solverMod('LifeTarget', 'P', 50), tags: ['life'], w: { default: 100 } };
  const junkP = { ...solverMod('JunkP', 'P', 50), tags: ['mana'], w: { default: 900 } };
  const fireMod = { ...solverMod('FireTarget', 'S', 50), tags: ['fire'], w: { default: 100 } };
  const junkS = { ...solverMod('JunkS', 'S', 50), tags: ['cold'], w: { default: 900 } };
  const testCtx = tinySolverContext([lifeMod, junkP, fireMod, junkS]);
  testCtx.meta.catalysts = [
    { id: 'FleshCatalyst', qualityTag: 'Life', matchTags: ['life'], targetCategory: 'jewellery', en: 'Flesh Catalyst', zh: '血肉催化剂', zhTw: '血肉催化劑' },
    { id: 'XophsCatalyst', qualityTag: 'Fire', matchTags: ['fire'], targetCategory: 'jewellery', en: "Xoph's Catalyst", zh: '索伏催化剂', zhTw: '索伏催化劑' },
  ];
  const goal = { baseName: 'Crimson Amulet', itemLevel: 82, targets: [
    { side: 'P' as const, group: 'LifeTarget', maxTierRank: 1 },
    { side: 'S' as const, group: 'FireTarget', maxTierRank: 1 },
  ] };
  const prices = {
    ...cheapPrices({
      OmenofCatalysingExaltation: 0.01,
      FleshCatalyst: 0.001,
      XophsCatalyst: 500, // prohibitively expensive so only FleshCatalyst could be tempted
      OmenofSinistralExaltation: 0.01,
      OmenofDextralExaltation: 0.01,
      PerfectExaltedOrb: 5,
      GreaterExaltedOrb: 50,
      ExaltedOrb: 50,
    }),
    whiteBaseCost: 200,
  };
  const report = solveCraftingRoutes(goal, testCtx, prices);
  const policy = report.routes.find((r) => r.strategyId === 'optimal_mdp')!.policy;
  // Once LifeTarget (bit 0) is already hit (mask=1), rolling FireTarget (suffix) must NOT use FleshCatalyst!
  const afterLifeSpec = policy.stateActionByKey.get('R:1:0:0:0');
  expect(afterLifeSpec?.catalystId).not.toBe('FleshCatalyst');
  // When FleshCatalyst IS used for LifeTarget (mask=2, missing Life), materialsPerAttempt must record 4 units (+20% quality)!
  const catalysingSpecs = [...policy.stateActionByKey.values()].filter((s) => s.catalystId === 'FleshCatalyst');
  expect(catalysingSpecs.length).toBeGreaterThan(0);
  expect(catalysingSpecs.every((s) => s.materialsPerAttempt['FleshCatalyst'] === 4)).toBe(true);

  // Live advice must credit already-paid +20% catalyst preparation in remaining cost and next-action materials!
  const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
  const stateBeforePrep = createBlankCraftingItem('Crimson Amulet', testCtx, { itemLevel: 82, rarity: 'RARE' });
  stateBeforePrep.suffixes.push(instantiateRolledMod(fireMod, 'S', () => 0.5));
  const adviceBefore = adviseLiveNextStep(stateBeforePrep, route, goal, testCtx);
  expect(adviceBefore.recommendedSpec?.action).toEqual({ kind: 'catalyst', id: 'FleshCatalyst', amount: 20 });
  expect(adviceBefore.recommendedSpec?.materialsPerAttempt['FleshCatalyst']).toBe(4);
  const stateAfterPrep = { ...stateBeforePrep, catalystId: 'FleshCatalyst', catalystTag: 'Life', catalystQuality: 20 };
  const adviceAfter = adviseLiveNextStep(stateAfterPrep, route, goal, testCtx);
  expect(adviceAfter.recommendedSpec?.action?.kind).toBe('currency');
  expect(adviceAfter.recommendedSpec?.materialsPerAttempt['FleshCatalyst']).toBeUndefined();
  expect(adviceAfter.expectedRemainingCostEx).toBeCloseTo(adviceBefore.expectedRemainingCostEx - 4 * 0.001, 6);
  expect(adviceAfter.recommendedSpec!.attemptCostEx).toBeCloseTo(
    route.policy.stateActionByKey.get('R:2:0:0:0')!.attemptCostEx - 4 * 0.001,
    6,
  );
});

it('never recommends live Resistance Flux on a forgemarked elemental resistance', () => {
  const realCtx = buildCraftDataContext()!;
  const goal = {
    baseName: 'Crimson Amulet',
    itemLevel: 82,
    targets: [
      { side: 'P' as const, group: 'IncreasedLife', maxTierRank: 2 },
      { side: 'S' as const, group: 'ChaosResistance', maxTierRank: 1 },
    ],
  };
  const report = solveCraftingRoutes(goal, realCtx, DEFAULT_CRAFT_PRICES);
  const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
  const amulet = createBlankCraftingItem('Crimson Amulet', realCtx, { itemLevel: 82, rarity: 'RARE' });
  const fireRes = realCtx.mods.find((m) => m.p === 'item' && m.g === 'FireResistance' && m.t === 'S')!;
  const aff = instantiateRolledMod(fireRes, 'S', () => 0.5, { tierRank: 1 });
  amulet.suffixes.push({ ...aff, forgemark: { markId: 'ConquerorsReforgeJewelleryLow', kind: 'forgemark', minLevel: 0 } });
  const advice = adviseLiveNextStep(amulet, route, goal, realCtx);
  expect(advice.recommendedSpec?.action?.kind).not.toBe('flux');
});

it('cleanModPreview strips PoE 2 markup in en and localizes/converts missing zh/zhTw fallbacks', () => {
  const realCtx = buildCraftDataContext()!;
  const synthMod = {
    id: 'SynthMarkupMod',
    g: 'SynthMarkupGroup',
    t: 'P' as const,
    lv: 1,
    s: ['+(10-20) to [MaximumLife|maximum Life]'],
    p: 'item' as const,
    w: { default: 1000 },
    wk: [['default', 1000]] as Array<[string, number]>,
  };
  const synthModZhOnly = {
    id: 'SynthZhOnlyMod',
    g: 'SynthZhOnlyGroup',
    t: 'S' as const,
    lv: 1,
    s: ['+(10-20) to Intelligence'],
    sz: ['+(10-20) 智慧（测试）'],
    p: 'item' as const,
    w: { default: 1000 },
    wk: [['default', 1000]] as Array<[string, number]>,
  };
  const customCtx = {
    ...realCtx,
    mods: [...realCtx.mods, synthMod, synthModZhOnly],
    modById: new Map([
      ...realCtx.modById.entries(),
      [synthMod.id, synthMod],
      [synthModZhOnly.id, synthModZhOnly],
    ]),
  };
  const groups = listAvailableGoalGroups('Crimson Amulet', 82, customCtx);
  const g1 = groups.find((g) => g.group === 'SynthMarkupGroup')!;
  expect(g1.sampleEn).toBe('+(10-20) to maximum Life');
  expect(g1.sampleEn).not.toContain('[');
  expect(g1.sampleZh).toMatch(/[\u4e00-\u9fff]/);
  expect(g1.sampleZhTw).toMatch(/[\u4e00-\u9fff]/);

  const g2 = groups.find((g) => g.group === 'SynthZhOnlyGroup')!;
  expect(g2.sampleZhTw).toBe('+(10-20) 智慧（測試）');
});

describe('PoE 2 conditional crafting routes', () => {
  const base = { baseName: 'Crimson Amulet', itemLevel: 82 };
  const prefix = (group: string) => ({ group, side: 'P' as const, maxTierRank: 1 });
  const suffix = (group: string) => ({ group, side: 'S' as const, maxTierRank: 1 });
  const bones = () => [{ ...ctx.meta.bones[0]!, id: 'Bone', targetGroup: 'accessory' as const, maxItemLevel: 100 }];
  const rare = (data: CraftDataContext) => createBlankCraftingItem(base.baseName, data, { rarity: 'RARE' });

  it.each(['MAGIC', 'RARE'] as const)('evaluates a bought two-mod %s at its exact policy key', (rarity) => {
    const data = tinySolverContext([solverMod('A', 'P'), solverMod('B', 'S'), solverMod('C', 'P'), solverMod('D', 'S')]);
    const startingItem = createBlankCraftingItem(base.baseName, data, { rarity });
    const fractured = rarity === 'RARE';
    startingItem.prefixes.push(instantiateRolledMod(data.modById.get('A')!, 'P', () => 0, { isFractured: fractured }));
    startingItem.suffixes.push(instantiateRolledMod(data.modById.get('B')!, 'S', () => 0));
    const goal = { ...base, startingItem, targets: [prefix('A'), suffix('B'), prefix('C')], marketFinishedPriceEx: 0.001 };
    const report = solveCraftingRoutes(goal, data);
    const white = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const current = report.routes.find((r) => r.strategyId === 'current_item_start')!;
    const policy = fractured ? report.routes.find((r) => r.strategyId === 'pre_fractured')!.policy : white.policy;
    const key = fractured ? 'R:3:0:0:0' : 'M:3:0:0:0';
    expect(current.expectedCostEx).toBe(policy.stateValueByKey.get(key));
    expect(report.semiFinishedBreakEvenEx).toBe(Math.max(0, white.expectedCostEx - current.expectedCostEx));
    expect(report.buyVsCraftAlert?.shouldBuy).toBe(true);
    expect(buildRouteDecisionTree(current, goal, data).stateKey).toBe(key);
    expect(adviseLiveNextStep(startingItem, current, goal, data).expectedRemainingCostEx).toBe(current.expectedCostEx);
    expect(solveCraftingRoutes({ ...goal, startingItem: { ...startingItem, corrupted: true } }, data)
      .routes.some((r) => r.strategyId === 'current_item_start')).toBe(false);
  });

  it('unions elemental resistance weights and recognizes any acceptable live tier once', () => {
    const groups = ['FireResistance', 'ColdResistance', 'LightningResistance'];
    const data = tinySolverContext([...groups.map((g) => solverMod(g, 'S')), solverMod('Junk', 'S')]);
    data.meta.modWeights = { FireResistance: 100, ColdResistance: 200, LightningResistance: 300, Junk: 400 };
    const goal = { ...base, targets: [], flexibleGroups: [{
      id: 'resist', groups, side: 'S' as const, minCount: 1, maxTierRank: 1,
      labelEn: 'Any elemental resistance', labelZh: '任意元素抗性', labelZhTw: '任意元素抗性',
    }] };
    const route = solveCraftingRoutes(goal, data, cheapPrices({ OrbofAlchemy: 1000 })).routes[0]!;
    expect(route.policy.targetMeta[0]!.naturalAcceptWeight[0]).toBe(600);
    expect(route.policy.stateProgressProbByKey.get('N:0:0:0:0')).toBeCloseTo(0.6);
    for (const group of groups) {
      const state = rare(data);
      state.suffixes = [instantiateRolledMod(data.modById.get(group)!, 'S', () => 0, { tierRank: 1 })];
      expect(adviseLiveNextStep(state, route, goal, data).goalCompleted).toBe(true);
      state.suffixes[0]!.tierRank = 2;
      expect(adviseLiveNextStep(state, route, goal, data).goalCompleted).toBe(false);
    }
  });

  function fivePrefixReveal(prices: Record<string, number> = {}) {
    const data = tinySolverContext([...'ABCDE'].map((group) => solverMod(group, 'P')).concat(solverMod('Keep', 'S')));
    data.meta.bones = bones();
    const goal = { ...base, targets: [prefix('B'), prefix('A')] };
    const report = solveCraftingRoutes(goal, data, cheapPrices({ Bone: 0.001, OmenofSinistralNecromancy: 0.001, ...prices }));
    const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    return { data, goal, route, policy: route.policy };
  }

  it('excludes B from both the directed reveal and the unforced side weights when B is present', () => {
    const key = 'R:1:0:0:0';
    const { policy } = fivePrefixReveal();
    expect(policy.stateActionByKey.get(key)).toMatchObject({
      action: { kind: 'bone', id: 'Bone' }, omenIds: ['OmenofSinistralNecromancy'],
    });
    const edges = policy.transitionsByKey!.get(key)!;
    expect(edges).toHaveLength(2);
    expect(edges.find((e) => e.key === 'R:3:0:0:2')?.prob).toBeCloseTo(3 / 4, 12);
    expect(edges.find((e) => e.key.startsWith('R:1:1:0:1'))?.prob).toBeCloseTo(1 / 4, 12);

    const unforced = fivePrefixReveal({ OmenofSinistralNecromancy: 500 }).policy;
    expect(unforced.stateActionByKey.get(key)?.omenIds).toEqual([]);
    const mixed = unforced.transitionsByKey!.get(key)!;
    expect(mixed.find((e) => e.key === 'R:1:0:1:1')?.prob).toBeCloseTo(1 / 5, 12);
    expect(mixed.find((e) => e.key === 'R:3:0:0:2')?.prob).toBeCloseTo(4 / 5 * 3 / 4, 12);
  });

  it.each([false, true])('picks the first wanted family after removing B from a full side (Echoes %s)', (echoes) => {
    const { policy, data, goal, route } = fivePrefixReveal({ OmenofAbyssalEchoes: echoes ? 0.00001 : 100 });
    const key = 'R:1:2:0:0';
    const spec = policy.stateActionByKey.get(key)!;
    expect(spec.action).toEqual({ kind: 'bone', id: 'Bone' });
    expect(spec.omenIds.includes('OmenofAbyssalEchoes')).toBe(echoes);
    const edges = policy.transitionsByKey!.get(key)!;
    // One of three victims is B. Its removal restores all five families.
    // The three destinations below can only be reached via that victim.
    const givenBRemoved = (to: string) => edges.find((edge) => edge.key === to)!.prob * 3;
    const hit = 0.45 * (echoes ? 1.1 : 1);
    expect(givenBRemoved('R:1:2:0:2')).toBeCloseTo(hit, 12);
    expect(givenBRemoved('R:2:2:0:2')).toBeCloseTo(hit, 12);
    expect(givenBRemoved('R:0:3:0:1')).toBeCloseTo(echoes ? 0.01 : 0.10, 12);
    expect(edges.reduce((sum, e) => sum + e.prob, 0)).toBeCloseTo(1, 12);

    const revealedChoices = ['C', 'A', 'B'].map((g) =>
      instantiateRolledMod(data.modById.get(g)!, 'P', () => 0, { isDesecrated: true }));
    const advice = adviseLiveNextStep({ ...rare(data), pendingDesecration: {
      side: 'P', boneId: 'Bone', minLevel: 0, revealedChoices, rerollsRemaining: echoes ? 1 : 0,
    } }, route, goal, data);
    expect(advice.recommendedRevealChoiceIndex).toBe(1);
  });

  it('takes a wanted reveal ahead of an earlier blocker and only blocks on a target miss', () => {
    const { policy, data, goal, route } = fivePrefixReveal();
    const key = 'R:1:0:0:0';
    const spec = policy.stateActionByKey.get(key)!;
    expect(spec.kind).toBe('desecrate_block');
    const edges = policy.transitionsByKey!.get(key)!;
    // All three unwanted families appear together exactly when A misses.
    expect(edges.find((e) => e.key === 'R:1:1:0:1:bP')?.prob).toBeCloseTo(1 / 4, 12);
    expect(policy.stateProgressProbByKey.get(key)).toBeCloseTo(1, 12);
    const state = rare(data);
    state.prefixes.push(instantiateRolledMod(data.modById.get('B')!, 'P', () => 0));
    const revealedChoices = [spec.blockerGroup!, 'A', 'D'].map((g) =>
      instantiateRolledMod(data.modById.get(g)!, 'P', () => 0, { isDesecrated: true }));
    const advice = adviseLiveNextStep({ ...state, pendingDesecration: {
      side: 'P', boneId: 'Bone', minLevel: 0, revealedChoices, rerollsRemaining: 0,
    } }, route, goal, data);
    expect(advice.recommendedRevealChoiceIndex).toBe(1);
  });

  it('plans a Well reveal for ordinary goals without counting them as exclusive (#54)', () => {
    const data = tinySolverContext([solverMod('Keep', 'S'), solverMod('Goal', 'P'), solverMod('Heavy', 'P'),
      solverMod('Exclusive', 'P', 1, 'desecrated')]);
    data.meta.bones = bones();
    data.meta.modWeights = { Goal: 1, Heavy: 10000 };
    const groups = listAvailableGoalGroups(base.baseName, base.itemLevel, data);
    expect(groups.find((g) => g.group === 'Goal')?.origin).toBe('normal');
    expect(groups.find((g) => g.group === 'Exclusive')?.origin).toBe('desecrated');
    const goal = { ...base, targets: [suffix('Keep'), prefix('Goal')] };
    const prices = cheapPrices({ Bone: 0.001, OmenofSinistralNecromancy: 0.001 });
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(route.policy.targetMeta.every((t) => t.canRollNaturally && t.canRollDesecrated)).toBe(true);
    expect(route.policy.stateActionByKey.get('R:1:0:0:0')).toMatchObject({
      kind: 'craft_action', action: { kind: 'bone', id: 'Bone' },
    });
    expect(route.policy.transitionsByKey!.get('R:1:0:0:0')).toEqual([{ key: 'R:3:0:0:2', prob: 1 }]);
  });

  it('counts only exclusive tiers in a shared family and selects the right live choice (#54)', () => {
    const regular = solverMod('Regular', 'S', 70, 'item', 'ManaRegeneration');
    const exclusive = solverMod('Exclusive', 'S', 65, 'desecrated', 'ManaRegeneration');
    const data = tinySolverContext([solverMod('Keep', 'P'), regular, exclusive]);
    data.meta.bones = bones();
    data.meta.modWeights = { Regular: 3000 };
    const goal = { ...base, targets: [prefix('Keep'), { ...suffix('ManaRegeneration'), sourcePool: 'desecrated' as const }] };
    const prices = { ...cheapPrices({ Bone: 1, OmenofDextralNecromancy: 0.01, OmenofAbyssalEchoes: 10000,
      OmenofLight: 1, OrbofAnnulment: 1 }), whiteBaseCost: 1000 };
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(route.policy.targetMeta[1]).toMatchObject({ canRollNaturally: false, canRollDesecrated: true });
    const edges = route.policy.transitionsByKey!.get('R:1:0:0:0')!;
    expect(edges.find((edge) => edge.key === 'R:3:0:0:2')?.prob).toBeCloseTo(0.25);
    const state = rare(data);
    state.prefixes.push(instantiateRolledMod(data.modById.get('Keep')!, 'P', () => 0));
    const baseAffix = instantiateRolledMod(regular, 'S', () => 0, { isDesecrated: true });
    state.suffixes.push(baseAffix);
    expect(extractTargetsFromItemState(state, data)[1]?.sourcePool).toBe('item');
    expect(adviseLiveNextStep(state, route, goal, data).goalCompleted).toBe(false);
    state.suffixes = [instantiateRolledMod(exclusive, 'S', () => 0, { isDesecrated: true })];
    expect(adviseLiveNextStep(state, route, goal, data).goalCompleted).toBe(true);
  });

  it('uses a directed Desecration to remove a heavy family from the Exalt denominator', () => {
    const data = tinySolverContext([solverMod('Goal', 'P'), solverMod('Heavy', 'P'), solverMod('Keep', 'S'),
      // Heavy exists only in the base pool. Directly hitting the item tier is rare.
      solverMod('OtherGoal', 'P', 1, 'desecrated', 'Goal')]);
    data.meta.modWeights = { Goal: 1, Heavy: 10000, Keep: 1000 };
    data.meta.bones = bones();
    const goal = { ...base, targets: [suffix('Keep'), { ...prefix('Goal'), sourcePool: 'item' as const }] };
    const prices = cheapPrices({ Bone: 0.001, OmenofSinistralNecromancy: 0.001, ExaltedOrb: 0.01 });
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const key = 'R:1:0:0:0';
    expect(route.policy.stateActionByKey.get(key)).toMatchObject({ kind: 'desecrate_block', blockerGroup: 'Heavy', omenIds: ['OmenofSinistralNecromancy'] });
    const blocked = route.policy.transitionsByKey!.get(key)![0]!.key;
    expect(route.policy.stateActionByKey.get(blocked)?.action).toEqual({ kind: 'currency', id: 'ExaltedOrb' });
    expect(route.policy.transitionsByKey!.get(blocked)).toEqual([{ key: 'R:3:1:0:1:bP', prob: 1 }]);
    expect(route.policy.stateValueByKey.get(blocked)).toBeCloseTo(0.01);
  });

  it('branches to unblocked junk when the three choices miss the blocker', () => {
    const data = tinySolverContext([solverMod('Goal', 'P'), solverMod('Heavy', 'P'), solverMod('Keep', 'S'),
      // Give all four families weight 1001 to preserve the exact 3/4 blocker probability.
      solverMod('A', 'P'), solverMod('B', 'P'),
      ...['Goal', 'A', 'B'].map((group) => solverMod('Reveal' + group, 'P', 1, 'desecrated', group))]);
    data.meta.modWeights = { Goal: 1, A: 1, B: 1, Heavy: 1001, Keep: 1000 };
    data.meta.bones = bones();
    const goal = { ...base, targets: [suffix('Keep'), { ...prefix('Goal'), sourcePool: 'item' as const }] };
    const prices = cheapPrices({ Bone: 0.001, OmenofSinistralNecromancy: 0.001, ExaltedOrb: 0.01,
      OmenofLight: 0.001, OrbofAnnulment: 0.001 });
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    const key = 'R:1:0:0:0';
    expect(route.policy.stateActionByKey.get(key)?.kind).toBe('desecrate_block');
    const edges = route.policy.transitionsByKey!.get(key)!;
    // Heavy appears 3/4 of the time. Half the sets contain both Heavy
    // and Goal, whose item tier wins over Heavy with probability 1/1001.
    const hit = 0.75 / 1001;
    const block = 0.75 - 0.5 / 1001;
    expect(edges.find((e) => e.key === 'R:3:0:0:2')?.prob).toBeCloseTo(hit, 12);
    expect(edges.find((e) => e.key === 'R:1:1:0:1:bP')?.prob).toBeCloseTo(block, 12);
    expect(edges.find((e) => e.key === 'R:1:1:0:1')?.prob).toBeCloseTo(1 - hit - block, 12);
    expect(route.policy.stateProgressProbByKey.get(key)).toBeCloseTo(hit + block, 12);
    expect(edges.reduce((sum, e) => sum + e.prob, 0)).toBeCloseTo(1, 12);
  });

  it('charges for Crimson Copper and guides the real T3 → T2 mark and bench sequence', () => {
    const target = { ...prefix('GlobalIncreaseMinionSpellSkillGemLevelWeapon'), maxTierRank: 2 };
    const goal = { baseName: 'Shrine Sceptre', itemLevel: 35, targets: [target] };
    const mark = 'ConquerorsReforgeWeaponModTier';
    const prices = cheapPrices({ [mark]: 4, ReforgingBench: 2 });
    const report = solveCraftingRoutes(goal, ctx, prices);
    expect(report.feasible).toBe(true);
    expect(analyzeOptimalItemLevels(goal.baseName, 35, goal.targets, ctx).breakpoints[0]?.feasible).toBe(true);
    const route = report.routes[0]!;
    const meta = route.policy.targetMeta[0]!;
    expect(meta.upgradingMarkId).toBe(mark);
    const tier = meta.naturalTiers[0].find((t) => t.rank === 3)!;
    expect(meta.naturalAcceptWeight[0]).toBe(tier.weight);
    expect(route.policy.stateValueByKey.get('M:1:0:0:0')).toBe(6);
    expect(route.policy.transitionsByKey!.get('M:1:0:0:0')).toEqual([{ key: 'M:1:0:0:0:f1', prob: 1 }]);
    expect(route.shoppingList.find((m) => m.materialId === mark)?.expectedCount).toBe(1);
    const state = createBlankCraftingItem(goal.baseName, ctx, { itemLevel: 35, rarity: 'MAGIC' });
    const affix = instantiateRolledMod(tier.mod, 'P', () => 0, { tierRank: 3 });
    state.prefixes.push(affix);
    const first = adviseLiveNextStep(state, route, goal, ctx);
    expect(first.goalCompleted).toBe(false);
    expect(first.recommendedSpec?.action).toEqual({ kind: 'mark', id: mark, targetUid: affix.uid });
    const marked = applyCraftAction(state, first.recommendedSpec!.action!, [], ctx, () => 0);
    expect(marked.ok).toBe(true);
    const next = adviseLiveNextStep(marked.nextState, route, goal, ctx);
    expect(next.recommendedSpec?.action).toEqual({ kind: 'reforge_marks' });
    expect(next.expectedRemainingCostEx).toBe(2);
    const done = applyCraftAction(marked.nextState, next.recommendedSpec!.action!, [], ctx, () => 0);
    expect(done.nextState.prefixes[0]).toMatchObject({ tierRank: 2, isFractured: true });
    expect(adviseLiveNextStep(done.nextState, route, goal, ctx).goalCompleted).toBe(true);
  });

  it('requires matching catalyst tags and +3 tier, prices finish in current_item_start and decision tree, and uses Necrotic for Minions', () => {
    // 1. Melee +3: zero-quality & wrong 40% FleshCatalyst must NOT complete; both current_item_start & live advice price ReaverCatalyst (16 Ex)
    const goal = { ...base, targets: [suffix('GlobalIncreaseMeleeSkillGemLevel')], promoteSkillPlusOneViaBreach: true };
    const item = rare(ctx);
    item.suffixes.push(instantiateRolledMod(ctx.modById.get('GlobalMeleeSkillGemLevel3')!, 'S', () => 0,
      { tierRank: 1, isFractured: true }));
    item.prefixes.push(instantiateRolledMod(ctx.modById.get('IncreasedMana1')!, 'P', () => 0));
    const breach = applyCraftAction(item, { kind: 'essence', id: 'CurrencyCorruptedEssenceBreach' }, [], ctx, () => 0);
    expect(breach.ok).toBe(true);
    const reportWithCurrent = solveCraftingRoutes({ ...goal, startingItem: breach.nextState }, ctx);
    const currentRoute = reportWithCurrent.routes.find((r) => r.strategyId === 'current_item_start')!;
    expect(currentRoute.expectedCostEx).toBe(16);
    const tree = buildRouteDecisionTree(currentRoute, { ...goal, startingItem: breach.nextState }, ctx);
    expect(tree.isGoal).toBe(false);
    expect(tree.branches[0]?.outcome).toBe('hit');
    expect(tree.branches[0]?.nextNode?.isGoal).toBe(true);
    const advice = adviseLiveNextStep(breach.nextState, currentRoute, goal, ctx);
    expect(advice.goalCompleted).toBe(false);
    expect(advice.expectedRemainingCostEx).toBe(16);
    expect(advice.recommendedSpec?.action).toEqual({ kind: 'catalyst', id: 'ReaverCatalyst', amount: 40 });

    // Wrong 40% FleshCatalyst (life tag) on +3 Melee must NOT complete
    const withFlesh = applyCraftAction(breach.nextState, { kind: 'catalyst', id: 'FleshCatalyst', amount: 40 }, [], ctx, () => 0);
    expect(withFlesh.ok).toBe(true);
    expect(withFlesh.nextState.catalystQuality).toBe(40);
    const fleshAdvice = adviseLiveNextStep(withFlesh.nextState, currentRoute, goal, ctx);
    expect(fleshAdvice.goalCompleted).toBe(false);
    expect(fleshAdvice.recommendedSpec?.action).toEqual({ kind: 'catalyst', id: 'ReaverCatalyst', amount: 40 });
    expect(fleshAdvice.expectedRemainingCostEx).toBe(16);

    // Applying matching ReaverCatalyst reaches >=34% -> completes!
    const result = applyCraftAction(breach.nextState, advice.recommendedSpec!.action!, [], ctx, () => 0);
    expect(result.nextState.catalystQuality).toBe(40);
    expect(adviseLiveNextStep(result.nextState, currentRoute, goal, ctx).goalCompleted).toBe(true);
    expect(adviseLiveNextStep({ ...result.nextState, catalystQuality: 34 }, currentRoute, goal, ctx).goalCompleted).toBe(true);
    const doneCurrent = solveCraftingRoutes({ ...goal, startingItem: result.nextState }, ctx)
      .routes.find((r) => r.strategyId === 'current_item_start')!;
    expect(doneCurrent.expectedCostEx).toBe(0);
    expect(buildRouteDecisionTree(doneCurrent, { ...goal, startingItem: result.nextState }, ctx).isGoal).toBe(true);

    // 2. Minion +3 must pick NecroticCatalyst (minion tag), NOT SibilantCatalyst (caster)
    const minionGoal = { ...base, targets: [suffix('GlobalIncreaseMinionSpellSkillGemLevel')], promoteSkillPlusOneViaBreach: true };
    const minionReport = solveCraftingRoutes(minionGoal, ctx);
    expect(minionReport.feasible).toBe(true);
    expect(minionReport.routes[0]?.policy.breachPromotion?.catalystId).toBe('NecroticCatalyst');

    // 3. +2 Spell Skills at ilvl 64 cannot promote to +4 via Breach
    const ilvl64Goal = {
      baseName: 'Crimson Amulet',
      itemLevel: 64,
      targets: [{ side: 'S' as const, group: 'GlobalIncreaseSpellSkillGemLevel', maxTierRank: 2 }],
      promoteSkillPlusOneViaBreach: true,
    };
    expect(solveCraftingRoutes(ilvl64Goal, ctx).feasible).toBe(false);

    // 4. Higher jewellery catalyst price must never pick a cheaper jewel-only catalyst (R3-P1-1)
    const priceyReaver = {
      ...DEFAULT_CRAFT_PRICES,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, ReaverCatalyst: 3 },
    };
    const priceyReport = solveCraftingRoutes({ ...goal, startingItem: breach.nextState }, ctx, priceyReaver);
    const priceyCurrent = priceyReport.routes.find((r) => r.strategyId === 'current_item_start')!;
    expect(priceyCurrent.policy.breachPromotion?.catalystId).toBe('ReaverCatalyst');
    expect(priceyCurrent.expectedCostEx).toBe(24);
    const priceyAdvice = adviseLiveNextStep(breach.nextState, priceyCurrent, goal, ctx);
    expect(priceyAdvice.recommendedSpec?.action).toEqual({ kind: 'catalyst', id: 'ReaverCatalyst', amount: 40 });
    expect(validateCraftAction(breach.nextState, priceyAdvice.recommendedSpec!.action!, [], ctx).valid).toBe(true);
  });

  it('accounts for mandatory Breach finishing catalysts at 1.0x even when rollouts truncate (R3-P2-1)', () => {
    const doubleFracRecipe = POE2_CRAFT_FORMULA_RECIPES.find((r) => r.id === 'amulet-double-fracture-plus4-crit')!;
    const doubleFracReport = solveCraftingRoutes({
      baseName: doubleFracRecipe.baseName,
      itemLevel: doubleFracRecipe.recommendedIlvl,
      targets: doubleFracRecipe.plannerTargets,
      promoteSkillPlusOneViaBreach: doubleFracRecipe.promoteSkillPlusOneViaBreach,
    }, ctx);
    const budget = doubleFracReport.routes.find((r) => r.strategyId === 'budget_progressive')!;
    const budgetCat = budget.shoppingList.find((m) => m.materialId === 'SibilantCatalyst');
    expect(budgetCat?.expectedCount).toBeCloseTo(8, 2);

    const fiveTargetGoal = {
      baseName: 'Crimson Amulet',
      itemLevel: 82,
      targets: [
        { side: 'S' as const, group: 'GlobalIncreaseSpellSkillGemLevel', maxTierRank: 1 },
        { side: 'S' as const, group: 'CriticalStrikeChance', maxTierRank: 1 },
        { side: 'P' as const, group: 'BaseSpirit', maxTierRank: 1 },
        { side: 'P' as const, group: 'IncreasedLife', maxTierRank: 1 },
        { side: 'S' as const, group: 'IncreasedCastSpeed', maxTierRank: 1 },
      ],
      promoteSkillPlusOneViaBreach: true,
    };
    const fiveReport = solveCraftingRoutes(fiveTargetGoal, ctx);
    const fiveBudget = fiveReport.routes.find((r) => r.strategyId === 'budget_progressive')!;
    expect(fiveBudget.shoppingList.find((m) => m.materialId === 'SibilantCatalyst')?.expectedCount).toBeCloseTo(8, 2);
    expect(fiveBudget.shoppingList.find((m) => m.materialId === 'CurrencyCorruptedEssenceBreach')?.expectedCount ?? 0).toBeLessThanOrEqual(1.001);
    const fiveBudgetSum = fiveBudget.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0);
    expect(fiveBudgetSum / fiveBudget.expectedCostEx).toBeCloseTo(1, 3);
    const fiveBudgetPricey = solveCraftingRoutes(fiveTargetGoal, ctx, {
      ...DEFAULT_CRAFT_PRICES,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, SibilantCatalyst: 3 },
    }).routes.find((r) => r.strategyId === 'budget_progressive')!;
    expect(fiveBudgetPricey.expectedCostEx - fiveBudget.expectedCostEx).toBeCloseTo(8, 2);
    expect(fiveBudgetPricey.expectedTotalActions).toBeCloseTo(fiveBudget.expectedTotalActions, 4);
    const preFrac = fiveReport.routes.find((r) => r.strategyId === 'pre_fractured')!;
    expect(preFrac.shoppingList.find((m) => m.materialId === 'SibilantCatalyst')?.expectedCount ?? 0).toBeGreaterThanOrEqual(8);
    expect(preFrac.shoppingList.find((m) => m.materialId === 'CurrencyCorruptedEssenceBreach')?.expectedCount ?? 0).toBeCloseTo(1, 2);
    const preFracSum = preFrac.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0);
    expect(preFracSum / preFrac.expectedCostEx).toBeCloseTo(1, 3);
  });

  it('displays the upgraded Forgemark target tier in checklist targetMeta labels (R3-P2-2)', () => {
    const sceptre = POE2_CRAFT_FORMULA_RECIPES.find((r) => r.id === 'weapon-sceptre-ilvl35-minion')!;
    const sceptreRoute = solveCraftingRoutes({
      baseName: sceptre.baseName,
      itemLevel: sceptre.recommendedIlvl,
      targets: sceptre.plannerTargets,
    }, ctx).routes[0]!;
    const sceptreMeta = sceptreRoute.policy.targetMeta[0]!;
    expect(sceptreMeta.upgradingForgemark).toBe(true);
    expect(sceptreMeta.labelEn).toContain('+3');
    expect(sceptreMeta.labelZh).toContain('+3');
    expect(sceptreMeta.labelZhTw).toContain('+3');

    const helmet = POE2_CRAFT_FORMULA_RECIPES.find((r) => r.id === 'helmet-ilvl35-minion-upgrade')!;
    const helmetRoute = solveCraftingRoutes({
      baseName: helmet.baseName,
      itemLevel: helmet.recommendedIlvl,
      targets: helmet.plannerTargets,
    }, ctx).routes[0]!;
    const helmetMeta = helmetRoute.policy.targetMeta[0]!;
    expect(helmetMeta.upgradingForgemark).toBe(true);
    expect(helmetMeta.labelEn).toContain('+2');
    expect(helmetMeta.labelZh).toContain('+2');
    expect(helmetMeta.labelZhTw).toContain('+2');
  });

  it('preserves the 4-lock-1 split and the following permanent Breach phase', () => {
    const skillMod = { ...solverMod('Skill', 'S'), s: ['+3 to Level of all Spell Skills'], tags: ['caster', 'gem'] };
    const data = tinySolverContext([skillMod, solverMod('Life', 'P'), solverMod('Other', 'P'),
      solverMod('Junk', 'S'), ctx.modById.get('EssenceBreach')!]);
    data.meta.modWeights = { Skill: 100, Life: 100, Other: 1000, Junk: 1000 };
    data.meta.catalysts = ctx.meta.catalysts.filter((c) => c.id === 'SibilantCatalyst');
    const breach = ctx.essenceById.get('CurrencyCorruptedEssenceBreach')!;
    data.essences = [breach];
    data.essenceById = new Map([[breach.id, breach]]);
    const startingItem = rare(data);
    startingItem.prefixes.push(instantiateRolledMod(data.modById.get('Other')!, 'P', () => 0, { isDesecrated: true }));
    const goal = { ...base, startingItem, targets: [suffix('Skill'), prefix('Life')], promoteSkillPlusOneViaBreach: true };
    const prices = cheapPrices({ FracturingOrb: 0.001, CurrencyCorruptedEssenceBreach: 0.01,
      ChaosOrb: 0.2, GreaterChaosOrb: 0.2, PerfectChaosOrb: 0.2 });
    const route = solveCraftingRoutes(goal, data, prices).routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(route.policy.targetMeta[2]?.target.group).toBe('LocalMaximumQuality');
    expect(route.insights[0]!.zh).toContain('34%');
    const fractures = [...route.policy.stateActionByKey].filter(([, spec]) => spec.materialsPerAttempt.FracturingOrb);
    expect(fractures.length).toBeGreaterThan(0);
    expect(route.policy.stateActionByKey.has('R:1:1:2:1')).toBe(true);
    for (const [key] of fractures) {
      const [, mask, jp, js, des] = key.split(':');
      expect(key.startsWith('R:') && !key.includes(':f')).toBe(true);
      expect(des).toBe('0');
      expect(Number(jp) + Number(js) + Number(mask).toString(2).split('1').length - 1).toBe(4);
      expect(route.policy.transitionsByKey!.get(key)).toEqual([
        { key: key + ':f1', prob: 0.25 }, { key: 'N:0:0:0:0', prob: 0.75 },
      ]);
    }
    const [fractureKey] = fractures[0]!;
    const [, , jp, js] = fractureKey.split(':');
    const before = rare(data);
    before.suffixes.push(instantiateRolledMod(data.modById.get('Skill')!, 'S', () => 0));
    for (let i = 0; i < Number(jp); i++) before.prefixes.push(instantiateRolledMod(solverMod('P' + i, 'P'), 'P', () => 0));
    for (let i = 0; i < Number(js); i++) before.suffixes.push(instantiateRolledMod(solverMod('S' + i, 'S'), 'S', () => 0));
    const orb = adviseLiveNextStep(before, route, goal, data).recommendedSpec!.action!;
    expect(orb).toEqual({ kind: 'currency', id: 'FracturingOrb' });
    const miss = applyCraftAction(before, orb, [], data, () => Number(jp) ? 0 : 0.99);
    expect(miss.ok).toBe(true);
    expect(validateCraftAction(miss.nextState, orb, [], data).reasonCode).toBe('already_fractured');
    expect(adviseLiveNextStep(miss.nextState, route, goal, data).recommendedSpec).toMatchObject({
      kind: 'reset_base', materialsPerAttempt: { __white_base__: 1 },
    });
    expect([...route.policy.transitionsByKey!].some(([key, edges]) =>
      key.endsWith(':f1') && route.policy.stateActionByKey.get(key)?.materialsPerAttempt[breach.id] &&
      edges.some((edge) => edge.key.endsWith(':f5')))).toBe(true);
  });

  it('samples long double-fracture amulet renewals without inflating permanent 1-shot Breach essences above 1.0', () => {
    const skillMod = { ...solverMod('Skill', 'S'), s: ['+3 to Level of all Spell Skills'], tags: ['caster', 'gem'] };
    const data = tinySolverContext([skillMod, solverMod('Life', 'P'), solverMod('Other', 'P'),
      solverMod('Junk', 'S'), ctx.modById.get('EssenceBreach')!]);
    data.meta.modWeights = { Skill: 1, Life: 1, Other: 10000, Junk: 10000 };
    data.meta.catalysts = ctx.meta.catalysts.filter((c) => c.id === 'SibilantCatalyst');
    const breach = ctx.essenceById.get('CurrencyCorruptedEssenceBreach')!;
    data.essences = [breach];
    data.essenceById = new Map([[breach.id, breach]]);
    const goal = { ...base, targets: [suffix('Skill'), prefix('Life')], promoteSkillPlusOneViaBreach: true };
    const route = solveCraftingRoutes(goal, data).routes.find((r) => r.strategyId === 'pre_fractured')!;
    // Empirical quantiles fluctuate around the renewal limit on either side.
    expect(Math.abs(route.p50CostEx / route.expectedCostEx - Math.LN2)).toBeLessThan(0.15);
    expect(Math.abs(route.p90CostEx / route.expectedCostEx - Math.LN10)).toBeLessThan(0.4);
    const total = route.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0);
    expect(total / route.expectedCostEx).toBeCloseTo(1, 1);
    expect(route.shoppingList.find((m) => m.materialId === '__fractured_base__')?.expectedCount).toBe(1);
    const breachEntry = route.shoppingList.find((m) => m.materialId === breach.id);
    expect(breachEntry?.expectedCount ?? 0).toBeLessThanOrEqual(1.001);
  });

  it('flags repeated Omen of Light recovery and exposes real trilingual decision branches', () => {
    const data = tinySolverContext([solverMod('Keep', 'P'), solverMod('Junk', 'S'),
      solverMod('Goal', 'P', 1, 'desecrated'),
      ...Array.from({ length: 24 }, (_, i) => solverMod('Miss' + i, 'P', 1, 'desecrated'))]);
    data.meta.bones = bones();
    const goal = { ...base, targets: [prefix('Keep'), { ...prefix('Goal'), sourcePool: 'desecrated' as const }] };
    const prices = { ...cheapPrices({ Bone: 0.1, OmenofLight: 0.01, OrbofAnnulment: 0.01,
      OmenofAbyssalEchoes: 10000, FracturingOrb: 10000 }), whiteBaseCost: 1000 };
    const report = solveCraftingRoutes(goal, data, prices);
    const route = report.routes.find((r) => r.strategyId === 'optimal_mdp')!;
    expect(report.buyVsCraftAlert?.lightWipeWarning).toBe(true);
    const root = buildRouteDecisionTree(route, goal, data, 5);
    const queue = [root];
    let warnings = 0;
    let splits = 0;
    for (const node of queue) {
      expect(node.depth).toBeLessThanOrEqual(5);
      expect(node.expectedRemainingCostEx).toBe(route.policy.stateValueByKey.get(node.stateKey));
      if (node.branches.length > 1) splits++;
      if (node.branches.length) expect(node.branches.reduce((n, b) => n + b.probability, 0)).toBeCloseTo(1);
      if (node.stopLossWarningEn) warnings++;
      for (const branch of node.branches) {
        for (const label of [branch.labelEn, branch.labelZh, branch.labelZhTw]) {
          expect(label).toBeTruthy();
          expect(label).not.toMatch(/\[[^\]]*\|/);
        }
        queue.push(branch.nextNode!);
      }
    }
    expect(splits).toBeGreaterThan(0);
    expect(warnings).toBeGreaterThan(0);
  });
});
