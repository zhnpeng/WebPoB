import { groupActivation } from './triggerActivation.js';
import { enumerateGroupActiveSkills } from './poe2/poe2SupportGrantedSkills.js';
import { roundPoe2Cooldown, type Poe2TriggerSourceRates } from './poe2/poe2MetaTriggers.js';
import type { SkillGroup, WeaponBaseStats } from '@webpob/core';
import type { SocketedGemBonusRule } from './gemBonus.js';
import { isPoe2EnergyMetaDefinition, type Poe2MetaGemResolution, type ResolvedSkillPartStats } from './multiPartAndMetaRuntime.js';
import type { GroupOffenceCalculator } from './offenceRuntimeTypes.js';
import type { SkillSpecialDamageResult } from './offenceUpgrade.js';
/** Attack/cast, trap/mine, cooldown and triggered/proxy skill cadence. */
import {
  type EquipmentSlotId,
  isSlotActiveForWeaponSet, getWeaponSlotsForSet,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type GemDefinition,
  type GemInstance,
  type Item,
} from '@webpob/core';
import { getBaseItemStats, getGemById } from '@webpob/data';
import { calcActionSpeedMod, resolveGemLevelEntry, weaponTypeToModFlags } from './calcSharedHelpers.js';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { resolveGemBonuses } from './gemBonus.js';
import { CROSSBOW_BASE_RELOAD_TABLE } from './localItem.js';
import {
  hollowFocusTriggerRate,
  hollowResonanceTriggerRate,
  isMartialArtistSkill,
  martialArtistOption,
  type HollowBellInput,
} from './poe2/martialArtistRuntime.js';
import { ModDB } from './modDb.js';
import {
  computeTriggeredSkillRate,
  injectCompiledGemMods,
  resolveCompatibleSupports,
  type ActorModBuses,
} from './skillActorRuntime.js';
import type { PostPoolUniqueResult, PreStatUniqueResult } from './uniqueMechanicsRuntime.js';

export type Poe2EnergyMeta = Poe2MetaGemResolution & Required<Pick<Poe2MetaGemResolution, 'energy'>>;

export function isPoe2EnergyMeta(meta: Poe2MetaGemResolution | null | undefined): meta is Poe2EnergyMeta {
  return Boolean(meta?.isMetaGroup && meta.energy && isPoe2EnergyMetaDefinition(meta.metaDef) && !meta.isSpellTotemMeta &&
    !meta.isSquireMeta && !meta.addedSkillTypes?.includes('UsedByProxy'));
}

export interface SkillCadenceInput {
  effectiveSkillTypeSet: Set<string>;
  activeDef: GemDefinition;
  isNonWeaponAttack: boolean;
  build: Build;
  isUnarmedConcoction: boolean;
  forceMainHand: boolean;
  mainWeaponStats: WeaponBaseStats | undefined;
  isDualWield: boolean;
  offWeaponStats: WeaponBaseStats | undefined;
  skillDb: ModDB;
  flags: number;
  kwFlags: number;
  weaponStats: WeaponBaseStats | undefined;
  activeSkillData: Record<string, string | number | boolean> | undefined;
  offHandAttackTimeMs: number | undefined;
  isShieldOffHandAttack: boolean;
  usePartOverride: boolean;
  resolvedPartStats: ResolvedSkillPartStats | undefined;
  activeWeapons: { main?: Item; off?: Item; };
  offSlotLabel: EquipmentSlotId;
  isAttack: boolean;
  expandPoe2LocalRunes: ((slot: string, item: Item) => Item) | undefined;
  mainSlotLabel: EquipmentSlotId;
  compatibleSupportNames: Set<string>;
  supportEffectiveLevels?: ReadonlyMap<string, number>;
  postUniqueRes: PostPoolUniqueResult | undefined;
  specialSkillDmg: SkillSpecialDamageResult;
  activeNameLower: string;
  proxyKwFlags: number;
  mainGroup: SkillGroup;
  linkedSnipe: { inst: GemInstance; def: GemDefinition; fromVaalGem?: boolean; } | undefined;
  linkedSnipeStages: number;
  activeCandidates: { inst: GemInstance; def: GemDefinition; fromVaalGem?: boolean; }[];
  computeGroupOffence: (...args: Parameters<GroupOffenceCalculator>) => ReturnType<GroupOffenceCalculator> & {
    triggerSourceRates?: Poe2TriggerSourceRates;
  };
  baseBuses: ActorModBuses;
  _defence: CalcDefenceOutput;
  uniqueGearResult: SpecialUniqueGearResult | undefined;
  activePowerCharges: number;
  squireBridgedSupports: GemInstance[];
  preUniqueRes: PreStatUniqueResult | undefined;
  triggerAttackDef: GemDefinition | undefined;
  groupEnemyDb: ModDB;
  weaponBaseCrit: number;
  enemyCritBonus: number;
  hasDiamondShrine: boolean;
  poe2MetaResolution: Poe2MetaGemResolution | null;
  supportCandidates: { gem: GemDefinition; instance: GemInstance; enabled: boolean; preScaledBySquire?: boolean; }[];
  socketedRules: SocketedGemBonusRule[];
  groupMinionDb: ModDB;
  weaponModFlags: number;
  activeLevel: number;
  hollowBellInput: HollowBellInput | undefined;
}
export interface SpeedSourceEntry {
  source: string;
  value: number;
}

export interface HollowFormSpeedBreakdownMeta {
  baseRate: number;
  illusions: number;
  speedInc: number;
  speedMore: number;
  actionSpeedMult: number;
  incSources: SpeedSourceEntry[];
  moreSources: SpeedSourceEntry[];
  actionSources: SpeedSourceEntry[];
  tcSources: SpeedSourceEntry[];
}

export interface DualWieldPerHandSpeedMeta {
  mhAps: number;
  ohAps: number;
  mhInc: number;
  ohInc: number;
  mhDeltaInc: number;
  ohDeltaInc: number;
  mhOnlySources: SpeedSourceEntry[];
  ohOnlySources: SpeedSourceEntry[];
}

export interface SpeedBreakdownMeta {
  /** Base attack/cast/throw rate BEFORE `skillAttackSpeedMultiplier`, local cast-override weapon speed, and flat base time. */
  rawBaseSpeed: number;
  baseSpeedKind:
    | 'weapon'
    | 'dual_wield'
    | 'fixed_attack'
    | 'unarmed'
    | 'non_weapon_attack'
    | 'cast_override'
    | 'trap'
    | 'mine'
    | 'spell';
  /** Active skill attack speed multiplier actually applied to base rate (e.g. `0.8` for Tornado Shot 80%). */
  skillAttackSpeedMultiplier: number;
  /** Local weapon attack speed INC% applied when `baseSpeedKind === 'cast_override'` (e.g. PoE 2 Conductive Runes). */
  castOverrideLocalWeaponSpeedInc?: number;
  /** Flat base attack/cast time modifier (`BASE` `Speed`, seconds). */
  flatBaseSpeedTime: number;
  /** Skill base attack time, before and after the skill's base attack speed multiplier (seconds). */
  rawAdditionalAttackTimeSec?: number;
  additionalAttackTimeSec?: number;
  /** Effective base rate (`1 / baseTimeSec`) AFTER `skillAttackSpeedMultiplier` & flat base time, BEFORE INC/MORE/ActionSpeed. */
  effectiveBaseSpeed: number;
  /** Stat names queried for INC/MORE speed. */
  speedStatNames: string[];
  /** ModFlags queried for INC speed (e.g. includes Cast/Spell for Wilma's Requital, Melee for Multistrike). */
  speedQueryFlags: number;
  /** ModFlags queried for MORE speed. */
  speedMoreQueryFlags: number;
  /** Total INC% speed applied (including special hit-rate INC). */
  speedInc: number;
  /** Extra skill-specific hit-rate INC% (e.g. Winter Orb stages). */
  hitRateIncPct: number;
  /** Total MORE speed multiplier applied BEFORE Action Speed (and before MineThrowCount). */
  speedMore: number;
  /** Extra skill-specific hit-rate MORE multiplier (e.g. Winter Orb channelling). */
  hitRateMoreMult: number;
  /** Whether PoE 2 Flicker / Infernal Step repeat cadence skipped 2-decimal `combinedSpeedMult` rounding. */
  skipPoe2SpeedRounding?: boolean;
  /** Per-hand dual-wield attack speed split when MH/OH INC speed differs (e.g. Ambidexterity / MainHandSpeed / OffHandSpeed). */
  dualWieldPerHand?: DualWieldPerHandSpeedMeta;
  /** PoE 1 multi-mine throw count (`Minefield` / `Swift Assembly`) when > 1. */
  mineThrowCount?: number;
  /** Effective rate multiplier from `mineThrowCount`: `N / (1 + (N - 1) * 0.1)`. */
  mineThrowRateMult?: number;
  /** Extra flat `TotalAttackTime` / `TotalCastTime` added after scaling (seconds). */
  extraTotalTimeSec: number;
  /** `SkillAttackTime` MORE divisor (`1` when unused). */
  skillTimeDiv: number;
  /** Action Speed multiplier applied (`TotemActionSpeed` for PoE 1 totems, else `calcActionSpeedMod`). */
  actionSpeedMult: number;
  /** Whether Action Speed came from `TotemActionSpeed`. */
  isTotemActionSpeed: boolean;
  /** Whether final speed was capped by cooldown (`effCooldown`). */
  isCooldownCapped: boolean;
  /** Effective cooldown after CDR & PoE 1 server-tick rounding (seconds), when cooldown-capped. */
  effectiveCooldownSec?: number;
  /** Repeat count applied on top of cooldown cap (`1` default). */
  cooldownRepeats?: number;
  /** Resulting cooldown cap rate (`cooldownRepeats / effectiveCooldownSec`). */
  cooldownCapRate?: number;
  /** Whether final speed was adjusted by PoE 2 Crossbow reload cycle (`effReloadSec > 0`). */
  isCrossbowReloadAdjusted: boolean;
  /** Effective crossbow reload duration in seconds (only set when `effReloadSec > 0`). */
  crossbowReloadSec?: number;
  /** Effective bolts fired per reload cycle (only set when `effReloadSec > 0`). */
  crossbowEffBolts?: number;
  /** Replacement trigger rate mode when trigger cadence replaces ordinary self-cast/attack rate. */
  triggerKind?:
    | 'snipe'
    | 'global_trigger'
    | 'cws'
    | 'coc'
    | 'cwc'
    | 'spellslinger'
    | 'weapon_trigger'
    | 'poe2_meta'
    | 'hollow_focus'
    | 'hollow_resonance';
  /** Trigger source gem/mechanic label (English, localized in UI). */
  triggerLabel?: string;
  /** Localized trigger source labels (`zh-CN` / `zh-TW`) for formula notes. */
  triggerLabelZh?: string;
  triggerLabelZhTw?: string;
  /** Trigger rate (CoC / CwS / CwC / Spellslinger / Mjolner / Cospri / Snipe / PoE 2 Meta / Martial Artist bells), if triggered. */
  triggerRate?: number;
  /** Raw base cooldown in seconds, if any. */
  effCooldown?: number;
  /** Isolated meta-channel breakdown for PoE 2 Hollow Form channel DPS. */
  hollowFormMeta?: HollowFormSpeedBreakdownMeta;
  /** Explicit zero-speed reason so breakdown avoids unrelated modifiers or synthetic floors. */
  zeroSpeedReason?: string;
  /** Active skill English display name. */
  activeSkillName: string;
}

export interface SkillCadenceResult {
  speedExact: number;
  effCooldown: number | undefined;
  actionSpeedMult: number;
  hollowFormChannel: boolean;
  sustainedFocus: boolean;
  sustainedResonance: boolean;
  baseSkillCooldown: number;
  isTrapSkill: boolean;
  isMineSkill: boolean;
  triggerRate: number | undefined;
  triggerRateCap?: number;
  speedBreakdownMeta: SpeedBreakdownMeta;
}
export function computeSkillCadence(input: SkillCadenceInput): SkillCadenceResult {
  const {
    effectiveSkillTypeSet, activeDef, isNonWeaponAttack, build,
    isUnarmedConcoction, forceMainHand, mainWeaponStats, isDualWield,
    offWeaponStats, skillDb, flags, kwFlags,
    weaponStats, activeSkillData, offHandAttackTimeMs, isShieldOffHandAttack,
    usePartOverride, resolvedPartStats, activeWeapons, offSlotLabel,
    isAttack, expandPoe2LocalRunes, mainSlotLabel, compatibleSupportNames,
    postUniqueRes, specialSkillDmg, activeNameLower, proxyKwFlags,
    mainGroup, linkedSnipe, linkedSnipeStages, activeCandidates,
    computeGroupOffence, baseBuses, _defence, uniqueGearResult,
    activePowerCharges, squireBridgedSupports, preUniqueRes, triggerAttackDef,
    groupEnemyDb, weaponBaseCrit, enemyCritBonus,
    poe2MetaResolution, supportCandidates, socketedRules, groupMinionDb,
    weaponModFlags, activeLevel, hollowBellInput,
  } = input;
  const isTrapSkill =
    (build.game === 'poe2' && (effectiveSkillTypeSet.has('throwstrap') || effectiveSkillTypeSet.has('triggeredbytrap'))) ||
    effectiveSkillTypeSet.has('trap') ||
    effectiveSkillTypeSet.has('trapped') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'trap');
  const isMineSkill =
    effectiveSkillTypeSet.has('mine') ||
    effectiveSkillTypeSet.has('remotemined') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'mine');
  const rawAdditionalAttackTime = isAttack
    ? Number(activeSkillData?.additionalAttackTime ?? activeDef.skillData?.additionalAttackTime ?? 0)
    : 0;
  const hasAdditionalAttackTime = rawAdditionalAttackTime > 0 && !activeSkillData?.castTimeOverridesAttackTime;
  const weaponBaseAps =
    isNonWeaponAttack ? 1 / Math.max(0.001, activeDef.castTime ?? 1)
      : forceMainHand && mainWeaponStats
        ? mainWeaponStats.attacksPerSecond
      : build.game === 'poe1' && isDualWield && offWeaponStats && skillDb.flag('UseOffhandAttackSpeed', flags, kwFlags)
        ? offWeaponStats.attacksPerSecond
      : isDualWield && mainWeaponStats && offWeaponStats
        // Added base time is applied per hand before upstream's harmonic speed combination,
        // for both alternating and double hits. Preserve legacy cadence without added time.
        ? build.game === 'poe2' && activeSkillData?.doubleHitsWhenDualWielding && !hasAdditionalAttackTime
          ? (mainWeaponStats.attacksPerSecond + offWeaponStats.attacksPerSecond) / 2
          : 2 / (1 / Math.max(0.1, mainWeaponStats.attacksPerSecond) + 1 / Math.max(0.1, offWeaponStats.attacksPerSecond))
        : (weaponStats?.attacksPerSecond ?? (build.game === 'poe2' ? 1.65 : 1.2));
  const rawFixedAttackTime = activeSkillData?.attackTime ?? activeDef.skillData?.attackTime;
  const skillFixedAttackTimeMs =
    offHandAttackTimeMs ??
    ((build.game !== 'poe2' || isShieldOffHandAttack || isUnarmedConcoction) && typeof rawFixedAttackTime === 'number' && rawFixedAttackTime > 0
      ? rawFixedAttackTime
      : undefined);
  const isDualWieldMaceStrike = build.game === 'poe2' && activeDef.id === 'poe2_playerdefault1hmace' && isDualWield;
  const sdataAtkSpeedMult =
    (activeDef.attackSpeedMultiplier === undefined || (isDualWieldMaceStrike && activeDef.attackSpeedMultiplier === 1)) &&
    typeof activeSkillData?.attackSpeedMultiplier === 'number'
      ? Math.max(0.05, 1 + activeSkillData.attackSpeedMultiplier / 100)
      : undefined;
  const explicitAtkSpeedMult =
    (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
    (isDualWieldMaceStrike && activeDef.attackSpeedMultiplier === 1 ? sdataAtkSpeedMult : undefined) ??
    activeDef.attackSpeedMultiplier ??
    sdataAtkSpeedMult;
  // The compact loader supplies a neutral 1.0 even when the gem has no explicit ASM.
  const gemAtkSpeedMult = isDualWieldMaceStrike &&
    (explicitAtkSpeedMult === undefined || explicitAtkSpeedMult === 1) && activeSkillData?.attackSpeedMultiplier === undefined
    ? 1.3
    : explicitAtkSpeedMult ?? 1;
  // The skill's own final is additive with the gem multiplier, before scaling
  // both weapon time and additional attack time. Support MORE stays separate.
  const resolvedAtkSpeedMult = build.game === 'poe2'
    ? Math.max(0.05, gemAtkSpeedMult + Number(activeSkillData?.attackSpeedFinal ?? 0) / 100)
    : gemAtkSpeedMult;
  const additionalAttackTimeScaled = hasAdditionalAttackTime
    ? rawAdditionalAttackTime / Math.max(0.05, resolvedAtkSpeedMult)
    : 0;
  // Only the repeats are discounted. The original attack is already in Hit DPS.
  if (
    build.game === 'poe2' &&
    effectiveSkillTypeSet.has('barrageable') &&
    !activeSkillData?.fakeHit && !activeSkillData?.noDirectHit &&
    !skillDb.flag(['OneShotProj', 'NoAdditionalProjectiles', 'TriggeredBySnipe'], flags, kwFlags)
  ) {
    let barrageGemQual: number | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled || (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet))) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (gd && gd.id === 'poe2_barrage') {
          barrageGemQual = gm.quality ?? 0;
          break;
        }
      }
      if (barrageGemQual !== undefined) break;
    }
    if (barrageGemQual !== undefined) {
      const removableFrenzy = skillDb.flag('CannotConsumeCharges', flags, kwFlags)
        ? 0
        : (skillDb.getEvalContext().multipliers.RemovableFrenzyCharge ?? 0);
      const barrageRepeats = 2 + Math.max(0, removableFrenzy);
      const repeatDamagePct = 50 + Math.trunc(Math.max(0, barrageGemQual) * 0.25);
      const dpsMulti = barrageRepeats * repeatDamagePct;
      if (dpsMulti > 0) {
        skillDb.addMod({
          name: 'DPS',
          type: 'MORE',
          value: dpsMulti,
          flags: 0,
          keywordFlags: 0,
          source: 'Barrage Repeats',
        });
      }
    }
  }

  // PoE 2 Hazards `Chance To Rearm` (`CalcOffence.lua:1647-1650`) & `GrenadeActivateTwice` (`CalcOffence.lua:1281-1284`)
  if (build.game === 'poe2' && skillDb.flag('CanCreateHazards', flags, kwFlags)) {
    const rearmChance = skillDb.sum('BASE', 'HazardRearmChance', flags, kwFlags);
    if (rearmChance > 0) {
      skillDb.addMod({
        name: 'DPS',
        type: 'MORE',
        value: rearmChance,
        flags: 0,
        keywordFlags: 0,
        source: 'Chance To Rearm',
      });
    }
  }
  if (
    build.game === 'poe2' &&
    (effectiveSkillTypeSet.has('grenade') || activeDef.tags.some((t) => t.toLowerCase() === 'grenade'))
  ) {
    const grenadeTwice = Math.min(100, Math.max(0, skillDb.sum('BASE', 'GrenadeActivateTwice', flags, kwFlags)));
    if (grenadeTwice > 0) {
      skillDb.addMod({
        name: 'DPS',
        type: 'MORE',
        value: grenadeTwice,
        flags: 0,
        keywordFlags: 0,
        source: 'Repeating Explosives',
      });
    }
  }
  // PoE 2 Dance with Death (`25% more Skill Speed while Off Hand is empty and using a 1H Martial Weapon`)
  if (
    build.game === 'poe2' &&
    !activeWeapons.off &&
    !build.equipped[offSlotLabel] &&
    mainWeaponStats &&
    !mainWeaponStats.twoHanded &&
    mainWeaponStats.weaponType !== 'Wand' &&
    (mainWeaponStats.weaponType as string) !== 'Sceptre' &&
    !/sceptre/i.test(activeWeapons.main?.baseName ?? '')
  ) {
    const dwdMore = skillDb.sum('BASE', 'DanceWithDeathSkillSpeedMore', flags, kwFlags);
    if (dwdMore > 0) {
      skillDb.addMod({
        name: 'Speed',
        type: 'MORE',
        value: dwdMore,
        flags: 0,
        keywordFlags: 0,
        source: 'Dance with Death',
      });
    }
  }

  // PoE 1 sustained Unleash: seals recover independently of cast speed, including
  // Spell Echo's speed bonus. The original cast has a 10% additional time penalty.
  if (build.game === 'poe1' && !isAttack && effectiveSkillTypeSet.has('canrapidfire') &&
    skillDb.flag('HasSeals', flags, kwFlags) && !skillDb.flag('NoRepeatBonuses', flags, kwFlags) &&
    !activeSkillData?.hitTimeOverride && !skillDb.flag('UseMaxUnleash', flags, kwFlags)) {
    const sealFrequency = skillDb.sum('BASE', 'SealGainFrequency', flags, kwFlags);
    const sealGainMod = Math.max(0, 1 + skillDb.sum('INC', ['SealGainFrequency', 'UnleashSealGainFrequency'], flags, kwFlags) / 100) *
      skillDb.more('SealGainFrequency', flags, kwFlags);
    const sealRepeatMod = Math.max(0, 1 + skillDb.sum('INC', 'SealRepeatPenalty', flags, kwFlags) / 100) *
      skillDb.more('SealRepeatPenalty', flags, kwFlags);
    const castSpeedMod = Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const actionSpeed = calcActionSpeedMod(skillDb, build.game, flags, kwFlags);
    if (sealFrequency > 0 && actionSpeed > 0) {
      const extraHits = sealGainMod / sealFrequency * (activeDef.castTime ?? 0.75) /
        (1.1 * castSpeedMod * actionSpeed) * sealRepeatMod;
      skillDb.addMod({ name: 'DPS', type: 'MORE', value: extraHits * 100,
        flags: 0, keywordFlags: 0, source: 'Unleash seal recovery' });
    }
  }

  // PoE 2 Unleash Seals (`HasSeals` + `DamageSeal`, `CalcOffence.lua:1291-1313`)
  if (
    build.game === 'poe2' &&
    !isAttack &&
    skillDb.flag('HasSeals', flags, kwFlags) &&
    skillDb.flag('DamageSeal', flags, kwFlags) &&
    !skillDb.flag('NoRepeatBonuses', flags, kwFlags) &&
    !(typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0)
  ) {
    const rawCastTime = activeDef.castTime ?? 0.75;
    const rawCastSpdMult =
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const totalCastSpd = rawCastTime > 0 ? (1 / rawCastTime) * rawCastSpdMult : 0;
    const sealFreqBase = skillDb.sum('BASE', 'SealGainFrequency', flags, kwFlags);
    const sealFreqMod =
      Math.max(0.05, 1 + skillDb.sum('INC', 'SealGainFrequency', flags, kwFlags) / 100) *
      skillDb.more('SealGainFrequency', flags, kwFlags);
    const sealCooldown = (rawCastTime * sealFreqBase) / sealFreqMod / 100;
    const sealRepeatMult =
      Math.max(0, 1 + skillDb.sum('INC', 'SealRepeatPenalty', flags, kwFlags) / 100) *
      skillDb.more('SealRepeatPenalty', flags, kwFlags);
    if (sealCooldown > 0 && totalCastSpd > 0) {
      const unleashDpsMore =
        Math.round(((1 / sealCooldown / (totalCastSpd * 1.1)) * sealRepeatMult) * 10000) / 100;
      if (unleashDpsMore > 0) {
        skillDb.addMod({
          name: 'DPS',
          type: 'MORE',
          value: unleashDpsMore,
          flags: 0,
          keywordFlags: 0,
          source: 'Unleash',
        });
      }
    }
  }

  const flatBaseSpeedTime = skillDb.sum('BASE', 'Speed', flags, kwFlags);
  let baseTimeSec: number;
  let baseSpeedKind: SpeedBreakdownMeta['baseSpeedKind'] = 'spell';
  let rawBaseSpeed = 0;
  let appliedAtkSpeedMult = 1;
  let castOverrideLocalWeaponSpeedInc = 0;
  if (isMineSkill) {
    baseTimeSec = 0.3;
    baseSpeedKind = 'mine';
    rawBaseSpeed = 1 / 0.3;
  } else if (isTrapSkill && !(build.game === 'poe2' && isAttack)) {
    baseTimeSec = 0.6;
    baseSpeedKind = 'trap';
    rawBaseSpeed = 1 / 0.6;
  } else if (isAttack) {
    if (build.game === 'poe2' && Boolean(activeSkillData?.castTimeOverridesAttackTime)) {
      let localWepSpdInc = 0;
      const override = activeSkillData?.castTimeOverride;
      const hasOverride = typeof override === 'number' && override > 0;
      if (!hasOverride && activeWeapons.main) {
        const expMain = expandPoe2LocalRunes
          ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
          : activeWeapons.main;
        for (const rl of [...expMain.implicits, ...expMain.explicits]) {
          const cl = rl.replace(/^\{[^}]*\}/g, '').trim();
          const mSpd = cl.match(/^(\d+)% (increased|reduced) Attack Speed$/i);
          if (mSpd) {
            localWepSpdInc += (mSpd[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mSpd[1]);
          }
        }
      }
      const rawCastTimeSec = hasOverride ? override : Math.max(0.001, activeDef.castTime ?? 1);
      baseTimeSec = rawCastTimeSec / Math.max(0.1, 1 + localWepSpdInc / 100);
      baseSpeedKind = 'cast_override';
      rawBaseSpeed = 1 / rawCastTimeSec;
      castOverrideLocalWeaponSpeedInc = localWepSpdInc;
    } else if (skillFixedAttackTimeMs !== undefined) {
      baseTimeSec = skillFixedAttackTimeMs / 1000 / Math.max(0.05, resolvedAtkSpeedMult) + additionalAttackTimeScaled + flatBaseSpeedTime;
      baseSpeedKind = 'fixed_attack';
      rawBaseSpeed = 1000 / skillFixedAttackTimeMs;
      appliedAtkSpeedMult = resolvedAtkSpeedMult;
    } else {
      // (weapon attack time + additional attack time) / skill speed multiplier,
      // then BASE Speed. INC/MORE Speed scales this entire base time below.
      baseTimeSec = 1 / Math.max(0.05, weaponBaseAps * resolvedAtkSpeedMult) + additionalAttackTimeScaled + flatBaseSpeedTime;
      baseSpeedKind = isNonWeaponAttack
        ? 'non_weapon_attack'
        : (build.game === 'poe2' && isUnarmedConcoction) || (!weaponStats && !mainWeaponStats)
          ? 'unarmed'
          : isDualWield &&
              mainWeaponStats &&
              offWeaponStats &&
              !forceMainHand &&
              !(build.game === 'poe1' && skillDb.flag('UseOffhandAttackSpeed', flags, kwFlags))
            ? 'dual_wield'
            : 'weapon';
      rawBaseSpeed = weaponBaseAps;
      appliedAtkSpeedMult = resolvedAtkSpeedMult;
    }
  } else {
    baseTimeSec = (activeDef.castTime ?? 0.75) + flatBaseSpeedTime;
    baseSpeedKind = 'spell';
    rawBaseSpeed = 1 / Math.max(0.001, activeDef.castTime ?? 0.75);
  }
  const effectiveBaseSpeed = baseTimeSec > 0 ? 1 / baseTimeSec : 0;
  const hasMultistrikeSup =
    compatibleSupportNames.has('multistrike') ||
    compatibleSupportNames.has('awakened multistrike') ||
    compatibleSupportNames.has('greater multistrike');
  // Placement is a player cast. Attack and spell-totem-specific speed only
  // affect the separate UsedByTotem grant; generic Cast/Skill Speed still applies.
  const { main: activeMainSlot, off: activeOffSlot } = getWeaponSlotsForSet(build.activeWeaponSet);
  const placingTotem = build.game === 'poe2' && effectiveSkillTypeSet.has('summonstotem') &&
    !isAttack && !effectiveSkillTypeSet.has('hit');
  const baseSpeedQueryFlags = placingTotem ? (effectiveSkillTypeSet.has('spell') ? ModFlag.Spell | ModFlag.Cast : ModFlag.Spell) :
    isAttack && hasMultistrikeSup && (activeDef.modFlags & ModFlag.Melee) !== 0
      ? flags | ModFlag.Melee
      : flags;
  const speedQueryFlags =
    isAttack && skillDb.flag('CastSpeedAppliesToAttackSpeed', flags, kwFlags)
      ? baseSpeedQueryFlags | ModFlag.Cast | ModFlag.Spell
      : baseSpeedQueryFlags;
  if (build.game === 'poe1' && isAttack && postUniqueRes?.perseveranceGrantedOnslaught) {
    const suppliedOnslaught = skillDb.calcStat('Speed', speedQueryFlags, kwFlags).sources
      .filter((source) => source.type === 'INC' && /perseverance.*onslaught/i.test(source.source))
      .reduce((sum, source) => sum + Number(source.value), 0);
    if (suppliedOnslaught > 0) {
      const scaledOnslaught = Math.floor(20 * Math.max(0,
        1 + skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf'], flags, kwFlags) / 100));
      skillDb.addMod({ name: 'Speed', type: 'INC', value: scaledOnslaught - suppliedOnslaught,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Onslaught effect' });
    }
  }
  if (build.game === 'poe1' &&
      (skillDb.flag('OnslaughtFromRecentSkill', speedQueryFlags, kwFlags) ||
        skillDb.flag('Onslaught', speedQueryFlags, kwFlags)) &&
      !skillDb.calcStat('Speed', speedQueryFlags, kwFlags).sources.some(source => /onslaught/i.test(source.source))) {
    const value = Math.floor(20 * Math.max(0,
      1 + skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']) / 100));
    // Separate attack and cast modifiers let Wilma inherit both increases.
    for (const flag of [ModFlag.Attack, ModFlag.Cast]) {
      skillDb.addMod({ name: 'Speed', type: 'INC', value, flags: flag,
        keywordFlags: 0, source: 'Onslaught' });
    }
  }
  const speedStatNames =
    build.game === 'poe1' && isMineSkill
      ? ['MineLayingSpeed']
      : build.game === 'poe1' && isTrapSkill
        ? ['TrapThrowingSpeed']
        : isMineSkill
          ? ['Speed', 'MineLayingSpeed']
          : isTrapSkill
            ? ['Speed', 'TrapThrowingSpeed']
            : ['Speed'];
  const speedInc =
    (build.game === 'poe1' && isMineSkill
      ? skillDb.sum('INC', 'MineLayingSpeed', speedQueryFlags, kwFlags)
      : build.game === 'poe1' && isTrapSkill
        ? skillDb.sum('INC', 'TrapThrowingSpeed', speedQueryFlags, kwFlags)
        : skillDb.sum('INC', 'Speed', speedQueryFlags, kwFlags) +
          (isMineSkill ? skillDb.sum('INC', 'MineLayingSpeed', speedQueryFlags, kwFlags) : 0) +
          (isTrapSkill ? skillDb.sum('INC', 'TrapThrowingSpeed', speedQueryFlags, kwFlags) : 0)) +
    specialSkillDmg.hitRateIncPct;
  // Only strikes after the first use the faster attack time. The charge/flame
  // multipliers have already been applied by the skill's tagged modifiers.
  const flameStrikes = build.game === 'poe2'
    ? skillDb.sum('BASE', 'AdditionalFlickersPerSacrificialFlame', flags, kwFlags) : 0;
  const isPoe2Flicker = build.game === 'poe2' &&
    (activeNameLower === 'flicker strike' || activeSkillData?.baseFlickers !== undefined || flameStrikes > 0);
  let flickerSeqSpeedMult = 1;
  if (isPoe2Flicker) {
    const additional = activeNameLower === 'flicker strike'
      ? skillDb.sum('BASE', 'AdditionalFlickersPerPowerCharge', flags, kwFlags)
      : Number(activeSkillData?.baseFlickers ?? 1) - 1 + flameStrikes;
    const repeatSpeed = 1 + Number(activeSkillData?.flickerMoreSpeed ?? 185) / 100;
    if (additional > 0 && repeatSpeed > 0) {
      flickerSeqSpeedMult = (1 + additional) / (1 + additional / repeatSpeed);
    }
  }
  // Wilma redirects increases/reductions, not more/less cast-speed multipliers.
  const speedMoreQueryFlags = build.game === 'poe1' ? baseSpeedQueryFlags : speedQueryFlags;
  const skillTimeDiv = isAttack
    ? Math.max(0.1, skillDb.more('SkillAttackTime', speedQueryFlags, kwFlags))
    : 1;
  const speedMore =
    (build.game === 'poe1' && isMineSkill
      ? skillDb.more('MineLayingSpeed', speedQueryFlags, kwFlags)
      : build.game === 'poe1' && isTrapSkill
        ? skillDb.more('TrapThrowingSpeed', speedQueryFlags, kwFlags)
        : (skillDb.more('Speed', speedMoreQueryFlags, kwFlags) / skillTimeDiv) *
          (isMineSkill ? skillDb.more('MineLayingSpeed', speedQueryFlags, kwFlags) : 1) *
          (isTrapSkill ? skillDb.more('TrapThrowingSpeed', speedQueryFlags, kwFlags) : 1)) *
    (isPoe2Flicker ? flickerSeqSpeedMult : specialSkillDmg.hitRateMoreMult);
  const combinedSpeedMult =
    build.game === 'poe2' && !isPoe2Flicker
      ? Math.round(Math.max(0.05, 1 + speedInc / 100) * speedMore * 100) / 100
      : Math.max(0.05, 1 + speedInc / 100) * speedMore;
  const extraTotalAttackTime = isAttack ? Math.max(0, skillDb.sum('BASE', 'TotalAttackTime', flags, kwFlags)) : 0;
  const extraTotalCastTime = !isAttack ? Math.max(0, skillDb.sum('BASE', 'TotalCastTime', flags, kwFlags)) : 0;
  let totalUseTimeSec =
    baseTimeSec > 0 && combinedSpeedMult > 0
      ? baseTimeSec / combinedSpeedMult + extraTotalAttackTime + extraTotalCastTime
      : 0;
  let dualWieldPerHand: DualWieldPerHandSpeedMeta | undefined;
  if (
    build.game === 'poe1' &&
    isAttack &&
    !isMineSkill &&
    !isTrapSkill &&
    !isNonWeaponAttack &&
    skillFixedAttackTimeMs === undefined &&
    isDualWield &&
    mainWeaponStats &&
    offWeaponStats &&
    !forceMainHand &&
    !skillDb.flag('UseOffhandAttackSpeed', flags, kwFlags)
  ) {
    const conds = skillDb.getEvalContext().conditions;
    const prevMain = Boolean(conds.MainHandAttack);
    const prevOff = Boolean(conds.OffHandAttack);
    skillDb.setCondition('MainHandAttack', false);
    skillDb.setCondition('OffHandAttack', false);
    const neutralEval = skillDb.calcStat('Speed', speedQueryFlags, kwFlags);
    const neutralInc = neutralEval.incPct;
    skillDb.setCondition('MainHandAttack', true);
    const mhEval = skillDb.calcStat(['Speed', 'MainHandSpeed'], speedQueryFlags, kwFlags);
    const mhDeltaInc = mhEval.incPct - neutralInc;
    skillDb.setCondition('MainHandAttack', false);
    skillDb.setCondition('OffHandAttack', true);
    const ohEval = skillDb.calcStat(['Speed', 'OffHandSpeed'], speedQueryFlags, kwFlags);
    const ohDeltaInc = ohEval.incPct - neutralInc;
    skillDb.setCondition('MainHandAttack', prevMain);
    skillDb.setCondition('OffHandAttack', prevOff);
    if (mhDeltaInc !== 0 || ohDeltaInc !== 0) {
      const mhMult = Math.max(0.05, 1 + (speedInc + mhDeltaInc) / 100) * speedMore;
      const ohMult = Math.max(0.05, 1 + (speedInc + ohDeltaInc) / 100) * speedMore;
      const mhBaseTime = 1 / Math.max(0.05, mainWeaponStats.attacksPerSecond * resolvedAtkSpeedMult) + additionalAttackTimeScaled + flatBaseSpeedTime;
      const ohBaseTime = 1 / Math.max(0.05, offWeaponStats.attacksPerSecond * resolvedAtkSpeedMult) + additionalAttackTimeScaled + flatBaseSpeedTime;
      totalUseTimeSec = (mhBaseTime / mhMult + ohBaseTime / ohMult) / 2 + extraTotalAttackTime;
      const diffIncSources = (
        handSources: Array<{ source: string; type: string; value: number | string }>,
        baseSources: Array<{ source: string; type: string; value: number | string }>,
      ): SpeedSourceEntry[] => {
        const baseCounts = new Map<string, number>();
        for (const s of baseSources) {
          if (s.type !== 'INC' || typeof s.value !== 'number') continue;
          const k = `${s.source}\0${s.value}`;
          baseCounts.set(k, (baseCounts.get(k) ?? 0) + 1);
        }
        const out: SpeedSourceEntry[] = [];
        for (const s of handSources) {
          if (s.type !== 'INC' || typeof s.value !== 'number') continue;
          const k = `${s.source}\0${s.value}`;
          const left = baseCounts.get(k) ?? 0;
          if (left > 0) {
            baseCounts.set(k, left - 1);
          } else {
            out.push({ source: s.source, value: s.value });
          }
        }
        return out;
      };
      dualWieldPerHand = {
        mhAps: mainWeaponStats.attacksPerSecond,
        ohAps: offWeaponStats.attacksPerSecond,
        mhInc: speedInc + mhDeltaInc,
        ohInc: speedInc + ohDeltaInc,
        mhDeltaInc,
        ohDeltaInc,
        mhOnlySources: diffIncSources(mhEval.sources, neutralEval.sources),
        ohOnlySources: diffIncSources(ohEval.sources, neutralEval.sources),
      };
    }
  }
  // Action Speed (Boots Eldritch implicit + Tailwind + Trickster One Step Ahead 108% floor; PoB1 CalcOffence.lua)
  // Also evaluate conditional Tailwind (e.g. Hunter boots "You have Tailwind if you have dealt a Critical Strike Recently")
  // if it became active once skillDb's combat CritRecently condition is populated.
  if (
    build.game === 'poe1' &&
    skillDb.flag('Condition:Tailwind', flags, kwFlags) &&
    !skillDb.calcStat('ActionSpeed', flags, kwFlags).sources.some((s: { type: string; source: string; sourceId?: string }) =>
      s.type === 'INC' && (s.sourceId === undefined ? /^Tailwind(?: \(|$)/.test(s.source) : s.sourceId === 'mech:poe1.tailwind'))
  ) {
    const twEff = skillDb.sum('INC', 'TailwindEffect', flags, kwFlags);
    const twVal = Math.floor(8 * Math.max(0, 1 + twEff / 100) + 1e-9);
    if (twVal > 0) {
      skillDb.addMod({ name: 'ActionSpeed', type: 'INC', value: twVal, flags: 0, keywordFlags: 0, source: 'Tailwind', sourceId: 'mech:poe1.tailwind' });
    }
  }
  const isTotemActionSpeed = build.game === 'poe1' && (proxyKwFlags & KeywordFlag.Totem) !== 0;
  const actionSpeedMult = isTotemActionSpeed
    ? Math.max(0.01, 1 + skillDb.sum('INC', 'TotemActionSpeed') / 100)
    : calcActionSpeedMod(skillDb, build.game, flags, kwFlags);
  let speedExact = totalUseTimeSec > 0 ? (1 / totalUseTimeSec) * actionSpeedMult : 0;
  let zeroSpeedReason: SpeedBreakdownMeta['zeroSpeedReason'];
  if (build.game === 'poe2' && !activeDef.castTime && effectiveSkillTypeSet.has('noattackorcasttime')) {
    speedExact = 0;
    zeroSpeedReason = 'no_use_time';
  } else if (baseTimeSec > 0 && combinedSpeedMult <= 0) {
    speedExact = 0;
    zeroSpeedReason = 'zero_speed_modifier';
  } else if (actionSpeedMult <= 0 && totalUseTimeSec > 0) {
    speedExact = 0;
    zeroSpeedReason = 'zero_action_speed';
  } else if (speedExact <= 0) {
    zeroSpeedReason = 'no_use_time';
  }
  // PoE 1 MineThrowCount (Minefield +4 -> 5 / 1.4 = 3.571x effective mines/sec; PoB1 CalcOffence.lua:1365-1377)
  let mineThrowCount = 1;
  let mineThrowRateMult = 1;
  if (isMineSkill && speedExact > 0) {
    mineThrowCount = Math.max(1, 1 + skillDb.sum('BASE', 'MineThrowCount', flags, kwFlags));
    if (mineThrowCount > 1) {
      mineThrowRateMult = mineThrowCount / (1 + (mineThrowCount - 1) * 0.1);
      speedExact = speedExact * mineThrowRateMult;
    }
  }
  let supportAddedCooldown = 0;
  if (build.game === 'poe2') {
    for (const gm of mainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe2', gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (/^poe2_supportmeta/i.test(gd.id)) continue;
      const supCd =
        gd.cooldown ??
        (typeof gd.skillData?.cooldown === 'number' && gd.skillData.cooldown > 0
          ? gd.skillData.cooldown
          : 0);
      if (supCd > 0) supportAddedCooldown += supCd;
    }
  }
  const baseSkillCooldown =
    (activeDef.cooldown ??
      (typeof activeSkillData?.cooldown === 'number' && activeSkillData.cooldown > 0
        ? activeSkillData.cooldown
        : 0)) +
    (build.game === 'poe2' && !activeSkillData?.showAverage
      ? Math.max(0, skillDb.sum('BASE', 'CooldownRecovery', flags, kwFlags))
      : 0);
  const temporalisCooldown =
    build.game === 'poe2' && baseSkillCooldown > 0
      ? skillDb.sum('BASE', 'CooldownRecoveryFromTemporalis', flags, kwFlags)
      : 0;
  const rawEffCooldown =
    baseSkillCooldown +
    supportAddedCooldown +
    temporalisCooldown +
    Math.max(0, skillDb.sum('BASE', 'CooldownTime', flags, kwFlags));
  const effCooldown = activeDef.skillData?.livingBolt ? undefined :
    temporalisCooldown !== 0 && baseSkillCooldown > 0
      ? Math.max(0.1, rawEffCooldown)
      : rawEffCooldown > 0
        ? rawEffCooldown
        : undefined;
  let isCooldownCapped = false;
  let effectiveCooldownSec: number | undefined;
  let cooldownRepeats: number | undefined;
  let cooldownCapRate: number | undefined;
  // PoE 2 traps with `showAverage` (e.g. Cluster Trap) report Trap Throwing Speed rather than
  // capping Speed to `1 / effectiveCooldown` (matching PoB2 CalcOffence.lua:1892-1905).
  const skipPoe2AverageTrapCooldownCap =
    build.game === 'poe2' && isTrapSkill && (Boolean(activeSkillData?.showAverage) ||
      // The cooldown belongs to the throw, not its separately granted attack.
      (effectiveSkillTypeSet.has('throwstrap') && (activeDef.grants?.length ?? 0) > 1 &&
        !activeSkillData?.noDirectHit && isAttack));
  // ConfigOptions.lua enables these charge bypasses by default, independently of
  // the configured number of charges currently affecting the player's stats.
  const bypassOption = build.game !== 'poe1' ? undefined :
    activeDef.id === 'poe1_consecratedpathaltx' ? 'ConcPathBypassCD' :
    activeDef.id === 'poe1_flickerstrikealtx' ? 'FlickerStrikeBypassCD' :
    activeDef.id === 'poe1_vigilantstrike' ? 'VigilantStrikeBypassCD' : undefined;
  const bypassChargeCooldown = bypassOption && build.config.rawInputs?.[bypassOption] !== false;
  const cooldownDoesNotLimitSkillSpeed = skillDb.flag('CooldownDoesNotLimitSkillSpeed', flags, kwFlags);
  if (
    effCooldown &&
    effCooldown > 0 &&
    !specialSkillDmg.bypassCooldown && !bypassChargeCooldown &&
    !skipPoe2AverageTrapCooldownCap &&
    !cooldownDoesNotLimitSkillSpeed
  ) {
    // Payload reduces cooldown recovery. Negative increases lengthen the
    // cooldown, subject to the same denominator floor as positive increases.
    const recoveryInc = skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags);
    const cdr = build.game === 'poe2' ? recoveryInc : Math.max(0, recoveryInc);
    const cdRepeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
    const cdrMore = Math.max(0.01, skillDb.more('CooldownRecovery', flags, kwFlags));
    let rawCooldownTime = rawEffCooldown / Math.max(0.01, (1 + cdr / 100) * cdrMore);
    if (build.game === 'poe2' && baseSkillCooldown > 0 && temporalisCooldown !== 0) {
      rawCooldownTime = Math.max(0.1, rawCooldownTime);
    }
    const cooldownTime = (build.game === 'poe1' || (build.game === 'poe2' &&
      !/^0[._]/.test(build.tree.treeVersion) && (effectiveSkillTypeSet.has('createsfissure') || effectiveSkillTypeSet.has('warcry')))) &&
      ((build.game === 'poe1' && isTrapSkill) || Number(activeSkillData?.storedUses ?? 1) <= 1)
      ? Math.ceil(rawCooldownTime / 0.033 - 1e-9) * 0.033 : rawCooldownTime;
    const cdRate = cdRepeats / cooldownTime;
    const isPoe2InbuiltCritTrigger =
      build.game === 'poe2' &&
      activeDef.id === 'poe2_uniquebreachlightningbolt' &&
      Boolean(activeSkillData?.triggerOnCrit) &&
      temporalisCooldown !== 0;
    if (isPoe2InbuiltCritTrigger) {
      isCooldownCapped = true;
      effectiveCooldownSec = cooldownTime;
      cooldownRepeats = cdRepeats;
      cooldownCapRate = cdRate;
      speedExact = cdRate;
    } else if (cdRate < speedExact) {
      isCooldownCapped = true;
      effectiveCooldownSec = cooldownTime;
      cooldownRepeats = cdRepeats;
      cooldownCapRate = cdRate;
      speedExact = cdRate;
    }
  }
  let triggerRate: number | undefined;
  let triggerRateCap: number | undefined;
  let triggerKind: SpeedBreakdownMeta['triggerKind'];
  let triggerLabel: string | undefined;
  let triggerLabelZh: string | undefined;
  let triggerLabelZhTw: string | undefined;

  const solved = groupActivation(baseBuses.activation, mainGroup.id, mainGroup.mainActiveSkillIndex);
  const clock = solved?.cadence.kind === 'trigger' ? solved.cadence.clock : undefined;
  const globalTrigger = build.game === 'poe1' && !isAttack && !isMineSkill && !isTrapSkill &&
    !effectiveSkillTypeSet.has('totem') && [
      'poe1_supportautomation', 'poe1_supportcastwhendamagetaken', 'poe1_supportcastonwardbreak',
      'poe1_supporttriggerspellfromhelmet', 'poe1_supporttriggerelementalspellonblock',
      'poe1_supportuniquevirulencespellscastonblock',
    ].find(id => input.supportEffectiveLevels?.has(id));
  if (clock && solved?.cadence.kind === 'trigger') {
    speedExact = solved.cadence.triggerHz;
    triggerRate = Math.round(speedExact * 100) / 100;
    triggerKind = clock;
    // Keep the localized trigger-rate row even when the clock resolves to zero.
    zeroSpeedReason = undefined;
    const awakened = compatibleSupportNames.has('awakened cast while channelling');
    [triggerLabel, triggerLabelZh, triggerLabelZhTw] = clock === 'coc'
      ? ['Cast on Critical Strike', '暴击时施放', '暴擊時施放']
      : clock === 'spellslinger' ? ['Spellslinger', '法术节魔', '法術節魔']
      : awakened ? ['Awakened Cast While Channelling', '吟唱时施放（强辅）', '引導時施放（覺醒）']
      : ['Cast while Channelling', '吟唱时施放', '引導時施放'];
  } else if (build.game === 'poe2' && activeDef.skillData?.livingBolt) {
    // Once created, the proxy uses its own action time, independently of the summon cooldown.
    speedExact = 1 / Number(activeDef.skillData.timeOverride);
  } else if (build.game === 'poe2' && activeDef.skillData?.fromSupport) {
    const lookup = (id: string) => getGemById('poe2', id);
    const candidates = enumerateGroupActiveSkills('poe2', mainGroup, lookup);
    const selected = candidates[Math.max(0, (mainGroup.mainActiveSkillIndex ?? 1) - 1)];
    const supportInstance = mainGroup.gems.find(inst => inst.instanceId === selected?.supportInstanceId);
    const support = supportInstance && lookup(supportInstance.gemId);
    let rate = 0;
    const canTriggerAtCurrentMana = !activeDef.skillData.requiresFullMana ||
      Number(build.config.rawInputs?.currentManaPercentage ?? 100) >= 100;
    const condition = activeSkillData?.requiresEnemyCondition;
    const legacyConditions = build.config as Build['config'] & { enemyIgnited?: boolean; enemyFrozen?: boolean };
    const conditionMet = !condition || Boolean(
      groupEnemyDb.getEvalContext().conditions[String(condition)] ||
      build.config.rawInputs?.[`conditionEnemy${condition}`] ||
      (condition === 'Ignited' && legacyConditions.enemyIgnited) ||
      (condition === 'Frozen' && legacyConditions.enemyFrozen));
    const recovery = Math.max(0.01, (1 + skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) *
      skillDb.more('CooldownRecovery', flags, kwFlags));
    if (solved?.cadence.kind === 'trigger' && !activeSkillData?.doomBlastOnCurseRemoved && !activeSkillData?.frogOnCursedGround) {
      rate = solved.cadence.triggerHz;
      if (solved.reason) zeroSpeedReason = solved.reason;
    } else {
      // Direct kernel calls without an engine snapshot may consume native
      // producers only. Chained effects are solved by the activation graph.
      for (const [index, candidate] of candidates.entries()) {
        if (candidate.def.skillData?.fromSupport || !conditionMet || !canTriggerAtCurrentMana || !support ||
            (activeDef.supportContext === 'attack' && !(candidate.def.modFlags & ModFlag.Attack)) ||
            (activeDef.supportContext === 'spell' && !(candidate.def.modFlags & ModFlag.Spell)) ||
            (!activeDef.skillData.allowTriggered && (poe2MetaResolution?.isMetaGroup || candidate.def.skillTypes?.includes('Triggered'))) ||
            !candidate.supportedBy?.includes(supportInstance!.instanceId)) continue;
        const source = computeGroupOffence(build, baseBuses, _defence,
          { ...mainGroup, mainActiveSkillIndex: index + 1 }, uniqueGearResult,
          activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes, expandPoe2LocalRunes);
        if (!activeDef.skillData.allowTriggered && source.offence.triggerRate !== undefined) continue;
        const hitRate = activeDef.skillData.triggerOnUse
          ? source.triggerSourceRates?.useRate ?? source.offence.speed
          : source.triggerSourceRates?.hitRate ?? (source.offence.skillType === 'Attack'
            ? source.attackHitRate ?? 0 : source.offence.speed * source.offence.hitChance / 100);
        const sourceCritChance = source.triggerSourceRates?.critChance ?? source.offence.critChance;
        let sourceRate = hitRate * (activeDef.skillData.triggerOnCrit ? sourceCritChance / 100 : 1);
        if (activeDef.skillData.triggerOnCrit && effCooldown && effCooldown > 0 && hitRate > 0) {
          const effCd = roundPoe2Cooldown(effCooldown / recovery);
          const interval = 1 / hitRate;
          const hitsPerCooldown = Math.max(Math.ceil(effCd / interval - 1e-9), 1);
          const critFrac = sourceCritChance / 100;
          sourceRate = critFrac > 0 ? 1 / ((hitsPerCooldown - 1 + 1 / critFrac) * interval) : 0;
        }
        const chanceMult = activeDef.skillData.triggerChancePct === undefined
          ? 1 : Number(activeDef.skillData.triggerChancePct) / 100;
        rate = Math.max(rate, sourceRate * chanceMult);
      }
    }
    triggerRateCap = effCooldown ? 1 / roundPoe2Cooldown(effCooldown / recovery) : undefined;
    speedExact = Math.min(rate, triggerRateCap ?? Infinity);
    if (!conditionMet || solved?.reason === 'cycle' || solved?.reason === 'no_event') triggerRate = 0;
    if (rate > 0) {
      triggerRate = speedExact;
      triggerKind = 'poe2_meta';
      triggerLabel = support?.name.en;
      triggerLabelZh = support?.name.zh;
      triggerLabelZhTw = support?.name.zhTw;
      zeroSpeedReason = undefined;
    }
  } else if (linkedSnipe && linkedSnipeStages > 0) {
    const index = activeCandidates.indexOf(linkedSnipe);
    const source = computeGroupOffence(build, baseBuses, _defence,
      { ...mainGroup, mainActiveSkillIndex: index + 1 }, uniqueGearResult,
      activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes,
      expandPoe2LocalRunes).offence;
    speedExact = source.speed / Math.max(0.5, linkedSnipeStages - 0.5);
    triggerRate = Math.round(speedExact * 100) / 100;
    triggerKind = 'snipe';
    triggerLabel = 'Snipe';
    triggerLabelZh = '狙击';
    triggerLabelZhTw = '狙擊';
    zeroSpeedReason = undefined;
  } else if (globalTrigger) {
    const support = getGemById('poe1', globalTrigger)!;
    const data = resolveGemLevelEntry(support, input.supportEffectiveLevels!.get(globalTrigger)!)?.skillData;
    const cooldown = Math.max(effCooldown ?? 0, Number(data?.cooldown ?? support.skillData?.cooldown ?? 0));
    const timing = {
      cooldown,
      icdrPct: skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags),
      moreCdrMult: skillDb.more('CooldownRecovery', flags, kwFlags),
    };
    triggerRateCap = computeTriggeredSkillRate(timing).triggerCap;
    if (globalTrigger === 'poe1_supporttriggerspellfromhelmet') {
      // Focus only fires on activation. Its cooldown starts after its duration.
      const recovery = (1 + skillDb.sum('INC', 'FocusCooldownRecovery') / 100) * skillDb.more('FocusCooldownRecovery');
      speedExact = 1 / (4 + 8 / Math.max(0.01, recovery));
    } else if (globalTrigger.endsWith('onblock')) {
      const elemental = globalTrigger === 'poe1_supporttriggerelementalspellonblock';
      const spells = activeCandidates.filter(({ def }) => def.skillTypes?.includes('Triggerable') &&
        def.skillTypes.includes('Spell') && (!elemental || def.skillTypes.some(type => /^(Fire|Cold|Lightning)$/.test(type))));
      speedExact = computeTriggeredSkillRate({ ...timing, attackAps: triggerRateCap,
        simulateServerTicks: true, linkedTriggeredSkills: spells.length }).syncedTriggerRate!;
    } else {
      speedExact = triggerRateCap;
    }
    triggerRate = speedExact;
    triggerKind = 'global_trigger';
    triggerLabel = support.name.en;
    triggerLabelZh = support.name.zh;
    triggerLabelZhTw = support.name.zhTw;
    zeroSpeedReason = undefined;
  } else if (build.game === 'poe1' && !isAttack && compatibleSupportNames.has('cast when stunned')) {
    const cdr = skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags);
    speedExact = computeTriggeredSkillRate({ cooldown: 0.1, icdrPct: cdr,
      attackCritRate: Infinity }).triggerCap;
    triggerRate = Math.round(speedExact * 100) / 100;
    triggerKind = 'cws';
    triggerLabel = 'Cast when Stunned';
    triggerLabelZh = '晕眩时施放';
    triggerLabelZhTw = '暈眩時施放';
    zeroSpeedReason = undefined;
  } else if (!isAttack && skillDb.flag('CastOnCrit') && triggerAttackDef) {
    triggerKind = 'coc';
    triggerLabel = 'Cast on Critical Strike';
    triggerLabelZh = '暴击时施放';
    triggerLabelZhTw = '暴擊時施放';
    zeroSpeedReason = undefined;
    const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
    const atkFlags = triggerAttackDef.modFlags | ModFlag.Attack | ModFlag.Hit | weaponTypeToModFlags(weaponStats?.weaponType, weaponStats?.twoHanded);
    const atkKw = triggerAttackDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit;
    const trigSkillData = triggerAttackDef.skillData;
    const trigNameLower = triggerAttackDef.name.en.trim().toLowerCase();
    const rawTrigAtkSpdMult =
      triggerAttackDef.attackSpeedMultiplier ??
      (typeof trigSkillData?.attackSpeedMultiplier === 'number'
        ? Math.max(0.05, 1 + trigSkillData.attackSpeedMultiplier / 100)
        : 1);
    const trigAtkSpdMult =
      rawTrigAtkSpdMult === 1 && (trigNameLower === 'cyclone' || trigNameLower === 'vaal cyclone')
        ? 3
        : rawTrigAtkSpdMult;
    const trigStageSpeedMore =
      trigNameLower === 'cyclone of tumult'
        ? 1 + 0.25 * (skillDb.getEvalContext().multipliers.CycloneofTumultStage ?? 5)
        : 1;
    const atkBaseAps = weaponBaseAps * trigAtkSpdMult;
    // Include Attack-only supports (e.g. Faster Attacks socketed or granted by weapon "Supported by Level X Faster Attacks")
    // that were excluded from Spell skillDb when computing Cyclone / trigger attack APS.
    let extraTrigAtkSpeedInc = 0;
    const cocSlotItem = mainGroup.slot ? build.items[build.equipped[mainGroup.slot] ?? ''] : undefined;
    if (cocSlotItem) {
      for (const rawL of [...cocSlotItem.implicits, ...cocSlotItem.explicits]) {
        const cleanL = rawL.replace(/\{[^}]*\}/g, '').trim();
        const mFa = cleanL.match(/^Socketed Gems are Supported by Level (\d+) Faster Attacks$/i);
        if (mFa) {
          const faLv = Math.max(1, Math.min(30, Number(mFa[1])));
          extraTrigAtkSpeedInc += 25 + faLv - 1; // Faster Attacks: 25% at Lv1, +1% per level (44% at Lv20)
        }
      }
    }
    for (const gm of mainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe1', gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '') === 'faster attacks') {
        const faLv = Math.max(1, Math.min(30, gm.level));
        extraTrigAtkSpeedInc += 25 + faLv - 1 + Math.floor((gm.quality ?? 0) * 0.5);
      }
    }
    let atkAps =
      atkBaseAps *
      Math.max(0.05, 1 + (skillDb.sum('INC', 'Speed', atkFlags, atkKw) + extraTrigAtkSpeedInc) / 100) *
      skillDb.more('Speed', atkFlags, atkKw) *
      trigStageSpeedMore *
      actionSpeedMult;
    const trigGemInst = mainGroup.gems.find(
      (g) => g.enabled && getGemById(build.game, g.gemId)?.id === triggerAttackDef.id,
    );
    if (trigNameLower === 'lancing steel of spraying' && trigGemInst?.skillPart === 2) {
      const lancingProj = Math.max(1, 8 + skillDb.sum('BASE', 'ProjectileCount', atkFlags, atkKw));
      atkAps *= lancingProj;
    }

    let atkHitChance = 100;
    if (!skillDb.flag('HitsCantBeEvaded', atkFlags, atkKw) && !skillDb.flag('CannotBeEvaded', atkFlags, atkKw)) {
      const acc = Math.max(1, skillDb.calcStat('Accuracy', atkFlags, atkKw).total);
      const eEva = Math.max(1, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
      const rawHit = (acc / (acc + Math.pow(eEva / 5, 0.9))) * 125;
      atkHitChance = Math.min(100, Math.max(5, Math.round(rawHit)));
    }
    const atkNeverCrit = skillDb.flag('NeverCrit', atkFlags, atkKw);
    const atkFlatBaseCrit = skillDb.sum('BASE', 'BaseCritChance', atkFlags, atkKw);
    let atkPreCrit = atkNeverCrit
      ? 0
      : Math.min(
          100,
          (weaponBaseCrit + enemyCritBonus + atkFlatBaseCrit) *
            Math.max(0, 1 + skillDb.sum('INC', 'CritChance', atkFlags, atkKw) / 100) *
            skillDb.more('CritChance', atkFlags, atkKw),
        );
    if (build.game === 'poe1') {
      const triggerIndex = activeCandidates.findIndex((candidate) => candidate.def === triggerAttackDef);
      const attack = computeGroupOffence(build, baseBuses, _defence,
        { ...mainGroup, mainActiveSkillIndex: triggerIndex + 1 }, uniqueGearResult,
        activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes,
        expandPoe2LocalRunes).offence;
      atkAps = attack.speed;
      atkHitChance = attack.hitChance;
      atkPreCrit = attack.critChance;
    }
    const trigRes = computeTriggeredSkillRate({
      cooldown: 0.15,
      icdrPct: cdr,
      attackAps: atkAps,
      attackHitChancePct: atkHitChance,
      attackCritChancePct: atkPreCrit,
    });
    const effRate = (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) *
      (build.game === 'poe1' && skillDb.flag('HaveTriggerBots') ? 2 : 1);
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (compatibleSupportNames.has('cast while channelling') ||
      compatibleSupportNames.has('awakened cast while channelling'))
  ) {
    const cwcGem = mainGroup.gems.find((g) => {
      if (!g.enabled) return false;
      const gd = getGemById('poe1', g.gemId);
      if (!gd) return false;
      const n = gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      return n === 'cast while channelling' || n === 'awakened cast while channelling';
    });
    const isAwk = Boolean(cwcGem && /awakened/i.test(getGemById('poe1', cwcGem.gemId)?.name.en ?? ''));
    const interval = skillDb.sum('BASE', 'CwcTriggerInterval') || (isAwk ? 0.30 : 0.32);
    const effRate = 1 / interval;
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
    triggerKind = 'cwc';
    triggerLabel = isAwk ? 'Awakened Cast While Channelling' : 'Cast while Channelling';
    triggerLabelZh = isAwk ? '吟唱时施放（强辅）' : '吟唱时施放';
    triggerLabelZhTw = isAwk ? '引導時施放（覺醒）' : '引導時施放';
    zeroSpeedReason = undefined;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (skillDb.flag('Condition:SupportedBySpellslinger') ||
      compatibleSupportNames.has('spellslinger') ||
      mainGroup.gems.some((g) => {
        if (!g.enabled) return false;
        const gd = getGemById('poe1', g.gemId);
        const gn = (gd?.name.en ?? '').trim().toLowerCase();
        return gd?.id === 'poe1_spellslinger' || gd?.id === 'poe1_supportspellslinger' || gn === 'spellslinger' || gn === 'spellslinger support';
      }))
  ) {
    // PoE 1 Spellslinger: triggers supported spells on Wand attack (0.6s base cooldown + level CDR)
    const ssGem = mainGroup.gems.find((g) => {
      if (!g.enabled) return false;
      const gd = getGemById('poe1', g.gemId);
      const gn = (gd?.name.en ?? '').trim().toLowerCase();
      return gd?.id === 'poe1_spellslinger' || gd?.id === 'poe1_supportspellslinger' || gn === 'spellslinger' || gn === 'spellslinger support';
    });
    const ssLv = Math.max(1, ssGem?.level ?? 20);
    const hasSsCdr = skillDb
      .calcStat('CooldownRecovery', flags, kwFlags)
      .sources.some((s) => /spellslinger/i.test(s.source));
    const ssBuiltInCdr = hasSsCdr ? 0 : Math.max(0, (ssLv - 1) * 2);
    const totalCdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags) + ssBuiltInCdr);
    let wandAttackAps = 0;
    const isWandEquipped =
      mainWeaponStats?.weaponType === 'Wand' || offWeaponStats?.weaponType === 'Wand';
    const hasPayload = activeCandidates.some(({ def }) =>
      def.id !== 'poe1_spellslinger' && Boolean(def.modFlags & ModFlag.Spell));
    if (hasPayload && isWandEquipped) {
      let bestWandGroup: { group: typeof mainGroup; gemIdx: number; priority: number } | undefined;
      for (const grp of build.skills) {
        if (!grp.enabled || grp.id === mainGroup.id) continue;
        if (grp.slot) {
          if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
        }
        let activeIdx = 0;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active') continue;
          activeIdx++;
          if ((gd.modFlags & ModFlag.Attack) === 0) continue;
          const st = new Set((gd.skillTypes ?? []).map((t) => t.toLowerCase()));
          if (st.has('movement') || st.has('travel') || st.has('melee')) continue;
          const gn = gd.name.en.trim().toLowerCase();
          const priority =
            gn === 'frenzy' || gn === 'power siphon' || gn.startsWith('kinetic ') || gn === 'barrage'
              ? 2
              : 1;
          if (!bestWandGroup || priority > bestWandGroup.priority) {
            bestWandGroup = { group: grp, gemIdx: activeIdx, priority };
          }
        }
      }
      if (bestWandGroup) {
        const wandSource = computeGroupOffence(
          build,
          baseBuses,
          _defence,
          { ...bestWandGroup.group, mainActiveSkillIndex: bestWandGroup.gemIdx },
          uniqueGearResult,
          activePowerCharges,
          squireBridgedSupports,
          preUniqueRes,
          postUniqueRes,
          expandPoe2LocalRunes,
        ).offence;
        wandAttackAps = wandSource.speed;
      }
    }
    const trigRes = computeTriggeredSkillRate({
      cooldown: 0.6,
      icdrPct: totalCdr,
      attackAps: wandAttackAps > 0 ? wandAttackAps : undefined,
      attackHitChancePct: 100,
      attackCritChancePct: 100,
    });
    const effRate = wandAttackAps > 0 ? (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) *
      (skillDb.flag('HaveTriggerBots') ? 2 : 1) : 0;
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
    triggerKind = 'spellslinger';
    triggerLabel = 'Spellslinger';
    triggerLabelZh = '法术节魔';
    triggerLabelZhTw = '法術節魔';
    zeroSpeedReason = undefined;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (mainGroup.slot === activeMainSlot || mainGroup.slot === activeOffSlot) &&
    isSlotActiveForWeaponSet(mainGroup.slot, build.activeWeaponSet, build.game)
  ) {
    // PoE 1 Weapon-Triggered Spells: Mjolner (0.25s CD on hit, Lightning spells) & Cospri's Malice (0.25s CD on melee crit, Cold spells)
    const sockItemId = build.equipped[mainGroup.slot];
    const sockItem = sockItemId ? build.items[sockItemId] : undefined;
    const sockNameL = (sockItem?.name ?? '').trim().toLowerCase();
    const isMjolner =
      (input.supportEffectiveLevels?.has('poe1_supportuniquemjolnerlightningspellscastonhit') ||
        sockNameL === 'mjolner' || sockNameL === 'mjölner') &&
      ((kwFlags & KeywordFlag.Lightning) !== 0 || activeDef.tags.some((t) => t.toLowerCase() === 'lightning'));
    const isCospris =
      sockNameL === "cospri's malice" &&
      ((kwFlags & KeywordFlag.Cold) !== 0 || activeDef.tags.some((t) => t.toLowerCase() === 'cold'));
    if (isMjolner || isCospris) {
      // Find best enabled melee attack trigger skill in another skill group (e.g. Cyclone)
      let trigAtkDef: GemDefinition | undefined;
      for (const grp of build.skills) {
        if (!grp.enabled || grp.slot === mainGroup.slot ||
            (grp.slot && !isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game))) continue;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active') continue;
          if ((gd.modFlags & ModFlag.Attack) !== 0 && (gd.modFlags & ModFlag.Melee) !== 0) {
            const gn = gd.name.en.trim().toLowerCase();
            if (gn.startsWith('cyclone') || !trigAtkDef) {
              trigAtkDef = gd;
            }
          }
        }
      }
      if (trigAtkDef) {
        const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
        const trigWep = mainGroup.slot === activeOffSlot ? (offWeaponStats ?? weaponStats) : weaponStats;
        const trigBaseAps = trigWep?.attacksPerSecond ?? 1.2;
        const atkFlags =
          trigAtkDef.modFlags |
          ModFlag.Attack |
          ModFlag.Hit |
          weaponTypeToModFlags(trigWep?.weaponType, trigWep?.twoHanded);
        const atkKw = trigAtkDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit;
        const tNameL = trigAtkDef.name.en.trim().toLowerCase();
        const rawMult =
          trigAtkDef.attackSpeedMultiplier ??
          (typeof trigAtkDef.skillData?.attackSpeedMultiplier === 'number'
            ? Math.max(0.05, 1 + trigAtkDef.skillData.attackSpeedMultiplier / 100)
            : 1);
        const tMult = rawMult === 1 && (tNameL === 'cyclone' || tNameL === 'vaal cyclone') ? 3 : rawMult;
        const atkAps =
          trigBaseAps *
          tMult *
          Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', atkFlags, atkKw) / 100) *
          skillDb.more('Speed', atkFlags, atkKw) *
          actionSpeedMult;
        let atkHitChance = 100;
        if (!skillDb.flag('HitsCantBeEvaded', atkFlags, atkKw) && !skillDb.flag('CannotBeEvaded', atkFlags, atkKw)) {
          const acc = Math.max(1, skillDb.calcStat('Accuracy', atkFlags, atkKw).total);
          const eEva = Math.max(1, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
          atkHitChance = Math.min(100, Math.max(5, Math.round((acc / (acc + Math.pow(eEva / 5, 0.9))) * 125)));
        }
        let atkCritChance = 100;
        if (isCospris) {
          const atkNeverCrit = skillDb.flag('NeverCrit', atkFlags, atkKw);
          const atkFlatCrit = skillDb.sum('BASE', 'BaseCritChance', atkFlags, atkKw);
          atkCritChance = atkNeverCrit
            ? 0
            : Math.min(
                100,
                ((trigWep?.critChance ?? 5.5) + enemyCritBonus + atkFlatCrit) *
                  Math.max(0, 1 + skillDb.sum('INC', 'CritChance', atkFlags, atkKw) / 100) *
                  skillDb.more('CritChance', atkFlags, atkKw),
              );
        }
        // Count enabled matching spells socketed in the same trigger weapon (Mjolner/Cospri's rotates through them!)
        const sameSlotSpells = mainGroup.gems.filter((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active' || (gd.modFlags & ModFlag.Spell) === 0) return false;
          return isMjolner
            ? (gd.keywordFlags & KeywordFlag.Lightning) !== 0 || gd.tags.some((t) => t.toLowerCase() === 'lightning')
            : (gd.keywordFlags & KeywordFlag.Cold) !== 0 || gd.tags.some((t) => t.toLowerCase() === 'cold');
        }).length;
        const trigRes = computeTriggeredSkillRate({
          cooldown: 0.25,
          icdrPct: cdr,
          attackAps: atkAps,
          attackHitChancePct: atkHitChance,
          attackCritChancePct: atkCritChance,
          simulateServerTicks: true,
        });
        const effRate = (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) / Math.max(1, sameSlotSpells);
        speedExact = effRate;
        triggerRate = Math.round(effRate * 100) / 100;
        triggerKind = 'weapon_trigger';
        triggerLabel = isMjolner ? 'Mjölner' : "Cospri's Malice";
        triggerLabelZh = isMjolner ? '雷锤' : '卡斯普里的怨恨';
        triggerLabelZhTw = isMjolner ? '雷錘' : '卡斯普里的怨恨';
        zeroSpeedReason = undefined;
      }
    }
  } else if (isPoe2EnergyMeta(poe2MetaResolution)) {
    triggerRate = Math.max(0, poe2MetaResolution.estimatedTriggerRate);
    speedExact = triggerRate;
    triggerKind = 'poe2_meta';
    triggerLabel = poe2MetaResolution.metaDef?.name.en ?? 'Meta Trigger';
    triggerLabelZh = poe2MetaResolution.metaDef?.name.zh ?? '元技能触发';
    triggerLabelZhTw =
      poe2MetaResolution.metaDef?.name.zhTw ?? poe2MetaResolution.metaDef?.name.zh ?? '元技能觸發';
    zeroSpeedReason = triggerRate > 0 ? undefined :
      poe2MetaResolution.energy.triggerInfoMessage ?? 'no_trigger_source';
  }
  // PoE 2 bolt effects inherit a magazine from their paired ammo skill. A bolt
  // effect with no paired ammo has a one-bolt base magazine upstream.
  const unmatchedBolt = build.game === 'poe2' && effectiveSkillTypeSet.has('crossbowskill') &&
    !effectiveSkillTypeSet.has('crossbowammoskill') && !effectiveSkillTypeSet.has('grenade');
  const boltMods = build.game === 'poe2'
    ? skillDb.sum('BASE', ['CrossbowBoltCount', 'ReloadAdditionalBolt', 'CrossbowClipSize'], flags, kwFlags) : 0;
  const crossbowBoltCount =
    build.game === 'poe2'
      ? (typeof activeSkillData?.boltCount === 'number'
          ? activeSkillData.boltCount
          : unmatchedBolt ? Math.max(1, boltMods + 1) : boltMods)
      : 0;
  let weaponCrossbowReload: number | undefined =
    typeof weaponStats?.reloadTime === 'number' && weaponStats.reloadTime > 0
      ? weaponStats.reloadTime
      : undefined;
  if (weaponCrossbowReload === undefined && activeWeapons.main?.baseName) {
    const rawWeaponCrossbowReload =
      CROSSBOW_BASE_RELOAD_TABLE[activeWeapons.main.baseName.trim().toLowerCase()];
    weaponCrossbowReload = rawWeaponCrossbowReload;
    if (rawWeaponCrossbowReload && weaponStats) {
      // Fallback when `weaponStats.reloadTime` was not computed by `resolveItemEffectiveStats`:
      // PoB 2 Classes/Item.lua:2510-2513 (`ReloadTime = round(ReloadTimeBase / (1 + ReloadSpeedInc / 100), 2)`)
      const rawBaseAps = getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon?.attacksPerSecond;
      const localAsMult =
        rawBaseAps && rawBaseAps > 0 && weaponStats.attacksPerSecond > 0
          ? weaponStats.attacksPerSecond / rawBaseAps
          : 1;
      if (localAsMult > 0 && Math.abs(localAsMult - 1) > 1e-4) {
        weaponCrossbowReload = Math.round((rawWeaponCrossbowReload / localAsMult) * 100) / 100;
      }
    }
  }
  const crossbowBaseReload =
    build.game === 'poe2' &&
    weaponStats?.weaponType === 'Crossbow' &&
    !effectiveSkillTypeSet.has('grenade')
      ? typeof activeSkillData?.reloadTime === 'number' && activeSkillData.reloadTime > 0
        ? activeSkillData.reloadTime
        : crossbowBoltCount > 0 && (unmatchedBolt || activeNameLower !== 'crossbow shot')
          ? (weaponCrossbowReload ?? 0.8)
          : 0
      : 0;
  // A matching ammo effect copies its actual bolt count, including zero.
  // The upstream minimum-one fallback is only for an unmatched ammo effect.
  if (build.game === 'poe2' && weaponStats?.weaponType === 'Crossbow' &&
      activeDef.skillTypes?.includes('CrossbowAmmoSkill') && crossbowBoltCount <= 0 &&
      !effectiveSkillTypeSet.has('grenade') && activeDef.hit !== false) {
    speedExact = 0;
    zeroSpeedReason = 'no_ammo';
    triggerKind = undefined;
    triggerLabel = undefined;
    triggerLabelZh = undefined;
    triggerLabelZhTw = undefined;
    triggerRate = undefined;
  }
  let isCrossbowReloadAdjusted = false;
  let crossbowReloadSec: number | undefined;
  let crossbowEffBolts: number | undefined;
  if (crossbowBaseReload > 0 && crossbowBoltCount > 0 && speedExact > 0) {
    const noConsumePct = Math.min(
      100,
      Math.max(0, skillDb.sum('BASE', ['ChanceToNotConsumeAmmo', 'CrossbowNoConsumeAmmoChance'], flags, kwFlags)),
    );
    const instantReloadPct = Math.min(
      100,
      Math.max(0, skillDb.sum('BASE', ['InstantReloadChance', 'CrossbowInstantReloadChance'], flags, kwFlags)),
    );
    let boltsReloadedPerSecond = 0;
    if (noConsumePct < 100) {
      const effBolts = crossbowBoltCount / (1 - noConsumePct / 100);
      const reloadInc = skillDb.sum('INC', ['ReloadSpeed', 'Speed'], flags, kwFlags);
      const reloadMore =
        skillDb.more('ReloadSpeed', flags, kwFlags) * skillDb.more('Speed', flags, kwFlags);
      const effReloadSec =
        (crossbowBaseReload / Math.max(0.05, (1 + reloadInc / 100) * reloadMore)) *
        (1 - instantReloadPct / 100);
      const cycle = effBolts / speedExact + effReloadSec;
      // An instant reload still reloads the magazine. Infinite ammo never does.
      boltsReloadedPerSecond = crossbowBoltCount / cycle;
      if (effReloadSec > 0) {
        speedExact = effBolts / cycle;
        isCrossbowReloadAdjusted = true;
        crossbowReloadSec = effReloadSec;
        crossbowEffBolts = effBolts;
      }
    }
    for (const [window, seconds] of [['Four', 4], ['Eight', 8]] as const) {
      const name = `Multiplier:BoltsReloadedPast${window}Seconds`;
      const value = skillDb.override(name, flags, kwFlags) ?? boltsReloadedPerSecond * seconds;
      skillDb.addMod({ name, type: 'BASE', value, flags: 0, keywordFlags: 0, source: activeDef.name.en });
    }
  }
  // The channel spawns parallel one-use clones. Its clock belongs to the meta
  // skill, so neither the payload attack time nor clone speed supports enter it.
  const hollowFormChannel = martialArtistOption(build, 'hollowFormChannelDps') &&
    isMartialArtistSkill(poe2MetaResolution?.metaDef, 'poe2_hollowform', 'MetaHollowFormPlayer');
  let hollowFormMeta: HollowFormSpeedBreakdownMeta | undefined;
  if (hollowFormChannel) {
    const channelDb = baseBuses.playerDb.clone();
    const metaDef = poe2MetaResolution!.metaDef!;
    const metaGem = poe2MetaResolution!.metaGem!;
    const channelSupports = resolveCompatibleSupports(metaDef, supportCandidates, { activeInstance: metaGem });
    channelDb.setEvalContext({ ...channelDb.getEvalContext(),
      skillTypes: Object.fromEntries([...channelSupports.effectiveSkillTypes].map(type => [type, true])) });
    for (const support of channelSupports.compatible) {
      const bonus = resolveGemBonuses(support.gem, baseBuses.playerDb, socketedRules);
      const level = Math.max(1, Math.min(40, support.instance.level + bonus.levelBonus));
      const quality = support.instance.quality + bonus.qualityBonus;
      const levelEntry = resolveGemLevelEntry(support.gem, level);
      const mods = (levelEntry?.compiledMods ?? support.gem.compiledMods ?? []).filter(mod =>
        mod.name === 'Speed' || mod.name === 'ActionSpeed');
      const qualityMods = (support.gem.qualityCompiledMods ?? []).filter(mod =>
        mod.name === 'Speed' || mod.name === 'ActionSpeed').map(mod => ({ ...mod,
          value: typeof mod.value === 'number' ? mod.value * quality : mod.value }));
      injectCompiledGemMods(channelDb, groupEnemyDb, groupMinionDb, [...mods, ...qualityMods],
        `Channel support: ${support.gem.name.en}`, { game: build.game });
    }
    const channelFlags = ModFlag.Attack | ModFlag.Melee | weaponModFlags;
    const channelKw = KeywordFlag.Attack;
    const channelSpeedEval = channelDb.calcStat('Speed', channelFlags, channelKw);
    const channelSpeedMult = Math.max(0.05, 1 + channelSpeedEval.incPct / 100) * channelSpeedEval.moreMultiplier;
    const illusions = (build.config.usePowerCharges && (build.config.powerCharges ?? 0) > 0 ? 3 : 1) *
      Math.max(1, poe2MetaResolution?.metaGem?.count ?? 1);
    const channelActionSpeed = calcActionSpeedMod(channelDb, build.game, channelFlags, channelKw);
    speedExact = 0.7 * channelSpeedMult * channelActionSpeed * illusions;
    triggerKind = undefined;
    triggerLabel = undefined;
    triggerLabelZh = undefined;
    triggerLabelZhTw = undefined;
    triggerRate = undefined;
    zeroSpeedReason =
      channelSpeedMult <= 0
        ? 'zero_speed_modifier'
        : channelActionSpeed <= 0
          ? 'zero_action_speed'
          : undefined;
    const channelUnaffected =
      build.game === 'poe2' &&
      (channelDb.flag('UnaffectedBySlows', channelFlags, channelKw) ||
        channelDb.flag('ActionSpeedCannotBeReducedBelowBase', channelFlags, channelKw));
    hollowFormMeta = {
      baseRate: 0.7,
      illusions,
      speedInc: channelSpeedEval.incPct,
      speedMore: channelSpeedEval.moreMultiplier,
      actionSpeedMult: channelActionSpeed,
      incSources: channelSpeedEval.sources
        .filter((s): s is { source: string; type: 'INC'; value: number } => s.type === 'INC' && typeof s.value === 'number')
        .map((s) => ({ source: s.source, value: s.value })),
      moreSources: channelSpeedEval.sources
        .filter((s): s is { source: string; type: 'MORE'; value: number } => s.type === 'MORE' && typeof s.value === 'number')
        .map((s) => ({ source: s.source, value: s.value })),
      actionSources: channelDb
        .calcStat('ActionSpeed', channelFlags, channelKw)
        .sources.filter(
          (s): s is { source: string; type: 'INC'; value: number } =>
            s.type === 'INC' && typeof s.value === 'number' && (!channelUnaffected || s.value >= 0),
        )
        .map((s) => ({ source: s.source, value: s.value })),
      tcSources: channelDb
        .calcStat('TemporalChainsActionSpeed', channelFlags, channelKw)
        .sources.filter(
          (s): s is { source: string; type: 'INC'; value: number } =>
            s.type === 'INC' && typeof s.value === 'number' && (!channelUnaffected || s.value >= 0),
        )
        .map((s) => ({ source: s.source, value: s.value })),
    };
  }
  const sustainedFocus = martialArtistOption(build, 'hollowBellsTriggerDps') &&
    isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer');
  const sustainedResonance = martialArtistOption(build, 'hollowBellsTriggerDps') &&
    isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer');
  // Without the sustained option the first stat set only creates a bell.
  // Its repeat interval is subject to the server tick.
  if (!sustainedFocus && build.game === 'poe2' && activeSkillData?.activationOnly &&
      isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer')) {
    const spawnRate = hollowFocusTriggerRate(activeLevel, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags), 0);
    speedExact = 1 / roundPoe2Cooldown(1 / spawnRate);
  }
  if (!sustainedResonance && build.game === 'poe2' && triggerRate === undefined &&
      isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer')) {
    const critRate = speedExact * Math.max(0, weaponBaseCrit + enemyCritBonus) / 100;
    speedExact = critRate > 0 ? hollowResonanceTriggerRate(skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags), critRate) : 0;
    triggerRate = speedExact;
    triggerKind = 'hollow_resonance';
    triggerLabel = activeDef.name.en;
    triggerLabelZh = activeDef.name.zh;
    triggerLabelZhTw = activeDef.name.zhTw;
  }
  if (sustainedFocus) {
    speedExact = hollowFocusTriggerRate(activeLevel,
      skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags), hollowBellInput?.hitRate ?? 0);
    triggerKind = 'hollow_focus';
    triggerLabel = 'Hollow Focus';
    triggerLabelZh = '虚空钟灵';
    triggerLabelZhTw = '空無專注';
    zeroSpeedReason = undefined;
  }
  if (sustainedResonance) {
    speedExact = hollowResonanceTriggerRate(
      skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags),
      (hollowBellInput?.critRate ?? 0) + (hollowBellInput?.focusCritRate ?? 0));
    triggerKind = 'hollow_resonance';
    triggerLabel = 'Hollow Resonance';
    triggerLabelZh = '虚空和鸣';
    triggerLabelZhTw = '空無共鳴';
    zeroSpeedReason = undefined;
  }
  const effectiveTriggerRate =
    triggerRate ?? (!activeDef.skillData?.fromSupport && poe2MetaResolution?.energy?.triggered ? poe2MetaResolution.energy.triggerRate : undefined) ??
    (sustainedFocus || sustainedResonance ? Math.round(speedExact * 100) / 100 : undefined);
  const speedBreakdownMeta: SpeedBreakdownMeta = {
    rawBaseSpeed: hollowFormChannel ? 0.7 : rawBaseSpeed,
    baseSpeedKind,
    skillAttackSpeedMultiplier: hollowFormChannel ? 1 : appliedAtkSpeedMult,
    ...(castOverrideLocalWeaponSpeedInc !== 0 ? { castOverrideLocalWeaponSpeedInc } : {}),
    flatBaseSpeedTime: hollowFormChannel ? 0 : flatBaseSpeedTime,
    ...(!hollowFormChannel && additionalAttackTimeScaled > 0 && baseSpeedKind !== 'mine' && baseSpeedKind !== 'trap'
      ? { rawAdditionalAttackTimeSec: rawAdditionalAttackTime, additionalAttackTimeSec: additionalAttackTimeScaled }
      : {}),
    effectiveBaseSpeed: hollowFormChannel ? 0.7 : effectiveBaseSpeed,
    speedStatNames,
    speedQueryFlags,
    speedMoreQueryFlags,
    speedInc: hollowFormMeta ? hollowFormMeta.speedInc : speedInc,
    hitRateIncPct: hollowFormMeta ? 0 : specialSkillDmg.hitRateIncPct,
    speedMore: hollowFormMeta ? hollowFormMeta.speedMore : speedMore,
    hitRateMoreMult: hollowFormMeta ? 1 : isPoe2Flicker ? flickerSeqSpeedMult : specialSkillDmg.hitRateMoreMult,
    ...(!hollowFormMeta && isPoe2Flicker ? { skipPoe2SpeedRounding: true } : {}),
    ...(dualWieldPerHand ? { dualWieldPerHand } : {}),
    ...(mineThrowCount > 1 ? { mineThrowCount, mineThrowRateMult } : {}),
    extraTotalTimeSec: hollowFormChannel ? 0 : extraTotalAttackTime + extraTotalCastTime,
    skillTimeDiv: hollowFormChannel ? 1 : skillTimeDiv,
    actionSpeedMult: hollowFormMeta ? hollowFormMeta.actionSpeedMult : actionSpeedMult,
    isTotemActionSpeed: hollowFormChannel ? false : isTotemActionSpeed,
    isCooldownCapped: triggerKind ? false : isCooldownCapped,
    ...(isCooldownCapped && !triggerKind && effectiveCooldownSec !== undefined
      ? { effectiveCooldownSec, cooldownRepeats, cooldownCapRate }
      : {}),
    isCrossbowReloadAdjusted: triggerKind || hollowFormChannel ? false : isCrossbowReloadAdjusted,
    ...(isCrossbowReloadAdjusted && !triggerKind && !hollowFormChannel && crossbowReloadSec !== undefined
      ? { crossbowReloadSec, crossbowEffBolts }
      : {}),
    ...(triggerKind ? { triggerKind, triggerLabel, triggerLabelZh, triggerLabelZhTw } : {}),
    ...(effectiveTriggerRate !== undefined ? { triggerRate: effectiveTriggerRate } : {}),
    ...(effCooldown !== undefined ? { effCooldown } : {}),
    ...(hollowFormMeta ? { hollowFormMeta } : {}),
    ...(zeroSpeedReason ? { zeroSpeedReason } : {}),
    activeSkillName: activeDef.name.en,
  };
  return { speedExact, effCooldown, actionSpeedMult, hollowFormChannel, sustainedFocus, sustainedResonance,
    baseSkillCooldown, isTrapSkill, isMineSkill, triggerRate, triggerRateCap, speedBreakdownMeta };
}
