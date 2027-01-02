/** Minion profiles, active counts and per-entity/group offence calculation. */
import { poe1RepeatPlan } from './poe1/gemTagProducersPoe1.js';
import {
  type DamageRange,
  type DamageType,
  type Build,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type WeaponBaseStats,
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  getWeaponSlotsForSet,
} from '@webpob/core';
import {
  getGameRuntimeConstants,
  getGemById,
  getRuleset,
  POE1_MINION_PROFILES,
  POE1_MONSTER_ARMOUR,
} from '@webpob/data';
import {
  type MinionBaseProfile,
  type SkillDataMap,
  clamp,
  DMG_BIT,
  ELE_MASK,
  emptyDamageRanges,
  POB_MINION_DAMAGE_GROWTH_PER_LEVEL,
  POB_SERVER_TICK_SEC,
  round2,
} from './actorRuntimeTypes.js';
import {
  type AuthenticDotResult,
  type EnemyDefenceProfile,
  computeAuthenticAilmentAndSkillDots,
} from './ailmentAndDotEngine.js';
import { convertDamage, addDamagePacket } from './damageConversion.js';
import { weaponTypeToModFlags } from './calcSharedHelpers.js';
import { resolveItemEffectiveStats } from './localItem.js';
import { poe1SpiderWeapon } from './poe1/poe1MinionRuntime.js';
import { resolvePoe2CommandCadence } from './poe2/commandCadencePoe2.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { grantedMinionDefault } from './poe2/spiritReservation.js';
import { poe2MinionLife } from './poe2/minionLife.js';
import { computePoe2CritMultiplier } from './offenceUpgrade.js';
import {
  POE2_MINION_DAMAGE,
  POE2_MONSTER_DAMAGE,
  POE2_NAVIRA_DAMAGE,
  POE2_KELARI_DAMAGE,
  POE2_STORM_MAGE_DAMAGE,
  poe2MinionDamageAtLevel,
  isPoe2CompanionGemId,
  resolvePoe2MinionProfile,
  resolvePoe2MinionDpsMultiplier,
  SKITTERING_STONE,
  applyPoe2SpectreCombatMods,
  selectedPoe2MinionAction,
  hasConfiguredPoe2Companion,
  resolvePoe2PersistentMinionTypes,
  resolvePoe2PersistentUndeadMinionTypes,
  resolvePoe2ActiveUndeadMinionCount,
} from './poe2/poe2SpectreOffence.js';

export {
  POE2_MINION_DAMAGE,
  POE2_MONSTER_DAMAGE,
  POE2_NAVIRA_DAMAGE,
  POE2_KELARI_DAMAGE,
  POE2_STORM_MAGE_DAMAGE,
  poe2MinionDamageAtLevel,
  resolvePoe2MinionProfile,
  hasConfiguredPoe2Companion,
  resolvePoe2PersistentMinionTypes,
  resolvePoe2PersistentUndeadMinionTypes,
  resolvePoe2ActiveUndeadMinionCount,
};

type MinionOffenceProfile = MinionBaseProfile & { guardianOffHand?: MinionBaseProfile };

// PoE 1 weapon stats normalize sceptres to Mace and thrusting swords to Sword.
const guardianSmiteWeaponTypes = new Set<WeaponBaseStats['weaponType']>(['Axe', 'Mace', 'Staff', 'Sword']);
// WebPoB's shared ModFlag has no Unarmed bit. Reserve one here for Guardian attack profiles and gear.
const guardianUnarmedFlag = 1 << 27;
const unarmedMeleeAttackSuffix = /\s+with Unarmed Melee Attacks?$/i;

export function resolvePoe1GuardianOffence(
  build: Build,
  gem: GemInstance,
  definition: GemDefinition,
  level: number,
  minionDb: ModDB,
): MinionOffenceProfile {
  const set = build.itemSets?.find(set => set.id === gem.skillMinionItemSet) ?? build.itemSets?.[0];
  const equipped = set?.equipped ?? build.equipped;
  const { main, off } = getWeaponSlotsForSet(set ? set.weaponSet ?? 1 : build.activeWeaponSet);
  const slots = [main, off, 'Helmet', 'Body Armour', 'Gloves', 'Boots'] as const;
  const equippedStats = slots.map(slot => {
    const item = build.items[equipped[slot] ?? ''];
    return item && resolveItemEffectiveStats(item, 'poe1');
  });
  const weapon1 = equippedStats[0]?.weaponStats;
  const weapon2 = equippedStats[1]?.weaponStats;
  const dualWield = Boolean(weapon1 && weapon2 && !weapon1.twoHanded && !weapon2.twoHanded);
  const smite = definition.id === 'poe1_animateguardianaltx' && gem.skillMinionSkill === 2;
  // AnimateGuardianSmite uses the weapon's normal attack time and has no
  // flat added Lightning buff in its stat table.
  const effectiveness = smite ? 3.25 : 1;
  const skillTypes = smite ? ['Attack', 'Melee', 'Area', 'Lightning', 'Aura', 'Buff', 'Duration', 'MeleeSingleTarget']
    : ['Attack', 'Melee', 'MeleeSingleTarget'];
  minionDb.setEvalContext({
    ...minionDb.getEvalContext(), skillName: smite ? 'Smite' : 'Default Attack',
    skillTypes: Object.fromEntries(skillTypes.flatMap(type => [[type, true], [type.toLowerCase(), true]])),
  });
  minionDb.setCondition('DualWielding', dualWield);
  minionDb.setCondition('UsingShield', Boolean(equippedStats[1]?.armourStats && !weapon1?.twoHanded));
  minionDb.setCondition('Unarmed', !weapon1);

  // AnimatedArmour's level tracks the summoning gem's actor level (act_str.lua).
  const earlyLevels = [28, 31, 34, 37];
  const actorLevel = earlyLevels[level - 1] ?? (level <= 30 ? 30 + 2 * level : 60 + level);
  let baseArmour = Math.round(POE1_MONSTER_ARMOUR[actorLevel - 1]! * 0.5);
  let canEatSouls = false;
  let extraSouls = 0;
  for (const [index, item] of equippedStats.entries()) {
    if (!item || (index === 1 && weapon1?.twoHanded)) continue;
    const source = `Minion equipment: ${slots[index]}`;
    const lines = [...item.globalImplicits, ...item.globalExplicits];
    const unarmedMeleeLines = lines.filter(line => unarmedMeleeAttackSuffix.test(line))
      .map(line => line.replace(unarmedMeleeAttackSuffix, ''));
    const mods = parseModLines(lines.filter(line => !unarmedMeleeAttackSuffix.test(line)), source, { game: 'poe1' });
    const unarmedMeleeMods = parseModLines(unarmedMeleeLines, source, { game: 'poe1' })
      .map(mod => ({ ...mod, flags: mod.flags | ModFlag.Melee | guardianUnarmedFlag }));
    minionDb.addMods([...mods, ...unarmedMeleeMods]
      .filter(mod => !mod.name.startsWith('Minion') && !mod.name.startsWith('Enemy')));
    baseArmour += item.armourStats?.armour ?? 0;
    for (const line of lines) {
      canEatSouls ||= /^Eat a Soul when you Hit a (?:Rare or )?Unique Enemy,/i.test(line);
      extraSouls += Number(line.match(/^([+-]\d+) to maximum number of Eaten Souls$/i)?.[1] ?? 0);
    }
  }
  const add = (name: string, type: 'BASE' | 'INC' | 'MORE', value: number, flags = 0) =>
    minionDb.addMod({ name, type, value, flags, keywordFlags: 0, source: 'Animated Guardian' });
  add('Armour', 'BASE', baseArmour);
  add('FireResist', 'BASE', 40);
  const fireResist = minionDb.calcStat('FireResist').total;
  const fireResistMax = Math.min(90, minionDb.override('AllResistMaxOverride') ??
    (75 + minionDb.sum('BASE', 'FireResistMax')));
  const fireOvercap = Math.max(0, fireResist - fireResistMax);
  minionDb.setStat('OvercappedFireResist', fireOvercap);
  if (minionDb.flag('ArmourIncPerOvercappedFireRes')) add('Armour', 'INC', fireOvercap);
  if (minionDb.flag('ArmourIncPerUncappedFireRes')) add('Armour', 'INC', Math.max(0, fireResist));
  minionDb.setStat('Armour', Math.round(minionDb.calcStat('Armour').total));
  if (dualWield) add('Speed', 'MORE', 10, ModFlag.Attack);
  const soulStacks = Number(build.config.rawInputs?.multiplierMinionSoulEater ?? 0);
  if (canEatSouls && soulStacks > 0) {
    add('Speed', 'INC', 5 * Math.max(0, Math.min(45 + extraSouls, Math.floor(soulStacks))), ModFlag.Attack);
  }

  const attackProfile = (weapon?: WeaponBaseStats, unarmedFallback = false): MinionBaseProfile => {
    const usesWeapon = weapon !== undefined && !unarmedFallback;
    const weaponFlags = usesWeapon ? weaponTypeToModFlags(weapon.weaponType, weapon.twoHanded, 'poe1') : guardianUnarmedFlag;
    return {
      // The Guardian's flat 2–6 physical damage requires a compatible weapon.
      physicalMin: ((weapon?.physicalMin ?? 0) + (usesWeapon ? 2 : 0)) * effectiveness,
      physicalMax: ((weapon?.physicalMax ?? 0) + (usesWeapon ? 6 : 0)) * effectiveness,
      elementalDamage: weapon?.elementalDamage && Object.fromEntries(
        Object.entries(weapon.elementalDamage).map(([type, [min, max]]) => [type, [min * effectiveness, max * effectiveness]]),
      ),
      attacksPerSecond: weapon?.attacksPerSecond ?? 1,
      critChance: weapon?.critChance ?? 5,
      critMultiplier: 130,
      modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit | weaponFlags | (smite ? ModFlag.Area : 0),
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit | (smite ? KeywordFlag.Lightning : 0),
      conversions: smite ? { PhysicalToLightning: 50 } : undefined,
      damageEffectivenessPct: effectiveness * 100,
      baseLevel: level,
    };
  };
  // PoB uses unarmed flags for a minion's incompatible main-hand weapon.
  const mainHandFallback = smite && weapon1 !== undefined && !guardianSmiteWeaponTypes.has(weapon1.weaponType);
  const offHandCanAttack = dualWield && weapon2 && (!smite || guardianSmiteWeaponTypes.has(weapon2.weaponType));
  return { ...attackProfile(weapon1, mainHandFallback), guardianOffHand: offHandCanAttack ? attackProfile(weapon2) : undefined };
}

export interface MinionOffenceInput {
  activation?: import('./triggerActivation.js').TriggerActivationSummary['byKey'][string];
  game: GameId;
  minionBase: MinionOffenceProfile;
  /** Minion actor ModDB (with normalized `Damage`, `Speed`, `CritChance`, `CritMultiplier`, etc.). */
  minionDb: ModDB;
  /** Enemy actor ModDB (with curses, exposure, wither, shock, etc.). */
  enemyDb: ModDB;
  /** Player stats for parent-scoped modifiers and active minion limits. */
  playerDb?: ModDB;
  /** Effective active gem level (scales Lv.20 base damage via `1.095^(effLevel - 20)` when `!== 20`). */
  effLevel?: number;
  /** Successful hits per second from the selected player attack. */
  relicTriggerHitRate?: number;
  /** Optional GemInstance (`count`, `level`, `spiritReservationOverride`). */
  gemInst?: Partial<Pick<GemInstance, 'gemId' | 'instanceId' | 'fromItem' | 'count' | 'level' | 'quality' | 'spiritReservationOverride' | 'skillMinion' | 'skillMinionSkill' | 'nameSpec'>>;
  mainWeaponStats?: WeaponBaseStats;
  persistentMinionTypes?: number;
  persistentUndeadMinionTypes?: number;
  equipmentAugments?: { idols: number; nonIdols: number; runes?: number };
  minionUnholyMight?: boolean;
  minionInPresence?: boolean;
  enemyMarked?: boolean;
  offeringSupportEffects?: Readonly<Record<string, number>>;
  /** Optional explicit active minion count override. */
  explicitCount?: number;
  /** PoE 2 total Spirit reserved by this persistent minion skill (e.g. 312 Spirit / 39 per Arsonist = 8). */
  spiritReserved?: number;
  /** Optional enemy defence baseline (base resists, armour, evasion, moving). */
  enemyConfig?: EnemyDefenceProfile;
  /** Optional skill ModFlags override. */
  flags?: number;
  /** Optional skill KeywordFlags override. */
  keywordFlags?: number;
  /** Optional `skillData` for minion ailments/dots. */
  skillData?: SkillDataMap;
}

/** PoE 2 CalcPerform's companion/minion resummon timer. */
export function computePoe2MinionRevivalTime(
  game: GameId,
  activeDef: Pick<GemDefinition, 'id' | 'skillTypes' | 'tags'>,
  skillDb: ModDB,
  flags: number,
  keywordFlags: number,
): number | undefined {
  if (game !== 'poe2') return undefined;
  const types = activeDef.skillTypes ?? [];
  const isCompanion = types.includes('CreatesCompanion') || types.includes('Companion') ||
    activeDef.tags?.includes('companion') || activeDef.id === 'poe2_tamebeast' || activeDef.id === 'poe2_summonbeast';
  const isRevivingMinion = isCompanion || skillDb.flag('RevivingMinion', flags, keywordFlags) ||
    skillDb.override('BaseReviveTime', flags, keywordFlags) !== null ||
    Boolean(types.includes('CreatesMinion') && types.includes('HasReservation'));
  if (!isRevivingMinion) return undefined;
  const base = skillDb.override('BaseReviveTime', flags, keywordFlags) ?? (isCompanion ? 15 : 7.5);
  const inc = skillDb.sum('INC', ['MinionReviveSpeed', 'MinionRevivalSpeed', 'ReviveSpeed'], flags, keywordFlags);
  const more = skillDb.more(['MinionReviveSpeed', 'MinionRevivalSpeed', 'ReviveSpeed'], flags, keywordFlags);
  const speed = Math.max(0.01, (1 + inc / 100) * more);
  return Math.round((base / speed) * 1000) / 1000;
}

export interface MinionPerEntityOffence {
  damageByType: Record<DamageType, DamageRange>;
  averageHit: number;
  speed: number;
  hitChance: number;
  critChance: number;
  critMultiplier: number;
  effectiveCritMultiplier: number;
  hitDps: number;
  impaleDps: number;
  poisonDps: number;
  bleedDps: number;
  igniteDps: number;
  skillDotDps: number;
  totalDps: number;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

// CalcPerform inherits Accuracy before the player's Dexterity bonus is injected.
// The full build pipeline may already have run calcDefence, unlike direct calls.
function inheritedAccuracy(db: ModDB | undefined, game: GameId): number {
  if (!db) return 0;
  const override = db.override('Accuracy');
  if (override !== null) return override;
  const accuracy = db.calcStat('Accuracy');
  const base = accuracy.sources.reduce((sum, s) =>
    s.type === 'BASE' && !s.source.startsWith('Dexterity (') ? sum + Number(s.value) : sum, 0);
  const scaled = base * Math.max(0, 1 + accuracy.incPct / 100) * accuracy.moreMultiplier;
  if (db.flag(['NoDexAccuracyBonus', 'NoDexterityAttributeBonuses', 'NoDexBonusToAccuracy'])) return scaled;
  const names = ['Dex', 'Attributes'];
  const dex = db.override('Dex') ?? (db.sum('BASE', names) *
    Math.max(0, 1 + db.sum('INC', names) / 100) * db.more(names));
  return scaled + Math.floor(Math.max(0, dex)) * (db.override('DexAccBonusOverride') ?? getRuleset(game).accuracyPerDexterity);
}

export interface MinionGroupOffenceResult {
  breakdownContext?: {
    minionDb: ModDB;
    enemyDb: ModDB;
    hitEnemyDb: ModDB;
    flags: number;
    kwFlags: number;
    isSpell: boolean;
    baseSpeed: number;
    cooldownDriven: boolean;
    speedCapped: boolean;
    baseCritChance: number;
    baseCritMultiplier: number;
    critInc: number;
    critMore: number;
    doubleDamageMult: number;
    cannotBeEvaded: boolean;
    accuracyRating?: number;
    enemyEvasion: number;
  };
  game: GameId;
  effLevel: number;
  levelDamageScale: number;
  activeCount: number;
  cullMultiplier: number;
  staticStats?: { lifeRegenerationPerMinute: number };
  healPerSecond?: number;
  perMinion: MinionPerEntityOffence;
  /** Count-multiplied total Minion group offence (stacking Hit/Impale/Poison + non-stacking Ignite/Bleed). */
  total: {
    hitDps: number;
    impaleDps: number;
    poisonDps: number;
    bleedDps: number;
    igniteDps: number;
    skillDotDps: number;
    totalDps: number;
  };
  ailments: AuthenticDotResult;
}

/** Scales Lv.20 (or `baseLevel`) minion base damage via PoB's monster growth factor `1.095^(effLevel - baseLevel)`. */
export function scaleMinionBaseDamageForLevel(
  baseDamage: number,
  effLevel: number,
  baseLevel = 20,
): number {
  if (effLevel === baseLevel) return baseDamage;
  return baseDamage * Math.pow(POB_MINION_DAMAGE_GROWTH_PER_LEVEL, effLevel - baseLevel);
}

/** Fixed caps apply even when the user supplies a larger army size. Pack companions
 * use their own level-dependent limits and are distinct from individual beasts. */
export function fixedMinionLimit(gemId?: string, playerDb?: ModDB, minionDb?: ModDB): number | undefined {
  if (gemId?.startsWith('poe2_')) {
    const types = getGemById('poe2', gemId)?.skillTypes;
    if (isPoe2CompanionGemId(gemId) ||
      (types?.includes('CreatesCompanion') && !types.includes('CreatesPackCompanion'))) return 1;
  }
  switch (gemId) {
    case 'poe2_ascendancysummoninfernalhound':
    case 'poe2_rhoamount':
    case 'poe1_heraldofagony':
    case 'poe1_animateguardian':
    case 'poe1_animateguardianaltx':
      return 1;
    case 'poe1_manifestdancingdervishes':
    case 'poe1_summonskitterbots':
      return 2;
    case 'poe1_heraldofpurity':
      return Math.max(4, resolveMinionLimit(4, 'ActiveSentinelOfPurityLimit', playerDb, minionDb));
    case 'poe1_raisespiders':
      return 20;
  }
}

/** A skill's compiled BASE modifier can already include the profile's base limit. */
export function resolveMinionLimit(
  base: number, stat: string | undefined, playerDb?: ModDB, minionDb?: ModDB,
): number {
  if (!stat) return base;
  for (const db of [playerDb, minionDb]) {
    const limit = db?.calcStat(stat);
    if (!limit || !limit.base) continue;
    const includesBase = limit.sources.some(s => s.type === 'BASE' && s.source.startsWith('Skill:'));
    return (includesBase ? 0 : base) + Math.floor(limit.base);
  }
  return base;
}

/** An unset count uses the grant, Spirit reservation or skill limit. One is explicit. */
export function resolveActiveMinionCount(input: Pick<
  MinionOffenceInput,
  'game' | 'minionBase' | 'playerDb' | 'minionDb' | 'gemInst' | 'explicitCount' | 'spiritReserved' | 'effLevel'
>): number {
  const explicit = input.explicitCount ?? input.gemInst?.count;
  if (explicit === 0) return 0;
  const cap = fixedMinionLimit(input.gemInst?.gemId, input.playerDb, input.minionDb);
  if (explicit !== undefined && Number.isFinite(explicit) && explicit >= 1) {
    return Math.min(Math.floor(explicit), cap ?? Infinity);
  }
  if (cap !== undefined) return cap;
  if (input.game === 'poe2' && input.gemInst?.gemId && !input.spiritReserved) {
    const def = getGemById('poe2', input.gemInst.gemId);
    if (def && (def.skillData?.requiresItemSource || input.gemInst.fromItem)) {
      const granted = grantedMinionDefault(def, input.effLevel ?? input.gemInst.level ?? 20);
      if (granted !== undefined) return Math.max(1, Math.floor(granted));
    }
  }

  if (input.game === 'poe2' && input.spiritReserved !== undefined && input.spiritReserved > 0) {
    const spiritCost =
      input.gemInst?.spiritReservationOverride ?? input.minionBase.spiritPerMinion ?? 0;
    if (spiritCost > 0) {
      const bySpirit = Math.floor(input.spiritReserved / spiritCost);
      if (bySpirit > 0) return bySpirit;
    }
  }

  let combinedLimit = resolveMinionLimit(
    input.minionBase.baseLimit ?? 0, input.minionBase.limitStat, input.playerDb, input.minionDb,
  );
  if (input.game === 'poe2') {
    const def = input.gemInst?.gemId ? getGemById('poe2', input.gemInst.gemId) : undefined;
    // Raging Spirits reserves Spirit for its trigger, but each summoned Spirit is temporary.
    // Upstream BaseFlag:duration applies to the summoning skill, not its
    // minion's attacks (permanent skeletons can have duration command skills).
    // Preserve the profile fallback only when no summoning definition exists.
    const temporary = def
      ? def.skillTypes?.includes('Duration') === true
      : (input.minionBase.spiritPerMinion ?? 0) <= 0 && (input.spiritReserved ?? 0) <= 0;
    if (temporary) {
      const limitDb = input.playerDb?.clone();
      if (limitDb) {
        const context = limitDb.getEvalContext();
        limitDb.setEvalContext({ ...context, baseFlags: { ...context.baseFlags, duration: true } });
      }
      // CalcPerform uses the Verisium Octopus-specific limit for the summoned army.
      if (input.minionBase.limitStat !== 'ActiveVerisiumOctopusLimit') {
        combinedLimit += limitDb?.sum('BASE', 'ActiveMinionLimit', 0, KeywordFlag.Minion) ?? 0;
      }
      combinedLimit *= limitDb?.more('ActiveMinionLimit', 0, KeywordFlag.Minion) ?? 1;
      combinedLimit = Math.floor(combinedLimit);
    }
  }
  if (combinedLimit > 0) {
    return Math.max(1, combinedLimit);
  }

  return 1;
}

function minionSpeedMultiplier(db: ModDB, flags: number, kwFlags: number, round: boolean): number {
  const inc = db.sum('INC', 'Speed', flags, kwFlags);
  const more = db.more('Speed', flags, kwFlags);
  const speed = Math.max(0.1, 1 + inc / 100) * more;
  const actionSpeed = Math.max(0.1, 1 + db.sum('INC', 'ActionSpeed', flags, kwFlags) / 100) *
    db.more('ActionSpeed', flags, kwFlags);
  return (round ? round2(speed) : speed) * actionSpeed;
}

function harmonicMean(main: number, off: number): number {
  return 2 / (1 / main + 1 / off);
}

/**
 * Full PoE 1 & PoE 2 Minion Offence Calculator:
 * - Scales Lv.20 minion physical + elemental base damages to `effLevel` via `1.095^(effLevel - 20)`.
 * - Adds flat Minion Phys/Fire/Cold/Lightning/Chaos damage from `minionDb`.
 * - Runs the full Physical -> Lightning -> Cold -> Fire -> Chaos conversion & gain-as-extra pipeline
 *   (PoE 1 bitmask inheritance vs PoE 2 final-type scaling).
 * - Applies `minionDb` `INC`/`MORE` Damage, Speed, CritChance, CritMultiplier, Double Damage,
 *   Penetration, Impale, and authentic Poison/Bleed/Ignite against `enemyDb` Resistances, Curses,
 *   Exposure, Wither, Shock, and Armour.
 * - Resolves active minion count and returns both per-minion DPS and total group DPS!
 */
export function computeMinionGroupOffence(input: MinionOffenceInput): MinionGroupOffenceResult {
  const { guardianOffHand } = input.minionBase;
  if (!guardianOffHand) return computeMinionOffence(input);

  const prepareHand = (profile: MinionBaseProfile, mainHand: boolean) => {
    const db = input.minionDb.clone();
    db.setCondition('MainHandAttack', mainHand);
    db.setCondition('OffHandAttack', !mainHand);
    const minionBase = db.flag('AttackCritIsEqualToParentMainHand') && input.mainWeaponStats
      ? { ...profile, critChance: input.mainWeaponStats.critChance } : profile;
    const flags = input.flags ?? minionBase.modFlags ?? 0;
    const kwFlags = input.keywordFlags ?? minionBase.keywordFlags ?? 0;
    const speed = Math.max(0.01, minionBase.attacksPerSecond * minionSpeedMultiplier(db, flags, kwFlags, false));
    return { minionDb: db, minionBase, speed };
  };
  const main = prepareHand(input.minionBase, true);
  const off = prepareHand(guardianOffHand, false);
  // CalcOffence.lua calculates each hand's hit, crit and mitigation separately.
  // Both hands use the same alternating attack cadence when their DPS is averaged.
  const speed = harmonicMean(main.speed, off.speed);
  const first = computeMinionOffence({ ...input, minionDb: main.minionDb, minionBase: main.minionBase }, speed);
  const second = computeMinionOffence({ ...input, minionDb: off.minionDb, minionBase: off.minionBase }, speed);
  const a = first.perMinion;
  const b = second.perMinion;
  const average = (x: number, y: number) => (x + y) / 2;
  const damageByType = emptyDamageRanges();
  for (const type of DAMAGE_TYPES) {
    const left = a.damageByType[type];
    const right = b.damageByType[type];
    damageByType[type] = { min: average(left.min, right.min), max: average(left.max, right.max),
      average: round2(average(left.average, right.average)) };
  }
  const hitDps = round2(average(a.hitDps, b.hitDps));
  const impaleDps = round2(average(a.impaleDps, b.impaleDps));
  const poisonDps = round2(average(a.poisonDps, b.poisonDps));
  const bleedDps = Math.max(a.bleedDps, b.bleedDps);
  const igniteDps = Math.max(a.igniteDps, b.igniteDps);
  const skillDotDps = average(a.skillDotDps, b.skillDotDps);
  const cullMultiplier = Math.max(first.cullMultiplier, second.cullMultiplier);
  const total = {
    hitDps: round2(average(first.total.hitDps, second.total.hitDps)),
    impaleDps: round2(average(first.total.impaleDps, second.total.impaleDps)),
    poisonDps: round2(average(first.total.poisonDps, second.total.poisonDps)),
    bleedDps: Math.max(first.total.bleedDps, second.total.bleedDps),
    igniteDps: Math.max(first.total.igniteDps, second.total.igniteDps),
    skillDotDps: average(first.total.skillDotDps, second.total.skillDotDps),
  };
  const firstContext = first.breakdownContext!;
  const secondContext = second.breakdownContext!;
  return {
    ...first,
    cullMultiplier,
    breakdownContext: {
      ...firstContext,
      minionDb: input.minionDb,
      flags: firstContext.flags & secondContext.flags,
      baseSpeed: harmonicMean(firstContext.baseSpeed, secondContext.baseSpeed),
      baseCritChance: average(firstContext.baseCritChance, secondContext.baseCritChance),
      critInc: average(firstContext.critInc, secondContext.critInc),
      critMore: average(firstContext.critMore, secondContext.critMore),
      cannotBeEvaded: firstContext.cannotBeEvaded && secondContext.cannotBeEvaded,
      accuracyRating: firstContext.accuracyRating !== undefined && secondContext.accuracyRating !== undefined
        ? average(firstContext.accuracyRating, secondContext.accuracyRating)
        : firstContext.accuracyRating ?? secondContext.accuracyRating,
    },
    perMinion: {
      ...a, damageByType, hitDps, impaleDps, poisonDps, bleedDps, igniteDps, skillDotDps,
      averageHit: round2(average(a.averageHit, b.averageHit)),
      hitChance: average(a.hitChance, b.hitChance),
      critChance: round2(average(a.critChance, b.critChance)),
      critMultiplier: average(a.critMultiplier, b.critMultiplier),
      effectiveCritMultiplier: round4(average(a.effectiveCritMultiplier, b.effectiveCritMultiplier)),
      totalDps: round2((hitDps + impaleDps + poisonDps + bleedDps + igniteDps + skillDotDps) * cullMultiplier),
    },
    total: {
      ...total,
      totalDps: round2((total.hitDps + total.impaleDps + total.poisonDps + total.bleedDps + total.igniteDps +
        total.skillDotDps) * cullMultiplier),
    },
    ailments: {
      poison: { ...first.ailments.poison, totalDps: poisonDps },
      bleed: bleedDps === a.bleedDps ? first.ailments.bleed : second.ailments.bleed,
      ignite: igniteDps === a.igniteDps ? first.ailments.ignite : second.ailments.ignite,
      skillDot: { ...first.ailments.skillDot, totalDps: skillDotDps },
      totalDotDps: poisonDps + bleedDps + igniteDps + skillDotDps,
    },
  };
}

function computeMinionOffence(input: MinionOffenceInput, alternatingSpeed?: number): MinionGroupOffenceResult {
  const { game, enemyDb, enemyConfig } = input;
  const effLevel = clamp(Math.floor(input.effLevel ?? input.gemInst?.level ?? 20), 1, 40);
  const definition = game === 'poe1' && input.gemInst?.gemId ? getGemById(game, input.gemInst.gemId) : undefined;
  const action = game === 'poe2' ? selectedPoe2MinionAction(input.gemInst, effLevel) : undefined;
  const spider = game === 'poe1' && (input.gemInst?.gemId === 'poe1_raisespiders' || input.gemInst?.skillMinion === 'SpiderMinion');
  const poe2MinionBase = game === 'poe2'
    ? resolvePoe2MinionProfile(input.gemInst, input.minionBase, effLevel)
    : undefined;
  const animatedWeapon = game === 'poe1' && input.minionBase.limitStat === 'ActiveAnimatedWeaponLimit'
    ? input.mainWeaponStats : undefined;
  const minionBase = game === 'poe2'
    ? poe2MinionBase
    : animatedWeapon ? { ...input.minionBase, physicalMin: animatedWeapon.physicalMin,
      physicalMax: animatedWeapon.physicalMax, elementalDamage: animatedWeapon.elementalDamage,
      critChance: animatedWeapon.critChance, baseLevel: effLevel,
      attacksPerSecond: animatedWeapon.attacksPerSecond * input.minionBase.attacksPerSecond }
    : spider ? { ...input.minionBase, ...poe1SpiderWeapon(effLevel, definition?.reqLevels) }
    : input.minionBase;
  const staticHealingFields = action?.staticStats
    ? {
        staticStats: action.staticStats,
        healPerSecond: round2(action.staticStats.lifeRegenerationPerMinute / 60),
      }
    : {};
  if (!minionBase) {
    const zeroDps = { hitDps: 0, impaleDps: 0, poisonDps: 0, bleedDps: 0, igniteDps: 0, skillDotDps: 0, totalDps: 0 };
    return {
      game, effLevel, levelDamageScale: 0, activeCount: 0, cullMultiplier: 1,
      ...staticHealingFields,
      perMinion: { ...zeroDps, damageByType: emptyDamageRanges(), averageHit: 0, speed: 0,
        hitChance: 0, critChance: 0, critMultiplier: 0, effectiveCritMultiplier: 0 },
      total: { ...zeroDps },
      ailments: computeAuthenticAilmentAndSkillDots({ game, skillDb: new ModDB(),
        enemyDb: new ModDB(), baseDamageByType: {}, speed: 0 }),
    };
  }
  const minionDb = input.minionDb.clone();
  if (game === 'poe2') minionDb.setCondition('CommandableSkill', action?.commandable ?? false);
  const ruleset = getRuleset(game);
  const fixedLevel = input.gemInst?.fromItem && definition?.reqLevels &&
    definition.reqLevels[0] > 0 && definition.reqLevels[0] === definition.reqLevels[1];
  const baseLevel = fixedLevel ? effLevel : minionBase.baseLevel ?? 20;
  // RavenousSwarmAttack grants global_poison_on_hit to the minion alone.
  const swarm = game === 'poe2' && input.gemInst?.gemId === 'poe2_ravenousswarm';
  if (spider || swarm) {
    minionDb.addMod({ name: 'PoisonChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0,
      source: swarm ? 'Minion: Ravenous Swarm' : 'Minion: Viper Strike' });
  }
  if (definition?.skillTypes?.includes('MinionsAreUndamagable')) {
    minionDb.setCondition('FullLife', true);
    minionDb.setCondition('MinionFullLife', true);
  }
  // Upstream PoB1 `Data/Minions.lua` + `Data/Skills/minion.lua` profile overrides for core summoned minions
  const gemIdLower = (input.gemInst?.gemId ?? '').toLowerCase();
  const isPoe1Guardian = game === 'poe1' && (input.gemInst?.skillMinion === 'AnimatedArmour' ||
    gemIdLower === 'poe1_animateguardian' || gemIdLower === 'poe1_animateguardianaltx');
  const hiddenMonster = game === 'poe2' && (minionDb.flag('HiddenMonster') ||
    /artillerysquad|tacticianminion|summonartillerydaemon|supportingfire/i.test(gemIdLower) ||
    /^(TacticianMinion|Artillery Squad|Supporting Fire)$/i.test(input.gemInst?.skillMinion ?? input.gemInst?.nameSpec ?? ''));
  if (hiddenMonster) {
    // Filter this actor's clone only. Ordinary minions can share the original bus.
    for (const [, mods] of minionDb.entriesByPrefix('')) {
      for (let i = mods.length - 1; i >= 0; --i) {
        const mod = mods[i]!;
        if (/\[Minion Aura\]|^Party \(Aura\):|^Presence:|^Aura:/.test(mod.source) ||
            mod.tags?.some(t => t.type === 'Condition' && /^(?:InPresence|InPlayerPresence)$/.test(t.var))) {
          mods.splice(i, 1);
        }
      }
    }
  }
  const isPoe1HolyRelic =
    game === 'poe1' &&
    (gemIdLower === 'poe1_summonholyrelic' ||
      gemIdLower === 'poe1_summonholyrelicaltx' ||
      minionBase.limitStat === 'ActiveHolyRelicLimit');
  const isPoe1HeraldOfAgony =
    game === 'poe1' && gemIdLower === 'poe1_heraldofagony';
  const isPoe1RangedAnimateWeapon =
    game === 'poe1' && gemIdLower === 'poe1_animateweaponalty';
  // UniqueAnimatedWeapon (Data/Minions.lua): MonsterUnique5 and MonsterUnique8.
  // The profile already includes the latter's 33% more attack speed.
  if (game === 'poe1' && (gemIdLower === 'poe1_manifestdancingdervishes' ||
      input.gemInst?.skillMinion === 'UniqueAnimatedWeapon')) {
    for (const value of [70, -33]) {
      minionDb.addMod({ name: 'Damage', type: 'MORE', value, flags: value < 0 ? ModFlag.Attack : 0,
        keywordFlags: 0, source: 'Dancing Dervish' });
    }
  }
  const isPoe1RagingSpirit =
    game === 'poe1' &&
    (gemIdLower === 'poe1_summonragingspirit' ||
      gemIdLower === 'poe1_summonragingspiritaltx' ||
      minionBase.limitStat === 'ActiveRagingSpiritLimit');

  // Level-based base damage scaling:
  // - PoE 1 Holy Relic (`RelicTriggeredNova`, minion.lua:1013): spell effectiveness scales +2 reqLv/gemLv for L20..30 (~1.1445/lv) and +1 reqLv/gemLv above L30 (~1.07/lv).
  // - PoE 2 fallback profiles use the exact allied monster table at minionLevelTable[gemLevel].
  // - Default PoE 1 attack minions: POB_MINION_DAMAGE_GROWTH_PER_LEVEL (1.095).
  let levelDamageScale: number;
  // Special PoE 2 profiles are already scaled to the requested gem level.
  if (effLevel === baseLevel) {
    levelDamageScale = 1;
  } else if (isPoe1HolyRelic && effLevel > baseLevel) {
    const monsterLevel = (level: number) => level <= 30 ? 70 + (level - 20) * 2 : 90 + level - 30;
    const effectivenessAt = (level: number) => {
      const actorLevel = monsterLevel(level);
      return (3.885209 + 0.360246 * (actorLevel - 1)) *
        Math.pow(1.057900000363588, actorLevel - 1);
    };
    levelDamageScale = effectivenessAt(effLevel) / effectivenessAt(baseLevel);
  } else if (game === 'poe2') {
    levelDamageScale = poe2MinionDamageAtLevel(effLevel) / poe2MinionDamageAtLevel(baseLevel);
  } else {
    levelDamageScale = Math.pow(POB_MINION_DAMAGE_GROWTH_PER_LEVEL, effLevel - baseLevel);
  }

  // Sync parent VirulenceStack multiplier onto minionDb for Herald of Agony (`actor = "parent"` in PoB1 act_dex.lua)
  if (isPoe1HeraldOfAgony && input.playerDb) {
    const pMults = input.playerDb.getEvalContext().multipliers;
    const pVir = pMults.VirulenceStack ?? pMults.VirulenceStacks ?? 0;
    const mMults = minionDb.getEvalContext().multipliers;
    if (pVir > 0 && !(mMults.VirulenceStack && mMults.VirulenceStack > 0)) {
      minionDb.setMultiplier('VirulenceStack', pVir);
    }
  }

  const minionSkillTypes = game === 'poe2' ? minionBase.minionSkillTypes : undefined;
  const hasSpellType = minionSkillTypes?.includes('Spell') ?? false;
  const isSpell = isPoe1HolyRelic || hasSpellType
    ? true
    : minionBase.isSpell ??
      Boolean(minionBase.castTime && minionBase.castTime > 0 && minionBase.attacksPerSecond <= 0);
  const defaultMinionFlags = isPoe1HolyRelic
    ? ModFlag.Spell | ModFlag.Area | ModFlag.Hit
    : isPoe1HeraldOfAgony || isPoe1RangedAnimateWeapon
      ? ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit
      : (isSpell ? ModFlag.Spell : ModFlag.Attack | ModFlag.Melee) | ModFlag.Hit;
  const defaultMinionKwFlags = isPoe1HolyRelic
    ? KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit
    : isPoe1HeraldOfAgony || isPoe1RangedAnimateWeapon
      ? KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit
      : KeywordFlag.Minion | KeywordFlag.Hit | (isSpell ? KeywordFlag.Spell : KeywordFlag.Attack);
  const spellFlags = hasSpellType ? ModFlag.Spell | ModFlag.Cast : 0;
  const areaFlag = minionSkillTypes?.includes('Area') ? ModFlag.Area : 0;
  const coldKeyword = minionSkillTypes?.includes('Cold') ? KeywordFlag.Cold : 0;
  const zombieSlam = definition?.id === 'poe1_raisezombiealtx' && input.gemInst?.skillMinionSkill === 2;
  const flags = (input.flags ?? ((minionBase.modFlags ?? defaultMinionFlags) | spellFlags | areaFlag)) |
    (zombieSlam ? ModFlag.Area : 0);
  const kwFlags = input.keywordFlags ?? ((minionBase.keywordFlags ?? defaultMinionKwFlags) |
    (hasSpellType ? KeywordFlag.Spell : 0) | coldKeyword);
  if (zombieSlam) {
    const context = minionDb.getEvalContext();
    minionDb.setEvalContext({ ...context, skillId: 'ZombieSlam', skillName: 'Slam', summonSkillName: definition.name.en });
    const source = 'Minion: Slam';
    minionDb.addMods([
      { name: 'Damage', type: 'MORE', value: 50, flags: 0, keywordFlags: 0, source },
      { name: 'Speed', type: 'MORE', value: -25, flags: 0, keywordFlags: 0, source },
    ]);
  }
  if (game === 'poe1' && minionDb.flag('Condition:Adrenaline', flags, kwFlags)) {
    minionDb.setCondition('Adrenaline', true);
    const effect = Math.max(0, (1 + minionDb.sum('INC', ['AdrenalineEffect', 'BuffEffectOnSelf']) / 100) * minionDb.more('AdrenalineEffect'));
    const source = 'Adrenaline';
    minionDb.addMods([
      { name: 'Damage', type: 'INC', value: Math.floor(100 * effect), flags: 0, keywordFlags: 0, source },
      { name: 'Speed', type: 'INC', value: Math.floor(25 * effect), flags: 0, keywordFlags: 0, source },
      { name: 'PhysicalDamageReduction', type: 'BASE', value: Math.floor(10 * effect), flags: 0, keywordFlags: 0, source },
    ]);
  }
  if (game === 'poe2') {
    const ctx = minionDb.getEvalContext();
    minionDb.setEvalContext({ ...ctx, actorStats: { ...ctx.actorStats, parent: input.playerDb?.getEvalContext().stats ?? {} } });
    for (const [name, mods] of minionDb.entriesByPrefix('')) {
      for (const modifier of mods) {
        const prefix = 'mech:poe2.minion_offering:';
        if (typeof modifier.value !== 'number' || (modifier.sourceId === undefined
          ? !modifier.source.endsWith('[Minion Offering]') : !modifier.sourceId.startsWith(prefix))) continue;
        const offering = modifier.sourceId === undefined
          ? Object.keys(input.offeringSupportEffects ?? {}).find(name =>
              modifier.source === `Aura/Buff: ${name} [Minion Offering]` || modifier.source.startsWith(`Aura/Buff: ${name} (`))
          : getGemById('poe2', modifier.sourceId.slice(prefix.length))?.name.en;
        const supportEffect = offering ? input.offeringSupportEffects?.[offering] ?? 1 : 1;
        const effect = Math.max(0, supportEffect + (input.playerDb?.sum('INC', 'OfferingEffect') ?? 0) / 100);
        if (effect === 1) continue;
        minionDb.addMod({ ...modifier, name, value: Math.floor(modifier.value * effect) - modifier.value, sourceId: 'mech:poe2.offering_effect', source: `${modifier.source} Buff/Offering effect` });
      }
    }
    if (minionDb.flag('Gigantic')) {
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: 20, flags: 0, keywordFlags: 0, source: 'Minion: Gigantic' });
    }
    if (minionBase.poe2MonsterDamage) {
      const monsterDamage = POE2_MONSTER_DAMAGE[effLevel * 2 - 1]!;
      const fixup = Math.round(poe2MinionDamageAtLevel(effLevel) / monsterDamage * 1.25 * 100) / 100;
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: (fixup - 1) * 100, flags: 0, keywordFlags: 0, source: 'Monster: Allied Spectre and Beast damage fixup' });
    }
    if (minionBase.limitStat === SKITTERING_STONE.limit) {
      const source = 'Minion: Skittering Stone';
      minionDb.addMod({ name: 'Damage', type: 'INC', value: 1, flags: 0, keywordFlags: 0, source,
        tags: [{ type: 'PerStat', stat: 'Str', actor: 'parent', div: 1 }] });
      minionDb.addMod({ name: 'StunDuration', type: 'OVERRIDE', value: SKITTERING_STONE.stunDuration, flags: 0, keywordFlags: 0, source });
    }
    applyPoe2SpectreCombatMods(minionDb, input.gemInst);
    if (input.gemInst?.gemId && !minionDb.flag('SquireLifeAppliesToToughness')) {
      // The cloned bus initially inherits player stats. PerStat without actor
      // on a MinionModifier belongs to this individual summon.
      minionDb.setStat('Life', poe2MinionLife(input.gemInst, effLevel, minionDb).life);
    }
    // CalcPerform enables recent-hit conditions on the damaging minion actor itself.
    minionDb.setCondition('HitRecently', true);
    if (isSpell) minionDb.setCondition('HitSpellRecently', true);
    const playerDb = input.playerDb?.clone();
    if (input.enemyMarked !== undefined) playerDb?.setCondition('EnemyMarked', input.enemyMarked);
    // Necromantic Conduit grants the same scaled Unholy Might buff to allies.
    const commandMight = input.gemInst?.instanceId && minionDb.flag('CommandUnholyMight:' + input.gemInst.instanceId);
    const minionInPresence = !hiddenMonster && input.minionInPresence !== false;
    playerDb?.setCondition('MinionInPresence', minionInPresence);
    const conduit = minionInPresence && (playerDb?.flag('MinionUnholyMight') ||
      (playerDb?.flag('Poe2UnholyMight') && !playerDb.getEvalContext().conditions.LowMana));
    if (input.minionUnholyMight || commandMight || conduit) {
      const effect = Math.max(0, 1 + (playerDb?.sum('INC', 'UnholyMightEffect') ?? 0) / 100);
      const selfEffect = Math.max(0, 1 + minionDb.sum('INC', 'BuffEffectOnSelf') / 100);
      minionDb.addMod({ name: 'DamageGainAsChaos', type: 'BASE', value: 30 * effect * selfEffect, flags: 0, keywordFlags: 0, source: 'Parent: Unholy Might' });
    }
    if (input.persistentMinionTypes !== undefined) {
      minionDb.setMultiplier('PersistentMinionTypes', input.persistentMinionTypes);
      playerDb?.setMultiplier('PersistentMinionTypes', input.persistentMinionTypes);
    }
    if (input.persistentUndeadMinionTypes !== undefined) {
      minionDb.setMultiplier('PersistentUndeadMinionTypes', input.persistentUndeadMinionTypes);
      playerDb?.setMultiplier('PersistentUndeadMinionTypes', input.persistentUndeadMinionTypes);
    }
    if (input.equipmentAugments) {
      playerDb?.setMultiplier('IdolsInEquipment', input.equipmentAugments.idols);
      playerDb?.setMultiplier('NonIdolAugmentsInEquipment', input.equipmentAugments.nonIdols);
      if (input.equipmentAugments.runes !== undefined) {
        playerDb?.setMultiplier('SocketedRune', input.equipmentAugments.runes);
      }
    }
    const companion = /poe2_(?:summonbeast|tamebeast|wildprotector|wolfpack|werewolfpack|summoncompanion|summonsquire)/.test(gemIdLower) ||
      isPoe2CompanionGemId(gemIdLower) ||
      Boolean(minionDb.getEvalContext().conditions.Companion);
    if (playerDb) {
      for (const [stat, mods] of playerDb.entriesByPrefix('Ally')) {
        if ((stat === 'AllyAttackSpeed' && isSpell) || (stat === 'AllySpeed' && !minionInPresence)) continue;
        const target = stat === 'AllyAttackSpeed' ? 'Speed' : stat.slice('Ally'.length);
        const defence = /^(?:ElementalResist|ChaosResist|FireResist|ColdResist|LightningResist|Armour|Evasion|EnergyShield|MovementSpeed|LifeRegen|LifeRegenPercent)$/.test(target);
        if (defence ? !minionInPresence :
          !/^(?:Damage|Speed|CritChance|CritMultiplier|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max)|DamageGainAs(?:Fire|Cold|Lightning|Chaos))$/.test(target)) continue;
        for (const type of ['BASE', 'INC', 'MORE'] as const) {
          if (!mods.some(m => m.type === type)) continue;
          const value = type === 'MORE' ? (playerDb.more(stat, flags, kwFlags) - 1) * 100 : playerDb.sum(type, stat, flags, kwFlags);
          if (value === 0) continue;
          minionDb.addMod({ name: target, type, value, flags: 0, keywordFlags: 0, source: `Parent: ${stat}` });
        }
      }
    }
    if (companion && playerDb) {
      for (const [stat, mods] of playerDb.entriesByPrefix('Companion')) {
        const target = stat.startsWith('CompanionGainAs')
          ? stat.replace('CompanionGainAs', 'DamageGainAs')
          : stat.slice('Companion'.length).replace(/^AreaofEffect$/, 'AreaOfEffect');
        const offenceTarget = ['Damage', 'Speed', 'CritChance', 'CritMultiplier', 'PoisonChance', 'BleedChance', 'IgniteChance', 'DamageGainAsCold', 'DamageGainAsFire', 'DamageGainAsLightning', 'DamageGainAsChaos'].includes(target);
        const defenceTarget = /^(?:ElementalResist|ChaosResist|FireResist|ColdResist|LightningResist|Life|MovementSpeed|Armour|Evasion|EnergyShield|LifeRegen|LifeRegenPercent|AreaOfEffect)$/.test(target);
        if (!offenceTarget && !defenceTarget) continue;
        for (const type of ['BASE', 'INC', 'MORE'] as const) {
          if (!mods.some(m => m.type === type)) continue;
          const value = type === 'MORE' ? (playerDb.more(stat, flags, kwFlags) - 1) * 100 : playerDb.sum(type, stat, flags, kwFlags);
          if (value === 0) continue;
          minionDb.addMod({ name: target, type, value, flags: 0, keywordFlags: 0, source: `Parent: ${stat}` });
        }
      }
    }
    if (companion && input.gemInst?.gemId && !minionDb.flag('SquireLifeAppliesToToughness')) {
      minionDb.setStat('Life', poe2MinionLife(input.gemInst, effLevel, minionDb).life);
    }
    if (action?.commandable) {
      // Muster explicitly reads the parent multiplier. At your Command has an
      // actor-local multiplier in upstream ModCache, which is zero on the minion.
      const commandDb = minionDb.clone();
      commandDb.setMultiplier('PersistentMinionTypes', 0);
      commandDb.setMultiplier('PersistentUndeadMinionTypes', 0);
      minionDb.addMod({ name: 'Damage', type: 'INC', value: (playerDb?.sum('INC', 'MinionCommandDamage') ?? 0) + commandDb.sum('INC', 'CommandDamage', flags, kwFlags), flags: 0, keywordFlags: 0, source: 'Parent: Command skill damage' });
      minionDb.addMod({ name: 'CooldownRecovery', type: 'INC', value: minionDb.sum('INC', 'CooldownRecoveryRateforCommandSkills', flags, kwFlags), flags: 0, keywordFlags: 0, source: 'Minion: Command skill cooldown recovery' });
    }
    // Rage belongs to the minion actor; player Rage must not supply this bonus.
    if (minionDb.flag('Condition:CanGainRage') || minionDb.flag('CanGainRage')) {
      const rage = minionDb.getEvalContext().multipliers.Rage ?? 30;
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: rage, flags: ModFlag.Attack, keywordFlags: 0, source: 'Minion: Rage' });
    }
    const sharePct = (input.playerDb?.sum('BASE', 'AlliesGainMainHandDamagePct') ?? 0) +
      (companion ? input.playerDb?.sum('BASE', 'CompanionGainMainHandDamagePct') ?? 0 : 0);
    if (sharePct > 0 && input.mainWeaponStats) {
      for (const dt of DAMAGE_TYPES) {
        const range = dt === 'Physical'
          ? [input.mainWeaponStats.physicalMin, input.mainWeaponStats.physicalMax]
          : input.mainWeaponStats.elementalDamage?.[dt];
        if (!range) continue;
        for (const [i, suffix] of ['Min', 'Max'].entries()) {
          minionDb.addMod({ name: `${dt}${suffix}`, type: 'BASE', value: Math.floor(range[i]! * sharePct / 100), flags: ModFlag.Attack, keywordFlags: 0, source: 'Parent: Main Hand Damage' });
        }
      }
    }
  }
  const poe2Command = action
    ? resolvePoe2CommandCadence(
        action,
        Math.max(0.01, (1 + minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) * minionDb.more('CooldownRecovery', flags, kwFlags)),
      )
    : undefined;
  const nonDamaging = action?.damaging === false;
  if (nonDamaging) {
    for (const dt of DAMAGE_TYPES) {
      minionDb.addMod({ name: `DealNo${dt}`, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Minion: Non-damaging command action' });
    }
  }
  // Upstream PoB1 `minion.lua`: RelicTriggeredNova has `damageEffectiveness = 2.5` (250%)
  const effectiveness =
    (minionBase.damageEffectivenessPct ?? (isPoe1HolyRelic ? 250 : 100)) / 100;

  const repeats = game === 'poe1' ? poe1RepeatPlan(minionDb, flags, kwFlags) : undefined;
  if (repeats && repeats.damage !== 1) {
    minionDb.addMod({ name: 'Damage', type: 'MORE', value: (repeats.damage - 1) * 100,
      flags: ModFlag.Hit, keywordFlags: 0, source: minionDb.getEvalContext().conditions.alwaysFinalRepeat
        ? 'Minion Repeats (Final)' : 'Minion Repeats (Average)' });
    if (!input.skillData?.cannotPoisonAlreadyPoisoned && !minionDb.flag('CannotPoisonAlreadyPoisoned', flags, kwFlags)) {
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: (repeats.damage - 1) * 100,
        flags: ModFlag.Ailment, keywordFlags: KeywordFlag.Poison, source: 'Minion Repeats (Poison)' });
    }
  }

  // Step A: Base Min/Max damage scaled by level + added flat minion damage
  const baseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const baseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };

  if (minionBase.physicalMin > 0 || minionBase.physicalMax > 0) {
    baseMin.Physical += minionBase.physicalMin * levelDamageScale;
    baseMax.Physical += minionBase.physicalMax * levelDamageScale;
  } else if (minionBase.baseDamage?.Physical) {
    baseMin.Physical += minionBase.baseDamage.Physical[0] * levelDamageScale;
    baseMax.Physical += minionBase.baseDamage.Physical[1] * levelDamageScale;
  } else if (isPoe1RangedAnimateWeapon && !animatedWeapon) {
    // Upstream PoB1 default animated ranged weapon (Wand/Lingering Blade: 25-47 base phys, 1.5 APS, 8% crit)
    baseMin.Physical += 25;
    baseMax.Physical += 47;
  }

  for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
    const range = minionBase.elementalDamage?.[dt] ?? minionBase.baseDamage?.[dt];
    if (range) {
      baseMin[dt] += range[0] * levelDamageScale;
      baseMax[dt] += range[1] * levelDamageScale;
    }
  }

  for (const dt of DAMAGE_TYPES) {
    const addMin = minionDb.sum('BASE', `${dt}Min`, flags, kwFlags);
    const addMax = minionDb.sum('BASE', `${dt}Max`, flags, kwFlags);
    baseMin[dt] += addMin * effectiveness;
    baseMax[dt] += addMax * effectiveness;
  }

  // Share the player kernel: innate minion conversion is the skill stage,
  // and PoE 2 gains read only the converted snapshot and are merged once.
  const { packets, poe2GainPackets } = convertDamage({
    game, baseMin, baseMax,
    damageGainIsOnlyCold: minionDb.flag('DamageGainIsOnlyCold', flags, kwFlags),
    sum(names) {
      return (typeof names === 'string' ? [names] : names).reduce((total, name) => {
        const match = name.match(/^Skill(Physical|Lightning|Cold|Fire|Chaos)DamageConvertTo(Physical|Lightning|Cold|Fire|Chaos)$/);
        const innate = match ? minionBase.conversions?.[`${match[1]}To${match[2]}` as `${DamageType}To${DamageType}`] : undefined;
        // The spirit's monster modifier is global conversion, so it shares
        // the remaining physical damage with effects such as Unholy Might.
        const inherent = isPoe1RagingSpirit && name === 'PhysicalDamageConvertToFire' ? 100 : innate ?? 0;
        // PoE 1 has only source-specific skill queries; minion skills also
        // accept the generic compiled skill conversion bucket.
        const generic = match && game === 'poe1' ? minionDb.sum('BASE', `SkillDamageConvertTo${match[2]}`, flags, kwFlags) : 0;
        return total + minionDb.sum('BASE', name, flags, kwFlags) + inherent + generic;
      }, 0);
    },
  });
  for (const type of DAMAGE_TYPES) {
    for (const [mask, [min, max]] of poe2GainPackets[type]) addDamagePacket(packets, type, mask, min, max);
  }

  // Final converted base averages & ranges (for PoE 1 ailments & top-roll selection)
  const convertedBaseAvg: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  const convertedBaseRange: Record<DamageType, [number, number]> = {
    Physical: [0, 0],
    Lightning: [0, 0],
    Cold: [0, 0],
    Fire: [0, 0],
    Chaos: [0, 0],
  };
  for (const dt of DAMAGE_TYPES) {
    for (const [mn, mx] of packets[dt].values()) {
      convertedBaseRange[dt][0] += mn;
      convertedBaseRange[dt][1] += mx;
      convertedBaseAvg[dt] += (mn + mx) / 2;
    }
  }

  // Step C: Minion Accuracy / Hit Chance
  // In PoE 2 (patch 0.3.0+, CalcPerform.lua:1287-1292), `calcOffence` grants `CannotBeEvaded` to
  // minionDb unless `MinionAccuracyEqualsAccuracy` is active; direct calls without that flag
  // still evaluate accuracy vs enemy evasion (e.g., lucky-crit accuracy ordering tests).
  let hitChance = 100;
  const enemyEva = Math.max(
    0,
    ((enemyConfig?.enemyEvasion ?? 0) + enemyDb.sum('BASE', 'Evasion')) *
      Math.max(0, 1 + enemyDb.sum('INC', 'Evasion') / 100) *
      enemyDb.more('Evasion'),
  );
  const inheritedPlayerAcc = Boolean(input.playerDb?.flag('MinionAccuracyEqualsAccuracy') || minionDb.flag('AccuracyEqualsAccuracy'));
  const alwaysHits = minionDb.flag(['HitsCantBeEvaded', 'CannotBeEvaded'], flags, kwFlags);
  let accuracyRating: number | undefined;
  if (!isSpell && (game !== 'poe1' || inheritedPlayerAcc) && enemyEva > 0 && !alwaysHits) {
    const monsterLv = effLevel <= 20 ? Math.round(4 + effLevel * 3.3) : 70 + (effLevel - 20) * 2;
    const baseAcc = (inheritedPlayerAcc ? inheritedAccuracy(input.playerDb, game) : Math.round(200 * Math.pow(1.07, monsterLv)))
      + minionDb.sum('BASE', 'Accuracy', flags, kwFlags);
    const acc = Math.max(1, minionDb.override('Accuracy', flags, kwFlags) ??
      (baseAcc * Math.max(0, 1 + minionDb.sum('INC', 'Accuracy', flags, kwFlags) / 100) * minionDb.more('Accuracy', flags, kwFlags)));
    accuracyRating = Math.round(acc);
    const rawHit = (acc / (acc + Math.pow(enemyEva / 5, 0.9))) * 125;
    hitChance = clamp(Math.round(rawHit), 5, 100);
  }

  if (nonDamaging) hitChance = 0;

  // Step D: Minion Crit Chance & Crit Multiplier
  const neverCrit = nonDamaging || minionDb.flag('NeverCrit', flags, kwFlags);
  const noCritExtra = minionDb.flag('NoCritExtraDamage', flags, kwFlags);
  const enemyCritBonus = enemyDb.sum('BASE', 'SelfCritChance', flags, kwFlags);
  const enemyCritMulti = enemyDb.sum('BASE', 'SelfCritMultiplier', flags, kwFlags);
  const innateCrit = nonDamaging
    ? 0
    : isPoe1RangedAnimateWeapon && !animatedWeapon && minionBase.critChance === 5 ? 8 : minionBase.critChance;
  const baseCrit = Math.max(
    0,
    innateCrit +
      minionDb.sum('BASE', ['BaseCritChance', 'CritChance'], flags, kwFlags) +
      (game === 'poe1' ? enemyCritBonus : 0),
  );
  const critInc = minionDb.sum('INC', 'CritChance', flags, kwFlags) +
    (game === 'poe1' ? enemyDb.sum('INC', 'SelfCritChance', flags, kwFlags) : 0);
  const critMore = minionDb.more('CritChance', flags, kwFlags);

  let critChance: number;
  let critMultiplier: number;
  let effectiveCritMultiplier: number;

  const critOverride = minionDb.override('CritChance', flags, kwFlags);

  if (game === 'poe2') {
    // Base bonus is `minionBase.critMultiplier - 100` (e.g. 130 -> +30% bonus, or 200 -> +100% bonus).
    // `computePoe2CritMultiplier` starts at 100, so offset `flatBonusPct` relative to 100.
    const minionBaseBonusOffset = minionBase.critMultiplier - 200;
    const flatCritBonus =
      minionBaseBonusOffset +
      minionDb.sum('BASE', ['CritMultiplier', 'CritDamageBonusFlat'], flags, kwFlags);
    const incCritBonus = minionDb.sum('INC', ['CritDamageBonusInc', 'CritMultiplier'], flags, kwFlags);
    const moreCritBonus = minionDb.more(['CritDamageBonusInc', 'CritMultiplier'], flags, kwFlags);
    const runtimeMaxCritChance = getGameRuntimeConstants(game).maxCritChance;
    const critChanceCap =
      minionDb.override('CritChanceCap', flags, kwFlags) ??
      (runtimeMaxCritChance < 100 ? runtimeMaxCritChance : null);

    const poe2Crit = computePoe2CritMultiplier({
      baseCritChance: baseCrit,
      incCritChancePct: critInc,
      moreCritChanceMult: critMore,
      enemyCritChance: enemyCritBonus,
      ...(critOverride !== null ? { critChanceOverride: critOverride } : {}),
      ...(critChanceCap !== null ? { critChanceCap } : {}),
      flatBonusPct: flatCritBonus,
      incBonusPct: incCritBonus,
      moreBonusMult: moreCritBonus,
      enemyExtraCritFlatPct: enemyCritMulti,
      luckyCrit: minionDb.flag('CritChanceIsLucky', flags, kwFlags),
      accuracyHitChancePct: isSpell ? undefined : hitChance,
      neverCrit,
      noCritMultiplier: noCritExtra,
    });
    const effPoe2Crit = poe2Crit.effectiveCritChance;
    critChance = round2(effPoe2Crit);
    critMultiplier = neverCrit ? 0 : Math.round(poe2Crit.critMultiplierPct);
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, poe2Crit.critMultiplierPct / 100 - 1);
  } else {
    const preCrit = neverCrit
      ? 0
      : critOverride !== null
        ? clamp(critOverride, 0, 100)
        : clamp(baseCrit * Math.max(0, 1 + critInc / 100) * critMore, 0, 100);
    critChance = round2(preCrit * (isSpell ? 1 : hitChance / 100));
    critMultiplier = neverCrit
      ? 0
      : noCritExtra
        ? 100
        : Math.max(100, Math.round(minionBase.critMultiplier + minionDb.sum('BASE', 'CritMultiplier', flags, kwFlags) + enemyCritMulti));
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, critMultiplier / 100 - 1);
  }

  // Step E: Scaled Hit Damage + Enemy Mitigation (Resistances, Curses, Penetration, Armour, Damage Taken)
  if (!isSpell && minionDb.flag('SpellDamageAppliesToAttacks', flags, kwFlags)) {
    const convPct = Math.max(100, minionDb.max('ImprovedSpellDamageAppliesToAttacks', flags, kwFlags) ??
      minionDb.sum('BASE', 'ImprovedSpellDamageAppliesToAttacks', flags, kwFlags));
    const spellOnlyInc = minionDb.sum('INC', 'Damage', ModFlag.Spell, KeywordFlag.Spell) -
      minionDb.sum('INC', 'Damage');
    const value = Math.trunc(spellOnlyInc * convPct / 100);
    if (value !== 0) {
      minionDb.addMod({ name: 'Damage', type: 'INC', value, flags: ModFlag.Attack,
        keywordFlags: 0, source: 'Spell Damage Applies to Attacks' });
    }
    // PoE 1 Strength inherently grants Melee Physical Damage, so Iron Will / Iron Grip share that
    // single bonus and must be deduplicated when SpellDamageAppliesToAttacks is active.
    // PoE 2 Strength grants zero inherent damage; Irongrasp's Iron Will (Spell Damage per 2 Str)
    // and Iron Grip (Projectile Attack Damage per 2 Str) are independent modifiers that intentionally
    // both scale Projectile hits alongside Crown of Eyes (verified against PoE 2 1.0 in-game sheets).
    if (game === 'poe1' && minionDb.flag('IronWill')) {
      // The inherited stat context can contain the player's Strength bonus.
      // Only remove a bonus that the minion actually has on its own damage bus.
      const strengthBonus = minionDb.calcStat('PhysicalDamage', flags, kwFlags).sources
        .filter(mod => mod.type === 'INC' && /^(?:Strength|Iron Grip) \(/.test(mod.source))
        .reduce((total, mod) => total + Number(mod.value), 0);
      if (strengthBonus > 0) {
        minionDb.addMod({ name: 'PhysicalDamage', type: 'INC', value: -strengthBonus, flags: ModFlag.Attack,
          keywordFlags: 0, source: 'Iron Will (Strength Dedup)' });
      }
    }
  }
  const doubleDamageBasePct = minionDb.sum('BASE', 'DoubleDamageChance', flags, kwFlags) + (repeats?.doubleChance ?? 0);
  const doubleDamageOnCritPct = minionDb.sum('BASE', 'DoubleDamageChanceOnCrit', flags, kwFlags);
  const doubleDamagePct = clamp(doubleDamageBasePct + (doubleDamageOnCritPct * critChance) / 100, 0, 100);
  const tripleDamagePct = clamp(minionDb.sum('BASE', 'TripleDamageChance', flags, kwFlags), 0, 100);
  const doubleDamageMult =
    1 + (tripleDamagePct / 100) * 2 + (Math.max(0, Math.min(100 - tripleDamagePct, doubleDamagePct)) / 100);
  const dealNoPhys = minionDb.flag('DealNoPhysical', flags, kwFlags);
  const dealNoFire = minionDb.flag('DealNoFire', flags, kwFlags);
  const dealNoCold = minionDb.flag('DealNoCold', flags, kwFlags);
  const dealNoLight = minionDb.flag('DealNoLightning', flags, kwFlags);
  const dealNoEle =
    minionDb.flag('DealNoElemental', flags, kwFlags) ||
    (dealNoFire && dealNoCold && dealNoLight);
  const dealNoChaos = minionDb.flag('DealNoChaos', flags, kwFlags);
  const dealNoNonFire = minionDb.flag('DealNoNonFire', flags, kwFlags);

  const enemyGlobalTaken =
    enemyDb.sum('INC', 'DamageTaken', flags, kwFlags) +
    ((flags & ModFlag.Projectile) !== 0 ? enemyDb.sum('INC', 'ProjectileDamageTaken', flags, kwFlags) : 0) +
    ((flags & ModFlag.Area) !== 0 ? enemyDb.sum('INC', 'AreaDamageTaken', flags, kwFlags) : 0);
  const enemyGlobalTakenMore = enemyDb.more('DamageTaken', flags, kwFlags);
  const enemyMaxRes = enemyConfig?.enemyMaxResist ?? 75;
  const enemyArmour = Math.max(
    0,
    ((enemyConfig?.enemyArmour ?? 0) + enemyDb.sum('BASE', 'Armour')) *
      Math.max(0, 1 + enemyDb.sum('INC', 'Armour') / 100) *
      enemyDb.more('Armour'),
  );

  const damageByType = emptyDamageRanges();
  const ailmentRolls = emptyDamageRanges();
  const preMitigationHitByType: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  let totalAvgHit = 0;

  for (const dt of DAMAGE_TYPES) {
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

    let rawMin = 0;
    let rawMax = 0;
    for (const [mask, [pMin, pMax]] of packets[dt].entries()) {
      const statNames: string[] = ['Damage'];
      if ((mask & ELE_MASK) !== 0) statNames.push('ElementalDamage');
      for (const srcType of DAMAGE_TYPES) {
        if ((mask & DMG_BIT[srcType]) !== 0) {
          statNames.push(`${srcType}Damage`);
        }
      }
      const inc = minionDb.sum('INC', statNames, flags, kwFlags);
      const more = minionDb.more(statNames, flags, kwFlags);
      const mult = Math.max(0, 1 + inc / 100) * more;
      rawMin += pMin * mult;
      rawMax += pMax * mult;
    }
    const minMore = minionDb.more(['MinDamage', `Min${dt}Damage`, `${dt}MinDamage`], flags, kwFlags);
    const maxMore = minionDb.more(['MaxDamage', `Max${dt}Damage`, `${dt}MaxDamage`], flags, kwFlags);
    rawMin *= minMore;
    rawMax *= maxMore;
    if (isPoe1Guardian || animatedWeapon || spider ||
      (game === 'poe2' && (action?.roundHitRolls || minionBase.poe2MonsterDamage || minionBase.limitStat === SKITTERING_STONE.limit))) {
      // CalcOffence.lua rounds final min/max hit rolls per type before mitigation.
      rawMin = Math.round(rawMin);
      rawMax = Math.round(rawMax);
    }

    const rawAvg = (rawMin + rawMax) / 2;
    preMitigationHitByType[dt] = rawAvg * effectiveCritMultiplier * doubleDamageMult;

    let enemyFactor = 1;
    let typeTakenInc = enemyGlobalTaken;
    let typeTakenMore = enemyGlobalTakenMore;

    if (dt === 'Physical') {
      typeTakenInc += enemyDb.sum('INC', 'PhysicalDamageTaken', flags, kwFlags);
      typeTakenMore *= enemyDb.more('PhysicalDamageTaken', flags, kwFlags);
      if (enemyArmour > 0 && rawAvg > 0) {
        const pdrCap = 0.75;
        const pdrNonCrit = Math.min(
          pdrCap,
          enemyArmour / (enemyArmour + ruleset.armourFormulaFactor * rawAvg * doubleDamageMult),
        );
        const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
        if (critFrac > 0 && critFactor > 1) {
          const pdrCrit = Math.min(
            pdrCap,
            enemyArmour / (enemyArmour + ruleset.armourFormulaFactor * rawAvg * doubleDamageMult * critFactor),
          );
          const weightedPhys = (1 - critFrac) * (1 - pdrNonCrit) + critFrac * critFactor * (1 - pdrCrit);
          enemyFactor = weightedPhys / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - pdrNonCrit;
        }
      }
    } else if (isEle) {
      typeTakenInc += enemyDb.sum('INC', ['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      typeTakenMore *= enemyDb.more(['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      const cfgRes =
        dt === 'Fire'
          ? (enemyConfig?.enemyFireResist ?? 0)
          : dt === 'Cold'
            ? (enemyConfig?.enemyColdResist ?? 0)
            : (enemyConfig?.enemyLightningResist ?? 0);
      const resNames = [`${dt}Resist`, 'ElementalResist'];
      const ovRes = enemyDb.override(`${dt}Resist`, flags, kwFlags);
      const rawBaseRes =
        ovRes !== null
          ? ovRes
          : (cfgRes + enemyDb.sum('BASE', resNames, flags, kwFlags)) *
            Math.max(0, 1 + enemyDb.sum('INC', resNames, flags, kwFlags) / 100) *
            enemyDb.more(resNames, flags, kwFlags);
      const baseRes = Math.min(enemyMaxRes, rawBaseRes);
      const pen = minionDb.sum('BASE', [`${dt}Penetration`, 'ElementalPenetration'], flags, kwFlags);
      const effRes = clamp(baseRes - pen, -200, enemyMaxRes);
      const invertChance = game === 'poe1' ? clamp(minionDb.sum('BASE', 'InvertEleResChance', flags, kwFlags), 0, 100) / 100 : 0;
      enemyFactor = (1 - effRes / 100) * (1 - invertChance) +
        (1 - (-baseRes - pen) / 100) * invertChance;
    } else {
      typeTakenInc += enemyDb.sum('INC', 'ChaosDamageTaken', flags, kwFlags);
      typeTakenMore *= enemyDb.more('ChaosDamageTaken', flags, kwFlags);
      const ovRes = enemyDb.override('ChaosResist', flags, kwFlags);
      const rawBaseRes =
        ovRes !== null
          ? ovRes
          : ((enemyConfig?.enemyChaosResist ?? 0) + enemyDb.sum('BASE', 'ChaosResist', flags, kwFlags)) *
            Math.max(0, 1 + enemyDb.sum('INC', 'ChaosResist', flags, kwFlags) / 100) *
            enemyDb.more('ChaosResist', flags, kwFlags);
      const baseRes = Math.min(enemyMaxRes, rawBaseRes);
      const pen = minionDb.sum('BASE', 'ChaosPenetration', flags, kwFlags);
      const effRes = clamp(baseRes - pen, -200, enemyMaxRes);
      enemyFactor = 1 - effRes / 100;
    }

    const finalMult = Math.max(0.05, enemyFactor) * Math.max(0, 1 + typeTakenInc / 100) * typeTakenMore;
    const min = rawMin * finalMult;
    const max = rawMax * finalMult;
    const avg = (min + max) / 2;
    // Overlapping poisons use the unrounded roll spread, before display rounding.
    ailmentRolls[dt] = { min, max, average: avg };
    damageByType[dt] = { min: Math.round(min), max: Math.round(max), average: round2(avg) };
    totalAvgHit += avg;
  }

  // Step F: Minion Attack / Cast Speed (or Cooldown-triggered Nova rate for PoE 1 Holy Relic)
  let baseSpeed: number;
  let speedExact: number;
  let uncappedSpeed: number;
  if (isPoe1HolyRelic) {
    const relicCooldown = POE1_MINION_PROFILES.HolyLivingRelic?.primarySkill?.cooldown ?? 0.3;
    baseSpeed = 1 / relicCooldown;
    const cdrInc = minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags);
    const cdrMore = minionDb.more('CooldownRecovery', flags, kwFlags);
    const rawCd = relicCooldown / Math.max(0.01, (1 + cdrInc / 100) * cdrMore);
    const quantizedCd = Math.max(
      POB_SERVER_TICK_SEC,
      Math.ceil(rawCd / POB_SERVER_TICK_SEC - 1e-9) * POB_SERVER_TICK_SEC,
    );
    uncappedSpeed = 1 / rawCd;
    speedExact = Math.min(1 / quantizedCd, input.relicTriggerHitRate ?? 1);
  } else {
    const profileAttackRate =
      isPoe1HeraldOfAgony && POE1_MINION_PROFILES.HeraldOfAgonySpiderPlated?.attackTime
        ? 1 / POE1_MINION_PROFILES.HeraldOfAgonySpiderPlated.attackTime
        : isPoe1RangedAnimateWeapon && !animatedWeapon && minionBase.attacksPerSecond === 1
          ? 1.5
          : undefined;
    baseSpeed =
      isSpell && minionBase.castTime && minionBase.castTime > 0
        ? 1 / minionBase.castTime
        : Math.max(0.01, profileAttackRate ?? minionBase.attacksPerSecond) *
          (1 + (minionBase.moreAttackSpeedPct ?? 0) / 100);
    uncappedSpeed = alternatingSpeed ??
      Math.max(0.01, baseSpeed * minionSpeedMultiplier(minionDb, flags, kwFlags, game === 'poe2' || spider));
    speedExact = uncappedSpeed;
    if (game === 'poe2' && !minionBase.minionSkillTypes?.includes('Channel')) {
      speedExact = Math.min(speedExact, 1 / POB_SERVER_TICK_SEC);
    }
  }

  const actionCooldown = action?.cooldown ?? minionBase.cooldown;
  if (!poe2Command && actionCooldown && actionCooldown > 0) {
    const recovery = Math.max(0.01, (1 + minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) * minionDb.more('CooldownRecovery', flags, kwFlags));
    const cooldown = Math.ceil(actionCooldown / recovery / POB_SERVER_TICK_SEC - 1e-9) * POB_SERVER_TICK_SEC;
    speedExact = Math.min(speedExact, 1 / cooldown);
  }

  // LightningGolemArcSummoned (Storm Orb) stores two uses with an eight-second
  // recharge. Its sustained rate is independent of the projectile spell's cast time.
  const stormOrb = game === 'poe1' && gemIdLower.startsWith('poe1_summonlightninggolem') &&
    (input.gemInst?.skillMinionSkill ?? 1) === 1;
  const selectedMinionCooldown = zombieSlam ? 6 : stormOrb ? 8 : game === 'poe1' ? Number(input.skillData?.minionCooldown ?? 0) : 0;
  if (selectedMinionCooldown > 0) {
    speedExact = Math.min(speedExact,
      Math.max(0.01, 1 + minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) *
      minionDb.more('CooldownRecovery', flags, kwFlags) / selectedMinionCooldown);
  }
  if (nonDamaging) speedExact = 0;
  else if (poe2Command) speedExact = poe2Command.speed;
  // Repeated hits use PoB's HitSpeed while Speed still reflects cooldown-limited use.
  const hitTimeOverride = poe2MinionBase?.hitTimeOverride;
  const hitRate = nonDamaging ? 0 : (poe2Command ? poe2Command.speed * poe2Command.hits : hitTimeOverride !== undefined ? 1 / hitTimeOverride : speedExact) * (repeats?.rate ?? 1);
  const avgHitWithCrit = totalAvgHit * effectiveCritMultiplier * doubleDamageMult;
  const minionDpsMultiplier =
    game === 'poe1'
      ? Number(input.skillData?.minionDpsMultiplier ?? 1)
      : resolvePoe2MinionDpsMultiplier(input.gemInst);
  const perMinionHitDps = avgHitWithCrit * hitRate * (hitChance / 100) * minionDpsMultiplier;

  // Step G: Minion Impale DPS (Physical Attack Minions)
  let perMinionImpaleDps = 0;
  const impaleChance = !isSpell ? clamp(minionDb.sum('BASE', 'ImpaleChance', flags, kwFlags), 0, 100) : 0;
  if (!isSpell && impaleChance > 0 && damageByType.Physical.average > 0) {
    const impaleEffect = minionDb.sum('INC', 'ImpaleEffect', flags, kwFlags);
    const maxImpaleHits = 5 + minionDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
    const physHitDps =
      damageByType.Physical.average * effectiveCritMultiplier * doubleDamageMult * hitRate * (hitChance / 100);
    perMinionImpaleDps = physHitDps * 0.1 * (1 + impaleEffect / 100) * maxImpaleHits * (impaleChance / 100);
  }

  // Step H: Active Minion Count
  const activeCount = input.activation?.cadence.kind === 'trigger' && !input.activation.usable
    ? 0 : resolveActiveMinionCount(input);

  // Step I: Per-minion & Group Ailments (Poison / Bleed / Ignite / skillData DoTs)
  let ailmentEnemyDb = enemyDb;
  const temporalChains = (mod: { sourceId?: string; source: string }) => mod.sourceId === undefined
    ? /Temporal Chains/i.test(mod.source) : mod.sourceId === 'mech:poe1.temporal_chains';
  if (game === 'poe1' && enemyDb.entriesByPrefix('BuffExpireFaster').some(([, mods]) =>
    mods.some(temporalChains))) {
    // Current PoE 1 Temporal Chains scales its expiration modifier with curse
    // effect. Minions use that modifier without the legacy boss correction.
    ailmentEnemyDb = new ModDB();
    const curseEffect = Math.max(0, 1 + (input.playerDb?.sum('INC', 'CurseEffect') ?? 0) / 100);
    for (const [, mods] of enemyDb.entriesByPrefix('')) {
      for (const mod of mods) {
        if (mod.sourceId === undefined ? mod.source === 'Temporal Chains (Boss Curse Effect)'
          : mod.sourceId === 'mech:poe1.temporal_chains_boss_correction') continue;
        ailmentEnemyDb.addMod(mod.name === 'BuffExpireFaster' && mod.type === 'MORE' &&
          typeof mod.value === 'number' && mod.value < 0 && temporalChains(mod)
          ? { ...mod, value: -Math.floor(-mod.value * curseEffect) } : mod);
      }
    }
    ailmentEnemyDb.setEvalContext(enemyDb.getEvalContext());
  }
  const perMinionAilments = computeAuthenticAilmentAndSkillDots({
    game,
    skillDb: minionDb,
    enemyDb: ailmentEnemyDb,
    baseDamageByType: convertedBaseAvg,
    baseDamageRangeByType: convertedBaseRange,
    baseDamagePacketsByType: packets,
    preMitigationHitByType,
    hitDamageRangeByType: ailmentRolls,
    flags,
    keywordFlags: kwFlags,
    speed: hitRate,
    hitChancePct: hitChance,
    critChancePct: critChance,
    critMultiplierPct: critMultiplier,
    isAttack: !isSpell,
    skillData: spider ? { ...input.skillData, duration: 4, poisonDurationIsSkillDuration: true } : input.skillData,
    isMinion: true,
    enemyConfig,
  });

  // Group ailment aggregation:
  // - PoE 1 infinite Poison stacks scale across all `activeCount` minions (capped by `maxStacks` if finite, e.g. PoE 2).
  // - Ignite does not stack across minions (strongest single ignite applies, or maxIgniteStacks).
  // - Bleed does not stack across minions unless Crimson Dance (which caps at 8 across combined hit rate).
  const totalPoisonDps = !Number.isFinite(perMinionAilments.poison.maxStacks)
    ? perMinionAilments.poison.totalDps * activeCount
    : perMinionAilments.poison.singleStackDps *
      Math.min(perMinionAilments.poison.maxStacks, perMinionAilments.poison.effectiveStacks * activeCount);

  const totalBleedDps = perMinionAilments.bleed.isCrimsonDance
    ? perMinionAilments.bleed.singleStackDps *
      Math.min(8, perMinionAilments.bleed.effectiveStacks * activeCount)
    : perMinionAilments.bleed.totalDps;

  const totalIgniteDps = perMinionAilments.ignite.totalDps;
  const totalSkillDotDps =
    input.skillData?.dotCanStack ? perMinionAilments.skillDot.totalDps * activeCount : perMinionAilments.skillDot.totalDps;

  const dotCap = 35_791_394;
  const perMinionTotalDps =
    perMinionHitDps +
    perMinionImpaleDps +
    Math.min(
      dotCap,
      perMinionAilments.poison.totalDps +
        perMinionAilments.bleed.totalDps +
        perMinionAilments.ignite.totalDps +
        perMinionAilments.skillDot.totalDps,
    );

  const cullPercent = game === 'poe1' && perMinionHitDps > 0
    ? clamp(Math.max(
      minionDb.max('CullPercent', flags, kwFlags) ?? 0,
      minionDb.sum('BASE', 'CullPercent', flags, kwFlags),
      minionDb.flag('CullingStrike', flags, kwFlags) ? 10 : 0,
    ), 0, 90)
    : 0;
  const cullMultiplier = 100 / (100 - cullPercent);
  const totalHitDps = perMinionHitDps * activeCount;
  const totalImpaleDps = perMinionImpaleDps * activeCount;
  const totalGroupDps =
    totalHitDps +
    totalImpaleDps +
    Math.min(dotCap, totalPoisonDps + totalBleedDps + totalIgniteDps + totalSkillDotDps);

  return {
    game,
    effLevel,
    levelDamageScale,
    activeCount,
    cullMultiplier,
    ...staticHealingFields,
    breakdownContext: {
      minionDb, enemyDb: ailmentEnemyDb, hitEnemyDb: enemyDb, flags, kwFlags, isSpell,
      baseSpeed, cooldownDriven: isPoe1HolyRelic, speedCapped: speedExact < uncappedSpeed,
      baseCritChance: innateCrit,
      baseCritMultiplier: minionBase.critMultiplier, critInc, critMore, doubleDamageMult,
      cannotBeEvaded: alwaysHits || (hitChance >= 100 && (game !== 'poe1' || !inheritedPlayerAcc)),
      accuracyRating, enemyEvasion: Math.round(enemyEva),
    },
    perMinion: {
      damageByType,
      averageHit: round2(avgHitWithCrit),
      speed: spider || stormOrb || poe2Command ? speedExact : round2(speedExact),
      hitChance,
      critChance,
      critMultiplier,
      effectiveCritMultiplier: round4(effectiveCritMultiplier),
      hitDps: round2(perMinionHitDps),
      impaleDps: round2(perMinionImpaleDps),
      poisonDps: perMinionAilments.poison.totalDps,
      bleedDps: perMinionAilments.bleed.totalDps,
      igniteDps: perMinionAilments.ignite.totalDps,
      skillDotDps: perMinionAilments.skillDot.totalDps,
      totalDps: round2((input.skillData?.minionShowAverage ? avgHitWithCrit : perMinionTotalDps) * cullMultiplier),
    },
    total: {
      hitDps: round2(totalHitDps),
      impaleDps: round2(totalImpaleDps),
      poisonDps: round2(totalPoisonDps),
      bleedDps: round2(totalBleedDps),
      igniteDps: round2(totalIgniteDps),
      skillDotDps: round2(totalSkillDotDps),
      totalDps: round2(totalGroupDps * cullMultiplier),
    },
    ailments: perMinionAilments,
  };
}
