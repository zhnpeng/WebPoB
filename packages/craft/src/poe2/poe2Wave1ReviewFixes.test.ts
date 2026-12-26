import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getUniquesForGame,
  registerBaseItems,
  registerCraftMeta,
  registerItemMods,
  registerUniques,
} from '@webpob/data';
import {
  analyzeOptimalItemLevels,
  applyCraftAction,
  buildBaseTierRankMap,
  buildCraftDataContext,
  computePoolProbabilities,
  createBlankCraftingItem,
  createRouteBase,
  createUniqueCraftingItem,
  DEFAULT_CRAFT_PRICES,
  getAffixCapacities,
  getMaterialPriceEx,
  simulateCraftRouteTrials,
  solveCraftingRoutes,
  validateCraftAction,
  type CraftDataContext,
  type CraftRouteGoal,
} from '../index.js';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  registerUniques(read('uniques'));
  ctx = buildCraftDataContext()!;
});

describe('Wave 1 independent review regression suite', () => {
  it('P1-1: keeps explicit essence targets consistent between solver and concrete live trials', () => {
    for (const [baseName, group, side] of [
      ['Burnished Gauntlets', 'IncreasedLife', 'P'],
      ['Gold Ring', 'ManaRegeneration', 'S'],
    ] as const) {
      const goal: CraftRouteGoal = {
        baseName,
        itemLevel: 82,
        targets: [{ side, group, maxTierRank: 1, sourcePool: 'essence' }],
      };
      const solved = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
      expect(solved.feasible).toBe(true);
      expect(solved.routes.length).toBeGreaterThan(0);
      const concrete = simulateCraftRouteTrials(solved.routes[0]!, goal, DEFAULT_CRAFT_PRICES, ctx, {
        trials: 10,
        mode: 'concrete',
        maxStepsPerTrial: 25,
        seed: 42,
      });
      expect(concrete.completedTrials).toBe(10);
    }
    // Negative control: plain Transmutation rolling IncreasedLife1 (seed 19) or IncreasedLife3 (seed 87)
    // must NOT satisfy explicit Essence IncreasedLife without Essence provenance.
    const gloveGoal: CraftRouteGoal = {
      baseName: 'Burnished Gauntlets',
      itemLevel: 82,
      targets: [{ side: 'P', group: 'IncreasedLife', maxTierRank: 1, sourcePool: 'essence' }],
    };
    const gloveSolved = solveCraftingRoutes(gloveGoal, ctx, DEFAULT_CRAFT_PRICES);
    for (const seed of [19, 87]) {
      const singleStep = simulateCraftRouteTrials(gloveSolved.routes[0]!, gloveGoal, DEFAULT_CRAFT_PRICES, ctx, {
        trials: 1,
        mode: 'concrete',
        maxStepsPerTrial: 1,
        seed,
      });
      expect(singleStep.completedTrials).toBe(0);
    }
  });

  it('P1-2: createRouteBase preserves Serle and Thrud craft-rule runes on guided Warmonger Bow starts', () => {
    const start = createBlankCraftingItem('Warmonger Bow', ctx, { itemLevel: 82, rarity: 'RARE' });
    start.socketCount = 2;
    start.runes = ["Serle's Triumph", "Thrud's Might"];
    const goal: CraftRouteGoal = {
      baseName: 'Warmonger Bow',
      itemLevel: 82,
      startingItem: start,
      targets: [
        { side: 'S', group: 'LocalIncreasedAttackSpeed', maxTierRank: 2 },
        { side: 'S', group: 'LocalCriticalStrikeChance', maxTierRank: 2 },
        { side: 'S', group: 'LocalCriticalStrikeMultiplier', maxTierRank: 2 },
        { side: 'S', group: 'DestructionInfluenceElementalModifierEffect', maxTierRank: 2 },
      ],
    };
    const rebuilt = createRouteBase(goal, ctx, 'RARE');
    expect(rebuilt.runes).toEqual(["Serle's Triumph", "Thrud's Might"]);
    expect(getAffixCapacities(rebuilt).maxSuffixes).toBe(4);
    const solved = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
    expect(solved.feasible).toBe(true);
    expect(solved.routes.length).toBeGreaterThan(0);
    const ilvlWithRunes = analyzeOptimalItemLevels('Warmonger Bow', 82, goal.targets, ctx, { startingItem: start });
    expect(ilvlWithRunes.breakpoints.some((b) => b.feasible)).toBe(true);
    const ilvlWithoutRunes = analyzeOptimalItemLevels('Warmonger Bow', 82, goal.targets, ctx);
    expect(ilvlWithoutRunes.breakpoints.every((b) => !b.feasible)).toBe(true);
  });

  it('P1-3: ilvlOptimizer accepts flexibleGroups minCount >= 2 without doubling union weight', () => {
    const flex = [{
      id: 'elem-res-2',
      side: 'S' as const,
      groups: ['FireResistance', 'ColdResistance', 'LightningResistance'],
      minCount: 2,
      maxTierRank: 1,
      labelEn: 'Any 2 T1 Elemental Resistances',
      labelZh: '任意 2 条 T1 元素抗性',
      labelZhTw: '任意 2 條 T1 元素抗性',
    }];
    const oneFlex = [{ ...flex[0]!, minCount: 1 }];
    const report2 = analyzeOptimalItemLevels('Crimson Amulet', 82, [], ctx, { flexibleGroups: flex });
    const report1 = analyzeOptimalItemLevels('Crimson Amulet', 82, [], ctx, { flexibleGroups: oneFlex });
    const bp82Two = report2.breakpoints.find((b) => b.itemLevel === 82);
    const bp82One = report1.breakpoints.find((b) => b.itemLevel === 82);
    expect(bp82Two?.feasible).toBe(true);
    expect(bp82One?.feasible).toBe(true);
    expect(bp82Two!.targetWeightPct).toBeCloseTo(bp82One!.targetWeightPct, 6);
    expect(bp82Two!.targetWeightPct).toBeLessThanOrEqual(100);
  });

  it('P1-4: never consumes OmenofCorruption to emit a no-change draw on clean double_corrupt Uniques', () => {
    const blood = getUniquesForGame('poe2').find((u) => u.en === 'Blood of the Warrior');
    expect(blood).toBeDefined();
    const item = createUniqueCraftingItem(blood!, ctx, { itemLevel: 82 });
    const check = validateCraftAction(item, { kind: 'double_corrupt' }, ['OmenofCorruption'], ctx);
    if (check.valid) {
      const res = applyCraftAction(item, { kind: 'double_corrupt' }, ['OmenofCorruption'], ctx, () => 0);
      expect(res.logEn.toLowerCase()).not.toContain('no change');
    } else {
      expect(check.consumedOmenIds).toEqual([]);
    }
  });

  it('P2-7: invalidates poolResolver caches after in-place mutation of ctx.mods', () => {
    const mod3 = ctx.modById.get('IncreasedLife3')!;
    const mod4 = ctx.modById.get('IncreasedLife4')!;
    const mutableMods = [mod3];
    const miniCtx: CraftDataContext = {
      ...ctx,
      mods: mutableMods,
      modsByPool: undefined,
      modById: new Map([[mod3.id, mod3], [mod4.id, mod4]]),
    };
    const item = createBlankCraftingItem('Gold Ring', miniCtx, { itemLevel: 82, rarity: 'RARE' });
    const baseTags = new Set(['ring', 'default']);
    const beforeRanks = buildBaseTierRankMap('item', baseTags, miniCtx);
    expect(beforeRanks.get(mod3.id)).toBe(1);
    expect(beforeRanks.get(mod4.id)).toBeUndefined();

    mutableMods.push(mod4);
    const afterRanks = buildBaseTierRankMap('item', baseTags, miniCtx);
    expect(afterRanks.get(mod4.id)).toBe(1);
    expect(afterRanks.get(mod3.id)).toBe(2);
    const pool = computePoolProbabilities(item, miniCtx);
    const lifeGroup = pool.prefixGroups.find((g) => g.group === 'IncreasedLife');
    expect(lifeGroup?.tiers.map((t) => t.mod.id)).toContain(mod4.id);

    // In-place element replacement (same length) also invalidates both rank map and pool.
    const singleMods = [mod3];
    const singleCtx: CraftDataContext = {
      ...ctx,
      mods: singleMods,
      modsByPool: undefined,
      modById: new Map([[mod3.id, mod3], [mod4.id, mod4]]),
    };
    expect(buildBaseTierRankMap('item', baseTags, singleCtx).get(mod3.id)).toBe(1);
    singleMods[0] = mod4;
    expect(buildBaseTierRankMap('item', baseTags, singleCtx).get(mod4.id)).toBe(1);
    expect(buildBaseTierRankMap('item', baseTags, singleCtx).get(mod3.id)).toBeUndefined();
    const replacedPool = computePoolProbabilities(item, singleCtx);
    expect(replacedPool.prefixGroups.find((g) => g.group === 'IncreasedLife')?.tiers.map((t) => t.mod.id)).toEqual([mod4.id]);

    // Replacing an arbitrary middle index in a full-size unfrozen catalog copy also reflects immediately.
    const clonedMods = ctx.mods.slice();
    const idxLife3 = clonedMods.findIndex((m) => m.id === 'IncreasedLife3');
    expect(idxLife3).toBeGreaterThan(0);
    const clonedCtx: CraftDataContext = {
      ...ctx,
      mods: clonedMods,
      modsByPool: undefined,
      modById: new Map(clonedMods.map((m) => [m.id, m])),
    };
    expect(buildBaseTierRankMap('item', baseTags, clonedCtx).get('IncreasedLife3')).toBeGreaterThan(1);
    const raised = { ...clonedMods[idxLife3]!, lv: 83 };
    clonedMods[idxLife3] = raised;
    expect(buildBaseTierRankMap('item', baseTags, clonedCtx).get('IncreasedLife3')).toBe(1);
    const ilvl82Pool = computePoolProbabilities(item, clonedCtx);
    const life82 = ilvl82Pool.prefixGroups.find((g) => g.group === 'IncreasedLife');
    expect(life82?.tiers.some((t) => t.mod.id === 'IncreasedLife3')).toBe(false);
  });

  it('P2-8: respects explicit DivineOrb price even when equal to default 120 while divineToExalt differs', () => {
    const prices = {
      ...DEFAULT_CRAFT_PRICES,
      divineToExalt: 90,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, DivineOrb: 120 },
    };
    expect(getMaterialPriceEx('DivineOrb', prices, ctx)).toBe(120);
    const { DivineOrb: _omit, ...withoutDivine } = DEFAULT_CRAFT_PRICES.materials;
    expect(getMaterialPriceEx('DivineOrb', { ...DEFAULT_CRAFT_PRICES, divineToExalt: 90, materials: withoutDivine }, ctx)).toBe(90);
  });
});
