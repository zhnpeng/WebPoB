import type { CalcOffenceOutput, GemInstance } from '@webpob/core';

export interface SkillGemQualityBadgeInfo {
  qualityBonus: number;
  effectiveQuality: number;
}

/**
 * Resolves the exact effective quality badge for an active skill gem instance in `SkillsTab`.
 * Uses `activeGemQualityBonusByInstanceId[gemInst.instanceId]` emitted by the calc engine so
 * sibling active gems in the same group (e.g. Fireball + Cleave in Spell-Quality Gloves) and
 * non-main skill groups with local/support quality bonuses each display their true effective quality.
 */
export function resolveSkillGemQualityBadge(
  gemInst: Pick<GemInstance, 'instanceId' | 'quality' | 'fromItem'>,
  offence: Pick<CalcOffenceOutput, 'activeGemQualityBonusByInstanceId' | 'globalSkillQualityBonus'> | undefined,
): SkillGemQualityBadgeInfo | null {
  if (!offence || gemInst.fromItem) return null;
  const perGemBonus = offence.activeGemQualityBonusByInstanceId?.[gemInst.instanceId];
  const qualityBonus = Math.max(
    0,
    perGemBonus !== undefined ? perGemBonus : (offence.globalSkillQualityBonus ?? 0),
  );
  if (qualityBonus <= 0) return null;
  return {
    qualityBonus,
    effectiveQuality: gemInst.quality + qualityBonus,
  };
}
