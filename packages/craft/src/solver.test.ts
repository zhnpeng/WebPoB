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
    expect(report.computeTimeMs).toBeLessThan(1500);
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
