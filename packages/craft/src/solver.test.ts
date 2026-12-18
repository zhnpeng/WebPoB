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
  buildCraftDataContext,
  createBlankCraftingItem,
  DEFAULT_CRAFT_PRICES,
  extractTargetsFromItemState,
  instantiateRolledMod,
  listAvailableGoalGroups,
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
    expect(report.computeTimeMs).toBeLessThan(500);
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

function solverMod(id: string, side: 'P' | 'S', level = 1, pool: 'item' | 'bloodforged' | 'desecrated' | 'jewel' = 'item', group = id): CraftDataContext['mods'][number] {
  return { id, p: pool, t: side, lv: level, g: group, s: ['+(1-10) to maximum Life'], w: { default: 1 }, tags: ['life'] };
}

function cheapPrices(overrides: Record<string, number> = {}) {
  return {
    ...DEFAULT_CRAFT_PRICES, whiteBaseCost: 0.01, fracturedBaseCost: 1e8,
    materials: { ...DEFAULT_CRAFT_PRICES.materials, ...overrides },
  };
}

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
  expect(withMarks.computeTimeMs).toBeLessThan(150);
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
