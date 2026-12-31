import { companionPool } from './poe2/poe2Sync2779Mechanics.js';
import { evaluateAttributesTwoPass } from './modDb.js';
import { normalizeEnemyStat } from './actorBusRuntime.js';
import { evaluateSpiritReservations } from './poe2/spiritReservation.js';
import { evaluatePoe2Guard, type Poe2GuardResult } from './poe2/poe2GuardAndFlasks.js';
import {
  applyPoe2CharmEmpowerments, applyPoe2SocketedMultipliers, primePoe2UniqueConditions,
  type ActiveCharmEmpowerment,
} from './poe2/poe2CharmEmpowermentRuntime.js';
/**
 * Stage 2 — CalcDefence:
 *   Computes final Str/Dex/Int and attribute-derived bonuses, resource pools & conversions
 *   (Life / Mana / ES / Ward / Spirit / Rage), Armour / Evasion / Block / Suppression / Deflection,
 *   Resistances & Caps, Max Hit, EHP, and post-pool build-enabling unique effects.
 */
import {
  getWeaponSlotsForSet, ENEMY_HIT_RAW_INPUT_KEYS, findBossSkillPreset, reconcileBossPresetRawInputs, resolvePresetDamageForRollMode,
  UPSTREAM_POB1_BOSS_SKILLS, evaluateUpstreamPoe1BossSkill, poe1MonsterPhysConversionMult,
  resolveDesktopBossSkillRolledIncomingDamage, resolveEffectivePoe1DesktopEnemyLevel,
  resolveNativeConvertedPresetBasePhysical, resolveUpstreamPoe1SkillForPresetId,
  type MultiHitSimulationStep, KeywordFlag, ModFlag, type Build, type CalcDefenceOutput, type StatBreakdownRow,
  type DefenceHitSimulationSummary, type DefenceDamageTypeBreakdown, type DefenceMitigationSourceEntry,
  type DefenceMultiplicativeFactor, type DefenceDamageType, type EnemyDamageCategory,
  type MaxHitSplitRow, type DefenceActiveBufferItem,
} from '@webpob/core';
import { getGameRuntimeConstants, getGemById } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { applyPlayerStress, elementalAvoidStats, hasSpellArcaneSurgeOnHit, publishCombinedAttributes, SHOCK_AVOID_STATS } from './setupConfigAndCharges.js';
import type { ModDB } from './modDb.js';
import { resolveGemBonuses } from './gemBonus.js';
import { countPoe2EquipmentAugments } from './localItem.js';
import { computePoe2BlasphemyCurseMultiplier } from './offenceUpgrade.js';
import { applyPostLifeAscendancyMechanics } from './ascendancyMods.js';
import {
  applyPoolConversionsAndKeystones,
  evaluatePostPoolBuildEnablingUniques,
  resolveActiveSkillsForUniqueMechanics,
  type PostPoolUniqueResult,
} from './uniqueMechanicsRuntime.js';
import type { CalcSetupResult } from './calcSetup.js';
import { computeReservationAmounts, resolveConfiguredSigilOfPowerStages } from './auraAndBuffRuntime.js';
import { calcActionSpeedMod, injectAttributeScaling, resolveGemLevelEntry } from './calcSharedHelpers.js';
import { applyPoe1VersatileCombatantCaps } from './reservationAndPoolKeystones.js';
import { resolveEffectiveBuffGemLevel } from './multiPartAndMetaRuntime.js';
import { equipmentSlot, equipmentSpirit, fromMechanic, skillSource, sourceIds, sourceIs } from './modProvenance.js';
import { isEquippedSlotValidForActiveSet } from './skillGroupEligibility.js';
import { round2 } from './actorRuntimeTypes.js';

type BreakdownCore = Omit<StatBreakdownRow, 'label' | 'labelZh'>;

// Capture evaluated sources here so PercentStat and conditional modifiers in the
// breakdown use the same resource values and conditions as the final thresholds.
function evaluateThreshold(db: ModDB, name: 'StunThreshold' | 'AilmentThreshold', pool: number,
  initial: number, { extraEs = 0, fromArmour = 0, extraInc = 0 } = {}) {
  const stat = db.calcStat(name);
  const poolPct = db.calcStat(name + 'FromEnergyShield');
  const pooled = Math.floor(pool * poolPct.base / 100);
  const base = initial + extraEs + pooled + stat.base + fromArmour;
  const incPct = stat.incPct + extraInc;
  const total = Math.round(Math.max(0, base * Math.max(0, 1 + incPct / 100) * stat.moreMultiplier));
  return { initial, extraEs, fromArmour, extraInc, stat, poolPct, pooled, base, incPct, total };
}

export interface CalcDefenceResult {
  guardSkillName?: string;
  defence: Omit<CalcDefenceOutput, 'charmEmpowerments'> & Partial<RechargeOutput> & {
    lifeReserved: number;
    selfStunChance?: number;
    charmEmpowerments?: ActiveCharmEmpowerment[];
  };
  postUniqueRes: PostPoolUniqueResult;
  str: number;
  dex: number;
  int: number;
  strStat: BreakdownCore;
  dexStat: BreakdownCore;
  intStat: BreakdownCore;
  life: number;
  lifeEval: BreakdownCore;
  energyShield: number;
  esEval: BreakdownCore;
  ward: number;
  wardEval: BreakdownCore;
  wardRegenFromMana: number;
  mana: number;
  manaEval: BreakdownCore;
  spirit: number;
  spiritEval: BreakdownCore;
  nightguardPool: number;
  nightguardReserved: number;
  nightguardUnreserved: number;
  armour: number;
  armourEval: BreakdownCore;
  evasion: number;
  evasionEval: BreakdownCore;
  moveSpeedEval: BreakdownCore;
  momPct: number;
  lifeRecoveryRateMod: number;
  rawAttackBlock: number;
  rawSpellBlock: number;
  referenceArmourDrPct: number;
  dotPools: Record<DefenceDamageType, number>;
  poe2Guard?: Poe2GuardResult;
  thresholds?: {
    ci: boolean;
    life: number;
    stunBasedOn: 'Life' | 'Energy Shield' | 'Mana';
    pool: number;
    usesMana: boolean;
    stun: ReturnType<typeof evaluateThreshold>;
    ailment: ReturnType<typeof evaluateThreshold>;
  };
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function mitigationSources(db: ModDB, names: string[], kind: 'INC' | 'BASE' | 'MORE'): DefenceMitigationSourceEntry[] {
  const entries: DefenceMitigationSourceEntry[] = [];
  for (const stat of names) {
    // calcStat evaluates conditions, per-stat scaling and charge counts just like sum/more.
    for (const entry of db.calcStat(stat).sources) {
      const { type, value } = entry;
      if (type === kind && typeof value === 'number' && value !== 0) {
        entries.push({ ...entry, type, value, stat });
      }
    }
  }
  return entries;
}

const roundHit = (n: number) => {
  if (!Number.isFinite(n)) return 0;
  return Math.abs(n) >= 1e12 ? Math.round(n) : Math.round(n * 100) / 100;
};
const roundPct = (n: number) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : 0);
const roundMult = (n: number) => (Number.isFinite(n) ? Math.round(n * 10000) / 10000 : 0);
const formatPool = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format;

function absorbedImpact(amount: number) {
  if (amount <= 0) return {};
  const value = formatPool(amount);
  return { hitImpactEn: 'Absorbs ' + value, hitImpactZh: '本击分担 ' + value, hitImpactZhTw: '本擊分擔 ' + value };
}

export interface RechargeOutput {
  lifeRecharge: number;
  esRecharge: number;
  energyShieldRechargeAppliesToLife: boolean;
  energyShieldRechargeAppliesToEnergyShield: boolean;
}

/** Recharge is conditional recovery, separate from continuous Life/ES regeneration. */
export function computeRecharge(
  game: Build['game'], db: ModDB, life: number, energyShield: number,
  lifeRecoveryRateMod = 1, esRecoveryRateMod = 1,
): RechargeOutput {
  const replacesEsRecharge = db.flag('EternalYouth');
  const appliesToLife = (db.flag('EnergyShieldRechargeAppliesToLife') || replacesEsRecharge) &&
    !db.flag(['CannotRecoverLifeOutsideLeech', 'CannotGainLife']);
  const appliesToEs = !db.flag(['NoEnergyShieldRecharge', 'NoEsRecharge', 'CannotGainEnergyShield']) &&
    !replacesEsRecharge;
  const baseRate = db.override('EnergyShieldRecharge') ?? (getGameRuntimeConstants(game).esRechargeRatePct / 100);
  const incMult = Math.max(0, 1 + db.sum('INC', ['EnergyShieldRecharge', 'EnergyShieldRechargeRate']) / 100);
  const moreMult = db.more(['EnergyShieldRecharge', 'EnergyShieldRechargeRate']);
  const calcPoolRecharge = (pool: number, recoveryRateMod: number) =>
    Math.round(pool * baseRate * incMult * moreMult * recoveryRateMod * 10) / 10;
  return {
    lifeRecharge: appliesToLife ? calcPoolRecharge(life, lifeRecoveryRateMod) : 0,
    esRecharge: appliesToEs ? calcPoolRecharge(energyShield, esRecoveryRateMod) : 0,
    energyShieldRechargeAppliesToLife: appliesToLife,
    energyShieldRechargeAppliesToEnergyShield: appliesToEs,
  };
}

/** Scale only the negative self-Chill slow; reversed Chill remains a positive buff. */
export function applyPoe2SelfChillSlowPotency(db: ModDB): void {
  const chill = db.calcStat('ActionSpeed').sources
    .filter(mod => mod.type === 'INC' && sourceIs(mod, sourceIds.chill, 'Chill') && Number(mod.value) < 0)
    .reduce((sum, mod) => sum + Number(mod.value), 0);
  const potency = Math.max(0, 1 + db.sum('INC', ['SlowEffectOnSelf', 'SlowPotencyOnSelf']) / 100) *
    db.more(['SlowEffectOnSelf', 'SlowPotencyOnSelf']);
  const source = 'Chill Slowing Potency';
  const previous = db.calcStat('ActionSpeed').sources
    .filter(mod => mod.type === 'INC' && sourceIs(mod, sourceIds.chillCorrection, source))
    .reduce((sum, mod) => sum + Number(mod.value), 0);
  const correction = chill * (potency - 1) - previous;
  if (correction !== 0) {
    db.addMod({ name: 'ActionSpeed', type: 'INC', value: correction, sourceId: sourceIds.chillCorrection,
      flags: 0, keywordFlags: 0, source });
  }
}

// Upstream Data/Misc.lua monsterAccuracyTable, levels 1–100 (PoB 1 5606cc6 / PoB 2 601768b).
const POE1_MONSTER_ACCURACY = [
  14, 15, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 28, 29, 31, 32, 34, 35, 37,
  39, 41, 43, 45, 47, 49, 52, 54, 57, 59, 62, 65, 68, 71, 74, 77, 81, 84, 88, 92,
  96, 100, 105, 109, 114, 119, 124, 129, 135, 140, 146, 152, 159, 165, 172, 179, 187, 195, 203, 211,
  220, 229, 238, 247, 257, 268, 279, 290, 301, 314, 326, 339, 352, 366, 381, 396, 412, 428, 444, 462,
  480, 499, 518, 538, 559, 580, 603, 626, 650, 675, 701, 728, 755, 784, 814, 845, 877, 910, 945, 980,
] as const;
const POE2_MONSTER_ACCURACY = [
  32, 35, 39, 43, 48, 52, 57, 62, 67, 72, 78, 84, 90, 96, 103, 110, 117, 124, 132, 140,
  149, 158, 167, 176, 186, 196, 207, 218, 230, 242, 254, 267, 281, 295, 309, 325, 340, 356, 373, 391,
  409, 428, 447, 468, 489, 511, 533, 557, 581, 606, 632, 659, 688, 717, 747, 778, 810, 844, 878, 914,
  951, 990, 1030, 1071, 1114, 1158, 1204, 1251, 1300, 1351, 1403, 1457, 1514, 1572, 1632, 1694, 1758, 1824, 1893, 1964,
  2038, 2114, 2192, 2273, 2357, 2444, 2534, 2626, 2722, 2821, 2923, 3029, 3138, 3251, 3368, 3488, 3613, 3741, 3874, 4011,
] as const;

// Upstream Data/Misc.lua monster damage by level.
const POE1_MONSTER_DAMAGE = [
  4.99, 5.56, 6.16, 6.81, 7.5, 8.23, 9.0, 9.82, 10.7, 11.62,
  12.6, 13.64, 14.74, 15.91, 17.14, 18.45, 19.83, 21.29, 22.84, 24.47,
  26.19, 28.01, 29.94, 31.96, 34.11, 36.36, 38.75, 41.26, 43.91, 46.7,
  49.65, 52.75, 56.01, 59.45, 63.08, 66.89, 70.91, 75.13, 79.58, 84.26,
  89.18, 94.35, 99.8, 105.52, 111.53, 117.86, 124.5, 131.49, 138.83, 146.53,
  154.63, 163.14, 172.07, 181.45, 191.3, 201.63, 212.48, 223.87, 235.83, 248.37,
  261.53, 275.33, 289.82, 305.01, 320.94, 337.65, 355.18, 373.55, 392.81, 413.01,
  434.18, 456.37, 479.62, 504.0, 529.54, 556.3, 584.35, 613.73, 644.5, 676.75,
  710.52, 745.89, 782.94, 821.73, 862.36, 904.9, 949.44, 996.07, 1044.89, 1096.0,
  1149.5, 1205.5, 1264.11, 1325.45, 1389.64, 1456.82, 1527.12, 1600.68, 1677.64, 1758.17,
] as const;
const POE2_MONSTER_DAMAGE = [
  9.16, 10.26, 11.39, 12.57, 13.78, 15.03, 16.32, 17.65, 19.02, 20.44,
  21.9, 23.41, 24.97, 26.57, 28.23, 29.93, 31.69, 33.5, 35.37, 37.29,
  39.27, 41.31, 43.41, 45.57, 47.8, 50.09, 52.45, 54.88, 57.37, 59.94,
  62.59, 65.31, 68.1, 70.98, 73.94, 76.98, 80.11, 83.32, 86.63, 90.02,
  93.51, 97.1, 100.79, 104.57, 108.46, 112.46, 116.57, 120.78, 125.12, 129.56,
  134.13, 138.82, 143.64, 148.58, 153.66, 158.87, 164.21, 169.7, 175.34, 181.12,
  187.05, 193.14, 199.38, 205.79, 212.36, 219.11, 226.03, 233.12, 240.4, 247.86,
  255.52, 263.37, 271.42, 279.68, 288.14, 296.82, 305.72, 314.84, 324.19, 333.78,
  343.6, 353.67, 364.0, 374.58, 385.42, 396.53, 407.92, 419.58, 431.54, 443.79,
  456.34, 469.2, 482.38, 495.87, 509.7, 523.86, 538.37, 553.23, 568.46, 584.05,
] as const;

export function getMonsterAccuracy(game: Build['game'], level: number): number {
  const index = clamp(Number.isFinite(level) ? Math.round(level) : 1, 1, 100) - 1;
  return (game === 'poe2' ? POE2_MONSTER_ACCURACY : POE1_MONSTER_ACCURACY)[index]!;
}

/** Incoming attacks use different hit formulae from outgoing player attacks in PoE 2. */
export function computeIncomingEvadeChance(game: Build['game'], evasion: number, accuracy: number,
  options: { cannotEvade?: boolean; alwaysEvade?: boolean; flatEvade?: number; hitChanceMod?: number; evadeMod?: number; cap?: number; unlucky?: boolean } = {}): number {
  if (options.cannotEvade) return 0;
  if (options.alwaysEvade) return 100;
  const e = Math.max(0, evasion), a = Math.max(0, accuracy);
  const rawHit = game === 'poe2' ? (1 - 0.95 * e / Math.max(1, e + 4 * a)) * 100
    : 1.25 * a / Math.max(1, a + Math.pow(e / 5, 0.9)) * 100;
  const hit = clamp(Math.round(rawHit), 5, 100);
  const chance = clamp(Math.round((100 - (hit - (options.flatEvade ?? 0)) * (options.hitChanceMod ?? 1)) * (options.evadeMod ?? 1)), 0, options.cap ?? 95);
  // PoB 2 applies the independent unlucky roll after the cap, retaining fractional chance.
  return game === 'poe2' && options.unlucky ? chance * chance / 100 : chance;
}

export function computeDeflectChance(rating: number, accuracy: number, lucky = false): number {
  if (rating < 1) return 0;
  // PoB 2 Modules/Data.lua specifies 95, before the independent lucky roll.
  const chance = clamp(100 - Math.round(accuracy / Math.max(1, accuracy + rating * 0.12) * 150 - 50), 0, 95);
  return lucky ? (1 - (1 - chance / 100) ** 2) * 100 : chance;
}

import { computePoe2SelfStunChance } from './poe2/poe2Sync2822Skills.js';
export { computePoe2SelfStunChance };

export function runCalcDefence(build: Build, setup: CalcSetupResult): CalcDefenceResult {
  const {
    attackShrines,
    db,
    ruleset,
    tree,
    cfg,
    warnings,
    equippedItems,
    nonFlaskEquippedForUniques,
    allJewelItems,
    activeTreeNodes,
    allAllocatedNodeDefs,
    nodeOverrides,
    bodyLocalArmour,
    bodyLocalEvasion,
    bodyLocalEs,
    helmetLocalArmour,
    helmetLocalEvasion,
    helmetLocalEs,
    glovesLocalArmour,
    glovesLocalEvasion,
    glovesLocalEs,
    bootsLocalArmour,
    bootsLocalEvasion,
    bootsLocalEs,
    shieldLocalArmour,
    shieldLocalEvasion,
    shieldLocalEs,
    focusLocalEs,
    usingShield,
    usingTwoHanded,
    timelessEval,
    uniqueGearResult,
    preUniqueRes,
    keystonePoolResult,
    auraEval,
    auraMinionDb,
    auraEnemyDb,
    totalSpiritReserved: legacySpiritReserved,
    maxPower,
    maxFrenzy,
    maxEndurance,
    activePower,
    effEnemyDist,
    nightgripWardChaosPct,
  } = setup;

  const { shockMult, curseMult } = applyPlayerStress(build, db);
  if (build.game === 'poe1') {
    // CalcPerform derives recent use from the self-used main skill in combat.
    const group = build.skills.find(g => g.id === build.mainSkillGroupId) ?? build.skills.find(g => g.enabled);
    const defs = group?.enabled ? group.gems.filter(g => g.enabled).map(g => getGemById('poe1', g.gemId)) : [];
    const main = defs.filter(def => def?.category === 'active')[(group?.mainActiveSkillIndex ?? 1) - 1];
    const proxy = defs.some(def => def?.tags.some(tag => /^(?:trap|mine|totem|trigger)$/i.test(tag)));
    if (main && !proxy) {
      for (const [key, flag] of [['AttackedRecently', ModFlag.Attack], ['CastSpellRecently', ModFlag.Spell]] as const) {
        const explicit = cfg.rawInputs?.['condition' + key] ?? db.getEvalContext().conditions[key];
        db.setCondition(key, Boolean(explicit ?? (main.modFlags & flag)));
      }
    }
  } else if (db.getEvalContext().multipliers.MinionPresenceCount === undefined &&
      db.rawMods('ManaRegen').some(mod => mod.tags?.some(tag => tag.type === 'Multiplier' && tag.var === 'MinionPresenceCount'))) {
    // Combat assumes each distinct summon limit once unless configured, including explicit zero.
    const limits = new Map<string, number>();
    for (const group of build.skills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
      for (const gem of group.gems) {
        const base = gem.enabled && getGemById('poe2', gem.gemId)?.minionBase;
        if (!base || !base.limitStat || !base.baseLimit) continue;
        const count = db.override(base.limitStat) ?? (base.baseLimit + db.sum('BASE', base.limitStat));
        limits.set(base.limitStat, Math.max(limits.get(base.limitStat) ?? 0, count));
      }
    }
    if (limits.size) db.setMultiplier('MinionPresenceCount', [...limits.values()].reduce((sum, n) => sum + n, 0));
  }

  // Bare custom keystones use the legacy parser. On the 1.0 tree replace that
  // shorthand with the current trigger and incoming critical damage penalty.
  if (build.game === 'poe2' && build.tree.treeVersion === '1_0' && /^Pain Attunement\s*$/im.test(cfg.customMods ?? '')) {
    const source = 'Custom Modifiers';
    for (const name of ['CritDamageBonusLowLifeMore', 'CritDamageBonusFullLifeMore']) {
      const legacy = db.calcStat(name).sources.find(s => s.type === 'BASE' && sourceIs(s, sourceIds.custom, source));
      if (legacy) db.setDerivedBase({ name, type: 'BASE', value: -Number(legacy.value), flags: 0, keywordFlags: 0,
        source, sourceId: sourceIds.derived('Pain Attunement correction') }, 'Pain Attunement correction');
    }
    if (!db.flag('PainAttunement')) {
      db.addMod({ name: 'Damage', type: 'MORE', value: 20, source: 'Pain Attunement', sourceId: sourceIds.derived('Pain Attunement'), flags: 0, keywordFlags: 0,
        tags: [{ type: 'Condition', var: 'HitByEnemyOnLowLifeInPast8Seconds' }] });
      db.addMod({ name: 'CritExtraDamageTaken', type: 'MORE', value: 50, source: 'Pain Attunement', sourceId: sourceIds.derived('Pain Attunement'), flags: 0, keywordFlags: 0 });
    }
  }
  const charmEmpowerments = build.game === 'poe2' ? applyPoe2CharmEmpowerments(build, db) : undefined;
  if (build.game === 'poe2') {
    applyPoe2SocketedMultipliers(build, db, nonFlaskEquippedForUniques);
    primePoe2UniqueConditions(db, auraEnemyDb);
    applyPoe2SelfChillSlowPotency(db);
    db.setStat('Tribute', Math.floor(db.calcStat('Tribute').total));
  }

  if (build.game === 'poe1') {
    for (const [kind, gemId] of [
      ['Zombie', 'poe1_raisezombie'],
      ['Skeleton', 'poe1_summonskeletons'],
      ['Spectre', 'poe1_raisespectre'],
    ] as const) {
      const condition = 'Have' + kind;
      const configured = cfg.rawInputs?.['condition' + condition];
      const active = typeof configured === 'boolean' ? configured : build.skills.some(group =>
        group.enabled && (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
        group.gems.some(gem => gem.enabled && gem.gemId === gemId),
      );
      db.setCondition(condition, active);
      auraMinionDb.setCondition(condition, active);
    }
  }

  const { str, dex, int } = evaluateAttributesTwoPass(db);
  publishCombinedAttributes(db);
  const strStat = { ...db.calcStat('Str'), total: str };
  const dexStat = { ...db.calcStat('Dex'), total: dex };
  const intStat = { ...db.calcStat('Int'), total: int };

  injectAttributeScaling(db, str, dex, int);

  const skipAllAttrInherent =
    timelessEval.supremeOstentation || db.flag('NoAttributeBonuses') || db.flag('SupremeOstentation');

  if (
    ruleset.lifePerStrength > 0 &&
    !skipAllAttrInherent &&
    !timelessEval.noStrLifeBonus &&
    !db.flag(['NoStrLifeBonus', 'NoStrengthBonusToLife'])
  ) {
    const effLifePerStr = db.flag('StrLifeHalved')
      ? ruleset.lifePerStrength * 0.5
      : ruleset.lifePerStrength;
    db.addMod({ name: 'Life', type: 'BASE', value: Math.floor(str * effLifePerStr), flags: 0, keywordFlags: 0, source: `Strength (${str})` });
  }
  const hasIronFortressEquipped = nonFlaskEquippedForUniques.some(
    (e) => e.item.explicits.length === 0 && e.item.name.trim().toLowerCase() === 'the iron fortress',
  );
  const meleePhysOverride = db.override('MeleePhysPctPer10StrOverride');
  const hasStrengthDamageOverride = meleePhysOverride !== null || hasIronFortressEquipped;
  const effectiveMeleePhysPerStr =
    build.game === 'poe1' && hasStrengthDamageOverride
      ? (meleePhysOverride ?? 3) / 10
      : ruleset.meleePhysPctPerStrength;
  const strDmgBonus =
    effectiveMeleePhysPerStr > 0 && !skipAllAttrInherent
      ? Math.floor(str * effectiveMeleePhysPerStr)
      : 0;
  if (strDmgBonus > 0) {
    db.addMod({
      name: 'PhysicalDamage',
      type: 'INC',
      value: strDmgBonus,
      flags: ModFlag.Melee,
      keywordFlags: 0,
      source: hasStrengthDamageOverride ? `Strength (${str}, overridden damage bonus)` : `Strength (${str})`,
    });
    if (hasStrengthDamageOverride) {
      db.addMod({ name: 'StrDmgBonusRatioOverrideApplied', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'The Iron Fortress' });
    }
    if (db.flag('IronWill')) {
      db.addMod({ name: 'Damage', type: 'INC', value: strDmgBonus, flags: ModFlag.Spell, keywordFlags: 0, source: `Iron Will (Strength ${str})` });
    }
    if (db.flag('IronGrip')) {
      db.addMod({
        name: 'PhysicalDamage',
        type: 'INC',
        value: strDmgBonus,
        flags: ModFlag.Attack | ModFlag.Projectile,
        keywordFlags: 0,
        source: `Iron Grip (Strength ${str})`,
      });
    }
  }
  if (
    ruleset.accuracyPerDexterity > 0 &&
    !skipAllAttrInherent &&
    !timelessEval.noDexAccuracyBonus &&
    !db.flag('NoDexAccuracyBonus')
  ) {
    db.addMod({ name: 'Accuracy', type: 'BASE', value: Math.floor(dex * ruleset.accuracyPerDexterity), flags: 0, keywordFlags: 0, source: `Dexterity (${dex})` });
  }
  const ironReflexes = db.flag('IronReflexes');
  const noDexEvasionBonus =
    db.flag('NoDexBonusToEvasion') || db.flag('NoDexEvasionBonus') || db.flag('Magebane');
  if (
    ruleset.evasionPctPerDexterity > 0 &&
    !ironReflexes &&
    !skipAllAttrInherent &&
    !noDexEvasionBonus
  ) {
    db.addMod({ name: 'Evasion', type: 'INC', value: Math.floor(dex * ruleset.evasionPctPerDexterity), flags: 0, keywordFlags: 0, source: `Dexterity (${dex})` });
  }
  if (
    ruleset.manaPerIntelligence > 0 &&
    !skipAllAttrInherent &&
    !timelessEval.noIntManaBonus &&
    !db.flag('NoIntManaBonus')
  ) {
    db.addMod({ name: 'Mana', type: 'BASE', value: Math.floor(int * ruleset.manaPerIntelligence), flags: 0, keywordFlags: 0, source: `Intelligence (${int})` });
  }
  if (
    ruleset.esPctPerIntelligence > 0 &&
    !skipAllAttrInherent &&
    !db.flag('NoIntEsBonus') &&
    !db.flag('NoIntBonusToES')
  ) {
    db.addMod({ name: 'EnergyShield', type: 'INC', value: Math.floor(int * ruleset.esPctPerIntelligence), flags: 0, keywordFlags: 0, source: `Intelligence (${int})` });
  }
  if (db.flag('CritChancePerLowerStrInt')) {
    const lowerAttr = Math.min(str, int);
    if (lowerAttr > 0) {
      db.addMod({
        name: 'CritChance',
        type: 'INC',
        value: lowerAttr,
        flags: 0,
        keywordFlags: 0,
        source: `Righteous Providence (min Str/Int = ${lowerAttr})`,
      });
    }
  }

  // PoE 1 Champion Fortitude + Unstoppable Hero + MinimumFortification (e.g. Animate Guardian Kingmaker +10)
  const minFortifyBase = Math.max(0, Math.round(db.sum('BASE', 'MinimumFortification')));
  if (
    build.game === 'poe1' &&
    (db.flag('AlwaysFortified') || cfg.fortified || db.flag('UnstoppableHero') || minFortifyBase > 0)
  ) {
    const maxFort = Math.max(
      0,
      20 + Math.round(db.sum('BASE', 'MaxFortification') + db.sum('BASE', 'MaximumFortification')),
    );
    const cfgOrAlwaysFort =
      cfg.fortificationStacks !== undefined && cfg.fortificationStacks !== 20
        ? Math.min(maxFort, Math.max(0, Math.round(cfg.fortificationStacks)))
        : db.flag('AlwaysFortified') || cfg.fortified
          ? maxFort
          : 0;
    const effFort = Math.min(maxFort, Math.max(cfgOrAlwaysFort, minFortifyBase));
    db.setMultiplier('Fortification', effFort);
    if (effFort > 0) {
      db.setCondition('HaveFortification', true);
    }
    if (db.flag('UnstoppableHero') && effFort > 20) {
      const above20 = effFort - 20;
      db.addMod({
        name: 'Armour',
        type: 'MORE',
        value: above20 * 3,
        flags: 0,
        keywordFlags: 0,
        source: `Unstoppable Hero (${effFort} Fortification)`,
      });
      db.addMod({
        name: 'Evasion',
        type: 'MORE',
        value: above20 * 3,
        flags: 0,
        keywordFlags: 0,
        source: `Unstoppable Hero (${effFort} Fortification)`,
      });
      db.addMod({
        name: 'Speed',
        type: 'INC',
        value: above20 * 3,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: `Unstoppable Hero (${effFort} Fortification)`,
      });
    }
  }

  // 7. Compute Defence Output (matching official PoB CalcDefence.lua resource conversion order: ES -> Mana BEFORE Life -> ES!)
  const rawLifeEval = db.calcStat('Life');
  const lifeConvToEsPct = Math.min(100, Math.max(0, db.sum('BASE', 'LifeConvertToES')));
  const poe2LifeTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'LifeTotal') : 0;
  const prelimLife =
    lifeConvToEsPct > 0 && rawLifeEval.total > 1
      ? Math.max(1, Math.round(rawLifeEval.total * (1 - lifeConvToEsPct / 100) + poe2LifeTotalExtra))
      : Math.round(rawLifeEval.total + poe2LifeTotalExtra);
  // PerStat:Life can supply both Mana and the base ES converted by Eldritch Battery.
  if (build.game === 'poe2') db.setStat('Life', prelimLife);

  const convertEsBaseToMana = (value: number) => {
    if (!value) return;
    const source = 'Eldritch Battery (ES -> Mana)';
    db.addMod({ name: 'Mana', type: 'BASE', value, flags: 0, keywordFlags: 0, source });
    db.addMod({ name: 'EnergyShield', type: 'BASE', value: -value, flags: 0, keywordFlags: 0, source });
  };
  const poe2Eb = build.game === 'poe2' && (db.flag('Poe2EldritchBattery') || db.flag('EldritchBattery'));
  if (poe2Eb && !db.flag('Poe2EldritchBatteryApplied')) {
    convertEsBaseToMana(Math.max(0, db.sum('BASE', 'EnergyShield')));
    db.addMod({ name: 'Poe2EldritchBatteryApplied', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Eldritch Battery' });
  }

  let unscaledLifeConvEsBase = 0;
  if (
    build.game !== 'poe1' &&
    lifeConvToEsPct > 0 &&
    (build.game === 'poe2' ? !db.flag('ChaosInoculation') && rawLifeEval.base > 0 : rawLifeEval.total > 1)
  ) {
    unscaledLifeConvEsBase = Math.round(rawLifeEval.base * (lifeConvToEsPct / 100));
    db.addMod({ name: 'EnergyShield', type: 'BASE', value: unscaledLifeConvEsBase, flags: 0, keywordFlags: 0, source: 'Life Converted to Energy Shield' });
  }

  const poe2RawManaTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'ManaTotal') : 0;
  const poe2RawEsTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'EnergyShieldTotal') : 0;
  const poe2EsTotalExtra = poe2Eb ? 0 : poe2RawEsTotalExtra;
  const poe2ManaTotalExtra = poe2Eb
    ? poe2RawManaTotalExtra + Math.max(0, poe2RawEsTotalExtra)
    : poe2RawManaTotalExtra;

  const prelimMana = Math.round(db.calcStat('Mana').total + poe2ManaTotalExtra);
  const prelimEs = Math.round(db.calcStat('EnergyShield').total + poe2EsTotalExtra);
  const prelimAcc = Math.round(db.calcStat('Accuracy').total);
  if (
    !(build.game === 'poe1' && db.flag('BlackScytheTraining')) &&
    (build.game === 'poe2'
      ? Boolean(
          build.config.rawInputs?.conditionHaveEnergyShield ||
            build.config.rawInputs?.conditionFullEnergyShield,
        )
      : prelimEs > 0 || (lifeConvToEsPct > 0 && rawLifeEval.total > 1))
  ) {
    db.setCondition('HaveEnergyShield', true);
  }

  // Post-Life Ascendancy Mechanics (Gore Spike, Beidat's Hand/Will/Gaze, Smith of Kitava, Juggernaut Undeniable, Chieftain Valako/Tasalio, Slayer Masterful Form, Assassin Deadly Infusion)
  applyPostLifeAscendancyMechanics({
    game: build.game,
    db,
    allocatedNodes: allAllocatedNodeDefs,
    config: cfg,
    str,
    dex,
    int,
    maxLife: prelimLife,
    maxMana: prelimMana,
    maxEnergyShield: prelimEs,
    accuracy: prelimAcc,
    maxPowerCharges: maxPower,
    maxFrenzyCharges: maxFrenzy,
    maxEnduranceCharges: maxEndurance,
    activePowerCharges: activePower,
  });
  db.setStat('Accuracy', Math.round(db.calcStatTotal('Accuracy')));
  // Evaluate Arcane Surge AFTER post-life ascendancies so Stormweaver `Force of Will` scales `ArcaneSurgeEffect`
  // Also auto-activate on PoE 1 when Arcane Surge Support is linked in any enabled group
  const hasEnabledArcaneSurgeSupport =
    build.game === 'poe1' &&
    build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          return Boolean(gd && gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '') === 'arcane surge');
        }),
    );
  if (
    cfg.buffArcaneSurge ||
    hasEnabledArcaneSurgeSupport ||
    db.getEvalContext().conditions.AffectedByArcaneSurge ||
    db.flag('Condition:ArcaneSurge') ||
    db.flag('Condition:AffectedByArcaneSurge') ||
    hasSpellArcaneSurgeOnHit(build, db)
  ) {
    db.setCondition('AffectedByArcaneSurge', true);
    const asEff = Math.max(0, 1 + db.sum('INC', ['ArcaneSurgeEffect', 'BuffEffectOnSelf']) / 100);
    const defaultAsCast = build.game === 'poe2' ? 15 : 20;
    const defaultAsMana = build.game === 'poe2' ? 20 : 30;
    const asCastSpd = (db.max('ArcaneSurgeCastSpeed') ?? defaultAsCast) * asEff;
    const asManaRegen = (db.max('ArcaneSurgeManaRegen') ?? defaultAsMana) * asEff;
    const asSpellMore =
      Math.max(db.max('ArcaneSurgeDamage') ?? 0, db.sum('BASE', 'ArcaneSurgeDamage')) * asEff;
    db.addMod({ name: 'Speed', type: 'INC', value: asCastSpd, flags: ModFlag.Spell, keywordFlags: 0, source: 'Arcane Surge' });
    db.addMod({
      name: build.game === 'poe2' && db.flag('ArcaneSurgeLifeRegen') ? 'LifeRegen' : 'ManaRegen',
      type: build.game === 'poe2' ? 'MORE' : 'INC',
      value: asManaRegen,
      flags: 0,
      keywordFlags: 0,
      source: 'Arcane Surge',
    });
    if (asSpellMore > 0) {
      db.addMod({ name: 'Damage', type: 'MORE', value: asSpellMore, flags: ModFlag.Spell, keywordFlags: 0, source: 'Arcane Surge' });
    }
  }

  // Pool-Conversion Keystones & Faithguard (CI, Faithguard ES->Ward INC redirection, Iron Reflexes hybrid-safe conversion)
  if (build.game === 'poe1' && db.flag('EsIncreasedByChaosRes')) {
    const override = db.override('ChaosResist');
    const maximum = db.override('MaxResist');
    const cap = Math.min(90, maximum ?? db.sum('BASE', 'ChaosResistMax'));
    const resistance = db.flag('ChaosInoculation') ? 100 : Math.min(cap, override ?? db.calcStat('ChaosResist').total);
    db.addMod({ name: 'EnergyShield', type: 'INC', value: resistance,
      flags: 0, keywordFlags: 0, source: 'Chaos Resistance as Energy Shield' });
  }
  // Preserve actual overrides before the pool helper represents CI immunity as 100% resistance.
  const chaosOverride = db.override('ChaosResist');
  const chaosMaxOverride = db.override('ChaosResistMax');
  const poolConvRes = applyPoolConversionsAndKeystones({
    game: build.game,
    db,
    allocatedNodes: allAllocatedNodeDefs,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: allJewelItems,
    dex,
    deferIronReflexes: true,
  });
  // Power of Purpose (80% of Maximum Mana converted to twice that much Armour)
  if (timelessEval.powerOfPurpose) {
    const prePopMana = Math.round(db.calcStat('Mana').total);
    const convertedMana = Math.round(
      prePopMana * (timelessEval.powerOfPurpose.manaConvertedPct / 100),
    );
    if (convertedMana > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: convertedMana * timelessEval.powerOfPurpose.armourMultiplier,
        flags: 0,
        keywordFlags: 0,
        source: 'Power of Purpose (Mana -> Armour)',
      });
      db.addMod({
        name: 'Mana',
        type: 'MORE',
        value: -timelessEval.powerOfPurpose.manaConvertedPct,
        flags: 0,
        keywordFlags: 0,
        source: 'Power of Purpose',
      });
    }
  }
  // PoE 1 Heroic Tragedy Vorana (Black Scythe Training: Removes all Energy Shield)
  if (build.game === 'poe1' && db.flag('BlackScytheTraining')) {
    db.addMod({
      name: 'EnergyShield',
      type: 'OVERRIDE',
      value: 0,
      flags: 0,
      keywordFlags: 0,
      source: 'Black Scythe Training',
    });
  }

  // The Apostate (`ConvertArmourESToLife`, PoB1 CalcPerform.lua:1564): Gain Maximum Life instead of ES from equipped Armour items
  if (build.game === 'poe1' && db.flag('ConvertArmourESToLife')) {
    const armourEsToLife = bodyLocalEs + helmetLocalEs + glovesLocalEs + bootsLocalEs + shieldLocalEs;
    if (armourEsToLife > 0) {
      db.addMod({
        name: 'Life',
        type: 'BASE',
        value: armourEsToLife,
        flags: 0,
        keywordFlags: 0,
        source: 'The Apostate (Armour ES -> Life)',
      });
      db.addMod({
        name: 'EnergyShield',
        type: 'BASE',
        value: -armourEsToLife,
        flags: 0,
        keywordFlags: 0,
        source: 'The Apostate (Armour ES -> Life)',
      });
    }
  }

  // PoE 1 Weapon-Socket-Scoped Masteries (`Staff Mastery`):
  // `Two Hand Mastery` Main Hand Weapon Armour/Evasion per-socket mods are natively bound to
  // `${Color}SocketInWeapon 1` in `modParserPoe1.ts`; compensate `Staff Mastery` non-Staff sockets here.
  if (build.game === 'poe1' && build.tree.masteryEffects) {
    const mults = db.getEvalContext().multipliers;
    const totalR = mults.RedSocket ?? 0;
    const totalB = mults.BlueSocket ?? 0;
    const w1Slot =
      build.activeWeaponSet === 2 && build.equipped['Weapon 1 Swap'] ? 'Weapon 1 Swap' : 'Weapon 1';
    const w1Item = build.equipped[w1Slot] ? build.items[build.equipped[w1Slot]!] : undefined;
    const w1R = mults[`RedSocketIn${w1Slot}`] ?? mults['RedSocketInWeapon 1'] ?? 0;
    const w1B = mults[`BlueSocketIn${w1Slot}`] ?? mults['BlueSocketInWeapon 1'] ?? 0;
    const w1IsStaff = Boolean(
      w1Item &&
        (w1Item.weaponStats?.weaponType === 'Staff' ||
          /\b(?:staff|warstaff|quarterstaff)\b/i.test(w1Item.baseName)),
    );
    for (const [masteryNodeIdStr, rawMastery] of Object.entries(build.tree.masteryEffects)) {
      const mNodeId = Number(masteryNodeIdStr);
      if (
        !activeTreeNodes.has(mNodeId) ||
        build.tree.nodeOverrides?.[mNodeId] ||
        tree.nodes[mNodeId]?.kind !== 'mastery' ||
        typeof rawMastery !== 'string'
      ) {
        continue;
      }
      for (const rawLine of rawMastery.split(/\r?\n/)) {
        const line = rawLine.trim();
        let m = line.match(/^(\d+)% increased maximum Life per Red Socket on equipped Staff$/i);
        if (m) {
          const excess = Math.max(0, totalR - (w1IsStaff ? w1R : 0));
          if (excess > 0) {
            db.addMod({
              name: 'Life',
              type: 'INC',
              value: -Number(m[1]) * excess,
              flags: 0,
              keywordFlags: 0,
              source: 'Mastery: Staff Mastery (Staff socket scope)',
            });
          }
          continue;
        }
        m = line.match(/^(\d+)% increased maximum Mana per Blue Socket on equipped Staff$/i);
        if (m) {
          const excess = Math.max(0, totalB - (w1IsStaff ? w1B : 0));
          if (excess > 0) {
            db.addMod({
              name: 'Mana',
              type: 'INC',
              value: -Number(m[1]) * excess,
              flags: 0,
              keywordFlags: 0,
              source: 'Mastery: Staff Mastery (Staff socket scope)',
            });
          }
        }
      }
    }
  }

  // Pre-seed Overcapped/Uncapped Resistances BEFORE Mana & Life evaluation so Foulborn Choir of the Storm
  // (`% increased maximum Mana per Overcapped Lightning Resistance`) evaluates against real overcapped resists!
  const maxBlockAppliesToMaxRes = db.flag('MaxBlockAppliesToMaxRes');
  const resolveMaxResist = (stat: string) => {
    const override = db.override('AllResistMaxOverride');
    const bonus = maxBlockAppliesToMaxRes ? db.sum('BASE', 'BlockChanceMax') : 0;
    return Math.min(90, Math.round(override ?? (db.sum('BASE', stat) + bonus)));
  };
  let prelimCappedChaosResAbove0 = 0;
  {
    let pFireMax = resolveMaxResist('FireResistMax');
    let pColdMax = resolveMaxResist('ColdResistMax');
    let pLightMax = resolveMaxResist('LightningResistMax');
    if (uniqueGearResult.meldingOfTheFleshActive || db.flag('ElementalResistMaxIsHighestResistMax')) {
      const pHi = Math.max(pFireMax, pColdMax, pLightMax);
      pFireMax = pHi;
      pColdMax = pHi;
      pLightMax = pHi;
    }
    const pChaosMax = resolveMaxResist('ChaosResistMax');
    const pEvalRes = (st: string): number => {
      const ov = db.override(st);
      if (ov !== null) return Math.round(ov);
      return Math.round(db.sum('BASE', st) * Math.max(0, 1 + db.sum('INC', st) / 100) * db.more(st));
    };
    const pZeroEle = db.flag('ZeroElementalResistances');
    const pFireRaw = pZeroEle ? 0 : pEvalRes('FireResist');
    const pColdRaw = pZeroEle ? 0 : pEvalRes('ColdResist');
    const pLightRaw = pZeroEle ? 0 : pEvalRes('LightningResist');
    const pChaosRaw = (db.flag('ChaosImmune') || poolConvRes.chaosInoculation) && build.game === 'poe1' ? 100 : pEvalRes('ChaosResist');
    prelimCappedChaosResAbove0 = Math.max(0, Math.min(pChaosMax, pChaosRaw));
    if (build.game === 'poe2') {
      db.setStat('FireResist', pZeroEle ? 0 : Math.min(pFireMax, pFireRaw));
      db.setStat('ColdResist', pZeroEle ? 0 : Math.min(pColdMax, pColdRaw));
      db.setStat('LightningResist', pZeroEle ? 0 : Math.min(pLightMax, pLightRaw));
      db.setStat('ChaosResist', Math.min(pChaosMax, pChaosRaw));
    }
    db.setStat('UncappedFireResist', pFireRaw);
    db.setStat('UncappedColdResist', pColdRaw);
    db.setStat('UncappedLightningResist', pLightRaw);
    db.setStat('UncappedChaosResist', pChaosRaw);
    const pFireOver = Math.max(0, pFireRaw - pFireMax);
    const pColdOver = Math.max(0, pColdRaw - pColdMax);
    const pLightOver = Math.max(0, pLightRaw - pLightMax);
    const pChaosOver = Math.max(0, pChaosRaw - pChaosMax);
    db.setStat('OvercappedFireResist', pFireOver);
    db.setStat('OvercappedColdResist', pColdOver);
    db.setStat('OvercappedLightningResist', pLightOver);
    db.setStat('OvercappedChaosResist', pChaosOver);
    db.setStat('FireResistOverCap', pFireOver);
    db.setStat('ColdResistOverCap', pColdOver);
    db.setStat('LightningResistOverCap', pLightOver);
    db.setStat('ChaosResistOverCap', pChaosOver);
    if (pLightOver > 0 && db.flag('ManaIncreasedByOvercappedLightningRes')) {
      const hasScalingManaMod = db.entriesByPrefix('Mana').some(([name, mods]) =>
        name === 'Mana' && mods.some(mod => mod.type === 'INC' && mod.tags?.some(tag =>
          tag.type === 'PerStat' && (tag.stat === 'LightningResistOverCap' || tag.stat === 'OvercappedLightningResist'))));
      if (!hasScalingManaMod) {
        db.addMod({ name: 'Mana', type: 'INC', value: pLightOver, flags: 0, keywordFlags: 0,
          source: 'Overcapped Lightning Resistance' });
      }
    }
  }

  // Evaluate Life & Mana FIRST and expose them in ModEvalContext BEFORE ES / Spirit / Armour / Evasion
  // so PerStat:Life (PoE 2 Prism Guardian Spirit) and PerStat:Mana evaluate against real pool totals!
  const lifeEval = db.calcStat('Life');
  const poe1ManaEval = build.game === 'poe1' ? db.calcStat('Mana') : undefined;
  const lifeOverriddenOne = lifeEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 1);
  // Upstream PoB 2 CalcDefence.lua:87-96 & 1425-1454: Life -> Armour conversion (e.g. Decree of Loyalty)
  const rawLifeConvToArmourPct = Math.max(
    0,
    db.sum('BASE', 'LifeConvertToArmour') +
      prelimCappedChaosResAbove0 * db.sum('BASE', 'LifeConvertToArmourPerChaosResAbove0'),
  );
  const rawLifeGainAsArmourPct = Math.max(
    0,
    db.sum('BASE', 'LifeGainAsArmour') +
      prelimCappedChaosResAbove0 * db.sum('BASE', 'LifeGainAsArmourPerChaosResAbove0'),
  );
  const rawTotalLifeConvPct = lifeConvToEsPct + rawLifeConvToArmourPct;
  const totalLifeConvPct = Math.min(100, rawTotalLifeConvPct);
  const lifeConvScale = rawTotalLifeConvPct > 100 ? 100 / rawTotalLifeConvPct : 1;
  const effLifeConvToEsPct = lifeConvToEsPct * lifeConvScale;
  const effLifeConvToArmourPct = rawLifeConvToArmourPct * lifeConvScale;
  const lifeToArmourRatePct = effLifeConvToArmourPct + rawLifeGainAsArmourPct;
  // Keep combined Life -> ES + Life -> Armour conversion proportionally capped at 100% of Life.
  if (build.game !== 'poe1' && lifeConvScale < 1 && unscaledLifeConvEsBase > 0) {
    const scaledLifeConvEsBase = Math.round(rawLifeEval.base * (effLifeConvToEsPct / 100));
    const esConvDelta = scaledLifeConvEsBase - unscaledLifeConvEsBase;
    if (esConvDelta !== 0) {
      db.addMod({
        name: 'EnergyShield',
        type: 'BASE',
        value: esConvDelta,
        flags: 0,
        keywordFlags: 0,
        source: 'Life Converted to Energy Shield (100% Conversion Cap Scale)',
      });
    }
  }
  if (!lifeOverriddenOne && lifeToArmourRatePct > 0 && lifeEval.base > 0) {
    const convertedArmourBase = Math.round(lifeEval.base * (lifeToArmourRatePct / 100));
    if (convertedArmourBase > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: convertedArmourBase,
        flags: 0,
        keywordFlags: 0,
        source: 'Life Converted to Armour',
      });
    }
    if (poe2LifeTotalExtra > 0) {
      const convertedArmourTotal = Math.round(poe2LifeTotalExtra * (lifeToArmourRatePct / 100));
      if (convertedArmourTotal > 0) {
        db.addMod({
          name: 'ArmourTotal',
          type: 'BASE',
          value: convertedArmourTotal,
          flags: 0,
          keywordFlags: 0,
          source: 'Life Converted to Armour',
        });
      }
    }
  }
  const preCiLife = Math.max(1, Math.round((lifeEval.base * (1 + lifeEval.incPct / 100) * lifeEval.moreMultiplier +
    poe2LifeTotalExtra) * (1 - totalLifeConvPct / 100)));
  const life = lifeOverriddenOne
    ? 1
    : totalLifeConvPct > 0 && lifeEval.total > 1
      ? Math.max(1, Math.round((lifeEval.total + poe2LifeTotalExtra) * (1 - totalLifeConvPct / 100)))
      : Math.round(lifeEval.total + poe2LifeTotalExtra);
  // Final Life can differ after Life-to-Armour conversion. Only transfer the
  // change in Life-dependent base ES, leaving Life converted to ES in place.
  const updateEb = poe2Eb && life !== prelimLife;
  const priorEsBase = updateEb ? db.sum('BASE', 'EnergyShield') : 0;
  db.setStat('Life', life);
  if (updateEb) convertEsBaseToMana(db.sum('BASE', 'EnergyShield') - priorEsBase);
  const manaEval = poe1ManaEval ?? db.calcStat('Mana');
  const manaOverriddenZero = manaEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
  const mana = manaOverriddenZero ? 0 : Math.round(manaEval.total + poe2ManaTotalExtra);
  db.setStat('Mana', mana);
  if (build.game === 'poe2') {
    const raw = cfg.rawInputs;
    const maxMana = Number(raw?.maxMana ?? mana);
    const currentPct = Number(raw?.manaPercent ?? raw?.currentManaPercent ?? raw?.currentManaPercentage ??
      (raw?.currentMana !== undefined && maxMana > 0 ? 100 * Number(raw.currentMana) / maxMana : 100));
    db.setStat('ManaPercent', Number.isFinite(currentPct) ? clamp(currentPct, 0, 100) : 100);
  }

  // Compute Mana & Life Reservations before ES/Armour so Guardian Radiant Faith & The Ivory Tower apply cleanly!
  const genericResEff = db.sum('INC', 'ReservationEfficiency');
  const manaResEff = Math.max(-90, db.sum('INC', 'ManaReservationEfficiency') + genericResEff);
  const lifeResEff = Math.max(-90, db.sum('INC', 'LifeReservationEfficiency') + genericResEff);
  let totalLifeReservedFlat = 0;
  const ciLife = build.game === 'poe2' && life === 1 && db.flag('ChaosInoculation');
  if (ciLife) db.setCondition('LowLife', false);
  if (life > 1 || ciLife) {
    let totalLifeReservedBaseFlat = 0;
    let totalLifeReservedPct = 0;
    for (const res of auraEval.lifeReservations) {
      if (res.zeroedByBlessing) continue;
      if (res.basePct > 0) {
        const { effectivePct } = computeReservationAmounts(
          res.basePct,
          0,
          res.multiplier,
          lifeResEff + res.localEfficiencyPct,
          0,
          res.reservationIncPct ?? 0,
        );
        totalLifeReservedPct += effectivePct;
      }
      if (res.baseFlat > 0) {
        const { effectiveFlat } = computeReservationAmounts(
          0,
          res.baseFlat,
          res.multiplier,
          lifeResEff + res.localEfficiencyPct,
          life,
          res.reservationIncPct ?? 0,
        );
        totalLifeReservedBaseFlat += effectiveFlat;
      }
    }
    const extraLifeResPct = Math.max(0, db.sum('BASE', build.game === 'poe2'
      ? ['ExtraLifeReserved', 'LifeReservedPct']
      : 'ExtraLifeReserved'));
    if (extraLifeResPct > 0) {
      totalLifeReservedPct += extraLifeResPct;
    }
    if (build.game === 'poe2') {
      const converted = evaluateSpiritReservations(build, db, 0);
      totalLifeReservedPct += converted.lifePercent;
      const activeAugments = countPoe2EquipmentAugments(
        nonFlaskEquippedForUniques.map(({ item }) => item),
      );
      db.setMultiplier('IdolsInEquipment', activeAugments.idols);
      db.setMultiplier('NonIdolAugmentsInEquipment', activeAugments.nonIdols);
      db.setMultiplier('SocketedRune', activeAugments.runes);
    }
    // Upstream PoB CalcPerform.lua:576: sum reserved percentage across skills before ceiling.
    totalLifeReservedFlat =
      totalLifeReservedBaseFlat +
      (totalLifeReservedPct > 0 ? Math.ceil(life * (totalLifeReservedPct / 100) - 1e-9) : 0);
  }
  const lifeUnreserved = Math.max(0, life - totalLifeReservedFlat);
  const lifeReservedForStats = Math.min(life, totalLifeReservedFlat);
  db.setStat('LifeReserved', lifeReservedForStats);
  db.setStat('LifeUnreserved', lifeUnreserved);
  // Hoist autoLowLife BEFORE ES/Armour/Evasion so LowLife defence modifiers (e.g. Arcane Intensity / Wondertrap / Pain Attunement) apply!
  const lowLifeThresholdPct = db.override('LowLifeThreshold') ?? db.override('LowLifePercentage') ??
    (ruleset.game === 'poe2' ? 35 : 50);
  const autoLowLife =
    life > 1 && totalLifeReservedFlat > 0 && lifeUnreserved <= life * (lowLifeThresholdPct / 100);
  if (autoLowLife && !cfg.conditionLowLife) {
    db.setCondition('LowLife', true);
    db.setCondition('FullLife', false);
    if (build.game === 'poe1' && db.flag('PainAttunement')) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 30,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Pain Attunement (Low Life)', sourceId: sourceIds.derived('Pain Attunement'),
      });
    }
  }
  // The Ivory Tower: "+30 to maximum Energy Shield per 100 Reserved Life" (applied BEFORE ES calc & Energy Blade!)
  if (totalLifeReservedFlat > 0) {
    for (const { item } of nonFlaskEquippedForUniques) {
      for (const rawLine of [...item.implicits, ...item.explicits]) {
        const clean = build.game === 'poe1'
          ? normalizeStatLineToEn(rawLine.replace(/\{[^}]*\}/g, '').trim(), 'poe1')
          : rawLine.replace(/^\{[^}]*\}/g, '').trim();
        const mIvory = clean.match(/^\+(\d+) to maximum Energy Shield per (\d+) Reserved Life$/i);
        if (mIvory) {
          const perVal = Number(mIvory[1]);
          const perDiv = Math.max(1, Number(mIvory[2]));
          const bonusEs = Math.floor(lifeReservedForStats / perDiv) * perVal;
          if (bonusEs > 0) {
            db.addMod({
              name: 'EnergyShield',
              type: 'BASE',
              value: bonusEs,
              flags: 0,
              keywordFlags: 0,
              source: `${item.name} (Reserved Life)`,
            });
          }
        }
      }
    }
  }
  let totalManaReservedFlat = 0;
  let totalManaReservedPctExact = 0;
  if (mana > 0) {
    let totalManaReservedBaseFlat = 0;
    for (const res of auraEval.manaReservations) {
      if (res.zeroedByBlessing) continue;
      if (res.basePct > 0) {
        const { effectivePct } = computeReservationAmounts(
          res.basePct,
          0,
          res.multiplier,
          manaResEff + res.localEfficiencyPct,
          0,
          res.reservationIncPct ?? 0,
        );
        totalManaReservedPctExact += effectivePct;
      }
      if (res.baseFlat > 0) {
        const { effectiveFlat } = computeReservationAmounts(
          0,
          res.baseFlat,
          res.multiplier,
          manaResEff + res.localEfficiencyPct,
          mana,
          res.reservationIncPct ?? 0,
        );
        totalManaReservedBaseFlat += effectiveFlat;
      }
    }
    // Upstream PoB CalcPerform.lua:576: sum reserved percentage across skills before ceiling.
    totalManaReservedFlat =
      totalManaReservedBaseFlat +
      (totalManaReservedPctExact > 0 ? Math.ceil(mana * (totalManaReservedPctExact / 100) - 1e-9) : 0);
  }
  const hasRadiantFaith =
    build.game === 'poe1' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'radiant faith');
  if (hasRadiantFaith && totalManaReservedFlat > 0) {
    const rfArmour = Math.floor(totalManaReservedFlat * 0.25);
    const rfEs = Math.floor(totalManaReservedFlat * 0.1);
    if (rfArmour > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: rfArmour,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Radiant Faith',
      });
    }
    if (rfEs > 0) {
      db.addMod({
        name: 'EnergyShield',
        type: 'BASE',
        value: rfEs,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Radiant Faith',
      });
    }
  }

  if (build.game === 'poe2') {
    const lifeAsExtraWardBase = Math.round(rawLifeEval.base * db.sum('BASE', ['LifeGainAsWard', 'LifeGainAsRunicWard']) / 100);
    if (lifeAsExtraWardBase > 0) {
      db.addMod({ name: 'Ward', type: 'BASE', value: lifeAsExtraWardBase, flags: 0, keywordFlags: 0,
        source: 'Life Gained as Extra Runic Ward' });
    }
    const hasWard = Math.round(db.calcStat('Ward').total + db.sum('BASE', 'WardTotal')) > 0;
    const conditions = db.getEvalContext().conditions;
    const missingWard = conditions.LowWard || conditions.MissingWard || conditions.LowRunicWard ||
      conditions.MissingRunicWard || conditions.NoRunicWard;
    db.setCondition('FullRunicWard', hasWard && !missingWard && cfg.rawInputs?.conditionFullRunicWard !== false);
  }

  // Pre-evaluate raw & max resistances before Armour/Evasion so Breach/Grasping Mail Overcapped/Uncapped Resist scaling works!
  let fireMaxResist = resolveMaxResist('FireResistMax');
  let coldMaxResist = resolveMaxResist('ColdResistMax');
  let lightningMaxResist = resolveMaxResist('LightningResistMax');
  if (uniqueGearResult.meldingOfTheFleshActive || db.flag('ElementalResistMaxIsHighestResistMax')) {
    const highestEleMax = Math.max(fireMaxResist, coldMaxResist, lightningMaxResist);
    for (const [statName, curMax] of [
      ['FireResistMax', fireMaxResist],
      ['ColdResistMax', coldMaxResist],
      ['LightningResistMax', lightningMaxResist],
    ] as const) {
      if (
        curMax < highestEleMax &&
        !db.calcStat(statName).sources.some((s) => sourceIs(s, sourceIds.melding, 'Melding of the Flesh'))
      ) {
        db.addMod({
          name: statName,
          type: 'BASE',
          value: highestEleMax - curMax,
          flags: 0,
          keywordFlags: 0,
          source: 'Melding of the Flesh', sourceId: sourceIds.melding,
        });
      }
    }
    fireMaxResist = highestEleMax;
    coldMaxResist = highestEleMax;
    lightningMaxResist = highestEleMax;
  }
  const chaosMaxResist = resolveMaxResist('ChaosResistMax');

  const evalSignedResist = (stat: string): number => {
    const ov = db.override(stat);
    if (ov !== null) return Math.round(ov);
    return Math.round(db.sum('BASE', stat) * Math.max(0, 1 + db.sum('INC', stat) / 100) * db.more(stat));
  };
  const zeroEleRes = db.flag('ZeroElementalResistances');
  const fireRaw = zeroEleRes ? 0 : evalSignedResist('FireResist');
  const coldRaw = zeroEleRes ? 0 : evalSignedResist('ColdResist');
  const lightningRaw = zeroEleRes ? 0 : evalSignedResist('LightningResist');
  const chaosImmune = db.flag('ChaosImmune') || poolConvRes.chaosInoculation;
  const chaosRaw =
    chaosImmune && build.game === 'poe1' ? 100 : evalSignedResist('ChaosResist');
  const fireResist = zeroEleRes ? 0 : Math.min(fireMaxResist, fireRaw);
  const coldResist = zeroEleRes ? 0 : Math.min(coldMaxResist, coldRaw);
  const lightningResist = zeroEleRes ? 0 : Math.min(lightningMaxResist, lightningRaw);
  const chaosResist = chaosImmune && build.game === 'poe1' ? 100 : Math.min(chaosMaxResist, chaosRaw);
  if (build.game === 'poe2') {
    db.setStat('FireResist', fireResist);
    db.setStat('ColdResist', coldResist);
    db.setStat('LightningResist', lightningResist);
    db.setStat('ChaosResist', chaosResist);
  }
  db.setStat('UncappedFireResist', fireRaw);
  db.setStat('UncappedColdResist', coldRaw);
  db.setStat('UncappedLightningResist', lightningRaw);
  db.setStat('UncappedChaosResist', chaosRaw);
  const fireOvercap = Math.max(0, fireRaw - fireMaxResist);
  const coldOvercap = Math.max(0, coldRaw - coldMaxResist);
  const lightOvercap = Math.max(0, lightningRaw - lightningMaxResist);
  db.setStat('OvercappedFireResist', fireOvercap);
  db.setStat('OvercappedColdResist', coldOvercap);
  db.setStat('OvercappedLightningResist', lightOvercap);
  db.setStat('FireResistOverCap', fireOvercap);
  db.setStat('ColdResistOverCap', coldOvercap);
  db.setStat('LightningResistOverCap', lightOvercap);
  db.setStat('FireResistOver75', Math.max(0, Math.min(fireRaw, fireMaxResist) - 75));
  db.setStat('ColdResistOver75', Math.max(0, Math.min(coldRaw, coldMaxResist) - 75));
  db.setStat('LightningResistOver75', Math.max(0, Math.min(lightningRaw, lightningMaxResist) - 75));

  if (db.flag('ArmourIncPerOvercappedFireRes') && fireRaw > fireMaxResist) {
    db.addMod({
      name: 'Armour',
      type: 'INC',
      value: fireRaw - fireMaxResist,
      flags: 0,
      keywordFlags: 0,
      source: 'Overcapped Fire Resistance',
    });
  }
  if (db.flag('ArmourIncPerUncappedFireRes') && fireRaw > 0) {
    db.addMod({
      name: 'Armour',
      type: 'INC',
      value: fireRaw,
      flags: 0,
      keywordFlags: 0,
      source: 'Uncapped Fire Resistance',
    });
  }
  if (db.flag('EvasionIncPerOvercappedColdRes') && coldRaw > coldMaxResist) {
    db.addMod({
      name: 'Evasion',
      type: 'INC',
      value: coldRaw - coldMaxResist,
      flags: 0,
      keywordFlags: 0,
      source: 'Overcapped Cold Resistance',
    });
  }
  if (db.flag('EvasionIncPerUncappedColdRes') && coldRaw > 0) {
    db.addMod({
      name: 'Evasion',
      type: 'INC',
      value: coldRaw,
      flags: 0,
      keywordFlags: 0,
      source: 'Uncapped Cold Resistance',
    });
  }
  if (db.flag('CritIncPerOvercappedLightRes') && lightningRaw > lightningMaxResist) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: lightningRaw - lightningMaxResist,
      flags: 0,
      keywordFlags: 0,
      source: 'Overcapped Lightning Resistance',
    });
  }
  if (db.flag('CritIncPerUncappedLightRes') && lightningRaw > 0) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: lightningRaw,
      flags: 0,
      keywordFlags: 0,
      source: 'Uncapped Lightning Resistance',
    });
  }

  if (db.flag('EsIncAppliesToWardInstead')) {
    const esIncVal = db.calcStat('EnergyShield').incPct;
    if (esIncVal !== 0) {
      db.addMod({
        name: 'Ward',
        type: 'INC',
        value: esIncVal,
        flags: 0,
        keywordFlags: 0,
        source: 'Faithguard (ES -> Ward)',
      });
    }
  }
  // Champion: Unstoppable Hero (`3% more Armour and Evasion Rating / 3% increased Attack Speed per Fortification above 20`)
  // Guard against double-counting when the UnstoppableHero flag block above already applied it.
  if (build.game === 'poe1' && !db.flag('UnstoppableHero') && (cfg.fortified || db.flag('AlwaysFortified'))) {
    const moreDefPerFort = db.sum('BASE', 'MoreArmourEvasionPerFortAbove');
    const asPerFort = db.sum('BASE', 'AttackSpeedPerFortAbove');
    if (moreDefPerFort > 0 || asPerFort > 0) {
      const fortThresh = db.max('FortAboveThreshold') ?? 20;
      const maxFort = 20 + db.sum('BASE', ['MaximumFortification', 'MaxFortification']);
      const curFort =
        typeof cfg.rawInputs?.multiplierFortification === 'number' && cfg.rawInputs.multiplierFortification > 0
          ? cfg.rawInputs.multiplierFortification
          : maxFort;
      const excessFort = Math.max(0, Math.floor(curFort) - fortThresh);
      if (excessFort > 0) {
        if (moreDefPerFort > 0) {
          db.addMod({ name: 'Armour', type: 'MORE', value: excessFort * moreDefPerFort, flags: 0, keywordFlags: 0, source: 'Unstoppable Hero' });
          db.addMod({ name: 'Evasion', type: 'MORE', value: excessFort * moreDefPerFort, flags: 0, keywordFlags: 0, source: 'Unstoppable Hero' });
        }
        if (asPerFort > 0) {
          db.addMod({ name: 'Speed', type: 'INC', value: excessFort * asPerFort, flags: ModFlag.Attack, keywordFlags: 0, source: 'Unstoppable Hero' });
        }
      }
    }
  }
  // Resolve deferred Iron Reflexes AFTER all late Armour/Evasion contributors
  // (Power of Purpose, Decree of Loyalty Life->Armour, Radiant Faith, Overcapped Resist, Unstoppable Hero)
  // have been added to `db`, so Iron Reflexes evaluates cleanly once with full pools.
  const finalPoolConvRes = ironReflexes
    ? applyPoolConversionsAndKeystones({
        game: build.game,
        db,
        allocatedNodes: allAllocatedNodeDefs,
        equippedItems: nonFlaskEquippedForUniques,
        socketedJewels: allJewelItems,
        dex,
      })
    : poolConvRes;
  if (ruleset.supportsSpirit && db.flag(['NoSpiritFromEquipment', 'CannotGainSpiritFromEquipment'])) {
    const equipBaseSpirit = db
      .calcStat('Spirit')
      .sources.filter(
        (s) => s.type === 'BASE' && typeof s.value === 'number' && equipmentSpirit(s),
      )
      .reduce((sum, s) => sum + (s.value as number), 0);
    if (equipBaseSpirit !== 0) {
      db.addMod({
        name: 'Spirit',
        type: 'BASE',
        value: -equipBaseSpirit,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Lead me through Grace... (Cannot gain Spirit from Equipment)',
      });
    }
  }
  const isPoe1 = build.game === 'poe1';
  const resolveBlock = () => {
    const versatileCombatant = keystonePoolResult.versatileCombatant || (isPoe1 && db.flag('VersatileCombatant'));
    if (isPoe1 && versatileCombatant) applyPoe1VersatileCombatantCaps(db, build.tree.treeVersion);
    const blockMaxOverride = db.override('BlockChanceMax');
    const blockMaxBonus = maxBlockAppliesToMaxRes ? 0 : db.sum('BASE', 'BlockChanceMax');
    const maxAttackBlock =
      blockMaxOverride != null
        ? Math.min(90, Math.max(0, Math.round(blockMaxOverride)))
        : Math.min(90, Math.max(0, ruleset.maxBlockChance + Math.round(blockMaxBonus)));
    const spellBlockMaxOverride = db.override('SpellBlockChanceMax') ?? (build.game === 'poe2' ? blockMaxOverride : undefined);
    const maxSpellBlock =
      spellBlockMaxOverride != null
        ? Math.min(90, Math.max(0, Math.round(spellBlockMaxOverride)))
        : Math.min(90, Math.max(0, ruleset.maxBlockChance + Math.round(db.sum('BASE', 'SpellBlockChanceMax') +
            (build.game === 'poe2' ? blockMaxBonus : 0))));
    const shieldBlockOverride = usingShield
      ? db.override(build.game === 'poe2' ? 'ShieldBlockChanceOverride' : 'ShieldBlockOverride')
      : null;
    if (shieldBlockOverride != null && shieldBlockOverride > 0) {
      const curShieldBlock = db
        .calcStat('BlockChance')
        .sources.filter((s) => s.type === 'BASE' && equipmentSlot(s) === getWeaponSlotsForSet(build.activeWeaponSet).off)
        .reduce((acc, s) => acc + (typeof s.value === 'number' ? s.value : 0), 0);
      const deltaBlock = shieldBlockOverride - curShieldBlock;
      if (deltaBlock !== 0) {
        db.addMod({
          name: 'BlockChance',
          type: 'BASE',
          value: deltaBlock,
          flags: 0,
          keywordFlags: 0,
          source: build.game === 'poe2' ? 'Shield Block Override' : 'Determined Survivor (Shield Block Override)',
        });
      }
    }
    const cannotBlockAttacks = db.flag('CannotBlockAttacks');
    const cannotBlockSpells = db.flag('CannotBlockSpells');
    // evaluateAttributesTwoPass has published the final Str, Dex and Int for PerStat mods.
    const poe1AttackBlock = () => cannotBlockAttacks ? 0
      : Math.round(db.sum('BASE', 'BlockChance') * (1 + db.sum('INC', 'BlockChance') / 100) * db.more('BlockChance'));
    const poe1SpellBlock = (attackBlock: number) => {
      if (cannotBlockSpells) return 0;
      const overcap = Math.max(0, attackBlock - maxAttackBlock);
      const bonus = versatileCombatant ? overcap * (db.max('VersatileCombatantRatio') || 2) : 0;
      const base = db.sum('BASE', 'SpellBlockChance') - keystonePoolResult.versatileCombatantSpellBlockBonus + bonus;
      const inc = db.sum('INC', ['BlockChance', 'SpellBlockChance']);
      // Glancing Blows already adds the same MORE modifier to both stats.
      const more = keystonePoolResult.glancingBlows ? db.more('SpellBlockChance') : db.more(['BlockChance', 'SpellBlockChance']);
      return Math.round(base * (1 + inc / 100) * more);
    };
    const rawAttackBlock = isPoe1 ? poe1AttackBlock() : cannotBlockAttacks ? 0 : db.calcStat('BlockChance').total;
    const blockChance = cannotBlockAttacks
      ? 0
      : clamp(isPoe1 ? rawAttackBlock : Math.floor(rawAttackBlock + 1e-6), 0, maxAttackBlock);
    db.setStat('BlockChance', blockChance);
    let rawSpellBlock = isPoe1 ? poe1SpellBlock(rawAttackBlock) : cannotBlockSpells ? 0
      : db.sum('BASE', 'SpellBlockChance') * (1 + db.sum('INC', 'BlockChance') / 100) * db.more('BlockChance');
    if (!isPoe1 && !cannotBlockSpells && versatileCombatant) {
      const finalOvercap = Math.max(0, Math.floor(rawAttackBlock + 1e-6) - maxAttackBlock);
      const deltaBonus = finalOvercap * 2 - keystonePoolResult.versatileCombatantSpellBlockBonus;
      if (deltaBonus !== 0) {
        rawSpellBlock += deltaBonus;
      }
    }
    const spellBlockChance = cannotBlockSpells
      ? 0
      : Math.min(maxSpellBlock, Math.max(0, build.game === 'poe2' ? blockChance + rawSpellBlock : Math.round(rawSpellBlock)));
    db.setStat('SpellBlockChance', spellBlockChance);
    return { versatileCombatant, maxAttackBlock, maxSpellBlock, cannotBlockAttacks, cannotBlockSpells,
      poe1AttackBlock, poe1SpellBlock, rawAttackBlock, rawSpellBlock, blockChance, spellBlockChance };
  };

  // Energy Shield conversions need capped spell block before the pool is calculated.
  const esFromSpellBlock = db.flag('EnergyShieldIncreasedBySpellBlock');
  const esTaggedBySpellBlock = db.entriesByPrefix('EnergyShield').some(([name, mods]) =>
    name === 'EnergyShield' && mods.some(mod => mod.tags?.some(tag =>
      'stat' in tag && tag.stat === 'SpellBlockChance')));
  const blockForEs = esFromSpellBlock || esTaggedBySpellBlock ? resolveBlock() : undefined;
  if (esFromSpellBlock && blockForEs) {
    const priorConversion = db.calcStat('EnergyShield').sources.reduce((total, mod) =>
      mod.type === 'INC' && fromMechanic(mod, 'Vile Bastion') ? total + Number(mod.value) : total, 0);
    const delta = blockForEs.spellBlockChance - priorConversion;
    if (delta !== 0) {
      db.addMod({ name: 'EnergyShield', type: 'INC', value: delta, flags: 0, keywordFlags: 0,
        source: 'Spell Block Chance as Energy Shield', sourceId: sourceIds.derived('Vile Bastion') });
    }
  }

  const esEval = db.calcStat('EnergyShield');
  const wardEval = db.calcStat('Ward');
  const spiritEval = db.calcStat('Spirit');
  const armourEval = db.calcStat('Armour');
  const evasionEval = db.calcStat('Evasion');
  const moveSpeedEval = db.calcStat('MovementSpeed');

  // Slot-specific "% increased / more Armour / Evasion / Energy Shield from Equipped Body Armour / Shield / Helmet / Focus / Boots / Gloves"
  const sumSlotInc = (
    slot: 'BodyArmour' | 'Shield' | 'Helmet' | 'Focus' | 'Boots' | 'Gloves',
    stat: 'EnergyShield' | 'Armour' | 'Evasion',
  ) => {
    const base =
      db.sum('INC', `${stat}From${slot}`) +
      db.sum('INC', `${slot}${stat}Inc`) +
      db.sum('INC', `${slot}DefencesInc`);
    if (stat === 'EnergyShield') {
      return base + db.sum('INC', `${slot}ArmourandEnergyShieldInc`) + db.sum('INC', `${slot}EvasionandEnergyShieldInc`);
    }
    if (stat === 'Armour') {
      return base + db.sum('INC', `${slot}ArmourandEnergyShieldInc`) + db.sum('INC', `${slot}ArmourandEvasionInc`);
    }
    return (
      base +
      db.sum('INC', `${slot}EvasionRatingInc`) +
      db.sum('INC', `${slot}EvasionandEnergyShieldInc`) +
      db.sum('INC', `${slot}ArmourandEvasionInc`)
    );
  };
  const computeSlotExtra = (
    localBase: number,
    slot: 'BodyArmour' | 'Shield' | 'Helmet' | 'Focus' | 'Boots' | 'Gloves',
    stat: 'EnergyShield' | 'Armour' | 'Evasion' | 'Ward',
    globalIncPct: number,
    globalMoreMult: number,
  ): number => {
    if (localBase <= 0) return 0;
    const slotInc = stat === 'Ward' ? db.sum('INC', ['WardFromBodyArmour', 'BodyArmourWardInc', 'BodyArmourDefencesInc'])
      : sumSlotInc(slot, stat);
    const slotMore = db.more(`${stat}From${slot}`);
    if (slotInc === 0 && slotMore === 1) return 0;
    const baseFactor = Math.max(0, 1 + globalIncPct / 100);
    const fullFactor = Math.max(0, 1 + (globalIncPct + slotInc) / 100) * slotMore;
    return localBase * (fullFactor - baseFactor) * globalMoreMult;
  };
  const extraSlotEs =
    poe2Eb ||
    db.flag('ConvertArmourESToLife') ||
    esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0)
      ? 0
      : computeSlotExtra(bodyLocalEs, 'BodyArmour', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(shieldLocalEs, 'Shield', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(helmetLocalEs, 'Helmet', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(focusLocalEs, 'Focus', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(bootsLocalEs, 'Boots', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(glovesLocalEs, 'Gloves', 'EnergyShield', esEval.incPct, esEval.moreMultiplier);
  const bodyArmourSlotFactor = db.flag('BodyArmourDoubled') ? 2 : 1;
  const helmetGlovesArmourInc = db.sum('INC', 'ArmourFromHelmetAndGloves');
  const extraHelmetGlovesArmour =
    helmetGlovesArmourInc !== 0 && helmetLocalArmour + glovesLocalArmour > 0
      ? (helmetLocalArmour + glovesLocalArmour) * (helmetGlovesArmourInc / 100) * armourEval.moreMultiplier
      : 0;
  const extraSlotArmour =
    computeSlotExtra(bodyArmourSlotFactor * bodyLocalArmour, 'BodyArmour', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(shieldLocalArmour, 'Shield', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(helmetLocalArmour, 'Helmet', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(bootsLocalArmour, 'Boots', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(glovesLocalArmour, 'Gloves', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    extraHelmetGlovesArmour;
  const extraSlotEvasion =
    computeSlotExtra(bodyLocalEvasion, 'BodyArmour', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(shieldLocalEvasion, 'Shield', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(helmetLocalEvasion, 'Helmet', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(bootsLocalEvasion, 'Boots', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(glovesLocalEvasion, 'Gloves', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier);
  const bodyArmourWard = build.game === 'poe1' ? wardEval.sources.reduce((total, mod) =>
    mod.type === 'BASE' && typeof mod.value === 'number' &&
      (fromMechanic(mod, "Ynda's Stand") || equipmentSlot(mod) === 'Body Armour') ? total + mod.value : total, 0) : 0;
  const extraSlotWard = computeSlotExtra(bodyArmourWard, 'BodyArmour', 'Ward', wardEval.incPct, wardEval.moreMultiplier);

  // Corrupted Soul / Replica Soul Tether / Presence of Chayula: Gain/Convert X% of Maximum Life to Maximum Energy Shield
  const lifeAsExtraEsPct = Math.max(0, db.sum('BASE', 'LifeAsExtraES'));
  const totalLifeToEsPct =
    lifeAsExtraEsPct + (build.game === 'poe1' && rawLifeEval.total > 1 ? effLifeConvToEsPct : 0);
  let extraEsFromLife = 0;
  if (totalLifeToEsPct > 0 && rawLifeEval.total > 1 && db.calcStat('EnergyShield').total >= 0) {
    // Only add if Energy Shield is not overridden to 0 (e.g. The Agnostic / Black Scythe Training)
    const agnosticZero = esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
    if (!agnosticZero) {
      extraEsFromLife =
        build.game === 'poe2'
          ? Math.floor(rawLifeEval.base * (totalLifeToEsPct / 100)) *
            Math.max(0, 1 + esEval.incPct / 100) *
            esEval.moreMultiplier
          : rawLifeEval.base *
            (totalLifeToEsPct / 100) *
            (1 + (rawLifeEval.incPct + esEval.incPct) / 100) *
            rawLifeEval.moreMultiplier *
            esEval.moreMultiplier;
    }
  }
  // Hierophant Sanctuary of Thought / PoE 2 Mana-as-Extra-ES: Gain X% of Maximum Mana as Extra Maximum Energy Shield
  const manaAsExtraEsPct = Math.max(0, db.sum('BASE', 'ManaAsExtraES'));
  let extraEsFromMana = 0;
  if (manaAsExtraEsPct > 0 && manaEval.base > 0) {
    const agnosticZero = esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
    if (!agnosticZero) {
      extraEsFromMana =
        build.game === 'poe2'
          ? Math.floor(manaEval.base * (manaAsExtraEsPct / 100)) *
            Math.max(0, 1 + esEval.incPct / 100) *
            esEval.moreMultiplier
          : manaEval.base *
            (manaAsExtraEsPct / 100) *
            (1 + (manaEval.incPct + esEval.incPct) / 100) *
            manaEval.moreMultiplier *
            esEval.moreMultiplier;
    }
  }
  // Transfiguration of Mind / Soul / Body (Crown of the Inward Eye, Hierophant Divine Guidance — CalcOffence.lua:548-556)
  if (db.flag('TransfigurationOfMind') && manaEval.incPct !== 0) {
    db.addMod({
      name: 'Damage',
      type: 'INC',
      value: Math.floor(manaEval.incPct * 0.3),
      flags: 0,
      keywordFlags: 0,
      source: 'Transfiguration of Mind',
    });
  }
  if (db.flag('TransfigurationOfSoul')) {
    // CalcOffence sums EnergyShield INC, including Intelligence. Global Defences
    // scales the pool separately in PoB; exclude its expanded ES copy here.
    const transfigEsInc = esEval.incPct - db.sum('INC', 'Defences');
    if (transfigEsInc !== 0) {
      db.addMod({
        name: 'Damage',
        type: 'INC',
        value: Math.floor(transfigEsInc * 0.3),
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Transfiguration of Soul',
      });
    }
  }
  if (db.flag('TransfigurationOfBody') && rawLifeEval.incPct !== 0) {
    db.addMod({
      name: 'Damage',
      type: 'INC',
      value: Math.floor(rawLifeEval.incPct * 0.3),
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: 'Transfiguration of Body',
    });
  }
  const esZeroOverride = esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
  const gearEsOnly = db.flag('ConvertArmourESToLife')
    ? focusLocalEs
    : bodyLocalEs + shieldLocalEs + helmetLocalEs + focusLocalEs + bootsLocalEs + glovesLocalEs;
  const clampedEsEvalTotal =
    build.game === 'poe1' && !esZeroOverride && esEval.base < gearEsOnly
      ? gearEsOnly * Math.max(0, 1 + esEval.incPct / 100) * esEval.moreMultiplier
      : esEval.total;
  const gearArmourOnly =
    bodyLocalArmour + shieldLocalArmour + helmetLocalArmour + bootsLocalArmour + glovesLocalArmour;
  const clampedArmourEvalTotal =
    build.game === 'poe1' && !ironReflexes && armourEval.base < gearArmourOnly
      ? gearArmourOnly * Math.max(0, 1 + armourEval.incPct / 100) * armourEval.moreMultiplier
      : armourEval.total;
  const gearEvasionOnly =
    bodyLocalEvasion + shieldLocalEvasion + helmetLocalEvasion + bootsLocalEvasion + glovesLocalEvasion;
  const clampedEvasionEvalTotal =
    build.game === 'poe1' && !ironReflexes && evasionEval.base < gearEvasionOnly
      ? gearEvasionOnly * Math.max(0, 1 + evasionEval.incPct / 100) * evasionEval.moreMultiplier
      : evasionEval.total;
  const poe2ArmourTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'ArmourTotal') : 0;
  const poe2EvasionTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'EvasionTotal') : 0;
  const poe2WardTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'WardTotal') : 0;
  const energyShield = esZeroOverride
    ? 0
    : Math.round(clampedEsEvalTotal + extraEsFromLife + extraEsFromMana + extraSlotEs + poe2EsTotalExtra);
  const ward =
    build.game === 'poe1'
      ? Math.max(0, Math.floor(wardEval.total + extraSlotWard))
      : Math.round(wardEval.total + poe2WardTotalExtra);
  if (build.game === 'poe2') db.setStat('Ward', ward);
  const spirit = ruleset.supportsSpirit && !db.flag('ZeroSpirit') ? Math.max(0, Math.round(spiritEval.total)) : 0;
  const hasNightguard =
    build.game === 'poe2' && (db.flag('PlayerHasNightguard') || db.flag('NightguardAbsorbsDamage'));
  const nightguardPool = hasNightguard
    ? Math.floor(
        Math.max(
          0,
          db.sum('BASE', 'Nightguard') *
            Math.max(0, 1 + db.sum('INC', 'Nightguard') / 100) *
            db.more('Nightguard'),
        ),
      )
    : 0;
  const nightguardReserved = hasNightguard
    ? Math.min(Math.max(0, Math.floor(db.sum('BASE', 'ReservedNightguard'))), nightguardPool) : 0;
  const nightguardUnreserved = hasNightguard ? Math.max(0, nightguardPool - nightguardReserved) : 0;
  const nightguardAbsorbsDamage =
    hasNightguard && nightguardUnreserved > 0 && db.flag('NightguardAbsorbsDamage');
  const hasLegacyDarknessAbsorb = build.game === 'poe2' && db.flag('DarknessAbsorbsDamage');
  const legacyDarknessAbsorbPool = hasLegacyDarknessAbsorb
    ? Math.floor(
        Math.max(
          0,
          db.sum('BASE', 'Darkness') *
            Math.max(0, 1 + db.sum('INC', 'Darkness') / 100) *
            db.more('Darkness'),
        ),
      )
    : 0;
  const darknessDisplay =
    hasNightguard
      ? nightguardPool
      : legacyDarknessAbsorbPool > 0
        ? legacyDarknessAbsorbPool
        : undefined;
  if (hasNightguard) {
    db.setStat('Nightguard', nightguardPool);
    db.setStat('ReservedNightguard', nightguardReserved);
    db.setStat('UnreservedNightguard', nightguardUnreserved);
  }

  const evasionAsExtraArmourPct = Math.max(0, db.sum('BASE', 'EvasionAsExtraArmour'));
  const effEvasionBaseForExtra =
    build.game === 'poe1' && evasionEval.base < gearEvasionOnly ? gearEvasionOnly : evasionEval.base;
  const extraArmourFromEvasion =
    evasionAsExtraArmourPct > 0 && !ironReflexes && effEvasionBaseForExtra > 0
      ? effEvasionBaseForExtra *
        (evasionAsExtraArmourPct / 100) *
        Math.max(0, 1 + armourEval.incPct / 100) *
        armourEval.moreMultiplier
      : 0;
  let armour = Math.round(clampedArmourEvalTotal + extraSlotArmour + extraArmourFromEvasion + poe2ArmourTotalExtra);
  let evasion = Math.round(clampedEvasionEvalTotal + extraSlotEvasion + poe2EvasionTotalExtra);
  if (ironReflexes) {
    armour = Math.round(finalPoolConvRes.resolvedPools.armour + extraSlotArmour + extraSlotEvasion + poe2ArmourTotalExtra);
    evasion = 0;
  }
  db.setStat('EnergyShield', energyShield);
  const explicitMissingEs = cfg.rawInputs?.multiplierMissingEnergyShield;
  const { NoEnergyShield, ZeroEnergyShield, LowEnergyShield } = db.getEvalContext().conditions;
  const missingEnergyShield = typeof explicitMissingEs === 'number' && Number.isFinite(explicitMissingEs) && explicitMissingEs >= 0
    ? explicitMissingEs
    : NoEnergyShield || ZeroEnergyShield || cfg.rawInputs?.conditionNoEnergyShield || cfg.rawInputs?.conditionZeroEnergyShield
      ? energyShield
      : LowEnergyShield || cfg.rawInputs?.conditionLowEnergyShield
        ? Math.round(energyShield * (1 - lowLifeThresholdPct / 100))
        : 0;
  db.setStat('MissingEnergyShield', missingEnergyShield);
  db.setStat('Armour', armour);
  db.setStat('Evasion', evasion);
  db.setStat('ShieldArmour', shieldLocalArmour);
  db.setStat('ShieldEvasion', shieldLocalEvasion);
  db.setStat('ShieldES', shieldLocalEs);
  db.setStat('ArmourOnWeapon 2', shieldLocalArmour);
  db.setStat('EvasionOnWeapon 2', shieldLocalEvasion);
  db.setStat('EnergyShieldOnWeapon 2', shieldLocalEs);
  const lowestArmourEvasion = Math.min(armour, evasion);
  db.setStat('LowestOfArmourAndEvasion', lowestArmourEvasion);
  db.setStat('LowestArmourEvasion', lowestArmourEvasion);
  db.setStat('Spirit', spirit);
  const accuracyTotal = Math.round(db.calcStat('Accuracy').total);
  db.setStat('Accuracy', accuracyTotal);

  const totalManaReservedPct =
    mana > 0
      ? Math.round((totalManaReservedFlat / mana) * 1000) / 10
      : 0;
  const manaUnreserved = Math.max(0, mana - totalManaReservedFlat);
  db.setStat('ManaUnreserved', manaUnreserved);
  const spiritReservation = build.game === 'poe2' ? evaluateSpiritReservations(build, db, spirit) : undefined;
  if (build.game === 'poe2') {
    const activeAugments = countPoe2EquipmentAugments(
      nonFlaskEquippedForUniques.map(({ item }) => item),
    );
    db.setMultiplier('IdolsInEquipment', activeAugments.idols);
    db.setMultiplier('NonIdolAugmentsInEquipment', activeAugments.nonIdols);
    db.setMultiplier('SocketedRune', activeAugments.runes);
  }
  const rawSpiritReserved = spiritReservation?.total ?? legacySpiritReserved;
  const totalSpiritReserved = build.game === 'poe2' ? Math.min(spirit, rawSpiritReserved) : rawSpiritReserved;
  const spiritUnreserved = build.game === 'poe2' && (db.flag('ZeroSpirit') || db.override('Spirit') === 0)
    ? 0 : spirit - rawSpiritReserved;
  if (build.game === 'poe2') {
    db.setStat('SpiritUnreserved', spiritUnreserved);
    db.setStat('SpiritReserved', totalSpiritReserved);
  }

  // Guard skills (Molten Shell / Steelskin / Arcane Cloak) add a temporary hit-absorption pool.
  const poe2Guard = build.game === 'poe2' ? evaluatePoe2Guard(build, db, life, energyShield) : undefined;
  let guardPool = poe2Guard?.guardPool ?? 0;
  if (build.game === 'poe1' && cfg.activeGuardSkill === 'MoltenShell') {
    const guardShield = Math.min(5000, Math.floor(armour * 0.1));
    guardPool = guardShield;
  } else if (build.game === 'poe1' && cfg.activeGuardSkill === 'Steelskin') {
    guardPool = 2209;
  } else if (build.game === 'poe1' && cfg.activeGuardSkill === 'ArcaneCloak') {
    const spentMana = manaUnreserved * 0.64;
    guardPool = Math.round(spentMana);
    const alreadyHasArcaneCloakLightning = db
      .calcStat('LightningMax', ModFlag.Hit)
      .sources.some((s) => skillSource(s, build, 'Arcane Cloak'));
    const cloakLightning = Math.floor(spentMana * 0.10);
    if (!alreadyHasArcaneCloakLightning && cloakLightning > 0) {
      db.addMod({
        name: 'LightningMin',
        type: 'BASE',
        value: cloakLightning,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Arcane Cloak', sourceId: sourceIds.derived('Arcane Cloak'),
      });
      db.addMod({
        name: 'LightningMax',
        type: 'BASE',
        value: cloakLightning,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Arcane Cloak', sourceId: sourceIds.derived('Arcane Cloak'),
      });
    }
  }

  if (totalManaReservedPct > 100) {
    warnings.push({
      code: 'OVER_RESERVED_MANA',
      message: {
        en: `Mana reservation (${totalManaReservedPct}%) exceeds 100%.`,
        zh: `魔力保留（${totalManaReservedPct}%）已超过 100%。`,
      },
    });
  }
  if (ruleset.supportsSpirit && spiritUnreserved < 0) {
    warnings.push({
      code: 'OVER_RESERVED_SPIRIT',
      message: {
        en: `Spirit reserved (${rawSpiritReserved}) exceeds total Spirit (${spirit}).`,
        zh: `精魂保留（${rawSpiritReserved}）已超过总精魂上限（${spirit}）。`,
      },
    });
  }

  if (build.game === 'poe1') {
    // PoB CalcDefence truncates and caps the signed resistance for PerStat even under CI.
    const total = chaosOverride ?? db.sum('BASE', 'ChaosResist') *
      Math.max(0, 1 + db.sum('INC', 'ChaosResist') / 100) * db.more('ChaosResist');
    db.setStat('ChaosResist', clamp(Math.trunc(total), -200, chaosMaxOverride ?? chaosMaxResist));
  }

  if (fireResist < 75 || coldResist < 75 || lightningResist < 75) {
    warnings.push({
      code: 'UNCAPPED_RESISTS',
      message: {
        en: `Elemental resistances are not capped (Fire ${fireResist}% / Cold ${coldResist}% / Light ${lightningResist}%).`,
        zh: `元素抗性未满 75%（火 ${fireResist}% / 冰 ${coldResist}% / 雷 ${lightningResist}%）。`,
      },
    });
  }

  // Armour Phys Damage Reduction against a standard enemy hit (1500 phys hit baseline).
  // Upstream PoB 2 CalcDefence.lua:399, 1467-1468, 2562: ArmourDefense (`Defend with X% of Armour ...`)
  // scales effective armour used for mitigation without altering raw character-sheet Armour.
  const prevHaveEsCond = Boolean(db.getEvalContext().conditions.HaveEnergyShield);
  const autoHaveEsForArmourDefend =
    build.game === 'poe2' &&
    !prevHaveEsCond &&
    energyShield > 0 &&
    !poe2Eb &&
    !db.flag('CannotHaveES') &&
    cfg.rawInputs?.conditionHaveEnergyShield !== false;
  if (autoHaveEsForArmourDefend) {
    db.setCondition('HaveEnergyShield', true);
  }
  const armourDefendPct = Math.max(100, db.max('ArmourDefendPct') ?? 0, db.sum('BASE', 'ArmourDefendPct'));
  if (autoHaveEsForArmourDefend) {
    db.setCondition('HaveEnergyShield', prevHaveEsCond);
  }
  const maxLifeLeechRatePct = Math.max(
    0,
    (20 + db.sum('BASE', ['MaxLifeLeechRate', 'LifeMaxLeechRateInc'])) *
      Math.max(0, 1 + db.sum('INC', ['MaxLifeLeechRate', 'LifeMaxLeechRateInc']) / 100) *
      db.more(['MaxLifeLeechRate', 'LifeMaxLeechRateInc']),
  );
  db.setStat('MaxLifeLeechRatePercent', maxLifeLeechRatePct);

  const armourDoesNotApplyToPhys = db.flag([
    'ArmourDoesNotApplyToPhys',
    'ArmourDoesNotApplyToPhysicalDamageTaken',
  ]);
  const physWardBased =
    build.game === 'poe1' && db.flag(['PhysicalReductionBasedOnWard', 'BlackScytheTraining']);
  const physWardMult = (db.override('PhysicalReductionBasedOnWardPercent') ?? 200) / 100;
  const effectiveDefendArmour = armour * (armourDefendPct / 100);
  const physMitArmour = physWardBased
    ? ward * physWardMult
    : armourDoesNotApplyToPhys
      ? 0
      : effectiveDefendArmour;
  const referencePhysHit = 1500;
  const armourMit =
    physMitArmour > 0
      ? (physMitArmour / (physMitArmour + ruleset.armourFormulaFactor * referencePhysHit)) * 100
      : 0;
  const maxDr = clamp(db.override('DamageReductionMax') ?? 90, 0, 100);
  const flatPdr = db.sum('BASE', 'PhysDamageReduction');
  const physDamageReduction = Math.min(maxDr, Math.round((armourMit + clamp(flatPdr, 0, maxDr)) * 10) / 10);
  const dotBypassesEnergyShield = db.flag('DotBypassesEnergyShield');
  const dotCannotBypassEs = !dotBypassesEnergyShield && db.flag('DotCannotBypassES');

  const enemyAccuracyOverride = auraEnemyDb.override('Accuracy');
  const accuracyEnemyLevel = build.game === 'poe1'
    ? resolveEffectivePoe1DesktopEnemyLevel(
        cfg.enemyLevel,
        (cfg.rawInputs?.enemyIsBoss === 'Uber' || cfg.rawInputs?.__enemyIsUber === true) && cfg.enemyIsBoss === 'Pinnacle'
          ? 'Uber'
          : cfg.enemyIsBoss,
        build.level,
      )
    : cfg.enemyLevel;
  const baseEnemyAccuracy = getMonsterAccuracy(build.game, accuracyEnemyLevel) + auraEnemyDb.sum('BASE', 'Accuracy');
  const blindEffectMod =
    1 + (auraEnemyDb.sum('INC', ['BlindEffect', 'BuffEffectOnSelf']) + db.sum('INC', 'EnemyBlindEffect')) / 100;
  const blindOverride = auraEnemyDb.override('BlindEffect');
  const blindEffect = blindOverride === null ? blindEffectMod : Math.min(blindOverride / 100, blindEffectMod);
  const blindAccuracy = (cfg.enemyBlinded || db.flag('NearbyEnemiesBlinded') ||
    (build.game === 'poe2' && auraEnemyDb.getEvalContext().conditions.Blinded)) && !auraEnemyDb.flag('CannotBeBlinded') && !auraEnemyDb.flag('IgnoreBlindHitChance')
    ? 1 + Math.floor((auraEnemyDb.flag('BlindEffectReversed') ? 20 : -20) * blindEffect) / 100 : 1;
  let enemyAcc = Math.max(0, enemyAccuracyOverride ?? Math.round(baseEnemyAccuracy * (1 + auraEnemyDb.sum('INC', 'Accuracy') / 100) * auraEnemyDb.more('Accuracy') * blindAccuracy));
  if (build.game === 'poe2' && db.flag('EnemyAccuracyDistancePenalty')) {
    enemyAcc = Math.floor(enemyAcc * (1 - (clamp(effEnemyDist, 20, 90) - 20) / 70 * 0.9));
  }
  const evadeOptions = {
    cannotEvade: db.flag('CannotEvade') || auraEnemyDb.flag('CannotBeEvaded'), alwaysEvade: db.flag('AlwaysEvade'),
    flatEvade: db.sum('BASE', 'EvadeChance'),
    hitChanceMod: (1 + auraEnemyDb.sum('INC', 'HitChance') / 100) * auraEnemyDb.more('HitChance'),
    cap: db.max('EvadeChanceMax') ?? 95,
    unlucky: db.flag(['EvadeChanceUnlucky', 'UnluckyEvade']),
  };
  const windDancer = build.game === 'poe1' && db.flag('WindDancer');
  const hitByAttackRecently = windDancer && (
    cfg.rawInputs?.conditionBeenHitByAttackRecently === true || db.flag('Condition:BeenHitByAttackRecently')
  );
  const evadeWardBased =
    build.game === 'poe1' && db.flag(['EvadeChanceBasedOnWard', 'BlackScytheTraining']);
  const evadeWardMult = (db.override('EvadeChanceBasedOnWardPercent') ?? 200) / 100;
  const evadeFor = (category: string) => {
    const ratingMod = build.game === 'poe2' ? (1 + db.sum('INC', category + 'Evasion') / 100) * db.more(category + 'Evasion') : 1;
    const effEvadeRating = evadeWardBased ? Math.round(ward * evadeWardMult) : Math.round(evasion * ratingMod);
    const chanceStats = ['EvadeChance', category + 'EvadeChance'];
    if (build.game === 'poe2' && category === 'SpellProjectile') chanceStats.push('ProjectileEvadeChance');
    return computeIncomingEvadeChance(build.game, effEvadeRating, enemyAcc, {
      ...evadeOptions,
      evadeMod: (1 + db.sum('INC', chanceStats) / 100) * db.more(chanceStats) * (hitByAttackRecently ? 1.1 : 1),
    });
  };
  const evadeChance = evadeFor('Melee');
  // Upstream leaves flat DeflectionRating outside the INC/MORE-scaled defence conversions.
  const deflectionRating = build.game === 'poe2' ? Math.max(0, Math.round(db.sum('BASE', 'DeflectionRating') +
    (evasion * db.sum('BASE', ['EvasionGainAsDeflection', 'DeflectionPerEvasionPct']) / 100 + armour * db.sum('BASE', 'ArmourGainAsDeflection') / 100) *
    (1 + db.sum('INC', 'DeflectionRating') / 100) * db.more('DeflectionRating'))) : 0;
  const deflectChance = build.game === 'poe2' ? computeDeflectChance(deflectionRating, enemyAcc, db.flag(['DeflectIsLucky', 'DeflectChanceLucky'])) : 0;
  if (build.game === 'poe2') db.setStat('DeflectChance', deflectChance);
  const deflectEffect = clamp(40 + db.sum('BASE', ['DeflectEffect', 'DeflectDamagePrevented']), 0, 100);

  const block = blockForEs ?? resolveBlock();
  const { versatileCombatant, maxAttackBlock, maxSpellBlock, cannotBlockAttacks, cannotBlockSpells,
    poe1AttackBlock, poe1SpellBlock, blockChance, spellBlockChance } = block;
  let { rawAttackBlock, rawSpellBlock } = block;
  const convertsSuppression = isPoe1 && db.flag(['Acrobatics', 'ConvertSpellSuppressionToSpellDodge']);
  const baseSuppressionChance = db.sum('BASE', 'SpellSuppressionChance');
  const spellSuppressionChance = ruleset.supportsSpellSuppression && !convertsSuppression
    ? Math.min(100, Math.round(db.override('SpellSuppressionChance') ?? baseSuppressionChance))
    : 0;

  // Recovery Rate & Regeneration (upstream PoB1 `CalcDefence.lua:1235-1337` + PoE 2 4% base mana regen)
  const lifeRecoveryRateMod = db.flag('CannotRecoverLifeOutsideLeech')
    ? 1
    : Math.max(
        0,
        (1 + db.sum('INC', ['LifeRecoveryRate', 'RecoveryRate']) / 100) *
          db.more(['LifeRecoveryRate', 'RecoveryRate']),
      );
  const manaRecoveryRateMod = Math.max(
    0,
    (1 + db.sum('INC', ['ManaRecoveryRate', 'RecoveryRate']) / 100) *
      db.more(['ManaRecoveryRate', 'RecoveryRate']),
  );
  const esRecoveryRateMod = Math.max(
    0,
    (1 + db.sum('INC', ['EnergyShieldRecoveryRate', 'RecoveryRate']) / 100) *
      db.more(['EnergyShieldRecoveryRate', 'RecoveryRate']),
  );

  const baseManaRegenPct = db.flag('NoInherentManaRegen') ? 0 : build.game === 'poe2' ? 4 : 1.75;
  const rawManaRegen =
    build.game === 'poe2'
      ? Math.round(
          (db.sum('BASE', 'ManaRegen') + (mana * (baseManaRegenPct + db.sum('BASE', 'ManaRegenPercent'))) / 100) *
            Math.max(0, 1 + db.sum('INC', ['ManaRegen', 'ManaRecoveryRate', 'RecoveryRate']) / 100) *
            db.more(['ManaRegen', 'ManaRecoveryRate', 'RecoveryRate']) *
            10,
        ) / 10
      : Math.round(
          (db.sum('BASE', 'ManaRegen') + (mana * (baseManaRegenPct + db.sum('BASE', 'ManaRegenPercent'))) / 100) *
            Math.max(0, 1 + db.sum('INC', 'ManaRegen') / 100) *
            db.more('ManaRegen') *
            manaRecoveryRateMod *
            10,
        ) / 10;
  db.setStat('ManaRegen', db.flag('CannotGainMana') ? 0 : rawManaRegen);
  let manaRegen = 0;
  if (!db.flag('NoManaRegen') && !db.flag('UnaffectedByManaRegen') && !db.flag('CannotGainMana')) {
    manaRegen = rawManaRegen;
  }

  let esRegenExtraFlat = 0;
  let esRegenExtraPct = 0;
  let esRecoveryFromLife = 0;
  let poe2OverflowEsRecovery = 0;
  let lifeRegen = 0;
  if (db.flag('NoLifeRegen') || db.flag('CannotGainLife') || db.flag('CannotRecoverLifeOutsideLeech')) {
    lifeRegen = 0;
  } else if (build.game === 'poe1' && db.flag('ZealotsOath')) {
    lifeRegen = 0;
    const lifeBase = db.sum('BASE', 'LifeRegen');
    if (lifeBase > 0) esRegenExtraFlat += lifeBase;
    const lifePercent = db.sum('BASE', 'LifeRegenPercent');
    if (lifePercent > 0) esRegenExtraPct += lifePercent;
  } else {
    const lifeRegenToEsPct = Math.min(100, Math.max(0, db.sum('BASE', 'LifeRegenAppliesToEnergyShield')));
    if (lifeRegenToEsPct > 0) {
      const conv = lifeRegenToEsPct / 100;
      esRegenExtraFlat += Math.floor(db.sum('BASE', 'LifeRegen') * conv * 100) / 100;
      esRegenExtraPct += Math.floor(db.sum('BASE', 'LifeRegenPercent') * conv * 100) / 100;
    }
    const lifeRegenBase = db.sum('BASE', 'LifeRegen') + (life * db.sum('BASE', 'LifeRegenPercent')) / 100;
    const lifeRegenInc =
      build.game === 'poe2'
        ? db.sum('INC', ['LifeRegen', 'LifeRecoveryRate', 'RecoveryRate'])
        : db.sum('INC', 'LifeRegen');
    const lifeRegenMore =
      build.game === 'poe2'
        ? db.more(['LifeRegen', 'LifeRecoveryRate', 'RecoveryRate'])
        : db.more('LifeRegen');
    const lifeRegenRaw = lifeRegenBase * Math.max(0, 1 + lifeRegenInc / 100) * lifeRegenMore;
    if (
      lifeRegenRaw !== 0 &&
      (db.flag('LifeRegenerationRecoversEnergyShield') ||
        (db.flag('ConsecratedGroundEsRegen') && Boolean(db.getEvalContext().conditions.OnConsecratedGround)))
    ) {
      esRecoveryFromLife += lifeRegenRaw;
    }
    const computedLifeRegen =
      build.game === 'poe2'
        ? Math.round(lifeRegenRaw * 10) / 10
        : Math.round(lifeRegenRaw * lifeRecoveryRateMod * 10) / 10;
    // Upstream PoB 2 `ModCache.lua:7441` & `CalcDefence.lua:1746-1755`:
    // `LifeRegenRecovery = (UnaffectedByLifeRegen ? 0 : regenRate) - degenRate + recoveryRate + overflowRecovery`,
    // and on FullLife `Zealot's Oath` moves `LifeRegenRecovery - recoveryRate` (net regen after degen) into `OverflowEnergyShieldRecovery`.
    const poe2LifeDegenBase =
      build.game === 'poe2'
        ? db.sum('BASE', 'LifeDegen') + (life * db.sum('BASE', 'LifeDegenPercent')) / 100
        : 0;
    const poe2LifeDegenRate =
      poe2LifeDegenBase > 0
        ? poe2LifeDegenBase * Math.max(0, 1 + db.sum('INC', 'LifeDegen') / 100) * db.more('LifeDegen')
        : 0;
    const poe2NetLifeRegenForZo =
      (db.flag('UnaffectedByLifeRegen') ? 0 : computedLifeRegen) - poe2LifeDegenRate;
    if (
      build.game === 'poe2' &&
      db.flag('ZealotsOath') &&
      Boolean(db.getEvalContext().conditions.FullLife) &&
      poe2NetLifeRegenForZo > 0
    ) {
      poe2OverflowEsRecovery += poe2NetLifeRegenForZo;
      lifeRegen = 0;
    } else {
      lifeRegen = computedLifeRegen;
    }
  }

  let esRegen = 0;
  if (!db.flag(['NoEnergyShieldRegen', 'NoEsRegen', 'CannotGainEnergyShield'])) {
    const esRegenBase =
      db.sum('BASE', 'EnergyShieldRegen') +
      esRegenExtraFlat +
      (energyShield * (db.sum('BASE', 'EnergyShieldRegenPercent') + esRegenExtraPct)) / 100;
    const esRegenInc =
      build.game === 'poe2'
        ? db.sum('INC', ['EnergyShieldRegen', 'EnergyShieldRecoveryRate', 'RecoveryRate'])
        : db.sum('INC', 'EnergyShieldRegen');
    const esRegenMore =
      build.game === 'poe2'
        ? db.more(['EnergyShieldRegen', 'EnergyShieldRecoveryRate', 'RecoveryRate'])
        : db.more('EnergyShieldRegen');
    const esRegenRaw = esRegenBase * Math.max(0, 1 + esRegenInc / 100) * esRegenMore;
    const esRecoveryExtra = db.sum('BASE', 'EnergyShieldRecovery') + esRecoveryFromLife;
    esRegen =
      build.game === 'poe2'
        ? Math.round((Math.round(esRegenRaw * 10) / 10 + esRecoveryExtra * esRecoveryRateMod + poe2OverflowEsRecovery) * 10) / 10
        : Math.round((esRegenRaw + esRecoveryExtra) * esRecoveryRateMod * 10) / 10;
  }

  // Upstream recharge uses server ticks: 2000 (PoE 1) / 750 (PoE 2) per 60 ticks.
  const rechargeAppliesToLife = db.flag(['EnergyShieldRechargeAppliesToLife', 'EternalYouth']) && !db.flag('CannotRecoverLifeOutsideLeech');
  const rechargeAppliesToEs = !db.flag(['NoEnergyShieldRecharge', 'NoEsRecharge', 'CannotGainEnergyShield']) && !rechargeAppliesToLife;
  const baseRechargeRate = db.override('EnergyShieldRecharge') ?? (build.game === 'poe2' ? 750 : 2000) / 60 / 100;
  const rechargeInc = db.sum('INC', ['EnergyShieldRecharge', 'EnergyShieldRechargeRate']);
  const rechargeMore = db.more(['EnergyShieldRecharge', 'EnergyShieldRechargeRate']);
  const rawRecharge = (pool: number) => pool * baseRechargeRate * Math.max(0, 1 + rechargeInc / 100) * rechargeMore;
  const roundRecharge = (value: number) => build.game === 'poe2' ? Math.round(value * 10) / 10 : Math.round(value);
  const lifeRecharge = rechargeAppliesToLife ? roundRecharge(rawRecharge(life) * lifeRecoveryRateMod) : 0;
  const esRecharge = rechargeAppliesToEs ? roundRecharge(rawRecharge(energyShield) * esRecoveryRateMod) : 0;
  const delayBase = db.override('EnergyShieldRechargeBase') ?? (build.game === 'poe2' ? getGameRuntimeConstants('poe2').esRechargeDelaySec + db.sum('BASE', 'EnergyShieldRechargeFaster') : 2);
  const fasterInc = db.sum('INC', ['EnergyShieldRechargeFaster', 'EnergyShieldRechargeDelay']);
  const esRechargeDelay = Math.round(delayBase / Math.max(0.01, 1 + fasterInc / 100) * 100) / 100;

  // Effective Hit Pool & Max Hit Taken (including Ward, Eldritch Battery & Divine Flesh Ele-Taken-as-Chaos)
  const momPct = Math.min(100, db.sum('BASE', 'DamageTakenFromManaBeforeLife'));

  const maxFortifyCap = Math.max(
    0,
    20 + Math.round(db.sum('BASE', 'MaxFortification') + db.sum('BASE', 'MaximumFortification')),
  );
  const minFortifyStacks = Math.min(
    maxFortifyCap,
    Math.max(0, Math.round(db.sum('BASE', 'MinimumFortification'))),
  );
  const cfgFortifyStacks = cfg.fortified
    ? Math.min(40, Math.max(0, Math.round(cfg.fortificationStacks ?? 20)))
    : 0;
  const fortifyStacks = db.flag('NoFortificationMitigation')
    ? 0
    : Math.min(40, Math.max(cfgFortifyStacks, minFortifyStacks));
  const fortifyTakenMult = 1 - fortifyStacks / 100;
  const igniteImmune = db.flag('IgniteImmune');
  const shockImmune = db.flag('ShockImmune');
  const chillImmune = db.flag('ChillImmune');
  const elemental = elementalAvoidStats(build, db);
  const ailmentAvoid = (name: string, immune: boolean): number => immune
    ? 100
    : clamp(db.sum('BASE', name === 'AvoidShock' ? SHOCK_AVOID_STATS : [name, ...elemental]), 0, 100);
  const igniteAvoidChance = ailmentAvoid('AvoidIgnite', igniteImmune);
  const shockAvoidChance = ailmentAvoid('AvoidShock', shockImmune);
  const chillAvoidChance = ailmentAvoid('AvoidChill', chillImmune);
  const recharge = build.game === 'poe2'
    ? computeRecharge(build.game, db, life, energyShield, lifeRecoveryRateMod, esRecoveryRateMod)
    : undefined;
  if (recharge) {
    db.setStat('LifeRecharge', recharge.lifeRecharge);
    db.setStat('EnergyShieldRecharge', recharge.esRecharge);
  }
  const degen = (stat: string, pool: number) => {
    const tincturePct = build.game === 'poe1' ? db.sum('BASE', `${stat}PercentTincture`) : 0;
    const baseDegen = db.sum('BASE', stat) + pool * db.sum('BASE', `${stat}Percent`) / 100 +
      Math.max(pool * tincturePct / 100, tincturePct);
    return Math.max(0, baseDegen) * Math.max(0, 1 + db.sum('INC', stat) / 100) * db.more(stat);
  };
  const lifeDegen = degen('LifeDegen', life);
  const esDegen = degen('EnergyShieldDegen', energyShield);
  const manaDegen = degen('ManaDegen', mana);
  const hasRunicWard = build.game === 'poe2' && ward > 0;
  const wardDegen = hasRunicWard ? degen('WardDegen', ward) : 0;
  let wardRegen = 0;
  let wardRegenFromMana = 0;
  if (hasRunicWard && !db.flag(['NoWardRegen', 'CannotGainWard'])) {
    const regenStats = ['WardRegen', 'WardRecoveryRate', 'RecoveryRate'];
    const regenBase = db.sum('BASE', 'WardRegen') + ward * (5 + db.sum('BASE', 'WardRegenPercent')) / 100;
    wardRegen = regenBase * Math.max(0, 1 + db.sum('INC', regenStats) / 100) * db.more(regenStats);
    if (db.flag(['ManaRegenerationRecoversWard', 'ManaRegenAppliesToRunicWard']) && !db.flag('NoManaRegen')) {
      wardRegenFromMana = rawManaRegen;
      wardRegen += wardRegenFromMana;
    }
  }
  const manaRecovery = build.game === 'poe1' ? db.sum('BASE', 'ManaRecovery') * manaRecoveryRateMod : 0;
  const netManaRegen = (db.flag('UnaffectedByManaRegen') ? 0 : manaRegen) - manaDegen + manaRecovery;
  db.setStat('ManaDegen', manaDegen);
  db.setStat('NetManaRegen', netManaRegen);
  const freezeImmune = db.flag('FreezeImmune');
  const bleedImmune = db.flag(['BleedImmune', 'BleedingImmune']);
  const poisonImmune = db.flag('PoisonImmune');
  const stunImmune = db.flag(['StunImmune', 'CannotBeStunned', 'CannotBeLightStunned']);
  const defence: CalcDefenceResult['defence'] = {
    lifeReservedPct: life ? roundHit(100 * (life - lifeUnreserved) / life) : 0,
    manaReserved: mana - manaUnreserved, manaReservedPct: mana ? roundHit(100 * (mana - manaUnreserved) / mana) : 0,
    lifeDegen, esDegen, manaDegen,
    netLifeRegen: (db.flag('UnaffectedByLifeRegen') ? 0 : lifeRegen) - lifeDegen,
    netEsRegen: esRegen - esDegen,
    netManaRegen,
    enemyAccuracy: enemyAcc, deflectEffectPct: deflectEffect,
    maxBlockChance: maxAttackBlock, maxSpellBlockChance: maxSpellBlock,
    freezeImmune, freezeAvoidChance: ailmentAvoid('AvoidFreeze', freezeImmune),
    bleedImmune, bleedAvoidChance: bleedImmune ? 100 : clamp(db.sum('BASE', ['AvoidBleed', 'AvoidBleeding', 'AvoidAilments']), 0, 100),
    poisonImmune, poisonAvoidChance: poisonImmune ? 100 : clamp(db.sum('BASE', ['AvoidPoison', 'AvoidAilments']), 0, 100),
    corruptedBloodImmune: db.flag(['CorruptedBloodImmune', 'CannotBeInflictedWithCorruptedBlood']),
    stunImmune, stunAvoidChance: stunImmune ? 100 : clamp(db.sum('BASE', 'AvoidStun'), 0, 100),
    curseEffectOnSelfPct: roundHit(curseMult * 100), shockEffectOnSelfPct: roundHit(shockMult * 100),
    maxEnduranceCharges: maxEndurance, maxPowerCharges: maxPower, maxFrenzyCharges: maxFrenzy,
    maxRage: db.getEvalContext().multipliers.RageMax ?? 30,
    str,
    dex,
    int,
    attrReqStr: db.getEvalContext().stats['EquippedAttrReqStr'] ?? 0,
    attrReqDex: db.getEvalContext().stats['EquippedAttrReqDex'] ?? 0,
    attrReqInt: db.getEvalContext().stats['EquippedAttrReqInt'] ?? 0,
    ...(build.game === 'poe1' && preUniqueRes.crystallisedOmniscienceActive
      ? {
          omniscience: preUniqueRes.omniscienceTotal,
          omniscienceResBonus: preUniqueRes.omniscienceAllResBonus,
          omnisciencePenBonus: preUniqueRes.omniscienceElePenBonus,
        }
      : {}),
    life,
    lifeReserved: lifeReservedForStats,
    lifeUnreserved,
    lifeRegen,
    energyShield,
    esRegen,
    ...(recharge
      ? {
          ...recharge,
          ...((recharge.energyShieldRechargeAppliesToLife || recharge.energyShieldRechargeAppliesToEnergyShield) &&
            (recharge.esRecharge > 0 || recharge.lifeRecharge > 0 || energyShield > 0)
            ? { esRechargeDelay }
            : {}),
        }
      : {
          esRecharge,
          ...((rechargeAppliesToLife || rechargeAppliesToEs) && (esRecharge > 0 || lifeRecharge > 0 || energyShield > 0) ? { esRechargeDelay } : {}),
          ...(lifeRecharge > 0 ? { lifeRecharge } : {}),
        }),
    ...(ward > 0 ? { ward } : {}),
    ...(hasRunicWard ? { wardRegen: roundPct(wardRegen), wardDegen: roundPct(wardDegen),
      netWardRegen: roundPct(wardRegen - wardDegen) } : {}),
    ...(poe2Guard && poe2Guard.guardPool > 0 ? { guard: poe2Guard.guardPool, maxGuard: poe2Guard.maxGuardCap } : {}),
    mana,
    manaUnreserved,
    manaRegen,
    spirit,
    ...(hasNightguard ? { nightguard: nightguardPool, nightguardReserved, nightguardUnreserved } : {}),
    ...(darknessDisplay !== undefined ? { darkness: darknessDisplay } : {}),
    spiritReserved: totalSpiritReserved,
    ...(spiritReservation ? { spiritReservations: spiritReservation.entries } : {}),
    spiritUnreserved,
    armour,
    ...(armourDefendPct > 100 ? { armourDefendPct } : {}),
    physDamageReduction,
    ...(dotCannotBypassEs ? { dotCannotBypassEs: true } : {}),
    evasion,
    evadeChance,
    ...(build.game === 'poe2' ? { deflectionRating, deflectChance } : {}),
    ...(charmEmpowerments ? { charmEmpowerments } : {}),
    blockChance,
    spellBlockChance,
    spellSuppressionChance,
    fireResist,
    fireResistOvercap: Math.max(0, fireRaw - fireMaxResist),
    fireMaxResist,
    coldResist,
    coldResistOvercap: Math.max(0, coldRaw - coldMaxResist),
    coldMaxResist,
    lightningResist,
    lightningResistOvercap: Math.max(0, lightningRaw - lightningMaxResist),
    lightningMaxResist,
    chaosResist,
    // CI prevents damage independently of resistance. Keep the legacy effective
    // resistance for mitigation clients and expose the sheet value separately.
    displayedChaosResist: chaosImmune && build.game === 'poe1'
      ? Math.min(chaosMaxResist, Math.round(db.sum('BASE', 'ChaosResist') *
        Math.max(0, 1 + db.sum('INC', 'ChaosResist') / 100) * db.more('ChaosResist'))) : chaosResist,
    chaosResistOvercap: chaosImmune ? 0 : Math.max(0, chaosRaw - chaosMaxResist),
    chaosMaxResist,
    ...(build.game === 'poe2' || igniteAvoidChance > 0 || igniteImmune ? { igniteAvoidChance, igniteImmune } : {}),
    ...(build.game === 'poe2' || shockAvoidChance > 0 || shockImmune ? { shockAvoidChance, shockImmune } : {}),
    ...(build.game === 'poe2' || chillAvoidChance > 0 || chillImmune ? { chillAvoidChance, chillImmune } : {}),
    movementSpeedPct: Math.round(moveSpeedEval.total * calcActionSpeedMod(db, build.game)),
    effectiveHitPool: 0,
    maxPhysHitTaken: 0,
    maxEleHitTaken: 0,
  };

  // Automatic LowLife (<= 50% PoE 1 / <= 35% PoE 2) & FullLife derived from unreserved Life
  const isCiFinal = keystonePoolResult.chaosInoculation || db.flag('ChaosInoculation');
  const lowLifeFrac = lowLifeThresholdPct / 100;
  const derivedLowLife = !ciLife && (
    Boolean(cfg.conditionLowLife) ||
    db.flag('Condition:LowLife') ||
    (!isCiFinal && defence.life > 0 && defence.lifeUnreserved <= defence.life * lowLifeFrac + 1e-6));
  const derivedFullLife =
    Boolean(cfg.conditionFullLife) ||
    Boolean(cfg.rawInputs?.conditionFullLife) ||
    db.flag('Condition:FullLife') ||
    isCiFinal;
  db.setCondition('LowLife', derivedLowLife);
  db.setCondition('FullLife', derivedFullLife);
  if (build.game === 'poe2') {
    // Explicit eight-second trigger state survives recovery. Otherwise use PoB's recent-hit approximation.
    const recentHit = db.getEvalContext().conditions.BeenHitRecently ?? cfg.rawInputs?.conditionBeenHitRecently;
    const triggered = cfg.rawInputs?.conditionHitByEnemyOnLowLifeInPast8Seconds ?? (derivedLowLife && recentHit);
    db.setCondition('HitByEnemyOnLowLifeInPast8Seconds', !ciLife && Boolean(triggered));
  }
  if (build.game === 'poe1') {
    const canLeechEsOnFull = db.flag('CanLeechEnergyShieldOnFullEnergyShield');
    if ((db.flag('CanLeechLifeOnFullLife') || db.flag('Overleech')) && !db.flag('GhostReaver')) {
      // PoB1 CalcPerform.lua:922-925: overleech keeps the life-leech
      // conditions active even when unreserved life is full.
      db.setCondition('Leeching', true);
      db.setCondition('LeechingLife', true);
    }
    if (canLeechEsOnFull) {
      // PoB1 CalcPerform.lua:926-928 (Trickster Soul Drinker / Ghost Reaver): always leeching ES
      db.setCondition('Leeching', true);
      db.setCondition('LeechingEnergyShield', true);
    }
    const derivedFullEs = Boolean(cfg.rawInputs?.conditionFullEnergyShield);
    if (derivedFullEs) {
      db.setCondition('FullEnergyShield', true);
    }
    // Enmity's Embrace: Damage Penetrates Fire Resistance equal to Overcapped Fire Resistance, up to cap (200%)
    const enmityCap = db.max('OvercappedFireResAsFirePenCap') ?? 0;
    if (enmityCap > 0 && defence.fireResistOvercap > 0 && !db.rawMods('FirePenetration').some(mod =>
      mod.sourceId === sourceIds.enmity || (attackShrines && fromMechanic(mod, "Enmity's Embrace")))) {
      db.addMod({
        name: 'FirePenetration',
        type: 'BASE',
        value: Math.min(enmityCap, Math.floor(defence.fireResistOvercap)),
        flags: 0,
        keywordFlags: 0,
        source: "Unique: Enmity's Embrace", sourceId: sourceIds.enmity,
      });
    }
  }
  if (
    build.game === 'poe1' &&
    derivedLowLife &&
    !cfg.conditionLowLife &&
    db.flag('PainAttunement')
  ) {
    const alreadyHasPa = db
      .calcStat('Damage', ModFlag.Spell)
      .sources.some((s) => s.type === 'MORE' && fromMechanic(s, 'Pain Attunement'));
    if (!alreadyHasPa) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 30,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Keystone: Pain Attunement (Low Life)', sourceId: sourceIds.derived('Pain Attunement'),
      });
    }
  }
  const derivedLowMana =
    Boolean(cfg.rawInputs?.conditionLowMana) ||
    (defence.mana > 0 && defence.manaUnreserved <= defence.mana * lowLifeFrac + 1e-6);
  const derivedFullMana =
    Boolean(cfg.rawInputs?.conditionFullMana) ||
    db.flag('Condition:FullMana');
  db.setCondition('LowMana', derivedLowMana);
  db.setCondition('FullMana', derivedFullMana);
  if (
    build.game === 'poe2' &&
    (db.getEvalContext().conditions.UnholyMight || (db.flag('Poe2UnholyMight') && !derivedLowMana))
  ) {
    const unholyMightChaosGain = 30 * Math.max(0, 1 + db.sum('INC', 'UnholyMightEffect') / 100) *
      Math.max(0, 1 + db.sum('INC', 'BuffEffectOnSelf') / 100);
    db.addMod({
      name: 'DamageGainAsChaos',
      type: 'BASE',
      value: unholyMightChaosGain,
      flags: 0,
      keywordFlags: 0,
      source: 'Unholy Might',
    });
  }
  if (build.game === 'poe2') {
    // Upstream derives EnemyInPresence on the player from distance and the
    // player's Presence radius. Mirror it to enemy-targeted conditional mods.
    const radius = (40 + db.sum('BASE', 'PresenceRadius')) *
      Math.max(0, 1 + db.sum('INC', 'PresenceRadius') / 100) * db.more('PresenceRadius');
    const areaMultiplier = Math.max(0, 1 + db.sum('INC', 'PresenceAreaOfEffect') / 100) * db.more('PresenceAreaOfEffect');
    const inPresence = effEnemyDist <= Math.floor(radius * Math.sqrt(areaMultiplier));
    db.setCondition('EnemyInPresence', inPresence);
    auraEnemyDb.setCondition('EnemyInPresence', inPresence);
    const enemyChaosOverride = db.override('EnemyChaosResist');
    if (enemyChaosOverride !== null) preUniqueRes.enemyChaosResistOverride = enemyChaosOverride;
    const enemyOnLowLife = Boolean(build.config.rawInputs?.conditionEnemyLowLife) ||
      (inPresence && db.flag('EnemiesInPresenceCountAsLowLife'));
    if (enemyOnLowLife) {
      db.setCondition('EnemyLowLife', true);
      auraEnemyDb.setCondition('LowLife', true);
    }
  }
  if (build.game === 'poe2' && db.flag('ExposureInPresence') &&
    auraEnemyDb.getEvalContext().conditions.EnemyInPresence) {
    auraEnemyDb.addMod({ name: 'FireExposure', type: 'BASE', value: 30, flags: 0, keywordFlags: 0, source: 'Exposure (Presence)' });
    auraEnemyDb.addMod({ name: 'ColdExposure', type: 'BASE', value: 30, flags: 0, keywordFlags: 0, source: 'Exposure (Presence)' });
    auraEnemyDb.addMod({ name: 'LightningExposure', type: 'BASE', value: 30, flags: 0, keywordFlags: 0, source: 'Exposure (Presence)' });
  }
  if (build.game === 'poe2') {
    const syncPoe2EnemyExposure = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const statKey = `${el}Exposure`;
      if (!cfgEnabled) {
        // Strip secondary-skill Support: *Exposure leaks when conditionEnemy<El>Exposure is not enabled
        for (const [key, mods] of auraEnemyDb.entriesByPrefix(statKey)) {
          if (key !== statKey) continue;
          for (let i = mods.length - 1; i >= 0; i--) {
            const mod = mods[i]!;
            if ((mod.type === 'BASE' || mod.type === 'MAX') && (!mod.actor || mod.actor === 'enemy') &&
                (mod.sourceId === undefined
                  ? new RegExp('^Support:\\s*' + el + ' Exposure(?: \\(Lv\\.\\d+\\))?$', 'i').test(mod.source)
                  : skillSource(mod, build, el + ' Exposure', undefined, undefined, 'enemy'))) {
              mods.splice(i, 1);
            }
          }
        }
      }
      if ((auraEnemyDb.max(statKey) ?? 0) > 0 || auraEnemyDb.sum('BASE', statKey) > 0) {
        db.setCondition(`Enemy${el}Exposure`, true);
        db.setCondition('EnemyExposure', true);
        auraEnemyDb.setCondition(`${el}Exposure`, true);
        auraEnemyDb.setCondition('Exposure', true);
      }
    };
    syncPoe2EnemyExposure('Fire', Boolean(cfg.enemyFireExposure));
    syncPoe2EnemyExposure('Cold', Boolean(cfg.enemyColdExposure));
    syncPoe2EnemyExposure('Lightning', Boolean(cfg.enemyLightningExposure));
  }

  // Post-Pool Build-Enabling Uniques (Crown of Eyes, Iron Fortress, Replica Alberon, HoWA, Brutus, Pillar, Rathpith, Perseverance, Ephemeral Edge, Energy Blade, Doryani's Prototype) & Nightgrip Ward->Chaos
  const activeSkillsListForUniques = resolveActiveSkillsForUniqueMechanics(
    build, db, (id) => getGemById(build.game, id),
  );
  const postUniqueRes: PostPoolUniqueResult = evaluatePostPoolBuildEnablingUniques({
    db,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: allJewelItems,
    str,
    dex,
    int,
    life,
    mana,
    energyShield,
    armour,
    evasion,
    fortified: Boolean(cfg.fortified || db.flag('AlwaysFortified') || minFortifyStacks > 0),
    playerLightningResist: lightningResist,
    activeSkills: activeSkillsListForUniques,
    isTwoHanded: usingTwoHanded,
  });
  db.setStat('Accuracy', Math.round(db.calcStatTotal('Accuracy')));
  if (!cannotBlockAttacks && postUniqueRes.ironFortressBlockBonus !== 0) {
    if (isPoe1) {
      rawAttackBlock = poe1AttackBlock();
      defence.blockChance = clamp(rawAttackBlock, 0, maxAttackBlock);
      db.setStat('BlockChance', defence.blockChance);
      if (versatileCombatant) {
        rawSpellBlock = poe1SpellBlock(rawAttackBlock);
        defence.spellBlockChance = clamp(rawSpellBlock, 0, maxSpellBlock);
        db.setStat('SpellBlockChance', defence.spellBlockChance);
      }
    } else {
      defence.blockChance = clamp(Math.floor(db.calcStat('BlockChance').total + 1e-6), 0, maxAttackBlock);
    }
  }
  if (postUniqueRes.energyBlade?.active) {
    defence.energyShield = postUniqueRes.energyBlade.postBladeEs;
    db.setStat('EnergyShield', postUniqueRes.energyBlade.postBladeEs);
  }
  let thresholds: CalcDefenceResult['thresholds'];
  if (build.game === 'poe2') {
    const finalEs = defence.energyShield;
    const thresholdLife = isCiFinal ? preCiLife : life;
    let stunBasedOn: 'Life' | 'Energy Shield' | 'Mana' = 'Life';
    let stunThresholdBase = thresholdLife;
    if (db.flag('StunThresholdBasedOnEnergyShieldInsteadOfLife')) {
      stunBasedOn = 'Energy Shield';
      const pct = db.sum('BASE', 'StunThresholdEnergyShieldPercent') || 100;
      stunThresholdBase = finalEs * (pct / 100);
    } else if (db.flag('StunThresholdBasedOnManaInsteadOfLife')) {
      stunBasedOn = 'Mana';
      const pct = db.sum('BASE', 'StunThresholdManaPercent') || 100;
      stunThresholdBase = mana * (pct / 100);
    }
    // Sum the percentages first. Only these additions use Mana with Indomitable Will.
    const usesMana = db.flag(['IndomitableWill', 'EsThresholdUsesManaInstead']);
    const pool = usesMana ? mana : finalEs;
    const stun = evaluateThreshold(db, 'StunThreshold', pool, stunThresholdBase, {
      extraEs: db.flag('AddESToStunThreshold') ? finalEs * db.sum('BASE', 'ESToStunThresholdPercent') / 100 : 0,
      fromArmour: armour * Math.max(0, db.sum('BASE', 'StunThresholdFromArmourPct')) / 100,
    });
    // Upstream PoB2 Misc.lua:103 (`PlayerAilmentThresholdLifeFactor = 0.5`) & CalcSetup.lua:73:
    // base Ailment / Freeze threshold is 50% of Maximum Life (rounded up via PercentStat).
    const chaosResAilmentInc = db.flag('AilmentThresholdIncreasedByUncappedChaosRes') ? chaosRaw : 0;
    const ailment = evaluateThreshold(db, 'AilmentThreshold', pool, Math.ceil(thresholdLife * 0.5),
      { extraInc: chaosResAilmentInc });
    thresholds = { ci: isCiFinal, life: thresholdLife, stunBasedOn, pool, usesMana, stun, ailment };
    const ailmentThresholdBase = ailment.initial + ailment.pooled;
    const freezeThresholdVal = Math.round(
      Math.max(
        0,
        (ailmentThresholdBase + db.sum('BASE', ['AilmentThreshold', 'FreezeThreshold'])) *
          Math.max(
            0,
            1 + (db.sum('INC', ['AilmentThreshold', 'FreezeThreshold']) + chaosResAilmentInc) / 100,
          ) *
          db.more(['AilmentThreshold', 'FreezeThreshold']),
      ),
    );
    defence.stunThreshold = stun.total;
    defence.ailmentThreshold = ailment.total;
    defence.freezeThreshold = freezeThresholdVal;
    db.setStat('StunThreshold', stun.total);
    db.setStat('AilmentThreshold', ailment.total);
    db.setStat('FreezeThreshold', freezeThresholdVal);
  }
  if (build.game === 'poe1') db.setStat('Ward', ward);
  const totalWardChaosPct = Math.max(nightgripWardChaosPct, db.sum('BASE', 'WardAsChaosPct'));
  if (totalWardChaosPct > 0 && ward > 0) {
    const wardChaos = Math.floor((ward * totalWardChaosPct) / 100);
    if (wardChaos > 0) {
      db.addMod({
        name: 'ChaosMin',
        type: 'BASE',
        value: wardChaos,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique: Nightgrip',
      });
      db.addMod({
        name: 'ChaosMax',
        type: 'BASE',
        value: wardChaos,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique: Nightgrip',
      });
    }
  }

  const types = ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos'] as const;
  const resistances = [0, lightningResist, coldResist, fireResist, chaosResist];
  const rawConfig = reconcileBossPresetRawInputs(build.game, cfg.rawInputs, { enemyLevel: cfg.enemyLevel }) ?? {};
  const hasInput = (name: string) => rawConfig[name] !== undefined && rawConfig[name] !== '';
  const inputNumber = (name: string, fallback: number) => {
    if (!hasInput(name)) return fallback;
    const value = Number(rawConfig[name]);
    return Number.isFinite(value) ? value : fallback;
  };
  const activeBossPreset = findBossSkillPreset(
    build.game,
    typeof rawConfig.bossSkillPreset === 'string' ? rawConfig.bossSkillPreset : undefined,
  );
  const boss = activeBossPreset?.isUber ||
      ((rawConfig.enemyIsBoss === 'Uber' || rawConfig.__enemyIsUber === true) && cfg.enemyIsBoss === 'Pinnacle')
    ? 'Uber'
    : activeBossPreset?.enemyIsBoss ?? cfg.enemyIsBoss;
  const uber = boss === 'Uber';
  const pinnacle = boss === 'Pinnacle' || uber;
  const effectiveEnemyLevel = isPoe1
    ? resolveEffectivePoe1DesktopEnemyLevel(cfg.enemyLevel, boss, build.level)
    : clamp(Math.round(cfg.enemyLevel), 1, 100);
  const desktopName = typeof rawConfig.presetBossSkills === 'string' ? rawConfig.presetBossSkills.trim() : '';
  const nativePresetTag = typeof rawConfig.bossSkillPreset === 'string' ? rawConfig.bossSkillPreset.trim() : '';
  const supersededByWebPreset = Boolean(activeBossPreset) || nativePresetTag === 'custom' || nativePresetTag === 'default';
  const upstreamSkill = isPoe1 && !supersededByWebPreset && Object.hasOwn(UPSTREAM_POB1_BOSS_SKILLS, desktopName)
    ? evaluateUpstreamPoe1BossSkill(desktopName, {
        enemyLevel: effectiveEnemyLevel,
        enemyIsBoss: boss,
        rollRange: inputNumber('enemyDamageRollRange', 70),
        characterLevel: build.level,
      })
    : undefined;
  const isDotSkill = (upstreamSkill?.damageType ?? rawConfig.enemyDamageType) === 'DamageOverTime';
  const presetEnemyDamageInc = activeBossPreset?.enemyDamageIncPct ?? upstreamSkill?.enemyDamageIncPct ?? 0;
  const enemyPen = activeBossPreset || upstreamSkill ? 0 : uber ? 8 : pinnacle ? 3 : 0;
  const categories = ['Melee', 'Projectile', 'Spell', 'SpellProjectile'] as const;
  const requestedCategory = upstreamSkill?.damageType ?? rawConfig.enemyDamageType ?? activeBossPreset?.enemyDamageType;
  const category: EnemyDamageCategory = isPoe1 && requestedCategory === 'Attack' ? 'Melee'
    : categories.find(value => value === requestedCategory) ?? 'Average';
  const restrictions = activeBossPreset ?? upstreamSkill?.flags;
  const cannotBeEvaded = !!restrictions?.cannotBeEvaded || auraEnemyDb.flag('CannotBeEvaded');
  const cannotBeDodged = !!restrictions?.cannotBeDodged || auraEnemyDb.flag('CannotBeDodged');
  const cannotBeBlocked = !!restrictions?.cannotBeBlocked || auraEnemyDb.flag('CannotBeBlocked');
  const cannotBeSuppressed = !!restrictions?.cannotBeSuppressed || auraEnemyDb.flag('CannotBeSuppressed');
  const spellShare = category === 'Spell' || category === 'SpellProjectile' ? 1
    : category === 'Average' ? 0.5 : 0;
  const windDancerTaken = windDancer ? 1 + (hitByAttackRecently ? 0.2 : -0.2) * (1 - spellShare) : 1;
  const suppressionEffect = clamp((isPoe1 ? 40 : 50) + db.sum('BASE', 'SpellSuppressionEffect'), 0, 100) / 100;
  const guaranteedSuppress = !cannotBeSuppressed && spellSuppressionChance === 100 ? 1 - spellShare * suppressionEffect : 1;
  const shiftStats = (from: DefenceDamageType, to: DefenceDamageType) =>
    [from + 'DamageTakenAs' + to, (from === 'Physical' ? 'Phys' : from) + 'TakenAs' + to];
  const conversion = types.map((from, i) => {
    const row = types.map((to, j) => i === j ? 0 : Math.max(0,
      db.sum('BASE', shiftStats(from, to)) +
      (i > 0 && i < 4 && j === 4 ? db.sum('BASE', 'EleTakenAsChaos') : 0) +
      (i === 0 && j > 0 && j < 4 ? db.sum('BASE', 'PhysicalDamageTakenAsRandomElement') / 3 : 0)));
    const shifted = row.reduce((sum, value) => sum + value, 0);
    row[i] = Math.max(0, 100 - shifted);
    return row.map(value => value / Math.max(100, shifted));
  });
  const armourAppliesToElePct = db.sum('BASE', ['ArmourAppliesToEle', 'ArmourAppliesToElementalPct', 'ArmourAppliesToElementalDamage']);
  const evasionAsChaosArmour = !isPoe1 && !db.flag('EvasionDoesNotApplyToChaosDamageTaken')
    ? Math.max(0, evasion * db.sum('BASE', 'EvasionAppliesToChaosDamageTaken') / 100) : 0;
  const typeArmourPct = types.map(type => db.sum('BASE', 'ArmourAppliesTo' + type + 'DamageTaken'));
  const useTypedArmour = (i: number) => !isPoe1 && i > 0 && typeArmourPct[i]! > 0;
  const appliedArmourPctByType = types.map((_, i) => {
    if (i === 0 && physWardBased) return 0;
    const pct = i === 0
      ? (armourDoesNotApplyToPhys ? 0 : 100)
      : (i < 4 ? armourAppliesToElePct : 0) +
        typeArmourPct[i]! +
        (i === 4 ? db.sum('BASE', isPoe1 ? 'ArmourAppliesToChaos' : 'ArmourAppliesToChaosDamage') : 0) +
        (i === 1 && db.flag('DoryanisPrototype') ? 100 : 0);
    return isPoe1 ? clamp(pct, 0, 100) : Math.max(0, pct);
  });
  const appliedArmourByType = appliedArmourPctByType.map((pct, i) =>
    i === 0 && physWardBased ? ward * physWardMult
      : effectiveDefendArmour * pct / 100 + (i === 4 ? evasionAsChaosArmour : 0));
  const poe1DefensiveGems = isPoe1 ? build.skills
    .filter(group => group.enabled &&
      (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
      isEquippedSlotValidForActiveSet(build, group.slot, allAllocatedNodeDefs, db))
    .flatMap(group => group.gems.filter(gem => gem.enabled).map(gem => ({ group, gem }))) : [];
  const guardGems = cfg.activeGuardSkill === undefined ? poe1DefensiveGems : [];
  // Desktop XML lists Vaal Molten Shell first and regular Molten Shell second.
  const vaalShell = guardGems.find(({ gem }) => gem.gemId === 'poe1_vaalmoltenshell' && gem.enableGlobal1 !== false);
  const guard = vaalShell ?? guardGems.find(({ gem }) => gem.gemId === 'poe1_vaalmoltenshell'
    ? gem.enableGlobal2 === true
    : gem.enableGlobal1 !== false && ['poe1_moltenshell', 'poe1_quickguard', 'poe1_arcanecloak', 'poe1_immortalcall'].includes(gem.gemId));
  const guardDefinition = guard && getGemById('poe1', guard.gem.gemId === 'poe1_vaalmoltenshell' && !vaalShell
    ? 'poe1_moltenshell' : guard.gem.gemId);
  const skillMods = ({ group, gem }: typeof poe1DefensiveGems[number], def = getGemById('poe1', gem.gemId)) => {
    if (!def) return [];
    const item = group.slot ? build.items[build.equipped[group.slot] ?? ''] : undefined;
    const skillLevel = resolveEffectiveBuffGemLevel(def, gem, group, db, id => getGemById('poe1', id), item);
    return resolveGemLevelEntry(def, skillLevel)?.compiledMods ?? def.compiledMods ?? [];
  };
  const guardMods = guard && guardDefinition ? skillMods(guard, guardDefinition) : [];
  const guardMod = (name: string) => guardMods?.find(mod => mod.name === name && typeof mod.value === 'number');
  const guardValue = (name: string) => Number(guardMod(name)?.value ?? 0);
  let guardRate = isPoe1 ? (cfg.activeGuardSkill === 'Steelskin' ? 0.7 : 0.75) : 1;
  if (guardDefinition && guardMods.length > 0) {
    const guardSources = (stat: string) => db.calcStat(stat).sources.filter(mod => mod.type === 'BASE' &&
      skillSource(mod, build, guardDefinition.name.en, guard?.gem,
        guard?.gem.gemId === 'poe1_vaalmoltenshell' && !vaalShell ? 2 : 1));
    const rate = guardSources('GuardAbsorbRate');
    const limits = guardSources('GuardAbsorbLimit');
    guardRate = (rate.length ? rate.reduce((sum, mod) => sum + Number(mod.value), 0) : guardValue('GuardAbsorbRate')) / 100;
    const guardLimit = guardValue('GuardAbsorbLimit');
    if (guardDefinition.id === 'poe1_arcanecloak') {
      // Reservation evaluates this buff before the final unreserved mana pool is available.
      guardPool = Math.ceil(defence.manaUnreserved * guardValue('Multiplier:ArcaneCloakConsumedMana'));
    } else if (limits.length) {
      guardPool = limits.reduce((sum, mod) => sum + Number(mod.value), 0);
    } else if (guardMod('GuardAbsorbLimit')?.tags?.some(tag => tag.type === 'PerStat' && tag.stat === 'Armour')) {
      guardPool = Math.min(guardValue('Multiplier:GuardAbsorbMax'), armour * guardLimit);
    } else {
      guardPool = guardLimit;
    }
  }
  if (isPoe1 && guardPool > 0) {
    defence.poe1GuardPool = guardPool;
    defence.poe1GuardAbsorbPct = guardRate * 100;
  }
  const immortalCallMultiplier = (stat: 'PhysicalDamageTaken' | 'ElementalDamageTaken') => {
    if (guardDefinition?.id !== 'poe1_immortalcall' || db.calcStat(stat).sources.some(mod => mod.type === 'MORE' && skillSource(mod, build, guardDefinition.name.en, guard?.gem))) return 1;
    const effect = Math.max(0, 1 + db.sum('INC', ['BuffEffect', 'BuffEffectOnSelf', 'BuffEffectOnPlayer']) / 100) *
      db.more(['BuffEffect', 'BuffEffectOnSelf']);
    const removable = db.getEvalContext().multipliers.RemovableEnduranceCharge ?? 0;
    const multiplier = guardMods.reduce((mult, mod) => {
      if (mod.name !== stat || mod.type !== 'MORE' || typeof mod.value !== 'number') return mult;
      const perCharge = mod.tags?.find(tag => tag.type === 'Multiplier' && tag.var === 'RemovableEnduranceCharge');
      const count = perCharge?.type === 'Multiplier' ? Math.min(removable, perCharge.limit ?? removable) : 1;
      return mult * Math.max(0, 1 + Math.trunc(mod.value * effect) * count / 100);
    }, 1);
    // PoB rounds the combined MORE multiplier for each damage taken stat.
    return Math.round(multiplier * 100) / 100;
  };
  const immortalCallPhysical = immortalCallMultiplier('PhysicalDamageTaken');
  const immortalCallElemental = immortalCallMultiplier('ElementalDamageTaken');

  const frostShield = poe1DefensiveGems.find(({ gem }) => gem.gemId === 'poe1_frostshield' && gem.enableGlobal1 !== false);
  let frostShieldPool = isPoe1 ? db.sum('BASE', 'FrostGlobeHealth') : 0;
  let frostShieldRate = isPoe1 ? db.sum('BASE', 'FrostGlobeDamageMitigation') / 100 : 0;
  if (frostShield && !db.calcStat('FrostGlobeHealth').sources.some(mod => mod.type === 'BASE' && skillSource(mod, build, 'Frost Shield', frostShield.gem))) {
    const mods = skillMods(frostShield);
    const maxStages = Number(mods.find(mod => mod.name === 'Multiplier:FrostShieldMaxStages')?.value ?? 0);
    const stages = clamp(db.getEvalContext().multipliers.FrostShieldStage ?? inputNumber('frostShieldStages', 0), 0, maxStages);
    const enemyInside = db.getEvalContext().conditions.EnemyInFrostGlobe || auraEnemyDb.getEvalContext().conditions.InFrostGlobe;
    frostShieldPool += Number(mods.find(mod => mod.name === 'FrostGlobeHealth')?.value ?? 0) * stages;
    frostShieldRate += Number(mods.find(mod => mod.name === 'FrostGlobeDamageMitigation' && mod.tags?.some(tag =>
      tag.type === 'Condition' && tag.var === 'EnemyInFrostGlobe' && Boolean(tag.neg) !== Boolean(enemyInside)))?.value ?? 0) / 100;
  }
  frostShieldRate = clamp(frostShieldRate, 0, 1);

  const sigil = poe1DefensiveGems.find(({ gem }) => gem.gemId === 'poe1_sigilofpower' && gem.enableGlobal1 !== false);
  const sigilDamageSources = isPoe1 ? auraEnemyDb.calcStat('Damage').sources.filter(
    mod => mod.type === 'MORE' && skillSource(mod, build, 'Sigil of Power', sigil?.gem, undefined, 'enemy') && typeof mod.value === 'number',
  ) : [];
  // Older exported gem data encodes the stage threshold as zero. Undo any
  // early debuff in the incoming-hit calculation until the Sigil is at max stages.
  const appliedSigilMultiplier = sigilDamageSources.reduce((mult, mod) => mult * (1 + Number(mod.value) / 100), 1);
  let sigilDamageCorrection = 1 / appliedSigilMultiplier;
  if (sigil) {
    const def = getGemById('poe1', sigil.gem.gemId);
    const mods = skillMods(sigil, def);
    const maxStages = Number(mods.find(mod => mod.name === 'Multiplier:SigilOfPowerMaxStages')?.value ?? 0);
    const stages = resolveConfiguredSigilOfPowerStages(cfg.rawInputs) ?? 1;
    const lessDamage = mods.find(mod => mod.name === 'Damage' && mod.type === 'MORE' && mod.target === 'enemy');
    if (maxStages > 0 && stages >= maxStages && typeof lessDamage?.value === 'number') {
      const perQuality = def?.qualityCompiledMods?.find(mod => mod.name === 'Damage' && mod.type === 'MORE')?.value;
      const qualityDamage = typeof perQuality === 'number' ? Math.trunc(sigil.gem.quality * perQuality) : 0;
      sigilDamageCorrection = sigilDamageSources.length > 0 ? 1 : 1 + (lessDamage.value + qualityDamage) / 100;
    }
  }
  const explicitShadeFlag =
    cfg.rawInputs?.conditionHasActiveShade ??
    cfg.rawInputs?.conditionHaveShade ??
    cfg.rawInputs?.hasActiveShade;
  const evalConds = db.getEvalContext().conditions;
  const hasShadeSkill = build.game === 'poe2' && build.skills.some((group) =>
    group.enabled &&
    group.gems.some((gem) => {
      if (!gem.enabled) return false;
      const def = getGemById('poe2', gem.gemId);
      return Boolean(def?.skillTypes?.some((st) => st === 'CreatesShades'));
    }),
  );
  const hasActiveShade = build.game === 'poe2' && explicitShadeFlag !== false && (
    explicitShadeFlag === true ||
    Boolean(evalConds.HasActiveShade || evalConds.HaveShade || evalConds.ActiveShade) ||
    db.flag(['HasActiveShade', 'HaveShade', 'ActiveShade', 'Condition:HasActiveShade', 'Condition:HaveShade', 'Condition:ActiveShade']) ||
    (db.getEvalContext().multipliers.ActiveShade ?? 0) > 0 ||
    Number(cfg.rawInputs?.multiplierActiveShade ?? cfg.rawInputs?.activeShades ?? 0) > 0 ||
    hasShadeSkill
  );
  const companion = build.game === 'poe2' ? companionPool(build, db, deflectChance) : undefined;
  if (companion) {
    db.setStat('CompanionAllyDamageMitigation', companion.companionAllyDamageMitigation);
    db.setStat('TotalCompanionLife', companion.totalCompanionLife);
    Object.assign(defence, companion);
  }
  const nearestAllyTransferPct = build.game === 'poe2'
    ? (hasActiveShade ? db.sum('BASE', 'DamageTakenFromNearestShadeBeforeLife') : 0) +
      db.sum('BASE', 'DamageTakenFromNearestTotemBeforeLife') +
      // A standalone nearest-ally stat has no resolved life pool. Preserve its
      // legacy mitigation until a damageable companion supplies a finite pool.
      (companion?.totalCompanionLife ? 0 : db.sum('BASE', 'DamageTakenFromNearestCompanionBeforeLife'))
    : 0;
  const nearestAllyTakenMult = build.game === 'poe2'
    ? 1 - clamp(nearestAllyTransferPct, 0, 90) / 100
    : 1;
  const shiftDamage = (incoming: readonly number[]) =>
    types.map((_, j) => incoming.reduce((sum, hit, i) => sum + hit * conversion[i]![j]!, 0));
  const monsterDamage = isPoe1 ? POE1_MONSTER_DAMAGE : POE2_MONSTER_DAMAGE;
  const level = isPoe1 ? effectiveEnemyLevel : clamp(Math.round(cfg.enemyLevel), 1, monsterDamage.length);
  const normal = boss === 'None';
  const bossMultiplier = normal ? (isPoe1 ? 1 : 1 / 4.4) : uber ? 10 / 4.25 : pinnacle ? 8 / 4.4 : 4 / 4.4;
  const defaultDamage = Math.round(monsterDamage[level - 1]! * 1.5 * bossMultiplier);
  // Desktop clears the tier defaults before applying each independent override.
  const penetrations = types.map(type => {
    if (isDotSkill || type === 'Physical') return 0;
    const key = 'enemy' + type + 'Pen';
    return hasInput(key) ? inputNumber(key, 0)
      : upstreamSkill?.placeholderPenetration[type] ?? (type === 'Chaos' ? 0 : enemyPen);
  });
  const physicalOverwhelm = isDotSkill ? 0 : inputNumber('enemyPhysicalOverwhelm',
    activeBossPreset?.penetration?.PhysicalOverwhelm ?? upstreamSkill?.placeholderPenetration.PhysicalOverwhelm ?? 0);
  const flatHitDamageTaken = types.map((type, i) => {
    if (!isPoe1) return 0;
    const elemental = i > 0 && i < 4;
    const typedNames = (stat: string) => [stat, type + stat, ...(elemental ? ['Elemental' + stat] : [])];
    return db.sum('BASE', [...typedNames('DamageTaken'), ...typedNames('DamageTakenWhenHit')]) +
      (1 - spellShare) * db.sum('BASE', typedNames('DamageTakenFromAttacks')) +
      spellShare * db.sum('BASE', typedNames('DamageTakenFromSpells'));
  });
  const hitLayers = (i: number, hit: number, suppression: number, solvingMaxHit = false) => {
    const type = types[i]!;
    const elemental = i > 0 && i < 4;
    const ignoreRes = db.flag('SelfIgnore' + type + 'Resistance') || (i === 1 && db.flag('DoryanisPrototype'));
    const penetration = ignoreRes ? 0 : penetrations[i]!;
    const rawRes = ignoreRes ? 0 : resistances[i]!;
    const effectiveResist = isPoe1
      ? rawRes - penetration
      : (rawRes > 0 ? Math.max(0, rawRes - penetration) : rawRes);
    // For a missing component, only report the multiplier for one unit at reference armour DR.
    const afterResist = (hit > 0 ? hit : 1) * Math.max(0, 1 - effectiveResist / 100);
    const appliedArmour = appliedArmourByType[i]!;
    // PoE 2 type-specific armour applies to the shifted hit before resistance.
    // Keep the existing physical and generic elemental armour paths intact.
    const armourHit = hit > 0 ? (useTypedArmour(i) ? hit : afterResist) : defaultDamage;
    const rawReduction = appliedArmour > 0 ? appliedArmour / (appliedArmour + ruleset.armourFormulaFactor * armourHit) : 0;
    const armourReduction = (isPoe1 || useTypedArmour(i)) && !solvingMaxHit
      ? Math.floor(rawReduction * 100 + 0.5) / 100
      : rawReduction;
    const drStats = i === 0 ? ['PhysDamageReduction'] : [
      ...(elemental ? ['ElementalDamageReduction'] : []), type + 'DamageReduction', 'Base' + type + 'DamageReduction',
    ];
    const rawTypeDr = i === 0 ? flatPdr : db.sum('BASE', drStats);
    const baseTypeDr = clamp(rawTypeDr, 0, maxDr);
    const reduction = Math.min(armourReduction + baseTypeDr / 100, maxDr / 100);
    const overwhelm = i === 0 ? physicalOverwhelm / 100 : 0;
    const names = [
      'DamageTaken',
      'DamageTakenWhenHit',
      type + 'DamageTaken',
      type + 'DamageTakenWhenHit',
      ...(elemental ? ['ElementalDamageTaken', 'ElementalDamageTakenWhenHit'] : []),
    ];
    const additive = db.sum('INC', names);
    const multiplier = Math.max(0, 1 + additive / 100) * db.more(names) * fortifyTakenMult;
    const guardMultiplier = i === 0 ? immortalCallPhysical : elemental ? immortalCallElemental : 1;
    const totalDr = clamp(reduction - overwhelm, 0, maxDr / 100);
    const afterFlat = Math.max(0, afterResist * (1 - totalDr) + (hit > 0 ? flatHitDamageTaken[i]! : 0));
    const damage = i === 4 && chaosImmune ? 0
      : afterFlat * multiplier * suppression * guardMultiplier * windDancerTaken * nearestAllyTakenMult;
    return {
      damage, elemental, rawRes, penetration, effectiveResist, appliedArmour, armourReduction,
      drStats, rawTypeDr, baseTypeDr, overwhelm, totalDr, names, additive, guardMultiplier,
    };
  };
  const companionMultiplier = (total: number) => {
    if (!companion?.totalCompanionLife || total <= 0) return 1;
    const redirected = Math.min(companion.totalCompanionLife, total * companion.companionAllyDamageMitigation / 100);
    return 1 - redirected / total;
  };
  const mitigate = (shifted: readonly number[], suppression: number, solvingMaxHit = false) => {
    const mitigated = shifted.map((hit, i) => hit <= 0 || (i === 4 && chaosImmune) ? 0
      : hitLayers(i, hit, suppression, solvingMaxHit).damage);
    if (!companion?.totalCompanionLife) return mitigated;
    const mult = companionMultiplier(mitigated.reduce((sum, damage) => sum + damage, 0));
    return mitigated.map(damage => damage * mult);
  };
  const taken = (incoming: readonly number[], suppression: number, solvingMaxHit = false) =>
    mitigate(shiftDamage(incoming), suppression, solvingMaxHit);

  const eldritchBattery = isPoe1 && db.flag('EldritchBattery');
  const esProtectingLife = eldritchBattery ? 0 : defence.energyShield;
  const esProtectingMana = eldritchBattery ? defence.energyShield : 0;
  let esRecoveryCap = defence.energyShield;
  if (isPoe1) {
    if (db.flag('ArmourESRecoveryCap')) esRecoveryCap = Math.min(esRecoveryCap, defence.armour);
    if (db.flag('EvasionESRecoveryCap')) esRecoveryCap = Math.min(esRecoveryCap, defence.evasion);
    if (db.getEvalContext().conditions.LowEnergyShield || rawConfig.conditionLowEnergyShield) {
      esRecoveryCap = Math.min(esRecoveryCap, defence.energyShield * 0.5);
    }
  }
  const lowLifePool = defence.life * lowLifeFrac;
  let lifePool = cfg.conditionLowLife ? Math.min(defence.lifeUnreserved, lowLifePool) : defence.lifeUnreserved;
  if (isPoe1) {
    if (db.flag('DamageInsteadReservesLife')) {
      // Dissolution can reserve the life currently occupied by cancellable skills.
      const uncancellableLifeReservedPct = clamp(db.sum('BASE', 'ExtraLifeReserved'), 0, 100);
      lifePool = defence.life * (100 - uncancellableLifeReservedPct) / 100;
    }
    lifePool = Math.max(1, lifePool);
  }
  const preventedPct = db.sum('BASE', ['LifeLossPrevented', 'LifeLossFromHitsPreventedPct']);
  const progenesisPct = db.sum('BASE', 'ProgenesisDamagePreventedPct');
  const lifeLossMult = 1 - clamp(preventedPct + progenesisPct, 0, 100) / 100;
  const delayedLifeLossPct = clamp(preventedPct, 0, 100) / 100 * db.sum('BASE', 'LifeLossLost') + progenesisPct;
  if (delayedLifeLossPct > 0) {
    // Percentage of hit damage that would have reached Life, paid per second for four seconds.
    db.setStat('LifeLossLostPerSecondPct', delayedLifeLossPct / 4);
  }
  const recoupAmount = db.more('RecoupRecoveryAmount') * (1 + db.sum('INC', 'RecoupRecoveryAmount') / 100);
  const baseLifeRecoup = db.sum('BASE', ['LifeRecoup', 'DamageRecoupedAsLife']);
  const recoupEsInsteadOfLife = db.flag('RecoupESInsteadOfLife');
  const lifeRecoup = recoupEsInsteadOfLife ? 0 : baseLifeRecoup;
  const manaRecoup = db.sum('BASE', ['ManaRecoup', 'DamageRecoupedAsMana']) + (db.flag('AddLifeRecoupToManaRecoup') ? baseLifeRecoup : 0);
  defence.lifeRecoupPct = lifeRecoup;
  defence.manaRecoupPct = manaRecoup;
  defence.esRecoupPct = db.sum('BASE', ['EnergyShieldRecoup', 'DamageRecoupedAsEnergyShield']) +
    (recoupEsInsteadOfLife ? baseLifeRecoup : 0);
  const recoupSpeed = Math.max(0.01, 1 + db.sum('INC', 'RecoupSpeed') / 100);
  const resolveRecoupSec = (resource: '' | 'Life' | 'Mana' | 'EnergyShield' = '') => {
    const hasOverride = (sec: 3 | 4) => db.flag(resource
      ? [`${sec}SecondRecoup`, `${sec}Second${resource}Recoup`]
      : `${sec}SecondRecoup`);
    if (isPoe1) return hasOverride(3) ? 3 : 4;
    const seconds = hasOverride(3) ? 3 : hasOverride(4) ? 4 : 8;
    return +(seconds / recoupSpeed).toFixed(2);
  };
  defence.recoupDurationSec = resolveRecoupSec();
  defence.lifeRecoupDurationSec = resolveRecoupSec('Life');
  defence.manaRecoupDurationSec = resolveRecoupSec('Mana');
  defence.esRecoupDurationSec = resolveRecoupSec('EnergyShield');
  db.setStat('LifeRecoupRecoveryPct', lifeRecoup * recoupAmount);
  db.setStat('ManaRecoupRecoveryPct', manaRecoup * recoupAmount);
  db.setStat('EnergyShieldRecoupRecoveryPct', defence.esRecoupPct * recoupAmount);
  const lowLifeLossMult = 1 - clamp(db.sum('BASE', 'LifeLossBelowHalfPrevented'), 0, 100) / 100;
  const halfLife = defence.life * 0.5;
  const recoverableLifeAsDamage = (amount: number) => (
    Math.max(0, amount - halfLife) + Math.min(amount, halfLife) / Math.max(1e-12, lowLifeLossMult)
  ) / Math.max(1e-12, lifeLossMult);
  const manaPool = defence.manaUnreserved + esProtectingMana;
  const hitOnlyMomPct = db.sum('BASE', 'HitDamageTakenFromManaBeforeLife');
  const eleMomPct = db.sum('BASE', 'ElementalDamageTakenFromManaBeforeLife');
  const eleHitMomPct = db.sum('BASE', 'ElementalHitDamageTakenFromManaBeforeLife');
  const dotMomPctByType = types.map((type, i) =>
    Math.min(
      100,
      momPct +
        (i >= 1 && i <= 3 ? eleMomPct : 0) +
        db.sum('BASE', `${type}DamageTakenFromManaBeforeLife`),
    ),
  );
  const momPctByType = types.map((type, i) =>
    Math.min(
      100,
      dotMomPctByType[i]! +
        hitOnlyMomPct +
        (i >= 1 && i <= 3 ? eleHitMomPct : 0) +
        db.sum('BASE', `${type}HitDamageTakenFromManaBeforeLife`),
    ),
  );
  const maxMomPct = Math.max(momPct, ...momPctByType);
  defence.momPct = round2(maxMomPct);
  const baseEsBypass = types.map((type, i) => db.flag('AllDamageBypassEs') ? 1 : i === 4
    ? (isPoe1 && !db.flag('ChaosDamageDoesNotBypassES') ? 1 - clamp(db.sum('BASE', 'ChaosDamageNotBypassEsPct'), 0, 100) / 100 : 0)
    : clamp(Math.max(db.flag('CorruptedSoul') ? 50 : 0, db.sum('BASE', ['NonChaosDamageBypassEs', 'NonChaosDamageBypassesES', type + 'EnergyShieldBypass'])), 0, 100) / 100);
  const esBypass = db.flag('UnblockedDamageDoesBypassES') ? types.map(() => 1) : baseEsBypass;
  const wardPool = defence.ward ?? 0;
  const wardBypass = clamp(db.sum('BASE', 'WardBypass') / 100, 0, 1);
  const wardAvoidBreakChance = db.flag('Condition:WardNotBreak')
    ? 1
    : clamp(db.sum('BASE', 'WardAvoidBreakChance') / 100, 0, 1);
  const persistentWard = wardAvoidBreakChance >= 1;

  // Pool depletion follows the incoming damage split. Chaos bypass and Corrupted Soul
  // can exhaust life while some shield remains. PoE 2 chaos consumes double ES.
  const depletePoe2RunicWardTypes = (
    perTypeDamage: readonly number[],
    bypass: readonly number[],
    init: { es: number; manaEs: number; mana: number; life: number; ward: number },
  ) => {
    let es = init.es;
    let manaEs = init.manaEs;
    let mana = init.mana;
    let life = init.life;
    let ward = init.ward;
    let esLost = 0;
    let manaSpent = 0;
    let lifeAndManaDamage = 0;
    let lifeDamage = 0;
    let lifeLoss = 0;
    let runicWardLoss = 0;
    let overkill = 0;
    const applyLifeDamage = (dmg: number) => {
      if (dmg <= 0 || life <= 0) return 0;
      const aboveHalf = Math.max(0, life - halfLife);
      const imm = dmg * lifeLossMult;
      const loss = Math.min(aboveHalf, imm) + Math.max(0, imm - aboveHalf) * lowLifeLossMult;
      const actual = Math.min(life, loss);
      life -= actual;
      lifeLoss += actual;
      return actual;
    };
    for (let i = types.length - 1; i >= 0; i--) {
      let rem = perTypeDamage[i]!;
      if (rem <= 0) continue;
      const lifeHitPool = life > 0 ? recoverableLifeAsDamage(life) : 0;
      const momFrac = momPctByType[i]! / 100;
      const availableMomMana = mana + manaEs;
      const momPool =
        momFrac < 1
          ? Math.min(lifeHitPool / Math.max(1e-12, 1 - momFrac) - lifeHitPool, availableMomMana)
          : availableMomMana;
      const esMultiplier = i === 4 && !db.flag('ChaosNotDoubleESDamage') ? 2 : 1;
      const absorbedEs = Math.min(es / esMultiplier, rem * (1 - bypass[i]!));
      const esHitLoss = absorbedEs * esMultiplier;
      es -= esHitLoss;
      esLost += esHitLoss;
      rem -= absorbedEs;
      lifeAndManaDamage += rem;
      if (momFrac > 0 && momPool > 0) {
        let momAbsorb = Math.min(rem * momFrac, momPool);
        if (eldritchBattery && manaEs > 0) {
          const ebAbsorb = Math.min(manaEs, momAbsorb * (1 - bypass[i]!));
          manaEs -= ebAbsorb;
          momAbsorb -= ebAbsorb;
          rem -= ebAbsorb;
        }
        const mAbsorb = Math.min(mana, momAbsorb);
        mana -= mAbsorb;
        manaSpent += mAbsorb;
        rem -= mAbsorb;
      }
      lifeDamage += rem;
      if (life > 0 && rem > 0) {
        const dmgToOne = life > 1 ? Math.max(0, recoverableLifeAsDamage(life) - recoverableLifeAsDamage(1)) : 0;
        const d1 = Math.min(rem, dmgToOne);
        applyLifeDamage(d1);
        rem -= d1;
        if (rem > 0 && ward > 0 && wardBypass === 0) {
          const wAbsorb = Math.min(rem * lifeLossMult, ward);
          ward -= wAbsorb;
          runicWardLoss += wAbsorb;
          rem -= wAbsorb / Math.max(1e-12, lifeLossMult);
        }
        if (rem > 0 && life > 0) {
          const dmgLast = recoverableLifeAsDamage(life);
          const d2 = Math.min(rem, dmgLast);
          applyLifeDamage(d2);
          rem -= d2;
        }
      }
      if (rem > 0) {
        overkill += rem;
      }
    }
    return {
      es,
      manaEs,
      mana,
      life,
      ward,
      esLost,
      manaEsSpent: init.manaEs - manaEs,
      manaSpent,
      lifeAndManaDamage,
      lifeDamage,
      lifeLoss,
      runicWardLoss,
      overkill,
    };
  };
  const configuredMinionLife = Number(rawConfig.TotalMinionLife ?? NaN);
  const minionLife = isPoe1 ? db.override('TotalMinionLife') ?? (Number.isFinite(configuredMinionLife)
    ? configuredMinionLife : db.getEvalContext().stats.TotalMinionLife ?? (Number(rawConfig.minionPactLife) || 0)) : 0;
  const initialPools = {
    wardRemaining: wardPool, guardRemaining: guardPool, manaRemaining: defence.manaUnreserved,
    lifeRemaining: lifePool, esRemaining: esRecoveryCap, nightguardRemaining: nightguardUnreserved,
    darknessRemaining: legacyDarknessAbsorbPool, frostShieldRemaining: frostShieldPool,
    minionRemaining: Number.isFinite(minionLife) ? Math.max(0, minionLife) : 0,
  };
  const minionRedirect = isPoe1 ? clamp(db.sum('BASE', 'takenFromMinionBeforeYou'), 0, 100) / 100 : 0;
  const depletePools = (damage: readonly number[], hits: number, allowNightguard = true, state = initialPools,
    bypass = esBypass) => {
    const { wardRemaining: wardPool, guardRemaining: guardPool, lifeRemaining: lifePool,
      nightguardRemaining: nightguardUnreserved, darknessRemaining: legacyDarknessAbsorbPool } = state;
    const esProtectingLife = eldritchBattery ? 0 : state.esRemaining;
    const esProtectingMana = eldritchBattery ? state.esRemaining : 0;
    const perHit = damage.reduce((sum, value) => sum + value, 0);
    const minionAbsorbed = Math.min(state.minionRemaining, perHit * hits * minionRedirect);
    const afterMinion = perHit * hits - minionAbsorbed;
    const frostShieldAbsorbed = Math.min(state.frostShieldRemaining, afterMinion * frostShieldRate);
    const afterFrostShield = Math.max(0, afterMinion - frostShieldAbsorbed);
    let wardAbsorbed = 0;
    if (isPoe1 && hits > 0 && wardPool > 0 && perHit > 0) {
      const singleWard = Math.min(afterFrostShield / hits * (1 - wardBypass), wardPool);
      if (wardAvoidBreakChance >= 1) {
        wardAbsorbed = singleWard * Math.max(1, hits);
      } else if (wardAvoidBreakChance <= 0 || hits <= 1) {
        wardAbsorbed = singleWard;
      } else {
        const wholeHits = Math.floor(hits);
        const fracHit = hits - wholeHits;
        const geomWhole = (1 - Math.pow(wardAvoidBreakChance, wholeHits)) / (1 - wardAvoidBreakChance);
        wardAbsorbed = singleWard * (geomWhole + fracHit * Math.pow(wardAvoidBreakChance, wholeHits));
      }
      wardAbsorbed = Math.min(afterFrostShield, wardAbsorbed);
    }
    const afterWard = Math.max(0, afterFrostShield - wardAbsorbed);
    const afterGuard = afterWard - Math.min(guardPool, afterWard * guardRate);
    // Legacy PoE 2 Darkness (0.4/0.5 Embrace the Darkness) partially reserves post-mitigation damage.
    const afterLegacyDarkness = Math.max(0, afterGuard - legacyDarknessAbsorbPool);
    if (!isPoe1 && wardBypass === 0 && (wardPool > 0 || (defence.ward ?? 0) > 0)) {
      const perType = types.map((_, i) => (perHit > 0 ? (damage[i]! / perHit) * afterLegacyDarkness : 0));
      const rw = depletePoe2RunicWardTypes(perType, bypass, {
        es: esProtectingLife,
        manaEs: esProtectingMana,
        mana: state.manaRemaining,
        life: lifePool,
        ward: wardPool,
      });
      const unclampedLifeLoss = rw.lifeLoss + rw.overkill * lifeLossMult * lowLifeLossMult;
      const nightguard =
        allowNightguard &&
        nightguardAbsorbsDamage &&
        hits <= 1 &&
        rw.esLost + unclampedLifeLoss <= nightguardUnreserved + 1e-9;
      return {
        lifeAndManaDamage: rw.lifeAndManaDamage,
        lifeDamage: rw.lifeDamage,
        lifeLoss: unclampedLifeLoss + rw.runicWardLoss,
        overkill: rw.overkill,
        nightguard,
        darknessRemaining: Math.max(0, legacyDarknessAbsorbPool - afterGuard),
        nightguardRemaining: nightguard
          ? Math.max(0, nightguardUnreserved - rw.esLost - unclampedLifeLoss)
          : nightguardUnreserved,
        wardRemaining: rw.ward,
        guardRemaining: guardPool - (afterWard - afterGuard),
        frostShieldRemaining: state.frostShieldRemaining - frostShieldAbsorbed,
        minionRemaining: state.minionRemaining - minionAbsorbed,
        esRemaining: nightguard ? state.esRemaining : rw.es + rw.manaEs,
        manaRemaining: rw.mana,
        lifeRemaining: nightguard ? lifePool : rw.life,
      };
    }
    let remainingEs = esProtectingLife;
    let esLost = 0;
    let manaEs = esProtectingMana;
    let lifeAndManaDamage = 0;
    let manaDemand = 0;
    for (let i = types.length - 1; i >= 0; i--) {
      const amount = perHit > 0 ? damage[i]! / perHit * afterLegacyDarkness : 0;
      const esMultiplier = !isPoe1 && i === 4 && !db.flag('ChaosNotDoubleESDamage') ? 2 : 1;
      const absorbed = Math.min(remainingEs / esMultiplier, amount * (1 - bypass[i]!));
      const esHitLoss = absorbed * esMultiplier;
      remainingEs -= esHitLoss;
      esLost += esHitLoss;
      const typeMomPct = momPctByType[i]!;
      if (eldritchBattery) {
        manaEs -= Math.min(manaEs, amount * typeMomPct / 100 * (1 - bypass[i]!));
      }
      const afterEs = amount - absorbed;
      lifeAndManaDamage += afterEs;
      manaDemand += afterEs * typeMomPct / 100;
    }
    const manaEsSpent = esProtectingMana - manaEs;
    const manaSpent = Math.min(state.manaRemaining, Math.max(0, manaDemand - manaEsSpent));
    const lifeDamage = lifeAndManaDamage - manaEsSpent - manaSpent;
    const immediateLoss = lifeDamage * lifeLossMult;
    const aboveHalf = Math.max(0, lifePool - halfLife);
    const lifeLoss = Math.min(aboveHalf, immediateLoss) + Math.max(0, immediateLoss - aboveHalf) * lowLifeLossMult;
    // Runic Ward protects the last point of life. PoE 1 Ward absorbs before Guard and breaks on hit.
    const runicWardLoss = !isPoe1 && wardBypass === 0
      ? Math.min(wardPool, Math.max(0, lifeLoss - Math.max(0, lifePool - 1))) : 0;
    const nightguard = allowNightguard && nightguardAbsorbsDamage && hits <= 1 &&
      esLost + (lifeLoss - runicWardLoss) <= nightguardUnreserved + 1e-9;
    return {
      lifeAndManaDamage, lifeDamage, lifeLoss, nightguard,
      darknessRemaining: Math.max(0, legacyDarknessAbsorbPool - afterGuard),
      nightguardRemaining: nightguard ? Math.max(0, nightguardUnreserved - esLost - lifeLoss + runicWardLoss)
        : nightguardUnreserved,
      wardRemaining: isPoe1 && wardAbsorbed > 0 && !persistentWard ? 0 : wardPool - runicWardLoss,
      guardRemaining: guardPool - (afterWard - afterGuard),
      frostShieldRemaining: state.frostShieldRemaining - frostShieldAbsorbed,
      minionRemaining: state.minionRemaining - minionAbsorbed,
      esRemaining: nightguard ? state.esRemaining : remainingEs + manaEs,
      manaRemaining: state.manaRemaining - manaSpent,
      lifeRemaining: nightguard ? lifePool : Math.max(0, lifePool - (lifeLoss - runicWardLoss)),
    };
  };
  const survives = (damage: readonly number[], hits: number, allowNightguard = true, bypass = esBypass) => {
    const res = depletePools(damage, hits, allowNightguard, initialPools, bypass);
    if (res.nightguard) return true;
    if ('overkill' in res && typeof res.overkill === 'number') {
      return res.overkill <= 1e-9;
    }
    // Preserve the continuous damage threshold for the max-hit and EHP solvers,
    // using the exact per-type ES and Eldritch Battery pool depletion computed above.
    const extraWard = !isPoe1 && wardPool > 0 && wardBypass === 0 ? wardPool : 0;
    return res.lifeLoss <= lifePool + extraWard + 1e-9;
  };
  const SOLVER_CEILING = 1e12;
  const solve = (survival: (value: number) => boolean, cap = SOLVER_CEILING) => {
    let lower = 0;
    let upper = 1;
    while (upper < cap && survival(upper)) upper *= 2;
    upper = Math.min(upper, cap);
    if (upper >= cap && survival(cap)) return cap;
    for (let iteration = 0; iteration < 44; iteration++) {
      const middle = (lower + upper) / 2;
      if (survival(middle)) lower = middle;
      else upper = middle;
    }
    return lower;
  };
  const nonCritTaken = db.more('NonCriticalStrikeDamageTaken');
  const critTaken = db.more(['CriticalStrikeDamageTaken', 'DamageTakenFromCrit']) *
    Math.max(0, 1 + db.sum('INC', ['CriticalStrikeDamageTaken', 'DamageTakenFromCrit']) / 100);
  // PoE 2 Hex MORE modifiers (notably Enfeeble's `Damage MORE -29`, PoB2 #2853) are injected
  // unscaled into `auraEnemyDb` by `reservationRuntime.ts` (`scaleMore: !isCurseOrMark`).
  // Apply PoE 2 curse-effect scaling (CurseEffect INC/MORE, quality, linked supports / Blasphemy,
  // Boss 0.5x hex penalty, and enemy CurseEffectOnSelf) before computing maxHits, enemy damage & EHP.
  let poe2EnfeebleDamageCorrection = 1;
  if (!isPoe1) {
    const enfeebleDamageSources = auraEnemyDb
      .calcStat('Damage')
      .sources.filter(
        (s) =>
          s.type === 'MORE' &&
          typeof s.value === 'number' &&
          s.value < 0 &&
          skillSource(s, build, 'Enfeeble', undefined, undefined, 'enemy'),
      );
    if (enfeebleDamageSources.length > 0) {
      let effectiveCurseMult: number | undefined;
      const bossHexMult = normal ? 1 : 0.5;
      const baseCurseInc =
        db.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse) +
        db.sum('INC', 'CurseEffect:enfeeble', ModFlag.Spell, KeywordFlag.Curse) +
        db.sum('INC', 'CurseEffect:Enfeeble', ModFlag.Spell, KeywordFlag.Curse) +
        auraEnemyDb.sum('INC', 'CurseEffectOnSelf');
      const baseCurseMore =
        db.more('CurseEffect', ModFlag.Spell, KeywordFlag.Curse) *
        db.more('CurseEffect:enfeeble', ModFlag.Spell, KeywordFlag.Curse) *
        db.more('CurseEffect:Enfeeble', ModFlag.Spell, KeywordFlag.Curse);

      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
        const enabledDefs = grp.gems
          .filter((g) => g.enabled)
          .map((g) => ({ inst: g, def: getGemById('poe2', g.gemId) }))
          .filter((x): x is { inst: typeof grp.gems[number]; def: NonNullable<ReturnType<typeof getGemById>> } => Boolean(x.def));
        const enfeebleEntry = enabledDefs.find((x) => x.def.name.en.trim().toLowerCase() === 'enfeeble');
        if (!enfeebleEntry) continue;
        const curseBonus = resolveGemBonuses(enfeebleEntry.def, db, []);
        const effQuality = Math.max(0, enfeebleEntry.inst.quality + curseBonus.qualityBonus);
        const qualityInc = Math.trunc(effQuality * 0.5 + 1e-9);
        let groupExtraCurseInc = 0;
        for (const { def } of enabledDefs) {
          if (def.category !== 'support') continue;
          for (const cm of def.compiledMods ?? []) {
            if (cm.name === 'CurseEffect' && cm.type === 'INC' && typeof cm.value === 'number') {
              groupExtraCurseInc += cm.value;
            }
          }
        }
        let blasphemyMult: number | undefined;
        const blasphemyGem = enabledDefs.find((x) => x.def.id === 'poe2_blasphemy');
        if (blasphemyGem) {
          const bBonus = resolveGemBonuses(blasphemyGem.def, db, []);
          const bLv = Math.max(1, Math.min(40, Math.round(blasphemyGem.inst.level + bBonus.levelBonus)));
          blasphemyMult = computePoe2BlasphemyCurseMultiplier(build.game, {
            level: bLv,
            quality: blasphemyGem.inst.quality + bBonus.qualityBonus,
            curseEffectIncPct: baseCurseInc + qualityInc + groupExtraCurseInc,
            auraMagnitudeIncPct: db.sum('INC', 'AuraMagnitude'),
            bossMultiplier: bossHexMult,
          });
        }
        const candidateMult =
          (blasphemyMult !== undefined
            ? blasphemyMult
            : Math.max(0, 1 + (baseCurseInc + qualityInc + groupExtraCurseInc) / 100) * bossHexMult) *
          baseCurseMore;
        if (effectiveCurseMult === undefined || candidateMult > effectiveCurseMult) {
          effectiveCurseMult = candidateMult;
        }
      }

      const resolvedCurseMult =
        effectiveCurseMult !== undefined
          ? effectiveCurseMult
          : Math.max(0, 1 + baseCurseInc / 100) * bossHexMult * baseCurseMore;

      for (const s of enfeebleDamageSources) {
        const rawVal = s.value as number;
        const rawFactor = Math.max(0, 1 + rawVal / 100);
        const targetVal =
          resolvedCurseMult <= 0
            ? 0
            : Math.floor(rawVal * resolvedCurseMult + 1e-9);
        const targetFactor = Math.max(0, 1 + targetVal / 100);
        if (rawFactor > 0 && targetVal !== rawVal) {
          poe2EnfeebleDamageCorrection *= targetFactor / rawFactor;
        }
      }
    }
  }
  const enemyDamageMult = (to: number, from = to) => {
    const names = ['Damage', types[to] + 'Damage'];
    if (from !== to) names.push(types[from] + 'Damage');
    if ((to > 0 && to < 4) || (from > 0 && from < 4)) names.push('ElementalDamage');
    // Alluring Abyss adds increased Damage locally, leaving the shared enemy DB unchanged.
    const increased = auraEnemyDb.sum('INC', names) + presetEnemyDamageInc;
    return Math.max(0, 1 + increased / 100) * auraEnemyDb.more(names) * poe2EnfeebleDamageCorrection * sigilDamageCorrection;
  };
  const enemyDamageMults = types.map((_, i) => enemyDamageMult(i));
  const solveMaxHitWithMeta = (i: number, branchTaken: number, critMult: number) => {
    const dmgMult = (enemyDamageMults[i] ?? 1) * critMult;
    const searchCap = SOLVER_CEILING * Math.max(1, dmgMult);
    const rawMax = solve(
      hit =>
        survives(
          taken(types.map((_, j) => (i === j ? hit : 0)), guaranteedSuppress, true).map(
            damage => damage * branchTaken,
          ),
          1,
        ),
      searchCap,
    );
    const hitCeiling = !Number.isFinite(rawMax) || rawMax >= searchCap - 1e-3;
    if (hitCeiling) {
      return { value: SOLVER_CEILING, rawMax, hitCeiling: true };
    }
    // PoB 2 floors the single-type armour solution before enemy damage scaling.
    const maxHit = useTypedArmour(i) && appliedArmourByType[i]! > 0 && conversion[i]![i] === 1
      ? Math.floor(rawMax + 1e-9) : rawMax;
    const scaled = dmgMult > 0 ? maxHit / dmgMult : SOLVER_CEILING;
    if (!Number.isFinite(scaled) || scaled >= SOLVER_CEILING - 0.5) {
      return { value: SOLVER_CEILING, rawMax, hitCeiling: true };
    }
    return { value: Math.round(scaled), rawMax, hitCeiling: false };
  };
  const maxHitSolves = types.map((_, i) => solveMaxHitWithMeta(i, nonCritTaken, 1));
  const maxHits = maxHitSolves.map(s => s.value);
  defence.maxPhysHitTaken = maxHits[0]!;
  defence.maxLightningHitTaken = maxHits[1]!;
  defence.maxColdHitTaken = maxHits[2]!;
  defence.maxFireHitTaken = maxHits[3]!;
  defence.maxChaosHitTaken = maxHits[4]!;
  defence.maxEleHitTaken = Math.min(...maxHits.slice(1, 4));

  const rollMode = rawConfig.enemyHitRollMode === 'Min' || rawConfig.enemyHitRollMode === 'Max'
    ? rawConfig.enemyHitRollMode : 'Average';
  const critMode = rawConfig.enemyHitCritMode === 'Never' || rawConfig.enemyHitCritMode === 'Always'
    ? rawConfig.enemyHitCritMode : 'Average';
  const convertedNativeBasePhys = activeBossPreset && isPoe1
    ? resolveNativeConvertedPresetBasePhysical(activeBossPreset, rawConfig, rollMode)
    : undefined;
  const convertedNativeUpstream = convertedNativeBasePhys !== undefined
    ? resolveUpstreamPoe1SkillForPresetId(activeBossPreset?.id)
    : undefined;
  const nativeSkillPhysConversions = convertedNativeUpstream
    ? (convertedNativeUpstream.isUber
        ? UPSTREAM_POB1_BOSS_SKILLS[convertedNativeUpstream.upstreamName]?.additionalStats?.uber?.skillPhysConversions
        : UPSTREAM_POB1_BOSS_SKILLS[convertedNativeUpstream.upstreamName]?.additionalStats?.base?.skillPhysConversions)
    : undefined;
  const activePhysConversions = upstreamSkill?.skillPhysConversions ?? nativeSkillPhysConversions;
  const rolled = activeBossPreset && types.every(type => {
    const key = 'enemy' + type + 'Damage';
    return !hasInput(key) || Number(rawConfig[key]) === activeBossPreset.damage[type];
  }) ? resolvePresetDamageForRollMode(activeBossPreset, rollMode) : undefined;
  const rollScale = rollMode === 'Min' ? 0.85 : rollMode === 'Max' ? 1.15 : 1;
  const desktopRolledIncoming = upstreamSkill
    ? resolveDesktopBossSkillRolledIncomingDamage(upstreamSkill, rawConfig, rollMode)
    : undefined;
  const incoming = types.map((type, i) => {
    if (isDotSkill) return 0;
    if (desktopRolledIncoming) {
      return desktopRolledIncoming[type];
    }
    if (convertedNativeBasePhys !== undefined) {
      return i === 0 ? clamp(convertedNativeBasePhys, 0, 1e12) : 0;
    }
    const fallback = normal && isPoe1 && i > 0 ? 0 : i === 4 ? Math.round(defaultDamage / (uber ? 4 : 2.5)) : defaultDamage;
    return rolled?.[type] ?? clamp(inputNumber('enemy' + type + 'Damage',
      activeBossPreset?.damage[type] ?? fallback) * rollScale, 0, 1e12);
  });
  // CalcDefence.lua totalEnemyDamageIn precedes PhysicalDamageGainAs*, conversion, damage modifiers and crit.
  const enemyTotal = incoming.reduce((sum, hit) => sum + hit, 0);
  const extraElemental = incoming[0]! * clamp(inputNumber('simMapPhysAsExtraEle', 0), 0, 1e6) / 300;
  const categoryIndex = categories.findIndex(value => value === category);
  const projectileShare = category === 'Average' ? 0.5 : category === 'Projectile' || category === 'SpellProjectile' ? 1 : 0;
  const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const selected = (values: readonly number[], untyped: number) => categoryIndex >= 0 ? values[categoryIndex]! : category === 'Average' ? average(values) : untyped;
  const worstOf = inputNumber('EHPUnluckyWorstOf', 1);
  const unlucky = worstOf === 2 || worstOf === 4 ? worstOf : 1;
  const luck = (chance: number, lucky: boolean, unluckyMod: boolean) => {
    const modifier = (Number(lucky) - Number(unluckyMod)) * (isPoe1 && db.flag(['ExtremeLuck', 'LuckyUsesThreeRolls']) ? 2 : 1);
    const rolls = isPoe1 && unlucky > 1 ? -unlucky / 2 : modifier - (unlucky === 4 ? 2 : unlucky === 2 ? 1 : 0);
    if (rolls === 0) return chance;
    if (isPoe1 && db.flag('Unexciting')) return chance ** 2 * (3 - 2 * chance);
    return rolls > 0 ? 1 - (1 - chance) ** (rolls + 1) : chance ** (1 - rolls);
  };
  const blockRoll = (chance: number, stat: string) => cannotBeBlocked ? 0
    : luck(clamp(chance - auraEnemyDb.sum('BASE', 'reduceEnemyBlock'), 0, 100) / 100,
      db.flag([stat + 'IsLucky', 'BlockIsLucky', 'BlockChanceLucky']), db.flag(stat + 'IsUnlucky'));
  const projectileBlock = Math.min(maxAttackBlock, defence.blockChance + db.sum('BASE', 'ProjectileBlockChance') *
    (isPoe1 ? (1 + db.sum('INC', 'BlockChance') / 100) * db.more('BlockChance') : 1));
  const spellBlock = defence.spellBlockChance;
  const spellProjectileBlock = Math.min(maxSpellBlock, spellBlock + db.sum('BASE', 'ProjectileSpellBlockChance') *
    (isPoe1 ? (1 + db.sum('INC', 'SpellBlockChance') / 100) * db.more('SpellBlockChance') : 1));
  const effectiveBlock = [
    blockRoll(defence.blockChance, 'BlockChance'),
    blockRoll(cannotBlockAttacks ? 0 : projectileBlock, 'ProjectileBlockChance'),
    blockRoll(spellBlock, 'SpellBlockChance'),
    blockRoll(cannotBlockSpells ? 0 : spellProjectileBlock, 'SpellProjectileBlockChance'),
  ];
  const blockChanceForHit = selected(effectiveBlock, effectiveBlock[0]!);
  // Match upstream CalcDefence.lua:2356 & 2880: UnblockedDamageDoesBypassES sets ES bypass to 100%,
  // so BlockedDamageDoesntBypassES only scales partial (< 100%) non-Chaos ES bypass by (1 - BlockChance).
  const averageEsBypass = db.flag('BlockedDamageDoesntBypassES')
    ? esBypass.map((pct, i) => i !== 4 && esBypass[i]! < 1 ? pct * (1 - blockChanceForHit) : pct)
    : esBypass;
  const blockDamage = clamp(db.override('DamageTakenFromBlockedHits') ?? db.sum('BASE', ['DamageTakenFromBlockedHits', 'BlockEffect']), 0, 100) / 100;
  const blockMultiplier = 1 - blockChanceForHit * (1 - blockDamage);
  const suppressionChanceForHit = cannotBeSuppressed ? 0 : spellShare * luck(
    clamp(spellSuppressionChance, 0, 100) / 100, db.flag(['SpellSuppressionChanceIsLucky', 'SpellSuppressionIsLucky']),
    db.flag('SpellSuppressionChanceIsUnlucky'));
  const suppressionMultiplier = 1 - suppressionChanceForHit * suppressionEffect;
  const deflectionMultiplier = 1 - deflectChance / 100 * deflectEffect / 100;
  const avoidAll = clamp(db.sum('BASE', 'AvoidAllDamageFromHitsChance'), 0, 75) / 100;
  const avoidProjectile = clamp(db.sum('BASE', 'AvoidProjectilesChance'), 0, 75) / 100;
  const avoidByType = types.map(type => clamp(db.sum('BASE', 'Avoid' + type + 'DamageChance'), 0, 75) / 100);
  const hasTypeAvoidance = avoidByType.some(chance => chance > 0);
  const convertedDodge = convertsSuppression ? baseSuppressionChance * (db.max('ConvertSpellSuppressionToSpellDodgePct') || 50) / 100 : 0;
  if (convertedDodge !== 0) {
    db.addMod({ name: 'SpellDodgeChance', type: 'BASE', value: convertedDodge, flags: 0, keywordFlags: 0, source: 'Acrobatics' });
  }
  const dodge = (stat: 'Attack' | 'Spell') => {
    const capStat = stat + 'DodgeChanceMax';
    const cap = isPoe1 ? clamp(db.override(capStat) ?? (75 + db.sum('BASE', capStat)), 0, 75) : 75;
    return clamp(db.sum('BASE', stat + 'DodgeChance'), 0, cap) / 100;
  };
  const evasionByCategory = [evadeChance, evadeFor('Projectile'), isPoe1 ? 0 : evadeFor('Spell'), isPoe1 ? 0 : evadeFor('SpellProjectile')]
    .map(chance => cannotBeEvaded ? 0 : chance / 100);
  const attackDodge = dodge('Attack');
  const spellDodge = dodge('Spell');
  defence.attackDodgeChance = attackDodge * 100;
  defence.spellDodgeChance = spellDodge * 100;
  const dodgeRolls = isPoe1 && db.flag('DodgeChanceIsUnlucky') ? 2 : 1;
  const effectiveAttackDodge = cannotBeDodged ? 0 : attackDodge ** dodgeRolls;
  const effectiveSpellDodge = cannotBeDodged ? 0 : spellDodge ** dodgeRolls;
  defence.blockEffectPct = roundHit((1 - blockDamage) * 100);
  defence.spellSuppressionEffectPct = suppressionEffect * 100;
  const chanceToMiss = evasionByCategory.map((evade, index) => 1 - (1 - evade) *
    (1 - (index < 2 ? effectiveAttackDodge : effectiveSpellDodge)) * (1 - avoidAll) *
    (1 - (!hasTypeAvoidance && index % 2 === 1 ? avoidProjectile : 0)));
  const hitChance = 1 - selected(chanceToMiss, avoidAll) ** unlucky;
  const evadeForCrit = selected(evasionByCategory, 0) ** unlucky;
  const enemyCritChance = auraEnemyDb.flag('NeverCrit') ? 0 : auraEnemyDb.flag('AlwaysCrit') ? 1
    : clamp((db.override('enemyCritChance') ?? inputNumber('enemyCritChance', activeBossPreset?.critChance ?? upstreamSkill?.critChance ?? 5)) *
      Math.max(0, 1 + inputNumber('simEnemyCritChanceInc', 0) / 100) *
      (1 + (db.sum('INC', 'EnemyCritChance') + auraEnemyDb.sum('INC', 'CritChance')) / 100) * (1 - evadeForCrit), 0, 100) / 100;
  const enemyCritDamage = Math.max(0, (inputNumber('enemyCritDamage', activeBossPreset?.critDamageBonus ?? 30) +
    inputNumber('simEnemyCritMultiBonus', 0) + auraEnemyDb.sum('BASE', 'CritMultiplier')) *
    (isPoe1 ? 1 : (1 + auraEnemyDb.sum('INC', 'CritMultiplier', ModFlag.Hit) / 100) *
      auraEnemyDb.more('CritMultiplier', ModFlag.Hit))) / 100;
  const critExtraReductionBase = db.sum('BASE', [
    'ReduceCritExtraDamage',
    'CritExtraDamageReduction',
    'CritDamageReduction',
  ]);
  const critExtraTakenInc = db.sum('INC', ['CritExtraDamageTaken', 'EnemyCritExtraDamage']) - db.sum('INC', 'CritExtraDamageReduction');
  const critExtraTakenIncMult = Math.max(0, 1 + (critExtraTakenInc - critExtraReductionBase) / 100);
  const effectiveCritChance = critMode === 'Never' ? 0 : critMode === 'Always' ? Number(enemyCritChance > 0)
    : !isPoe1 && db.flag('EnemyUnluckyCrit') ? enemyCritChance ** 2 : enemyCritChance;
  const enemyCriticalMultiplier = 1 + enemyCritDamage *
    (db.flag(['NoCritExtraDamage', 'CritImmune']) ? 0 : critExtraTakenIncMult * db.more(['CritExtraDamageTaken', 'EnemyCritExtraDamage']));
  const unmitigatedDamage = incoming.map((hit, i) => hit * (enemyDamageMults[i] ?? 1));
  if (activePhysConversions && incoming[0]) {
    // Split the original Physical hit once. Only converted elemental damage gains
    // the monster conversion bonus, and it inherits both source and target modifiers.
    const totalPct = Object.values(activePhysConversions).reduce((sum, pct) => sum + (pct ?? 0), 0);
    const scale = 1 / Math.max(100, totalPct);
    unmitigatedDamage[0]! *= 1 - Math.min(totalPct, 100) / 100;
    for (const [i, type] of types.entries()) {
      if (type === 'Physical' || !activePhysConversions[type]) continue;
      const bonus = type === 'Chaos' ? 1 : poe1MonsterPhysConversionMult(level);
      unmitigatedDamage[i]! += incoming[0]! * activePhysConversions[type]! * scale * bonus * enemyDamageMult(i, 0);
    }
  }
  if (extraElemental > 0) {
    for (let i = 1; i <= 3; i++) {
      unmitigatedDamage[i]! += extraElemental * enemyDamageMult(i, 0);
    }
  }
  const enemyCritEffect = 1 + effectiveCritChance * (enemyCriticalMultiplier - 1);
  if (!isPoe1) db.setStat('EnemyCritEffect', enemyCritEffect);
  if (!isPoe1) {
    // Defence runs before the offence actor split. Overlay equipment gains on
    // the enemy bus without injecting a second copy into the later aura merge.
    const itemGains = db.entriesByPrefix('Enemy').filter(([name]) => name.includes('DamageGainAs'));
    if (itemGains.length || auraEnemyDb.entriesByPrefix('').some(([name]) => name.includes('DamageGainAs'))) {
      const gains = auraEnemyDb.createChild();
      const ctx = auraEnemyDb.getEvalContext();
      gains.setEvalContext({ ...ctx, actorConditions: { ...ctx.actorConditions, enemy: ctx.conditions } });
      for (const [, mods] of itemGains) {
        for (const mod of mods) gains.addMods(normalizeEnemyStat(mod, 'poe2'));
      }
      // CalcDefence.lua:2309 uses the original Physical hit for untyped gains.
      // Added damage never feeds another gain or inflates the raw EHP numerator.
      for (const [to, type] of types.entries()) {
        const stat = 'DamageGainAs' + type;
        for (const [from, source] of types.entries()) {
          if (!incoming[from]) continue;
          const pct = gains.sum('BASE', source === 'Physical' ? [source + stat, stat] : source + stat);
          if (pct > 0) unmitigatedDamage[to]! += incoming[from]! * pct / 100 * enemyDamageMult(to, from);
        }
      }
    }
  }
  const enemyHit = unmitigatedDamage.map(hit => hit * enemyCritEffect);
  if (!isPoe1) {
    for (const [i, type] of types.entries()) db.setStat(type + 'EnemyDamage', enemyHit[i]!);
  }
  const shifted = shiftDamage(enemyHit);
  let unblockedDamage: number[];
  if (nonCritTaken === 1 && critTaken === 1) {
    unblockedDamage = mitigate(shifted, 1);
  } else {
    const criticalDamage = taken(unmitigatedDamage.map(hit => hit * enemyCriticalMultiplier), 1);
    unblockedDamage = taken(unmitigatedDamage, 1).map((hit, i) =>
      hit * (1 - effectiveCritChance) * nonCritTaken +
      criticalDamage[i]! * effectiveCritChance * critTaken,
    );
  }
  const singleHit = unblockedDamage.map(hit => hit * guaranteedSuppress);
  const layers = shifted.map((hit, i) => hitLayers(i, hit, 1));
  const companionTaken = companionMultiplier(layers.reduce((sum, layer, i) =>
    sum + (shifted[i]! > 0 ? layer.damage : 0), 0));
  const displayOrder = [0, 3, 2, 1, 4] as const;
  // Solve each post-mitigation pool once. Split branches share these resources.
  const typeUsablePools = types.map((_, j) =>
    roundHit(solve(d => survives(types.map((__, k) => k === j ? d : 0), 1))));
  const dotPools = { Physical: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 };
  const byType = displayOrder.map((i): DefenceDamageTypeBreakdown => {
    const type = types[i];
    const layer = layers[i]!;
    // Armour and finite redirects depend on hit size, so replay the entire non-crit threshold.
    // Classify immunity from the unrounded solver replay before scaling/rounding thresholds.
    const enemyMult = enemyDamageMults[i] ?? 1;
    const solveMeta = maxHitSolves[i]!;
    const probeRaw = Math.max(1, solveMeta.rawMax);
    const probeShifted = shiftDamage(types.map((_, k) => (k === i ? probeRaw : 0)));
    const probeUsedPool = mitigate(probeShifted, guaranteedSuppress, true)
      .reduce((sum, d) => sum + d * nonCritTaken, 0);
    const isHitImmune =
      !Number.isFinite(maxHits[i]!) ||
      probeUsedPool <= 1e-9 ||
      (solveMeta.hitCeiling && probeUsedPool <= 1e-6);
    const rawAtMax = solveMeta.hitCeiling ? solveMeta.rawMax : maxHits[i]! * enemyMult;
    const shiftedAtMax = shiftDamage(types.map((_, k) => k === i ? rawAtMax : 0));
    const preCompanionAtMax = shiftedAtMax.reduce((sum, hit, k) =>
      sum + (hit <= 0 || (k === 4 && chaosImmune) ? 0 : hitLayers(k, hit, guaranteedSuppress, true).damage), 0);
    const companionAtMax = companionMultiplier(preCompanionAtMax);
    const mitigatedAtMax = mitigate(shiftedAtMax, guaranteedSuppress, true).map(d => d * nonCritTaken);
    const usedPool = isHitImmune ? 0 : mitigatedAtMax.reduce((sum, damage) => sum + damage, 0);
    const overallTakenMult = !isHitImmune && rawAtMax > 0 ? roundMult(usedPool / rawAtMax) : 0;
    const isSolverCapped =
      !isHitImmune &&
      (solveMeta.hitCeiling || !Number.isFinite(maxHits[i]!) || maxHits[i]! >= SOLVER_CEILING - 1 || overallTakenMult <= 0);
    const splits: MaxHitSplitRow[] = [];
    const shiftedOut: DefenceDamageTypeBreakdown['shiftedOut'] = [];
    for (const j of displayOrder) {
      const pct = conversion[i]![j]! * 100;
      if (pct <= 0) continue;
      const to = types[j];
      const incomingAtMax = shiftedAtMax[j]!;
      const takenAtMax = isHitImmune ? 0 : mitigatedAtMax[j]!;
      const layerAtMax = hitLayers(j, incomingAtMax, guaranteedSuppress, true);
      splits.push({
        toType: to, sharePct: roundPct(pct), usablePool: typeUsablePools[j]!,
        incomingAtMax: isHitImmune || isSolverCapped ? 0 : roundHit(incomingAtMax),
        takenAtMax: isHitImmune || isSolverCapped ? 0 : roundHit(takenAtMax),
        armourDrAtMaxPct: roundPct(layerAtMax.armourReduction * 100),
        totalDrAtMaxPct: roundPct(layerAtMax.totalDr * 100),
        takenMultAtMax: !isHitImmune && incomingAtMax > 0 ? roundMult(takenAtMax / incomingAtMax) : 0,
      });
      if (j === i) continue;
      const stats = shiftStats(type, to);
      if (layer.elemental && j === 4) stats.push('EleTakenAsChaos');
      if (i === 0 && j > 0 && j < 4) stats.push('PhysicalDamageTakenAsRandomElement');
      shiftedOut.push({ to, pct: roundPct(pct), sources: mitigationSources(db, stats, 'BASE') });
    }
    const multiplicativeFactors: DefenceMultiplicativeFactor[] = mitigationSources(db, layer.names, 'MORE')
      .map(({ source, sourceId, sourceLine, nodeId, value, stat }, index) => ({
        id: `more_${stat}_${index}`,
        source, sourceId, sourceLine,
        ...(nodeId != null ? { nodeId } : {}),
        ...(stat ? { stat } : {}),
        labelEn: 'Less / More Damage Taken',
        labelZh: '承受伤害额外修正',
        labelZhTw: '承受傷害額外修正',
        multiplier: 1 + value / 100,
        pctDelta: value,
      }));
    const factor = (id: string, multiplier: number, labelEn: string, labelZh: string, labelZhTw: string, source?: string) => {
      if (Math.abs(multiplier - 1) > 1e-6) multiplicativeFactors.push({
        id, labelEn, labelZh, labelZhTw, multiplier: roundMult(multiplier), pctDelta: roundPct((multiplier - 1) * 100),
        ...(source ? { source } : {}),
      });
    };
    factor('fortify', fortifyTakenMult, 'Fortification', '护体', '護體', 'Config: Fortification');
    factor('guard', layer.guardMultiplier, 'Immortal Call', '不朽怒嚎', '不朽怒嚎', 'Skill: Immortal Call');
    factor('wind_dancer', windDancerTaken, 'Wind Dancer', '风舞者', '風舞者', isPoe1 ? 'Keystone: Wind Dancer' : 'Skill: Wind Dancer');
    // Only guaranteed (100%) suppression enters single-hit mitigation; partial suppression
    // affects average EHP only and must not distort the single-hit factor product.
    if (guaranteedSuppress < 1) {
      factor('spell_suppression', guaranteedSuppress, 'Spell Suppression', '法术伤害压制', '法術傷害壓制', 'Config: Spell Suppression');
    }
    factor('ally_transfer', nearestAllyTakenMult, 'Ally Damage Transfer', '友军分摊承伤', '友軍分攤承傷', 'Config: Ally Damage Transfer');
    factor('companion_redirect', companionTaken, 'Companion Damage Transfer', '伙伴分摊承伤', '夥伴分攤承傷', 'Config: Companion Damage Transfer');
    const critBranchMult = nonCritTaken !== 1 || critTaken !== 1
      ? (shifted[i]! > 0 && layer.damage * companionTaken > 0
        ? unblockedDamage[i]! / (layer.damage * companionTaken)
        : (1 - effectiveCritChance) * nonCritTaken + effectiveCritChance * critTaken)
      : 1;
    if (critMode === 'Never') {
      factor('non_crit_branch_taken', nonCritTaken, 'Non-Crit Damage Taken', '非暴击承受伤害修正', '非暴擊承受傷害修正', 'Config: Non-Crit Damage Taken');
    } else {
      factor('crit_branch_taken', critBranchMult, 'Crit / Non-Crit Taken', '暴击 / 非暴击承伤修正', '暴擊 / 非暴擊承傷修正', 'Config: Crit / Non-Crit Taken');
    }

    // DoT ignores hit-only defences, including penetration, overwhelm, armour, Ward and Guard.
    const dotNames = [
      'DamageTaken', type + 'DamageTaken', 'DamageTakenOverTime', type + 'DamageTakenOverTime',
      'DotDamageTaken', type + 'DotDamageTaken',
      ...(layer.elemental ? ['ElementalDamageTaken', 'ElementalDamageTakenOverTime', 'ElementalDotDamageTaken'] : []),
    ];
    const dotMult = i === 4 && chaosImmune ? 0 : Math.max(0, 1 - layer.rawRes / 100) *
      (1 - layer.baseTypeDr / 100) * Math.max(0, 1 + db.sum('INC', dotNames) / 100) * db.more(dotNames);
    const dotBypass = dotBypassesEnergyShield ? 1 : dotCannotBypassEs ? 0 : baseEsBypass[i]!;
    const dotEsMult = !isPoe1 && i === 4 && !db.flag('ChaosNotDoubleESDamage') ? 2 : 1;
    const dotPoolSurvives = (amount: number) => {
      const typeMomPct = dotMomPctByType[i]!;
      if (eldritchBattery) {
        const manaEsSpent = Math.min(esProtectingMana, amount * (typeMomPct / 100) * (1 - dotBypass));
        const manaSpent = Math.min(defence.manaUnreserved, Math.max(0, amount * (typeMomPct / 100) - manaEsSpent));
        return amount - manaEsSpent - manaSpent <= lifePool + 1e-9;
      }
      const esAbsorbed = Math.min(esProtectingLife / dotEsMult, amount * (1 - dotBypass));
      const toLifeAndMana = amount - esAbsorbed;
      const manaSpent = Math.min(defence.manaUnreserved, toLifeAndMana * (typeMomPct / 100));
      return toLifeAndMana - manaSpent <= lifePool + 1e-9;
    };
    const dotPool = solve(dotPoolSurvives);
    dotPools[type] = roundHit(dotPool);
    // Actual amounts include any separate crit/non-crit rolls and finite companion capacity.
    // A missing component uses unit damage at the reference armour DR, never added to the hit.
    const mult = shifted[i]! > 0
      ? singleHit[i]! / shifted[i]!
      : layer.damage * companionTaken * guaranteedSuppress * critBranchMult;
    const more = multiplicativeFactors.reduce((value, factor) => value * factor.multiplier, 1);
    const hasPenInput = hasInput('enemy' + type + 'Pen');
    const presetPen = type !== 'Physical' && activeBossPreset?.penetration?.[type] === layer.penetration;
    const penSource = presetPen || (upstreamSkill && !hasPenInput) ? 'preset' : hasPenInput ? 'custom' : 'boss_tier';
    const penPresetId = penSource === 'preset' ? activeBossPreset?.id ?? upstreamSkill?.presetId : undefined;
    return {
      formulaSteps: [
        { id: 'raw', label: 'Raw Incoming', labelZh: '原始伤害', labelZhTw: '原始傷害', value: String(roundHit(enemyHit[i]!)) },
        { id: 'shift', label: 'After Shift', labelZh: '转移后', labelZhTw: '轉移後', op: '→', value: String(roundHit(shifted[i]!)) },
        { id: 'resist', label: 'After Resist', labelZh: '抗性倍率', labelZhTw: '抗性倍率', op: '×',
          value: String(i === 4 && chaosImmune ? 0 : roundMult(Math.max(0, 1 - layer.effectiveResist / 100))) },
        { id: 'dr', label: 'After Armour/DR', labelZh: '护甲与减伤倍率', labelZhTw: '護甲與減傷倍率', op: '×', value: String(roundMult(1 - layer.totalDr)) },
        { id: 'additive', label: 'Additive Taken', labelZh: '承伤加算倍率', labelZhTw: '承傷加算倍率', op: '×', value: String(roundMult(Math.max(0, 1 + layer.additive / 100))) },
        { id: 'more', label: 'Multiplicative', labelZh: '承伤乘算倍率', labelZhTw: '承傷乘算倍率', op: '×', value: String(roundMult(more)) },
        { id: 'taken', label: 'Final Taken', labelZh: '最终承伤', labelZhTw: '最終承傷', op: '=', value: String(roundHit(singleHit[i]!)) },
        { id: 'total', label: 'Total Mult', labelZh: '总倍率', labelZhTw: '總倍率', value: String(roundMult(mult)) },
      ],
      damageType: type, incomingRaw: roundHit(enemyHit[i]!), afterShift: roundHit(shifted[i]!), shiftedOut,
      rawResistPct: layer.rawRes, enemyPenPct: layer.penetration, effectiveResistPct: layer.effectiveResist,
      ...(layer.penetration > 0 && {
        enemyPenSource: penSource,
        ...(penPresetId && { enemyPenPresetId: penPresetId }),
      }),
      appliedArmour: Math.round(layer.appliedArmour), appliedArmourPct: roundPct(appliedArmourPctByType[i]!),
      armourDrPct: roundPct(layer.armourReduction * 100), uncappedDrPct: roundPct(layer.armourReduction * 100 + layer.rawTypeDr),
      ...(maxDr !== 90 && { drCapPct: roundPct(maxDr) }),
      additionalDrPct: roundPct(layer.baseTypeDr), additionalDrSources: mitigationSources(db, layer.drStats, 'BASE'),
      enemyOverwhelmPct: layer.overwhelm * 100, totalDrPct: roundPct(layer.totalDr * 100),
      additiveTakenIncPct: roundPct(layer.additive), additiveTakenSources: mitigationSources(db, layer.names, 'INC'),
      multiplicativeFactors, totalTakenMult: roundMult(mult), finalTaken: roundHit(singleHit[i]!),
      effectiveMaxHitTaken: critMode === 'Always' && effectiveCritChance > 0
        ? solveMaxHitWithMeta(i, critTaken, enemyCriticalMultiplier).value : maxHits[i]!,
      maxHitTaken: maxHits[i]!, dotTakenMult: roundMult(dotMult),
      maxHitBreakdown: {
        usedPool: roundHit(usedPool), overallTakenMult,
        enemyDamageMult: roundMult(enemyMult),
        ...(isHitImmune ? { immune: true } : {}),
        ...(isSolverCapped ? { solverCapped: true } : {}),
        ...(companionAtMax < 1 - 1e-6 ? { companionRedirectPct: roundPct((1 - companionAtMax) * 100) } : {}),
        splits,
      },
      dotEhp: Math.round(Math.min(1e9, dotPool / Math.max(1e-6, dotMult))),
    };
  });
  const explicitPhys = rawConfig.enemyPhysicalDamage;
  if (typeof explicitPhys === 'number' && Number.isFinite(explicitPhys) && explicitPhys > 0) {
    const clampedPhys = clamp(explicitPhys, 0, 1e12);
    defence.physDamageReduction = shifted[0]! > 0 ? byType[0]!.totalDrPct
      : roundPct(hitLayers(0, clampedPhys, 1).totalDr * 100);
  }
  const differs = (key: string, placeholder: number) => hasInput(key) && inputNumber(key, 0) !== placeholder;
  const isCustomHit = upstreamSkill
    ? types.some(type => differs('enemy' + type + 'Damage', upstreamSkill.placeholderDamage[type]) ||
        (type !== 'Physical' && differs('enemy' + type + 'Pen', upstreamSkill.placeholderPenetration[type]))) ||
      differs('enemyPhysicalOverwhelm', upstreamSkill.placeholderPenetration.PhysicalOverwhelm)
    : !rolled && (category !== 'Average' || ENEMY_HIT_RAW_INPUT_KEYS.some(key =>
        key !== 'enemyDamageType' && rawConfig[key] !== undefined));
  const presetId = upstreamSkill ? upstreamSkill.presetId ?? ''
    : typeof rawConfig.bossSkillPreset === 'string' && rawConfig.bossSkillPreset
      ? rawConfig.bossSkillPreset : isCustomHit ? 'custom' : 'default';
  const totalIncomingRaw = roundHit(byType.reduce((sum, row) => sum + row.incomingRaw, 0));
  const totalMitigatedDamage = roundHit(byType.reduce((sum, row) => sum + row.finalTaken, 0));
  const hitCount = clamp(Math.trunc(inputNumber('enemyHitCount', 1)), 1, 20);
  const defaultInterval = upstreamSkill ? inputNumber('enemySpeed', upstreamSkill.speedMs) / 1000
    : activeBossPreset?.hitIntervalSec ?? 1;
  const hitIntervalSec = clamp(inputNumber('enemyHitIntervalSec', defaultInterval), 0, 1e6);
  const includeInterHitRecovery = rawConfig.enemyHitIncludeRecovery === true;
  const multiHitSteps: MultiHitSimulationStep[] = [];
  let state = { ...initialPools };
  let lastWardBreak = 0;
  for (let hitIndex = 1; hitIndex <= hitCount; hitIndex++) {
    if (hitIndex > 1 && includeInterHitRecovery) {
      const recover = (remaining: number, maximum: number, regen: number) =>
        Math.min(maximum, remaining + Math.max(0, regen) * hitIntervalSec);
      state.lifeRemaining = recover(state.lifeRemaining, initialPools.lifeRemaining, defence.netLifeRegen!);
      state.esRemaining = recover(state.esRemaining, initialPools.esRemaining, defence.netEsRegen!);
      state.manaRemaining = recover(state.manaRemaining, initialPools.manaRemaining, netManaRegen);
      if (!isPoe1 && wardPool > 0) {
        state.wardRemaining = clamp(state.wardRemaining + (defence.netWardRegen ?? 0) * hitIntervalSec, 0, wardPool);
      }
    }
    if (isPoe1 && lastWardBreak && (hitIndex - lastWardBreak) * hitIntervalSec >= 4) {
      state.wardRemaining = wardPool;
      lastWardBreak = 0;
    }
    const next = depletePools(singleHit, 1, true, state);
    if (isPoe1 && state.wardRemaining > 0 && !next.wardRemaining) lastWardBreak = hitIndex;
    multiHitSteps.push({
      hitIndex, incomingRaw: totalIncomingRaw, damageTaken: totalMitigatedDamage,
      nightguardReservedOnHit: state.nightguardRemaining - next.nightguardRemaining,
      wardRemaining: next.wardRemaining, guardRemaining: next.guardRemaining, esRemaining: next.esRemaining,
      manaRemaining: next.manaRemaining, lifeRemaining: next.lifeRemaining, survived: next.lifeRemaining > 0,
    });
    state = next;
    if (state.lifeRemaining <= 0) break;
  }
  const { wardRemaining, guardRemaining, esRemaining, manaRemaining, lifeRemaining } = state;
  const pools: DefenceHitSimulationSummary['pools'] = {
    nightguardBefore: nightguardUnreserved, nightguardRemaining: state.nightguardRemaining,
    wardBefore: wardPool, wardRemaining, guardBefore: guardPool, guardRemaining,
    esBefore: esRecoveryCap, esRemaining, manaBefore: defence.manaUnreserved, manaRemaining,
    lifeBefore: lifePool, lifeRemaining, lifeRemainingPct: lifePool > 0 ? lifeRemaining / lifePool * 100 : 0,
  };
  // Report the same single hit as totalMitigatedDamage, even when the burst ends several hits later.
  const firstHit = multiHitSteps[0]!;
  const activeBuffers: DefenceActiveBufferItem[] = [];
  if (guardPool > 0) {
    const configuredGuards = {
      MoltenShell: { en: 'Molten Shell', zh: '熔岩护盾', zhTw: '熔岩護盾' },
      ArcaneCloak: { en: 'Arcane Cloak', zh: '奥术斗篷', zhTw: '秘能披風' },
      Steelskin: { en: 'Steelskin', zh: '钢铁之肤', zhTw: '鋼筋鐵骨' },
    };
    const name = isPoe1 && cfg.activeGuardSkill && cfg.activeGuardSkill !== 'None'
      ? configuredGuards[cfg.activeGuardSkill] : guardDefinition?.name;
    const source = poe2Guard?.sources.find(s => s.value === poe2Guard.rawMaxSource)?.source;
    activeBuffers.push({
      id: 'guard', kind: 'guard', stacking: 'buffer',
      labelEn: name?.en ?? 'Guard', labelZh: name?.zh ?? '护卫', labelZhTw: name?.zhTw ?? '防衛',
      value: roundPct(guardRate * 100) + '% · ' + formatPool(guardPool),
      sources: [{ source: source ?? 'Skill: ' + (name?.en ?? 'Guard'), type: 'BASE', value: guardPool }],
      ...absorbedImpact(guardPool - firstHit.guardRemaining),
    });
  }
  if (frostShieldPool > 0 && frostShieldRate > 0) {
    activeBuffers.push({
      id: 'frost_shield', kind: 'ally_transfer', stacking: 'buffer',
      labelEn: 'Frost Shield', labelZh: '冰霜护盾', labelZhTw: '寒霜護盾',
      value: roundPct(frostShieldRate * 100) + '% · ' + formatPool(frostShieldPool),
      ...absorbedImpact(Math.min(frostShieldPool, singleHit.reduce((sum, hit) => sum + hit, 0) * frostShieldRate)),
    });
  }
  if (maxMomPct > 0) {
    const spent = defence.manaUnreserved - firstHit.manaRemaining +
      (eldritchBattery ? esProtectingMana - firstHit.esRemaining : 0);
    const uniformMom = momPctByType.every((v) => v === momPctByType[0]);
    let momRateSummary: string;
    if (uniformMom) {
      momRateSummary = roundPct(momPctByType[0]!) + '%';
    } else {
      const allHitMomPct = Math.min(100, momPct + hitOnlyMomPct);
      const eleUniform =
        momPctByType[1] === momPctByType[2] && momPctByType[2] === momPctByType[3];
      const parts: string[] = [];
      if (allHitMomPct > 0 && momPctByType[0] === allHitMomPct && momPctByType[4] === allHitMomPct && eleUniform) {
        parts.push(`All ${roundPct(allHitMomPct)}%`);
        if (momPctByType[1]! !== allHitMomPct) parts.push(`Ele ${roundPct(momPctByType[1]!)}%`);
      } else if (eleUniform && momPctByType[0] === 0 && momPctByType[4] === 0 && momPctByType[1]! > 0) {
        parts.push(`Ele ${roundPct(momPctByType[1]!)}%`);
      } else {
        const shortNameMap: Record<DefenceDamageType, string> = {
          Physical: 'Phys',
          Fire: 'Fire',
          Cold: 'Cold',
          Lightning: 'Light',
          Chaos: 'Chaos',
        };
        if (allHitMomPct > 0) parts.push(`All ${roundPct(allHitMomPct)}%`);
        for (let i = 0; i < types.length; i++) {
          if (momPctByType[i]! > 0 && momPctByType[i]! !== allHitMomPct) {
            parts.push(`${shortNameMap[types[i]!]} ${roundPct(momPctByType[i]!)}%`);
          }
        }
      }
      momRateSummary = parts.join(' / ');
    }
    activeBuffers.push({
      id: 'mom', kind: 'mom', stacking: 'additive_capped',
      labelEn: uniformMom ? 'Mana before Life' : 'Mana before Life (By Type)',
      labelZh: uniformMom ? '魔力优先承伤' : '魔力优先承伤（分伤害类型）',
      labelZhTw: uniformMom ? '魔力優先承傷' : '魔力優先承傷（分傷害類型）',
      value: momRateSummary + ' · ' + formatPool(manaPool) + (eldritchBattery ? ' (+ ES)' : ''),
      sources: mitigationSources(db, [
        'DamageTakenFromManaBeforeLife',
        'HitDamageTakenFromManaBeforeLife',
        'ElementalDamageTakenFromManaBeforeLife',
        'ElementalHitDamageTakenFromManaBeforeLife',
        'PhysicalDamageTakenFromManaBeforeLife',
        'PhysicalHitDamageTakenFromManaBeforeLife',
        'FireDamageTakenFromManaBeforeLife',
        'FireHitDamageTakenFromManaBeforeLife',
        'ColdDamageTakenFromManaBeforeLife',
        'ColdHitDamageTakenFromManaBeforeLife',
        'LightningDamageTakenFromManaBeforeLife',
        'LightningHitDamageTakenFromManaBeforeLife',
        'ChaosDamageTakenFromManaBeforeLife',
        'ChaosHitDamageTakenFromManaBeforeLife',
      ], 'BASE'),
      ...absorbedImpact(spent),
    });
  }
  if (lifeLossMult < 1 || lowLifeLossMult < 1) {
    const parts: string[] = [];
    const delayed: string[] = [];
    if (lifeLossMult < 1) parts.push(roundPct((1 - lifeLossMult) * 100) + '%');
    if (delayedLifeLossPct > 0) delayed.push(roundPct(delayedLifeLossPct) + '%');
    if (lowLifeLossMult < 1) {
      parts.push('≤50% → ' + roundPct((1 - lowLifeLossMult) * 100) + '%');
      const lowDelayed = (1 - lowLifeLossMult) * db.sum('BASE', 'LifeLossBelowHalfLost');
      if (lowDelayed > 0) delayed.push('≤50% → ' + roundPct(lowDelayed) + '%');
    }
    const loss = delayed.join(' · ');
    activeBuffers.push({
      id: 'prevented_life_loss', kind: 'prevented_life_loss', stacking: 'buffer',
      labelEn: 'Prevented Life Loss', labelZh: '防止生命损失', labelZhTw: '防止生命損失',
      value: parts.join(' · '),
      ...(loss && { hitImpactEn: 'Lost over 4s · ' + loss, hitImpactZh: '4 秒内损失 · ' + loss, hitImpactZhTw: '4 秒內損失 · ' + loss }),
      sources: mitigationSources(db, ['LifeLossPrevented', 'LifeLossFromHitsPreventedPct',
        'ProgenesisDamagePreventedPct', 'LifeLossBelowHalfPrevented'], 'BASE'),
    });
  }
  if (lifeRecoup > 0 || manaRecoup > 0 || defence.esRecoupPct > 0) {
    const resources = ([
      [lifeRecoup, 'Life', '生命', '生命', defence.lifeRecoupDurationSec],
      [manaRecoup, 'Mana', '魔力', '魔力', defence.manaRecoupDurationSec],
      [defence.esRecoupPct, 'ES', '能量护盾', '能量護盾', defence.esRecoupDurationSec],
    ] as const).filter(([pct]) => pct > 0);
    const amounts = resources.map(([pct]) => formatPool(totalMitigatedDamage * pct * recoupAmount / 100));
    const sharedDuration = resources[0]![4];
    const sameDuration = resources.every(resource => resource[4] === sharedDuration);
    const impactEn = sameDuration
      ? `${amounts.join(' / ')} over ${sharedDuration}s`
      : resources.map((resource, i) => `${amounts[i]} over ${resource[4]}s`).join(' / ');
    const impactZh = (recovery: string) => sameDuration
      ? `${sharedDuration} ${recovery} ${amounts.join(' / ')}`
      : resources.map((resource, i) => `${resource[4]} ${recovery} ${amounts[i]}`).join(' / ');
    activeBuffers.push({
      id: 'recoup', kind: 'recoup', stacking: 'additive_signed',
      labelEn: 'Recoup · ' + resources.map(r => r[1]).join(' / '),
      labelZh: '吸纳补偿 · ' + resources.map(r => r[2]).join(' / '),
      labelZhTw: '吸納補償 · ' + resources.map(r => r[3]).join(' / '),
      value: resources.map(([pct]) => roundPct(pct * recoupAmount) + '%').join(' / '),
      hitImpactEn: 'Recover ' + impactEn,
      hitImpactZh: impactZh('秒内恢复'), hitImpactZhTw: impactZh('秒內恢復'),
      sources: mitigationSources(db, ['LifeRecoup', 'DamageRecoupedAsLife', 'ManaRecoup', 'DamageRecoupedAsMana',
        'EnergyShieldRecoup', 'DamageRecoupedAsEnergyShield'], 'BASE'),
    });
  }
  const changedBypass = displayOrder.filter(i => i === 4
    ? !chaosImmune && (isPoe1 ? defence.energyShield > 0 && esBypass[i]! < 1 : esBypass[i]! > 0)
    : esBypass[i]! > 0 && !(eldritchBattery && db.flag('AllDamageBypassEs')));
  if (changedBypass.length) {
    const uniform = changedBypass.length >= 4 && changedBypass.every(i => esBypass[i] === esBypass[0]);
    const bypassTypes = (names: readonly string[], nonChaos: string, all: string) => uniform
      ? changedBypass.length === 5 ? all : nonChaos
      : changedBypass.map(i => names[i]).join(' / ');
    activeBuffers.push({
      id: 'es_bypass', kind: 'es_bypass', stacking: 'buffer',
      labelEn: 'ES Bypass · ' + bypassTypes(types, 'Non-Chaos', 'All'),
      labelZh: '绕过能量护盾 · ' + bypassTypes(['物理', '闪电', '冰霜', '火焰', '混沌'], '非混沌', '全部'),
      labelZhTw: '穿透能量護盾 · ' + bypassTypes(['物理', '閃電', '冰冷', '火焰', '混沌'], '非混沌', '全部'),
      value: (uniform ? [0] : changedBypass).map(i => roundPct(esBypass[i]! * 100) + '%').join(' / '),
    });
  }
  if (wardPool > 0) activeBuffers.push({
    id: 'ward', kind: 'ward', stacking: 'buffer', labelEn: 'Ward', labelZh: '结界', labelZhTw: '結界',
    value: formatPool(wardPool), sources: mitigationSources(db, ['Ward'], 'BASE'),
  });
  if (nightguardAbsorbsDamage && nightguardUnreserved > 0) activeBuffers.push({
    id: 'nightguard', kind: 'nightguard', stacking: 'buffer', labelEn: 'Nightguard', labelZh: '夜卫', labelZhTw: '夜衛',
    value: formatPool(nightguardUnreserved), ...absorbedImpact(firstHit.nightguardReservedOnHit ?? 0),
  });
  if (nearestAllyTakenMult < 1 || companionTaken < 1) activeBuffers.push({
    id: 'ally_transfer', kind: 'ally_transfer', stacking: 'multiplicative',
    labelEn: 'Ally Damage Transfer', labelZh: '友军分摊承伤', labelZhTw: '友軍分攤承傷',
    value: roundPct((1 - nearestAllyTakenMult * companionTaken) * 100) + '%',
  });
  defence.mitigationBreakdown = {
    activeBuffers,
    category, isCustomHit, presetId, enemyCritEffect: roundMult(enemyCritEffect),
    byType, totalIncomingRaw, totalMitigatedDamage,
    overallMitigationPct: totalIncomingRaw > 0 ? roundPct((1 - totalMitigatedDamage / totalIncomingRaw) * 100) : 0,
    rollMode, critMode, hitCount, hitIntervalSec, includeInterHitRecovery, multiHitSteps,
    pools, survivesSingleHit: multiHitSteps[0]!.survived,
    survivesAllHits: multiHitSteps.every(step => step.survived),
    hitsSurvived: multiHitSteps.filter(step => step.survived).length,
    ...(!isDotSkill && {
      avoidanceSummary: {
        cannotBeBlocked, cannotBeDodged, cannotBeEvaded, cannotBeSuppressed,
        evadePct: roundHit(selected(evasionByCategory, 0) * 100),
        dodgePct: roundHit(((1 - spellShare) * effectiveAttackDodge + spellShare * effectiveSpellDodge) * 100),
        blockPct: roundHit(blockChanceForHit * 100), suppressPct: roundHit(suppressionChanceForHit * 100), deflectPct: deflectChance,
      },
      enemyMissChancePct: roundHit((1 - hitChance * (blockDamage === 0 ? 1 - blockChanceForHit : 1)) * 100),
    }),
    weakestMaxHitType: byType.reduce((a, b) => a.maxHitTaken <= b.maxHitTaken ? a : b).damageType,
  };

  if (!isPoe1) {
    // Compare the actual hit after damage shifts with its mitigated components.
    // Recoup pays out over time and never increases the single-hit survival pool.
    const prevented = shifted.map((hit, i) => Math.max(0, hit - unblockedDamage[i]!));
    for (const pool of ['Life', 'Mana', 'EnergyShield']) {
      let total = 0;
      const stat = `DamagePrevented${pool}Recoup`;
      for (const [i, type] of types.entries()) {
        const elemental = type !== 'Physical' && type !== 'Chaos';
        const pct = db.sum('BASE', elemental ? [type + stat, 'Elemental' + stat] : type + stat);
        const recovery = prevented[i]! * (pct / 100) * recoupAmount;
        db.setStat(type + stat + 'Pct', pct);
        db.setStat(type + stat + 'PerHit', recovery);
        total += recovery;
      }
      db.setStat(stat + 'PerHit', total);
    }
    // CalcDefence.lua uses the mitigated hit before block/deflect averaging.
    // Data.lua reads monster constants (100 / 100 and 33 / 100), and adds
    // a separate 25% of the physical component to the effective stun hit.
    const totalTakenHit = unblockedDamage.reduce((sum, hit) => sum + hit, 0);
    const physicalStunMult = 100 / 100;
    const meleeStunMult = 33 / 100;
    const effectiveEnemyDamage = (totalTakenHit + unblockedDamage[0]! * 0.25) * physicalStunMult *
      (category === 'Average' ? 1 : (1 + 3 * meleeStunMult) / 4);
    const immune = db.flag(['StunImmune', 'CannotBeStunned', 'CannotBeLightStunned']);
    const avoid = immune ? 100 : clamp(db.sum('BASE', 'AvoidStun'), 0, 100);
    const protectedByEs = defence.energyShield > totalTakenHit && !db.flag('EnergyShieldProtectsMana');
    const stunAvoidChance = protectedByEs ? 50 + avoid / 2 : avoid;
    defence.stunAvoidChance = stunAvoidChance;
    defence.selfStunChance = computePoe2SelfStunChance(effectiveEnemyDamage, defence.stunThreshold!, stunAvoidChance);
    db.setStat('StunAvoidChance', stunAvoidChance);
    db.setStat('SelfStunChance', defence.selfStunChance);
  }
  const damage = unblockedDamage.map((hit, index) => hit * blockMultiplier * suppressionMultiplier * deflectionMultiplier *
    (1 - (hasTypeAvoidance ? Math.min(0.75, avoidByType[index]! + avoidProjectile * projectileShare) ** unlucky : 0)));
  const recoverOnHit = !rawConfig.DisableEHPGainOnBlock &&
    (!isPoe1 || Math.floor(depletePools(singleHit, 1).lifeRemaining) > 0);
  // EHP counts events after evasion and dodge. Include the expected wait
  // through misses in the amount regenerated between events.
  const regenWindow = includeInterHitRecovery && hitChance > 0 ? hitIntervalSec / hitChance : 0;
  const recoveryOn = (stat: string, maximumPool: number) => {
    const flat = db.sum('BASE', stat);
    if (!isPoe1) return flat;
    // PoB's PercentStat rounds each modifier up before CalcDefence sums them.
    return db.calcStat(stat + 'Percent').sources.reduce((sum, mod) =>
      mod.type === 'BASE' && typeof mod.value === 'number' ? sum + Math.ceil(maximumPool * mod.value / 100) : sum, flat);
  };
  const lifeGain = Math.max(0, defence.netLifeRegen!) * regenWindow + (recoverOnHit && !db.flag(['CannotRecoverLifeOutsideLeech', 'CannotGainLife'])
    ? recoveryOn('LifeOnBlock', defence.life) * blockChanceForHit +
      recoveryOn('LifeOnSuppress', defence.life) * suppressionChanceForHit : 0);
  const manaGain = Math.max(0, netManaRegen) * regenWindow + (recoverOnHit
    ? recoveryOn('ManaOnBlock', defence.mana) * blockChanceForHit +
      (isPoe1 ? recoveryOn('ManaOnSuppress', defence.mana) * suppressionChanceForHit : 0) : 0);
  const esFromArmour = armour * db.sum('BASE', 'EsRecoverOnBlockPctArmour') / 100;
  const shieldGain = Math.max(0, defence.netEsRegen!) * regenWindow + (recoverOnHit ? (recoveryOn('EnergyShieldOnBlock', defence.energyShield) +
    (isPoe1 ? Math.ceil(esFromArmour) : esFromArmour) +
    db.sum('BASE', ['EnergyShieldOnSpellBlock', 'EsRecoverOnSpellBlock']) * spellShare) * blockChanceForHit +
    recoveryOn('EnergyShieldOnSuppress', defence.energyShield) * suppressionChanceForHit : 0);
  const wardDelta = !isPoe1 && wardBypass === 0 && wardPool > 0 ? (defence.netWardRegen ?? 0) * regenWindow : 0;
  const missingLifeGain = recoverOnHit ? db.sum('BASE', 'MissingLifeBeforeEnemyHit') / 100 : 0;
  const missingManaGain = recoverOnHit ? db.sum('BASE', 'MissingManaBeforeEnemyHit') / 100 : 0;
  const hasHitRecovery = Boolean(lifeGain || manaGain || shieldGain || wardDelta || missingLifeGain || missingManaGain);
  const averagedDamage = damage;
  const poe1RecoveryHits = (): number => {
    const maxIterations = 50;
    const maxDamage = 100_000_000;
    const hasAnyRecoup = lifeRecoup > 0 || manaRecoup > 0 || (defence.esRecoupPct ?? 0) > 0;
    const speedUp = hasHitRecovery || hasAnyRecoup || lifeLossMult < 1 || lowLifeLossMult < 1 ? 4 : 8;
    const damagePerHit = damage.reduce((sum, hit) => sum + hit, 0);
    let iterations = 0;

    const countHits = (cycles: number): number => {
      const damagePerCycle = damagePerHit * cycles;
      const activeWard = cycles === 1 || persistentWard ? wardPool : 0;
      if (persistentWard && damagePerCycle < activeWard && wardBypass === 0) return Infinity;
      let wardChance = activeWard > 0 ? 1 : 0;
      let pools = { ...initialPools };
      let hits = 0;
      let step = 1;
      let probed = false;
      while (pools.lifeRemaining > 0 && iterations < maxIterations) {
        iterations++;
        if (cycles > 1 || step > 1) {
          const gainMult = cycles * step;
          if (cycles === 1 && missingLifeGain !== 0) {
            pools.lifeRemaining += Math.max(0, defence.lifeUnreserved - pools.lifeRemaining) * missingLifeGain * (gainMult - 1);
          }
          if (cycles === 1 && missingManaGain !== 0) {
            pools.manaRemaining += Math.max(0, defence.manaUnreserved - pools.manaRemaining) * missingManaGain * (gainMult - 1);
          }
          pools.lifeRemaining = Math.min(lifePool * gainMult, pools.lifeRemaining + lifeGain * (gainMult - 1));
          pools.manaRemaining = Math.min(defence.manaUnreserved * gainMult, pools.manaRemaining + manaGain * (gainMult - 1));
          pools.esRemaining = Math.min(esRecoveryCap * gainMult, pools.esRemaining + shieldGain * (gainMult - 1));
        }
        // PoB's recursive probe carries flat gains. Missing-pool recovery is
        // evaluated by the outer simulation against the unreserved pools.
        if (cycles === 1 && missingLifeGain !== 0) {
          pools.lifeRemaining = Math.min(lifePool, pools.lifeRemaining +
            Math.max(0, defence.lifeUnreserved - pools.lifeRemaining) * missingLifeGain);
        }
        if (cycles === 1 && missingManaGain !== 0) {
          pools.manaRemaining = Math.min(defence.manaUnreserved, pools.manaRemaining +
            Math.max(0, defence.manaUnreserved - pools.manaRemaining) * missingManaGain);
        }
        const wardAbsorb = Math.min(damagePerCycle * step * (1 - wardBypass), activeWard);
        const result = depletePools(damage.map(hit => hit * cycles * step), 1, false,
          { ...pools, wardRemaining: wardAbsorb * wardChance }, averageEsBypass);
        if (wardAbsorb > 0) wardChance *= wardAvoidBreakChance;
        if (Math.floor(result.lifeRemaining) <= 0) {
          const overkill = cycles === 1 ? Math.ceil(Math.max(0,
            result.lifeDamage - recoverableLifeAsDamage(pools.lifeRemaining))) / damagePerCycle : 0;
          hits += 1 - overkill;
          break;
        }
        if (damagePerCycle >= maxDamage) return Infinity;
        pools = {
          ...pools,
          guardRemaining: result.guardRemaining,
          frostShieldRemaining: Math.floor(result.frostShieldRemaining),
          minionRemaining: Math.floor(result.minionRemaining),
          lifeRemaining: Math.min(lifePool, Math.floor(result.lifeRemaining) + lifeGain),
          manaRemaining: Math.min(defence.manaUnreserved, Math.floor(result.manaRemaining) + manaGain),
          esRemaining: Math.min(esRecoveryCap, Math.floor(result.esRemaining) + shieldGain),
        };
        step = 1;
        if (!probed && (persistentWard || wardChance <= 0.01) && iterations < maxIterations) {
          const probeHits = countHits(cycles * speedUp);
          if (!Number.isFinite(probeHits)) return Infinity;
          step = Math.max((probeHits - 1) * speedUp - 1, 1);
          probed = true;
        }
        hits += step;
      }
      return damagePerCycle * hits >= maxDamage ? Infinity : Math.max(hits, 0);
    };

    return countHits(1);
  };
  const noNightguardHits = (): number => hasHitRecovery || (!isPoe1 && wardPool > 0) || (wardPool > 0 && wardAvoidBreakChance > 0 && wardAvoidBreakChance < 1)
    ? recoveryHits(averagedDamage, 1, false)
    : solve(hits => survives(averagedDamage, hits, false, averageEsBypass));
  type HitOutcome = { probability: number; damage: number[]; poolDamage?: number[] };
  const nightguardHitOutcomes = (): HitOutcome[] => {
    // Keep each damaging outcome whole until after the reservation threshold.
    // In particular, full block/avoidance changes frequency, never hit size.
    let outcomes: HitOutcome[] = [
      { probability: 1 - effectiveCritChance, damage: taken(unmitigatedDamage, 1).map(hit => hit * nonCritTaken) },
      { probability: effectiveCritChance, damage: taken(unmitigatedDamage.map(hit => hit * enemyCriticalMultiplier), 1)
        .map(hit => hit * critTaken) },
    ].filter(outcome => outcome.probability > 0);
    const split = (chance: number, ratio: number, typeIndex?: number) => {
      if (chance <= 0) return;
      outcomes = outcomes.flatMap(outcome => [
        { probability: outcome.probability * (1 - chance), damage: outcome.damage },
        { probability: outcome.probability * chance,
          damage: outcome.damage.map((hit, i) => typeIndex === undefined || i === typeIndex ? hit * ratio : hit) },
      ]).filter(outcome => outcome.probability > 0);
    };
    split(blockChanceForHit, blockDamage);
    split(suppressionChanceForHit, 1 - suppressionEffect);
    split(deflectChance / 100, 1 - deflectEffect / 100);
    if (hasTypeAvoidance) {
      types.forEach((_, i) => split(Math.min(0.75, avoidByType[i]! + avoidProjectile * projectileShare) ** unlucky, 0, i));
    }
    const distinct = new Map<string, HitOutcome>();
    for (const outcome of outcomes) {
      const key = outcome.damage.join(',');
      const existing = distinct.get(key);
      if (existing) existing.probability += outcome.probability;
      else distinct.set(key, { ...outcome });
    }
    return [...distinct.values()];
  };
  const recoveryHits = (
    damage: number[] = averagedDamage,
    incomingHitsPerStep = 1,
    allowNightguard = nightguardAbsorbsDamage,
    outcomes?: HitOutcome[],
  ): number => {
    const damagePerHit = damage.reduce((sum, hit) => sum + hit, 0);
    // The number of incoming hits until a damaging event is geometric. Sum the
    // missing-pool recovery over that distribution instead of raising a possibly
    // negative retention multiplier to a fractional expected number of hits.
    const missingRecovery = (gain: number) => incomingHitsPerStep === 1 ? gain
      : clamp(gain, 0, 1) * incomingHitsPerStep / (1 + (incomingHitsPerStep - 1) * clamp(gain, 0, 1));
    const stepMissingLifeGain = missingRecovery(missingLifeGain);
    const stepMissingManaGain = missingRecovery(missingManaGain);
    const maxMana = defence.manaUnreserved;
    const maxEs = defence.energyShield;
    let remainingLife = lifePool;
    let remainingMana = maxMana;
    let remainingEs = maxEs;
    let remainingGuard = guardPool;
    let remainingRunicWard = isPoe1 ? 0 : wardPool;
    let remainingDarkness = legacyDarknessAbsorbPool;
    let remainingNightguard = allowNightguard ? nightguardUnreserved : 0;
    let nightguardStates = new Map([[remainingNightguard, 1]]);
    let everReservedNightguard = false;
    let outcomeWork = 0;
    let wardActiveChance = 1;
    let hits = 0;
    let creditedSteps = 0;
    const evalOutcomeOnPools = (hitVec: number[]) => {
      const total = hitVec.reduce((sum, hit) => sum + hit, 0);
      const rawWard = isPoe1 ? Math.min(total * (1 - wardBypass), wardPool) : 0;
      const afterWard = Math.max(0, total - rawWard * wardActiveChance);
      const guardLoss = Math.min(remainingGuard, afterWard * guardRate);
      const darknessLoss = Math.min(remainingDarkness, afterWard - guardLoss);
      const postShield = afterWard - guardLoss - darknessLoss;
      if (!isPoe1 && wardBypass === 0 && wardPool > 0) {
        const perType = types.map((_, i) => (total > 0 ? (hitVec[i]! / total) * postShield : 0));
        const rw = depletePoe2RunicWardTypes(perType, averageEsBypass, {
          es: eldritchBattery ? 0 : remainingEs,
          manaEs: eldritchBattery ? remainingEs : 0,
          mana: remainingMana,
          life: remainingLife,
          ward: remainingRunicWard,
        });
        const lifeAvail = recoverableLifeAsDamage(remainingLife);
        const effLifeDmg = rw.life <= 1e-9 ? lifeAvail + rw.overkill : lifeAvail - recoverableLifeAsDamage(rw.life);
        const unclampedLifeLoss = rw.lifeLoss + rw.overkill * lifeLossMult * lowLifeLossMult;
        return {
          total,
          esLoss: remainingEs - (rw.es + rw.manaEs),
          lifeLoss: unclampedLifeLoss,
          lifeDamage: effLifeDmg,
          manaLoss: rw.manaSpent,
          guardLoss,
          darknessLoss,
          nextWardChance: wardActiveChance,
          runicWardLoss: rw.runicWardLoss,
        };
      }
      let trialEs = remainingEs;
      let trialMana = remainingMana;
      let lifeDamage = 0;
      for (let i = types.length - 1; i >= 0; i--) {
        const hit = total > 0 ? hitVec[i]! / total * postShield : 0;
        const esMultiplier = i === 4 && !db.flag('ChaosNotDoubleESDamage') ? 2 : 1;
        const absorbed = Math.min(trialEs / esMultiplier, hit * (1 - averageEsBypass[i]!));
        trialEs -= absorbed * esMultiplier;
        const manaAbsorbed = Math.min(trialMana, (hit - absorbed) * momPctByType[i]! / 100);
        trialMana -= manaAbsorbed;
        lifeDamage += hit - absorbed - manaAbsorbed;
      }
      const aboveHalf = Math.max(0, remainingLife - halfLife);
      const immediateLoss = lifeDamage * lifeLossMult;
      const beforeWardLifeLoss = Math.min(aboveHalf, immediateLoss) + Math.max(0, immediateLoss - aboveHalf) * lowLifeLossMult;
      const runicWardLoss = !isPoe1 && wardBypass === 0
        ? Math.min(remainingRunicWard, Math.max(0, beforeWardLifeLoss - Math.max(0, remainingLife - 1))) : 0;
      const lifeLoss = beforeWardLifeLoss - runicWardLoss;
      const esLoss = remainingEs - trialEs;
      const manaLoss = remainingMana - trialMana;
      const nextWardChance = wardActiveChance * (rawWard > 0 && !persistentWard ? wardAvoidBreakChance : 1);
      const afterWardLifeDamage = Math.max(0, lifeDamage - runicWardLoss / Math.max(1e-12, lifeLossMult * lowLifeLossMult));
      return { total, esLoss, lifeLoss, lifeDamage: afterWardLifeDamage, manaLoss, guardLoss, darknessLoss, nextWardChance, runicWardLoss };
    };
    const worstNightguardLoss = (hitVec: readonly number[]) =>
      hitVec.reduce(
        (sum, h, i) =>
          sum +
          h *
            Math.max(
              !isPoe1 && i === 4 && !db.flag('ChaosNotDoubleESDamage') ? 2 : 1,
              lifeLossMult,
              lowLifeLossMult,
            ),
        0,
      );
    while (damagePerHit * hits < 1e8 && hits < 10000) {
      const previousLife = remainingLife;
      const previousMana = remainingMana;
      const previousEs = remainingEs;
      const previousGuard = remainingGuard;
      const previousRunicWard = remainingRunicWard;
      const previousDarkness = remainingDarkness;
      const previousNightguard = remainingNightguard;
      const previousWardActiveChance = wardActiveChance;
      remainingLife = Math.min(lifePool, remainingLife + (lifePool - remainingLife) * stepMissingLifeGain);
      remainingMana = Math.min(maxMana, remainingMana + (maxMana - remainingMana) * stepMissingManaGain);
      if (outcomes) {
        // Pools retain the existing expected-damage EHP convention, but Nightguard
        // is a distribution of discrete balances: never subtract p * reservation
        // from a single balance (that can strand a still-reservable whole hit).
        const nextStates = new Map<number, number>();
        let expectedLifeDamage = 0;
        let expectedLifeLoss = 0;
        let expectedEsLoss = 0;
        let expectedManaLoss = 0;
        let expectedGuardLoss = 0;
        let expectedRunicWardLoss = 0;
        let expectedDarknessLoss = 0;
        let expectedWardChance = 0;
        for (const outcome of outcomes) {
          // Reservation eligibility always evaluates the exact actual per-outcome hit size,
          // while unreserved pool depletion uses poolDamage (matching the baseline armour/crit
          // expectation so adding Nightguard is strictly monotonic across all armour/crit setups).
          const actualEval = evalOutcomeOnPools(outcome.damage);
          const poolEval = outcome.poolDamage ? evalOutcomeOnPools(outcome.poolDamage) : actualEval;
          const qualifyingLoss = actualEval.esLoss + actualEval.lifeLoss;
          let unreservedProbability = 0;
          for (const [balance, probability] of nightguardStates) {
            const weight = probability * outcome.probability;
            const canReserve = qualifyingLoss > 0 && qualifyingLoss <= balance + 1e-9;
            const nextBalance = canReserve ? Math.max(0, balance - qualifyingLoss) : balance;
            nextStates.set(nextBalance, (nextStates.get(nextBalance) ?? 0) + weight);
            if (canReserve) everReservedNightguard = true;
            else unreservedProbability += weight;
            outcomeWork++;
          }
          expectedLifeDamage += poolEval.lifeDamage * unreservedProbability;
          expectedLifeLoss += poolEval.lifeLoss * unreservedProbability;
          expectedEsLoss += poolEval.esLoss * unreservedProbability;
          expectedManaLoss += poolEval.manaLoss * outcome.probability;
          expectedGuardLoss += poolEval.guardLoss * outcome.probability;
          expectedRunicWardLoss += poolEval.runicWardLoss * outcome.probability;
          expectedDarknessLoss += poolEval.darknessLoss * outcome.probability;
          expectedWardChance += poolEval.nextWardChance * outcome.probability;
        }
        // Bound combinatorial balances without inventing additional Nightguard.
        // Only pathological distributions are coalesced, always downwards.
        if (nextStates.size > 64) {
          const sorted = [...nextStates].sort((a, b) => a[0] - b[0]);
          nextStates.clear();
          const width = Math.ceil(sorted.length / 64);
          sorted.forEach(([, probability], i) => {
            const key = sorted[Math.floor(i / width) * width]![0];
            nextStates.set(key, (nextStates.get(key) ?? 0) + probability);
          });
        }
        nightguardStates = nextStates;
        remainingNightguard = [...nextStates].reduce((sum, [balance, probability]) => sum + balance * probability, 0);
        const lifeAvailable = recoverableLifeAsDamage(remainingLife);
        if (expectedLifeDamage >= lifeAvailable) {
          if (allowNightguard && !everReservedNightguard) return noNightguardHits();
          return (hits + creditedSteps + 1 - (expectedLifeDamage - lifeAvailable) / damagePerHit) * incomingHitsPerStep;
        }
        remainingLife = Math.min(lifePool, remainingLife - expectedLifeLoss + lifeGain * incomingHitsPerStep);
        remainingMana = Math.min(maxMana, remainingMana - expectedManaLoss + manaGain * incomingHitsPerStep);
        remainingEs = Math.min(maxEs, remainingEs - expectedEsLoss + shieldGain * incomingHitsPerStep);
        remainingGuard -= expectedGuardLoss;
        remainingRunicWard = clamp(remainingRunicWard - expectedRunicWardLoss + wardDelta * incomingHitsPerStep, 0, wardPool);
        remainingDarkness -= expectedDarknessLoss;
        wardActiveChance = expectedWardChance;
        hits++;
        // Keep the existing bounded EHP loop even for tiny hits / many outcomes.
        // Before collapsing the state distribution, credit the guaranteed lower-bound
        // steps that every active Nightguard balance covers against the worst outcome.
        if ((outcomeWork >= 4096 && (everReservedNightguard || outcomeWork >= 16384)) || remainingNightguard <= 1e-9) {
          if (allowNightguard && everReservedNightguard && remainingNightguard > 1e-9 && nightguardStates.size > 0) {
            const maxOutcomeLoss = Math.max(
              ...outcomes.map(o =>
                Math.max(worstNightguardLoss(o.damage), o.poolDamage ? worstNightguardLoss(o.poolDamage) : 0),
              ),
            );
            if (maxOutcomeLoss > 0) {
              const minBalance = Math.min(...nightguardStates.keys());
              creditedSteps += Math.floor(minBalance / maxOutcomeLoss);
            }
          }
          outcomes = undefined;
          remainingNightguard = 0;
        }
      } else {
        let wardAbsorbedOnHit = 0;
        if (isPoe1 && wardPool > 0 && damagePerHit > 0 && wardActiveChance > 0) {
          const rawWard = Math.min(damagePerHit * (1 - wardBypass), wardPool);
          wardAbsorbedOnHit = rawWard * wardActiveChance;
          if (rawWard > 0 && !persistentWard) {
            wardActiveChance *= wardAvoidBreakChance;
          }
        }
        const afterWard = Math.max(0, damagePerHit - wardAbsorbedOnHit);
        const absorbGuard = Math.min(remainingGuard, afterWard * guardRate);
        remainingGuard -= absorbGuard;
        const absorbDarkness = Math.min(remainingDarkness, afterWard - absorbGuard);
        remainingDarkness -= absorbDarkness;
        const postShieldDamage = afterWard - absorbGuard - absorbDarkness;
        let trialEs = remainingEs;
        let trialMana = remainingMana;
        let trialEsLost = 0;
        let lifeDamage = 0;
        let appliedLifeLoss = 0;
        let runicWardOverkill: number | undefined;
        let runicWardKilled = false;
        if (!isPoe1 && wardBypass === 0 && wardPool > 0) {
          const perType = types.map((_, i) => (damagePerHit > 0 ? (damage[i]! / damagePerHit) * postShieldDamage : 0));
          const rw = depletePoe2RunicWardTypes(perType, averageEsBypass, {
            es: eldritchBattery ? 0 : remainingEs,
            manaEs: eldritchBattery ? remainingEs : 0,
            mana: remainingMana,
            life: remainingLife,
            ward: remainingRunicWard,
          });
          trialEs = rw.es + rw.manaEs;
          trialMana = rw.mana;
          trialEsLost = remainingEs - trialEs;
          appliedLifeLoss = rw.lifeLoss + rw.overkill * lifeLossMult * lowLifeLossMult;
          remainingRunicWard = rw.ward;
          runicWardOverkill = rw.overkill;
          runicWardKilled = rw.life <= 1e-9;
          const lifeAvail = recoverableLifeAsDamage(remainingLife);
          lifeDamage = runicWardKilled ? lifeAvail + rw.overkill : lifeAvail - recoverableLifeAsDamage(rw.life);
        } else {
          for (let i = types.length - 1; i >= 0; i--) {
            const hit = damage[i]! / damagePerHit * postShieldDamage;
            const esMultiplier = !isPoe1 && i === 4 && !db.flag('ChaosNotDoubleESDamage') ? 2 : 1;
            const absorbEs = eldritchBattery ? 0 : Math.min(trialEs / esMultiplier, hit * (1 - averageEsBypass[i]!));
            const esHitLoss = absorbEs * esMultiplier;
            trialEs -= esHitLoss;
            trialEsLost += esHitLoss;
            let manaDamage = (hit - absorbEs) * momPctByType[i]! / 100;
            if (eldritchBattery) {
              const absorbManaEs = Math.min(trialEs, manaDamage * (1 - averageEsBypass[i]!));
              trialEs -= absorbManaEs;
              manaDamage -= absorbManaEs;
              lifeDamage -= absorbManaEs;
            }
            const absorbMana = Math.min(trialMana, manaDamage);
            trialMana -= absorbMana;
            lifeDamage += hit - absorbEs - absorbMana;
          }
          const aboveHalfLife = Math.max(0, remainingLife - halfLife);
          const immediateLoss = lifeDamage * lifeLossMult;
          appliedLifeLoss = Math.min(aboveHalfLife, immediateLoss) + Math.max(0, immediateLoss - aboveHalfLife) * lowLifeLossMult;
        }
        const qualifyingNightguardLoss = trialEsLost + appliedLifeLoss;
        if (
          allowNightguard &&
          qualifyingNightguardLoss > 0 &&
          remainingNightguard >= qualifyingNightguardLoss - 1e-9
        ) {
          // All-or-nothing Nightguard: reserve the full qualifying ES+Life loss;
          // ES and Life lose 0, while Mana (MoM) still pays its share of the hit.
          everReservedNightguard = true;
          const nextMana = Math.min(maxMana, trialMana + manaGain * incomingHitsPerStep);
          const nextLife = Math.min(lifePool, remainingLife + lifeGain * incomingHitsPerStep);
          const nextEs = Math.min(maxEs, remainingEs + shieldGain * incomingHitsPerStep);
          const nextWard = clamp(remainingRunicWard + wardDelta * incomingHitsPerStep, 0, wardPool);
          const steadyPools =
            Math.abs(nextMana - remainingMana) <= 1e-9 &&
            Math.abs(nextLife - remainingLife) <= 1e-9 &&
            Math.abs(nextEs - remainingEs) <= 1e-9 &&
            Math.abs(nextWard - previousRunicWard) <= 1e-9 &&
            absorbGuard <= 1e-9 &&
            absorbDarkness <= 1e-9 &&
            wardAbsorbedOnHit <= 1e-9;
          const bulkSteps = steadyPools
            ? Math.max(1, Math.floor((remainingNightguard + 1e-9) / qualifyingNightguardLoss))
            : 1;
          remainingNightguard = Math.max(0, remainingNightguard - qualifyingNightguardLoss * bulkSteps);
          remainingMana = nextMana;
          remainingLife = nextLife;
          remainingEs = nextEs;
          remainingRunicWard = nextWard;
          hits += 1;
          creditedSteps += bulkSteps - 1;
        } else {
          remainingEs = trialEs;
          remainingMana = trialMana;
          const lifeAvailable = recoverableLifeAsDamage(remainingLife);
          if (runicWardKilled || lifeDamage >= lifeAvailable) {
            if (allowNightguard && !everReservedNightguard) return noNightguardHits();
            const overkillDmg = runicWardOverkill ?? Math.max(0, lifeDamage - lifeAvailable);
            return (hits + creditedSteps + 1 - overkillDmg / damagePerHit) * incomingHitsPerStep;
          }
          remainingLife = Math.min(lifePool, remainingLife - appliedLifeLoss + lifeGain * incomingHitsPerStep);
          remainingMana = Math.min(maxMana, remainingMana + manaGain * incomingHitsPerStep);
          remainingEs = Math.min(maxEs, remainingEs + shieldGain * incomingHitsPerStep);
          remainingRunicWard = clamp(remainingRunicWard + wardDelta * incomingHitsPerStep, 0, wardPool);
          hits++;
        }
      }
      // Temporary hit buffers can leave every recoverable pool full while depleting.
      // Convergence also requires those buffers to have stopped changing.
      if (remainingLife >= previousLife - 1e-9 && remainingMana >= previousMana - 1e-9 &&
          remainingEs >= previousEs - 1e-9 && remainingGuard === previousGuard &&
          remainingRunicWard === previousRunicWard &&
          remainingDarkness === previousDarkness && remainingNightguard === previousNightguard &&
          (!isPoe1 || persistentWard || previousWardActiveChance <= 1e-9 || wardPool === 0)) {
        return allowNightguard && !everReservedNightguard ? noNightguardHits() : Infinity;
      }
    }
    if (allowNightguard && !everReservedNightguard) return noNightguardHits();
    const hitSimulationBudget = damagePerHit * hits >= 1e8;
    if (allowNightguard && everReservedNightguard) {
      if (hitSimulationBudget && !Number.isFinite(noNightguardHits())) return Infinity;
      if (remainingNightguard > 1e-9) {
        const maxStepLoss = outcomes
          ? Math.max(
              ...outcomes.map(o =>
                Math.max(worstNightguardLoss(o.damage), o.poolDamage ? worstNightguardLoss(o.poolDamage) : 0),
              ),
            )
          : worstNightguardLoss(damage);
        if (maxStepLoss > 0) {
          const minBalance = outcomes && nightguardStates.size > 0 ? Math.min(...nightguardStates.keys()) : remainingNightguard;
          creditedSteps += Math.floor(minBalance / maxStepLoss);
        }
      }
      return (hits + creditedSteps) * incomingHitsPerStep;
    }
    return hitSimulationBudget ? Infinity : (hits + creditedSteps) * incomingHitsPerStep;
  };
  const nightguardHits = () => {
    const outcomes = nightguardHitOutcomes();
    const damaging = outcomes.filter(outcome => outcome.damage.some(hit => hit > 0));
    if (damaging.length === 0) return Infinity;
    const damagingChance = damaging.reduce((sum, outcome) => sum + outcome.probability, 0);
    const incomingHitsPerStep = 1 / damagingChance;
    // Integrate zero-damage events analytically. Recovery is still counted per
    // incoming hit, including full blocks, using the same expectation as before.
    if (damaging.length === 1) {
      const outcome = damaging[0]!;
      return recoveryHits(outcome.damage, incomingHitsPerStep, true);
    }
    const conditionalBaselineDamage = types.map((_, i) => averagedDamage[i]! * incomingHitsPerStep);
    const conditional = damaging.map(outcome => ({ ...outcome, probability: outcome.probability / damagingChance }));
    const rawConditionalMean = types.map((_, i) => conditional.reduce((sum, outcome) => sum + outcome.damage[i]! * outcome.probability, 0));
    const poolDamageScale = types.map((_, i) =>
      rawConditionalMean[i]! > 0 ? conditionalBaselineDamage[i]! / rawConditionalMean[i]! : 1,
    );
    const hasNonlinearScale = poolDamageScale.some(scale => Math.abs(scale - 1) > 1e-9);
    const normalizedOutcomes = hasNonlinearScale
      ? conditional.map(outcome => ({
        ...outcome,
        poolDamage: outcome.damage.map((hit, i) => hit * poolDamageScale[i]!),
      }))
      : conditional;
    return recoveryHits(conditionalBaselineDamage, incomingHitsPerStep, true, normalizedOutcomes);
  };
  const useDiscreteHitLoop =
    hasHitRecovery ||
    (!isPoe1 && wardPool > 0) ||
    nightguardAbsorbsDamage ||
    (wardPool > 0 && wardAvoidBreakChance > 0 && wardAvoidBreakChance < 1);
  const mitigatedHits = damage.every(hit => hit === 0) ? Infinity
    : nightguardAbsorbsDamage && nightguardUnreserved > 0 ? nightguardHits()
    : isPoe1 && (hasHitRecovery || frostShieldPool > 0 && frostShieldRate > 0) ? poe1RecoveryHits()
    : useDiscreteHitLoop ? recoveryHits() : solve(hits => survives(damage, hits, true, averageEsBypass));
  const expectedDamage = damage.reduce((sum, hit) => sum + hit, 0) * hitChance;
  const expectedHits = expectedDamage > 0 ? Math.min(9999, mitigatedHits / hitChance) : 9999;
  if (!isDotSkill) {
    defence.mitigationBreakdown.expectedHitsBeforeDeath = roundHit(expectedHits);
    defence.mitigationBreakdown.timeBeforeDeathSec = roundHit(expectedHits * hitIntervalSec);
    defence.mitigationBreakdown.unmitigatedDamagePct = totalIncomingRaw > 0 ? roundHit(100 * expectedDamage / totalIncomingRaw) : 0;
  }
  defence.effectiveHitPool = isDotSkill || enemyTotal === 0 ? 0
    : Math.round(Math.min(1e12, enemyTotal * mitigatedHits / Math.max(1e-12, hitChance)));

  return {
    defence,
    guardSkillName: guardDefinition?.name.en,
    postUniqueRes,
    rawAttackBlock, rawSpellBlock: rawSpellBlock + (isPoe1 ? 0 : blockChance),
    referenceArmourDrPct: roundPct(armourMit), dotPools,
    str,
    dex,
    int,
    strStat,
    dexStat,
    intStat,
    life,
    lifeEval,
    energyShield,
    esEval,
    ward,
    wardEval,
    wardRegenFromMana,
    mana,
    manaEval,
    spirit,
    spiritEval,
    nightguardPool,
    nightguardReserved,
    nightguardUnreserved,
    armour,
    armourEval,
    evasion,
    evasionEval,
    moveSpeedEval,
    momPct,
    lifeRecoveryRateMod,
    thresholds,
    ...(poe2Guard ? { poe2Guard } : {}),
  };
}
