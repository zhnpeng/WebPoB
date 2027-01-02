/** PoE 1 and PoE 2 ailment magnitude, duration, stacks and skill DoTs. */
import { cooldownTicks } from './triggerCadenceEngine.js';
import { poe1AilmentRepeatPlan } from './poe1/gemTagProducersPoe1.js';
import { DAMAGE_TYPES, KeywordFlag, ModFlag, type DamageType, type GameId } from '@webpob/core';
import { WEAPON_MOD_FLAGS } from './actorBusRuntime.js';
import { clamp, POB_SERVER_TICK_SEC, round2, type SkillDataMap } from './actorRuntimeTypes.js';
import { DMG_BIT, ELE_MASK, type DamagePackets } from './damageConversion.js';
import { ModDB } from './modDb.js';

export interface EnemyDefenceProfile {
  enemyLevel?: number;
  enemyFireResist?: number;
  enemyColdResist?: number;
  enemyLightningResist?: number;
  enemyChaosResist?: number;
  enemyArmour?: number;
  enemyEvasion?: number;
  enemyMoving?: boolean;
  enemyAggravatedBleed?: boolean;
  enemyMaxResist?: number;
}

export interface AuthenticDotInput {
  game: GameId;
  /** Skill/actor ModDB (player `skillDb` or `minionDb`). */
  skillDb: ModDB;
  /** Enemy ModDB holding curses, exposure, wither, shock, scorch, etc. */
  enemyDb: ModDB;
  /** Pre-INC/MORE converted base average hit damage per DamageType (for PoE 1 ailments). */
  baseDamageByType: Partial<Record<DamageType, number>>;
  /** Optional pre-INC/MORE converted base [min, max] per DamageType (for PoE 1 Volatility / Ryslatha top-roll selection). */
  baseDamageRangeByType?: Partial<Record<DamageType, [number, number]>>;
  /** Optional per-packet conversion-mask [min, max] map (PoE 1 CalcOffence.lua:143 calcAilmentSourceDamage). */
  baseDamagePacketsByType?: DamagePackets;
  /**
   * PoE 2 post-INC/MORE, pre-enemy-mitigation average hit damage per DamageType
   * (used for PoE 2 Poison/Bleed/Ignite magnitude scaling; falls back to scaling `baseDamageByType` if omitted).
   */
  preMitigationHitByType?: Partial<Record<DamageType, number>>;
  /** Optional min/max/average hit damage ranges for PoE 2 over-stacking roll uplift. */
  hitDamageRangeByType?: Partial<Record<DamageType, { min: number; max: number; average: number }>>;
  /** Skill ModFlags (e.g. `ModFlag.Attack | ModFlag.Melee | ModFlag.Hit`). */
  flags?: number;
  /** Skill KeywordFlags. */
  keywordFlags?: number;
  /** Attacks or casts per second. */
  speed: number;
  /** Effective hit chance percentage `0..100` (default 100). */
  hitChancePct?: number;
  /** Effective critical strike chance percentage `0..100` (default 0). */
  critChancePct?: number;
  /** Total critical strike multiplier percentage (e.g. 150 in PoE 1, 200 in PoE 2). */
  critMultiplierPct?: number;
  /** Minion actors have their own crit bonus and skill-level repeat modifiers. */
  isMinion?: boolean;
  /** Cooldown-limited grenades retain fractional per-second ignite damage. */
  isGrenade?: boolean;
  /** Raw pre-override PoE 1 critical strike multiplier percentage (used by Perfect Agony). */
  rawCritMultiplierPct?: number;
  /** Hits per skill use (default 1; e.g. 2 for Double Strike or multi-proj shotguns). */
  hitsPerUse?: number;
  /** Single-application preview mode (e.g. unsourced attack trigger with global cooldown but no per-hand attack clock). */
  singleApplicationPreview?: boolean;
  /** Whether the skill is an Attack (used for PoE 1 Bleed gating; defaults to `(flags & ModFlag.Attack) !== 0`). */
  isAttack?: boolean;
  /** Whether the skill has the `Duration` tag (so generic Skill Effect Duration scales Poison). */
  skillHasDurationTag?: boolean;
  /** Explicit override for Crimson Dance (in addition to `skillDb.flag('CrimsonDance')`). */
  crimsonDance?: boolean;
  /** Explicit override for Moving / Aggravated Bleeding. */
  enemyMovingOrAggravated?: boolean;
  /** Optional `skillData` table for non-ailment DoTs, poison/bleed/ignite durations, and single-poison caps. */
  skillData?: SkillDataMap;
  /** Optional base enemy resists/armour/moving profile. */
  enemyConfig?: EnemyDefenceProfile;
}

export interface PoisonDotBreakdown {
  unmitigatedDps: number;
  chancePct: number;
  singleStackDps: number;
  effectiveStacks: number;
  maxStacks: number;
  effectiveDurationSec: number;
  fasterMult: number;
  totalDps: number;
  isSinglePoisonCap: boolean;
}

export interface BleedDotBreakdown {
  chancePct: number;
  singleStackDps: number;
  effectiveStacks: number;
  maxStacks: number;
  effectiveDurationSec: number;
  fasterMult: number;
  isAggravatedOrMoving: boolean;
  isCrimsonDance: boolean;
  totalDps: number;
}

export interface IgniteDotBreakdown {
  effectiveChancePct: number;
  singleStackDps: number;
  effectiveStacks: number;
  effectiveDurationSec: number;
  fasterMult: number;
  totalDps: number;
}

export interface SkillSpellDotBreakdown {
  byType: Record<DamageType, number>;
  effectiveStacks: number;
  totalDps: number;
}

/** PoB2 CHANCE_AILMENT weights the stronger hand by the global stack
 * count (default one). Each hand has already applied its own hit chance,
 * ailment chance and duration to its DPS. */
export function combineWeaponIgnites(
  a: IgniteDotBreakdown, b: IgniteDotBreakdown, stacks: number, maxStacks: number,
): IgniteDotBreakdown {
  const [high, low] = a.totalDps >= b.totalDps ? [a, b] : [b, a];
  const weight = clamp(stacks / Math.max(1, maxStacks), 0, 1);
  const mix = (key: keyof IgniteDotBreakdown) => high[key] * weight + low[key] * (1 - weight);
  return {
    effectiveChancePct: (a.effectiveChancePct + b.effectiveChancePct) / 2,
    singleStackDps: mix('singleStackDps'), effectiveStacks: mix('effectiveStacks'),
    effectiveDurationSec: mix('effectiveDurationSec'), fasterMult: mix('fasterMult'),
    totalDps: mix('totalDps'),
  };
}

export interface AuthenticDotResult {
  poison: PoisonDotBreakdown;
  bleed: BleedDotBreakdown;
  ignite: IgniteDotBreakdown;
  skillDot: SkillSpellDotBreakdown;
  causticGroundDps?: number;
  burningGroundDps?: number;
  totalDotDps: number;
}

export const DAMAGE_TYPE_TO_KEYWORD: Record<DamageType, number> = {
  Physical: KeywordFlag.Physical | KeywordFlag.PhysicalDot,
  Lightning: KeywordFlag.Lightning | KeywordFlag.LightningDot,
  Cold: KeywordFlag.Cold | KeywordFlag.ColdDot,
  Fire: KeywordFlag.Fire | KeywordFlag.FireDot,
  Chaos: KeywordFlag.Chaos | KeywordFlag.ChaosDot,
};

export function getEnemyResistForDot(
  dt: DamageType,
  enemyDb: ModDB,
  enemyConfig: EnemyDefenceProfile | undefined,
  flags: number,
  kwFlags: number,
): number {
  if (dt === 'Physical') {
    // PoB CalcOffence.lua:4631,5879 — Physical DoTs / Bleed are mitigated only by positive PhysicalDamageReduction [0..90]
    return clamp(enemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags), 0, 90);
  }
  const maxRes = enemyConfig?.enemyMaxResist ?? 75;
  if (dt === 'Fire') {
    const overrideDot = enemyDb.override('FireResistDotOverride', flags, kwFlags);
    if (overrideDot !== null) return clamp(overrideDot, -200, maxRes);
  }
  const overrideRes = enemyDb.override(`${dt}Resist`, flags, kwFlags);
  if (overrideRes !== null) return clamp(overrideRes, -200, maxRes);

  const cfgBase =
    dt === 'Fire'
      ? (enemyConfig?.enemyFireResist ?? 0)
      : dt === 'Cold'
        ? (enemyConfig?.enemyColdResist ?? 0)
        : dt === 'Lightning'
          ? (enemyConfig?.enemyLightningResist ?? 0)
          : (enemyConfig?.enemyChaosResist ?? 0);
  const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
  const statNames = isEle ? [`${dt}Resist`, 'ElementalResist'] : [`${dt}Resist`];
  const rawBase = cfgBase + enemyDb.sum('BASE', statNames, flags, kwFlags);
  // PoB CalcOffence.lua:507 — INC/MORE on enemy resistance (e.g. Eye of Malice +50% INC scales negative resists too)
  const resMod =
    Math.max(0, 1 + enemyDb.sum('INC', statNames, flags, kwFlags) / 100) *
    enemyDb.more(statNames, flags, kwFlags);
  return clamp(rawBase * resMod, -200, maxRes);
}

export function getEnemyDotTakenMult(
  dt: DamageType,
  ailmentSpecificTakenStat: string | null,
  enemyDb: ModDB,
  flags: number,
  kwFlags: number,
): number {
  const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
  // PoB CalcOffence.lua:4632,4902,5253,5876 & PoB2 CalcOffence.lua:5386
  const statNames = [
    'DamageTaken',
    'DotDamageTaken',
    'DamageTakenOverTime',
    `${dt}DamageTaken`,
    `${dt}DamageTakenOverTime`,
  ];
  if (isEle) {
    statNames.push('ElementalDamageTaken', 'ElementalDamageTakenOverTime');
  }
  if (ailmentSpecificTakenStat) statNames.push(ailmentSpecificTakenStat);
  const inc = enemyDb.sum('INC', statNames, flags, kwFlags);
  const more = enemyDb.more(statNames, flags, kwFlags);
  return Math.max(0, 1 + inc / 100) * more;
}

/** PoB CalcOffence.lua:1499 / PoB2 CalcOffence.lua:448 — Temporal Chains / debuff expiration multiplier. */
export function getEnemyDebuffDurationMult(enemyDb: ModDB, flags: number, kwFlags: number): number {
  const expireRate =
    Math.max(0, 1 + enemyDb.sum('INC', 'BuffExpireFaster', flags, kwFlags) / 100) *
    enemyDb.more('BuffExpireFaster', flags, kwFlags);
  return 1 / Math.max(0.25, expireRate);
}

export const POE2_MONSTER_AILMENT_THRESHOLD: readonly number[] = [
  15, 20, 24, 28, 34, 39, 46, 52, 60, 70, 81, 95, 110, 126, 144, 171, 193, 218, 245, 275,
  306, 340, 376, 413, 455, 497, 543, 590, 641, 695, 752, 812, 874, 950, 1033, 1123, 1220, 1326, 1442, 1568,
  1705, 1854, 2015, 2192, 2384, 2564, 2757, 2966, 3188, 3426, 3681, 3955, 4247, 4560, 4895, 5254, 5638, 6049, 6489, 6959,
  7462, 8001, 8576, 9193, 9649, 10228, 10841, 11492, 12181, 18272, 19369, 20531, 21763, 23068, 34602, 36679, 38879, 41212, 43685, 65527,
  68415, 71303, 74191, 77079, 79967, 82855, 85743, 88631, 91519, 94407, 97295, 100183, 103071, 105959, 108847, 111735, 114623, 117511, 120399, 123287,
];

export function getPoe2EnemyAilmentThreshold(enemyLevel: number, enemyDb: ModDB): number {
  // PoB2 Pinnacle Boss default is level 82 (71303); level 84 is 77079.
  const lv = clamp(Math.round(enemyLevel || 82), 1, 100);
  const base = POE2_MONSTER_AILMENT_THRESHOLD[lv - 1] ?? 71303;
  // Note: `normalizeEnemyStat` strips `Enemy` prefix to `AilmentThreshold` inside `enemyDb`
  const threshStats = ['EnemyAilmentThreshold', 'AilmentThreshold'];
  const inc = enemyDb.sum('INC', threshStats);
  const more = enemyDb.more(threshStats);
  return Math.max(1, base * Math.max(0.05, 1 + inc / 100) * more);
}

export function withTemporaryCondition<T>(db: ModDB, name: string, value: boolean, fn: () => T): T {
  const conds = db.getEvalContext().conditions;
  const hadKey = Object.prototype.hasOwnProperty.call(conds, name);
  const prev = conds[name];
  conds[name] = value;
  try {
    return fn();
  } finally {
    if (hadKey) {
      conds[name] = prev!;
    } else {
      delete conds[name];
    }
  }
}

export function resolvePoe2PreMitigationTypeAvg(
  dt: DamageType,
  input: AuthenticDotInput,
  flags: number,
  kwFlags: number,
): number {
  if (input.preMitigationHitByType && input.preMitigationHitByType[dt] !== undefined) {
    return Math.max(0, input.preMitigationHitByType[dt]!);
  }
  const baseVal = Math.max(0, input.baseDamageByType[dt] ?? 0);
  if (baseVal <= 0) return 0;
  const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
  const statNames = ['Damage', `${dt}Damage`, ...(isEle ? ['ElementalDamage'] : [])];
  const inc = input.skillDb.sum('INC', statNames, flags, kwFlags);
  const more = input.skillDb.more(statNames, flags, kwFlags);
  const critFrac = clamp(input.critChancePct ?? 0, 0, 100) / 100;
  const critMult = Math.max(1, (input.critMultiplierPct ?? 200) / 100);
  const critEffect = 1 - critFrac + critFrac * critMult;
  return baseVal * Math.max(0, 1 + inc / 100) * more * critEffect;
}

/**
 * Computes PoB-authentic Poison (infinite PoE 1 stacks, Mamba single-poison cap, PoE 2 magnitude + stack caps),
 * Bleeding (stationary 70%, Moving/Aggravated 210%, Crimson Dance 35% * min(8, stacks), PoE 2 Bleed),
 * Ignite (PoE 1 & PoE 2), and `skillData`-driven non-ailment Spell/Ground DoTs.
 */
export function computeAuthenticAilmentAndSkillDots(input: AuthenticDotInput): AuthenticDotResult {
  const { game, skillDb, enemyDb, skillData, enemyConfig } = input;
  const flags = input.flags ?? ModFlag.Hit;
  const kwFlags = input.keywordFlags ?? 0;
  const isAttack = input.isAttack ?? (flags & ModFlag.Attack) !== 0;
  const isMelee = (flags & ModFlag.Melee) !== 0;
  const singlePreview = game === 'poe2' && input.singleApplicationPreview === true;
  const speed = singlePreview ? 0 : Math.max(0, input.speed);
  const hitChanceFrac = clamp(input.hitChancePct ?? 100, 0, 100) / 100;
  const hitsPerUse = Math.max(singlePreview ? 0 : 1, input.hitsPerUse ?? 1);
  const effectiveHitRate = speed * hitChanceFrac * hitsPerUse;

  const hitCritFrac = clamp(input.critChancePct ?? 0, 0, 100) / 100;
  const noCritAilments =
    skillDb.flag('NoCritAilments', flags, kwFlags) ||
    skillDb.flag('AilmentsAreNeverFromCrit', flags, kwFlags) ||
    skillDb.flag('ElementalOverload', flags, kwFlags);
  const critFrac = game === 'poe2' && noCritAilments ? 0 : hitCritFrac;
  const poe2HitCritEffect = 1 - hitCritFrac + hitCritFrac * Math.max(1, (input.critMultiplierPct ?? 200) / 100);
  const dealNoPhys = skillDb.flag('DealNoPhysical', flags, kwFlags);
  const dealNoFire = skillDb.flag('DealNoFire', flags, kwFlags);
  const dealNoCold = skillDb.flag('DealNoCold', flags, kwFlags);
  const dealNoLight = skillDb.flag('DealNoLightning', flags, kwFlags);
  const dealNoEle =
    skillDb.flag('DealNoElemental', flags, kwFlags) ||
    (dealNoFire && dealNoCold && dealNoLight);
  const dealNoChaos = skillDb.flag('DealNoChaos', flags, kwFlags);
  const dealNoNonFire = skillDb.flag('DealNoNonFire', flags, kwFlags);

  // PoB CalcOffence.lua:4470,4743,5048 — Ailment damage scaling keeps ONLY Dot | Ailment | WeaponMask
  // (never double-dips Attack/Spell/Hit/Melee/Area/Projectile hit mods; Melee Physical Damage & Fortify
  // ailment cmods use the temporary `MeleeAilment` condition instead).
  const ailmentDamageFlags = ModFlag.Dot | ModFlag.Ailment | (flags & WEAPON_MOD_FLAGS);
  // Utility queries (Faster/Slower/Duration) match both hit-cfg (`cfg`) and ailment-cfg (`dotCfg`) modifiers.
  const ailmentUtilityFlags = flags | ModFlag.Ailment | ModFlag.Dot;
  const baseAilmentKw =
    (kwFlags & ~KeywordFlag.Hit) |
    KeywordFlag.Ailment |
    (isAttack ? KeywordFlag.Attack : 0) |
    ((flags & ModFlag.Spell) !== 0 ? KeywordFlag.Spell : 0);

  const isPoe1PerfectAgony =
    game === 'poe1' &&
    (skillDb.flag('PerfectAgony', flags, kwFlags) ||
      skillDb.flag('DotMultiplierIsCritMultiplier', flags, kwFlags));
  const nonCritsNoAilments =
    isPoe1PerfectAgony ||
    skillDb.flag('NonCritsCannotInflictAilments', flags, kwFlags) ||
    skillDb.flag('AilmentsOnlyFromCrit', flags, kwFlags);
  const rawCritMultiForPa = input.rawCritMultiplierPct ?? input.critMultiplierPct ?? 150;
  const enemySelfCritMulti = enemyDb.sum('BASE', 'SelfCritMultiplier', flags, kwFlags);
  const paRatio = (skillDb.sum('BASE', 'PerfectAgonyPct', flags, kwFlags) || 100) / 100;
  const paDotMultiOverride = isPoe1PerfectAgony
    ? Math.round((rawCritMultiForPa - 100) * paRatio + enemySelfCritMulti)
    : null;
  const legacyCritMultiToDegenPct =
    game === 'poe1' && !isPoe1PerfectAgony
      ? skillDb.sum('BASE', 'CritMultiplierAppliesToDegen', flags, kwFlags)
      : 0;
  const legacyCritMultiDegenBonus =
    legacyCritMultiToDegenPct > 0
      ? Math.max(0, Math.floor(((rawCritMultiForPa - 150) * legacyCritMultiToDegenPct) / 100))
      : 0;
  const debuffDurationMult = getEnemyDebuffDurationMult(enemyDb, flags, kwFlags);
  const POE_DOT_DPS_CAP = 35791394.13;

  // PoB1 CalcOffence.lua:3015-3029 — Ruthless Support average ailment damage multiplier
  const ruthlessBlowMaxCount =
    game === 'poe1' ? skillDb.sum('BASE', 'RuthlessBlowMaxCount', flags, kwFlags) : 0;
  const mirageCanReachRuthless = !skillDb.getEvalContext().conditions.usedByMirage ||
    Number(input.skillData?.mirageUses ?? 0) > ruthlessBlowMaxCount;
  const ruthlessBlowChanceFrac =
    ruthlessBlowMaxCount > 0 && mirageCanReachRuthless ? clamp(Math.round(100 / ruthlessBlowMaxCount), 0, 100) / 100 : 0;
  const ruthlessBlowAilmentMult =
    ruthlessBlowChanceFrac > 0
      ? 1 + skillDb.sum('BASE', 'RuthlessBlowAilmentMultiplier', flags, kwFlags) / 100
      : 1;
  const ruthlessBlowAilmentEffect =
    ruthlessBlowChanceFrac > 0
      ? 1 - ruthlessBlowChanceFrac + ruthlessBlowChanceFrac * ruthlessBlowAilmentMult
      : 1;

  const repeats = game === 'poe1' ? poe1AilmentRepeatPlan(skillDb, flags, kwFlags) : undefined;
  const finalRepeatAilmentMult = repeats?.last ?? 1;
  const avgRepeatAilmentMult = repeats?.damage ?? 1;

  const getPoe1ScaledBaseForAilment = (dt: DamageType, rollFrac: number): number => {
    const range = input.baseDamageRangeByType?.[dt];
    if (range && (range[0] > 0 || range[1] > 0)) {
      const minMore = skillDb.more(['MinDamage', `Min${dt}Damage`, `${dt}MinDamage`], flags, kwFlags);
      const maxMore = skillDb.more(['MaxDamage', `Max${dt}Damage`, `${dt}MaxDamage`], flags, kwFlags);
      const minInc = Math.max(
        0,
        1 + skillDb.sum('INC', [`Min${dt}Damage`, `${dt}MinDamage`], flags, kwFlags) / 100,
      );
      const maxInc = Math.max(
        0,
        1 + skillDb.sum('INC', [`Max${dt}Damage`, `${dt}MaxDamage`], flags, kwFlags) / 100,
      );
      const rMin = range[0] * minMore * minInc;
      const rMax = range[1] * maxMore * maxInc;
      return Math.max(0, rMin + (rMax - rMin) * rollFrac);
    }
    return Math.max(0, input.baseDamageByType[dt] ?? 0);
  };

  // PoE 1 CalcOffence.lua:70-154 calcAilmentSourceDamage — scale each conversion packet by its exact
  // accumulated conversion bitmask (`pktMask | ailmentBit`) rather than a type-wide heuristic.
  const scalePoe1TypePacketsForAilment = (
    dt: DamageType,
    rollFrac: number,
    ailmentBit: number,
    ailmentStatNames: readonly string[],
    ailKw: number,
    fallbackNames: () => string[],
  ): number => {
    const dtPackets = input.baseDamagePacketsByType?.[dt];
    if (dtPackets !== undefined) {
      let total = 0;
      let minRoll = 0;
      let maxRoll = 0;
      for (const [pktMask, [pMin, pMax]] of dtPackets.entries()) {
        if (pMin <= 0 && pMax <= 0) continue;
        const rollTypes = DAMAGE_TYPES.filter((type) => (pktMask & DMG_BIT[type]) !== 0);
        const minTypeNames = rollTypes.flatMap((type) => [`Min${type}Damage`, `${type}MinDamage`]);
        const maxTypeNames = rollTypes.flatMap((type) => [`Max${type}Damage`, `${type}MaxDamage`]);
        const minMore = skillDb.more(['MinDamage', ...minTypeNames], flags, kwFlags);
        const maxMore = skillDb.more(['MaxDamage', ...maxTypeNames], flags, kwFlags);
        const minInc = Math.max(0, 1 + skillDb.sum('INC', minTypeNames, flags, kwFlags) / 100);
        const maxInc = Math.max(0, 1 + skillDb.sum('INC', maxTypeNames, flags, kwFlags) / 100);
        const rMin = pMin * minMore * minInc;
        const rMax = pMax * maxMore * maxInc;
        const pktBase = Math.max(0, rMin + (rMax - rMin) * rollFrac);
        if (pktBase <= 0) continue;
        const effMask = pktMask | ailmentBit;
        const names: string[] = ['Damage'];
        if ((effMask & ELE_MASK) !== 0) names.push('ElementalDamage');
        for (const srcType of DAMAGE_TYPES) {
          if ((effMask & DMG_BIT[srcType]) !== 0) {
            names.push(`${srcType}Damage`);
          }
        }
        names.push(...ailmentStatNames);
        const inc = skillDb.sum('INC', names, ailmentDamageFlags, ailKw);
        const more = skillDb.more(names, ailmentDamageFlags, ailKw);
        const factor = Math.max(0, 1 + inc / 100) * more;
        total += pktBase * factor;
        minRoll += rMin * factor;
        maxRoll += rMax * factor;
      }
      // CalcDamage rounds the final type once after all conversion paths merge.
      if (input.isMinion) return Math.round(minRoll) * (1 - rollFrac) + Math.round(maxRoll) * rollFrac;
      return total;
    }
    const baseVal = getPoe1ScaledBaseForAilment(dt, rollFrac);
    if (baseVal <= 0) return 0;
    const names = fallbackNames();
    const inc = skillDb.sum('INC', names, ailmentDamageFlags, ailKw);
    const more = skillDb.more(names, ailmentDamageFlags, ailKw);
    return baseVal * Math.max(0, 1 + inc / 100) * more;
  };

  const computeAilmentRateMod = (
    fasterStats: readonly string[],
    slowerStats: readonly string[],
    enemySelfFasterStats: readonly string[],
    ailKw: number,
  ): number => {
    if (game === 'poe2' && fasterStats.includes('BleedFaster')) {
      // The compositional parser emits the full Bleeding spelling.
      fasterStats = [...fasterStats, 'BleedingFaster'];
    }
    const fasterInc = skillDb.sum('INC', fasterStats, ailmentUtilityFlags, ailKw);
    const fasterMore = skillDb.more(fasterStats, ailmentUtilityFlags, ailKw);
    const enemySelfFaster = enemyDb.sum('INC', enemySelfFasterStats);
    const slowerInc = skillDb.sum('INC', slowerStats, ailmentUtilityFlags, ailKw);
    const slowerMore = skillDb.more(slowerStats, ailmentUtilityFlags, ailKw);
    const num = Math.max(0.05, Math.max(0.05, 1 + fasterInc / 100) * fasterMore + enemySelfFaster / 100);
    const den = Math.max(0.05, Math.max(0.05, 1 + slowerInc / 100) * slowerMore);
    return Math.max(0.1, num / den);
  };

  const computeAilmentEffectMod = (ailKw: number): number => {
    const effInc = skillDb.sum('INC', 'AilmentEffect', ailmentDamageFlags, ailKw);
    const effMore = skillDb.more('AilmentEffect', ailmentDamageFlags, ailKw);
    return Math.max(0, 1 + effInc / 100) * effMore;
  };

  const computePoe1DotMultiPair = (
    typeMultiStats: readonly string[],
    ailKw: number,
  ): { nonCritMulti: number; critMulti: number } => {
    if (paDotMultiOverride !== null) {
      const m = Math.max(0, 1 + paDotMultiOverride / 100);
      return { nonCritMulti: m, critMulti: m };
    }
    const evalMulti = (isCrit: boolean): number =>
      withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
        const ov = skillDb.override('DotMultiplier', ailmentDamageFlags, ailKw);
        if (ov !== null) return Math.max(0, 1 + ov / 100);
        const total =
          skillDb.sum('BASE', 'DotMultiplier', ailmentDamageFlags, ailKw) +
          skillDb.sum('BASE', typeMultiStats, ailmentDamageFlags, ailKw) +
          (isCrit ? (input.isMinion ? 30 : 50) + legacyCritMultiDegenBonus + skillDb.sum('BASE', 'CritAilmentDotMultiplier', ailmentDamageFlags, ailKw) : 0);
        return Math.max(0, 1 + total / 100);
      });
    const nonCritMulti = evalMulti(false);
    const critMulti = noCritAilments ? nonCritMulti : evalMulti(true);
    return { nonCritMulti, critMulti };
  };

  const weightByCrit = (
    chanceOnHitPct: number,
    chanceOnCritPct: number,
    sourceCritFrac: number,
    hitVal: number,
    critVal: number,
  ): number => {
    const cHit = chanceOnHitPct * (1 - sourceCritFrac);
    const cCrit = chanceOnCritPct * sourceCritFrac;
    const cSum = cHit + cCrit;
    if (cSum <= 0) return 0;
    return (hitVal * cHit + critVal * cCrit) / cSum;
  };

  // A hand without an attack clock only samples one roll, even if this use
  // can fill several stacks. Cap before computing roll and critical uplift.
  const previewStacks = (chance: number, cap: number) =>
    Math.min(cap, hitChanceFrac * chance * hitsPerUse);
  const computeAppliedStacks = (ailmentChanceFrac: number, durationSec: number, perHitExtra = 1): number => {
    const base = hitChanceFrac * ailmentChanceFrac * perHitExtra * hitsPerUse;
    return speed > 0 ? base * speed * durationSec : base;
  };

  return withTemporaryCondition(skillDb, 'MeleeAilment', isMelee, () => {
    // -------------------------------------------------------------------------
    // 4.1 POISON (PoE 1 Infinite Stacks / Mamba Single-Poison / PoE 2 Magnitude & Stack Cap)
    // -------------------------------------------------------------------------
    const poisonKw = baseAilmentKw | KeywordFlag.Poison | KeywordFlag.Chaos | KeywordFlag.ChaosDot;
    const cannotPoison =
      skillDb.flag('CannotPoison', flags, poisonKw) || enemyDb.flag('PoisonImmune');
    const enemyAvoidPoisonMult = Math.max(0, 1 - clamp(enemyDb.sum('BASE', 'AvoidPoison'), 0, 100) / 100);
    let poisonChanceOnHitPct = 0;
    let poisonChanceOnCritPct = 0;
    let chaosPoisonChancePct = 0;
    if (!cannotPoison && enemyAvoidPoisonMult > 0) {
      const evalPoisonChance = (isCrit: boolean): number =>
        withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
          if (game === 'poe2' && skillDb.flag('CannotPoison', flags, poisonKw)) return 0;
          const chanceStats =
            game === 'poe2'
              ? ['PoisonChance', 'EnemyPoisonChance', 'AilmentChance']
              : ['PoisonChance', 'EnemyPoisonChance'];
          const base =
            skillDb.sum('BASE', chanceStats, flags, poisonKw) +
            enemyDb.sum('BASE', 'SelfPoisonChance') +
            (isCrit ? skillDb.sum('BASE', 'CritPoisonChance', flags, poisonKw) : 0);
          if (game === 'poe2') {
            const ov = skillDb.override('PoisonChance', flags, poisonKw);
            if (ov !== null) return clamp(ov * enemyAvoidPoisonMult, 0, 100);
            const inc = skillDb.sum('INC', chanceStats, flags, poisonKw);
            const more = skillDb.more(chanceStats, flags, poisonKw);
            return clamp(base * Math.max(0, 1 + inc / 100) * more * enemyAvoidPoisonMult, 0, 100);
          }
          return clamp(base * enemyAvoidPoisonMult, 0, 100);
        });
      poisonChanceOnHitPct = nonCritsNoAilments ? 0 : evalPoisonChance(false);
      poisonChanceOnCritPct = noCritAilments
        ? nonCritsNoAilments
          ? 0
          : poisonChanceOnHitPct
        : evalPoisonChance(true);
      if (game === 'poe1') {
        chaosPoisonChancePct = clamp(
          skillDb.sum('BASE', 'ChaosPoisonChance', flags, poisonKw) * enemyAvoidPoisonMult,
          0,
          100,
        );
      }
    }
    const effPoisonChanceOnHitPct = clamp(
      poisonChanceOnHitPct + ((input.baseDamageByType.Chaos ?? 0) > 0 && !nonCritsNoAilments ? chaosPoisonChancePct : 0),
      0,
      100,
    );
    const effPoisonChanceOnCritPct = clamp(
      poisonChanceOnCritPct + ((input.baseDamageByType.Chaos ?? 0) > 0 && !(noCritAilments && nonCritsNoAilments) ? chaosPoisonChancePct : 0),
      0,
      100,
    );
    const poisonChanceFrac =
      (effPoisonChanceOnHitPct / 100) * (1 - critFrac) + (effPoisonChanceOnCritPct / 100) * critFrac;
    const poisonChancePct = round2(poisonChanceFrac * 100);

    const allCanPoison = skillDb.flag('AllDamageCanPoison', flags, poisonKw);
    const poisonFasterMult = computeAilmentRateMod(
      ['AilmentFaster', 'PoisonFaster', 'AilmentDealDamageFaster', 'DamageFaster'],
      ['AilmentSlower', 'PoisonSlower'],
      ['SelfPoisonFaster'],
      poisonKw,
    );

    const cannotPoisonAlreadyPoisoned =
      skillDb.flag('CannotPoisonAlreadyPoisoned', flags, poisonKw) ||
      skillDb.flag('CannotMultiplePoison', flags, poisonKw) ||
      skillDb.flag('Condition:NonPoisonedOnly', flags, poisonKw) ||
      Boolean(skillData?.cannotPoisonAlreadyPoisoned);
    if (cannotPoisonAlreadyPoisoned) {
      skillDb.setCondition('NonPoisonedOnly', true);
    }

    // PoB1 CalcOffence.lua:4770-4773 — "inflict X additional poisons" (Poison Mastery / Herald / Ascendancy)
    const additionalPoisonStacks =
      game === 'poe1' && !cannotPoisonAlreadyPoisoned
        ? 1 +
          clamp(skillDb.sum('BASE', 'AdditionalPoisonChance', flags, poisonKw) / 100, 0, 1) +
          Math.max(0, skillDb.sum('BASE', 'AdditionalPoisonStacks', flags, poisonKw))
        : 1;

    const rawSkillDuration =
      typeof skillData?.duration === 'number' && skillData.duration > 0 ? skillData.duration : undefined;
    const poisonBaseDuration = Math.max(
      0.1,
      skillDb.override('PoisonDurationBase', ailmentUtilityFlags, poisonKw) ??
        skillData?.poisonDuration ??
        (skillData?.poisonDurationIsSkillDuration ? rawSkillDuration : undefined) ??
        (game === 'poe2' ? 4.0 : 2.0),
    );
    // PoB 2 only shares skill duration with poison when the skill explicitly
    // uses its duration for poison (e.g. Poison Burst). A Duration tag alone
    // also describes unrelated effects and must not extend ordinary poison.
    const poisonUsesSkillDuration = game === 'poe2'
      ? Boolean(skillData?.poisonDurationIsSkillDuration)
      : input.skillHasDurationTag || skillData?.durationAppliesToPoison ||
        Boolean(skillData?.poisonDurationIsSkillDuration) || Boolean(skillData?.poisonIsSkillEffect);
    const poisonDurStats =
      poisonUsesSkillDuration
        ? [
            'PoisonDuration',
            'AilmentDuration',
            'EnemyPoisonDuration',
            'EnemyAilmentDuration',
            'EnemyChaosAilmentDuration',
            'DamagingAilmentDuration',
            'DurationofDamagingAilmentsDuration',
            'Duration',
            'SkillDuration',
          ]
        : [
            'PoisonDuration',
            'AilmentDuration',
            'EnemyPoisonDuration',
            'EnemyAilmentDuration',
            'EnemyChaosAilmentDuration',
            'DamagingAilmentDuration',
            'DurationofDamagingAilmentsDuration',
          ];
    let poisonDurInc = skillDb.sum('INC', poisonDurStats, ailmentUtilityFlags, poisonKw);
    // PoE 1 Assassin `Toxic Delivery` (5% per Poison inflicted Recently, up to 100%)
    // & PoE 2 `Escalating Toxins` (10% per Poison inflicted Recently, up to 100%)
    const toxicDeliveryCap = skillDb.sum('BASE', 'ToxicDeliveryPoisonDurCap', ailmentUtilityFlags, poisonKw);
    if (toxicDeliveryCap > 0) {
      const configuredRecentPoisons =
        skillDb.getEvalContext().multipliers.PoisonAppliedRecently ??
        enemyDb.getEvalContext().multipliers.PoisonAppliedRecently;
      const poisonsAppliedRecently =
        configuredRecentPoisons !== undefined
          ? Math.max(0, configuredRecentPoisons)
          : game === 'poe2' && poisonChanceFrac > 0 && effectiveHitRate > 0
            ? Math.floor(effectiveHitRate * poisonChanceFrac * additionalPoisonStacks * 4)
            : 0;
      const perRecentPoisonPct = game === 'poe2' ? 10 : 5;
      poisonDurInc += Math.min(toxicDeliveryCap, poisonsAppliedRecently * perRecentPoisonPct);
    }
    const poisonDurMore = skillDb.more(poisonDurStats, ailmentUtilityFlags, poisonKw);
    const enemyPoisonDurMod =
      Math.max(0, 1 + enemyDb.sum('INC', ['SelfPoisonDuration', 'SelfAilmentDuration']) / 100) *
      enemyDb.more(['SelfPoisonDuration', 'SelfAilmentDuration']);
    const effectivePoisonDurationSec =
      (poisonBaseDuration *
        Math.max(0.05, 1 + poisonDurInc / 100) *
        poisonDurMore *
        enemyPoisonDurMod *
        debuffDurationMult) /
      poisonFasterMult;

    let maxPoisonStacks: number;
    const gasCloud = game === 'poe2' && skillData?.gasCloudPoison;
    const necrotic = game === 'poe2' && skillData?.necroticPoison;
    if (necrotic) {
      maxPoisonStacks = Infinity;
    } else if (gasCloud || cannotPoisonAlreadyPoisoned) {
      maxPoisonStacks = 1;
    } else if (game === 'poe2') {
      const overridePoe2Stacks = skillDb.override('PoisonStacks', flags, poisonKw);
      if (overridePoe2Stacks !== null) {
        maxPoisonStacks = Math.max(1, Math.floor(overridePoe2Stacks));
      } else {
        const baseMax = skillData?.maxPoisonStacks ?? 1;
        const extraStacks = skillDb.sum(
          'BASE',
          ['AdditionalPoisonStack', 'MaxPoisonStacks', 'PoisonStacks', 'PoisonStacksMax'],
          flags,
          poisonKw,
        );
        const stackMore =
          skillDb.more('MaxPoisonStacks', flags, poisonKw) *
          skillDb.more('PoisonStacks', flags, poisonKw) *
          skillDb.more('PoisonStacksMax', flags, poisonKw) *
          (skillDb.flag('DoublePoisonStacks', flags, poisonKw) ? 2 : 1);
        maxPoisonStacks = Math.max(1, Math.floor((baseMax + extraStacks) * stackMore));
      }
    } else {
      const overrideMax =
        skillDb.override('MaxPoisonStacks', flags, poisonKw) ??
        skillDb.override('PoisonStackLimit', flags, poisonKw);
      maxPoisonStacks =
        overrideMax !== null
          ? Math.max(1, Math.floor(overrideMax))
          : skillData?.maxPoisonStacks !== undefined
            ? Math.max(1, Math.floor(skillData.maxPoisonStacks))
            : Number.POSITIVE_INFINITY;
    }

    let singleStackPoisonDps = 0;
    let unmitigatedStack = 0;
    let effectivePoisonStacks = 0;

    if (poisonChanceFrac > 0) {
      const enemyChaosRes = getEnemyResistForDot('Chaos', enemyDb, enemyConfig, ailmentDamageFlags, poisonKw);
      const enemyChaosResMult = Math.max(0.05, 1 - enemyChaosRes / 100);
      const enemyChaosTakenMult = getEnemyDotTakenMult(
        'Chaos',
        'PoisonDamageTaken',
        enemyDb,
        ailmentDamageFlags,
        poisonKw,
      );
      const poisonEnemyMult = enemyChaosResMult * enemyChaosTakenMult;
      const poisonEffectMod = computeAilmentEffectMod(poisonKw);
      // PoB2 CalcOffence.lua:5255,5268-5270 — configured poison stacks override (`multiplierPoisonOnEnemy`)
      const configPoisonStacks =
        game === 'poe2'
          ? Math.max(
              0,
              enemyDb.sum('BASE', 'Multiplier:PoisonStacks'),
              enemyDb.getEvalContext().multipliers.PoisonStacks ?? 0,
              skillDb.getEvalContext().multipliers.PoisonStacks ?? 0,
            )
          : 0;
      const uncappedStacks =
        gasCloud ? 1 : singlePreview ? previewStacks(poisonChanceFrac, maxPoisonStacks) : !necrotic && configPoisonStacks > 0
          ? configPoisonStacks
          : computeAppliedStacks(
              poisonChanceFrac,
              effectivePoisonDurationSec,
              additionalPoisonStacks,
            );

      if (game === 'poe2') {
        const poisonTypes: DamageType[] = [];
        if (!dealNoPhys && !dealNoNonFire) poisonTypes.push('Physical');
        if (!dealNoChaos && !dealNoNonFire) poisonTypes.push('Chaos');
        if (!dealNoEle) {
          for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
            if (dealNoNonFire && el !== 'Fire') continue;
            if ((el === 'Fire' && dealNoFire) || (el === 'Cold' && dealNoCold) || (el === 'Lightning' && dealNoLight)) {
              continue;
            }
            if (allCanPoison || skillDb.flag(`${el}CanPoison`, flags, poisonKw)) {
              poisonTypes.push(el);
            }
          }
        }
        let preTotal = 0;
        let rMin = 0;
        let rMax = 0;
        let rAvg = 0;
        for (const dt of poisonTypes) {
          preTotal += resolvePoe2PreMitigationTypeAvg(dt, input, flags, kwFlags);
          const r = input.hitDamageRangeByType?.[dt];
          if (r && r.average > 0) {
            rMin += r.min;
            rMax += r.max;
            rAvg += r.average;
          }
        }
        if (preTotal > 0) {
          // PoB2 CalcOffence.lua:5306-5358 — order-statistic roll average & over-stack crit probability
          const stackPotential = Number.isFinite(maxPoisonStacks) && maxPoisonStacks > 0 ? uncappedStacks / maxPoisonStacks : 0;
          const rollAvgFrac =
            Number.isFinite(maxPoisonStacks) && stackPotential > 1
              ? clamp((uncappedStacks - (maxPoisonStacks - 1) / 2) / (uncappedStacks + 1), 0.5, 1)
              : 0.5;
          const rollUplift =
            rAvg > 0 && rMax > rMin && rollAvgFrac !== 0.5
              ? (rMin + (rMax - rMin) * rollAvgFrac) / rAvg
              : 1;
          const baseCritMult = noCritAilments ? 1 : Math.max(1, (input.critMultiplierPct ?? 200) / 100);
          const baseCritEff = poe2HitCritEffect;
          const nonCritPre = baseCritEff > 0 ? preTotal / baseCritEff : preTotal;
          const overCritFrac =
            critFrac > 0 && critFrac < 1 && stackPotential > 1
              ? 1 - Math.pow(Math.max(0, 1 - critFrac), Math.max(1, stackPotential))
              : critFrac;
          const evalPoisonMagMult = (isCrit: boolean): number =>
            withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
              const magInc = skillDb.sum('INC', ['AilmentMagnitude', 'DamagingAilmentMagnitude', 'PoisonMagnitude'], ailmentDamageFlags, poisonKw);
              const magMore = skillDb.more(['AilmentMagnitude', 'DamagingAilmentMagnitude', 'PoisonMagnitude'], ailmentDamageFlags, poisonKw);
              return Math.max(0, 1 + magInc / 100) * magMore;
            });
          const nonCritMagMult = evalPoisonMagMult(false);
          const critMagMult = noCritAilments ? nonCritMagMult : evalPoisonMagMult(true);
          const effectivePreMagTotal = weightByCrit(
            effPoisonChanceOnHitPct,
            effPoisonChanceOnCritPct,
            overCritFrac,
            nonCritPre * nonCritMagMult,
            nonCritPre * baseCritMult * critMagMult,
          );
          unmitigatedStack =
            0.2 *
            effectivePreMagTotal *
            rollUplift *
            poisonEffectMod *
            poisonFasterMult;
          singleStackPoisonDps = unmitigatedStack * poisonEnemyMult;
        }
      } else {
        // PoE 1: 0.30 * base(Phys + Chaos [+ Ele if CanPoison]) scaled by type/Chaos/Poison/Ailment INC & MORE
        const { nonCritMulti, critMulti } = computePoe1DotMultiPair(
          ['ChaosDotMultiplier', 'PoisonDotMultiplier'],
          poisonKw,
        );
        const basePhys = dealNoPhys || dealNoNonFire ? 0 : getPoe1ScaledBaseForAilment('Physical', 0.5);
        const baseChaos = dealNoChaos || dealNoNonFire ? 0 : getPoe1ScaledBaseForAilment('Chaos', 0.5);
        const nonChaosWeight =
          chaosPoisonChancePct > 0 && baseChaos > 0 && effPoisonChanceOnHitPct > 0
            ? poisonChanceOnHitPct / effPoisonChanceOnHitPct
            : 1;

        const scaledBaseForCrit = (isCrit: boolean): number =>
          withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
            let scaledBase = 0;
            if (!dealNoChaos && !dealNoNonFire && baseChaos > 0) {
              scaledBase += scalePoe1TypePacketsForAilment(
                'Chaos',
                0.5,
                DMG_BIT.Chaos,
                ['DotDamage', 'PoisonDamage'],
                poisonKw,
                () => ['Damage', 'ChaosDamage', 'DotDamage', 'PoisonDamage'],
              );
            }
            if (!dealNoPhys && !dealNoNonFire && basePhys > 0) {
              scaledBase +=
                scalePoe1TypePacketsForAilment(
                  'Physical',
                  0.5,
                  DMG_BIT.Chaos,
                  ['DotDamage', 'PoisonDamage'],
                  poisonKw,
                  () => ['Damage', 'PhysicalDamage', 'ChaosDamage', 'DotDamage', 'PoisonDamage'],
                ) * nonChaosWeight;
            }
            if (!dealNoEle) {
              for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
                if (dealNoNonFire && el !== 'Fire') continue;
                if ((el === 'Fire' && dealNoFire) || (el === 'Cold' && dealNoCold) || (el === 'Lightning' && dealNoLight)) {
                  continue;
                }
                if (!allCanPoison && !skillDb.flag(`${el}CanPoison`, flags, poisonKw)) continue;
                scaledBase +=
                  scalePoe1TypePacketsForAilment(
                    el,
                    0.5,
                    DMG_BIT.Chaos,
                    ['DotDamage', 'PoisonDamage'],
                    poisonKw,
                    () => ['Damage', 'ElementalDamage', `${el}Damage`, 'ChaosDamage', 'DotDamage', 'PoisonDamage'],
                  ) * nonChaosWeight;
              }
            }

            return scaledBase;
          });
        const nonCritScaledBase = scaledBaseForCrit(false);
        const critScaledBase = scaledBaseForCrit(true);
        if (nonCritScaledBase > 0 || critScaledBase > 0) {
          const weightedSource = weightByCrit(
            effPoisonChanceOnHitPct,
            effPoisonChanceOnCritPct,
            critFrac,
            nonCritScaledBase * nonCritMulti,
            critScaledBase * critMulti,
          );
          // Stackable minion poison already includes its attributed repeat modifier.
          const poisonRepeatMult = input.isMinion && !cannotPoisonAlreadyPoisoned ? 1 : cannotPoisonAlreadyPoisoned
            ? finalRepeatAilmentMult
            : avgRepeatAilmentMult;
          singleStackPoisonDps =
            0.3 *
            weightedSource *
            ruthlessBlowAilmentEffect *
            (game === 'poe1' ? Number(skillData?.fistOfWarAilmentEffect ?? 1) : 1) *
            poisonRepeatMult *
            poisonEffectMod *
            poisonFasterMult *
            poisonEnemyMult;
        }
      }

      if (singleStackPoisonDps > 0) {
        effectivePoisonStacks = Number.isFinite(maxPoisonStacks)
          ? Math.min(maxPoisonStacks, uncappedStacks)
          : uncappedStacks;
      }
    }

    const totalPoisonDps = Math.min(POE_DOT_DPS_CAP, singleStackPoisonDps * effectivePoisonStacks);
    const causticGroundPct = Math.max(
      skillDb.max('PoisonDpsAsCausticGround', ailmentDamageFlags, poisonKw) ?? 0,
      enemyDb.max('PoisonDpsAsCausticGround') ?? 0,
      skillDb.sum('BASE', 'PoisonDpsAsCausticGround', ailmentDamageFlags, poisonKw),
      enemyDb.sum('BASE', 'PoisonDpsAsCausticGround'),
    );
    const causticGroundDps =
      singleStackPoisonDps > 0 && causticGroundPct > 0
        ? Math.min(POE_DOT_DPS_CAP, (singleStackPoisonDps * causticGroundPct) / 100)
        : 0;

    // -------------------------------------------------------------------------
    // 4.2 BLEEDING (PoE 1 Stationary 70% / Moving & Aggravated 210% / Crimson Dance 35% * min(8, stacks); PoE 2 Bleed)
    // -------------------------------------------------------------------------
    const bleedKw = baseAilmentKw | KeywordFlag.Bleed | KeywordFlag.Physical | KeywordFlag.PhysicalDot;
    const cannotBleed =
      skillDb.flag('CannotBleed', flags, bleedKw) || enemyDb.flag('BleedImmune');
    const enemyAvoidBleedMult = Math.max(0, 1 - clamp(enemyDb.sum('BASE', 'AvoidBleed'), 0, 100) / 100);
    let bleedChanceOnHitPct = 0;
    let bleedChanceOnCritPct = 0;
    if (!cannotBleed && enemyAvoidBleedMult > 0) {
      const evalBleedChance = (isCrit: boolean): number =>
        withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
          if (game === 'poe2' && skillDb.flag('CannotBleed', flags, bleedKw)) return 0;
          const chanceStats =
            game === 'poe2'
              ? ['BleedChance', 'EnemyBleedChance', 'AilmentChance']
              : ['BleedChance', 'EnemyBleedChance'];
          const base =
            skillDb.sum('BASE', chanceStats, flags, bleedKw) +
            enemyDb.sum('BASE', 'SelfBleedChance') +
            (isCrit ? skillDb.sum('BASE', 'CritBleedChance', flags, bleedKw) : 0);
          if (game === 'poe2') {
            const ov = skillDb.override('BleedChance', flags, bleedKw);
            if (ov !== null) return clamp(ov * enemyAvoidBleedMult, 0, 100);
            const inc = skillDb.sum('INC', chanceStats, flags, bleedKw);
            const more = skillDb.more(chanceStats, flags, bleedKw);
            return clamp(base * Math.max(0, 1 + inc / 100) * more * enemyAvoidBleedMult, 0, 100);
          }
          return clamp(base * enemyAvoidBleedMult, 0, 100);
        });
      bleedChanceOnHitPct = nonCritsNoAilments ? 0 : evalBleedChance(false);
      bleedChanceOnCritPct = noCritAilments
        ? nonCritsNoAilments
          ? 0
          : bleedChanceOnHitPct
        : evalBleedChance(true);
    }
    const bleedChanceFrac =
      (bleedChanceOnHitPct / 100) * (1 - critFrac) + (bleedChanceOnCritPct / 100) * critFrac;
    const bleedChancePct = round2(bleedChanceFrac * 100);

    const isCrimsonDance =
      game === 'poe1' && Boolean(input.crimsonDance || skillDb.flag('CrimsonDance', flags, bleedKw));
    const isAggravatedOrMoving =
      !isCrimsonDance &&
      Boolean(
        (game === 'poe2' && Number(skillData?.aggravateBleedingOnHitChance ?? 0) >= 100) ||
        input.enemyMovingOrAggravated ||
          enemyConfig?.enemyMoving ||
          enemyConfig?.enemyAggravatedBleed ||
          skillDb.flag('BleedAlwaysAggravated', flags, bleedKw) ||
          skillDb.flag('AggravatedBleed', flags, bleedKw) ||
          skillDb.flag('AggravatedBleeding', flags, bleedKw) ||
          skillDb.flag('EnemyMoving', flags, bleedKw) ||
          skillDb.getEvalContext().conditions.EnemyMoving ||
          enemyDb.getEvalContext().conditions.Moving,
      );

    const bleedFasterMult = computeAilmentRateMod(
      ['AilmentFaster', 'BleedFaster', 'AilmentDealDamageFaster', 'DamageFaster'],
      ['AilmentSlower', 'BleedSlower'],
      ['SelfBleedFaster'],
      bleedKw,
    );

    // PoE 2 BaseBleedingDuration is 8s on enemies; BaseBleedingDurationPlayer
    // (5s) describes enemy-inflicted bleed on the player, not this offence path.
    const bleedBaseDuration = Math.max(
      0.1,
      skillDb.override('BleedDurationBase', ailmentUtilityFlags, bleedKw) ??
        skillData?.bleedDuration ??
        (skillData?.bleedDurationIsSkillDuration ? rawSkillDuration : undefined) ??
        (game === 'poe2' ? 8.0 : 5.0),
    );
    // Legacy PoE 1 parser entries use the full "Bleeding" stat spelling.
    // Keep both spellings in this game's rate/duration evaluation.
    const poe1BleedFasterMult = game === 'poe1'
      ? computeAilmentRateMod(
          ['AilmentFaster', 'BleedFaster', 'BleedingFaster', 'AilmentDealDamageFaster', 'DamageFaster'],
          ['AilmentSlower', 'BleedSlower', 'BleedingSlower'],
          ['SelfBleedFaster'],
          bleedKw,
        )
      : bleedFasterMult;
    const bleedDurStats = skillData?.bleedIsSkillEffect
      ? [
          'BleedDuration',
          'AilmentDuration',
          'EnemyBleedDuration',
          'EnemyAilmentDuration',
          'DamagingAilmentDuration',
          'DurationofDamagingAilmentsDuration',
          'Duration',
        ]
      : [
          'BleedDuration',
          'AilmentDuration',
          'EnemyBleedDuration',
          'EnemyAilmentDuration',
          'DamagingAilmentDuration',
          'DurationofDamagingAilmentsDuration',
        ];
    const bleedDurInc = skillDb.sum('INC', bleedDurStats, ailmentUtilityFlags, bleedKw) +
      (game === 'poe1' ? skillDb.sum('INC', 'BleedingDuration', ailmentUtilityFlags, bleedKw) : 0);
    const bleedDurMore = skillDb.more(bleedDurStats, ailmentUtilityFlags, bleedKw) *
      (game === 'poe1' ? skillDb.more('BleedingDuration', ailmentUtilityFlags, bleedKw) : 1);
    const enemyBleedDurMod =
      Math.max(0, 1 + enemyDb.sum('INC', ['SelfBleedDuration', 'SelfAilmentDuration']) / 100) *
      enemyDb.more(['SelfBleedDuration', 'SelfAilmentDuration']);
    const enemyBleedExpireRate = Math.max(
      0.1,
      Math.max(0.1, 1 + enemyDb.sum('INC', 'BleedExpireRate', ailmentDamageFlags, bleedKw) / 100) *
        enemyDb.more('BleedExpireRate', ailmentDamageFlags, bleedKw),
    );
    const effectiveBleedDurationSec =
      ((bleedBaseDuration * Math.max(0.05, 1 + bleedDurInc / 100) * bleedDurMore * enemyBleedDurMod) /
        enemyBleedExpireRate /
        poe1BleedFasterMult) *
      debuffDurationMult;

    let maxBleedStacks = isCrimsonDance ? 8 : 1;
    if (game === 'poe2') {
      if (skillDb.flag('BleedCanStack', flags, bleedKw)) {
        const ov = skillDb.override('BleedStacks', flags, bleedKw);
        maxBleedStacks =
          ov !== null
            ? Math.max(1, Math.floor(ov))
            : Math.max(
                1,
                Math.floor(
                  (1 + skillDb.sum('BASE', 'BleedStacks', flags, bleedKw)) *
                    skillDb.more('BleedStacks', flags, bleedKw),
                ),
              );
      }
    } else if (!isCrimsonDance) {
      const ovMax = skillDb.override('BleedStacksMax', flags, bleedKw);
      const baseMax = skillDb.sum('BASE', 'BleedStacksMax', flags, bleedKw);
      if (ovMax !== null) maxBleedStacks = Math.max(1, Math.floor(ovMax));
      else if (baseMax > 1) maxBleedStacks = Math.max(1, Math.floor(baseMax));
    }

    let singleStackBleedDps = 0;
    let effectiveBleedStacks = 0;

    const eleCanBleed =
      game === 'poe2' &&
      (skillDb.flag('ElementalCanBleed', flags, bleedKw) ||
        skillDb.flag('AllDamageCanBleed', flags, bleedKw));
    const chaosCanBleed =
      game === 'poe2' &&
      (skillDb.flag('ChaosCanBleed', flags, bleedKw) ||
        skillDb.flag('AllDamageCanBleed', flags, bleedKw));
    const anyAltBleedSource =
      eleCanBleed ||
      chaosCanBleed ||
      (game === 'poe2' &&
        (skillDb.flag('FireCanBleed', flags, bleedKw) ||
          skillDb.flag('ColdCanBleed', flags, bleedKw) ||
          skillDb.flag('LightningCanBleed', flags, bleedKw)));

    if ((isAttack || game === 'poe2') && ((!dealNoPhys && !dealNoNonFire) || anyAltBleedSource) && bleedChanceFrac > 0) {
      const enemyPhysPdr = getEnemyResistForDot('Physical', enemyDb, enemyConfig, ailmentDamageFlags, bleedKw);
      const enemyPhysResMult = Math.max(0.05, 1 - enemyPhysPdr / 100);
      const enemyPhysTakenMult =
        enemyPhysResMult *
        getEnemyDotTakenMult('Physical', 'BleedDamageTaken', enemyDb, ailmentDamageFlags, bleedKw);
      const bleedEffectMod = computeAilmentEffectMod(bleedKw);
      const configBleedStacks = Math.max(
        0,
        enemyDb.sum('BASE', 'Multiplier:BleedStacks'),
        enemyDb.getEvalContext().multipliers.BleedStacks ?? 0,
        game === 'poe1' ? skillDb.getEvalContext().multipliers.BleedsOnEnemy ?? 0 : 0,
      );
      const bleedStacks =
        singlePreview ? previewStacks(bleedChanceFrac, maxBleedStacks) : configBleedStacks > 0
          ? configBleedStacks
          : computeAppliedStacks(bleedChanceFrac, effectiveBleedDurationSec);
      const bleedStackPotential = bleedStacks / maxBleedStacks;
      // PoB1 CalcOffence.lua:4539-4545 & PoB2 CalcOffence.lua:5306-5312
      const bleedRollFrac =
        bleedStackPotential > 1
          ? clamp((bleedStacks - (maxBleedStacks - 1) / 2) / (bleedStacks + 1), 0.5, 1)
          : 0.5;
      // PoB1 CalcOffence.lua:4620 & PoB2 CalcOffence.lua:5352 — over-stacking crit probability
      const bleedOverCritFrac =
        critFrac > 0 && critFrac < 1 && bleedStackPotential > 1
          ? 1 - Math.pow(Math.max(0, 1 - critFrac), Math.max(1, bleedStackPotential))
          : critFrac;

      if (game === 'poe2') {
        const bleedTypes: DamageType[] = [];
        if (!dealNoPhys && !dealNoNonFire) bleedTypes.push('Physical');
        if (!dealNoEle) {
          for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
            if (dealNoNonFire && el !== 'Fire') continue;
            if ((el === 'Fire' && dealNoFire) || (el === 'Cold' && dealNoCold) || (el === 'Lightning' && dealNoLight)) {
              continue;
            }
            if (eleCanBleed || skillDb.flag(`${el}CanBleed`, flags, bleedKw)) {
              bleedTypes.push(el);
            }
          }
        }
        if (chaosCanBleed && !dealNoChaos && !dealNoNonFire) {
          bleedTypes.push('Chaos');
        }
        let preBleedTotal = 0;
        let rMin = 0;
        let rMax = 0;
        let rAvg = 0;
        for (const dt of bleedTypes) {
          preBleedTotal += resolvePoe2PreMitigationTypeAvg(dt, input, flags, kwFlags);
          const r = input.hitDamageRangeByType?.[dt];
          if (r && r.average > 0) {
            rMin += r.min;
            rMax += r.max;
            rAvg += r.average;
          }
        }
        if (preBleedTotal > 0) {
          const rollUplift =
            rAvg > 0 && rMax > rMin && bleedRollFrac !== 0.5
              ? (rMin + (rMax - rMin) * bleedRollFrac) / rAvg
              : 1;
          const baseCritMult = noCritAilments ? 1 : Math.max(1, (input.critMultiplierPct ?? 200) / 100);
          const baseCritEff = poe2HitCritEffect;
          const nonCritPre = baseCritEff > 0 ? preBleedTotal / baseCritEff : preBleedTotal;
          const evalBleedMagMult = (isCrit: boolean): number =>
            withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
              const magInc = skillDb.sum(
                'INC',
                ['AilmentMagnitude', 'DamagingAilmentMagnitude', 'BleedingMagnitude', 'BleedMagnitude'],
                ailmentDamageFlags,
                bleedKw,
              );
              const magMore = skillDb.more(
                ['AilmentMagnitude', 'DamagingAilmentMagnitude', 'BleedingMagnitude', 'BleedMagnitude'],
                ailmentDamageFlags,
                bleedKw,
              );
              return Math.max(0, 1 + magInc / 100) * magMore;
            });
          const nonCritMagMult = evalBleedMagMult(false);
          const critMagMult = noCritAilments ? nonCritMagMult : evalBleedMagMult(true);
          const effectivePreMagBleed = weightByCrit(
            bleedChanceOnHitPct,
            bleedChanceOnCritPct,
            bleedOverCritFrac,
            nonCritPre * nonCritMagMult,
            nonCritPre * baseCritMult * critMagMult,
          );
          const baseCoeff = isAggravatedOrMoving ? 0.6 : 0.3;
          singleStackBleedDps =
            baseCoeff *
            effectivePreMagBleed *
            rollUplift *
            bleedEffectMod *
            bleedFasterMult *
            enemyPhysTakenMult;
        }
      } else {
        const basePhys = getPoe1ScaledBaseForAilment('Physical', bleedRollFrac);
        if (basePhys > 0) {
          const { nonCritMulti, critMulti } = computePoe1DotMultiPair(
            ['PhysicalDotMultiplier', 'BleedDotMultiplier'],
            bleedKw,
          );
          const names = ['Damage', 'PhysicalDamage', 'DotDamage', 'BleedDamage'];
          const inc = skillDb.sum('INC', names, ailmentDamageFlags, bleedKw);
          const more = skillDb.more(names, ailmentDamageFlags, bleedKw);
          const scaledBase = basePhys * Math.max(0, 1 + inc / 100) * more;
          const weightedSource = weightByCrit(
            bleedChanceOnHitPct,
            bleedChanceOnCritPct,
            bleedOverCritFrac,
            scaledBase * nonCritMulti,
            scaledBase * critMulti,
          );
          const customBasePct =
            typeof skillData?.bleedBasePercent === 'number' && skillData.bleedBasePercent > 0
              ? skillData.bleedBasePercent / 100
              : null;
          // Guard against double-halving when Crimson Dance's explicit "50% less Damage with Bleeding"
          // passive-tree line is already present in `more` (DotDamage/BleedDamage MORE -50 with KeywordFlag.Bleed).
          const hasExplicitCrimsonDanceLess =
            isCrimsonDance &&
            skillDb.more(['DotDamage', 'BleedDamage'], ailmentDamageFlags, bleedKw) <= 0.5001;
          const baseCoeff = isCrimsonDance
            ? hasExplicitCrimsonDanceLess
              ? (customBasePct ?? 0.7)
              : (customBasePct ?? 0.7) * 0.5
            : isAggravatedOrMoving
              ? (customBasePct ?? 0.7) * 3
              : (customBasePct ?? 0.7);

          // PoB1 evaluates bleeding with its averaged repeat Damage modifier
          // in dotCfg, including single-stack bleeding (CalcOffence.lua).
          const bleedRepeatMult = avgRepeatAilmentMult;
          singleStackBleedDps =
            baseCoeff *
            weightedSource *
            ruthlessBlowAilmentEffect *
            (game === 'poe1' ? Number(skillData?.fistOfWarAilmentEffect ?? 1) : 1) *
            bleedRepeatMult *
            bleedEffectMod *
            poe1BleedFasterMult *
            enemyPhysTakenMult;
        }
      }

      if (singleStackBleedDps > 0) {
        // PoB1 CalcOffence.lua:4641 & PoB2 CalcOffence.lua:5399 — activeBleeds = min(bleedStacks, maxStacks)
        effectiveBleedStacks = Math.min(maxBleedStacks, bleedStacks);
      }
    }

    const totalBleedDps = Math.min(POE_DOT_DPS_CAP, singleStackBleedDps * effectiveBleedStacks);

    // -------------------------------------------------------------------------
    // 4.3 IGNITE (PoE 1 & PoE 2)
    // -------------------------------------------------------------------------
    const igniteToChaos = Boolean(
      skillData?.IgniteToChaos ||
        skillDb.flag('IgniteToChaos', flags, baseAilmentKw | KeywordFlag.Ignite) ||
        skillDb.flag('IgniteDealsChaosDamage', flags, baseAilmentKw | KeywordFlag.Ignite),
    );
    const igniteKw =
      baseAilmentKw |
      KeywordFlag.Ignite |
      KeywordFlag.FireDot |
      (igniteToChaos ? KeywordFlag.Chaos : KeywordFlag.Fire);
    const cannotIgnite =
      skillDb.flag('CannotIgnite', flags, igniteKw) ||
      enemyDb.flag('IgniteImmune') ||
      enemyDb.flag('ElementalAilmentImmune');
    const enemyAvoidIgniteMult = Math.max(
      0,
      1 - clamp(enemyDb.sum('BASE', ['AvoidIgnite', 'AvoidAilments', 'AvoidElementalAilments']), 0, 100) / 100,
    );
    const allCanIgnite = skillDb.flag('AllDamageCanIgnite', flags, igniteKw) ||
      (game === 'poe2' && skillDb.flag(['AllDamageContributesToIgnite', 'AllDamageContributesToElementalAilments'], flags, igniteKw));
    const fireCannotIgnite = skillDb.flag('FireCannotIgnite', flags, igniteKw);
    const physCanIgnite = allCanIgnite || skillDb.flag('PhysicalCanIgnite', flags, igniteKw);
    const coldCanIgnite = allCanIgnite || skillDb.flag('ColdCanIgnite', flags, igniteKw);
    const lightCanIgnite = allCanIgnite || skillDb.flag('LightningCanIgnite', flags, igniteKw);
    const chaosCanIgnite =
      allCanIgnite ||
      skillDb.flag('ChaosContributesToIgnite', flags, igniteKw) ||
      skillDb.flag('ChaosCanIgnite', flags, igniteKw);

    // Flammability uses pre-mitigation source damage (PoB2 CalcOffence.lua:5966-5979).
    let poe2IgnitePreTotal = 0;
    const poe2IgniteTypes: DamageType[] = [];
    if (game === 'poe2' && !cannotIgnite) {
      if (!dealNoEle && !dealNoFire && !fireCannotIgnite) poe2IgniteTypes.push('Fire');
      if (!dealNoNonFire) {
        if (physCanIgnite && !dealNoPhys) poe2IgniteTypes.push('Physical');
        if (!dealNoEle) {
          if (coldCanIgnite && !dealNoCold) poe2IgniteTypes.push('Cold');
          if (lightCanIgnite && !dealNoLight) poe2IgniteTypes.push('Lightning');
        }
        if (chaosCanIgnite && !dealNoChaos) poe2IgniteTypes.push('Chaos');
      }
      for (const dt of poe2IgniteTypes) {
        poe2IgnitePreTotal += resolvePoe2PreMitigationTypeAvg(dt, input, flags, kwFlags);
      }
    }

    let igniteChanceOnHitPct = 0;
    let igniteChanceOnCritPct = 0;
    if (!cannotIgnite && enemyAvoidIgniteMult > 0) {
      if (game === 'poe2') {
        const chanceStats = ['IgniteChance', 'EnemyIgniteChance', 'AilmentChance'];
        const useThresholdChance = Boolean(enemyConfig) && poe2IgnitePreTotal > 0;
        const baseCritMult = Math.max(1, (input.critMultiplierPct ?? 200) / 100);
        const nonCritHitAvg = poe2IgnitePreTotal / poe2HitCritEffect;
        const enemyThreshold = getPoe2EnemyAilmentThreshold(enemyConfig?.enemyLevel ?? 82, enemyDb);
        const flammability = (critical: boolean) => withTemporaryCondition(skillDb, 'CriticalStrike', critical, () => {
          if (skillDb.flag('CannotIgnite', flags, igniteKw)) return 0;
          const baseChance = skillDb.sum('BASE', chanceStats, flags, igniteKw) + enemyDb.sum('BASE', 'SelfIgniteChance');
          const incChance = skillDb.sum('INC', chanceStats, flags, igniteKw) + enemyDb.sum('INC', 'SelfIgniteChance');
          const moreChance = skillDb.more(chanceStats, flags, igniteKw) * enemyDb.more('SelfIgniteChance');
          const damageChance = useThresholdChance ? nonCritHitAvg * (critical ? baseCritMult : 1) * 20 / enemyThreshold : 0;
          return skillDb.override('IgniteChance', flags, igniteKw) ??
            (baseChance + damageChance) * Math.max(0, 1 + incChance / 100) * moreChance;
        });
        const hitFlammability = flammability(false);
        const critFlammability = noCritAilments ? hitFlammability : flammability(true);
        // PoB2 CalcOffence.lua:5981-5992. Previous hits contribute their average
        // Flammability to either roll. The current hit already contributes once.
        const duration = Number(skillData?.baseFlammabilityDuration ?? 0);
        const previousHits = Math.max(effectiveHitRate * duration - 1, 0);
        const otherFlammability = previousHits * (hitFlammability * (1 - critFrac) + critFlammability * critFrac);
        igniteChanceOnHitPct = nonCritsNoAilments
          ? 0
          : clamp((hitFlammability + otherFlammability) * enemyAvoidIgniteMult, 0, 100);
        igniteChanceOnCritPct = clamp((critFlammability + otherFlammability) * enemyAvoidIgniteMult, 0, 100);
      } else {
        const critsDontAlwaysIgnite = skillDb.flag('CritsDontAlwaysIgnite', flags, igniteKw);
        const rawHitChance = withTemporaryCondition(skillDb, 'CriticalStrike', false, () =>
          clamp(
            (skillDb.sum('BASE', ['IgniteChance', 'EnemyIgniteChance'], flags, igniteKw) +
              enemyDb.sum('BASE', 'SelfIgniteChance')) *
              enemyAvoidIgniteMult,
            0,
            100,
          ),
        );
        igniteChanceOnHitPct = nonCritsNoAilments ? 0 : rawHitChance;
        if (noCritAilments) {
          // PoB1 CalcOffence.lua:4349-4352 (Elemental Overload): ChanceOnCrit = AilmentsOnlyFromCrit ? 0 : ChanceOnHit
          igniteChanceOnCritPct = nonCritsNoAilments ? 0 : igniteChanceOnHitPct;
        } else if (critsDontAlwaysIgnite) {
          const critExtra = withTemporaryCondition(skillDb, 'CriticalStrike', true, () =>
            clamp(
              (skillDb.sum('BASE', ['IgniteChance', 'EnemyIgniteChance', 'CritIgniteChance'], flags, igniteKw) +
                enemyDb.sum('BASE', 'SelfIgniteChance')) *
                enemyAvoidIgniteMult,
              0,
              100,
            ),
          );
          igniteChanceOnCritPct = critExtra;
        } else {
          igniteChanceOnCritPct = clamp(100 * enemyAvoidIgniteMult, 0, 100);
        }
      }
    }
    const effIgniteChanceFrac =
      (igniteChanceOnHitPct / 100) * (1 - critFrac) + (igniteChanceOnCritPct / 100) * critFrac;

    const igniteFasterMult = computeAilmentRateMod(
      ['AilmentFaster', 'IgniteFaster', 'IgniteBurnFaster', 'AilmentDealDamageFaster', 'DamageFaster'],
      ['AilmentSlower', 'IgniteSlower', 'IgniteBurnSlower'],
      ['SelfIgniteBurnFaster', 'SelfIgniteFaster'],
      igniteKw,
    );

    const igniteBaseDuration = Math.max(
      0.1,
      skillDb.override('IgniteDurationBase', ailmentUtilityFlags, igniteKw) ??
        skillData?.igniteDuration ??
        (game === 'poe2' ? 5.0 : 4.0),
    );
    const igniteDurStats = [
      'IgniteDuration',
      'AilmentDuration',
      'EnemyIgniteDuration',
      'EnemyAilmentDuration',
      'EnemyElementalAilmentDuration',
      'ElementalAilmentDuration',
      'DamagingAilmentDuration',
      'DurationofDamagingAilmentsDuration',
    ];
    const igniteDurInc = skillDb.sum('INC', igniteDurStats, ailmentUtilityFlags, igniteKw);
    const igniteDurMore = skillDb.more(igniteDurStats, ailmentUtilityFlags, igniteKw);
    const enemyIgniteDurMod =
      Math.max(
        0,
        1 +
          enemyDb.sum('INC', ['SelfIgniteDuration', 'SelfAilmentDuration', 'SelfElementalAilmentDuration']) / 100,
      ) * enemyDb.more(['SelfIgniteDuration', 'SelfAilmentDuration', 'SelfElementalAilmentDuration']);
    const effectiveIgniteDurationSec =
      (igniteBaseDuration *
        Math.max(0.05, 1 + igniteDurInc / 100) *
        igniteDurMore *
        enemyIgniteDurMod *
        debuffDurationMult) /
      igniteFasterMult;

    let maxIgniteStacks = 1;
    const igniteCanStack = skillDb.flag('IgniteCanStack', flags, igniteKw);
    const extraIgniteStacks = skillDb.sum('BASE', 'AdditionalIgniteStack', flags, igniteKw);
    if (igniteCanStack || extraIgniteStacks > 0) {
      const ovIgniteStacks =
        skillDb.override('IgniteStacks', flags, igniteKw) ??
        skillDb.override('IgniteStacksMax', flags, igniteKw);
      if (ovIgniteStacks !== null) {
        maxIgniteStacks = Math.max(1, Math.floor(ovIgniteStacks));
      } else {
        const baseExtra =
          extraIgniteStacks + (igniteCanStack ? skillDb.sum('BASE', 'IgniteStacks', flags, igniteKw) : 0);
        const stackMore = igniteCanStack ? skillDb.more('IgniteStacks', flags, igniteKw) : 1;
        maxIgniteStacks = Math.max(1, Math.floor((1 + baseExtra) * stackMore));
      }
    }

    let singleStackIgniteDps = 0;
    let effectiveIgniteStacks = 0;
    let igniteBurningGroundBase = 0;

    const canDealAnyIgnite =
      game === 'poe2' ? poe2IgnitePreTotal > 0 : !dealNoEle && !dealNoFire;

    if (!cannotIgnite && canDealAnyIgnite && effIgniteChanceFrac > 0) {
      const igniteDmgElement: DamageType = igniteToChaos ? 'Chaos' : 'Fire';
      const enemyIgniteRes = getEnemyResistForDot(igniteDmgElement, enemyDb, enemyConfig, ailmentDamageFlags, igniteKw);
      const enemyIgniteResMult = Math.max(0.05, 1 - enemyIgniteRes / 100);
      const enemyIgniteTakenMult = getEnemyDotTakenMult(
        igniteDmgElement,
        'IgniteDamageTaken',
        enemyDb,
        ailmentDamageFlags,
        igniteKw,
      );
      const igniteEnemyMult = enemyIgniteResMult * enemyIgniteTakenMult;
      const igniteEffectMod = computeAilmentEffectMod(igniteKw);

      // CalcOffence.lua:5776. Fixed animation speed is displayed independently of the
      // cooldown, but the strongest ignite only samples rolls from available uses.
      let igniteStacks = singlePreview ? previewStacks(effIgniteChanceFrac, maxIgniteStacks)
        : computeAppliedStacks(effIgniteChanceFrac, effectiveIgniteDurationSec);
      if (game === 'poe2' && skillData?.fixedCastTime && skillData.cooldown && speed > 0) {
        const recovery = Math.max(0.01, (1 + skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) *
          skillDb.more('CooldownRecovery', flags, kwFlags));
        const cooldown = cooldownTicks(skillData.cooldown / recovery) * POB_SERVER_TICK_SEC;
        igniteStacks /= Math.max(1, speed * cooldown);
      }
      const igniteStackPotential = igniteStacks / maxIgniteStacks;
      // PoB1 CalcOffence.lua:5125-5131 & PoB2 CalcOffence.lua:5306-5312
      const igniteRollFrac =
        igniteStackPotential > 1
          ? clamp((igniteStacks - (maxIgniteStacks - 1) / 2) / (igniteStacks + 1), 0.5, 1)
          : 0.5;
      // PoB1 CalcOffence.lua:5233 uses max(1, igniteStacks); PoB2 CalcOffence.lua:5352 uses max(1, stackPotential)
      const igniteCritExponent = game === 'poe1' ? Math.max(1, igniteStacks) : Math.max(1, igniteStackPotential);
      const igniteOverCritFrac =
        critFrac > 0 && critFrac < 1 && igniteCritExponent > 1
          ? 1 - Math.pow(Math.max(0, 1 - critFrac), igniteCritExponent)
          : critFrac;

      if (game === 'poe2') {
        if (poe2IgnitePreTotal > 0) {
          let rMin = 0;
          let rMax = 0;
          let rAvg = 0;
          for (const dt of poe2IgniteTypes) {
            const r = input.hitDamageRangeByType?.[dt];
            if (r && r.average > 0) {
              rMin += r.min;
              rMax += r.max;
              rAvg += r.average;
            }
          }
          const rMid = (rMin + rMax) / 2;
          const rollUplift =
            rMid > 0 && rMax > rMin && igniteRollFrac !== 0.5
              ? (rMin + (rMax - rMin) * igniteRollFrac) / rMid
              : 1;
          const baseCritMult = noCritAilments ? 1 : Math.max(1, (input.critMultiplierPct ?? 200) / 100);
          const baseCritEff = poe2HitCritEffect;
          const nonCritPre = baseCritEff > 0 ? poe2IgnitePreTotal / baseCritEff : poe2IgnitePreTotal;
          const evalIgniteMagMult = (isCrit: boolean): number =>
            withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
              const magInc = skillDb.sum('INC', ['AilmentMagnitude', 'DamagingAilmentMagnitude', 'IgniteMagnitude'], ailmentDamageFlags, igniteKw);
              const magMore = skillDb.more(['AilmentMagnitude', 'DamagingAilmentMagnitude', 'IgniteMagnitude'], ailmentDamageFlags, igniteKw);
              return Math.max(0, 1 + magInc / 100) * magMore;
            });
          const nonCritMagMult = evalIgniteMagMult(false);
          const critMagMult = noCritAilments ? nonCritMagMult : evalIgniteMagMult(true);
          const effectivePreMagTotal = weightByCrit(
            igniteChanceOnHitPct,
            igniteChanceOnCritPct,
            igniteOverCritFrac,
            nonCritPre * nonCritMagMult,
            nonCritPre * baseCritMult * critMagMult,
          );

          const preEnemyDps =
            0.2 *
            effectivePreMagTotal *
            rollUplift *
            igniteEffectMod *
            igniteFasterMult;
          igniteBurningGroundBase = preEnemyDps;
          singleStackIgniteDps = preEnemyDps * igniteEnemyMult;
        }
      } else {
        const { nonCritMulti, critMulti } = computePoe1DotMultiPair(
          ['FireDotMultiplier', 'IgniteDotMultiplier'],
          igniteKw,
        );
        if (skillDb.flag('ChecksHighestDamage') && !skillDb.flag('IsHighestDamageTypeOVERRIDE')) {
          // PoB1 CalcOffence: compare hit averages before enemy mitigation;
          // ties keep the first type in the upstream damage-type order.
          const hitDamage = input.preMitigationHitByType ?? input.baseDamageByType;
          const damageTypes: DamageType[] = ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos'];
          let highestType: DamageType = 'Physical';
          for (const dt of damageTypes) {
            if ((hitDamage[dt] ?? 0) > (hitDamage[highestType] ?? 0)) highestType = dt;
          }
          skillDb.setCondition('FireIsHighestDamageType', highestType === 'Fire');
        }
        // PoE 1 Conversion Inheritance for Ignite (CalcOffence.lua:5154-5180):
        // When a non-Fire elemental skill converts damage along Lightning -> Cold -> Fire
        // (e.g. Arc + Call of the Brotherhood + Cold to Fire), converted packets inherit ancestor elemental mods.
        const isNativeLight = (kwFlags & KeywordFlag.Lightning) !== 0;
        const isNativeCold = (kwFlags & KeywordFlag.Cold) !== 0;
        const isNativeFire = (kwFlags & KeywordFlag.Fire) !== 0;
        const l2c =
          skillDb.sum('BASE', ['LightningDamageConvertToCold', 'SkillLightningDamageConvertToCold',
            'LightningDamageGainAsCold', 'SkillLightningDamageGainAsCold'], flags, kwFlags);
        const l2f =
          skillDb.sum('BASE', ['LightningDamageConvertToFire', 'SkillLightningDamageConvertToFire',
            'LightningDamageGainAsFire', 'SkillLightningDamageGainAsFire'], flags, kwFlags);
        const c2f =
          skillDb.sum('BASE', ['ColdDamageConvertToFire', 'SkillColdDamageConvertToFire',
            'ColdDamageGainAsFire', 'SkillColdDamageGainAsFire'], flags, kwFlags);

        const scaledBaseForIgniteCrit = (isCrit: boolean): number =>
          withTemporaryCondition(skillDb, 'CriticalStrike', isCrit, () => {
            let scaledBase = 0;
            if (!fireCannotIgnite) {
              scaledBase += scalePoe1TypePacketsForAilment(
                'Fire',
                igniteRollFrac,
                DMG_BIT.Fire,
                ['DotDamage', 'IgniteDamage'],
                igniteKw,
                () => {
                  const names = ['Damage', 'ElementalDamage', 'FireDamage', 'DotDamage', 'IgniteDamage'];
                  if (!isNativeFire) {
                    if (isNativeCold && c2f > 0) {
                      names.push('ColdDamage');
                    }
                    if (isNativeLight && (l2f > 0 || (l2c > 0 && c2f > 0))) {
                      names.push('LightningDamage');
                      if (l2c > 0 && c2f > 0 && !names.includes('ColdDamage')) names.push('ColdDamage');
                    }
                  }
                  return names;
                },
              );
            }
            if (!dealNoNonFire) {
              const altIgniteTypes: Array<{ dt: DamageType; enabled: boolean }> = [
                { dt: 'Physical', enabled: physCanIgnite && !dealNoPhys },
                { dt: 'Cold', enabled: coldCanIgnite && !dealNoCold && !dealNoEle },
                { dt: 'Lightning', enabled: lightCanIgnite && !dealNoLight && !dealNoEle },
                { dt: 'Chaos', enabled: chaosCanIgnite && !dealNoChaos },
              ];
              for (const { dt, enabled } of altIgniteTypes) {
                if (!enabled) continue;
                scaledBase += scalePoe1TypePacketsForAilment(
                  dt,
                  igniteRollFrac,
                  DMG_BIT.Fire,
                  ['DotDamage', 'IgniteDamage'],
                  igniteKw,
                  () => {
                    const names = ['Damage', 'ElementalDamage', 'FireDamage', `${dt}Damage`, 'DotDamage', 'IgniteDamage'];
                    if (dt === 'Cold' && !isNativeCold && isNativeLight && l2c > 0) {
                      names.push('LightningDamage');
                    } else if (dt === 'Chaos') {
                      if (isNativeLight) names.push('LightningDamage');
                      if (isNativeCold || (isNativeLight && l2c > 0)) names.push('ColdDamage');
                    }
                    return names;
                  },
                );
              }
            }
            return scaledBase;
          });

        const nonCritIgniteBase = scaledBaseForIgniteCrit(false);
        const critIgniteBase = noCritAilments ? nonCritIgniteBase : scaledBaseForIgniteCrit(true);
        if (nonCritIgniteBase > 0 || critIgniteBase > 0) {
          const weightedSource = weightByCrit(
            igniteChanceOnHitPct,
            igniteChanceOnCritPct,
            igniteOverCritFrac,
            nonCritIgniteBase * nonCritMulti,
            critIgniteBase * critMulti,
          );
          const igniteRepeatMult =
            maxIgniteStacks > 1 ? avgRepeatAilmentMult : finalRepeatAilmentMult;
          const preEnemyDps =
            0.9 *
            weightedSource *
            ruthlessBlowAilmentEffect *
            (game === 'poe1' ? Number(skillData?.fistOfWarAilmentEffect ?? 1) : 1) *
            igniteRepeatMult *
            igniteEffectMod *
            igniteFasterMult;
          igniteBurningGroundBase = preEnemyDps;
          singleStackIgniteDps = preEnemyDps * igniteEnemyMult;
        }
      }

      if (singleStackIgniteDps > 0) {
        // PoB1 CalcOffence.lua:5264 & PoB2 CalcOffence.lua:5399 — activeIgnites = min(igniteStacks, maxStacks)
        effectiveIgniteStacks = Math.min(maxIgniteStacks, igniteStacks);
      }
    }

    const totalIgniteDps = Math.min(POE_DOT_DPS_CAP, singleStackIgniteDps * effectiveIgniteStacks);
    const burningGroundPct = Math.max(
      skillDb.max('IgniteDpsAsBurningGround', ailmentDamageFlags, igniteKw) ?? 0,
      enemyDb.max('IgniteDpsAsBurningGround') ?? 0,
      skillDb.sum('BASE', 'IgniteDpsAsBurningGround', ailmentDamageFlags, igniteKw),
      enemyDb.sum('BASE', 'IgniteDpsAsBurningGround'),
    );
    let burningGroundDps = 0;
    if (igniteBurningGroundBase > 0 && burningGroundPct > 0) {
      // PoB1 CalcOffence.lua:5274 — Burning Ground from Ignite always uses Fire enemy mitigation (even with Blackflame!)
      const fireKw = baseAilmentKw | KeywordFlag.Ignite | KeywordFlag.Fire | KeywordFlag.FireDot;
      const fireRes = getEnemyResistForDot('Fire', enemyDb, enemyConfig, ailmentDamageFlags, fireKw);
      const fireEffMult =
        Math.max(0.05, 1 - fireRes / 100) *
        getEnemyDotTakenMult('Fire', 'IgniteDamageTaken', enemyDb, ailmentDamageFlags, fireKw);
      burningGroundDps = Math.min(POE_DOT_DPS_CAP, (igniteBurningGroundBase * fireEffMult * burningGroundPct) / 100);
    }

    // -------------------------------------------------------------------------
    // 4.4 `skillData` Non-Ailment Spell / Ground DoTs (Toxic Rain, Essence Drain, Vortex, RF, etc.)
    // -------------------------------------------------------------------------
    const skillDotByType: Record<DamageType, number> = {
      Physical: 0,
      Lightning: 0,
      Cold: 0,
      Fire: 0,
      Chaos: 0,
    };
    let skillDotStacks = 1;
    let totalSkillDotDps = 0;

    if (skillData) {
      const rawDots: Partial<Record<DamageType, number>> = {};
      if (typeof skillData.PhysicalDot === 'number') rawDots.Physical = skillData.PhysicalDot;
      if (typeof skillData.FireDot === 'number') rawDots.Fire = skillData.FireDot;
      if (typeof skillData.ColdDot === 'number') rawDots.Cold = skillData.ColdDot;
      if (typeof skillData.LightningDot === 'number') rawDots.Lightning = skillData.LightningDot;
      if (typeof skillData.ChaosDot === 'number') rawDots.Chaos = skillData.ChaosDot;
      if (skillData.dotDamageByType) {
        for (const dt of DAMAGE_TYPES) {
          if ((rawDots[dt] ?? 0) <= 0 && (skillData.dotDamageByType[dt] ?? 0) > 0) {
            rawDots[dt] = skillData.dotDamageByType[dt];
          }
        }
      }
      // Also read skill-level BASE DoT from skillDb cmods (e.g. Exsanguinate / Exsanguinate of Transmission / Reap)
      for (const dt of DAMAGE_TYPES) {
        if ((rawDots[dt] ?? 0) <= 0) {
          const dbDot = skillDb.sum('BASE', `${dt}Dot`, flags, kwFlags);
          if (dbDot > 0) rawDots[dt] = dbDot;
        }
      }

      const hasAnySkillDot = DAMAGE_TYPES.some((dt) => (rawDots[dt] ?? 0) > 0);
      if (hasAnySkillDot) {
        const spellApplies = Boolean(
          skillData.spellDmgAppliesToDot ||
            skillData.dotIsSpell ||
            skillDb.flag('SpellDamageAppliesToDot', flags, kwFlags) ||
            skillDb.flag('SpellDamageAppliesToDoT', flags, kwFlags),
        );
        const dotIsArea =
          skillData.dotIsArea !== undefined ? Boolean(skillData.dotIsArea) : (flags & ModFlag.Area) !== 0;
        const dotIsProjectile =
          skillData.dotIsProjectile !== undefined
            ? Boolean(skillData.dotIsProjectile)
            : (flags & ModFlag.Projectile) !== 0;
        const dotCanStack = Boolean(skillData.dotCanStack || skillDb.flag('DotCanStack', flags, kwFlags));
        // PoB1 CalcOffence.lua:5829-5852 — strip Hit & Attack (unless explicit dotIsAttack), keep Dot + WeaponMask + Area/Proj/Spell
        const dotFlags =
          ModFlag.Dot |
          (flags & WEAPON_MOD_FLAGS) |
          (spellApplies ? ModFlag.Spell : 0) |
          (skillData.dotIsAttack ? ModFlag.Attack : 0) |
          (dotIsArea ? ModFlag.Area : 0) |
          (dotIsProjectile ? ModFlag.Projectile : 0);
        // PoB1 CalcOffence.lua:5848-5852 — SpellDamageAppliesToDot does NOT apply to enemy damage taken (Unnerve must not leak!)
        const dotTakenFlags = dotFlags & ~(ModFlag.Spell | ModFlag.Attack);
        const baseDotKw =
          (kwFlags & ~KeywordFlag.Hit) |
          (isAttack ? KeywordFlag.Attack : 0) |
          ((flags & ModFlag.Spell) !== 0 ? KeywordFlag.Spell : 0);

        if (dotCanStack) {
          const baseDur = Math.max(
            0.1,
            skillData.dotBaseDuration ??
              (typeof skillData.duration === 'number' && skillData.duration > 0 ? skillData.duration : 1.0),
          );
          const durInc = skillDb.sum('INC', 'Duration', dotFlags, baseDotKw);
          const durMore = skillDb.more('Duration', dotFlags, baseDotKw);
          const effDur = baseDur * Math.max(0.1, 1 + durInc / 100) * durMore * debuffDurationMult;
          const perUse = Math.max(1, skillData.dotHitsPerUse ?? 1);
          const rawStacks = speed * perUse * effDur;
          skillDotStacks =
            skillData.dotMaxStacks !== undefined ? Math.min(skillData.dotMaxStacks, rawStacks) : rawStacks;
        } else if (skillData.dotMaxStacks !== undefined && skillData.dotMaxStacks > 1) {
          skillDotStacks = Math.min(skillData.dotMaxStacks, Number(skillData.attachedBrands ?? skillData.dotMaxStacks));
        }

        for (const dt of DAMAGE_TYPES) {
          const baseDot = rawDots[dt] ?? 0;
          if (baseDot <= 0) continue;
          const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
          if (
            (dt === 'Physical' && dealNoPhys) ||
            (dt === 'Fire' && dealNoFire) ||
            (dt === 'Cold' && dealNoCold) ||
            (dt === 'Lightning' && dealNoLight) ||
            (isEle && dealNoEle) ||
            (dt === 'Chaos' && dealNoChaos) ||
            (dealNoNonFire && dt !== 'Fire')
          ) {
            continue;
          }
          const dotKw = baseDotKw | DAMAGE_TYPE_TO_KEYWORD[dt];
          const statNames = ['Damage', 'DotDamage', `${dt}Damage`, ...(isEle ? ['ElementalDamage'] : [])];
          const inc = skillDb.sum('INC', statNames, dotFlags, dotKw);
          const more = skillDb.more(statNames, dotFlags, dotKw);
          const dotMultiOv = skillDb.override('DotMultiplier', dotFlags, dotKw);
          const specDotMulti =
            dotMultiOv !== null
              ? dotMultiOv
              : skillDb.sum('BASE', 'DotMultiplier', dotFlags, dotKw) +
                skillDb.sum('BASE', `${dt}DotMultiplier`, dotFlags, dotKw);
          const enemyRes = getEnemyResistForDot(dt, enemyDb, enemyConfig, dotTakenFlags, dotKw);
          const enemyResMult = Math.max(0.05, 1 - enemyRes / 100);
          const enemyTakenMult = getEnemyDotTakenMult(dt, null, enemyDb, dotTakenFlags, dotKw);

          const dps =
            baseDot *
            Math.max(0, 1 + inc / 100) *
            more *
            Math.max(0, 1 + specDotMulti / 100) *
            enemyResMult *
            enemyTakenMult *
            skillDotStacks;
          skillDotByType[dt] = round2(dps);
          totalSkillDotDps += dps;
        }
        totalSkillDotDps = Math.min(POE_DOT_DPS_CAP, totalSkillDotDps);
      }

      // PoB1 CalcOffence.lua:5755-5792 — Decay Support flat Chaos DoT
      const decayBase = typeof skillData.decay === 'number' && skillData.decay > 0 ? skillData.decay : 0;
      if (decayBase > 0 && !dealNoChaos && !dealNoNonFire) {
        const decayKw = (kwFlags & ~KeywordFlag.Hit) | KeywordFlag.Chaos | KeywordFlag.ChaosDot;
        const inc = skillDb.sum('INC', ['Damage', 'DotDamage', 'ChaosDamage'], ModFlag.Dot, decayKw);
        const more = skillDb.more(['Damage', 'DotDamage', 'ChaosDamage'], ModFlag.Dot, decayKw);
        const mult =
          skillDb.override('DotMultiplier', ModFlag.Dot, decayKw) ??
          skillDb.sum('BASE', 'DotMultiplier', ModFlag.Dot, decayKw) +
            skillDb.sum('BASE', 'ChaosDotMultiplier', ModFlag.Dot, decayKw);
        const res = getEnemyResistForDot('Chaos', enemyDb, enemyConfig, ModFlag.Dot, decayKw);
        const taken = getEnemyDotTakenMult('Chaos', null, enemyDb, ModFlag.Dot, decayKw);
        const decayDps =
          decayBase *
          Math.max(0, 1 + inc / 100) *
          more *
          Math.max(0, 1 + mult / 100) *
          Math.max(0.05, 1 - res / 100) *
          taken;
        skillDotByType.Chaos = round2(skillDotByType.Chaos + decayDps);
        totalSkillDotDps = Math.min(POE_DOT_DPS_CAP, totalSkillDotDps + decayDps);
      }
    }

    return {
      poison: {
        chancePct: poisonChancePct,
        singleStackDps: round2(singleStackPoisonDps),
        effectiveStacks: round2(effectivePoisonStacks),
        maxStacks: maxPoisonStacks,
        effectiveDurationSec: round2(effectivePoisonDurationSec),
        fasterMult: round2(poisonFasterMult),
        totalDps: round2(totalPoisonDps),
        unmitigatedDps: unmitigatedStack * effectivePoisonStacks,
        isSinglePoisonCap: cannotPoisonAlreadyPoisoned,
      },
      bleed: {
        chancePct: bleedChancePct,
        singleStackDps: round2(singleStackBleedDps),
        effectiveStacks: round2(effectiveBleedStacks),
        maxStacks: maxBleedStacks,
        effectiveDurationSec: round2(effectiveBleedDurationSec),
        fasterMult: round2(bleedFasterMult),
        isAggravatedOrMoving,
        isCrimsonDance,
        totalDps: round2(totalBleedDps),
      },
      ignite: {
        effectiveChancePct: round2(effIgniteChanceFrac * 100),
        singleStackDps: round2(singleStackIgniteDps),
        effectiveStacks: round2(effectiveIgniteStacks),
        effectiveDurationSec: round2(effectiveIgniteDurationSec),
        fasterMult: round2(igniteFasterMult),
        totalDps: totalIgniteDps > 0 && totalIgniteDps < (input.isGrenade ? 0.1 : 0.01) ? totalIgniteDps : round2(totalIgniteDps),
      },
      skillDot: {
        byType: skillDotByType,
        effectiveStacks: round2(skillDotStacks),
        totalDps: round2(totalSkillDotDps),
      },
      ...(causticGroundDps > 0 ? { causticGroundDps: round2(causticGroundDps) } : {}),
      ...(burningGroundDps > 0 ? { burningGroundDps: round2(burningGroundDps) } : {}),
      totalDotDps: round2(
        Math.min(
          POE_DOT_DPS_CAP,
          totalPoisonDps +
            totalBleedDps +
            totalIgniteDps +
            totalSkillDotDps +
            causticGroundDps +
            burningGroundDps,
        ),
      ),
    };
  });
}
