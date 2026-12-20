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
import { buildCraftDataContext, type CraftDataContext } from './index.js';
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
    expect(report.breakpoints.map((b) => b.itemLevel)).toEqual([35, 64, 72, 75, 78, 80, 82]);
  });

  it('keeps +3 spells while excluding late suffix tiers and deduplicating the comparison pool', () => {
    const report = analyzeOptimalItemLevels('Crimson Amulet', 81, [spell], ctx);
    expect([75, 78]).toContain(report.recommendedIlvl);
    expect(report.breakpoints.map((b) => b.itemLevel)).toEqual([35, 64, 72, 75, 78, 80, 81, 82]);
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
    ['Kamasan Tiara', 'S', 'GlobalIncreaseMinionSpellSkillGemLevel', 1, '赤红之革'],
  ] as const)('promotes exactly one tier on %s at 35', (base, side, group, maxTierRank, mark) => {
    const target = { side, group, maxTierRank };
    const row = analyzeOptimalItemLevels(base, 35, [target], ctx).breakpoints[0]!;
    expect(row).toMatchObject({ feasible: true, usesUpgradingForgemark: true, targetWeightPct: 0 });
    expect(row.unlockedCheapToolsZh.join()).toContain(mark);
    const without = analyzeOptimalItemLevels(base, 35, [target], { ...ctx, meta: { ...ctx.meta, marks: [] } });
    expect(without.breakpoints[0]!.feasible).toBe(false);
  });

  it('supports Breach essence without inventing natural weight or a nonfinite ratio', () => {
    const report = analyzeOptimalItemLevels('Crimson Amulet', 82, [
      { side: 'P', group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' },
    ], ctx);
    expect(report.breakpoints.every((b) => b.feasible && !b.targetWeightPct && Number.isFinite(b.relativeEfficiencyVs82))).toBe(true);
    expect(report.summaryZh).toContain('精髓');
  });
});
