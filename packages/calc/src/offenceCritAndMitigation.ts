/** Critical strike rules and typed hit mitigation across PoE 1 and PoE 2. */
import type { GameRuleset, WeaponBaseStats } from '@webpob/core';
import { getGameRuntimeConstants, getGemById } from '@webpob/data';
import { canSupportActiveSkill } from './supportCompatibility.js';
import type { DamagePackets } from './damageConversion.js';
import type { ResolvedSkillPartStats } from './multiPartAndMetaRuntime.js';
import type { SkillSpecialDamageResult } from './offenceUpgrade.js';
import {
  DAMAGE_TYPES,
  isSlotActiveForWeaponSet,
  KeywordFlag,
  ModFlag,
  type Build,
  type DamageRange,
  type DamageType,
  type GemDefinition,
  type GemInstance,
  type Mod,
} from '@webpob/core';
import { weaponTypeToModFlags } from './calcSharedHelpers.js';
import { DMG_BIT, ELE_MASK } from './damageConversion.js';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { ModDB } from './modDb.js';
import { computeEffectiveEnemyResistance, computePoe2CritMultiplier } from './offenceUpgrade.js';
import { resolvePoe2ArmourBreak } from './setupConfigAndCharges.js';
import type { PostPoolUniqueResult, PreStatUniqueResult } from './uniqueMechanicsRuntime.js';

/** PoB1 caps the inverted branch at 100%, independently of the normal resistance cap. */
export function computePoe1HitEnemyResistance(
  resist: number,
  opts: Parameters<typeof computeEffectiveEnemyResistance>[1] = {},
): ReturnType<typeof computeEffectiveEnemyResistance> {
  const result = computeEffectiveEnemyResistance(resist, opts);
  if (!result.inverted) return result;
  const cap = opts.maxResistCap ?? 75;
  const floor = opts.resistFloor ?? -200;
  const base = opts.useLowestEleRes && opts.allElementalResists
    ? Math.min(...Object.values(opts.allElementalResists)) : resist;
  const clamped = Math.max(floor, Math.min(cap, base - (opts.exposurePct ?? 0) - (opts.curseReductionPct ?? 0)));
  if (-clamped <= cap) return result;
  const chance = opts.invertEnemyEleRes ? 1 : Math.max(0, Math.min(1, opts.invertChance ?? 0));
  const delta = -(Math.min(-clamped, 100) - cap) / 100 * chance;
  const critRatio = result.ignoredOnCrit ? Math.max(0, Math.min(1, (opts.critChancePct ?? 100) / 100)) : 0;
  const damageMult = result.damageMult + delta * (1 - critRatio);
  return { ...result, damageMult, effectiveResist: 100 - damageMult * 100,
    nonCritDamageMult: result.nonCritDamageMult + delta,
    critDamageMult: result.ignoredOnCrit ? result.critDamageMult : result.critDamageMult + delta };
}

export interface OffenceCriticalHitInput {
  skillDb: ModDB;
  flags: number;
  kwFlags: number;
  build: Build;
  groupEnemyDb: ModDB;
  isAttack: boolean;
  mainWeaponStats: WeaponBaseStats | undefined;
  isShieldOffHandAttack: boolean;
  activeSkillData: Record<string, string | number | boolean> | undefined;
  offHandSetMin: number | undefined;
  isNonWeaponAttack: boolean;
  physicalOnly?: boolean;
  activeDef: GemDefinition;
  isUnarmedConcoction: boolean;
  isDualWield: boolean;
  separateWeaponHit?: boolean;
  offWeaponStats: WeaponBaseStats | undefined;
  weaponStats: WeaponBaseStats | undefined;
  isSpell: boolean;
  effectiveCanHit: boolean;
  linkedSupportNames: Set<string>;
  ruleset: GameRuleset;
  hitChance: number;
  handHitChances?: [number, number] | undefined;
  weaponModFlags: number;
  activeNameLower: string;
  resolvedPartStats: ResolvedSkillPartStats | undefined;
  chosenActiveInst: GemInstance | undefined;
  activeQuality: number;
  specialSkillDmg: SkillSpecialDamageResult;
  baseDoubleDamagePct: number;
  baseTripleDamagePct: number;
  emptyRanges: Record<DamageType, DamageRange>;
  packets: DamagePackets;
  enemyGlobalDmgTakenInc: number;
  enemyGlobalDmgTakenMore: number;
  poe1FistOfWarHitEffect: number;
  curseFireRes: number;
  curseColdRes: number;
  postUniqueRes: PostPoolUniqueResult | undefined;
  curseLightRes: number;
  uniqueGearResult: SpecialUniqueGearResult | undefined;
  preUniqueRes: PreStatUniqueResult | undefined;
  curseChaosRes: number;
}
export interface OffenceCriticalHitResult {
  weaponBaseCrit: number;
  skillBaseCrit: number;
  baseCritChance: number;
  critIncPct: number;
  critMoreMult: number;
  enemyCritBonus: number;
  hasDiamondShrine: boolean;
  totalAvgHit: number;
  effectiveCritMultiplier: number;
  doubleDamageMult: number;
  doubleDamageChance: number;
  tripleDamageChance: number;
  preEffectiveCritChance: number;
  critChance: number;
  preMitigationHitByType: Record<DamageType, number>;
  noCritExtra: boolean;
  critMultiplier: number;
  damageByType: Record<DamageType, DamageRange>;
  ailmentHitAverages?: { hit: Partial<Record<DamageType, number>>; crit: Partial<Record<DamageType, number>> };
  leechRanges?: Partial<Record<DamageType, { min: number; max: number; critMin: number; critMax: number }>>;
  rawPoe1CritMulti: number;
  isPoe1PerfectAgony: boolean;
  dominantDamageType?: DamageType;
  dominantPacketStatNames: string[];
  enemyResistByType: Partial<Record<DamageType, number>>;
  effectiveEnemyResistByType: Partial<Record<DamageType, number>>;
  resistModeByType: Partial<Record<DamageType, 'normal' | 'ignored' | 'crit_ignored' | 'inverted' | 'lowest' | 'highest'>>;
  penetrationByType: Partial<Record<DamageType, number>>;
  damageTakenIncByType: Partial<Record<DamageType, number>>;
  damageTakenMoreByType: Partial<Record<DamageType, number>>;
  fullyBrokenArmourDamageTakenByType?: Partial<Record<DamageType, number>>;
}
export function computeOffenceCriticalHit(input: OffenceCriticalHitInput): OffenceCriticalHitResult {
  const {
    skillDb, flags, kwFlags, build,
    groupEnemyDb, isAttack, mainWeaponStats, isShieldOffHandAttack,
    activeSkillData, offHandSetMin, isNonWeaponAttack, activeDef,
    isUnarmedConcoction, isDualWield, offWeaponStats, weaponStats,
    isSpell, effectiveCanHit, linkedSupportNames, ruleset, hitChance, handHitChances,
    weaponModFlags, activeNameLower, resolvedPartStats, chosenActiveInst,
    activeQuality, specialSkillDmg,
    baseDoubleDamagePct, baseTripleDamagePct, emptyRanges, packets,
    enemyGlobalDmgTakenInc, enemyGlobalDmgTakenMore, poe1FistOfWarHitEffect, curseFireRes,
    curseColdRes, postUniqueRes, curseLightRes, uniqueGearResult,
    preUniqueRes, curseChaosRes,
  } = input;
  const isPoe1NonHitDot =
    build.game === 'poe1' &&
    !isAttack &&
    (Boolean(activeSkillData?.noDirectHit) ||
      (Boolean(activeDef.skillTypes?.includes('DamageOverTime')) &&
        !activeDef.skillTypes?.includes('Damage')));
  const cannotHitPoe2 = build.game === 'poe2' && !effectiveCanHit;
  const neverCrit = skillDb.flag('NeverCrit', flags, kwFlags);
  const isPoe1PerfectAgony = build.game === 'poe1' && skillDb.flag('PerfectAgony', flags, kwFlags);
  const noCritExtra =
    skillDb.flag(['NoCritExtraDamage', 'NoCritMultiplier'], flags, kwFlags) ||
    skillDb.flag('ElementalOverload', flags, kwFlags) ||
    isPoe1PerfectAgony;
  const hasDiamondShrine = !cannotHitPoe2 && skillDb.flag('DiamondShrineCrit');
  const enemyCritBonus = groupEnemyDb.sum('BASE', ['SelfCritChance', 'CritChance'], flags, kwFlags);
  let flatBaseCrit = skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], flags, kwFlags);
  const enemyCritMulti = groupEnemyDb.sum('BASE', ['SelfCritMultiplier', 'CritMultiplier'], flags, kwFlags);
  const weaponCritOverride = skillDb.override('WeaponBaseCritChance', flags, kwFlags);
  let spellCritOverride =
    skillDb.override('SpellBaseCritOverride', flags, kwFlags) ??
    (skillDb.sum('BASE', 'SpellBaseCritOverride', flags, kwFlags) || null);
  // PoE 1 Sandstorm Visage: Base Spell Critical Strike Chance is equal to Main Hand Weapon Crit Chance
  if (
    build.game === 'poe1' &&
    !isAttack &&
    isSpell && skillDb.flag('SpellCritChanceFromMainHandWeapon', flags, kwFlags)
  ) {
    spellCritOverride = mainWeaponStats?.critChance ?? 0;
  }
  // PoE 1 Seething Fury: +OffHandBaseCritPer10ShieldEs & +OffHandCritMultiPer10ShieldEs on off-hand shield attacks
  let seethingFuryCritMulti = 0;
  if (build.game === 'poe1' && isShieldOffHandAttack) {
    const shieldEsVal = skillDb.getEvalContext().stats.ShieldES ?? 0;
    const shieldEs10 = Math.floor(shieldEsVal / 10);
    if (shieldEs10 > 0) {
      const sfCritPer10 = skillDb.sum('BASE', 'OffHandBaseCritPer10ShieldEs', flags, kwFlags);
      const sfMultiPer10 = skillDb.sum('BASE', 'OffHandCritMultiPer10ShieldEs', flags, kwFlags);
      if (sfCritPer10 > 0) flatBaseCrit += shieldEs10 * sfCritPer10;
      if (sfMultiPer10 > 0) seethingFuryCritMulti = shieldEs10 * sfMultiPer10;
    }
  }
  const sdataBaseCrit =
    typeof activeSkillData?.CritChance === 'number' && (build.game === 'poe1' || activeSkillData.CritChance > 0)
      ? activeSkillData.CritChance
      : undefined;
  const rawWeaponBaseCrit =
    offHandSetMin !== undefined || isShieldOffHandAttack || isNonWeaponAttack
      ? (sdataBaseCrit ?? activeDef.baseCritChance ?? 5)
      : isUnarmedConcoction
        ? (sdataBaseCrit ?? activeDef.baseCritChance ?? 0)
        : isDualWield && mainWeaponStats && offWeaponStats
          ? (mainWeaponStats.critChance + offWeaponStats.critChance) / 2
          : (weaponStats?.critChance ?? sdataBaseCrit ?? activeDef.baseCritChance ?? (build.game === 'poe1' && !build.equipped['Weapon 1'] ? 0 : 5));
  const weaponBaseCrit = weaponCritOverride !== null ? weaponCritOverride : rawWeaponBaseCrit;
  // Real PoE 1 spells from poe1-gems.json (with populated skillTypes) that omit critChance
  // (e.g. Herald of Thunder, Herald of Ice, Death Walk, Shield Shatter) have 0% base crit, not 6%.
  const defaultSpellBaseCrit =
    build.game === 'poe2' || (activeDef.skillTypes?.length ?? 0) > 0 ? 0 : 6;
  // The compact PoE 1 loader supplies a synthetic 6% for spells without
  // a native crit stat. Only use that fallback for unstructured gems.
  const hydratedSpellCrit = build.game === 'poe1' && activeDef.skillTypes?.length &&
    activeDef.baseCritChance === 6 && activeDef.skillData?.CritChance === undefined
    ? 0 : activeDef.baseCritChance;
  const resolvedSkillBaseCrit = !isAttack && spellCritOverride !== null
    ? spellCritOverride
    : isAttack
      ? weaponBaseCrit
      : (sdataBaseCrit ?? hydratedSpellCrit ?? defaultSpellBaseCrit);
  const baseCrit =
    (build.game === 'poe2' && (cannotHitPoe2 || (!isAttack && !isSpell && !(effectiveCanHit && resolvedSkillBaseCrit > 0)))) ||
    isPoe1NonHitDot
      ? 0
      : resolvedSkillBaseCrit + (build.game === 'poe1' ? enemyCritBonus : 0) + flatBaseCrit;
  // PoE 2 Inexorable Critical I / II (`SecondsSinceInevitableCrit` default 10s + `InevitableCritCap` / `InevitableCritMultCap` clamping)
  if (build.game === 'poe2') {
    const inevCritCap = skillDb.sum('BASE', 'Multiplier:InevitableCritCap', flags, kwFlags);
    if (inevCritCap > 0) {
      const inevMultCap = skillDb.sum('BASE', 'Multiplier:InevitableCritMultCap', flags, kwFlags);
      const rawInevSecs =
        typeof build.config.rawInputs?.SecondsSinceInevitableCrit === 'number'
          ? build.config.rawInputs.SecondsSinceInevitableCrit
          : 10;
      const satSecs = inevMultCap < 0 ? 5 : 10;
      const clampedSecs = Math.max(0, Math.min(rawInevSecs, satSecs));
      skillDb.setMultiplier('SecondsSinceInevitableCrit', clampedSecs);
      if (rawInevSecs < 4) {
        skillDb.setCondition('CritRecently', true);
        skillDb.setCondition('SkillCritRecently', true);
      }
    }
  }
  const critInc = skillDb.sum('INC', 'CritChance', flags, kwFlags) +
    (build.game === 'poe1' ? groupEnemyDb.sum('INC', 'SelfCritChance', flags, kwFlags) : 0);
  const critMore = skillDb.more('CritChance', flags, kwFlags) *
    (build.game === 'poe1' ? groupEnemyDb.more('SelfCritChance', flags, kwFlags) : 1);
  const hasGarukhansResolve = linkedSupportNames.has("garukhan's resolve");
  const hasBifurcatedCrit = hasGarukhansResolve || skillDb.flag('BifurcateCrit', flags, kwFlags);
  const runtimeMaxCritChance = getGameRuntimeConstants(build.game).maxCritChance;
  const critChanceCapOverride =
    skillDb.override('CritChanceCap', flags, kwFlags) ??
    (hasGarukhansResolve ? 50 : runtimeMaxCritChance < 100 ? runtimeMaxCritChance : null);
  const effLowLife = Boolean(skillDb.getEvalContext().conditions.LowLife);
  const effFullLife = Boolean(skillDb.getEvalContext().conditions.FullLife);
  const canRerollCrit = !skillDb.flag('CritChanceCannotBeRerolled', flags, kwFlags);
  const isLuckyCrit = canRerollCrit && skillDb.flag(['CritChanceIsLucky', 'CritChanceLucky'], flags, kwFlags);

  let critChance: number;
  let preEffectiveCritChance: number;
  let critMultiplier: number;
  let effectiveCritMultiplier: number;
  let rawPoe1CritMulti = 150;

  if (build.game === 'poe2') {
    const flatCritBonus = skillDb.sum('BASE', 'CritDamageBonusFlat', flags, kwFlags);
    const incCritBonus =
      Math.max(0, skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) - ruleset.baseCritMultiplier) +
      skillDb.sum('INC', 'CritDamageBonusInc', flags, kwFlags) +
      skillDb.sum('INC', 'CritMultiplier', flags, kwFlags);
    const paLowLifeMore =
      effLowLife ? skillDb.sum('BASE', 'CritDamageBonusLowLifeMore', flags, kwFlags) : 0;
    const paFullLifeMore =
      effFullLife ? skillDb.sum('BASE', 'CritDamageBonusFullLifeMore', flags, kwFlags) : 0;
    const moreCritBonusMult =
      skillDb.more('CritDamageBonusInc', flags, kwFlags) *
      skillDb.more('CritMultiplier', flags, kwFlags) *
      (1 + paLowLifeMore / 100) *
      (1 + paFullLifeMore / 100);
    const overridePoe2Bonus =
      skillDb.override('CritDamageBonusOverride', flags, kwFlags) ??
      skillDb.override('CritMultiplier', flags, kwFlags);
    const critChanceOverride = cannotHitPoe2 ? 0 : skillDb.override('CritChance', flags, kwFlags);
    const hasInevitable = skillDb.flag('InevitableCriticalHits', flags, kwFlags);
    const poe2Crit = computePoe2CritMultiplier({
      baseCritChance: hasDiamondShrine ? 100 : baseCrit,
      incCritChancePct: critInc,
      moreCritChanceMult: critMore,
      enemyCritChance: enemyCritBonus,
      ...(critChanceOverride !== null ? { critChanceOverride } : {}),
      ...(critChanceCapOverride !== null ? { critChanceCap: critChanceCapOverride } : {}),
      ...(isAttack ? { accuracyHitChancePct: hitChance } : {}),
      flatBonusPct: flatCritBonus,
      incBonusPct: incCritBonus,
      moreBonusMult: moreCritBonusMult,
      ...(overridePoe2Bonus !== null ? { overrideBonusPct: overridePoe2Bonus } : {}),
      enemyExtraCritFlatPct: enemyCritMulti,
      enemyExtraCritIncPct: groupEnemyDb.sum('INC', 'SelfCritMultiplier', flags, kwFlags),
      luckyCrit: isLuckyCrit,
      bifurcatedCrit: hasBifurcatedCrit,
      inevitableCrits: hasInevitable,
      neverCrit,
      noCritMultiplier: noCritExtra,
    });
    const effPoe2Crit =
      (hasDiamondShrine || (hasInevitable && poe2Crit.effectiveCritChance > 0)) && !neverCrit
        ? 100
        : poe2Crit.effectiveCritChance;
    critChance = hasInevitable && effPoe2Crit >= 100
      ? 100
      : Math.round(effPoe2Crit * 100) / 100;
    const rawPreAccPoe2 =
      hasDiamondShrine && !neverCrit
        ? 100
        : hasInevitable && effPoe2Crit >= 100
          ? 100
          : poe2Crit.preAccuracyCritChance;
    preEffectiveCritChance = Math.round(rawPreAccPoe2 * 100) / 100;
    critMultiplier = neverCrit ? 0 : Math.round(poe2Crit.critMultiplierPct);
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, poe2Crit.critMultiplierPct / 100 - 1);
  } else {
    let preLuckyCrit: number;
    let handCritChances: [number, number] | undefined;
    if (neverCrit) {
      preLuckyCrit = 0;
    } else if (hasDiamondShrine) {
      preLuckyCrit = 100;
    } else if (
      isAttack &&
      isDualWield &&
      mainWeaponStats &&
      offWeaponStats &&
      weaponCritOverride === null &&
      offHandSetMin === undefined &&
      !isUnarmedConcoction
    ) {
      // Upstream PoB1 CalcOffence.lua: dual-wield computes MH & OH crit separately (each with its own weapon-type flags & <=100% clamp), then averages.
      const baseNonWepFlags = flags & ~weaponModFlags;
      const mhFlags = baseNonWepFlags | weaponTypeToModFlags(mainWeaponStats.weaponType, mainWeaponStats.twoHanded);
      const ohFlags = baseNonWepFlags | weaponTypeToModFlags(offWeaponStats.weaponType, offWeaponStats.twoHanded);
      const mhBaseCrit =
        mainWeaponStats.critChance +
        enemyCritBonus +
        skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], mhFlags, kwFlags);
      const ohBaseCrit =
        offWeaponStats.critChance +
        enemyCritBonus +
        skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], ohFlags, kwFlags);
      const mhCrit = Math.min(
        100,
        mhBaseCrit *
          (1 + skillDb.sum('INC', 'CritChance', mhFlags, kwFlags) / 100) *
          skillDb.more('CritChance', mhFlags, kwFlags),
      );
      const ohCrit = Math.min(
        100,
        ohBaseCrit *
          (1 + skillDb.sum('INC', 'CritChance', ohFlags, kwFlags) / 100) *
          skillDb.more('CritChance', ohFlags, kwFlags),
      );
      preLuckyCrit = (mhCrit + ohCrit) / 2;
      handCritChances = [mhCrit, ohCrit];
    } else {
      preLuckyCrit = Math.min(100, baseCrit * (1 + critInc / 100) * critMore);
    }
    const isUnexcitingCrit = skillDb.flag('Unexciting', flags, kwFlags);
    const isUnluckyCrit = canRerollCrit && skillDb.flag(['CritChanceIsUnlucky', 'CritChanceUnlucky'], flags, kwFlags);
    const pCrit = preLuckyCrit / 100;
    const preBifurcateCrit =
      !neverCrit && !isPoe1NonHitDot && !hasDiamondShrine
        ? isUnexcitingCrit && isLuckyCrit !== isUnluckyCrit
          ? (3 * pCrit * pCrit - 2 * pCrit * pCrit * pCrit) * 100
          : isLuckyCrit && !isUnluckyCrit
            ? (1 - Math.pow(1 - pCrit, 2)) * 100
            : isUnluckyCrit && !isLuckyCrit
              ? pCrit * pCrit * 100
              : preLuckyCrit
        : preLuckyCrit;
    let postUseCrit =
      hasBifurcatedCrit && !neverCrit && !isPoe1NonHitDot && !hasDiamondShrine
        ? (1 - Math.pow(1 - preBifurcateCrit / 100, 2)) * 100
        : preBifurcateCrit;
    if (!neverCrit && !isPoe1NonHitDot && !hasDiamondShrine) {
      if (skillDb.flag('Every3UseCrit', flags, kwFlags)) {
        postUseCrit = (2 * postUseCrit + 100) / 3;
      }
      if (skillDb.flag('Every5UseCrit', flags, kwFlags)) {
        postUseCrit = (4 * postUseCrit + 100) / 5;
      }
      if (skillDb.flag('Every6UseCrit', flags, kwFlags)) {
        postUseCrit = (5 * postUseCrit + 100) / 6;
      }
    }
    const postBifurcateCrit = isPoe1NonHitDot ? 0 : postUseCrit;
    preEffectiveCritChance = Math.round(postBifurcateCrit * 100) / 100;
    const confirmedCrit = handHitChances && handCritChances && postBifurcateCrit === preLuckyCrit
      ? (handCritChances[0] * handHitChances[0] + handCritChances[1] * handHitChances[1]) / 200
      : postBifurcateCrit * (isAttack ? hitChance / 100 : 1);
    critChance = hasBifurcatedCrit ? confirmedCrit : Math.round(confirmedCrit * 100) / 100;
    const overridePoe1Multi = skillDb.override('CritMultiplierOverride', flags, kwFlags);
    const enemyCritMultiInc = 1 + groupEnemyDb.sum('INC', 'SelfCritMultiplier', flags, kwFlags) / 100;
    const hasSkillQualityCritMulti = skillDb.flag('IceSpearSecondFormQualityApplied') || skillDb
      .calcStat('CritMultiplier', flags, kwFlags)
      .sources.some((s) => /quality/i.test(s.source));
    const iceSpearSecondFormQualMulti =
      !hasSkillQualityCritMulti &&
      (activeNameLower === 'ice spear' || activeNameLower === 'ice spear of splitting') &&
      ((resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1) === 2 ||
        (resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1) === 4)
        ? Math.max(0, activeQuality) * 2
        : 0;
    const baseExtraCritPct =
      overridePoe1Multi !== null
        ? Math.max(0, (overridePoe1Multi - 100 + enemyCritMulti) * enemyCritMultiInc)
        : Math.max(0, (skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) + seethingFuryCritMulti + iceSpearSecondFormQualMulti - 100 + enemyCritMulti) * enemyCritMultiInc);
    rawPoe1CritMulti = Math.round(100 + baseExtraCritPct);
    let effPoe1CritMulti = rawPoe1CritMulti;
    if (hasBifurcatedCrit && !neverCrit && !noCritExtra && !hasDiamondShrine && postBifurcateCrit > 0) {
      // PoB1 CalcOffence.lua:3265-3302 (Assassin Spell Critical Strike Chance Bifurcates)
      const rolledUseChance = [3, 5, 6].reduce((chance, n) =>
        skillDb.flag(`Every${n}UseCrit`, flags, kwFlags) ? chance * (n - 1) / n : chance, 1);
      const bifurcateMultiChance = (preBifurcateCrit * preBifurcateCrit) / 100 * rolledUseChance;
      const conditionalBifurcateChance = Math.min(1, bifurcateMultiChance / postBifurcateCrit);
      effPoe1CritMulti = 100 + baseExtraCritPct * (1 + conditionalBifurcateChance);
    }
    critMultiplier = neverCrit
      ? 0
      : noCritExtra
        ? 100
        : effPoe1CritMulti;
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, critMultiplier / 100 - 1);

    // PoE 1 Lightning Tendrils / Lightning Tendrils of Eccentricity: Average Pulse Damage (`act_int.lua:12735-12740`)
    if (
      typeof activeSkillData?.pulseDamage === 'number' &&
      activeSkillData.pulseDamage > 0 &&
      typeof activeSkillData?.pulseInterval === 'number' &&
      activeSkillData.pulseInterval > 1
    ) {
      const pulseDmgFrac = activeSkillData.pulseDamage / 100;
      const pulseInt = activeSkillData.pulseInterval;
      const partIdx = resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1;
      const partNameLower = (resolvedPartStats?.partName ?? activeDef.parts?.[partIdx - 1]?.name ?? '').toLowerCase();
      const isStrongerPulsePart =
        partNameLower.includes('stronger') || (!partNameLower && partIdx === 3);
      const isNormalPulsePart =
        partNameLower.includes('normal') || (!partNameLower && partIdx === 2);
      if (isStrongerPulsePart) {
        // Stronger Pulse: guaranteed crit + full pulseDamage MORE
        if (!neverCrit && !hasDiamondShrine) {
          preEffectiveCritChance = 100;
          critChance = 100;
          effectiveCritMultiplier = noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        }
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: activeSkillData.pulseDamage,
          flags: 0,
          keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment,
          source: 'Stronger Pulse Damage',
        });
      } else if (!isNormalPulsePart) {
        // Part 1 ("Average DPS"): exact PoB1 weighted average across (interval - 1) normal pulses + 1 guaranteed-crit stronger pulse
        const cm = noCritExtra || neverCrit ? 1 : Math.max(1, critMultiplier / 100);
        const preC = neverCrit ? 0 : Math.min(1, Math.max(0, preBifurcateCrit / 100));
        const effC = neverCrit ? 0 : Math.min(1, Math.max(0, critChance / 100));
        const denom = pulseInt * (1 - effC + cm * effC);
        const avgPulseMore =
          denom > 0
            ? 100 * (((pulseInt - 1) * (1 + preC * (cm - 1)) + (1 + pulseDmgFrac) * cm) / denom - 1)
            : 0;
        if (avgPulseMore > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: avgPulseMore,
            flags: 0,
            keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment,
            source: 'Average Pulse Damage',
          });
        }
      }
    }
  }
  if (
    (specialSkillDmg.canHit || build.game === 'poe1') &&
    !neverCrit &&
    critChance > 0 &&
    (build.game === 'poe1'
      ? build.config.rawInputs?.conditionCritInPast8Sec !== false
      : build.config.rawInputs?.conditionCritInPast8Sec === true)
  ) {
    skillDb.setCondition('CritInPast8Sec', true);
  }
  // PoE 1 Oscillating Sceptre / Foulborn Xoph's Blood / Keystone Elemental Overload:
  // +40% MORE Elemental Hit & Ailment Damage ONLY when CritInPast8Sec is active (and deduped against tree/amulet/item sources).
  // If an unconditional +40% MORE ElementalDamage was emitted by parser despite !CritInPast8Sec (e.g. NeverCrit / Resolute Technique / conditionCritInPast8Sec=false), neutralize it.
  if (build.game === 'poe1' && skillDb.flag('ElementalOverload', flags, kwFlags)) {
    const eoDisabled = neverCrit || build.config.rawInputs?.conditionCritInPast8Sec === false;
    const eoActive = !eoDisabled && Boolean(skillDb.getEvalContext().conditions.CritInPast8Sec);
    const alreadyHasEoHit = skillDb
      .calcStat('ElementalDamage', flags, kwFlags)
      .sources.some(
        (s) =>
          s.type === 'MORE' &&
          Number(s.value) === 40 &&
          /elemental overload|custom|tree|keystone|amulet|item/i.test(s.source),
      );
    const alreadyHasEoAilment = skillDb
      .calcStat('ElementalDamage', ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Ailment)
      .sources.some(
        (s) =>
          s.type === 'MORE' &&
          Number(s.value) === 40 &&
          /elemental overload|custom|tree|keystone|amulet|item/i.test(s.source),
      );
    if (eoActive) {
      if (!alreadyHasEoHit) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: 40,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Elemental Overload',
        });
      }
      if (!alreadyHasEoAilment) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: 40,
          flags: 0,
          keywordFlags: KeywordFlag.Ailment,
          source: 'Elemental Overload',
        });
      }
    } else if (eoDisabled) {
      if (alreadyHasEoHit) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: (1 / 1.4 - 1) * 100,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Elemental Overload (Inactive: !CritInPast8Sec)',
        });
      }
      if (alreadyHasEoAilment) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: (1 / 1.4 - 1) * 100,
          flags: 0,
          keywordFlags: KeywordFlag.Ailment,
          source: 'Elemental Overload (Inactive: !CritInPast8Sec)',
        });
      }
    }
  }

  // Double & Triple Damage including On-Crit chances (PoB1 CalcOffence.lua:3321-3330)
  const critShareForMult = neverCrit ? 0 : Math.min(1, Math.max(0, critChance / 100));
  const ddOnCritPct = Math.min(100, Math.max(0, skillDb.sum('BASE', 'DoubleDamageChanceOnCrit', flags, kwFlags)));
  const tdOnCritPct = Math.min(100, Math.max(0, skillDb.sum('BASE', 'TripleDamageChanceOnCrit', flags, kwFlags)));
  const doubleDamagePct = Math.min(100, Math.max(0, baseDoubleDamagePct + ddOnCritPct * critShareForMult));
  const tripleDamagePct = Math.min(100, Math.max(0, baseTripleDamagePct + tdOnCritPct * critShareForMult));
  const effDoubleDamagePct = Math.max(0, doubleDamagePct * (1 - tripleDamagePct / 100));
  const doubleDamageMult = 1 + effDoubleDamagePct / 100 + (2 * tripleDamagePct) / 100;

  const damageByType: Record<DamageType, DamageRange> = { ...emptyRanges };
  const leechRanges: OffenceCriticalHitResult['leechRanges'] = build.game === 'poe2' ? {} : undefined;
  const ailmentHitAverages: OffenceCriticalHitResult['ailmentHitAverages'] = build.game === 'poe2' ? { hit: {}, crit: {} } : undefined;
  const preMitigationHitByType: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  const dealNoPhys = skillDb.flag('DealNoPhysical', flags, kwFlags);
  const dealNoFire = skillDb.flag('DealNoFire', flags, kwFlags);
  const dealNoCold = skillDb.flag('DealNoCold', flags, kwFlags);
  const dealNoLight = skillDb.flag('DealNoLightning', flags, kwFlags);
  const dealNoEle =
    skillDb.flag('DealNoElemental', flags, kwFlags) || (dealNoFire && dealNoCold && dealNoLight);
  const dealNoChaos = skillDb.flag('DealNoChaos', flags, kwFlags);
  const dealNoNonPhys = skillDb.flag('DealNoNonPhysical', flags, kwFlags);
  const dealNoNonFire = skillDb.flag('DealNoNonFire', flags, kwFlags);
  if (build.game === 'poe1' && isAttack) {
    for (const [, mods] of groupEnemyDb.entriesByPrefix('FireDamageTaken')) {
      const ash = mods.filter((mod) => mod.type === 'INC' && /covered in ash/i.test(mod.source));
      const strongest = ash.reduce<Mod | undefined>((best, mod) => !best || Number(mod.value) > Number(best.value) ? mod : best, undefined);
      if (strongest) for (let index = mods.length - 1; index >= 0; index--) {
        if (mods[index] !== strongest && ash.includes(mods[index]!)) mods.splice(index, 1);
      }
    }
  }
  const dealNoNonCold = skillDb.flag('DealNoNonCold', flags, kwFlags);
  const dealNoNonLight = skillDb.flag('DealNoNonLightning', flags, kwFlags);
  const dealNoNonChaos = skillDb.flag('DealNoNonChaos', flags, kwFlags);
  const globalMinMore = skillDb.more('MinDamage', flags, kwFlags);
  const globalMaxMore = skillDb.more('MaxDamage', flags, kwFlags);
  const isUnexcitingDmg = skillDb.flag('Unexciting', flags, kwFlags);
  const hasLuckyHits = !isUnexcitingDmg && (skillDb.flag('LuckyHits', flags | ModFlag.Hit, kwFlags) ||
    (build.game === 'poe1' && skillDb.flag('DamageIsLucky', flags | ModFlag.Hit, kwFlags)));
  const hasUnluckyHits = !isUnexcitingDmg && skillDb.flag('DamageIsUnlucky', flags | ModFlag.Hit, kwFlags);
  const hasLightningNoCritLucky = !isUnexcitingDmg && skillDb.flag('LightningNoCritLucky', flags | ModFlag.Hit, kwFlags);
  const hasCritLucky = !isUnexcitingDmg && skillDb.flag(['CritLucky', 'CritDamageLucky'], flags | ModFlag.Hit, kwFlags);
  let totalAvgHit = 0;
  let dominantDamageType: DamageType | undefined;
  let dominantDamageAvg = -1;
  let dominantPacketStatNames: string[] = ['Damage'];
  const enemyResistByType: Partial<Record<DamageType, number>> = {};
  // Actor routing strips the Enemy prefix from parsed modifiers on the enemy.
  // In PoE 2, Sacred Flame ("Enemies in your Presence...") is gated by `Condition:EnemyInPresence` on `skillDb`,
  // so `uniqueGearResult.enemyResistLowestElement` must also respect `EnemyInPresence`.
  const enemyResistLowestElement = Boolean(
    (uniqueGearResult?.enemyResistLowestElement &&
      (build.game !== 'poe2' || Boolean(skillDb.getEvalContext().conditions.EnemyInPresence))) ||
      skillDb.flag('EnemyResistLowestElement') ||
      groupEnemyDb.flag('ResistLowestElement', flags, kwFlags),
  );
  const effectiveEnemyResistByType: Partial<Record<DamageType, number>> = {};
  const resistModeByType: Partial<
    Record<DamageType, 'normal' | 'ignored' | 'crit_ignored' | 'inverted' | 'lowest' | 'highest'>
  > = {};
  const penetrationByType: Partial<Record<DamageType, number>> = {};
  const damageTakenIncByType: Partial<Record<DamageType, number>> = {};
  const damageTakenMoreByType: Partial<Record<DamageType, number>> = {};
  const fullyBrokenArmourDamageTakenByType: Partial<Record<DamageType, number>> = {};

  const { enabled: poe2ArmourBroken, fullyBroken: poe2ArmourFullyBroken,
    brokenAmount, canBreakBelowZero } = resolvePoe2ArmourBreak(build, skillDb, groupEnemyDb, flags, kwFlags);
  // PoE 2 1.0 Fully Broken Armour base 25% scales with FullyBrokenArmourEffect.
  // and applies to Physical (or all hits / specific elements via ArmourBreak*DamageTaken flags).
  const poe2ArmourBrokenEffect = poe2ArmourFullyBroken
    ? 25 * Math.max(0, 1 + skillDb.sum('INC', 'FullyBrokenArmourEffect', flags, kwFlags) / 100)
    : 0;
  const poe2ArmourBreakAllHits =
    poe2ArmourFullyBroken && skillDb.flag('FullyBrokenArmourIncreasesAllDamageFromHits', flags, kwFlags);

  // CalcOffence.lua rounds each damage type after conversion, before averaging or luck.
  const isPoe2V1HitRounding = !activeSkillData?.unscalableDamage && build.game === 'poe2' &&
    Boolean(build.tree.treeVersion) && !/^0[._]/.test(build.tree.treeVersion);
  const weaponStatSet = isAttack && !isNonWeaponAttack && !isUnarmedConcoction &&
    !/^0[._]/.test(build.tree.treeVersion) && chosenActiveInst?.skillIdAttr?.endsWith('Player') &&
    (activeDef.parts?.length || chosenActiveInst.statSetIndex);
  const roundHit = build.game === 'poe2' && !activeSkillData?.unscalableDamage &&
    (weaponStatSet || (isSpell && activeDef.skillTypes?.includes('InbuiltTrigger') &&
      (chosenActiveInst?.fromItem || activeSkillData?.fromItem)));
  let physicalMinScale = 1, physicalMaxScale = 1;
  for (const dt of DAMAGE_TYPES) {
    const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
    if (
      (dt === 'Physical' && dealNoPhys) ||
      (dt === 'Fire' && dealNoFire) ||
      (dt === 'Cold' && dealNoCold) ||
      (dt === 'Lightning' && dealNoLight) ||
      (isEle && dealNoEle) ||
      (dt === 'Chaos' && dealNoChaos) ||
      (dealNoNonPhys && dt !== 'Physical') ||
      (dealNoNonFire && dt !== 'Fire') ||
      (dealNoNonCold && dt !== 'Cold') ||
      (dealNoNonLight && dt !== 'Lightning') ||
      (dealNoNonChaos && dt !== 'Chaos')
    ) {
      damageByType[dt] = { min: 0, max: 0, average: 0 };
      continue;
    }
    let rawMin = 0;
    let rawMax = 0;
    let bestPacketAvgForType = -1;
    let bestPacketStatsForType: string[] = ['Damage', `${dt}Damage`];
    const typeMinMore =
      globalMinMore * skillDb.more([`${dt}MinDamage`, `Min${dt}Damage`], flags, kwFlags);
    const typeMaxMore =
      globalMaxMore * skillDb.more([`${dt}MaxDamage`, `Max${dt}Damage`], flags, kwFlags);
    for (const [mask, [pMin, pMax]] of packets[dt].entries()) {
      const statNames: string[] = ['Damage'];
      if ((mask & ELE_MASK) !== 0) statNames.push('ElementalDamage');
      for (const srcType of DAMAGE_TYPES) {
        if ((mask & DMG_BIT[srcType]) !== 0) {
          statNames.push(`${srcType}Damage`);
        }
      }
      const inc = skillDb.sum('INC', statNames, flags, kwFlags);
      const more = skillDb.more(statNames, flags, kwFlags);
      const mult = Math.max(0, 1 + inc / 100) * more;
      // Type-specific damage rolls follow the source through conversion, just
      // as increased/more damage does. Each source type is included once.
      const rollTypes = build.game === 'poe1' ? DAMAGE_TYPES.filter(type => (mask & DMG_BIT[type]) !== 0) : [];
      const packetMinMore = build.game === 'poe1' ? globalMinMore * skillDb.more(
        rollTypes.flatMap(type => [`${type}MinDamage`, `Min${type}Damage`]), flags, kwFlags) : typeMinMore;
      const packetMaxMore = build.game === 'poe1' ? globalMaxMore * skillDb.more(
        rollTypes.flatMap(type => [`${type}MaxDamage`, `Max${type}Damage`]), flags, kwFlags) : typeMaxMore;
      const pktMin = pMin * mult * packetMinMore;
      const pktMax = pMax * mult * packetMaxMore;
      const pktAvg = (pktMin + pktMax) / 2;
      if (pktAvg > bestPacketAvgForType) {
        bestPacketAvgForType = pktAvg;
        bestPacketStatsForType = statNames;
      }
      rawMin += pktMin;
      rawMax += pktMax;
    }
    if (roundHit || isPoe2V1HitRounding) {
      // A gain-only packet uses the same physical roll, with no second
      // independent roll. Converted types have their own rounded ranges.
      if (weaponStatSet && input.physicalOnly && dt !== 'Physical') {
        rawMin *= physicalMinScale;
        rawMax *= physicalMaxScale;
      } else {
        if (dt === 'Physical' && input.physicalOnly) {
          physicalMinScale = rawMin > 0 ? Math.round(rawMin) / rawMin : 1;
          physicalMaxScale = rawMax > 0 ? Math.round(rawMax) / rawMax : 1;
        }
        rawMin = Math.round(rawMin);
        rawMax = Math.round(rawMax);
      }
    }
    const typeLuckyChance = isUnexcitingDmg
      ? 0
      : hasLuckyHits
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              skillDb.sum('BASE', ['LuckyHitsChance', `${dt}LuckyHitsChance`], flags, kwFlags) / 100,
            ),
          );
    const critFracForRoll = neverCrit ? 0 : critChance / 100;
    const noCritShareForRoll =
      effectiveCritMultiplier > 0 ? (1 - critFracForRoll) / effectiveCritMultiplier : 1;
    const rawNormalAvg = (rawMin + rawMax) / 2;
    const rawLuckyAvg = (rawMin + 2 * rawMax) / 3;
    const rawAvg =
      typeLuckyChance > 0 && !hasUnluckyHits
        ? typeLuckyChance * rawLuckyAvg + (1 - typeLuckyChance) * rawNormalAvg
        : hasUnluckyHits && typeLuckyChance === 0
          ? rawMin + (rawMax - rawMin) / 3
          : hasCritLucky && dt === 'Lightning' && hasLightningNoCritLucky
            ? rawLuckyAvg
            : hasCritLucky
              ? noCritShareForRoll * rawNormalAvg + (1 - noCritShareForRoll) * rawLuckyAvg
              : dt === 'Lightning' && hasLightningNoCritLucky
                ? noCritShareForRoll * rawLuckyAvg + (1 - noCritShareForRoll) * rawNormalAvg
                : rawNormalAvg;
    preMitigationHitByType[dt] = rawAvg * effectiveCritMultiplier * doubleDamageMult;

    // Enemy mitigation (Resistances + Curses + Penetration; separate Non-Crit & Crit Enemy Armour PDR + Negative PDR)
    let enemyFactor = 1;
    let nonCritFactor: number | undefined;
    let critHitFactor: number | undefined;
    let typeDmgTakenInc = enemyGlobalDmgTakenInc;
    let typeDmgTakenMore = enemyGlobalDmgTakenMore;
    if (build.game === 'poe2' && (
      (dt === 'Chaos' && skillDb.flag('WitheredAppliesToChaosHits', flags, kwFlags)) ||
      (dt === 'Fire' && skillDb.flag(['WitheredAppliesToFireHits', 'WitheredAppliesToFire'], flags, kwFlags))
    )) {
      // Withered's DoT debuff applies to every actor, while this modifier only
      // grants the player-sourced stacks to the selected hit damage.  A minion's
      // Wither must therefore never amplify its owner's hit.
      // The historical Fire flag also retains the existing all-type DoT debuff;
      // adding FireDamageTaken here would incorrectly apply that debuff twice.
      const totalStacks = Math.min(10, Math.max(0, Math.floor(Math.max(
        Number(build.config.witheredStacks ?? 0),
        Number(groupEnemyDb.getEvalContext().multipliers.WitheredStack ?? 0),
      ))));
      const configuredPlayerStacks = build.config.witheredStacksFromYou;
      const gemCanWither = (def: ReturnType<typeof getGemById>): boolean => Boolean(
        def?.compiledMods?.some(mod => mod.name === 'CanWither' || mod.name === 'Condition:CanWither') ||
        def?.stats?.some(line => /inflict withered|withered on hit/i.test(line)),
      );
      const hasPlayerWitherSource = skillDb.flag(['CanWither', 'Condition:CanWither'], flags, kwFlags);
      const hasMinionWitherSource = build.skills.some(group => {
        if (!group.enabled) return false;
        if (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) return false;
        if (!isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) return false;
        const enabledEntries = group.gems
          .filter(gem => gem.enabled)
          .map(gem => ({ gem, def: getGemById('poe2', gem.gemId) }))
          .filter((entry): entry is { gem: (typeof group.gems)[number]; def: NonNullable<ReturnType<typeof getGemById>> } => Boolean(entry.def));
        const minionActives = enabledEntries.filter(({ def }) => def.category === 'active' &&
          (def.skillTypes?.includes('Minion') || def.tags?.includes('minion') || Boolean(def.minionBase)));
        if (minionActives.length === 0) return false;
        if (minionActives.some(({ def }) => gemCanWither(def))) return true;
        return enabledEntries.some(({ def: sup }) => sup.category === 'support' && gemCanWither(sup) &&
          minionActives.some(({ gem: activeGem, def: activeDefEntry }) => canSupportActiveSkill(sup, activeDefEntry, {
            activeIsFromItem: Boolean(activeGem.fromItem),
            effectiveSkillTypes: activeDefEntry.skillTypes ?? activeDefEntry.tags,
          })));
      });
      const playerStacks = typeof configuredPlayerStacks === 'number'
        ? Math.min(totalStacks, Math.max(0, Math.min(10, Math.floor(configuredPlayerStacks))))
        : (activeDef.minionBase || (hasMinionWitherSource && !hasPlayerWitherSource) ? 0 : totalStacks);
      const perStack = Math.floor(5 * Math.max(0, 1 + skillDb.sum('INC', 'WitherEffect', flags, kwFlags) / 100) + 1e-9);
      typeDmgTakenInc += playerStacks * perStack;
    }
    if (dt === 'Physical') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', 'PhysicalDamageTaken', flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more('PhysicalDamageTaken', flags, kwFlags);
      if (poe2ArmourFullyBroken) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
        if (poe2ArmourBrokenEffect > 0) fullyBrokenArmourDamageTakenByType[dt] = poe2ArmourBrokenEffect;
      }
      const configuredEnemyArmour = Math.max(0, build.config.enemyArmour);
      const enemyArmourBase =
        build.config.enemyArmour +
        groupEnemyDb.sum('BASE', 'Armour') +
        skillDb.sum('BASE', 'EnemyArmour', flags, kwFlags);
      const enemyArmourMult =
        Math.max(
          0,
          1 + (groupEnemyDb.sum('INC', 'Armour') + skillDb.sum('INC', 'EnemyArmour', flags, kwFlags)) / 100,
        ) *
        groupEnemyDb.more('Armour') *
        skillDb.more('EnemyArmour', flags, kwFlags);
      // Upstream PoB 2 CalcOffence.lua:4452-4455: below-zero floor uses only Config BASE armour,
      // while partial multiplierArmourBreak subtracts from BASE armour before INC/MORE scaling.
      const armourFloor = canBreakBelowZero ? -configuredEnemyArmour : 0;
      const eArm = !poe2ArmourBroken
        ? Math.max(0, enemyArmourBase * enemyArmourMult)
        : brokenAmount >= 1
          ? Math.max(armourFloor, (enemyArmourBase - brokenAmount) * enemyArmourMult)
          : armourFloor;
      const isEnemyCrushed =
        (skillDb.flag('CrushesEnemiesOnHit', flags, kwFlags) ||
          Boolean(build.config.rawInputs?.conditionEnemyCrushed) ||
          Boolean(groupEnemyDb.getEvalContext().conditions.Crushed));
      // Upstream PoB 2 CalcSetup.lua:106: Crushed enemies have -15% Physical Damage Reduction
      const crushedPdr = isEnemyCrushed ? -15 : 0;
      const baseEnemyPdr =
        (groupEnemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags) +
          skillDb.sum('BASE', 'EnemyPhysicalDamageReduction', flags, kwFlags) +
          crushedPdr) /
        100;
      const pdrFloor = build.game === 'poe2' ? -1.0 : 0;
      const pdrCap = 0.75;
      if ((eArm !== 0 || baseEnemyPdr !== 0) && rawAvg > 0) {
        // Fist of War modifies the physical hit before armour is evaluated.
        // Its damage multiplier is applied after this pass, so scale only the
        // hit used by the armour formula here, using the same exert attack rate.
        const armourHit = rawAvg * doubleDamageMult * poe1FistOfWarHitEffect;
        // Signed armour uses its magnitude in the denominator for both hit branches.
        const armourReduction = (hit: number) => eArm === 0 ? 0
          : eArm / (Math.abs(eArm) + ruleset.armourFormulaFactor * hit);
        const armPdrNonCrit = armourReduction(armourHit);
        const ignorePdr = skillDb.sum('BASE', 'ChanceToIgnoreEnemyPhysicalDamageReduction', flags, kwFlags);
        const legacyIgnorePdr = build.game === 'poe1'
          ? skillDb.sum('BASE', 'EnemyPhysicalDamageReductionIgnoreChance', flags, kwFlags) +
            groupEnemyDb.sum('BASE', 'PhysicalDamageReductionIgnoreChance', flags, kwFlags)
          : 0;
        let ignorePdrChance = Math.min(100, Math.max(0, ignorePdr + legacyIgnorePdr));
        if (ignorePdrChance > 0 && ignorePdrChance < 100) {
          const mode = build.config.rawInputs?.ChanceToIgnoreEnemyPhysicalDamageReductionMode;
          if (mode === 'MAX') ignorePdrChance = 100;
          else if (mode === 'MIN') ignorePdrChance = 0;
        }
        const fullyIgnorePdr = skillDb.flag('IgnoreEnemyPhysicalDamageReduction', flags, kwFlags);
        const partialIgnore = skillDb.sum('BASE', 'PartialIgnoreEnemyPhysicalDamageReduction', flags, kwFlags);
        const effectivePdr = (armourPdr: number) => {
          if (fullyIgnorePdr || ignorePdrChance >= 100) return 0;
          const pdr = Math.max(pdrFloor, Math.min(pdrCap, armourPdr + baseEnemyPdr));
          return pdr > 0 ? pdr * Math.max(0, 1 - (partialIgnore + ignorePdrChance) / 100) : pdr;
        };
        const pdrNonCrit = effectivePdr(armPdrNonCrit);
        const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
        if (eArm !== 0 && critFrac > 0 && critFactor > 1) {
          const armPdrCrit = armourReduction(armourHit * critFactor);
          const pdrCrit = effectivePdr(armPdrCrit);
          nonCritFactor = 1 - pdrNonCrit;
          critHitFactor = 1 - pdrCrit;
          const weightedPhys = (1 - critFrac) * (1 - pdrNonCrit) + critFrac * critFactor * (1 - pdrCrit);
          enemyFactor = weightedPhys / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - pdrNonCrit;
        }
      }
    } else if (dt === 'Fire' || dt === 'Cold' || dt === 'Lightning') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', ['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more(['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      if (
        poe2ArmourFullyBroken &&
        (poe2ArmourBreakAllHits || skillDb.flag(`ArmourBreak${dt}DamageTaken`, flags, kwFlags))
      ) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
        if (poe2ArmourBrokenEffect > 0) fullyBrokenArmourDamageTakenByType[dt] = poe2ArmourBrokenEffect;
      }
      const hasRakiata =
        linkedSupportNames.has("rakiata's flow") ||
        linkedSupportNames.has('rakiatas flow') ||
        skillDb.flag('InvertEnemyEleRes', flags, kwFlags);
      const invertEleResChance = hasRakiata
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              (skillDb.sum(
                'BASE',
                ['InvertEleResChance', 'HitsInvertEleResChance', 'InvertEnemyEleResChance'],
                flags,
                kwFlags,
              ) +
                skillDb.sum('BASE', [`Invert${dt}ResChance`, `HitsInvert${dt}ResChance`], flags, kwFlags)) /
                100,
            ),
          );
      const allEnemyEle = {
        Fire: build.config.enemyFireResist + curseFireRes,
        Cold: build.config.enemyColdResist + curseColdRes,
        Lightning:
          postUniqueRes?.enemyLightningResistOverride !== null &&
          postUniqueRes?.enemyLightningResistOverride !== undefined
            ? postUniqueRes.enemyLightningResistOverride
            : build.config.enemyLightningResist + curseLightRes,
      };
      if (build.game === 'poe2' && skillDb.getEvalContext().conditions.EnemyInPresence) {
        for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
          allEnemyEle[element] = groupEnemyDb.override(`${element}Resist`, flags, kwFlags) ??
            skillDb.override(`Enemy${element}Resist`, flags, kwFlags) ?? allEnemyEle[element];
        }
      }
      const baseEnemyRes = allEnemyEle[dt];
      const cannotElePenIgnore = build.game === 'poe2' && skillDb.flag('CannotElePenIgnore', flags, kwFlags);
      const pen = cannotElePenIgnore ? 0 :
        skillDb.sum('BASE', `${dt}Penetration`, flags, kwFlags) +
        skillDb.sum('BASE', 'ElementalPenetration', flags, kwFlags);
      enemyResistByType[dt] = Math.round(baseEnemyRes * 10) / 10;
      penetrationByType[dt] = Math.round(pen * 10) / 10;
      const poe2MinPen =
        build.game === 'poe2'
          ? (skillDb.override('ElementalPenetrationMinimum', flags, kwFlags) ?? 0)
          : undefined;
      const hitsIgnoreEleRes = !cannotElePenIgnore && (
        skillDb.flag(`Ignore${dt}Resistance`, flags, kwFlags) ||
        skillDb.flag('IgnoreElementalResistances', flags, kwFlags) ||
        skillDb.flag('IgnoreElementalResistance', flags, kwFlags) ||
        groupEnemyDb.flag(`SelfIgnore${dt}Resistance`, flags, kwFlags));
      const critIgnoresEleRes = !cannotElePenIgnore && (
        skillDb.flag('CritIgnoresEleRes', flags, kwFlags) ||
        skillDb.flag(`CritIgnores${dt}Res`, flags, kwFlags));
      const critIgnoresNonNegEleRes = !cannotElePenIgnore && skillDb.flag('CritIgnoresNonNegativeEleRes', flags, kwFlags);
      const hitsIgnoreNonNegEleRes = !cannotElePenIgnore && !hasRakiata && !invertEleResChance && baseEnemyRes >= 0 && (
        skillDb.flag('IgnoreNonNegativeEleRes', flags, kwFlags) ||
        skillDb.flag('HitsIgnoreNonNegativeEleResFrozen', flags, kwFlags) &&
        Boolean(build.config.rawInputs?.conditionEnemyFrozen || build.config.rawInputs?.conditionFrozen ||
          skillDb.getEvalContext().conditions.EnemyFrozen || groupEnemyDb.getEvalContext().conditions.Frozen));
      const effBaseEnemyRes = hitsIgnoreNonNegEleRes ? Math.min(0, baseEnemyRes) : baseEnemyRes;
      const nonCritElePen = cannotElePenIgnore ? 0 : skillDb.sum('BASE', 'NonCritElePen', flags, kwFlags);
      const critElePen = build.game === 'poe1' ? skillDb.sum('BASE', [`Crit${dt}Penetration`, 'CritElementalPenetration'], flags, kwFlags) : 0;
      let eleResMode: 'normal' | 'ignored' | 'crit_ignored' | 'inverted' | 'lowest' | 'highest' = 'normal';
      if (hitsIgnoreEleRes || hitsIgnoreNonNegEleRes) {
        enemyFactor = 1;
        eleResMode = 'ignored';
      } else if (hasRakiata || invertEleResChance > 0 || enemyResistLowestElement) {
        const resEval = (build.game === 'poe1' ? computePoe1HitEnemyResistance : computeEffectiveEnemyResistance)(effBaseEnemyRes, {
          element: dt,
          allElementalResists: allEnemyEle,
          penetrationPct: pen,
          allowPenetrationBelowResistFloor: build.game === 'poe1',
          ...(poe2MinPen !== undefined ? { minPenRes: poe2MinPen } : {}),
          invertEnemyEleRes: hasRakiata,
          invertChance: invertEleResChance,
          useLowestEleRes: enemyResistLowestElement,
          // Upstream PoB 2 CalcOffence.lua:3431 (`useThisResist`): Ignore<Type>Resistance on Crit (e.g. Choir of the Storm)
          // still sets enemy resistance to 0% even when Rakiata's Flow is linked.
          ignoreOnCrit: critIgnoresEleRes || (critIgnoresNonNegEleRes && effBaseEnemyRes > 0),
          critChancePct: neverCrit || noCritExtra ? 0 : critChance,
        });
        enemyFactor = resEval.damageMult;
        if (resEval.ignoredOnCrit && critChance >= 100) eleResMode = 'crit_ignored';
        else if (resEval.inverted) eleResMode = 'inverted';
        else if (resEval.usedLowest) eleResMode = 'lowest';
        else if (resEval.ignoredOnCrit) eleResMode = 'crit_ignored';
      } else {
        const minPenFloor = poe2MinPen ?? 0;
        const nonCritRes =
          build.game === 'poe2'
            ? (effBaseEnemyRes > minPenFloor ? Math.max(minPenFloor, Math.min(75, effBaseEnemyRes) - pen - nonCritElePen) : effBaseEnemyRes)
            : Math.min(75, effBaseEnemyRes) - pen - nonCritElePen;
        const critRes = critIgnoresEleRes
          ? 0
          : critIgnoresNonNegEleRes
            ? Math.min(0, effBaseEnemyRes)
            : build.game === 'poe2'
              ? (effBaseEnemyRes > minPenFloor ? Math.max(minPenFloor, Math.min(75, effBaseEnemyRes) - pen) : effBaseEnemyRes)
              : Math.min(75, effBaseEnemyRes) - pen - critElePen;
        if (critIgnoresEleRes || critIgnoresNonNegEleRes || nonCritElePen !== 0 || critElePen !== 0) {
          const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
          const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
          const nonCritMult = Math.max(0.05, 1 - nonCritRes / 100);
          const critMult = Math.max(0.05, 1 - critRes / 100);
          nonCritFactor = nonCritMult;
          critHitFactor = critMult;
          enemyFactor = ((1 - critFrac) * nonCritMult + critFrac * critFactor * critMult) / effectiveCritMultiplier;
          if (critIgnoresEleRes || (critIgnoresNonNegEleRes && effBaseEnemyRes > 0)) {
            eleResMode = 'crit_ignored';
          }
        } else {
          enemyFactor = 1 - nonCritRes / 100;
        }
      }
      const ignoreEleResChance = cannotElePenIgnore ? 0 : Math.min(
        1,
        Math.max(0, skillDb.sum('BASE', `ChanceToIgnore${dt}Resistance`, flags, kwFlags) / 100),
      );
      if (ignoreEleResChance > 0) {
        enemyFactor = (1 - ignoreEleResChance) * enemyFactor + ignoreEleResChance;
        if (nonCritFactor !== undefined) nonCritFactor = (1 - ignoreEleResChance) * nonCritFactor + ignoreEleResChance;
        if (critHitFactor !== undefined) critHitFactor = (1 - ignoreEleResChance) * critHitFactor + ignoreEleResChance;
        if (ignoreEleResChance >= 1) eleResMode = 'ignored';
      }
      effectiveEnemyResistByType[dt] = Math.round((1 - enemyFactor) * 1000) / 10;
      resistModeByType[dt] = eleResMode;
    } else if (dt === 'Chaos') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', 'ChaosDamageTaken', flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more('ChaosDamageTaken', flags, kwFlags);
      if (poe2ArmourBreakAllHits) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
        if (poe2ArmourBrokenEffect > 0) fullyBrokenArmourDamageTakenByType[dt] = poe2ArmourBrokenEffect;
      }
      const chaosPen = skillDb.sum('BASE', 'ChaosPenetration', flags, kwFlags);
      const baseChaosEnemyRes =
        preUniqueRes?.enemyChaosResistOverride !== null &&
        preUniqueRes?.enemyChaosResistOverride !== undefined
          ? preUniqueRes.enemyChaosResistOverride
          : Math.min(75, build.config.enemyChaosResist + curseChaosRes);
      enemyResistByType[dt] = Math.round(baseChaosEnemyRes * 10) / 10;
      penetrationByType[dt] = Math.round(chaosPen * 10) / 10;
      const hitsIgnoreChaosRes =
        skillDb.flag('IgnoreChaosResistance', flags, kwFlags) ||
        groupEnemyDb.flag('SelfIgnoreChaosResistance', flags, kwFlags);
      const usesLowestRes =
        build.game === 'poe1' &&
        skillDb.flag('ChaosDamageUsesLowestResistance', flags, kwFlags);
      let chaosResMode: 'normal' | 'ignored' | 'crit_ignored' | 'inverted' | 'lowest' | 'highest' = 'normal';
      if (hitsIgnoreChaosRes) {
        enemyFactor = 1;
        chaosResMode = 'ignored';
      } else if (
        usesLowestRes ||
        (build.game === 'poe1' && skillDb.flag('ChaosDamageUsesHighestResistance', flags, kwFlags))
      ) {
        const candRes: Array<{ el: 'Fire' | 'Cold' | 'Lightning' | 'Chaos'; res: number; pen: number }> = [
          {
            el: 'Fire',
            res: Math.min(75, build.config.enemyFireResist + curseFireRes),
            pen: skillDb.sum('BASE', ['FirePenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          {
            el: 'Cold',
            res: Math.min(75, build.config.enemyColdResist + curseColdRes),
            pen: skillDb.sum('BASE', ['ColdPenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          {
            el: 'Lightning',
            res:
              postUniqueRes?.enemyLightningResistOverride !== null &&
              postUniqueRes?.enemyLightningResistOverride !== undefined
                ? postUniqueRes.enemyLightningResistOverride
                : Math.min(75, build.config.enemyLightningResist + curseLightRes),
            pen: skillDb.sum('BASE', ['LightningPenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          { el: 'Chaos', res: baseChaosEnemyRes, pen: chaosPen },
        ];
        candRes.sort((a, b) => (usesLowestRes ? a.res - b.res : b.res - a.res));
        const lowest = candRes[0]!;
        const effRes = lowest.res - lowest.pen;
        enemyFactor = 1 - effRes / 100;
        chaosResMode = usesLowestRes ? 'lowest' : 'highest';
      } else {
        const effRes = baseChaosEnemyRes - chaosPen;
        enemyFactor = 1 - effRes / 100;
      }
      const ignoreChaosResChance = Math.min(
        1,
        Math.max(0, skillDb.sum('BASE', 'ChanceToIgnoreChaosResistance', flags, kwFlags) / 100),
      );
      if (ignoreChaosResChance > 0) {
        enemyFactor = (1 - ignoreChaosResChance) * enemyFactor + ignoreChaosResChance;
        if (ignoreChaosResChance >= 1) chaosResMode = 'ignored';
      }
      effectiveEnemyResistByType[dt] = Math.round((1 - enemyFactor) * 1000) / 10;
      resistModeByType[dt] = chaosResMode;
    }

    damageTakenIncByType[dt] = Math.round(typeDmgTakenInc * 10) / 10;
    damageTakenMoreByType[dt] = Math.round(typeDmgTakenMore * 1000) / 1000;
    const taken = Math.max(0, 1 + typeDmgTakenInc / 100) * typeDmgTakenMore;
    const finalMult = Math.max(0.05, enemyFactor) * taken;
    // PoB2 calcDamage rounds the roll before mitigation. Keep both leech
    // passes separate because armour and penetration can differ on a crit.
    if (leechRanges && rawMax > 0) {
      const normal = Math.max(0.05, nonCritFactor ?? enemyFactor) * taken * doubleDamageMult;
      const critical = Math.max(0.05, critHitFactor ?? enemyFactor) * taken * doubleDamageMult *
        (noCritExtra ? 1 : Math.max(1, critMultiplier / 100));
      leechRanges[dt] = {
        min: Math.round(rawMin) * normal, max: Math.round(rawMax) * normal,
        critMin: Math.round(rawMin) * critical, critMax: Math.round(rawMax) * critical,
      };
      if (ailmentHitAverages) {
        const range = leechRanges[dt]!;
        const roll = (min: number, max: number, passLucky: boolean) => {
          if (hasUnluckyHits && typeLuckyChance === 0 && !passLucky) return (2 * min + max) / 3;
          const lucky = hasUnluckyHits ? 0 : passLucky ? 1 : typeLuckyChance;
          return (min + max) / 2 + (max - min) * lucky / 6;
        };
        ailmentHitAverages.hit[dt] = roll(range.min, range.max, dt === 'Lightning' && hasLightningNoCritLucky);
        ailmentHitAverages.crit[dt] = roll(range.critMin, range.critMax, hasCritLucky);
      }
    }
    const min = (input.separateWeaponHit ? Math.round(rawMin) : rawMin) * finalMult;
    const max = (input.separateWeaponHit ? Math.round(rawMax) : rawMax) * finalMult;
    let average: number;
    if (typeLuckyChance > 0 && !hasUnluckyHits) {
      average = typeLuckyChance * ((min + 2 * max) / 3) + (1 - typeLuckyChance) * ((min + max) / 2);
    } else if (hasUnluckyHits && typeLuckyChance === 0) {
      average = min + (max - min) / 3;
    } else if (hasCritLucky && dt === 'Lightning' && hasLightningNoCritLucky) {
      average = (min + 2 * max) / 3;
    } else if (hasCritLucky) {
      const critFrac = neverCrit ? 0 : critChance / 100;
      const noCritShare = effectiveCritMultiplier > 0 ? (1 - critFrac) / effectiveCritMultiplier : 1;
      const luckyAvg = (min + 2 * max) / 3;
      const normalAvg = (min + max) / 2;
      average = noCritShare * normalAvg + (1 - noCritShare) * luckyAvg;
    } else if (dt === 'Lightning' && hasLightningNoCritLucky) {
      const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
      const noCritShare = effectiveCritMultiplier > 0 ? (1 - critFrac) / effectiveCritMultiplier : 1;
      const luckyAvg = (min + 2 * max) / 3;
      const normalAvg = (min + max) / 2;
      average = noCritShare * luckyAvg + (1 - noCritShare) * normalAvg;
    } else {
      average = (min + max) / 2;
    }
    // Retain the unrounded range for display until both hands have been averaged.
    damageByType[dt] = {
      min: input.separateWeaponHit ? rawMin * finalMult : Math.round(min),
      max: input.separateWeaponHit ? rawMax * finalMult : Math.round(max),
      average: Math.round(average * 100) / 100,
    };
    if (average > dominantDamageAvg) {
      dominantDamageAvg = average;
      dominantDamageType = dt;
      dominantPacketStatNames = bestPacketStatsForType;
    }
    totalAvgHit += average;
  }
  return {
    weaponBaseCrit, skillBaseCrit: resolvedSkillBaseCrit, baseCritChance: Math.round(baseCrit * 100) / 100,
    critIncPct: Math.round(critInc * 10) / 10, critMoreMult: Math.round(critMore * 1000) / 1000,
    enemyCritBonus, hasDiamondShrine, totalAvgHit,
    effectiveCritMultiplier, doubleDamageMult,
    doubleDamageChance: Math.round(effDoubleDamagePct * 10) / 10,
    tripleDamageChance: Math.round(tripleDamagePct * 10) / 10,
    preEffectiveCritChance, critChance, preMitigationHitByType,
    noCritExtra, critMultiplier, damageByType, leechRanges, ailmentHitAverages, rawPoe1CritMulti,
    isPoe1PerfectAgony,
    ...(dominantDamageType ? { dominantDamageType } : {}),
    dominantPacketStatNames,
    enemyResistByType,
    effectiveEnemyResistByType,
    resistModeByType,
    penetrationByType,
    damageTakenIncByType,
    damageTakenMoreByType,
    fullyBrokenArmourDamageTakenByType,
  };
}
