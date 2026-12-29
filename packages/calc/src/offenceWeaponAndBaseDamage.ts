/** Weapon/spell base damage, conversion and isolated gain-as-extra packets. */
import type { CompiledGemMod, SkillGroup, WeaponBaseStats, WeaponSetId } from '@webpob/core';
import type { DamagePackets } from './damageConversion.js';
import type { SocketedGemBonusRule } from './gemBonus.js';
import type { ResolvedSkillPartStats } from './multiPartAndMetaRuntime.js';
import type { SkillSpecialDamageResult } from './offenceUpgrade.js';
import {
  type EquipmentSlotId,
  getWeaponSetForSlot,
  getWeaponSetNodeIds,
  isSlotActiveForWeaponSet,
  ALL_WEAPON_SETS,
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type DamageType,
  type GemDefinition,
  type GemInstance,
  type Item,
  type PassiveNode,
} from '@webpob/core';
import { getGemById, getPoe2RunesData, getTreeForGame } from '@webpob/data';
import { computeSmallPassiveEffectMultiplier, scaleSmallPassiveMods } from './ascendancyMods.js';
import { getActiveWeapons, resolveGemLevelEntry } from './calcSharedHelpers.js';
import { addDamagePacket, convertDamage, DMG_BIT } from './damageConversion.js';
import { resolveGemBonuses } from './gemBonus.js';
import { hasPoe2AdditionalWeaponSet } from './poe2/weaponSets.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import {
  getPoe1SpellTotemLevel,
  getPoe1TotemBaseLife,
  resolvePoe1TotemLimit,
} from './multiPartAndMetaRuntime.js';
import { computeArchmageBonus, computeSkillSpecialDamage } from './offenceUpgrade.js';
import { type ActorModBuses } from './skillActorRuntime.js';
import { evaluatePoe2UnbakedSocketedRunes } from './timelessAndTattooRuntime.js';
import type { PostPoolUniqueResult } from './uniqueMechanicsRuntime.js';

export interface OffenceBaseDamageInput {
  build: Build;
  isAttack: boolean;
  isNonWeaponAttack?: boolean;
  isDualWield: boolean;
  mainWeaponStats: WeaponBaseStats | undefined;
  offWeaponStats: WeaponBaseStats | undefined;
  skillDb: ModDB;
  flags: number;
  kwFlags: number;
  activeSkillData: Record<string, string | number | boolean> | undefined;
  activeDef: GemDefinition;
  effectiveSkillTypeSet: Set<string>;
  usePartOverride: boolean;
  resolvedPartStats: ResolvedSkillPartStats | undefined;
  activeLevelEntry: { baseDamage?: Partial<Record<DamageType, [number, number]>>; attackDamageMultiplierPct?: number; damageEffectivenessPct?: number; manaCost?: number; stats?: string[]; compiledMods?: CompiledGemMod[]; skillData?: Record<string, number>; } | undefined;
  activeLevel: number;
  effectiveness: number;
  resolvedPartOrBaseDmg: Partial<Record<DamageType, [number, number]>> | undefined;
  levelFactor: number;
  activeNameLower: string;
  weaponStats: WeaponBaseStats | undefined;
  hollowPalmActive: boolean;
  activeWeapons: { main?: Item; off?: Item; };
  expandPoe2LocalRunes: ((slot: string, item: Item) => Item) | undefined;
  mainSlotLabel: EquipmentSlotId;
  groupEnemyDb: ModDB;
  compatibleSupportNames: Set<string>;
  mainGroup: SkillGroup;
  _defence: CalcDefenceOutput;
  postUniqueRes: PostPoolUniqueResult | undefined;
  activePowerCharges: number;
  xmlExplicitStages: number | undefined;
  supportCandidates: { gem: GemDefinition; instance: GemInstance; enabled: boolean; preScaledBySquire?: boolean; }[];
  baseBuses: ActorModBuses;
  socketedRules: SocketedGemBonusRule[];
  supportEffectiveLevels: Map<string, number>;
}
export interface OffenceBaseDamageResult {
  isShieldOffHandAttack: boolean;
  offHandSetMin: number | undefined;
  isUnarmedConcoction: boolean;
  linkedSupportNames: Set<string>;
  specialSkillDmg: SkillSpecialDamageResult;
  packets: DamagePackets;
  handPackets?: [DamagePackets, DamagePackets];
  forceMainHand: boolean;
  offHandAttackTimeMs: number | undefined;
  finalBaseMin: Record<DamageType, number>;
  finalBaseMax: Record<DamageType, number>;
  doubleHitsDualWield: boolean;
  finalBaseAvg: Record<DamageType, number>;
  effectiveness: number;
  /** Pre-flat weapon/skill base damage (already scaled by attack damage multiplier / level factor) for breakdown attribution. */
  preFlatBaseDamageByType: Record<DamageType, { min: number; max: number }>;
  /** Exact evaluated per-type flat added damage scale (including dual-wield main/off-hand scaling & double-hit). */
  flatScaleByType: Record<DamageType, number>;
}
export function computeOffenceBaseDamage(input: OffenceBaseDamageInput): OffenceBaseDamageResult {
  const {
    build, isAttack, isNonWeaponAttack, isDualWield, mainWeaponStats,
    offWeaponStats, skillDb, flags, kwFlags,
    activeSkillData, activeDef, effectiveSkillTypeSet, usePartOverride,
    resolvedPartStats, activeLevelEntry, activeLevel, resolvedPartOrBaseDmg,
    levelFactor, activeNameLower, weaponStats, hollowPalmActive,
    activeWeapons, expandPoe2LocalRunes, mainSlotLabel, groupEnemyDb,
    compatibleSupportNames, mainGroup, _defence, postUniqueRes,
    activePowerCharges, xmlExplicitStages, supportCandidates, baseBuses,
    socketedRules, supportEffectiveLevels,
  } = input;
  let { effectiveness } = input;
  const baseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const baseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  let dwHandWeaponBase:
    | {
        mainMin: Record<DamageType, number>;
        mainMax: Record<DamageType, number>;
        offMin: Record<DamageType, number>;
        offMax: Record<DamageType, number>;
        dwDiv: number;
      }
    | undefined;

  if (build.game === 'poe1' && isAttack && isDualWield && mainWeaponStats && offWeaponStats) {
    skillDb.setCondition('WieldingDifferentWeaponTypes', mainWeaponStats.weaponType !== offWeaponStats.weaponType);
  }
  const forceMainHand = build.game === 'poe1' && skillDb.flag('ForceMainHand', flags, kwFlags);
  const doubleHitsDualWield = Boolean(
    build.game === 'poe1' && isDualWield && !forceMainHand && activeSkillData?.doubleHitsWhenDualWielding,
  );
  const alternatingDualWield = Boolean(
    build.game === 'poe1' && isAttack && isDualWield && mainWeaponStats && offWeaponStats && !doubleHitsDualWield && !forceMainHand,
  );
  const handDamageScale = (dt: DamageType, hand: 'main' | 'off'): number => {
    if (!doubleHitsDualWield && !forceMainHand && !alternatingDualWield) return 1;
    const names = ['Damage', `${dt}Damage`, ...(['Fire', 'Cold', 'Lightning'].includes(dt) ? ['ElementalDamage'] : [])];
    const conditions = skillDb.getEvalContext().conditions;
    const previousMain = Boolean(conditions.MainHandAttack);
    const previousOff = Boolean(conditions.OffHandAttack);
    skillDb.setCondition('MainHandAttack', false);
    skillDb.setCondition('OffHandAttack', false);
    const ordinary = skillDb.more(names, flags, kwFlags) * Math.max(0, 1 + skillDb.sum('INC', names, flags, kwFlags) / 100);
    skillDb.setCondition('MainHandAttack', hand === 'main');
    skillDb.setCondition('OffHandAttack', hand === 'off');
    const handNames = [...names, hand === 'main' ? 'MainHandDamage' : 'OffHandDamage'];
    const specific = skillDb.more(handNames, flags, kwFlags) * Math.max(0, 1 + skillDb.sum('INC', handNames, flags, kwFlags) / 100);
    skillDb.setCondition('MainHandAttack', previousMain);
    skillDb.setCondition('OffHandAttack', previousOff);
    return ordinary > 0 ? specific / ordinary : 1;
  };
  const mainHandDamageScale = (dt: DamageType): number => handDamageScale(dt, 'main');
  if (build.game === 'poe2' && isDualWield && activeSkillData?.doubleHitsWhenDualWielding) {
    skillDb.addMod({
      name: 'DPS',
      type: 'MORE',
      value: 100,
      flags: 0,
      keywordFlags: 0,
      source: 'Hits with both weapons',
    });
  }
  const rawOffHandMin = activeSkillData?.setOffHandPhysicalMin ?? activeDef.skillData?.setOffHandPhysicalMin;
  const rawOffHandMax = activeSkillData?.setOffHandPhysicalMax ?? activeDef.skillData?.setOffHandPhysicalMax;
  const rawOffHandFireMin = activeSkillData?.setOffHandFireMin ?? activeDef.skillData?.setOffHandFireMin;
  const rawOffHandFireMax = activeSkillData?.setOffHandFireMax ?? activeDef.skillData?.setOffHandFireMax;
  const rawOffHandAtkTime = activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime;
  const offHandSetMin = typeof rawOffHandMin === 'number' ? rawOffHandMin : undefined;
  const offHandSetMax = typeof rawOffHandMax === 'number' ? rawOffHandMax : undefined;
  const offHandFireMin = typeof rawOffHandFireMin === 'number' ? rawOffHandFireMin : undefined;
  const offHandFireMax = typeof rawOffHandFireMax === 'number' ? rawOffHandFireMax : undefined;
  const offHandAttackTimeMs =
    typeof rawOffHandAtkTime === 'number' && rawOffHandAtkTime > 0
      ? rawOffHandAtkTime
      : undefined;
  const isParryWithoutShield =
    build.game === 'poe2' &&
    activeDef.id === 'poe2_parry' &&
    !skillDb.getEvalContext().conditions.UsingShield;
  const isShieldOffHandAttack =
    offHandSetMin !== undefined ||
    offHandFireMin !== undefined ||
    offHandAttackTimeMs !== undefined ||
    (build.game === 'poe2' && isAttack && effectiveSkillTypeSet.has('shieldskill') && !isParryWithoutShield);
  if (isShieldOffHandAttack) {
    skillDb.setCondition('OffHandAttack', true);
  }
  const isUnarmedConcoction =
    effectiveSkillTypeSet.has('requiresoffhandnotweapon') ||
    (build.game === 'poe2' && /\bconcoction\b/i.test(activeDef.name.en));

  if (isAttack) {
    const partAtkMultPct = usePartOverride ? resolvedPartStats?.attackDamageMultiplierPct : undefined;
    const eaExplosionBaseMultPct =
      build.game === 'poe1' &&
      activeDef.id === 'poe1_explosivearrow' &&
      (resolvedPartStats?.partIndex ?? mainGroup.skillPart ?? 1) !== 3 &&
      typeof activeSkillData?.baseMultiplier === 'number' &&
      activeSkillData.baseMultiplier > 0
        ? activeSkillData.baseMultiplier * 100
        : undefined;
    const baseAtkPct =
      eaExplosionBaseMultPct ??
      partAtkMultPct ??
      activeLevelEntry?.attackDamageMultiplierPct ??
      activeDef.attackDamageMultiplierPct ??
      100;
    const atkMult =
      activeLevelEntry || partAtkMultPct !== undefined || eaExplosionBaseMultPct !== undefined
        ? baseAtkPct / 100
        : (baseAtkPct / 100) * Math.pow(1.03, activeLevel - 20);
    // PoB 2 CalcOffence.lua:4131-4136: all PoE 2 attacks (including Concoctions) scale added flat damage by level-scaled `baseMultiplier` (`atkMult`)
    if (build.game === 'poe2') {
      effectiveness = atkMult;
    }
    if (build.game === 'poe2' && !isNonWeaponAttack && !isShieldOffHandAttack && !isUnarmedConcoction && activeWeapons.main) {
      const hands = isDualWield && activeWeapons.off ? [activeWeapons.main, activeWeapons.off] : [activeWeapons.main];
      for (const weapon of hands) {
        const mods = parseModLines([...weapon.implicits, ...weapon.explicits], weapon.name, { game: 'poe2' });
        for (const type of DAMAGE_TYPES) {
          const min = mods.find((mod) => mod.name === `Weapon${type}MinFromMana`);
          const max = mods.find((mod) => mod.name === `Weapon${type}MaxFromMana`);
          baseMin[type] += Math.ceil(_defence.mana * Number(min?.value ?? 0) / 100) * atkMult / hands.length;
          baseMax[type] += Math.ceil(_defence.mana * Number(max?.value ?? 0) / 100) * atkMult / hands.length;
        }
      }
    }
    if (isShieldOffHandAttack) {
      if (offHandSetMin !== undefined && offHandSetMax !== undefined) {
        baseMin.Physical += offHandSetMin * atkMult;
        baseMax.Physical += offHandSetMax * atkMult;
      }
      if (offHandFireMin !== undefined && offHandFireMax !== undefined) {
        baseMin.Fire += offHandFireMin * atkMult;
        baseMax.Fire += offHandFireMax * atkMult;
      }
      // `off_hand_minimum/maximum_added_physical_damage_per_15_shield_armour_and_evasion_rating` uses `statList` in PoB
      // so `cmods` has the per-15 base value without a single-stat PerStat tag; add remaining `(chunks - 1)` shield bonus here.
      const shieldArmEva =
        (skillDb.getEvalContext().stats['ArmourOnWeapon 2'] ?? 0) +
        (skillDb.getEvalContext().stats['EvasionOnWeapon 2'] ?? 0);
      const noShieldPhysicalScaling = skillDb.flag('Condition:ShieldThrowCrushNoArmourEvasion', flags, kwFlags);
      skillDb.setStat('ShieldArmourAndEvasion', noShieldPhysicalScaling ? 0 : shieldArmEva);
      const chunks15 = Math.floor(shieldArmEva / 15);
      const cmodsList = activeLevelEntry?.compiledMods ?? activeDef.compiledMods ?? [];
      // All damaging ShieldSkill entries carry authoritative off-hand base data.
      // Utility shield skills must not acquire fabricated weapon damage.
      if (build.game === 'poe2' && activeDef.id === 'poe2_parry') {
        // ParryPlayer combines local Armour and Evasion for Bucklers and Targes.
        const chunks = Math.floor(shieldArmEva / 5);
        baseMin.Physical += Math.round(3 * chunks * atkMult);
        baseMax.Physical += Math.round(4 * chunks * atkMult);
      } else if (!noShieldPhysicalScaling && chunks15 > 1) {
        const per15Min = cmodsList.find(
          (m) =>
            m.name === 'PhysicalMin' &&
            typeof m.value === 'number' &&
            m.tags?.some((t) => t.type === 'Condition' && t.var === 'OffHandAttack') &&
            !m.tags?.some((t) => t.type === 'PerStat'),
        );
        const per15Max = cmodsList.find(
          (m) =>
            m.name === 'PhysicalMax' &&
            typeof m.value === 'number' &&
            m.tags?.some((t) => t.type === 'Condition' && t.var === 'OffHandAttack') &&
            !m.tags?.some((t) => t.type === 'PerStat'),
        );
        if (per15Min && typeof per15Min.value === 'number') {
          baseMin.Physical += per15Min.value * (chunks15 - 1) * atkMult;
        }
        if (per15Max && typeof per15Max.value === 'number') {
          baseMax.Physical += per15Max.value * (chunks15 - 1) * atkMult;
        }
      }
    } else if (isUnarmedConcoction) {
      if (activeSkillData?.legacyAcidicBurst && build.classId === 'Ranger' && !activeWeapons.main &&
          !skillDb.flag('DealNoPhysical', flags, kwFlags)) {
        baseMin.Physical += 2 * atkMult;
        baseMax.Physical += 5 * atkMult;
      }
      const srcDmg = resolvedPartOrBaseDmg;
      if (srcDmg) {
        for (const dt of DAMAGE_TYPES) {
          const range = srcDmg[dt];
          if (range) {
            baseMin[dt] += range[0] * levelFactor;
            baseMax[dt] += range[1] * levelFactor;
          }
        }
      }
      // PoE 1 Poisonous Concoction / of Bouncing: Added Chaos Damage from highest-recovery equipped Life Flask
      // Official PoB1 (CalcSetup.lua / act_dex.lua): uses the flask's local recovery amount (base * quality * local inc)
      // scaled by `ChaosPerLifeFlaskPercent` (gem level scaling), and only when Part 2 ("Life") is active (not Part 1 "No Flask").
      if (
        build.game === 'poe1' &&
        activeNameLower.startsWith('poisonous concoction') &&
        (resolvedPartStats?.partIndex ?? 2) !== 1
      ) {
        let bestFlaskLife = 0;
        // CalcSetup uses Item.flaskData.lifeTotal, computed from local recovery and quality.
        // Global recovery/effect modifiers change recovery on use, not the flask's item amount.
        const lifeBases: Record<string, number> = {
          small: 70, medium: 150, large: 250, greater: 360, grand: 640,
          giant: 830, colossal: 1000, sacred: 1200, hallowed: 1990,
          sanctified: 1460, divine: 2400, eternal: 2080,
        };
        for (const fSlot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) {
          const fId = build.equipped[fSlot];
          const fItem = fId ? build.items[fId] : undefined;
          if (!fItem || !/life flask/i.test(fItem.baseName)) continue;
          const bn = fItem.baseName.toLowerCase();
          const baseType = bn.match(/\b(\w+) life flask\b/)?.[1] ?? '';
          const rawBase = lifeBases[baseType] ?? 0;
          let localRecInc = 0;
          for (const fl of [...fItem.implicits, ...fItem.explicits]) {
            const mInc = fl.match(/(\d+)%\s+increased\s+(?:Amount\s+Recovered|Life\s+Recovered)/i);
            if (mInc) localRecInc += Number(mInc[1]);
            const mRed = fl.match(/(\d+)%\s+reduced\s+(?:Amount\s+Recovered|Life\s+Recovered)/i);
            if (mRed) localRecInc -= Number(mRed[1]);
          }
          const qualMult = 1 + Math.max(0, fItem.quality || 0) / 100;
          const totalRec = rawBase * qualMult * Math.max(0, 1 + localRecInc / 100);
          if (totalRec > bestFlaskLife) bestFlaskLife = totalRec;
        }
        if (bestFlaskLife > 0) {
          const gemFlaskPct = skillDb.sum('BASE', 'ChaosPerLifeFlaskPercent', flags, kwFlags);
          const flaskPct =
            gemFlaskPct > 0
              ? gemFlaskPct / 100
              : activeNameLower.includes('bouncing')
                ? 0.18
                : 0.09;
          const flatFlaskChaos = bestFlaskLife * flaskPct;
          baseMin.Chaos += flatFlaskChaos;
          baseMax.Chaos += flatFlaskChaos;
        }
      }
    } else if (typeof activeSkillData?.setMainHandPhysicalMin === 'number' &&
      typeof activeSkillData.setMainHandPhysicalMax === 'number') {
      baseMin.Physical += activeSkillData.setMainHandPhysicalMin * atkMult;
      baseMax.Physical += activeSkillData.setMainHandPhysicalMax * atkMult;
    } else if (!isNonWeaponAttack && isDualWield && mainWeaponStats && offWeaponStats) {
      const dwDiv = doubleHitsDualWield || forceMainHand ? 1 : 2;
      const mainPhysicalScale = handDamageScale('Physical', 'main');
      const offPhysicalScale = handDamageScale('Physical', 'off');
      const mainPhysMin = mainWeaponStats.physicalMin * mainPhysicalScale * atkMult;
      const mainPhysMax = mainWeaponStats.physicalMax * mainPhysicalScale * atkMult;
      const offPhysMin = (forceMainHand ? 0 : offWeaponStats.physicalMin * offPhysicalScale) * atkMult;
      const offPhysMax = (forceMainHand ? 0 : offWeaponStats.physicalMax * offPhysicalScale) * atkMult;
      baseMin.Physical += (mainPhysMin + offPhysMin) / dwDiv;
      baseMax.Physical += (mainPhysMax + offPhysMax) / dwDiv;
      const handMainMin: Record<DamageType, number> = { Physical: mainPhysMin, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
      const handMainMax: Record<DamageType, number> = { Physical: mainPhysMax, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
      const handOffMin: Record<DamageType, number> = { Physical: offPhysMin, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
      const handOffMax: Record<DamageType, number> = { Physical: offPhysMax, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
      for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const mRange = mainWeaponStats.elementalDamage?.[dt];
        const oRange = forceMainHand ? undefined : offWeaponStats.elementalDamage?.[dt];
        if (mRange || oRange) {
          const thrownPct = build.game === 'poe2' && dt !== 'Chaos'
            ? skillDb.sum('BASE', `ThrownWeapon${dt}DamagePctAsAdded${dt}`, flags, kwFlags) : 0;
          const localMultiplier = 1 + thrownPct / 100;
          const mainScale = handDamageScale(dt, 'main') * localMultiplier;
          const offScale = handDamageScale(dt, 'off') * localMultiplier;
          handMainMin[dt] = (mRange?.[0] ?? 0) * mainScale * atkMult;
          handMainMax[dt] = (mRange?.[1] ?? 0) * mainScale * atkMult;
          handOffMin[dt] = (oRange?.[0] ?? 0) * offScale * atkMult;
          handOffMax[dt] = (oRange?.[1] ?? 0) * offScale * atkMult;
          baseMin[dt] += (handMainMin[dt] + handOffMin[dt]) / dwDiv;
          baseMax[dt] += (handMainMax[dt] + handOffMax[dt]) / dwDiv;
        }
      }
      if (!forceMainHand) {
        dwHandWeaponBase = {
          mainMin: handMainMin,
          mainMax: handMainMax,
          offMin: handOffMin,
          offMax: handOffMax,
          dwDiv,
        };
      }
    } else {
      const wMin = Number(activeSkillData?.setMainHandPhysicalMin ?? weaponStats?.physicalMin ?? (hollowPalmActive ? 2 : 15));
      const wMax = Number(activeSkillData?.setMainHandPhysicalMax ?? weaponStats?.physicalMax ?? (hollowPalmActive ? 5 : 30));
      if (!isNonWeaponAttack && !skillDb.flag('DealNoPhysical', flags, kwFlags)) {
        baseMin.Physical += wMin * atkMult;
        baseMax.Physical += wMax * atkMult;
      }
      // PoE 2 Amazon Penetrate: "Gain Added Physical Damage equal to 25% of the Accuracy Rating on the Weapon"
      // Guard against double-counting when ascendancyMods.ts already emitted AmazonPenetrateWeaponAccPct.
      if (
        build.game === 'poe2' && !isNonWeaponAttack &&
        activeWeapons.main &&
        skillDb.sum('BASE', 'AmazonPenetrateWeaponAccPct') === 0
      ) {
        const accAsPhysPct = skillDb.sum('BASE', 'WeaponAccuracyAsAddedPhysPct', flags, kwFlags);
        if (accAsPhysPct > 0) {
          const expandedMain = expandPoe2LocalRunes
            ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
            : activeWeapons.main;
          let weaponLocalAcc = 0;
          const mainEnchants = (expandedMain as { enchants?: string[] }).enchants ?? [];
          for (const rawL of [...mainEnchants, ...expandedMain.implicits, ...expandedMain.explicits]) {
            const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
            const mAcc = cl.match(/^\+(\d+)\s+to\s+Accuracy\s+Rating$/i);
            if (mAcc) weaponLocalAcc += Number(mAcc[1]);
          }
          // Include unbaked local weapon runes (e.g. Greater Vision Rune: +120 Accuracy Rating, isLocalBaked=false)
          const runeDs = getPoe2RunesData();
          if (runeDs) {
            const unbakedRuneRes = evaluatePoe2UnbakedSocketedRunes(
              [{ slot: mainSlotLabel, item: expandedMain }],
              build.game,
              { datasetRunes: runeDs },
            );
            for (const entry of unbakedRuneRes.addedStatLines) {
              for (const rawL of entry.lines) {
                const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
                const mAcc = cl.match(/^\+?(\d+)\s+to\s+Accuracy\s+Rating$/i);
                if (mAcc) weaponLocalAcc += Number(mAcc[1]);
              }
            }
          }
          if (weaponLocalAcc > 0) {
            const addedPhys = Math.floor((weaponLocalAcc * accAsPhysPct) / 100 + 1e-9);
            baseMin.Physical += addedPhys * atkMult;
            baseMax.Physical += addedPhys * atkMult;
          }
        }
      }
      if (!isNonWeaponAttack && weaponStats?.elementalDamage) {
        for (const [el, range] of Object.entries(weaponStats.elementalDamage)) {
          if (!range) continue;
          const dt = el as DamageType;
          const thrownPct = build.game === 'poe2' && (dt === 'Fire' || dt === 'Cold' || dt === 'Lightning')
            ? skillDb.sum('BASE', `ThrownWeapon${dt}DamagePctAsAdded${dt}`, flags, kwFlags) : 0;
          baseMin[dt] += range[0] * (1 + thrownPct / 100) * atkMult;
          baseMax[dt] += range[1] * (1 + thrownPct / 100) * atkMult;
        }
      }
      const srcDmg = resolvedPartOrBaseDmg;
      if (srcDmg) {
        for (const dt of DAMAGE_TYPES) {
          const range = srcDmg[dt];
          if (range) {
            baseMin[dt] += range[0] * levelFactor;
            baseMax[dt] += range[1] * levelFactor;
          }
        }
      }
    }
  } else if (resolvedPartOrBaseDmg) {
    const srcDmg = resolvedPartOrBaseDmg;
    for (const dt of DAMAGE_TYPES) {
      const range = srcDmg[dt];
      if (range) {
        baseMin[dt] += range[0] * levelFactor;
        baseMax[dt] += range[1] * levelFactor;
      }
    }
  }
  if (build.game === 'poe1') {
    for (const type of DAMAGE_TYPES) {
      baseMin[type] += skillDb.sum('BASE', `SkillBase${type}Min`, flags, kwFlags);
      baseMax[type] += skillDb.sum('BASE', `SkillBase${type}Max`, flags, kwFlags);
      // Marks add damage to the hit after the skill's damage effectiveness.
      baseMin[type] += groupEnemyDb.sum('BASE', `Self${type}Min`, flags, kwFlags);
      baseMax[type] += groupEnemyDb.sum('BASE', `Self${type}Max`, flags, kwFlags);
    }
  }
  // Supplement any missing damage types from `activeSkillData` (e.g. PoE 2 Cold-Infused Spark, Penance Brand, item skills)
  if (activeSkillData) {
    for (const dt of DAMAGE_TYPES) {
      const sMin = activeSkillData[`${dt}Min`];
      const sMax = activeSkillData[`${dt}Max`];
      if (typeof sMin === 'number' && typeof sMax === 'number' && (sMin > 0 || sMax > 0)) {
        if (baseMin[dt] === 0 && baseMax[dt] === 0) {
          baseMin[dt] = sMin;
          baseMax[dt] = sMax;
        }
      }
    }
    // PoE 1 Blade Blast of Dagger Detonation (`gainPercentBaseDaggerDamageToSpells`, e.g. 675% of main-hand dagger base damage)
    const daggerPct = activeSkillData.gainPercentBaseDaggerDamageToSpells;
    if (build.game === 'poe1' && !isAttack && typeof daggerPct === 'number' && daggerPct > 0) {
      const daggerWeapons = [
        { stats: mainWeaponStats, item: activeWeapons.main },
        { stats: offWeaponStats, item: activeWeapons.off },
      ].filter(({ stats, item }) => stats && (stats.weaponType === 'Dagger' ||
        [...(item?.implicits ?? []), ...(item?.explicits ?? [])].some((line) => /Counts as all One Handed Melee Weapon Types/i.test(line))));
      const mult = daggerPct / 100 / Math.max(1, daggerWeapons.length);
      for (const dt of DAMAGE_TYPES) {
        const ranges = daggerWeapons.map(({ stats }) => dt === 'Physical'
          ? [stats!.physicalMin, stats!.physicalMax]
          : stats!.elementalDamage?.[dt] ?? [0, 0]);
        baseMin[dt] += Math.floor(ranges.reduce((sum, range) => sum + range[0]!, 0) * mult);
        baseMax[dt] += Math.floor(ranges.reduce((sum, range) => sum + range[1]!, 0) * mult);
      }
    }
  }

  // Supplement any missing PoE 2 non-attack hit base damage listed in `stats`
  // when compact gem export omitted `baseDamage` (e.g. `Blazing Glare`: "Deals 300 to 520 Fire Damage").
  if (build.game === 'poe2' && !isAttack) {
    const statLines = activeLevelEntry?.stats ?? activeDef.stats ?? [];
    for (const line of statLines) {
      const m = line.trim().match(/^Deals\s+([\d.]+)\s+to\s+([\d.]+)\s+(Physical|Fire|Cold|Lightning|Chaos)\s+Damage$/i);
      if (!m) continue;
      const dt = (m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1).toLowerCase()) as DamageType;
      if (baseMin[dt] === 0 && baseMax[dt] === 0) {
        baseMin[dt] = Number(m[1]) * levelFactor;
        baseMax[dt] = Number(m[2]) * levelFactor;
      }
    }
  }

  // Detect active special support / buff gems (Rakiata's Flow, Garukhan's Resolve, Archmage, Ephemeral Edge, Righteous Fire)
  const linkedSupportNames = new Set<string>(compatibleSupportNames);
  if (build.game === 'poe1' && isAttack) {
    if (linkedSupportNames.has('damage on full life') && !skillDb.flag('ChaosInoculation')) {
      skillDb.setCondition('FullLife', Boolean(build.config.conditionFullLife || build.config.rawInputs?.conditionFullLife));
    }
    const feedingFrenzy = build.config.rawInputs?.feedingFrenzyFeedingFrenzyActive === true && build.skills.some((group) => group.enabled && group.gems.some((gem) =>
      gem.enabled && gem.gemId === 'poe1_supportfeedingfrenzy' && gem.enableGlobal1 !== false));
    if (feedingFrenzy) skillDb.addMod({ name: 'Speed', type: 'INC', value: 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Feeding Frenzy' });
  }
  let archmageLevel = 0;
  for (const gi of mainGroup.gems) {
    if (!gi.enabled) continue;
    const d = getGemById(build.game, gi.gemId);
    if (!d) continue;
    const lowerEn = d.name.en.trim().toLowerCase();
    linkedSupportNames.add(lowerEn);
    if (lowerEn === 'archmage' || lowerEn === 'archmage support') {
      archmageLevel = Math.max(archmageLevel, gi.level);
    }
  }
  if (build.game === 'poe2' && archmageLevel === 0) {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (
        grp.weaponSets &&
        grp.weaponSets.length > 0 &&
        !grp.weaponSets.includes(build.activeWeaponSet)
      ) {
        continue;
      }
      if (grp.slot) {
        if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      }
      for (const gi of grp.gems) {
        if (!gi.enabled) continue;
        const d = getGemById(build.game, gi.gemId);
        if (d && d.name.en.trim().toLowerCase() === 'archmage') {
          archmageLevel = Math.max(archmageLevel, gi.level);
        }
      }
    }
  }
  let rfBuffLevel = 0;
  let rfArcaneDevotionLevel = 0;
  if (build.game === 'poe1' && activeDef.name.en.trim().toLowerCase() !== 'righteous fire') {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gi of grp.gems) {
        if (!gi.enabled) continue;
        const d = getGemById(build.game, gi.gemId);
        const dn = d?.name.en.trim().toLowerCase();
        if (dn === 'righteous fire') {
          rfBuffLevel = Math.max(rfBuffLevel, gi.level);
        } else if (dn === 'righteous fire of arcane devotion') {
          rfArcaneDevotionLevel = Math.max(rfArcaneDevotionLevel, gi.level);
        }
      }
    }
  }
  if (rfBuffLevel > 0 && !isAttack) {
    const alreadyHasRfSpellMore = skillDb
      .calcStat('Damage', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('righteous fire'));
    if (!alreadyHasRfSpellMore) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 20 + (rfBuffLevel - 1),
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: `Righteous Fire (Lv.${rfBuffLevel})`,
      });
    }
  }
  if (
    rfArcaneDevotionLevel > 0 &&
    !isAttack &&
    _defence.lifeUnreserved > 1 &&
    _defence.mana > 0
  ) {
    const alreadyHasRfArcCastMore = skillDb
      .calcStat('Speed', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('righteous fire'));
    if (!alreadyHasRfArcCastMore) {
      skillDb.addMod({
        name: 'Speed',
        type: 'MORE',
        value: 5 + (rfArcaneDevotionLevel - 1),
        flags: ModFlag.Cast,
        keywordFlags: 0,
        source: `Righteous Fire of Arcane Devotion (Lv.${rfArcaneDevotionLevel})`,
      });
    }
  }

  const hasEphemeralEdge = build.game === 'poe2' &&
    activeWeapons.main?.name.trim().toLowerCase() === 'ephemeral edge';
  const ephemeralAlreadyApplied = (postUniqueRes?.ephemeralEdgeLightningMax ?? 0) > 0;
  const isDetonateDeadHandledByPart = Boolean(resolvedPartStats?.corpseExplosionDamageType);
  const hasCompiledSkillMods = Boolean(
    (activeLevelEntry?.compiledMods ?? activeDef.compiledMods)?.length ||
      activeLevelEntry?.skillData ||
      activeDef.skillData,
  );
  const hasSkillDotData = Boolean(
    activeSkillData &&
      (typeof activeSkillData.PhysicalDot === 'number' ||
        typeof activeSkillData.FireDot === 'number' ||
        typeof activeSkillData.ColdDot === 'number' ||
        typeof activeSkillData.LightningDot === 'number' ||
        typeof activeSkillData.ChaosDot === 'number' ||
        activeSkillData.dotDamageByType),
  );
  const flickExtraPowerCharge =
    build.game === 'poe2' &&
    activeNameLower === 'flicker strike' &&
    weaponStats?.weaponType === 'Quarterstaff' &&
    skillDb.flag('QuarterstaffSkillsConsumeAdditionalPowerCharge', flags, kwFlags)
      ? 1
      : 0;
  const specialSkillDmg = computeSkillSpecialDamage(
    isDetonateDeadHandledByPart ? '__dd_handled_by_part__' : activeDef.name.en,
    build.game,
    {
      gemLevel: activeLevel,
      enemyLevel: build.config.enemyLevel,
      maxLife: _defence.life,
      maxMana: _defence.mana,
      maxEs: _defence.energyShield,
      ephemeralEdge: isAttack && hasEphemeralEdge && !ephemeralAlreadyApplied && !postUniqueRes?.energyBlade?.active,
      powerCharges: activePowerCharges > 0 ? activePowerCharges + flickExtraPowerCharge : 0,
      stages:
        xmlExplicitStages ??
        (build.game === 'poe1' && activeNameLower === 'vaal flameblast' ? 15 : undefined),
      isChannelling: activeDef.tags.some((t) => t.toLowerCase() === 'channelling'),
      hasCompiledSkillMods,
      hasSkillDotData,
    },
  );
  for (const dt of DAMAGE_TYPES) {
    const extraRange = specialSkillDmg.flatAddedDamage[dt];
    if (extraRange) {
      baseMin[dt] += extraRange.min;
      baseMax[dt] += extraRange.max;
    }
  }
  if (specialSkillDmg.hitMoreMult !== 1) {
    skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: (specialSkillDmg.hitMoreMult - 1) * 100,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: `${activeDef.name.en} Stage/Skill Multiplier`,
    });
  }

  // PoE 1 Archmage fallback; compiled modifiers already use the effective support level.
  if (build.game === 'poe1' && archmageLevel > 0 && !isAttack) {
    const lMaxEntry = skillDb.entriesByPrefix('LightningMax').find(([k]) => k === 'LightningMax');
    const hasArchmageFlat = Boolean(
      lMaxEntry && lMaxEntry[1].some((m) => m.type === 'BASE' && /archmage/i.test(m.source)),
    );
    const am = computeArchmageBonus('poe1', _defence.manaUnreserved, archmageLevel);
    if (!hasArchmageFlat && am.flatLightningMax > 0) {
      baseMin.Lightning += am.flatLightningMin * effectiveness;
      baseMax.Lightning += am.flatLightningMax * effectiveness;
    }
  }
  // PoE 1 Mind of the Council: Attacks have Added Lightning Damage equal to X% of Maximum Mana
  if (build.game === 'poe1' && isAttack && _defence.mana > 0) {
    const motcPct = skillDb.sum('BASE', 'MindOfTheCouncilManaPct', flags, kwFlags);
    if (motcPct > 0) {
      const motcFlat = Math.floor((_defence.mana * motcPct) / 100);
      baseMin.Lightning += motcFlat * effectiveness;
      baseMax.Lightning += motcFlat * effectiveness;
    }
  }

  // PoE 1 Sacrifice Support (`sacrificeLifePercent` * `sacrificeLifeAsChaos` -> flat Chaos Spell Damage)
  if (build.game === 'poe1' && !isAttack && compatibleSupportNames.has('sacrifice') && _defence.life > 1) {
    if ((kwFlags & KeywordFlag.Totem) !== 0) {
      skillDb.setStat('ActiveTotemLimit', resolvePoe1TotemLimit(skillDb, flags, kwFlags,
        compatibleSupportNames.has('ballista totem') || effectiveSkillTypeSet.has('totemsareballistae')));
    }
    const sacEntry = supportCandidates.find((s) => s.gem.id === 'poe1_supportsacrifice');
    const sacBonus = sacEntry ? resolveGemBonuses(sacEntry.gem, baseBuses.playerDb, socketedRules) : undefined;
    const sacLv = sacEntry
      ? supportEffectiveLevels.get(sacEntry.gem.id) ?? Math.min(40, Math.max(1, sacEntry.instance.level + (sacBonus?.levelBonus ?? 0)))
      : 20;
    const sacLvData = sacEntry ? resolveGemLevelEntry(sacEntry.gem, sacLv)?.skillData : undefined;
    const sacLifePct = Number(
      sacLvData?.sacrificeLifePercent ?? sacEntry?.gem.skillData?.sacrificeLifePercent ?? 20,
    );
    const sacAsChaos = Number(
      sacLvData?.sacrificeLifeAsChaos ?? sacEntry?.gem.skillData?.sacrificeLifeAsChaos ?? 54,
    );
    const sacrificeLife = (kwFlags & KeywordFlag.Totem) !== 0
      ? Math.round(getPoe1TotemBaseLife(Number(activeSkillData?.totemLevel ?? getPoe1SpellTotemLevel(activeLevel))) *
          Math.max(0, 1 + skillDb.sum('INC', 'TotemLife', flags, kwFlags) / 100) *
          skillDb.more('TotemLife', flags, kwFlags))
      : _defence.lifeUnreserved;
    const sacChaos = Math.floor(sacrificeLife * (sacLifePct / 100) * (sacAsChaos / 100));
    if (sacChaos > 0) {
      baseMin.Chaos += sacChaos * effectiveness;
      baseMax.Chaos += sacChaos * effectiveness;
    }
  }

  // Battlemage uses the resolved weapon, including an active Energy Blade transform.
  if (build.game === 'poe1' && !isAttack && mainWeaponStats && skillDb.flag('Battlemage')) {
    const ratio = (skillDb.max('MainHandWeaponDamageAppliesToSpells', flags, kwFlags) ?? 100) / 100;
    baseMin.Physical += Math.floor(mainWeaponStats.physicalMin * ratio) * effectiveness;
    baseMax.Physical += Math.floor(mainWeaponStats.physicalMax * ratio) * effectiveness;
    for (const dt of ['Lightning', 'Cold', 'Fire', 'Chaos'] as const) {
      const range = mainWeaponStats.elementalDamage?.[dt];
      if (range) {
        baseMin[dt] += Math.floor(range[0] * ratio) * effectiveness;
        baseMax[dt] += Math.floor(range[1] * ratio) * effectiveness;
      }
    }
  }

  // PoE 1 Spellblade Support (adds 1H melee weapon / Energy Blade damage to Spells)
  if (
    build.game === 'poe1' &&
    !isAttack &&
    compatibleSupportNames.has('spellblade') &&
    mainWeaponStats &&
    !mainWeaponStats.twoHanded &&
    mainWeaponStats.weaponType !== 'Wand' &&
    mainWeaponStats.weaponType !== 'Bow'
  ) {
    const sbEntry = supportCandidates.find((s) => s.gem.id === 'poe1_supportspellblade');
    const sbLv = sbEntry ? Math.min(40, Math.max(1, sbEntry.instance.level)) : 20;
    const sbLvData = sbEntry ? resolveGemLevelEntry(sbEntry.gem, sbLv)?.skillData : undefined;
    const sbPct = Number(
      sbLvData?.spellbladeWeaponDamagePct ??
        sbEntry?.gem.skillData?.spellbladeWeaponDamagePct ??
        (115 + Math.min(20, sbLv) + Math.max(0, sbLv - 20) * 1.5),
    );
    const sbMult = (sbPct / 100) * effectiveness;
    baseMin.Physical += mainWeaponStats.physicalMin * sbMult;
    baseMax.Physical += mainWeaponStats.physicalMax * sbMult;
    if (mainWeaponStats.elementalDamage) {
      for (const [el, rng] of Object.entries(mainWeaponStats.elementalDamage)) {
        if (!rng) continue;
        const dt = el as DamageType;
        baseMin[dt] += rng[0] * sbMult;
        baseMax[dt] += rng[1] * sbMult;
      }
    }
  }

  // PoE 1 Spellslinger (upstream CalcOffence.lua:917-926 & act_int.lua:17228-17275)
  if (
    build.game === 'poe1' &&
    !isAttack &&
    (skillDb.flag('Condition:SupportedBySpellslinger') ||
      linkedSupportNames.has('spellslinger') ||
      mainGroup.gems.some((g) => g.enabled && getGemById('poe1', g.gemId)?.id === 'poe1_spellslinger'))
  ) {
    const ssGem = mainGroup.gems.find((g) => {
      if (!g.enabled) return false;
      const gd = getGemById('poe1', g.gemId);
      const gn = (gd?.name.en ?? '').trim().toLowerCase();
      return gd?.id === 'poe1_spellslinger' || gd?.id === 'poe1_supportspellslinger' || gn === 'spellslinger' || gn === 'spellslinger support';
    });
    const ssLv = Math.max(1, ssGem?.level ?? 20);
    const ssQual = Math.max(0, ssGem?.quality ?? 0);
    const wandPct = (ssLv <= 30 ? 60 + (ssLv - 1) * 6 : 234 + (ssLv - 30) * 3) + ssQual;
    const wandMult = wandPct / 100;
    const wands = [mainWeaponStats, offWeaponStats].filter(
      (w): w is NonNullable<typeof w> => Boolean(w && w.weaponType === 'Wand'),
    );
    const wandDiv = wands.length === 2 ? 2 : 1;
    if (wands.length > 0) {
      let physMin = 0;
      let physMax = 0;
      const eleMins: Partial<Record<DamageType, number>> = {};
      const eleMaxs: Partial<Record<DamageType, number>> = {};
      for (const w of wands) {
        physMin += w.physicalMin;
        physMax += w.physicalMax;
        if (w.elementalDamage) {
          for (const [el, rng] of Object.entries(w.elementalDamage)) {
            if (!rng) continue;
            const dt = el as DamageType;
            eleMins[dt] = (eleMins[dt] ?? 0) + rng[0];
            eleMaxs[dt] = (eleMaxs[dt] ?? 0) + rng[1];
          }
        }
      }
      baseMin.Physical += Math.floor((physMin / wandDiv) * wandMult) * effectiveness;
      baseMax.Physical += Math.floor((physMax / wandDiv) * wandMult) * effectiveness;
      for (const dt of Object.keys(eleMins) as DamageType[]) {
        baseMin[dt] += Math.floor(((eleMins[dt] ?? 0) / wandDiv) * wandMult) * effectiveness;
        baseMax[dt] += Math.floor(((eleMaxs[dt] ?? 0) / wandDiv) * wandMult) * effectiveness;
      }
    }
  }

  // Snapshot pre-flat weapon/skill base damage before adding global/support flat damage mods
  const preFlatBaseDamageByType: Record<DamageType, { min: number; max: number }> = {
    Physical: { min: baseMin.Physical, max: baseMax.Physical },
    Fire: { min: baseMin.Fire, max: baseMax.Fire },
    Cold: { min: baseMin.Cold, max: baseMax.Cold },
    Lightning: { min: baseMin.Lightning, max: baseMax.Lightning },
    Chaos: { min: baseMin.Chaos, max: baseMax.Chaos },
  };

  // Add flat damage modifiers scaled by effectiveness (doubled when dual-wielding simultaneous hit skills)
  const flatEffectiveness = doubleHitsDualWield ? effectiveness * 2 : effectiveness;
  const redirectAddedDamage: DamageType | undefined = build.game === 'poe1' && isAttack
    ? skillDb.flag('CryogenesisLightning') && _defence.int > Math.max(_defence.str, _defence.dex)
      ? 'Lightning'
      : skillDb.flag('CryogenesisCold') && _defence.dex > Math.max(_defence.str, _defence.int)
        ? 'Cold' : undefined
    : undefined;
  const flatScaleByType: Record<DamageType, number> = {
    Physical: flatEffectiveness,
    Fire: flatEffectiveness,
    Cold: flatEffectiveness,
    Lightning: flatEffectiveness,
    Chaos: flatEffectiveness,
  };
  const evalConds = skillDb.getEvalContext().conditions;
  const hasUnbrokenWard = Boolean(
    evalConds.UnbrokenWard || evalConds.HaveUnbrokenWard || skillDb.flag('Condition:UnbrokenWard'),
  );
  const wardCannotBreak = Boolean(
    evalConds.WardNotBreak || skillDb.flag('Condition:WardNotBreak'),
  );
  const wardAsCold = build.game === 'poe1' && isAttack && (_defence.ward ?? 0) > 0 &&
    hasUnbrokenWard && !wardCannotBreak &&
    !activeDef.tags.some(tag => tag.toLowerCase() === 'channelling') &&
    !effectiveSkillTypeSet.has('channelling') && !effectiveSkillTypeSet.has('triggered') &&
    (kwFlags & (KeywordFlag.Totem | KeywordFlag.Trap | KeywordFlag.Mine | KeywordFlag.Minion)) === 0
    ? Math.ceil(_defence.ward! * skillDb.sum('BASE', 'UnbrokenWardAsColdPct', flags, kwFlags) / 100)
    : 0;
  // Evaluate flat additions for each participating hand, averaging alternating attacks.
  const poe1Attack = build.game === 'poe1' && isAttack;
  const separateHands = dwHandWeaponBase ||
    (poe1Attack && !isShieldOffHandAttack && (doubleHitsDualWield || alternatingDualWield));
  const prevMain = Boolean(evalConds.MainHandAttack);
  const prevOff = Boolean(evalConds.OffHandAttack);
  try {
    if (separateHands) {
      const divisor = dwHandWeaponBase?.dwDiv ?? (doubleHitsDualWield ? 1 : 2);
      if (poe1Attack) for (const dt of DAMAGE_TYPES) flatScaleByType[dt] = 0;
      for (const hand of ['main', 'off'] as const) {
        skillDb.setCondition('MainHandAttack', hand === 'main');
        skillDb.setCondition('OffHandAttack', hand === 'off');
        for (const dt of DAMAGE_TYPES) {
          const handEffectiveness = effectiveness * handDamageScale(dt, hand);
          const innateFlat = dt === 'Cold' ? wardAsCold : 0;
          const min = (innateFlat + skillDb.sum('BASE', `${dt}Min`, flags, kwFlags)) * handEffectiveness;
          const max = (innateFlat + skillDb.sum('BASE', `${dt}Max`, flags, kwFlags)) * handEffectiveness;
          if (dwHandWeaponBase) {
            dwHandWeaponBase[`${hand}Min`][dt] += min;
            dwHandWeaponBase[`${hand}Max`][dt] += max;
          }
          if (poe1Attack) flatScaleByType[dt] += handEffectiveness / divisor;
          baseMin[redirectAddedDamage ?? dt] += min / divisor;
          baseMax[redirectAddedDamage ?? dt] += max / divisor;
        }
      }
    } else {
      const offHandOnly = isShieldOffHandAttack || (!forceMainHand && prevOff && !prevMain);
      if (poe1Attack) {
        skillDb.setCondition('MainHandAttack', !offHandOnly && !isNonWeaponAttack && !isUnarmedConcoction);
        skillDb.setCondition('OffHandAttack', offHandOnly);
      }
      for (const dt of DAMAGE_TYPES) {
        const innateFlat = dt === 'Cold' ? wardAsCold : 0;
        const addMin = innateFlat + skillDb.sum('BASE', `${dt}Min`, flags, kwFlags);
        const addMax = innateFlat + skillDb.sum('BASE', `${dt}Max`, flags, kwFlags);
        const handEffectiveness = forceMainHand
          ? effectiveness * handDamageScale(dt, offHandOnly ? 'off' : 'main')
          : flatEffectiveness;
        flatScaleByType[dt] = handEffectiveness;
        baseMin[redirectAddedDamage ?? dt] += addMin * handEffectiveness;
        baseMax[redirectAddedDamage ?? dt] += addMax * handEffectiveness;
      }
    }
  } finally {
    skillDb.setCondition('MainHandAttack', prevMain);
    skillDb.setCondition('OffHandAttack', prevOff);
  }
  if (build.game === 'poe1' && isAttack && !isShieldOffHandAttack && mainWeaponStats) {
    const lifeFire = Math.ceil(skillDb.sum('BASE', 'WeaponAddedFireFromLifePct', flags, kwFlags) * _defence.life / 100);
    const weaponMultiplier = (usePartOverride ? resolvedPartStats?.attackDamageMultiplierPct : undefined) ??
      activeLevelEntry?.attackDamageMultiplierPct ?? activeDef.attackDamageMultiplierPct ?? 100;
    baseMin[redirectAddedDamage ?? 'Fire'] += lifeFire * weaponMultiplier / 100;
    baseMax[redirectAddedDamage ?? 'Fire'] += lifeFire * weaponMultiplier / 100;
  }
  // PoE 1 Champion: Master of Metal (`You and nearby Allies deal 6 to 12 added Physical Damage for each Impale on Enemy`)
  if (build.game === 'poe1' && isAttack && skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags) > 0) {
    const momMin = skillDb.sum('BASE', 'MasterOfMetalPhysMinPerImpale');
    const momMax = skillDb.sum('BASE', 'MasterOfMetalPhysMaxPerImpale');
    // The generic parser already emits multiplier-tagged PhysicalMin/Max for
    // this wording. Retain the fallback only when that semantic mod is absent.
    const hasParsedMetalDamage = skillDb.entriesByPrefix('PhysicalMin').some(([, mods]) =>
      mods.some((m) => m.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'EnemyImpaleStacks')),
    );
    if ((momMin > 0 || momMax > 0) && !hasParsedMetalDamage) {
      const momStacks = 5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
      baseMin.Physical += momMin * momStacks * flatEffectiveness;
      baseMax.Physical += momMax * momStacks * flatEffectiveness;
    }
  }

  // PoE 1 Flame Wall: Added Fire Damage to Projectiles passing through Flame Wall (`flameWallAddedDamage`)
  if (
    build.game === 'poe1' &&
    (flags & ModFlag.Projectile) !== 0 &&
    Boolean(build.config.rawInputs?.flameWallAddedDamage) &&
    !skillDb.getEvalContext().conditions.FlameWallAddedDamage
  ) {
    skillDb.setCondition('FlameWallAddedDamage', true);
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.name.en.trim().toLowerCase() !== 'flame wall') continue;
        const fwBonus = resolveGemBonuses(gd, baseBuses.playerDb, []);
        const fwLv = Math.min(40, Math.max(1, gm.level + fwBonus.levelBonus));
        const fwEntry = resolveGemLevelEntry(gd, fwLv);
        const fwCmods = fwEntry?.compiledMods ?? gd.compiledMods ?? [];
        const fMin = fwCmods.find((m) => m.name === 'FireMin' && typeof m.value === 'number')?.value;
        const fMax = fwCmods.find((m) => m.name === 'FireMax' && typeof m.value === 'number')?.value;
        if (typeof fMin === 'number' && typeof fMax === 'number' && fMax > 0) {
          const lvScale = fwEntry ? 1 : Math.pow(1.08, fwLv - 20);
          baseMin.Fire += fMin * lvScale * effectiveness;
          baseMax.Fire += fMax * lvScale * effectiveness;
        }
        break;
      }
    }
  }

  // PoE 2 Amazon Penetrate: Attacks using your Weapons have Added Physical Damage equal to 25% of Weapon Accuracy
  if (build.game === 'poe2' && isAttack && activeWeapons.main) {
    const penAccPct = skillDb.sum('BASE', 'AmazonPenetrateWeaponAccPct', flags, kwFlags);
    if (penAccPct > 0) {
      const expandedMain = expandPoe2LocalRunes
        ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
        : activeWeapons.main;
      let localWepAcc = 0;
      const mainEnchants = (expandedMain as { enchants?: string[] }).enchants ?? [];
      for (const rawLine of [...mainEnchants, ...expandedMain.implicits, ...expandedMain.explicits]) {
        const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mAcc = clean.match(/^\+?(\d+) to Accuracy Rating$/i);
        if (mAcc) localWepAcc += Number(mAcc[1]);
      }
      // Include unbaked local weapon runes (e.g. Greater Vision Rune: +120 Accuracy Rating, isLocalBaked=false)
      const runeDs = getPoe2RunesData();
      if (runeDs) {
        const unbakedRuneRes = evaluatePoe2UnbakedSocketedRunes(
          [{ slot: mainSlotLabel, item: expandedMain }],
          build.game,
          { datasetRunes: runeDs },
        );
        for (const entry of unbakedRuneRes.addedStatLines) {
          for (const rawLine of entry.lines) {
            const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
            const mAcc = clean.match(/^\+?(\d+) to Accuracy Rating$/i);
            if (mAcc) localWepAcc += Number(mAcc[1]);
          }
        }
      }
      const addedPhysFromAcc = Math.floor((localWepAcc * penAccPct) / 100);
      if (addedPhysFromAcc > 0) {
        baseMin.Physical += addedPhysFromAcc * effectiveness;
        baseMax.Physical += addedPhysFromAcc * effectiveness;
      }
    }
  }

  // PoE 2 Uptime Scaled Warcries & Empowered / Boosted Attacks (`CalcOffence.lua:3458-3780`)
  const EMPOWERED_GAIN_STAT_NAMES = [
    'DamageGainAsFire', 'DamageGainAsCold', 'DamageGainAsLightning', 'DamageGainAsChaos', 'DamageGainAsPhysical',
    'PhysicalDamageGainAsFire', 'PhysicalDamageGainAsCold', 'PhysicalDamageGainAsLightning', 'PhysicalDamageGainAsChaos',
    'FireDamageGainAsCold', 'FireDamageGainAsLightning', 'FireDamageGainAsChaos',
    'ColdDamageGainAsFire', 'ColdDamageGainAsLightning', 'ColdDamageGainAsChaos',
    'LightningDamageGainAsFire', 'LightningDamageGainAsCold', 'LightningDamageGainAsChaos',
    'ElementalDamageGainAsFire', 'ElementalDamageGainAsCold', 'ElementalDamageGainAsLightning', 'ElementalDamageGainAsChaos',
  ] as const;
  const isPoe2ExertableMelee =
    build.game === 'poe2' &&
    isAttack &&
    ((flags & ModFlag.Melee) !== 0 || effectiveSkillTypeSet.has('melee') || effectiveSkillTypeSet.has('slam')) &&
    !effectiveSkillTypeSet.has('neverexertable') &&
    !effectiveSkillTypeSet.has('triggered') &&
    !effectiveSkillTypeSet.has('otherthingusesskill') &&
    activeNameLower !== 'mace strike';
  if (isPoe2ExertableMelee) {
    type Poe2WarcryEntry = {
      def: GemDefinition;
      level: number;
      quality: number;
      extraCdr: number;
      cdrMore: number;
      weaponSet: WeaponSetId;
      isAncestralCry?: boolean;
    };
    const isSlamBoostEligible =
      effectiveSkillTypeSet.has('slam') &&
      // A slam's secondary projectile does not inherit its melee boost.
      !((flags & ModFlag.Projectile) !== 0 && (flags & ModFlag.Melee) === 0) &&
      !effectiveSkillTypeSet.has('vaal') &&
      !effectiveSkillTypeSet.has('otherthingusesskill');
    const isStrikeBoostEligible =
      effectiveSkillTypeSet.has('strike') &&
      !((flags & ModFlag.Projectile) !== 0 && (flags & ModFlag.Melee) === 0) &&
      !effectiveSkillTypeSet.has('vaal') &&
      !effectiveSkillTypeSet.has('otherthingusesskill');
    const isShieldAttackEligible =
      isShieldOffHandAttack ||
      effectiveSkillTypeSet.has('shieldskill') ||
      effectiveSkillTypeSet.has('requiresshield');
    let infernalCryGem: Poe2WarcryEntry | undefined;
    const otherWarcryGems: Poe2WarcryEntry[] = [];
    const OTHER_EMPOWER_WARCRY_IDS = new Set([
      'poe2_intimidate',
      'poe2_seismiccry',
      'poe2_fortifyingcry',
      'poe2_ancestralcry',
      'poe2_ferociousroar',
      'poe2_wolfarctichowl',
    ]);
    const thirdSetAllowed = build.activeWeaponSet === 3 || hasPoe2AdditionalWeaponSet(build);
    const buildWarcryEntry = (
      grp: Build['skills'][number],
      validCrySets: WeaponSetId[] | null,
      cryInst: Build['skills'][number]['gems'][number],
      cryDef: GemDefinition,
      isAncestralCry = false,
    ): Poe2WarcryEntry => {
      let extraCdr = 0;
      let cdrMore = 1;
      const gemBonus = resolveGemBonuses(cryDef, baseBuses.playerDb, []);
      const roar = cryInst.gemId !== 'poe2_ferociousroar'
        ? grp.gems.find((gem) => gem.enabled && gem.gemId === 'poe2_ferociousroar')
        : undefined;
      const roarWeaponSet = roar ? [build.activeWeaponSet, ...ALL_WEAPON_SETS.filter(set => set !== build.activeWeaponSet && (set !== 3 || thirdSetAllowed))]
        .find((set) => {
          if (validCrySets && !validCrySets.includes(set)) return false;
          const item = getActiveWeapons({ ...build, activeWeaponSet: set }).main;
          return /\btalisman\b/i.test(item?.baseName ?? '');
        }) : undefined;
      if (roar && roarWeaponSet) {
        const roarDef = getGemById('poe2', roar.gemId)!;
        const bonus = resolveGemBonuses(roarDef, baseBuses.playerDb, []);
        extraCdr += Math.trunc(2 * (roar.quality + bonus.qualityBonus));
      }
      for (const sg of grp.gems) {
        if (!sg.enabled) continue;
        const sd = getGemById('poe2', sg.gemId);
        if (!sd || sd.category !== 'support') continue;
        for (const mod of sd.compiledMods ?? []) {
          if (mod.name !== 'CooldownRecovery' || typeof mod.value !== 'number') continue;
          if (mod.type === 'INC') extraCdr += mod.value;
          if (mod.type === 'MORE') cdrMore *= 1 + mod.value / 100;
        }
      }
      const resolvedCryWeaponSet: WeaponSetId =
        roarWeaponSet ??
        (validCrySets
          ? (validCrySets.includes(build.activeWeaponSet) ? build.activeWeaponSet : validCrySets[0]!)
          : build.activeWeaponSet);
      return {
        def: cryDef,
        level: cryInst.level + gemBonus.levelBonus,
        quality: cryInst.quality + gemBonus.qualityBonus,
        extraCdr,
        cdrMore,
        weaponSet: resolvedCryWeaponSet,
        isAncestralCry,
      };
    };
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      const grpSlotSet = getWeaponSetForSlot(grp.slot);
      const validCrySets: WeaponSetId[] | null =
        grpSlotSet !== null
          ? (grpSlotSet !== 3 || thirdSetAllowed ? [grpSlotSet] : [])
          : grp.weaponSets && grp.weaponSets.length > 0
            ? grp.weaponSets.filter((s) => s !== 3 || thirdSetAllowed)
            : null;
      if (validCrySets && validCrySets.length === 0) {
        continue;
      }
      if (!infernalCryGem) {
        const icInst = grp.gems.find((g) => {
          if (!g.enabled) return false;
          const d = getGemById('poe2', g.gemId);
          return Boolean(d && d.name.en.trim().toLowerCase() === 'infernal cry');
        });
        if (icInst) {
          infernalCryGem = buildWarcryEntry(grp, validCrySets, icInst, getGemById('poe2', icInst.gemId)!);
        }
      }
      const hasHumanWarcryInGroup = grp.gems.some((g) => {
        if (!g.enabled || g.gemId === 'poe2_ferociousroar') return false;
        const d = getGemById('poe2', g.gemId);
        return Boolean(
          d &&
          (d.name.en.trim().toLowerCase() === 'infernal cry' ||
            (OTHER_EMPOWER_WARCRY_IDS.has(d.id) && d.id !== 'poe2_wolfarctichowl')),
        );
      });
      for (const g of grp.gems) {
        if (!g.enabled || g.gemId === activeDef.id) continue;
        if (!OTHER_EMPOWER_WARCRY_IDS.has(g.gemId)) continue;
        if (g.gemId === 'poe2_ferociousroar' && hasHumanWarcryInGroup) continue;
        if (g.gemId === 'poe2_seismiccry' && !effectiveSkillTypeSet.has('slam')) continue;
        if (g.gemId === 'poe2_fortifyingcry' && !isShieldAttackEligible) continue;
        if (g.gemId === 'poe2_ancestralcry' && !(isSlamBoostEligible || isStrikeBoostEligible)) continue;
        const cryDef = getGemById('poe2', g.gemId);
        if (!cryDef) continue;
        otherWarcryGems.push(buildWarcryEntry(grp, validCrySets, g, cryDef, g.gemId === 'poe2_ancestralcry'));
      }
    }
    const fixedAttackTime = offHandAttackTimeMs ??
      ((isShieldOffHandAttack || isUnarmedConcoction) && typeof activeSkillData?.attackTime === 'number' ? activeSkillData.attackTime : undefined);
    const estWepAps = fixedAttackTime && fixedAttackTime > 0
      ? 1000 / fixedAttackTime
      : isDualWield && mainWeaponStats && offWeaponStats && !forceMainHand
      ? activeSkillData?.doubleHitsWhenDualWielding && !(Number(activeSkillData?.additionalAttackTime ?? activeDef.skillData?.additionalAttackTime ?? 0) > 0)
        ? (mainWeaponStats.attacksPerSecond + offWeaponStats.attacksPerSecond) / 2
        : 2 / (1 / Math.max(0.1, mainWeaponStats.attacksPerSecond) + 1 / Math.max(0.1, offWeaponStats.attacksPerSecond))
      : weaponStats?.attacksPerSecond ?? 1.2;
    const isDualWieldMaceStrike = activeDef.id === 'poe2_playerdefault1hmace' && isDualWield;
    const estExplicitAtkSpdMult =
      (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
      (isDualWieldMaceStrike && activeDef.attackSpeedMultiplier === 1 && typeof activeSkillData?.attackSpeedMultiplier === 'number'
        ? Math.max(0.05, 1 + activeSkillData.attackSpeedMultiplier / 100) : undefined) ??
      activeDef.attackSpeedMultiplier ??
      (typeof activeSkillData?.attackSpeedMultiplier === 'number'
        ? Math.max(0.05, 1 + activeSkillData.attackSpeedMultiplier / 100)
        : 1);
    const estAtkSpdMult = isDualWieldMaceStrike &&
      estExplicitAtkSpdMult === 1 && activeSkillData?.attackSpeedMultiplier === undefined ? 1.3 : estExplicitAtkSpdMult;
    const estAdditionalTime = Number(activeSkillData?.additionalAttackTime ?? activeDef.skillData?.additionalAttackTime ?? 0);
    const estLocalSpeedInc = [...(activeWeapons.main?.implicits ?? []), ...(activeWeapons.main?.explicits ?? [])]
      .reduce((total, line) => {
        const match = line.replace(/^\{[^}]*\}/g, '').trim().match(/^(\d+)% (increased|reduced) Attack Speed$/i);
        return total + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
      }, 0);
    const estBaseTime = activeSkillData?.castTimeOverridesAttackTime
      ? Math.max(0.001, activeDef.castTime ?? 1) / Math.max(0.1, 1 + estLocalSpeedInc / 100)
      : 1 / Math.max(0.05, estWepAps * estAtkSpdMult) +
        (estAdditionalTime > 0 ? estAdditionalTime / Math.max(0.05, estAtkSpdMult) : 0) +
        skillDb.sum('BASE', 'Speed', flags, kwFlags);
    const estSpeedMult = Math.round(Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags) / Math.max(0.1, skillDb.more('SkillAttackTime', flags, kwFlags)) * 100) / 100;
    const estAtkSpd = estSpeedMult > 0 && estBaseTime > 0
      ? 1 / (estBaseTime / estSpeedMult + Math.max(0, skillDb.sum('BASE', 'TotalAttackTime', flags, kwFlags)))
      : 0;
    const skillCooldown = Number(activeSkillData?.cooldown ?? activeDef.cooldown ?? 0);
    const cooldownRecovery = Math.max(0.1, (1 + skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) *
      skillDb.more('CooldownRecovery', flags, kwFlags));
    const useRate = skillCooldown > 0 ? Math.min(estAtkSpd, cooldownRecovery / skillCooldown) : estAtkSpd;
    const isWarcryMaxHit = Boolean(
      skillDb.flag('Condition:WarcryMaxHit') ||
        skillDb.getEvalContext().conditions.WarcryMaxHit ||
        String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
    let computeWarcryUptime: ((cry: Poe2WarcryEntry, isInfernal: boolean) => number) | undefined;
    if (infernalCryGem || otherWarcryGems.length > 0) {
      const cryDb = baseBuses.playerDb;
      const warcryKeywords = KeywordFlag.Warcry;
      const speedStats = ['WarcrySpeed', 'Speed'];
      const cdrStats = ['CooldownRecovery', 'WarcryCooldownRecovery', 'WarcryCooldownRecoveryRate'];
      const cryTree = getTreeForGame(build.game, build.tree.treeVersion);
      const crySmallPassiveMult = computeSmallPassiveEffectMultiplier(build.tree.allocatedNodeIds
        .map((id) => cryTree.nodes[id]).filter((node): node is PassiveNode => Boolean(node)));
      const passiveDbCache = new Map<WeaponSetId, ModDB>();
      const passiveDbForSet = (weaponSet: WeaponSetId) => {
        const cached = passiveDbCache.get(weaponSet);
        if (cached) return cached;
        const passiveDb = new ModDB();
        const shared = new Set(build.tree.allocatedNodeIds);
        const ids = getWeaponSetNodeIds(build.tree, weaponSet);
        for (const id of new Set(ids)) {
          if (shared.has(id)) continue;
          const node = cryTree.nodes[id];
          if (!node) continue;
          const mods = parseModLines(build.tree.nodeOverrides?.[id]?.stats ?? node.stats, `Warcry passive: ${id}`);
          passiveDb.addMods(node.kind === 'small' && !node.ascendancyId
            ? scaleSmallPassiveMods(mods, crySmallPassiveMult) : mods);
        }
        passiveDbCache.set(weaponSet, passiveDb);
        return passiveDb;
      };
      const activePassives = passiveDbForSet(build.activeWeaponSet);
      const hasWarcryNoCooldown = skillDb.flag('WarcryNoCooldown');
      const warcryPowerOverride = skillDb.override('WarcryPower');
      const baseBossPower = build.config.enemyIsBoss !== 'None' ? 20 : 0;
      const rawWarcryPower =
        warcryPowerOverride !== null
          ? warcryPowerOverride
          : Math.max(
              (baseBossPower + skillDb.sum('BASE', 'WarcryPower')) *
                Math.max(0, 1 + skillDb.sum('INC', 'WarcryPower') / 100),
              skillDb.sum('BASE', 'MinimumWarcryPower'),
            );
      const extraEmpowers = skillDb.sum('BASE', 'ExtraEmpoweredAttacks');
      const extraEmpowersMore = skillDb.more('ExtraEmpoweredAttacks');
      const storedUses = Math.max(1, 1 + skillDb.sum('BASE', 'AdditionalCooldownUses'));
      computeWarcryUptime = (cry: Poe2WarcryEntry, isInfernal: boolean): number => {
        const baseCd = typeof cry.def.skillData?.cooldown === 'number' ? cry.def.skillData.cooldown : 8;
        const passives = passiveDbForSet(cry.weaponSet);
        const warcrySpdInc = cryDb.sum('INC', speedStats, 0, warcryKeywords) -
          activePassives.sum('INC', speedStats, 0, warcryKeywords) + passives.sum('INC', speedStats, 0, warcryKeywords);
        const cdrInc = cryDb.sum('INC', cdrStats, 0, warcryKeywords) + cry.extraCdr -
          activePassives.sum('INC', cdrStats, 0, warcryKeywords) + passives.sum('INC', cdrStats, 0, warcryKeywords);
        const rawCd = baseCd / Math.max(0.1, (1 + cdrInc / 100) * cry.cdrMore);
        const effCd = hasWarcryNoCooldown ? 0 : Math.ceil(rawCd / 0.033 - 1e-9) * 0.033;
        const effCast = (cry.def.castTime ?? 0.8) / Math.max(0.1, 1 + warcrySpdInc / 100);
        const powerPer =
          (cry.def.compiledMods?.find((m) => m.name === 'WarcryPowerPer' && typeof m.value === 'number')?.value as number | undefined) ?? 10;
        const powerCap =
          (cry.def.compiledMods?.find((m) => m.name === 'WarcryPowerCap' && typeof m.value === 'number')?.value as number | undefined) ?? 50;
        const basePowerEmpowers = Math.floor(Math.min(powerCap, Math.max(0, rawWarcryPower)) / Math.max(1, powerPer));
        const directEmpowers = isInfernal ? skillDb.sum('BASE', 'NumInfernalEmpowers') : 0;
        const totalEmpowers =
          basePowerEmpowers + directEmpowers > 0
            ? (basePowerEmpowers + directEmpowers + extraEmpowers) * extraEmpowersMore
            : 0;
        return isWarcryMaxHit
          ? 1
          : useRate > 0 && totalEmpowers > 0
            ? Math.min(1, Math.min((totalEmpowers / useRate) / Math.max(0.1, effCd + effCast), 1) * storedUses)
            : 0;
      };
    }
    let infernalUptime = 0;
    if (infernalCryGem && computeWarcryUptime) {
      const icLv = Math.min(40, Math.max(1, infernalCryGem.level));
      const lvEntry = resolveGemLevelEntry(infernalCryGem.def, icLv);
      const icCmods = lvEntry?.compiledMods ?? infernalCryGem.def.compiledMods ?? [];
      const basePerPower =
        (icCmods.find((m) => m.name === 'InfernalExtraFireDamageMultiplier' && typeof m.value === 'number')?.value as number | undefined) ??
        29 + icLv;
      const qualPerPower = Math.trunc(Math.max(0, infernalCryGem.quality) * 0.5);
      // PoB2 CalcPerform.lua:1413 & CalcOffence.lua:3504: InfernalExtraFireDamage = base + quality (not scaled by power/10)
      const infernalExtraFire = basePerPower + qualPerPower;
      infernalUptime = computeWarcryUptime(infernalCryGem, true);
      const scaledFireGain = infernalExtraFire * infernalUptime;
      if (scaledFireGain > 0) {
        skillDb.addMod({
          name: 'DamageGainAsFire',
          type: 'BASE',
          value: scaledFireGain,
          flags: ModFlag.Melee,
          keywordFlags: 0,
          source: 'Uptime Scaled Infernal Cry',
        });
      }
    }
    let otherWarcryEmpowerUptime = 0;
    let ancestralCryUptime = 0;
    if (otherWarcryGems.length > 0 && computeWarcryUptime) {
      for (const cry of otherWarcryGems) {
        const up = computeWarcryUptime(cry, false);
        if (up > otherWarcryEmpowerUptime) otherWarcryEmpowerUptime = up;
        if (cry.isAncestralCry && up > ancestralCryUptime) ancestralCryUptime = up;
      }
    }
    const maxEmpFlag =
      skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) ||
      skillDb.flag('MaxEmpoweredUptimeRatio', flags, kwFlags);
    const maxVampiricFlag = skillDb.flag('MaxVampiricBoostUptime', flags, kwFlags);
    const fowCd = skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags);
    const fowUptime =
      fowCd > 0 && useRate > 0 && isSlamBoostEligible ? Math.min(1, (1 / useRate) / fowCd) : 0;
    const ancestralCallCd = skillDb.sum('BASE', 'AncestralCallCooldown', flags, kwFlags);
    const ancestralCallUptime =
      ancestralCallCd > 0 && useRate > 0 && isStrikeBoostEligible ? Math.min(1, (1 / useRate) / ancestralCallCd) : 0;
    const hasAncestralEmpowerment =
      (isSlamBoostEligible || isStrikeBoostEligible) && skillDb.flag('AncestralEmpowerment', flags, kwFlags);
    const maximumAncestralHit =
      (hasAncestralEmpowerment ||
        (isSlamBoostEligible && fowCd > 0) ||
        (isStrikeBoostEligible && ancestralCallCd > 0) ||
        ancestralCryUptime > 0) &&
      isWarcryMaxHit;
    const ancestralBaseUptime = Math.max(fowUptime, ancestralCallUptime, ancestralCryUptime);
    const ancestralUptime =
      skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) ||
      build.config.rawInputs?.conditionAncestrallyBoosted === true ||
      maximumAncestralHit
        ? 1
        : hasAncestralEmpowerment
          ? Math.min(1, 0.5 + ancestralBaseUptime)
          : ancestralBaseUptime;
    const vampiricCd = skillDb.sum('BASE', 'VampiricBoostCooldown', flags, kwFlags);
    const isVampiricPermanent =
      maxVampiricFlag ||
      build.config.rawInputs?.conditionVampiricallyBoosted === true ||
      (skillDb.flag('Condition:VampiricallyBoosted', flags, kwFlags) && vampiricCd <= 0);
    const vampiricUptime = isVampiricPermanent
      ? 1
      : vampiricCd > 0 && isStrikeBoostEligible
        ? isWarcryMaxHit
          ? 1
          : useRate > 0
            ? Math.min(1, (1 / useRate) / vampiricCd)
            : 0
        : 0;
    const holyflameCd = skillDb.sum('BASE', 'HolyflameBoostCooldown', flags, kwFlags);
    const isHolyflamePermanent =
      build.config.rawInputs?.conditionHolyflameBoosted === true ||
      (skillDb.flag('Condition:HolyflameBoosted', flags, kwFlags) && holyflameCd <= 0);
    const holyflameUptime = isHolyflamePermanent
      ? 1
      : holyflameCd > 0 && isStrikeBoostEligible
        ? isWarcryMaxHit
          ? 1
          : useRate > 0
            ? Math.min(1, (1 / useRate) / holyflameCd)
            : 0
        : 0;
    if (vampiricUptime > 0) {
      const vampVal = Math.round(30 * vampiricUptime * 100) / 100;
      skillDb.addMod({
        name: 'PhysicalDamage',
        type: 'MORE',
        value: vampVal,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Vampiric Boost',
      });
      skillDb.addMod({
        name: 'PhysicalLifeLeech',
        type: 'BASE',
        value: vampVal,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Vampiric Boost',
      });
    }
    const rawInputs = build.config.rawInputs;
    const hasExplicitBoostOrEmpowerConfig = Boolean(
      rawInputs?.conditionEmpowered === true ||
      rawInputs?.conditionBoosted === true ||
      rawInputs?.conditionAncestrallyBoosted === true ||
      rawInputs?.conditionVampiricallyBoosted === true ||
      rawInputs?.conditionHolyflameBoosted === true ||
      rawInputs?.conditionLunarisBoosted === true ||
      rawInputs?.conditionRunicallyBoosted === true,
    );
    const hasNonPeriodicBoostOrEmpowerSource = Boolean(
      skillDb.flag('Condition:Empowered', flags, kwFlags) ||
      skillDb.flag('Empowered', flags, kwFlags) ||
      skillDb.flag('Condition:Boosted', flags, kwFlags) ||
      skillDb.flag('Condition:LunarisBoosted', flags, kwFlags) ||
      skillDb.flag('Condition:RunicallyBoosted', flags, kwFlags) ||
      (skillDb.flag('Condition:VampiricallyBoosted', flags, kwFlags) && vampiricCd <= 0) ||
      (skillDb.flag('Condition:HolyflameBoosted', flags, kwFlags) && holyflameCd <= 0) ||
      (skillDb.flag('Condition:AncestrallyBoosted', flags, kwFlags) &&
        fowCd <= 0 &&
        ancestralCallCd <= 0 &&
        !skillDb.flag('AncestralEmpowerment', flags, kwFlags)),
    );
    const permanentOrConfigEmpowered = Boolean(
      maxEmpFlag || maxVampiricFlag || hasExplicitBoostOrEmpowerConfig || hasNonPeriodicBoostOrEmpowerSource,
    );
    const empoweredUptime = permanentOrConfigEmpowered
      ? 1
      : Math.max(infernalUptime, otherWarcryEmpowerUptime, ancestralUptime, vampiricUptime, holyflameUptime);
    if (empoweredUptime > 0) {
      const prevConds = skillDb.getEvalContext().conditions;
      const wasEmpowered = Boolean(prevConds.Empowered);
      const wasEmpoweredAttack = Boolean(prevConds.EmpoweredAttack);
      skillDb.setCondition('Empowered', true);
      const empInc = skillDb.sum('INC', ['EmpoweredIncrease', 'ExertIncrease'], flags, kwFlags);
      if (empoweredUptime >= 1) {
        skillDb.setCondition('EmpoweredAttack', true);
      } else {
        if (!wasEmpoweredAttack) {
          skillDb.setCondition('Empowered', false);
          skillDb.setCondition('EmpoweredAttack', false);
          const baseGains = EMPOWERED_GAIN_STAT_NAMES.map((stat) => skillDb.sum('BASE', stat, flags, kwFlags));
          skillDb.setCondition('Empowered', true);
          skillDb.setCondition('EmpoweredAttack', true);
          for (let i = 0; i < EMPOWERED_GAIN_STAT_NAMES.length; i++) {
            const stat = EMPOWERED_GAIN_STAT_NAMES[i]!;
            const delta = skillDb.sum('BASE', stat, flags, kwFlags) - baseGains[i]!;
            if (delta !== 0) {
              skillDb.addMod({
                name: stat,
                type: 'BASE',
                value: delta * empoweredUptime,
                flags: ModFlag.Attack,
                keywordFlags: 0,
                source: 'Uptime Scaled Empowered Attacks',
              });
            }
          }
        }
        skillDb.setCondition('Empowered', wasEmpowered);
        skillDb.setCondition('EmpoweredAttack', wasEmpoweredAttack);
      }
      if (empInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: empInc * empoweredUptime,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Empowered Attacks',
        });
      }
    }
    const boostedUptime = Math.max(ancestralUptime, vampiricUptime, holyflameUptime);
    if (boostedUptime > 0) {
      const prevBoostConds = skillDb.getEvalContext().conditions;
      const wasBoosted = Boolean(prevBoostConds.Boosted);
      if (boostedUptime >= 1) {
        skillDb.setCondition('Boosted', true);
        if (ancestralUptime >= 1) skillDb.setCondition('AncestrallyBoosted', true);
        if (vampiricUptime >= 1) skillDb.setCondition('VampiricallyBoosted', true);
        if (holyflameUptime >= 1) skillDb.setCondition('HolyflameBoosted', true);
      } else if (!wasBoosted) {
        const baseDmgInc = skillDb.sum('INC', 'Damage', flags, kwFlags);
        skillDb.setCondition('Boosted', true);
        const boostedDmgInc = skillDb.sum('INC', 'Damage', flags, kwFlags);
        skillDb.setCondition('Boosted', false);
        const boostedIncDelta = boostedDmgInc - baseDmgInc;
        if (boostedIncDelta !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'INC',
            value: boostedIncDelta * boostedUptime,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: 'Uptime Scaled Boosted Skills',
          });
        }
      }
    }
    if (ancestralUptime > 0) {
      if (ancestralCryUptime >= 1) {
        skillDb.setCondition('AncestrallyBoosted', true);
        skillDb.setCondition('Boosted', true);
      }
      const ancInc = skillDb.sum('INC', 'AncestralBoostIncrease', flags, kwFlags);
      if (ancInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: ancInc * ancestralUptime,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Ancestrally Boosted Attacks',
        });
      }
      // PoB 2's normal weapon attack output uses the averaged increased-damage
      // modifiers. Maximum hit mode can apply the direct Ancestral Boost.
      const ancBoostEffExtra = skillDb.sum('BASE', 'Multiplier:AncestralBoostEffect', flags, kwFlags);
      const ancExplicitMore = skillDb.sum('BASE', 'AncestralBoostMoreDamage', flags, kwFlags);
      const ancMoreBase =
        ancExplicitMore > 0
          ? ancExplicitMore
          : maximumAncestralHit && !activeSkillData?.showAverage
            ? 30 * (1 + ancBoostEffExtra)
            : 0;
      if (ancMoreBase > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: Math.round(ancMoreBase * ancestralUptime * 100) / 100,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Ancestral Boost',
        });
      }
    }
  } else if (build.game === 'poe2' && isAttack) {
    const conds = skillDb.getEvalContext().conditions;
    if (conds.Empowered) {
      const empInc = skillDb.sum('INC', ['EmpoweredIncrease', 'ExertIncrease'], flags, kwFlags);
      if (empInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: empInc,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Empowered Attacks',
        });
      }
    }
    if (conds.AncestrallyBoosted) {
      const ancInc = skillDb.sum('INC', 'AncestralBoostIncrease', flags, kwFlags);
      if (ancInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: ancInc,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Ancestrally Boosted Attacks',
        });
      }
    }
    if (conds.VampiricallyBoosted) {
      skillDb.addMod({
        name: 'PhysicalDamage',
        type: 'MORE',
        value: 30,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Vampiric Boost',
      });
      skillDb.addMod({
        name: 'PhysicalLifeLeech',
        type: 'BASE',
        value: 30,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Vampiric Boost',
      });
    }
  }

  // Per-game conversion and gain rules; PoE 2 gains stay isolated until Archmage is applied.
  if (build.game === 'poe1' && isAttack && skillDb.flag('AvatarOfFire', flags, kwFlags)) {
    for (const type of ['Physical', 'Lightning', 'Cold']) {
      const stat = `${type}DamageConvertToFire`;
      const existing = skillDb.calcStat(stat).sources.some((source) => /avatar of fire/i.test(source.source));
      if (!existing) skillDb.addMod({ name: stat, type: 'BASE', value: 50,
        flags: 0, keywordFlags: 0, source: 'Keystone: Avatar of Fire' });
    }
  }
  const runConversion = (
    curBaseMin: Record<DamageType, number>,
    curBaseMax: Record<DamageType, number>,
  ) =>
    convertDamage({
      game: build.game,
      baseMin: curBaseMin,
      baseMax: curBaseMax,
      sum: names => skillDb.sum('BASE', names, flags, kwFlags),
      damageGainIsOnlyCold: skillDb.flag('DamageGainIsOnlyCold', flags, kwFlags),
      castOnCrit: skillDb.flag('CastOnCrit'),
    });

  let handPackets: [DamagePackets, DamagePackets] | undefined;
  const { packets, poe2GainPackets } = (() => {
    if (build.game !== 'poe2' || !isAttack || isNonWeaponAttack || isUnarmedConcoction) {
      return runConversion(baseMin, baseMax);
    }
    const prevConds = skillDb.getEvalContext().conditions;
    const prevMain = Boolean(prevConds.MainHandAttack);
    const prevOff = Boolean(prevConds.OffHandAttack);
    try {
      if (dwHandWeaponBase) {
        const mainBaseMin = { ...baseMin };
        const mainBaseMax = { ...baseMax };
        const offBaseMin = { ...baseMin };
        const offBaseMax = { ...baseMax };
        for (const dt of DAMAGE_TYPES) {
          const avgWepMin = (dwHandWeaponBase.mainMin[dt] + dwHandWeaponBase.offMin[dt]) / dwHandWeaponBase.dwDiv;
          const avgWepMax = (dwHandWeaponBase.mainMax[dt] + dwHandWeaponBase.offMax[dt]) / dwHandWeaponBase.dwDiv;
          mainBaseMin[dt] = Math.max(0, baseMin[dt] - avgWepMin + dwHandWeaponBase.mainMin[dt]);
          mainBaseMax[dt] = Math.max(0, baseMax[dt] - avgWepMax + dwHandWeaponBase.mainMax[dt]);
          offBaseMin[dt] = Math.max(0, baseMin[dt] - avgWepMin + dwHandWeaponBase.offMin[dt]);
          offBaseMax[dt] = Math.max(0, baseMax[dt] - avgWepMax + dwHandWeaponBase.offMax[dt]);
        }
        skillDb.setCondition('MainHandAttack', true);
        skillDb.setCondition('OffHandAttack', false);
        const mainConv = runConversion(mainBaseMin, mainBaseMax);
        skillDb.setCondition('MainHandAttack', false);
        skillDb.setCondition('OffHandAttack', true);
        const offConv = runConversion(offBaseMin, offBaseMax);
        const mergedPackets = {
          Physical: new Map<number, [number, number]>(),
          Lightning: new Map<number, [number, number]>(),
          Cold: new Map<number, [number, number]>(),
          Fire: new Map<number, [number, number]>(),
          Chaos: new Map<number, [number, number]>(),
        };
        const mergedGains = {
          Physical: new Map<number, [number, number]>(),
          Lightning: new Map<number, [number, number]>(),
          Cold: new Map<number, [number, number]>(),
          Fire: new Map<number, [number, number]>(),
          Chaos: new Map<number, [number, number]>(),
        };
        handPackets = [mainConv.packets, offConv.packets];
        for (const srcConv of [mainConv, offConv]) {
          for (const dt of DAMAGE_TYPES) {
            for (const [mask, [min, max]] of srcConv.packets[dt].entries()) {
              addDamagePacket(mergedPackets, dt, mask, min / dwHandWeaponBase.dwDiv, max / dwHandWeaponBase.dwDiv);
            }
            for (const [mask, [min, max]] of srcConv.poe2GainPackets[dt].entries()) {
              addDamagePacket(mergedGains, dt, mask, min / dwHandWeaponBase.dwDiv, max / dwHandWeaponBase.dwDiv);
              addDamagePacket(srcConv.packets, dt, mask, min, max);
            }
          }
        }
        return { packets: mergedPackets, poe2GainPackets: mergedGains };
      }
      skillDb.setCondition('MainHandAttack', !isShieldOffHandAttack);
      skillDb.setCondition('OffHandAttack', isShieldOffHandAttack);
      return runConversion(baseMin, baseMax);
    } finally {
      skillDb.setCondition('MainHandAttack', prevMain);
      skillDb.setCondition('OffHandAttack', prevOff);
    }
  })();
  const addPacket = (target: DamageType, mask: number, min: number, max: number) =>
    addDamagePacket(packets, target, mask, min, max);
  const addGainPacket = (target: DamageType, mask: number, min: number, max: number) =>
    addDamagePacket(build.game === 'poe2' ? poe2GainPackets : packets, target, mask, min, max);

  // PoE 2 Archmage: Gain X% of ALL Damage as Extra Fire/Cold/Lightning/Chaos per 100 Maximum Mana (Non-Channelling Spells)
  const isChannellingSkill = activeDef.tags.some((t) => t.toLowerCase() === 'channelling');
  if (!isAttack && !isChannellingSkill && _defence.mana >= 100) {
    const manaHundreds = Math.floor(_defence.mana / 100);
    let totalPreMin = 0;
    let totalPreMax = 0;
    for (const dt of DAMAGE_TYPES) {
      for (const [mn, mx] of packets[dt].values()) {
        totalPreMin += mn;
        totalPreMax += mx;
      }
    }
    let appliedPerMana100 = false;
    for (const target of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      const per100 = skillDb.sum('BASE', `SpellGainAs${target}PerMana100`, flags, kwFlags);
      if (per100 > 0) {
        appliedPerMana100 = true;
        const extraFrac = (per100 * manaHundreds) / 100;
        const destination = skillDb.flag('DamageGainIsOnlyCold', flags, kwFlags) ? 'Cold' : target;
        addGainPacket(destination, DMG_BIT[destination], totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
    const hasArchmageGainCmod = skillDb
      .calcStat('DamageGainAsLightning', flags, kwFlags)
      .sources.some((s) => s.source.toLowerCase().includes('archmage'));
    if (!appliedPerMana100 && !hasArchmageGainCmod && build.game === 'poe2' && archmageLevel > 0) {
      const am2 = computeArchmageBonus('poe2', _defence.mana, archmageLevel);
      if (am2.gainAsExtraLightningPct > 0) {
        const extraFrac = am2.gainAsExtraLightningPct / 100;
        const destination = skillDb.flag('DamageGainIsOnlyCold', flags, kwFlags) ? 'Cold' : 'Lightning';
        addGainPacket(destination, DMG_BIT[destination], totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
  }

  if (build.game === 'poe2') {
    for (const dt of DAMAGE_TYPES) {
      for (const [mask, [mn, mx]] of poe2GainPackets[dt].entries()) {
        addPacket(dt, mask, mn, mx);
      }
    }
  }

  const finalBaseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const finalBaseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const finalBaseAvg: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  for (const dt of DAMAGE_TYPES) {
    for (const [mn, mx] of packets[dt].values()) {
      finalBaseMin[dt] += mn;
      finalBaseMax[dt] += mx;
    }
    finalBaseAvg[dt] = (finalBaseMin[dt] + finalBaseMax[dt]) / 2;
  }
  return {
    isShieldOffHandAttack, offHandSetMin, isUnarmedConcoction, linkedSupportNames,
    specialSkillDmg, packets, handPackets, forceMainHand, offHandAttackTimeMs,
    finalBaseMin, finalBaseMax, doubleHitsDualWield, finalBaseAvg,
    effectiveness, preFlatBaseDamageByType, flatScaleByType,
  };
}
