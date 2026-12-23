import { DAMAGE_TYPES } from '@webpob/core';
import type { OffenceCriticalHitResult } from '../offenceCritAndMitigation.js';
import { round2 } from '../actorRuntimeTypes.js';

/** PoB2 averages alternating weapon hits after each hand's crit and mitigation pass. */
export function combinePoe2WeaponHits(main: OffenceCriticalHitResult, off: OffenceCriticalHitResult): OffenceCriticalHitResult {
  const total = main.totalAvgHit + off.totalAvgHit;
  const avg = (a: number, b: number) => (a + b) / 2;
  const withCrit = main.totalAvgHit * main.effectiveCritMultiplier + off.totalAvgHit * off.effectiveCritMultiplier;
  const combined = {
    ...main,
    weaponBaseCrit: avg(main.weaponBaseCrit, off.weaponBaseCrit),
    skillBaseCrit: avg(main.skillBaseCrit, off.skillBaseCrit),
    baseCritChance: avg(main.baseCritChance, off.baseCritChance),
    critChance: round2(avg(main.critChance, off.critChance)),
    preEffectiveCritChance: round2(avg(main.preEffectiveCritChance, off.preEffectiveCritChance)),
    critMultiplier: Math.round(avg(main.critMultiplier, off.critMultiplier)),
    totalAvgHit: total / 2,
    effectiveCritMultiplier: total > 0 ? withCrit / total : 1,
    doubleDamageMult: withCrit > 0 ? (main.totalAvgHit * main.effectiveCritMultiplier * main.doubleDamageMult +
      off.totalAvgHit * off.effectiveCritMultiplier * off.doubleDamageMult) / withCrit : 1,
    damageByType: { ...main.damageByType },
    preMitigationHitByType: { ...main.preMitigationHitByType },
    penetrationByType: { ...main.penetrationByType },
    effectiveEnemyResistByType: { ...main.effectiveEnemyResistByType },
  };
  let dominant = 0;
  for (const dt of DAMAGE_TYPES) {
    const a = main.damageByType[dt], b = off.damageByType[dt];
    const average = avg(a.average, b.average);
    combined.damageByType[dt] = { min: Math.round(avg(a.min, b.min)), max: Math.round(avg(a.max, b.max)), average: round2(average) };
    combined.preMitigationHitByType[dt] = avg(main.preMitigationHitByType[dt], off.preMitigationHitByType[dt]);
    if (average <= 0) continue;
    // A type contributed by just one hand retains that hand's full penetration.
    for (const key of ['penetrationByType', 'effectiveEnemyResistByType'] as const) {
      combined[key][dt] = ((main[key][dt] ?? 0) * a.average + (off[key][dt] ?? 0) * b.average) / (2 * average);
    }
    if (average > dominant) {
      dominant = average;
      combined.dominantDamageType = dt;
      combined.dominantPacketStatNames = (a.average >= b.average ? main : off).dominantPacketStatNames;
    }
  }
  return combined;
}
