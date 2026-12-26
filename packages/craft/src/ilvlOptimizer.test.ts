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
import { buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem, solveCraftingRoutes, type CraftDataContext } from './index.js';
import { analyzeOptimalItemLevels } from './ilvlOptimizer.js';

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

describe('PoE 2 item level optimizer', () => {
  const spell = { group: 'GlobalIncreaseSpellSkillGemLevel', side: 'S' as const, maxTierRank: 1 };

  it('chooses inexpensive level 64 tools for +2 spells and resistance', () => {
    const report = analyzeOptimalItemLevels('Crimson Amulet', 82, [
      { ...spell, maxTierRank: 2 }, { side: 'S', group: 'FireResistance', maxTierRank: 3 },
    ], ctx);
    expect(report.recommendedIlvl).toBe(64);
    const best = report.breakpoints.find((b) => b.isRecommended)!;
    expect(best.unlockedCheapToolsZh.join()).toMatch(/赤红之金.*啃噬锁骨/);
    expect(best.excludedPollutantCount).toBeGreaterThan(0);
    expect(best.targetWeightPct).toBeGreaterThan(0);
    expect(best.relativeEfficiencyVs82).toBeCloseTo(best.targetWeightPct / report.breakpoints.at(-1)!.targetWeightPct);
    expect(report.breakpoints.filter(b => b.isUnlockedTierCutoff).map(b => b.itemLevel))
      .toEqual([41, 60, 71, 75, 82]);
  });

  it('keeps +3 spells while excluding late suffix tiers and deduplicating the comparison pool', () => {
    const report = analyzeOptimalItemLevels('Crimson Amulet', 81, [spell], ctx);
    expect(report.recommendedIlvl).toBe(75);
    const levels = report.breakpoints.map(b => b.itemLevel);
    expect(levels).toEqual([...new Set(levels)].sort((a, b) => a - b));
    expect(levels).toEqual(expect.arrayContaining([35, 64, 75, 81, 82]));
    expect(levels.length).toBeLessThanOrEqual(12);
    const best = report.breakpoints.find((b) => b.isRecommended)!;
    expect(best.relativeEfficiencyVs82).toBeGreaterThan(1);
    expect(best.excludedHighlightsEn.length).toBeLessThanOrEqual(3);
    expect(best.excludedHighlightsEn.join()).toMatch(/Lv (79|8\d)/);
    expect(JSON.stringify(report)).not.toMatch(/\[[^\]]*\|/);
    expect(report.breakpoints[0]!.feasible).toBe(false);
  });

  it('excludes level 81 elemental damage from level 80 two-handed swords', () => {
    const report = analyzeOptimalItemLevels('Claymore', 82, [
      { side: 'P', group: 'LocalPhysicalDamage', maxTierRank: 2 },
    ], ctx);
    const row = report.breakpoints.find((b) => b.itemLevel === 80)!;
    expect(row.feasible).toBe(true);
    expect(row.excludedHighlightsEn.join()).toMatch(/Lv 81 · Adds .* (Fire|Cold|Lightning) Damage/);
  });

  it.each([
    ['Shrine Sceptre', 'P', 'GlobalIncreaseMinionSpellSkillGemLevelWeapon', 2, '赤红之铜'],
    ['Twig Circlet', 'S', 'GlobalIncreaseMinionSpellSkillGemLevel', 1, '赤红之革'],
  ] as const)('promotes exactly one tier on %s at 35', (base, side, group, maxTierRank, mark) => {
    const target = { side, group, maxTierRank };
    const row = analyzeOptimalItemLevels(base, 35, [target], ctx).breakpoints.find(b => b.itemLevel === 35)!;
    expect(row).toMatchObject({ feasible: true, usesUpgradingForgemark: true, targetWeightPct: 0 });
    expect(row.unlockedCheapToolsZh.join()).toContain(mark);
    expect(solveCraftingRoutes({ baseName: base, itemLevel: 35, targets: [target] }, ctx).feasible).toBe(true);
    const without = analyzeOptimalItemLevels(base, 35, [target], { ...ctx, meta: { ...ctx.meta, marks: [] } });
    expect(without.breakpoints.find(b => b.itemLevel === 35)?.feasible).toBe(false);
  });

  it('excludes unavailable bases and includes the first legal level for Warmonger Bow', () => {
    const report = analyzeOptimalItemLevels('Warmonger Bow', 82, [
      { side: 'P', group: 'LocalPhysicalDamage', maxTierRank: 99 },
    ], ctx);
    expect(report.breakpoints.find((b) => b.itemLevel === 75)).toMatchObject({
      feasible: false, usesUpgradingForgemark: false, targetWeightPct: 0,
      noteEn: 'Base requires item level ≥ 77.', noteZh: '该底材最低掉落物等为 77。', noteZhTw: '該基底最低掉落物等為 77。',
    });
    expect(report.breakpoints.find((b) => b.itemLevel === 77)?.feasible).toBe(true);
    expect(report.recommendedIlvl).toBeGreaterThanOrEqual(77);
    expect(analyzeOptimalItemLevels('Kamasan Tiara', 35, [
      { side: 'S', group: 'GlobalIncreaseMinionSpellSkillGemLevel', maxTierRank: 1 },
    ], ctx).breakpoints[0]?.feasible).toBe(false);
  });

  it('sums flexible alternatives once and reserves prefix capacity for Breach', () => {
    const flex = { id: 'any', side: 'S' as const, groups: ['FireResistance', 'ColdResistance', 'FireResistance'],
      minCount: 1, maxTierRank: 2, labelEn: 'Resistance', labelZh: '抗性', labelZhTw: '抗性' };
    const report = analyzeOptimalItemLevels('Crimson Amulet', 82, [], ctx, { flexibleGroups: [flex] });
    const pool = computePoolProbabilities(createBlankCraftingItem('Crimson Amulet', ctx, { rarity: 'RARE' }), ctx);
    const weight = pool.suffixGroups.filter((g) => flex.groups.includes(g.group)).flatMap((g) => g.tiers)
      .filter((t) => t.tierRank <= 2).reduce((sum, t) => sum + t.effectiveWeight, 0);
    expect(report.breakpoints.at(-1)?.feasible).toBe(true);
    expect(report.breakpoints.at(-1)?.targetWeightPct).toBeCloseTo(100 * weight / pool.suffixWeight);
    const prefixes = pool.prefixGroups.slice(0, 3).map((g) => ({ side: g.side, group: g.group, maxTierRank: 99 }));
    const opts = { promoteSkillPlusOneViaBreach: true, flexibleGroups: [flex] };
    expect(analyzeOptimalItemLevels('Crimson Amulet', 82, prefixes, ctx, opts).breakpoints.every((b) => !b.feasible)).toBe(true);
    const breachSpellReport = analyzeOptimalItemLevels('Crimson Amulet', 82, [spell], ctx, opts);
    expect(breachSpellReport.summaryEn).toContain('Essence');
    expect(breachSpellReport.breakpoints.find((b) => b.itemLevel === 64)?.feasible).toBe(false);
    expect(breachSpellReport.breakpoints.find((b) => b.itemLevel === 75)?.feasible).toBe(true);
  });

  it('rejects a second required Upgrading Forgemark in both analyses', () => {
    const baseName = 'Shrine Sceptre';
    const pool = computePoolProbabilities(createBlankCraftingItem(baseName, ctx, { itemLevel: 35, rarity: 'RARE' }), ctx);
    const targets = pool.prefixGroups.filter((g) => g.tiers[0]!.tierRank > 1).slice(0, 2)
      .map((g) => ({ group: g.group, side: g.side, maxTierRank: g.tiers[0]!.tierRank - 1 }));
    expect(targets).toHaveLength(2);
    const at35 = (goal: typeof targets) => analyzeOptimalItemLevels(baseName, 35, goal, ctx)
      .breakpoints.find(b => b.itemLevel === 35);
    for (const t of targets) expect(at35([t])?.usesUpgradingForgemark).toBe(true);
    expect(at35(targets)?.feasible).toBe(false);
    expect(solveCraftingRoutes({ baseName, itemLevel: 35, targets }, ctx).feasible).toBe(false);
  });

  it('supports Breach essence without inventing natural weight or a nonfinite ratio', () => {
    const report = analyzeOptimalItemLevels('Crimson Amulet', 82, [
      { side: 'P', group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' },
    ], ctx);
    expect(report.breakpoints.every((b) => b.feasible && !b.targetWeightPct && Number.isFinite(b.relativeEfficiencyVs82))).toBe(true);
    expect(report.summaryZh).toContain('精髓');
  });
});
