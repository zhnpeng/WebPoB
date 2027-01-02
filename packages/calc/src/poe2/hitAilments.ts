import type { DamageType } from '@webpob/core';
import { getPoe2EnemyAilmentThreshold, withTemporaryCondition } from '../ailmentAndDotEngine.js';
import type { ModDB } from '../modDb.js';

/** Upstream PoB2 v0.26.0 `Data/Misc.lua:14` `data.monsterPoiseThresholdTable` (levels 1..100). */
export const POE2_MONSTER_POISE_THRESHOLD: readonly number[] = [
  30, 40, 48, 57, 67, 79, 93, 106, 122, 142, 165, 192, 220, 254, 290, 344, 390, 437, 488, 542,
  599, 659, 724, 791, 862, 937, 1015, 1097, 1183, 1273, 1367, 1464, 1567, 1660, 1758, 1864, 1976, 2093, 2219, 2352,
  2494, 2644, 2804, 2971, 3150, 3369, 3598, 3846, 4109, 4387, 4685, 5002, 5338, 5697, 6078, 6485, 6915, 7377, 7866, 8386,
  8940, 9528, 10153, 10819, 26703, 28651, 30662, 32890, 35192, 53405, 57263, 61392, 65810, 70537, 106973, 114630, 122820, 131580, 140949, 213635,
  225270, 236905, 248540, 260175, 271810, 283445, 295080, 306715, 318350, 329985, 341620, 353255, 364890, 376525, 388160, 399795, 411430, 423065, 434700, 446335,
];


const damageTypes = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;
const poise = {
  Freeze: { scale: 2.1, damage: ['Cold'] },
  Electrocute: { scale: 1.7, damage: [] },
  HeavyStun: { scale: 0.58, damage: damageTypes },
  Pin: { scale: 4.2, damage: [] },
} as const;

type PoiseAilment = keyof typeof poise;
type HitDamage = Partial<Record<DamageType, number>>;

interface HitAilmentInput {
  db: ModDB;
  enemyDb: ModDB;
  flags: number;
  keywords: number;
  enemyLevel: number;
  ailmentThreshold?: number;
  critChance: number;
  critMultiplier: number;
  damage: HitDamage;
  criticalDamage?: HitDamage;
}

/** The non-critical and critical passes have independent eligibility and scaling. */
export function calcPoe2HitAilments(input: HitAilmentInput) {
  const { db, enemyDb, flags, keywords, enemyLevel } = input;
  const critPortion = db.flag(['AilmentsAreNeverFromCrit', 'NoCritAilments'], flags, keywords)
    ? 0 : Math.max(0, Math.min(1, input.critChance / 100));
  const hitPortion = 1 - critPortion;
  const mod = (actor: ModDB, stats: string[]) =>
    Math.max(0, 1 + actor.sum('INC', stats, flags, keywords) / 100) * actor.more(stats, flags, keywords);
  const threshold = Math.max(1, input.ailmentThreshold ?? getPoe2EnemyAilmentThreshold(enemyLevel, enemyDb));
  const poiseThreshold = POE2_MONSTER_POISE_THRESHOLD[Math.max(1, Math.min(100, Math.round(enemyLevel || 82))) - 1] ?? 225270;

  function evaluate(critical: boolean) {
    return withTemporaryCondition(db, 'CriticalStrike', critical, () => {
      function sourceDamage(ailment: PoiseAilment | 'Shock' | 'Chill' | 'Ignite', defaults: readonly DamageType[], buildup = false) {
        if (db.flag(`Cannot${ailment}`, flags, keywords)) return 0;
        const unbound = /^(Freeze|Shock|Chill|Ignite)$/.test(ailment) &&
          db.flag('AllDamageContributesToElementalAilments', flags, keywords);
        const allDamage = unbound || db.flag([`AllDamageContributesTo${ailment}`, `AllDamageCan${ailment}`], flags, keywords);
        return damageTypes.reduce((total, type) => {
          if (db.flag(`${type}Cannot${ailment}`, flags, keywords) ||
              !(allDamage || defaults.includes(type) || db.flag([
                `${type}Can${ailment}`, `${type}DamageCan${ailment}`, `${type}ContributesTo${ailment}`, `Can${ailment}`,
              ], flags, keywords))) return total;
          const damage = critical
            ? input.criticalDamage?.[type] ?? (input.damage[type] ?? 0) * input.critMultiplier
            : input.damage[type] ?? 0;
          if (!buildup) return total + damage;
          const override = db.override(`${ailment}${type}${critical ? 'Crit' : 'Hit'}Damage`, flags, keywords);
          return total + (override ?? damage) * db.more(`${type}${ailment}Buildup`, flags, keywords);
        }, 0);
      }
      function buildup(ailment: PoiseAilment) {
        const stats = ['EnemyImmobilisationBuildup', 'ImmobilisationBuildup'];
        const specific = [`Enemy${ailment}Buildup`, `${ailment}Buildup`];
        const enemyStats = [`${ailment}Buildup`, 'ImmobilisationBuildup'];
        const thresholds = ['PoiseThreshold', `${ailment}Threshold`];
        if (ailment === 'HeavyStun') {
          specific.push('StunBuildup');
          enemyStats.push('StunBuildup');
          thresholds.push('EnemyStunThreshold');
        }
        if (ailment === 'Freeze' || ailment === 'Electrocute') thresholds.push('EnemyAilmentThreshold', 'AilmentThreshold');
        const incStats = db.flag(`PinBuildupInsteadOf${ailment}Buildup`, flags, keywords) ? stats : [...stats, ...specific];
        const cap = Math.max(1, Math.floor(poiseThreshold * mod(enemyDb, thresholds)));
        return sourceDamage(ailment, poise[ailment].damage, true) * poise[ailment].scale * 100 / cap *
          Math.max(0, 1 + db.sum('INC', incStats, flags, keywords) / 100) *
          db.more([...stats, ...specific], flags, keywords) * mod(enemyDb, enemyStats);
      }
      const shockDamage = sourceDamage('Shock', ['Lightning']);
      const chanceStats = ['ShockChance', 'EnemyShockChance', 'AilmentChance'];
      const shockChance = shockDamage > 0 ? Math.max(0, Math.min(100,
        db.override('ShockChance', flags, keywords) ??
        (shockDamage * 25 / threshold + db.sum('BASE', chanceStats, flags, keywords) + enemyDb.sum('BASE', 'SelfShockChance')) *
          Math.max(0, 1 + (db.sum('INC', chanceStats, flags, keywords) + enemyDb.sum('INC', 'SelfShockChance')) / 100) *
          db.more(chanceStats, flags, keywords) * enemyDb.more('SelfShockChance'),
      )) : 0;
      return {
        Freeze: buildup('Freeze'), Electrocute: buildup('Electrocute'), HeavyStun: buildup('HeavyStun'), Pin: buildup('Pin'),
        shockChance, shockMagnitude: mod(db, ['EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude', 'EnemyShockEffect', 'ShockEffect']),
      };
    });
  }

  const hit = evaluate(false);
  const crit = critPortion > 0 ? evaluate(true) : hit;
  const hitShock = hit.shockChance * hitPortion;
  const critShock = crit.shockChance * critPortion;
  const shockChance = hitShock + critShock;
  return {
    freezeBuildup: hit.Freeze * hitPortion + crit.Freeze * critPortion,
    electrocuteBuildup: hit.Electrocute * hitPortion + crit.Electrocute * critPortion,
    heavyStunBuildup: hit.HeavyStun * hitPortion + crit.HeavyStun * critPortion,
    pinBuildup: hit.Pin * hitPortion + crit.Pin * critPortion,
    shockChance,
    shockMagnitude: (shockChance > 0 ? (hitShock * hit.shockMagnitude + critShock * crit.shockMagnitude) / shockChance : hit.shockMagnitude) *
      mod(enemyDb, ['SelfShockMagnitude', 'AilmentMagnitude', 'EnemyShockMagnitude', 'ShockMagnitude', 'ShockEffect']),
  };
}
