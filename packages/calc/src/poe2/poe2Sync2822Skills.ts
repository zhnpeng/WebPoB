import type { GemLevelStats } from '@webpob/core';

/** Cyclone's sustained hit interval when all overlapping sand disks connect. */
export function computePoe2CycloneSandDiskHitTime(
  skillData: GemLevelStats['skillData'],
  duration: number | undefined,
): number | undefined {
  const spawn = skillData?.sandDiskSpawnInterval;
  const hit = skillData?.sandDiskHitInterval;
  if (typeof spawn !== 'number' || typeof hit !== 'number' || duration === undefined ||
      spawn <= 0 || hit <= 0 || duration <= 0) return undefined;
  const interval = spawn * hit / duration;
  return Number.isFinite(interval) && interval > 0 ? interval : undefined;
}

/** Projectile count includes the first projectile. Round only the final stage bonus. */
export function computePoe2AdditionalProjectileStages(
  stagesPerProjectile: number,
  projectileCountBase: number,
  projectileCountMore: number,
): number {
  return Math.floor((projectileCountBase * projectileCountMore - 1) * stagesPerProjectile);
}

/** Flat physical damage before the inherited attack damage multiplier. */
export function computePoe2BloodNovaBaseDamage(
  lifeUnreserved: number,
  currentLifePct: number,
  consumedPct = 25,
): number {
  const lifeFraction = Math.max(0, Math.min(100, currentLifePct)) / 100;
  return Math.ceil(lifeUnreserved * lifeFraction * (consumedPct / 100));
}

export function computePoe2InfernalStepSelfHit(
  fireDamagePerFlame: number,
  flames: number,
): { rawFireDamage: number; flames: number } {
  const stacks = Math.max(1, flames);
  return { rawFireDamage: fireDamagePerFlame * stacks, flames: stacks };
}

/** Infernal Step lands one normal-speed strike before the faster repeats. */
export function computePoe2InfernalStepAverageMoreSpeed(strikes: number, flickerMoreSpeed: number): number {
  if (strikes <= 1) return 0;
  const elapsed = 1 + (strikes - 1) / (1 + flickerMoreSpeed / 100);
  return (strikes / elapsed - 1) * 100;
}

/** Eviscerate spends one attack time winding up before its first damaging strike. */
export function computePoe2EvisceratePreDamage(
  strikes: number,
  flickersMoreSpeed: number,
  damagePerFlicker: number,
): { averageMoreSpeedPct: number; averageMoreDamagePct: number; averageBurstHits: number } {
  if (strikes <= 0) return { averageMoreSpeedPct: 0, averageMoreDamagePct: 0, averageBurstHits: 0 };
  const elapsed = 1 + strikes / (1 + flickersMoreSpeed / 100);
  return {
    averageMoreSpeedPct: (strikes / elapsed - 1) * 100,
    averageMoreDamagePct: (strikes - 1) * damagePerFlicker / 2,
    averageBurstHits: strikes,
  };
}
