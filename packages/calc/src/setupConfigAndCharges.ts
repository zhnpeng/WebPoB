import { applyEmbankmentAuras, applyPoe2BlockSupport } from './poe2/gemTagProducersPoe2.js';
import { MECHANIC_SOURCE } from './modDb.js';
import { applySelfCurses } from './poe2/itemCurses.js';
import { collectPoe2ExposureEffects } from './poe2/exposure.js';
/** Combat configuration, charge limits, Rage and late actor aliases. */
import type { BuildConfig, GemDefinition, GemInstance, SkillGroup, WeaponBaseStats } from '@webpob/core';
import type { AuraAndWatchersEyeResult } from './clusterAndReservation.js';
import { collectEquippedPoe2Charms, type ActiveCharmEvaluation, type ActiveFlaskEvaluation } from './equipmentAndFlasks.js';
import {
  CONFIG_FIELDS,
  FESTERING_WOUNDS_CONFIG_SPEC,
  POE1_BLOOD_CHARGES_CONFIG_SPEC,
  getBaseWeaponSlotName,
  getImportedChargeOverride,
  isSlotActiveForWeaponSet,
  isOffHandWeaponSlot,
  isMainHandWeaponSlot,
  isWeaponSlot,
  KeywordFlag,
  ModFlag,
  type Build,
  type EquipmentSlotId,
  type Item,
  type PassiveNode,
  type PassiveTreeData,
} from '@webpob/core';
import { getBaseItemStats, getGemById } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { injectChargeScaling, resolveGemLevelEntry, resolveItemWeaponHandedness } from './calcSharedHelpers.js';
import { type SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { applyMountainsTeachings } from './poe2/martialArtistRuntime.js';
import { primePoe2DarkWhispers, primePoe2SkillConfig } from './poe2/poe2Sync2822Skills.js';
import { ModDB } from './modDb.js';
import { resolveItemEffectiveStats } from './localItem.js';
import { isPoe2MetaGemDefinition, resolveEffectiveBuffGemLevel } from './multiPartAndMetaRuntime.js';
import { resolveEffectiveChargesAndRage } from './offenceUpgrade.js';
import { isSingleLevelSkill, parseSocketedGemBonuses, resolveGemBonuses, resolveSupportGemLevelBonus } from './gemBonus.js';
import { applyPoe1PlayerResistancesToMinions, poe1GolemType } from './poe1/poe1MinionRuntime.js';
import { resolvePoe2LinkedGemBonuses } from './poe2/bannerSupports.js';
import { applyPoe2FesteringWoundsToEnemyDb } from './poe2/festeringWoundsPoe2.js';

// Combined ailment lines already emit SelfShockEffect alongside SelfAilmentEffect.
export const SELF_SHOCK_EFFECT_STATS = ['SelfShockEffect', 'ShockEffectOnSelf', 'AilmentEffectOnSelf'] as const;
const ELEMENTAL_AVOID_STATS = ['AvoidAilments', 'AvoidElementalAilments', 'AvoidAllElementalAilments'] as const;
export const SHOCK_AVOID_STATS = ['AvoidShock', ...ELEMENTAL_AVOID_STATS] as const;
export const SHOCK_AVOID_TRANSFER = 'ShockAvoidAppliesToElementalAilments';

export function primePoe1GolemCounts(build: Build, db: ModDB, onlyMinionType?: string | null): number {
  const types = new Set<string>();
  let baseLimit = 0;
  if (!onlyMinionType || onlyMinionType.includes('golem')) {
    for (const group of build.skills) {
      if (!poe1SkillGroupIsActive(build, group)) continue;
      for (const gem of group.gems) {
        if (!gem.enabled || gem.enableGlobal1 === false) continue;
        const def = getGemById('poe1', gem.gemId, build.tree.treeVersion);
        if (def?.category !== 'active') continue;
        const type = poe1GolemType(def.name.en) ?? (def.tags.some((tag) => /^golem$/i.test(tag)) ? def.id : null);
        if (!type) continue;
        types.add(type);
        const compiledBase = Math.max(
          0,
          ...(def.compiledMods ?? [])
            .filter((mod) => mod.name === 'ActiveGolemLimit' && mod.type === 'BASE' && typeof mod.value === 'number')
            .map((mod) => Number(mod.value)),
        );
        baseLimit = Math.max(baseLimit, compiledBase, / of Hordes$/i.test(def.name.en) ? 3 : 1);
      }
    }
  }
  let count = 0;
  if (baseLimit > 0) {
    const current = db.calcStat('ActiveGolemLimit');
    const sourceKey = (source: string) => source.toLowerCase().includes('liege of the primordial')
      ? 'liege of the primordial' : source;
    const sources = new Set(current.sources.filter((mod) => mod.type === 'BASE').map((mod) => sourceKey(mod.source)));
    const legacyBonus = db.calcStat('MaxGolems').sources.reduce((sum, mod) =>
      sum + (mod.type === 'BASE' && typeof mod.value === 'number' && !sources.has(sourceKey(mod.source)) ? mod.value : 0), 0);
    const cap = db.override('ActiveGolemLimit') ?? (baseLimit + current.base + legacyBonus) * current.moreMultiplier;
    const configured = build.config.rawInputs?.multiplierActiveGolem;
    count = Math.max(0, Math.floor(typeof configured === 'number' && Number.isFinite(configured) ? configured : cap));
  }
  db.setMultiplier('ActiveGolem', count);
  db.setStat('ActiveGolemLimit', count);
  db.setMultiplier('SummonedGolemTypes', types.size);
  return count;
}

function poe1SkillGroupIsActive(build: Build, group: SkillGroup): boolean {
  return group.enabled && (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
    isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game);
}

function poe1MinionBaseLimit(def: GemDefinition, level: number, stat: string, fallback: number): number {
  const mods = def.levelScaling?.[level]?.compiledMods ?? def.compiledMods;
  const limit = mods?.find((mod) => mod.name === stat && mod.type === 'BASE' && typeof mod.value === 'number');
  return typeof limit?.value === 'number' ? limit.value : def.minionBase?.baseLimit ?? fallback;
}

const POE1_NON_VAAL_MINION_LIMITS: Record<string, { kind: string; base: number | ((level: number) => number); stat?: string }> = {
  'raise spectre': { kind: 'spectre', base: (level) => level < 13 ? 1 : level < 25 ? 2 : 3, stat: 'ActiveSpectreLimit' },
  'raise zombie': { kind: 'zombie', base: (level) => level < 4 ? 3 : level < 8 ? 4 : level < 12 ? 5 :
    level < 16 ? 6 : level < 21 ? 7 : level < 26 ? 8 : level < 31 ? 9 : 10, stat: 'ActiveZombieLimit' },
  'summon skeletons': { kind: 'skeleton', base: (level) => level < 6 ? 5 : level < 11 ? 6 :
    level < 21 ? 7 : level < 31 ? 8 : 9, stat: 'ActiveSkeletonLimit' },
  'summon raging spirit': { kind: 'raging spirit', base: 20, stat: 'ActiveRagingSpiritLimit' },
  'summon raging spirit of enormity': { kind: 'raging spirit', base: 6, stat: 'ActiveRagingSpiritLimit' },
  'animate guardian': { kind: 'animated guardian', base: 1 },
  'summon holy relic': { kind: 'holy relic', base: 1, stat: 'ActiveHolyRelicLimit' },
  'summon skitterbots': { kind: 'skitterbot', base: 2 },
  'herald of purity': { kind: 'sentinel of purity', base: 4, stat: 'ActiveSentinelOfPurityLimit' },
  'dominating blow': { kind: 'sentinel of dominance', base: 9, stat: 'ActiveSentinelOfDominanceLimit' },
  absolution: { kind: 'sentinel of absolution', base: 3, stat: 'ActiveSentinelOfAbsolutionLimit' },
  'summon sentinel of radiance': { kind: 'sentinel of radiance', base: 1 },
  'summon elemental relic': { kind: 'elemental relic', base: 3 },
  'herald of agony': { kind: 'agony crawler', base: 1 },
  'summon reaper': { kind: 'reaper', base: 1, stat: 'ActiveReaperLimit' },
  'raise spiders': { kind: 'spider', base: 20, stat: 'ActiveSpiderLimit' },
  'manifest dancing dervishes': { kind: 'dervish', base: 2 },
};

// Charge resolution takes a delta from the default three. An override replaces all bonuses.
export function extraMaxCharges(db: ModDB, charge: 'Power' | 'Frenzy' | 'Endurance'): number {
  const stat = 'Max' + charge + 'Charges';
  const override = db.override([stat, charge + 'ChargesMax']);
  return override === null ? db.sum('BASE', [stat, charge + 'ChargesMax']) : override - 3;
}

export function elementalAvoidStats(build: Build, db: ModDB): readonly string[] {
  return build.game === 'poe1' && db.flag(SHOCK_AVOID_TRANSFER)
    ? [...SHOCK_AVOID_STATS, SHOCK_AVOID_TRANSFER]
    : ELEMENTAL_AVOID_STATS;
}

/**
 * True when a PoE 1 build has Spell-scoped `ArcaneSurgeOnHit` ("Gain Arcane Surge on Hit with Spells")
 * AND actually equips at least one enabled hitting Spell skill (excluding pure Auras, Guards, Curses,
 * Heralds, non-hit Buffs, and pure Attack skills).
 */
export function hasSpellArcaneSurgeOnHit(build: Build, db: ModDB): boolean {
  if (build.game !== 'poe1') return false;
  // Evaluates tags/conditions via ModDB without colliding with unflagged ArcaneSurgeOnHit sources.
  if (!db.flag('ArcaneSurgeOnSpellHit', ModFlag.Spell)) return false;
  return build.skills.some(
    (grp) =>
      grp.enabled &&
      grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.category !== 'active' || gd.hit === false) return false;
        const tagsLower = new Set((gd.tags ?? []).map((t) => t.toLowerCase()));
        const stypesLower = new Set((gd.skillTypes ?? []).map((t) => t.toLowerCase()));
        const isSpell =
          (gd.modFlags & ModFlag.Spell) !== 0 ||
          tagsLower.has('spell') ||
          stypesLower.has('spell') ||
          stypesLower.has('areaspell');
        const isAttack =
          (gd.modFlags & ModFlag.Attack) !== 0 ||
          tagsLower.has('attack') ||
          stypesLower.has('attack');
        if (!isSpell || isAttack) return false;
        const isPureDotNonHit =
          stypesLower.has('degenonlyspelldamage') ||
          (stypesLower.has('damageovertime') && !stypesLower.has('damage') && !stypesLower.has('hit'));
        if (isPureDotNonHit) return false;
        const isNonHitUtility =
          tagsLower.has('aura') ||
          tagsLower.has('guard') ||
          tagsLower.has('curse') ||
          tagsLower.has('hex') ||
          tagsLower.has('herald') ||
          stypesLower.has('aura') ||
          stypesLower.has('guard') ||
          stypesLower.has('appliescurse') ||
          (stypesLower.has('buff') && !stypesLower.has('damage') && (gd.modFlags & ModFlag.Hit) === 0);
        if (isNonHitUtility) return false;
        const canHit =
          (gd.modFlags & ModFlag.Hit) !== 0 ||
          stypesLower.has('damage') ||
          stypesLower.has('hit') ||
          Boolean(gd.baseDamage);
        return canHit;
      }),
  );
}

/** Evaluate after equipment, charges and other sources of immunity have been collected. */
export function applyPlayerStress(build: Build, db: ModDB) {
  const raw = build.config.rawInputs ?? {};
  const enabled = (value: unknown) => value === true || value === 'true' || Number(value) > 0;
  const add = (name: string, type: 'BASE' | 'INC', value: number, source: string) => {
    if (value && Number.isFinite(value)) db.addMod({ name, type, value, source, flags: 0, keywordFlags: 0 });
  };
  const shockMult = db.flag(['ShockImmune', 'UnaffectedByShock']) ||
    db.sum('BASE', SHOCK_AVOID_STATS) >= 100
    ? 0 : Math.max(0, (1 + db.sum('INC', SELF_SHOCK_EFFECT_STATS) / 100) * db.more(SELF_SHOCK_EFFECT_STATS));
  if (enabled(raw.conditionShocked) || enabled(raw.simPlayerShocked)) {
    const magnitude = [raw.simPlayerShockVal, raw.conditionShockedVal].find(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)) ?? (build.game === 'poe1' ? 15 : 20);
    add('DamageTaken', 'INC', Math.max(0, Math.min(100, magnitude)) * shockMult, 'Config: Player Shocked');
  }
  const curseMult = db.flag(['Hexproof', 'UnaffectedByCurses']) ? 0 :
    Math.max(0, (1 + db.sum('INC', 'CurseEffectOnSelf') / 100) * db.more('CurseEffectOnSelf'));
  const curse = (id: string, stat: string, amount: number, type: 'BASE' | 'INC' = 'BASE') => {
    if (raw.simPlayerCurse === id || enabled(raw['playerCursedWith' + id])) {
      add(stat, type, Math.round(amount * curseMult * 10) / 10, 'Config: ' + id.replace(/([a-z])([A-Z])/g, '$1 $2'));
    }
  };
  curse('Vulnerability', 'PhysicalDamageTaken', 30, 'INC');
  for (const element of ['Fire', 'Cold', 'Lightning']) curse('ElementalWeakness', element + 'Resist', -30);
  curse('Flammability', 'FireResist', -36);
  curse('Frostbite', 'ColdResist', -36);
  curse('Conductivity', 'LightningResist', -36);
  curse('Despair', 'ChaosResist', -30);
  curse('Despair', 'DotDamageTaken', 15, 'INC');
  // PoB can supply a gem level instead of a toggle. Retain its dedicated action-speed cap.
  const level = raw.playerCursedWithTemporalChains;
  const temporal = build.game === 'poe1' && typeof level === 'number' && level > 0
    ? getGemById('poe1', 'poe1_temporalchains') : undefined;
  const slow = temporal && (resolveGemLevelEntry(temporal, Number(level))?.compiledMods ?? temporal.compiledMods ?? [])
    .find(mod => mod.name === 'TemporalChainsActionSpeed' &&
      mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'RareOrUnique' && tag.neg));
  if (typeof slow?.value === 'number') {
    add('TemporalChainsActionSpeed', 'INC', Math.ceil(slow.value * 0.5 * curseMult), 'Temporal Chains on Self');
  } else {
    curse('TemporalChains', 'ActionSpeed', -15, 'INC');
  }
  const penalty = raw.simMapMinusMaxRes;
  if (typeof penalty === 'number' && penalty > 0 && Number.isFinite(penalty)) {
    for (const element of ['Fire', 'Cold', 'Lightning', 'Chaos']) {
      add(element + 'ResistMax', 'BASE', -Math.min(40, penalty), 'Config: Map -Max Resistances');
    }
  }
  return { shockMult, curseMult };
}

/** Share PoE 2 config interpretation across setup, skill conditions and hit mitigation. */
export function resolvePoe2ArmourBreak(
  build: Build, db: ModDB, enemyDb: ModDB, flags = 0, keywordFlags = 0,
): { enabled: boolean; fullyBroken: boolean; brokenAmount: number; canBreakBelowZero: boolean } {
  const rawInputs = build.config.rawInputs;
  const brokenAmount = Math.max(0, Math.trunc(Number(rawInputs?.multiplierArmourBreak ?? 0) || 0));
  const configured = rawInputs?.conditionEnemyArmourBroken ??
    rawInputs?.enemyIsArmourBroken ?? rawInputs?.conditionEnemyArmourFullyBroken;
  const enabled = build.game === 'poe2' && Boolean(configured ?? (
    db.getEvalContext().conditions.EnemyArmourFullyBroken ||
    db.getEvalContext().conditions.EnemyArmourBroken ||
    enemyDb.getEvalContext().conditions.ArmourFullyBroken ||
    enemyDb.getEvalContext().conditions.ArmourBroken
  ));
  // PoB 2 be5bcfb ConfigOptions:1696 replaces the original flag AND its tags
  // (ModList:ReplaceModInternal). A positive custom amount disables Fully Broken
  // even with CanArmourBreakBelowZero, including when remaining armour is <= 0.
  return { enabled, fullyBroken: enabled && brokenAmount < 1, brokenAmount,
    canBreakBelowZero: build.game === 'poe2' && db.flag('CanArmourBreakBelowZero', flags, keywordFlags) };
}

export function primePoe2ArmourBreakConditions(build: Build, db: ModDB, enemyDb: ModDB): void {
  if (build.game !== 'poe2') return;
  const { enabled, fullyBroken } = resolvePoe2ArmourBreak(build, db, enemyDb);
  db.setCondition('EnemyArmourFullyBroken', fullyBroken);
  // Legacy parser suffixes use EnemyArmourBroken for Fully Broken Armour only.
  db.setCondition('EnemyArmourBroken', fullyBroken);
  enemyDb.setCondition('ArmourFullyBroken', fullyBroken);
  enemyDb.setCondition('ArmourBroken', fullyBroken);
  enemyDb.setCondition('ArmourPartiallyBroken', enabled && !fullyBroken);
}

function configInput(cfg: BuildConfig, key: string) {
  return cfg[key as keyof BuildConfig] ?? cfg.rawInputs?.[key];
}

function configCount(cfg: BuildConfig, key: string) {
  const raw = configInput(cfg, key);
  if (typeof raw !== 'number' && !(typeof raw === 'string' && raw.trim())) return undefined;
  const number = Number(raw);
  return Number.isFinite(number) ? Math.max(0, number) : undefined;
}

export function publishCombinedAttributes(db: ModDB): void {
  const { Str: str = 0, Dex: dex = 0, Int: int = 0 } = db.getEvalContext().stats;
  db.setStat('TotalAttributes', str + dex + int);
  db.setStat('LowestStrInt', Math.min(str, int));
}

/** Merge before buffs, then again after grants. Read both actors before deriving downstream states. */
export function mergeEnemyConditions(cfg: BuildConfig, db: ModDB, enemyDb: ModDB): void {
  const player = db.getEvalContext().conditions;
  const enemy = enemyDb.getEvalContext().conditions;
  const effective = player.Effective !== false;
  type Ailment = 'Electrocuted' | 'Frozen' | 'Pinned' | 'HeavyStunned' | 'Immobilised' | 'Ignited' |
    'Burning' | 'Shocked' | 'Chilled' | 'AffectedByElementalAilment' | 'Taunted';
  const publish = (name: Ailment, implied = false) => {
    const key = `Enemy${name}` as const;
    const active = effective && Boolean(implied || player[key] || enemy[name] || cfg.rawInputs?.['condition' + key]);
    db.setCondition(key, active);
    enemyDb.setCondition(name, active);
    return active;
  };
  const electrocuted = publish('Electrocuted');
  const frozen = publish('Frozen', electrocuted && db.flag('TreatElectrocutedAsFrozen'));
  const pinned = publish('Pinned');
  const stunned = publish('HeavyStunned');
  publish('Immobilised', frozen || pinned || electrocuted || stunned);
  const ignited = publish('Ignited');
  const burning = publish('Burning', ignited);
  const shocked = publish('Shocked', cfg.enemyShocked);
  const chilled = publish('Chilled', cfg.enemyChilled);
  publish('AffectedByElementalAilment', frozen || burning || shocked || chilled || electrocuted);
  publish('Taunted', cfg.enemyTaunted);
  const bleeding = effective && Boolean(player.EnemyBleeding || enemy.Bleeding || cfg.rawInputs?.conditionEnemyBleeding);
  db.setCondition('EnemyBleeding', bleeding);
  enemyDb.setCondition('Bleeding', bleeding);
}

/** Prime explicit combat state before aura and buff evaluation; typed controls override imported inputs. */
export function primeCombatStancesAndResources(cfg: BuildConfig, db: ModDB, enemyDb: ModDB): void {
  mergeEnemyConditions(cfg, db, enemyDb);
  db.setCondition('Bleeding', db.getEvalContext().conditions.Combat !== false &&
    Boolean(cfg.rawInputs?.conditionBleeding || db.getEvalContext().conditions.Bleeding));
  // The PoE 2 item flag must scale curses before the aura pass snapshots them.
  if (db.flag('Condition:CanGainDarkWhispers')) primePoe2DarkWhispers(cfg, db);
  const typedStance = typeof cfg.stance === 'string' ? cfg.stance.trim().toLowerCase() : '';
  const hasTypedStance = ['none', 'ready', 'blood', 'sand'].includes(typedStance);
  const stance = String(cfg.stance ?? cfg.rawInputs?.bloodSandStance ?? cfg.rawInputs?.stance ?? '').trim().toLowerCase();
  if (['none', 'ready', 'blood', 'sand'].includes(stance)) {
    for (const name of ['Ready', 'Blood', 'Sand']) {
      db.setCondition(`${name}Stance`, stance === name.toLowerCase());
      enemyDb.setCondition(`${name}Stance`, stance === name.toLowerCase());
    }
    if (stance === 'ready') {
      db.setCondition('Readied', true);
    } else if (hasTypedStance) {
      db.setCondition('Readied', false);
    }
  }
  if (cfg.conditionSurrounded !== undefined) db.setCondition('Surrounded', cfg.conditionSurrounded);
  const stealth = cfg.conditionInStealth ?? cfg.rawInputs?.conditionInStealth;
  if (typeof stealth === 'boolean') {
    db.setCondition('InStealth', stealth);
    db.setCondition('Stealth', stealth);
  }
  for (const name of ['UsingLifeFlask', 'UsingManaFlask', 'OpeningBlow', 'Readied',
    'StealthBrokenRecently', 'UsedSkillFromReadyStanceRecently']) {
    const enabled = cfg.rawInputs?.[`condition${name}`];
    if (typeof enabled !== 'boolean') continue;
    db.setCondition(name, enabled);
    if (enabled && (name === 'UsingLifeFlask' || name === 'UsingManaFlask')) db.setCondition('UsingFlask', true);
    if (enabled && name === 'UsedSkillFromReadyStanceRecently') db.setCondition('UsedSkillRecently', true);
  }
  const buriedBlades = cfg.rawInputs?.multiplierBuriedBladesInPresence;
  if (typeof buriedBlades === 'number') {
    const value = Number.isFinite(buriedBlades) ? Math.max(0, Math.floor(buriedBlades)) : 0;
    db.setMultiplier('BuriedBladesInPresence', value);
    db.setStat('BuriedBladesInPresence', value);
    db.setCondition('BuriedBladeInPresence', value >= 1);
  }
  for (const [field, name] of [['valour', 'Valour'], ['glory', 'Glory'], ['darkness', 'Darkness']] as const) {
    const raw = cfg[field] ?? cfg.rawInputs?.[`multiplier${name}`];
    if (typeof raw !== 'number') continue;
    const value = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
    db.setMultiplier(name, value);
    db.setMultiplier(`${name}Stacks`, value);
    db.setStat(name, value);
    db.setCondition(`Has${name}`, value > 0);
  }
}

export interface SetupConfigPrimingInput {
  build: Build;
  cfg: BuildConfig;
  db: ModDB;
  flaskEval: ActiveFlaskEvaluation;
  allAllocatedNodeDefs: PassiveNode[];
  auraEnemyDb: ModDB;
  attackAuraMain: boolean;
  mainWeaponResolved: WeaponBaseStats | undefined;
  auraEval: AuraAndWatchersEyeResult;
  bodyArmourEquipped: boolean;
  bodyArmourHasLifeMod: boolean;
  mainFitsOneHand: boolean;
  activeWeapons: { main?: Item; off?: Item; };
  usingShield: boolean;
  focusLocalEs: number;
  initialMainGroup: SkillGroup | undefined;
  isDualWielding: boolean;
  nonFlaskEquippedForUniques: { slot: string; item: Item; }[];
  shieldLocalArmour: number;
  shieldLocalEvasion: number;
  socketColorTotals: { R: number; G: number; B: number; W: number; };
  totalSocketFilledCount: number;
  allJewelItems: Item[];
  bodyArmourFilledRunes: number;
  socketColorBySlot: Record<string, { R: number; G: number; B: number; W: number; }>;
  influenceCounts: Record<string, number>;
  equippedItems: { slot: EquipmentSlotId; item: Item; }[];
  shieldBaseBlock: number;
  bodyLocalEs: number;
  bodyLocalEvasion: number;
  bodyLocalArmour: number;
  helmetLocalEs: number;
  helmetLocalArmour: number;
  helmetLocalEvasion: number;
  glovesLocalArmour: number;
  glovesLocalEvasion: number;
  glovesLocalEs: number;
  bootsLocalArmour: number;
  bootsLocalEvasion: number;
  bootsLocalEs: number;
  shieldLocalEs: number;
  slotAttrReqs: Record<string, { str: number; dex: number; int: number; }>;
  beltCharmSlots: number;
  charmEval?: ActiveCharmEvaluation;
  corruptedEquippedCount: number;
  tree: PassiveTreeData;
  uniqueGearResult: SpecialUniqueGearResult;
}
export interface SetupConfigPrimingResult {
  attackShrines: boolean;
  usingTwoHanded: boolean;
  maxPower: number;
  maxFrenzy: number;
  maxEndurance: number;
  activePower: number;
  effEnemyDist: number;
}

function localRequirementMultiplier(item: Item): number {
  let change = 0;
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = normalizeStatLineToEn(raw.replace(/^(?:\{[^}]+\})+/, '').trim());
    if (/^Has no Attribute Requirements$/i.test(line)) return 0;
    const match = line.match(/^(\d+(?:\.\d+)?)% (reduced|increased) Attribute Requirements$/i);
    if (match) change += Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1);
  }
  return Math.max(0, 1 + change / 100);
}

function primeEquipmentRequirements({ build, db, slotAttrReqs, nonFlaskEquippedForUniques }: SetupConfigPrimingInput) {
  const itemAttrReqMore = build.game === 'poe2' ? db.more('GlobalItemAttributeRequirements') : 1;
  const attrReqMult = Math.max(0, (1 + db.sum('INC', 'AttributeRequirements') / 100) * itemAttrReqMore);
  const globalWeaponAttrReqMult = Math.max(0,
    (1 + (db.sum('INC', 'GlobalWeaponAttributeRequirements') +
      db.sum('INC', 'MartialWeaponAttributeRequirements') + db.sum('INC', 'AttributeRequirements')) / 100) *
      db.more('GlobalWeaponAttributeRequirements') * db.more('MartialWeaponAttrReq') * itemAttrReqMore);
  db.setStat('GlobalItemAttributeRequirements', attrReqMult);
  db.setStat('GlobalWeaponAttributeRequirements', globalWeaponAttrReqMult);

  const ignoreAll = db.flag('IgnoreAttributeRequirements') || db.flag('NoAttributeRequirements');
  const ignoreGloves = build.game === 'poe2' && db.flag('IgnoreGlovesAttributeRequirements');
  const ignoreMainHandStr = build.game === 'poe2' && db.flag('IgnoreMainHandWeaponStrReq');
  const maximum = { Str: 0, Dex: 0, Int: 0 };
  for (const { slot, item } of nonFlaskEquippedForUniques) {
    let requirements = slotAttrReqs[slot];
    // PoE 1 XML often omits the Requires header. Its base contract stores requirements in rq.
    if (build.game === 'poe1' && !requirements?.str && !requirements?.dex && !requirements?.int) {
      const req = getBaseItemStats(item.baseName, 0, 'poe1')?.req;
      if (req) requirements = { str: req.str ?? 0, dex: req.dex ?? 0, int: req.int ?? 0 };
    }
    if (!requirements) continue;

    let globalMult = attrReqMult;
    if (build.game === 'poe2' && isWeaponSlot(slot)) {
      const base = getBaseItemStats(item.baseName, 0, 'poe2');
      // Prefer the base type to distinguish Quarterstaves from caster Staves.
      const martial = base?.itemType
        ? /^(?:Bow|Claw|Crossbow|Dagger|Flail|(?:One|Two) Hand (?:Axe|Mace|Sword)|Quarterstaff|Spear|Talisman|Trap)$/i.test(base.itemType)
        : /^(?:Sword|Axe|Mace|Bow|Claw|Crossbow|Dagger|Quarterstaff|Spear|Talisman|Trap)$/i.test(item.weaponStats?.weaponType ?? base?.weapon?.weaponType ?? '');
      if (martial) globalMult = globalWeaponAttrReqMult;
    }
    const localMult = ignoreGloves && slot === 'Gloves' ? 0 : localRequirementMultiplier(item);
    const canonicalSlot = getBaseWeaponSlotName(slot);
    for (const [attr, key] of [['Str', 'str'], ['Dex', 'dex'], ['Int', 'int']] as const) {
      // Item.lua floors local modifiers before CalcPerform.lua floors the global multiplier.
      const local = Math.floor(requirements[key] * localMult);
      const effective = attr === 'Str' && ignoreMainHandStr && isMainHandWeaponSlot(slot)
        ? 0 : Math.floor(local * globalMult);
      db.setStat(`${attr}RequirementsOn${slot}`, effective);
      if (slot !== canonicalSlot) db.setStat(`${attr}RequirementsOn${canonicalSlot}`, effective);
      // A global waiver clears the character requirement but retains item stats for scaling.
      if (!ignoreAll) maximum[attr] = Math.max(maximum[attr], effective);
    }
  }
  for (const attr of ['Str', 'Dex', 'Int'] as const) db.setStat(`EquippedAttrReq${attr}`, maximum[attr]);

  const heavyArmourPct = db.sum('BASE', 'ArmourPerStrReqBootsGlovesHelmetPct');
  if (heavyArmourPct > 0) {
    // PoB 2 ModStore.lua rounds each PercentStat contribution up independently.
    const { stats } = db.getEvalContext();
    const bonusArmour = ['Helmet', 'Gloves', 'Boots'].reduce((sum, slot) =>
      sum + Math.ceil((stats[`StrRequirementsOn${slot}`] ?? 0) * (heavyArmourPct / 100)), 0);
    if (bonusArmour > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: bonusArmour,
        flags: 0,
        keywordFlags: 0,
        source: 'Tree: Heavy Armour (Strength Requirements)',
      });
    }
  }
}

function primePoe1SummonedMinionCounts(
  build: Build,
  db: ModDB,
  equipped: SetupConfigPrimingInput['nonFlaskEquippedForUniques'],
): void {
  let darkMonarchOnlyType: string | null = null;
  let hasDarkMonarchPhantasmDouble = false;
  let soulwrestTrigLv = 0;
  for (const { item } of equipped) {
    for (const rawLine of [...item.implicits, ...item.explicits]) {
      const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
      const mOnly = clean.match(/^Cannot have Minions other than (.+)$/i);
      if (mOnly) {
        darkMonarchOnlyType = mOnly[1]!.trim().toLowerCase();
      }
      if (/Maximum number of Summoned Phantasms.*is Doubled/i.test(clean)) {
        hasDarkMonarchPhantasmDouble = true;
      }
      const mSw = clean.match(/Trigger Level (\d+) Summon Phantasm Skill/i);
      if (mSw) {
        soulwrestTrigLv = Math.max(soulwrestTrigLv, Number(mSw[1]) || 25);
      }
    }
  }
  const allowsType = (kind: string): boolean => {
    if (!darkMonarchOnlyType) return true;
    return darkMonarchOnlyType.includes(kind);
  };
  const evalLim = (base: number, statName: string): number => {
    const ov = db.override(statName);
    if (ov !== null) return Math.max(0, Math.floor(ov));
    return Math.max(0, Math.floor((base + db.sum('BASE', statName)) * db.more(statName) + 1e-9));
  };
  const phantasmLimByLv = (lv: number): number =>
    lv <= 3 ? 5 : lv <= 6 ? 6 : lv <= 9 ? 7 : lv <= 12 ? 8 : lv <= 16 ? 9 : lv <= 20 ? 10 : lv <= 25 ? 11 : lv <= 31 ? 12 : 13;
  const CONG_MORES = [30, 34, 38, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64];
  const golems = primePoe1GolemCounts(build, db, darkMonarchOnlyType);
  let totalNonVaalMinions = golems;
  let basePhantasmSum = 0;
  let hasTriggeredPhantasm = false;
  let bestPhantasmCong = 0;
  const countsByMinion = new Map<string, number>();
  const globalEffects = new Set<string>();
  // Item-granted skills (e.g. Soulwrest `Triggered Summon Phantasm` in Weapon 1) are automatically
  // supported by all support gems socketed in the same item slot, even in separate unlinked groups.
  const slotCongMore = new Map<string, number>();
  for (const grp of build.skills) {
    if (!grp.slot || !poe1SkillGroupIsActive(build, grp)) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe1', gm.gemId);
      const nm = (gd?.name.en ?? gm.gemId).toLowerCase();
      if (nm === 'congregation' || /congregation/i.test(gm.gemId)) {
        const cLv = Math.max(1, Math.min(CONG_MORES.length, gm.level || 1));
        const val = CONG_MORES[cLv - 1] ?? 30;
        slotCongMore.set(grp.slot, Math.max(slotCongMore.get(grp.slot) ?? 0, val));
      }
    }
  }
  for (const grp of build.skills) {
    if (!poe1SkillGroupIsActive(build, grp)) continue;
    const slotItem = equipped.find(({ slot }) => grp.slot &&
      getBaseWeaponSlotName(slot) === getBaseWeaponSlotName(grp.slot))?.item;
    const socketedRules = slotItem ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits]) : [];
    const gemLevel = (gem: GemInstance, def: GemDefinition) => Math.max(1, Math.min(40, gem.level +
      (gem.fromItem && isSingleLevelSkill(def) ? 0 : resolveGemBonuses(def, db, socketedRules, { isCorrupted: gem.corrupted }).levelBonus)));
    let grpCongMore = 0;
    let empowerLevel = 0;
    let empower: GemDefinition | undefined;
    for (const gm of grp.gems) {
      if (!gm.enabled || gm.enableGlobal1 === false) continue;
      const gd = getGemById('poe1', gm.gemId);
      const nm = (gd?.name.en ?? gm.gemId).toLowerCase();
      if (nm === 'congregation' || /congregation/i.test(gm.gemId)) {
        const cLv = Math.max(1, Math.min(CONG_MORES.length, gm.level || 1));
        grpCongMore = Math.max(grpCongMore, CONG_MORES[cLv - 1] ?? 30);
      }
      if (gd?.category === 'support' && /^(?:awakened )?empower(?: support)?$/i.test(nm)) {
        const level = gemLevel(gm, gd);
        if (level > empowerLevel) {
          empowerLevel = level;
          empower = gd;
        }
      }
    }
    for (const gm of grp.gems) {
      if (!gm.enabled || gm.enableGlobal1 === false) continue;
      let gd = getGemById('poe1', gm.gemId);
      // These triggered item skills grant a global player effect without a Buff skill type.
      if (gd && (gd.id === 'poe1_raisespiders' || gd.id === 'poe1_shieldshatter') && !globalEffects.has(gd.id)) {
        globalEffects.add(gd.id);
        const mods = resolveGemLevelEntry(gd, gemLevel(gm, gd))?.compiledMods ?? gd.compiledMods ?? [];
        for (const mod of mods) {
          if (mod.target === 'player') db.addMod({ ...mod, source: 'Aura/Buff: ' + gd.name.en });
        }
      }
      if (gd?.name.en.startsWith('Vaal ')) {
        const vaalDomination = gd.id === 'poe1_vaaldomination';
        const baseId = vaalDomination ? 'poe1_dominatingblowaltx' : gd.id.replace(/^poe1_vaal/, 'poe1_');
        gd = getGemById('poe1', baseId) ?? (vaalDomination ? getGemById('poe1', 'poe1_dominatingblow') : undefined);
        if (!gd) continue;
      }
      const nm = (gd?.name.en ?? gm.gemId).toLowerCase().trim();
      const isTrigPhant = nm === 'triggered summon phantasm' || /triggered.*(?:phantasm|ghost)/i.test(gm.gemId);
      const isSupPhant = !isTrigPhant && (nm === 'summon phantasm' || nm === 'summon phantasm support' || /summon(?:phantasm|ghostonkill)/i.test(gm.gemId));
      if (isTrigPhant || isSupPhant) {
        if (isTrigPhant) hasTriggeredPhantasm = true;
        const level = gd && !isTrigPhant ? gemLevel(gm, gd) : gm.level;
        basePhantasmSum += gd && !isTrigPhant
          ? poe1MinionBaseLimit(gd, level, 'ActivePhantasmLimit', phantasmLimByLv(level))
          : phantasmLimByLv(level);
        const effectiveCong = isTrigPhant && grp.slot
          ? Math.max(grpCongMore, slotCongMore.get(grp.slot) ?? 0)
          : grpCongMore;
        bestPhantasmCong = Math.max(bestPhantasmCong, effectiveCong);
        continue;
      }
      if (!gd || gd.category !== 'active') continue;
      const limit = POE1_NON_VAAL_MINION_LIMITS[nm] ?? POE1_NON_VAAL_MINION_LIMITS[nm.split(' of ')[0]!];
      if (!limit || !allowsType(limit.kind)) continue;
      const effLv = Math.min(40, gemLevel(gm, gd) + (empower && !gm.fromItem
        ? resolveSupportGemLevelBonus(empower, gd, empowerLevel).levelBonus : 0));
      const base = typeof limit.base === 'function' ? limit.base(effLv) : limit.base;
      const count = limit.stat ? evalLim(poe1MinionBaseLimit(gd, effLv, limit.stat, base), limit.stat) :
        base + (limit.kind === 'skitterbot' && db.flag('ScorchingSkitterbot') ? 1 : 0);
      countsByMinion.set(limit.kind, Math.max(count, countsByMinion.get(limit.kind) ?? 0));
    }
  }
  for (const count of countsByMinion.values()) totalNonVaalMinions += count;
  if (!hasTriggeredPhantasm && soulwrestTrigLv > 0) {
    basePhantasmSum += phantasmLimByLv(soulwrestTrigLv);
  }
  if (basePhantasmSum > 0 && allowsType('phantasm')) {
    let phMore = db.more('ActivePhantasmLimit');
    if (hasDarkMonarchPhantasmDouble && phMore < 1.99) phMore *= 2;
    if (bestPhantasmCong > 0) phMore *= 1 + bestPhantasmCong / 100;
    totalNonVaalMinions += Math.floor((basePhantasmSum + db.sum('BASE', 'ActivePhantasmLimit')) * phMore + 1e-9);
  }
  // An explicit zero is a positioning choice. Only infer from eligible active groups when absent.
  const nearby = CONFIG_FIELDS.poe1.nearbyNonGolemMinion.resolve(build.config);
  if (nearby.state === 'absent') {
    db.setMultiplier('NearbyNonGolemMinion', Math.min(10, Math.max(0, totalNonVaalMinions - golems)));
  }
  for (const stat of ['NonVaalSummonedMinion', 'SummonedMinion'] as const) {
    const count = db.getEvalContext().multipliers[stat] ?? totalNonVaalMinions;
    db.setMultiplier(stat, count);
    db.setStat(stat, count);
  }
}

export function syncPoe1BloodCharges(cfg: BuildConfig, db: ModDB): void {
  const spec = POE1_BLOOD_CHARGES_CONFIG_SPEC;
  const bloodMax = Math.max(0, spec.max + db.sum('BASE', 'BloodChargesMax'));
  // Combat gates the override, not the underlying maximum (CalcPerform.lua:1116).
  const blood = cfg.rawInputs?.useBloodCharges === false ? 0 :
    db.getEvalContext().conditions.Combat === false ? bloodMax : spec.resolve(cfg, { maxOverride: bloodMax }).value;
  db.setMultiplier('BloodCharge', blood);
  db.setStat('BloodChargesMax', bloodMax);
}

function usesAttackShrines(build: Build, initialMainGroup?: SkillGroup) {
  return build.game === 'poe1' && Boolean(initialMainGroup?.gems.some((gem) =>
    gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)));
}

type ChargeInput = Pick<SetupConfigPrimingInput, 'build' | 'cfg' | 'db' | 'allAllocatedNodeDefs' |
  'initialMainGroup' | 'nonFlaskEquippedForUniques' | 'uniqueGearResult'>;

export function primePreCurseCharges(input: ChargeInput) {
  const { build, cfg, db, initialMainGroup } = input;
  const attackShrines = usesAttackShrines(build, initialMainGroup);
  if (attackShrines && cfg.rawInputs?.buffResonatingShrine) {
    const shrineEffMult = Math.max(0, 1 + db.sum('INC', ['ShrineBuffEffect', 'BuffEffectOnSelf']) / 100);
    for (const charge of ['Power', 'Frenzy', 'Endurance']) db.addMod({ name: `Max${charge}Charges`,
      type: 'BASE', value: Math.floor(shrineEffMult), flags: 0, keywordFlags: 0, source: 'Resonating Shrine' });
  }
  publishCharges(input, false);
  return () => { publishCharges(input, false); };
}

// Preliminary and final passes replace scalar values. Only the final pass
// adds the conversion modifier and the downstream charge bonuses.
function publishCharges(input: ChargeInput, final: boolean) {
  const { build, db, cfg, allAllocatedNodeDefs, nonFlaskEquippedForUniques, uniqueGearResult } = input;
  const numeric = CONFIG_FIELDS[build.game];
  const hasMasterfulForm = allAllocatedNodeDefs.some(
    (n) => n.name.en.trim().toLowerCase() === 'masterful form',
  );
  const hasBadgeOfBrotherhood = (build.game === 'poe1' && db.flag('BadgeOfTheBrotherhood')) || nonFlaskEquippedForUniques.some(
    (e) => e.item.name.trim().toLowerCase() === 'badge of the brotherhood',
  );
  const combat = db.getEvalContext().conditions.Combat !== false && cfg.rawInputs?.conditionCombat !== false;
  const typedChargeValues = {
    Power: cfg.powerCharges,
    Frenzy: cfg.frenzyCharges,
    Endurance: cfg.enduranceCharges,
  } as const;
  const rawChargeOverride = (charge: 'Power' | 'Frenzy' | 'Endurance', value: number): number | undefined => {
    const raw = cfg.rawInputs?.[`override${charge}Charges`];
    const parsedRaw =
      (typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '')) && Number.isFinite(Number(raw))
        ? Math.max(0, Number(raw))
        : undefined;
    if (parsedRaw === undefined) return undefined;
    const imported = getImportedChargeOverride(cfg, charge);
    if (imported !== undefined && parsedRaw === imported && Number.isFinite(value) && value !== imported) {
      return Math.max(0, value);
    }
    return parsedRaw;
  };
  const configuredChargeCount = (charge: 'Power' | 'Frenzy' | 'Endurance', value: number): number | undefined => {
    const override = rawChargeOverride(charge, value);
    if (override !== undefined) {
      return combat ? override : undefined;
    }
    return combat && value !== 3 ? value : undefined;
  };
  const baseMaxRage = 30;
  const lifeIncToRagePct = build.game === 'poe1' ? db.sum('BASE', 'LifeIncAppliesToMaximumRagePct') : 0;
  let convertedRage = 0;
  if (lifeIncToRagePct > 0) {
    const maximumRage = baseMaxRage + db.sum('BASE', 'MaximumRage');
    const convertedInc = db.sum('INC', 'Life') * lifeIncToRagePct / 100;
    convertedRage = Math.floor(maximumRage * (1 + convertedInc / 100) + 1e-9) - maximumRage;
    if (final) db.addMod({
      name: 'MaximumRage', type: 'BASE', value: convertedRage, flags: 0, keywordFlags: 0,
      source: 'Maximum Life increases and reductions applied to Maximum Rage',
    });
  }
  // Older editor builds used the configured count as the only evidence of
  // extra capacity. Never let this fallback replace a real cap or transfer.
  function extra(charge: 'Power' | 'Frenzy' | 'Endurance', enabled: boolean, count: number) {
    const delta = extraMaxCharges(db, charge);
    return enabled && count > 3 && !delta && cfg.rawInputs?.[`override${charge}Charges`] === undefined &&
      !db.rawMods(`Max${charge}Charges`).length && !db.rawMods(`${charge}ChargesMax`).length
      ? Math.round(count) - 3 : delta;
  }
  const explicitRage = numeric.rage.storedValue(cfg);
  const chargesAndRage = resolveEffectiveChargesAndRage({
    baseMaxPower: 3,
    extraMaxPower: extra('Power', cfg.usePowerCharges, cfg.powerCharges),
    baseMaxFrenzy: 3,
    extraMaxFrenzy: extra('Frenzy', cfg.useFrenzyCharges, cfg.frenzyCharges),
    baseMaxEndurance: 3,
    extraMaxEndurance: extra('Endurance', cfg.useEnduranceCharges, cfg.enduranceCharges),
    masterfulForm: hasMasterfulForm || db.flag('MaxEnduranceEqualsMaxFrenzy'),
    badgeOfTheBrotherhood: hasBadgeOfBrotherhood || db.flag('MaxFrenzyEqualsMaxPower'),
    usePowerCharges: cfg.usePowerCharges,
    explicitPowerCharges: configuredChargeCount('Power', cfg.powerCharges),
    useFrenzyCharges: cfg.useFrenzyCharges,
    explicitFrenzyCharges: configuredChargeCount('Frenzy', cfg.frenzyCharges),
    useEnduranceCharges: cfg.useEnduranceCharges,
    explicitEnduranceCharges: configuredChargeCount('Endurance', cfg.enduranceCharges),
    baseMaxRage,
    extraMaxRage: db.sum('BASE', 'MaximumRage') + (final ? 0 : convertedRage),
    useRage: cfg.rawInputs?.useRage !== false && (cfg.rawInputs?.useRage === true || explicitRage !== undefined),
    explicitRage,
  });

  const { maxPower, maxFrenzy, maxEndurance } = chargesAndRage;
  // Resolve spendable charges before applying any "count as having" effects.
  function publish(name: 'Power' | 'Frenzy' | 'Endurance', max: number, held: number, counted: boolean) {
    const alt = { Power: 'Absorption', Frenzy: 'Affliction', Endurance: 'Brutal' }[name];
    const converted = build.game === 'poe1' && db.flag(`${alt}ChargesInsteadOf${name}`);
    const min = db.flag(`Min${name}ChargesEqualMax`) ? max :
      Math.min(max, Math.max(0, Math.round(db.override(`Min${name}Charges`) ??
        db.sum('BASE', [`Min${name}Charges`, `${name}ChargesMin`]))));
    // PoE 2's Config override replaces the number held in Combat (ConfigOptions.lua:768-782,
    // CalcPerform.lua:1164-1192), even above the natural maximum. Do not raise the maximum or bypass the minimum.
    if (build.game === 'poe2' && combat && cfg[`use${name}Charges`]) {
      const override = rawChargeOverride(name, typedChargeValues[name]);
      if (override !== undefined) held = Math.floor(override);
    }
    const current = converted ? 0 : Math.max(min, held);
    const removable = Math.max(0, current - min);
    const ordinary = counted || db.flag(`CountAsMax${name}Charges`) ? max : current;
    let alternate = 0;
    if (build.game === 'poe1') {
      const altMin = db.flag(`Minimum${name}ChargesEqualsMinimum${alt}Charges`) ? min : 0;
      const altMax = db.flag(`Maximum${name}ChargesEqualsMaximum${alt}Charges`) ? max : 0;
      // The alternate cap limits the transferred minimum, never the actual override.
      if (converted) alternate = Math.max(held, Math.min(altMin, altMax));
      db.setStat(`${alt}ChargesMin`, altMin);
      db.setStat(`${alt}ChargesMax`, altMax);
      db.setStat(`${alt}Charges`, alternate);
      db.setMultiplier(`${alt}Charge`, alternate);
    }
    for (const alias of [`${name}ChargesMax`, `${name}ChargeMax`, `Max${name}Charge`, `Max${name}Charges`]) {
      db.setStat(alias, max);
      db.setMultiplier(alias, max);
    }
    db.setStat(`${name}ChargesMin`, min);
    db.setStat(`${name}ChargesCurrent`, current);
    db.setStat(`${name}Charges`, ordinary);
    db.setMultiplier(`${name}Charge`, ordinary);
    db.setMultiplier(`${name}Charges`, ordinary);
    db.setMultiplier(`Removable${name}Charge`, removable);
    if (build.game === 'poe2') {
      const key = `Consumed${name}ChargeRecently`;
      const explicitCondition = cfg.rawInputs?.['condition' + key];
      db.setCondition(key, explicitCondition === true || (removable > 0 && explicitCondition !== false));
    }
    return { ordinary, alternate };
  }
  const { ralakeshCharges } = uniqueGearResult;
  const { ordinary: activePower } = publish('Power', maxPower, chargesAndRage.power, ralakeshCharges.power);
  const { ordinary: ordinaryFrenzy, alternate: affliction } =
    publish('Frenzy', maxFrenzy, chargesAndRage.frenzy, ralakeshCharges.frenzy);
  const { ordinary: activeEndurance, alternate: brutal } =
    publish('Endurance', maxEndurance, chargesAndRage.endurance, ralakeshCharges.endurance);
  db.setMultiplier('Rage', chargesAndRage.rage);
  db.setStat('Rage', chargesAndRage.rage);
  db.setMultiplier('RageMax', chargesAndRage.maxRage);
  db.setCondition('HaveMaximumRage', chargesAndRage.maxRage > 0 && chargesAndRage.rage >= chargesAndRage.maxRage);
  return { maxPower, maxFrenzy, maxEndurance, activePower, activeEndurance,
    ordinaryFrenzy, affliction, brutal, chargesAndRage };
}

export function primeSetupConfig(input: SetupConfigPrimingInput): SetupConfigPrimingResult {
  const {
    build, cfg, db, flaskEval,
    allAllocatedNodeDefs, auraEnemyDb, attackAuraMain, mainWeaponResolved,
    auraEval, bodyArmourEquipped, bodyArmourHasLifeMod, mainFitsOneHand,
    activeWeapons, usingShield, focusLocalEs, initialMainGroup,
    isDualWielding, nonFlaskEquippedForUniques, shieldLocalArmour, shieldLocalEvasion,
    socketColorTotals, totalSocketFilledCount, allJewelItems, bodyArmourFilledRunes,
    socketColorBySlot, influenceCounts, equippedItems, shieldBaseBlock,
    bodyLocalEs, bodyLocalEvasion, bodyLocalArmour, helmetLocalEs,
    helmetLocalArmour, helmetLocalEvasion, glovesLocalArmour, glovesLocalEvasion,
    glovesLocalEs, bootsLocalArmour, bootsLocalEvasion, bootsLocalEs,
    shieldLocalEs, beltCharmSlots, charmEval, corruptedEquippedCount,
    tree, uniqueGearResult,
  } = input;
  publishCombinedAttributes(db);
  db.setStat('ItemQuality', Math.max(0, activeWeapons.main?.quality ?? 0));
  const numeric = CONFIG_FIELDS[build.game];
  const effective = db.getEvalContext().conditions.Effective !== false;
  for (const [field, stat] of [[numeric.skillPierceCount, 'PiercedCount'], [numeric.skillChainCount, 'ChainCount'],
    [numeric.skillForkCount, 'ForkedCount']] as const) {
    const count = effective ? field.resolve(cfg).value : 0;
    db.setStat(stat, count);
    db.setMultiplier(stat, count);
    // Offence adds BASE PiercedCount to this resolved stat before applying the skill's limit.
    if (stat !== 'PiercedCount' && count > 0) {
      db.addMod({ name: stat, type: 'BASE', value: count, flags: 0, keywordFlags: 0, source: 'Config' });
    }
  }
  const presence = effective ? numeric.enemyPresenceSeconds.resolve(cfg).value : 0;
  for (const actor of [db, auraEnemyDb]) {
    for (const key of ['PresenceSeconds', 'EnemyPresenceSeconds'] as const) {
      actor.setMultiplier(key, presence);
      actor.setStat(key, presence);
    }
  }
  if (build.game === 'poe2') {
    const maxOverride = Math.max(0, Math.floor(db.sum('BASE', ['BloodChargesMax', 'MaxBloodCharges', 'MaximumBloodCharges'])));
    const blood = numeric.bloodCharges.resolve(cfg, { maxOverride }).value;
    db.setMultiplier('BloodCharge', blood);
    db.setStat('BloodChargesMax', maxOverride);
    db.setStat('BloodCharges', blood);
  } else {
    syncPoe1BloodCharges(cfg, db);
    auraEnemyDb.setMultiplier('RuptureStack', effective ? Math.trunc(configCount(cfg, 'multiplierRuptureStacks') ?? 0) : 0);
    db.setMultiplier('SteelShardConsumed', CONFIG_FIELDS.poe1.steelShardConsumed.resolve(cfg).value);
  }
  const configuredStats = db.getEvalContext().stats;
  db.setStat('Rampage', configCount(cfg, 'multiplierRampage') ?? configCount(cfg, 'multiplierRampageKills') ?? configuredStats.Rampage ?? 0);
  db.setStat('ManaSpentRecently', configCount(cfg, 'multiplierManaSpentRecently') ?? configuredStats.ManaSpentRecently ?? 0);
  if (build.game === 'poe2') {
    applySelfCurses(db);
    const unbound = Boolean(cfg.rawInputs?.Unbound) && (
      allAllocatedNodeDefs.some(node => node.id === 64031) ||
      build.skills.some(group => group.enabled && (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
        group.gems.some(gem => gem.enabled && gem.enableGlobal1 !== false && gem.gemId === 'poe2_ascendancyunboundavatar')));
    if (unbound) {
      db.setCondition('Unbound', true);
      const source = 'Unbound Avatar';
      const effect = (1 + db.sum('INC', ['BuffEffect', 'BuffEffectOnSelf']) / 100) * db.more(['BuffEffect', 'BuffEffectOnSelf']);
      db.addMod({ name: 'Condition:Unbound', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source });
      db.addMod({ name: 'ElementalDamage', type: 'MORE', value: Math.floor(50 * effect), flags: 0, keywordFlags: 0, source });
      if (!db.flag('AllDamageContributesToElementalAilments')) {
        db.addMod({ name: 'AllDamageContributesToElementalAilments', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source });
      }
    }
    // Upstream ConfigOptions maps both low and depleted Runic Ward to missing Ward.
    if (cfg.rawInputs?.conditionMissingRunicWard === true || cfg.rawInputs?.conditionLowRunicWard === true ||
        cfg.rawInputs?.conditionNoRunicWard === true) {
      db.setCondition('MissingWard', true);
    }
    const reservedNightguard = cfg.reservedNightguard ??
      (typeof cfg.rawInputs?.reservedNightguard === 'number' ? cfg.rawInputs.reservedNightguard
        : typeof cfg.rawInputs?.reservedDarkness === 'number' ? cfg.rawInputs.reservedDarkness : 0);
    if (reservedNightguard > 0) {
      db.addMod({ name: 'ReservedNightguard', type: 'BASE', value: Math.max(0, reservedNightguard), flags: 0, keywordFlags: 0, source: 'Config' });
    }
    // PoB2 CalcTriggers defaults (Data.lua / CalcTriggers.lua).
    db.addMod({ name: 'DodgeRollDistance', type: 'BASE', value: 4.6, flags: 0, keywordFlags: 0, source: 'PoE2 default' });
    db.addMod({ name: 'DodgeRollTime', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'PoE2 default' });
    primePoe2SkillConfig(input);
  }
  primePoe2ArmourBreakConditions(build, db, auraEnemyDb);
  if (build.game === 'poe1') {
    const pantheonMajor = cfg.pantheonMajor ?? 'None';
    if (pantheonMajor === 'Solaris') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 6, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Solaris' });
    } else if (pantheonMajor === 'Lunaris') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Lunaris' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Lunaris' });
    } else if (pantheonMajor === 'BrineKing') {
      db.addMod({ name: 'ColdResist', type: 'BASE', value: 0, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of the Brine King' });
    }

    const pantheonMinor = cfg.pantheonMinor ?? 'None';
    if (pantheonMinor === 'Shakari') {
      // Upstream PoB1 Data/Pantheons.lua:194: "5% reduced Chaos Damage taken" (not +5% Chaos Resistance)
      db.addMod({ name: 'ChaosDamageTaken', type: 'INC', value: -5, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Shakari' });
    } else if (pantheonMinor === 'Gruthkul') {
      // Upstream PoB1 Data/Pantheons.lua:150: "1% additional Physical Damage Reduction for each Hit you've taken Recently up to a maximum of 5%"
      db.addMod({
        name: 'PhysDamageReduction',
        type: 'BASE',
        value: 1,
        flags: 0,
        keywordFlags: 0,
        source: 'Pantheon: Soul of Gruthkul',
        tags: [{ type: 'Multiplier', var: 'BeenHitRecently', limit: 5 }],
      });
    } else if (pantheonMinor === 'Tukohama') {
      // Upstream PoB1 Data/Pantheons.lua:207,213:
      // "3% additional Physical Damage Reduction per second you've been stationary, up to a maximum of 9%"
      // "Regenerate 2% of Life per second while stationary"
      db.addMod({
        name: 'PhysDamageReduction',
        type: 'BASE',
        value: 3,
        flags: 0,
        keywordFlags: 0,
        source: 'Pantheon: Soul of Tukohama',
        tags: [
          { type: 'Condition', var: 'Stationary' },
          { type: 'Multiplier', var: 'StationarySeconds', limit: 3 },
        ],
      });
      db.addMod({
        name: 'LifeRegenPercent',
        type: 'BASE',
        value: 2,
        flags: 0,
        keywordFlags: 0,
        source: 'Pantheon: Soul of Tukohama',
        tags: [{ type: 'Condition', var: 'Stationary' }],
      });
    } else if (pantheonMinor === 'Garukhan') {
      // Upstream PoB1 Data/Pantheons.lua:243,249,251:
      // "60% reduced Effect of Shock on you", "Cannot be Blinded", "You cannot be Maimed" (no Movement Speed bonus)
      db.addMod({ name: 'ShockEffectOnSelf', type: 'INC', value: -60, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Garukhan' });
      db.addMod({ name: 'AvoidBlind', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Garukhan' });
      db.addMod({ name: 'AvoidMaim', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Garukhan' });
    } else if (pantheonMinor === 'Yugul') {
      // Upstream PoB1 Data/Pantheons.lua:167,175:
      // "You and your Minions prevent +50% of Reflected Damage", "30% reduced Effect of Curses on you"
      db.addMod({ name: 'ReflectDamageTaken', type: 'INC', value: -50, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Yugul' });
      db.addMod({ name: 'CurseEffectOnSelf', type: 'INC', value: -30, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Yugul' });
    } else if (pantheonMinor === 'Ryslatha') {
      // Upstream PoB1 Data/Pantheons.lua:264:
      // "60% increased Life Recovery from Flasks used when on Low Life"
      db.addMod({
        name: 'FlaskLifeRecovery',
        type: 'INC',
        value: 60,
        flags: 0,
        keywordFlags: 0,
        source: 'Pantheon: Soul of Ryslatha',
        tags: [{ type: 'Condition', var: 'LowLife' }],
      });
    }
  }

  const hasNonFlaskOnslaught = Boolean(cfg.onslaught || db.flag('Onslaught') ||
    db.getEvalContext().conditions.Onslaught || charmEval?.grantsOnslaught);
  const hasGrantedOnslaught = hasNonFlaskOnslaught || flaskEval.grantsOnslaught;
  if (hasGrantedOnslaught) db.setCondition('Onslaught', true);
  const hasExistingOnslaughtSpeed = db
    .calcStat('MovementSpeed')
    .sources.some((s) => s.type === 'INC' && /onslaught|thrillsteel/i.test(s.source));
  if (hasGrantedOnslaught && !hasExistingOnslaughtSpeed) {
    const silverFlask = flaskEval.perFlask.find((f) => f.baseName === 'Silver Flask');
    const flaskEffBonusPct = silverFlask ? Math.round((silverFlask.effectMult - 1) * 100) : 0;
    const onslaughtEffInc = db.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']);
    const effect = Math.max(0, 1 + (flaskEffBonusPct + onslaughtEffInc) / 100);
    const moveVal = Math.floor((build.game === 'poe2' ? 10 : 20) * effect + 1e-9);
    const speedVal = build.game === 'poe2' ? 2 * moveVal : moveVal;
    const source = hasNonFlaskOnslaught ? 'Onslaught' : 'Silver Flask (Onslaught)';
    if (speedVal > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: speedVal, flags: ModFlag.Attack, keywordFlags: 0, source });
      db.addMod({ name: 'Speed', type: 'INC', value: speedVal, flags: ModFlag.Spell, keywordFlags: 0, source });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: moveVal, flags: 0, keywordFlags: 0, source });
      if (build.game === 'poe2') {
        db.addMod({ name: 'WarcrySpeed', type: 'INC', value: speedVal, flags: 0, keywordFlags: 0, source });
      }
    }
  }
  if (build.game === 'poe1' && cfg.conditionLowLife && db.flag('PainAttunement')) {
    db.addMod({
      name: 'Damage',
      type: 'MORE',
      value: 30,
      flags: ModFlag.Spell,
      keywordFlags: 0,
      source: 'Pain Attunement (Low Life)',
    });
  }
  if (
    cfg.buffArcaneSurge ||
    db.getEvalContext().conditions.AffectedByArcaneSurge ||
    db.flag('Condition:ArcaneSurge') ||
    db.flag('Condition:AffectedByArcaneSurge') ||
    hasSpellArcaneSurgeOnHit(build, db)
  ) {
    db.setCondition('AffectedByArcaneSurge', true);
  }
  if (build.game === 'poe1' && (cfg.buffTailwind || db.flag('Condition:Tailwind'))) {
    // PoE 1 3.25+ Tailwind: 8% increased Action Speed scaled by TailwindEffect (Deadeye Gathering Winds: +10% per Gale Force, cap 10 -> 16%)
    // Added directly into `ActionSpeed INC` so it combines additively with Boots Action Speed (PoB1 CalcOffence.lua)
    const rawGaleForce = Number(cfg.rawInputs?.multiplierGaleForce ?? db.getEvalContext().multipliers.GaleForce ?? 0);
    const hasGatheringWinds = allAllocatedNodeDefs.some(
      (n) => n.name.en.trim().toLowerCase() === 'gathering winds',
    );
    const galeForceEff =
      hasGatheringWinds && Number.isFinite(rawGaleForce) && rawGaleForce > 0
        ? Math.min(10, Math.floor(rawGaleForce)) * 10
        : 0;
    const tailwindEffInc = db.sum('INC', 'TailwindEffect') + galeForceEff;
    const tailwindActionSpd = Math.floor(8 * Math.max(0, 1 + tailwindEffInc / 100) + 1e-9);
    if (tailwindActionSpd > 0) {
      db.addMod({ name: 'ActionSpeed', type: 'INC', value: tailwindActionSpd, flags: 0, keywordFlags: 0, source: 'Tailwind' });
    }
  } else if (build.game === 'poe2') {
    const rawTw = Number(cfg.rawInputs?.multiplierTailwind ?? db.getEvalContext().multipliers.Tailwind ?? 0);
    const twStacks = Number.isFinite(rawTw) ? Math.min(10, Math.max(0, Math.floor(rawTw))) : 0;
    if (twStacks > 0) {
      // PoE 2 Tailwind (CalcSetup.lua:1013-1017): +2% Attack/Cast Speed, +1% MoveSpeed, +1% DeflectEffect, +10% Evasion per stack (cap 10)
      db.addMod({ name: 'Speed', type: 'INC', value: 2 * twStacks, flags: ModFlag.Attack, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'Speed', type: 'INC', value: 2 * twStacks, flags: ModFlag.Cast, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'DeflectEffect', type: 'BASE', value: twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'Evasion', type: 'INC', value: 10 * twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
    }
  }
  // Seed support-gem colour counts & strict majority conditions before self-ailment checks
  // (e.g. PoE 2 Crystallised Immunities grants ChillImmune on MajorityBlueSocketedSupports).
  {
    let earlyRed = 0;
    let earlyGreen = 0;
    let earlyBlue = 0;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById(build.game, gm.gemId);
        if (!gd || gd.category !== 'support') continue;
        if (gd.color === 'red') earlyRed++;
        else if (gd.color === 'green') earlyGreen++;
        else if (gd.color === 'blue') earlyBlue++;
      }
    }
    db.setMultiplier('RedSupportGems', earlyRed);
    db.setMultiplier('GreenSupportGems', earlyGreen);
    db.setMultiplier('BlueSupportGems', earlyBlue);
    if (build.game === 'poe2') {
      if (earlyRed > earlyGreen && earlyRed > earlyBlue) db.setCondition('MajorityRedSocketedSupports', true);
      else if (earlyGreen > earlyRed && earlyGreen > earlyBlue) db.setCondition('MajorityGreenSocketedSupports', true);
      else if (earlyBlue > earlyRed && earlyBlue > earlyGreen) db.setCondition('MajorityBlueSocketedSupports', true);
      const mostNumerous = Math.max(earlyRed, earlyGreen, earlyBlue);
      if (mostNumerous > 0) {
        if (earlyRed === mostNumerous) db.setCondition('MostNumerousRedSocketedSupports', true);
        if (earlyGreen === mostNumerous) db.setCondition('MostNumerousGreenSocketedSupports', true);
        if (earlyBlue === mostNumerous) db.setCondition('MostNumerousBlueSocketedSupports', true);
      }
    }
  }
  // Player Self-Chill / Reverse-Chill Action Speed (upstream PoB1 CalcPerform.lua:884-897 & PoB2 CalcPerform.lua:756-766)
  // Winterweave (PoE 1) & Sierran Inheritance (PoE 2) emit `SelfChillEffectIsReversed`, flipping Chill into +ActionSpeed.
  const playerIsChilled =
    Boolean(cfg.rawInputs?.conditionChilled) ||
    Boolean(cfg.rawInputs?.conditionOnChilledGround) ||
    Boolean(db.getEvalContext().conditions.Chilled) ||
    Boolean(db.getEvalContext().conditions.OnChilledGround) ||
    db.flag('Condition:Chilled') ||
    db.flag('Condition:OnChilledGround');
  if (playerIsChilled) {
    db.setCondition('Chilled', true);
    const chillImmune =
      (db.flag('ChillImmune') ||
        db.flag('CannotBeChilled') ||
        db.flag('ElementalAilmentImmune') ||
        db.flag('ElementalAilmentsImmune'));
    const suppAvoidPct =
      db.sum('BASE', 'SpellSuppressionAppliesToAilmentAvoidPct') ||
      (db.flag('SpellSuppressionAppliesToAilmentAvoidance') ? 50 : 0);
    const avoidChill =
      build.game === 'poe1'
        ? chillImmune
          ? 100
          : Math.floor(
              Math.min(
                100,
                db.sum('BASE', ['AvoidChill', 'AvoidAilments', 'AvoidElementalAilments']) +
                  (db.flag('ShockAvoidAppliesToElementalAilments') ? db.sum('BASE', 'AvoidShock') : 0) +
                  // Upstream PoB1 `CalcPerform.lua:890`: convert uncapped SpellSuppressionChance modifiers
                  // before clamping total ailment avoidance to 100%.
                  (suppAvoidPct > 0
                    ? (db.sum('BASE', 'SpellSuppressionChance') * suppAvoidPct) / 100
                    : 0),
              ),
            )
        : chillImmune ? 100 : Math.min(100, Math.max(0,
            db.sum('BASE', ['AvoidChill', 'AvoidAilments', 'AvoidElementalAilments'])));
    if (avoidChill < 100) {
      const defaultChill = build.game === 'poe2' ? 30 : 10;
      const maxChillOverride = db.override('ChillMax') ?? db.calcStat('ChillMax').total;
      const maxChill = maxChillOverride > 0 ? maxChillOverride : build.game === 'poe2' ? 50 : 30;
      const rawEff = Number(cfg.rawInputs?.conditionChilledEffect);
      const baseChillVal = Number.isFinite(rawEff) && rawEff > 0 ? rawEff : defaultChill;
      let selfChillEffectMult =
        Math.max(0, 1 + db.sum('INC', 'SelfChillEffect') / 100) * db.more('SelfChillEffect');
      if (
        build.game === 'poe2' &&
        (cfg.rawInputs?.conditionSelfChill === true ||
          Boolean(db.getEvalContext().conditions.ChilledSelf) ||
          db.flag('Condition:ChilledSelf'))
      ) {
        selfChillEffectMult += db.sum('INC', 'EnemyChillMagnitude') / 100;
      }
      const effChill = Math.min(
        maxChill,
        Math.max(0, Math.floor(baseChillVal * Math.max(0, selfChillEffectMult) + 1e-9)),
      );
      if (effChill > 0) {
        const sign = db.flag('SelfChillEffectIsReversed') ? 1 : -1;
        db.addMod({
          name: 'ActionSpeed',
          type: 'INC',
          value: effChill * sign,
          flags: 0,
          keywordFlags: 0,
          source: 'Chill',
        });
      }
    }
  }
  if (build.game === 'poe2' && db.flag('EnemyIntimidated')) {
    // Presence supplies the same debuff as the configuration switch. The
    // item flag reaches the hit damage bus through normalizeEnemyStat.
    db.setCondition('EnemyIntimidated', true);
    auraEnemyDb.setCondition('Intimidated', true);
    auraEnemyDb.addMod({ name: 'Damage', type: 'INC', value: -10,
      flags: 0, keywordFlags: 0, source: 'Intimidated' });
  } else if (cfg.enemyIntimidated) {
    db.setCondition('EnemyIntimidated', true);
    auraEnemyDb.setCondition('Intimidated', true);
    db.addMod({ name: 'EnemyDamageTaken', type: 'INC', value: 10, flags: ModFlag.Attack, keywordFlags: 0, source: 'Intimidated' });
  }
  if (build.game === 'poe2') {
    const parryConfig = cfg as BuildConfig & { parryActive?: boolean; enemyParried?: boolean };
    const poisonStacks = Math.max(configCount(cfg, 'multiplierPoisonOnEnemy') ?? 0, configCount(cfg, 'multiplierPoisonStacks') ?? 0);
    if (configInput(cfg, 'conditionEnemyPoisoned') || poisonStacks >= 1) {
      db.setCondition('EnemyPoisoned', true);
      auraEnemyDb.setCondition('Poisoned', true);
    }
    auraEnemyDb.setMultiplier('PoisonsConverted', configCount(cfg, 'multiplierPoisonsConverted') ?? 0);
    // Local CannotParry on a different attack (e.g. Engage) does not disable the Parry debuff.
    const cannotParry = db.flag('CannotParry') || db.flag('Condition:CannotParry') ||
      Boolean(db.getEvalContext().conditions.CannotParry) ||
      build.skills.some(group => group.enabled && (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
        group.gems.some(gem => {
          if (!gem.enabled) return false;
          const def = getGemById('poe2', gem.gemId);
          return def?.name.en === 'Parry' && (resolveGemLevelEntry(def, gem.level)?.compiledMods ?? def.compiledMods)
            ?.some(mod => mod.name === 'CannotParry' && mod.value);
        }));
    const parryActive = !cannotParry && Boolean(parryConfig.parryActive || parryConfig.enemyParried ||
      cfg.rawInputs?.parryActive || cfg.rawInputs?.enemyParried ||
      db.getEvalContext().conditions.ParryActive || db.getEvalContext().conditions.EnemyParried);
    if (parryActive || configInput(cfg, 'conditionEnemyPinned')) {
      auraEnemyDb.addMod({ name: 'CannotEvade', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: parryActive ? 'Parry Debuff' : 'Pin' });
    }
    db.setCondition('ParryActive', parryActive);
    auraEnemyDb.setCondition('ParryActive', parryActive);
    // All Parry skills apply the same named debuff. Replace their compiled
    // instances with one maximum magnitude, also available from configuration.
    let baseMagnitude = 50;
    let hasSkillDebuff = false;
    for (const [, mods] of auraEnemyDb.entriesByPrefix('DamageTaken')) {
      for (let i = mods.length - 1; i >= 0; i--) {
        const mod = mods[i]!;
        if (mod.name === 'DamageTaken' && mod.type === 'MORE' && mod.flags === ModFlag.Attack &&
          mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'ParryActive')) {
          hasSkillDebuff = true;
          if (typeof mod.value === 'number') baseMagnitude = Math.max(baseMagnitude, mod.value);
          mods.splice(i, 1);
        }
      }
    }
    const magnitudeInc = db.sum('INC', ['ParriedDebuffEffect', 'ParryDebuffMagnitude']);
    if (parryActive || hasSkillDebuff) {
      auraEnemyDb.addMod({ name: 'DamageTaken', type: 'MORE',
        value: parryActive ? baseMagnitude * Math.max(0, 1 + magnitudeInc / 100) : 0,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Parry Debuff' });
    }
  }
  if (
    build.game === 'poe1' &&
    db.flag('EnemyCoveredInAshAuto') &&
    !cfg.rawInputs?.conditionEnemyCoveredInAsh &&
    !auraEnemyDb.calcStat('FireDamageTaken').sources.some(s => s.type === 'INC' &&
      (s.sourceId === undefined ? /ash/i.test(s.source) : s.sourceId === MECHANIC_SOURCE.coveredInAsh))
  ) {
    auraEnemyDb.addMod({
      name: 'FireDamageTaken',
      type: 'INC',
      value: 20,
      flags: 0,
      keywordFlags: 0,
      source: 'Covered in Ash (Settling Ash)', sourceId: MECHANIC_SOURCE.coveredInAsh,
    });
  }
  if (cfg.enemyUnnerved) {
    db.setCondition('EnemyUnnerved', true);
    auraEnemyDb.setCondition('Unnerved', true);
    db.addMod({ name: 'EnemyDamageTaken', type: 'INC', value: 10, flags: ModFlag.Spell, keywordFlags: 0, source: 'Unnerved' });
  }
  const stacks = numeric.witheredStacks.resolve(cfg).value;
  if (stacks > 0) {
    const alreadyApplied =
      build.game === 'poe2'
        ? Math.max(0, Number(auraEnemyDb.getEvalContext().multipliers.WitheredStack ?? 0))
        : 0;
    const effectiveAddStacks = Math.max(0, stacks - alreadyApplied);
    const basePerStack = build.game === 'poe2' ? 5 : 6;
    const perStack = Math.floor(basePerStack * Math.max(0, 1 + db.sum('INC', 'WitherEffect') / 100) + 1e-9);
    const witherInc = effectiveAddStacks * perStack;
    if (witherInc > 0) {
      auraEnemyDb.addMod({
        name: build.game === 'poe2' ? 'DamageTakenOverTime' : 'ChaosDamageTaken',
        type: 'INC',
        value: witherInc,
        flags: 0,
        keywordFlags: 0,
        source: `Withered (${stacks})`,
      });
    }
    if (build.game === 'poe2' && stacks > alreadyApplied) {
      auraEnemyDb.setMultiplier('WitheredStack', stacks);
    }
  }
  if (build.game === 'poe2') {
    const treeVersion = build.tree?.treeVersion;
    const wounds = FESTERING_WOUNDS_CONFIG_SPEC.resolve(cfg, { game: build.game, treeVersion });
    if (wounds.state !== 'unsupported') {
      const rawCandidate = wounds.state === 'absent' || (wounds.state === 'invalid' && wounds.sourceKey !== FESTERING_WOUNDS_CONFIG_SPEC.typedField)
        ? auraEnemyDb.getEvalContext().multipliers.FesteringWounds ?? db.getEvalContext().multipliers.FesteringWounds
        : wounds.value;
      const appliedStacks = applyPoe2FesteringWoundsToEnemyDb(auraEnemyDb, rawCandidate, treeVersion);
      if (rawCandidate !== undefined) db.setMultiplier('FesteringWounds', appliedStacks);
    } else {
      applyPoe2FesteringWoundsToEnemyDb(auraEnemyDb, 0, treeVersion);
    }
  }

  if (build.game === 'poe2') {
    // Upstream PoB 2 CalcPerform.lua:718-721: Incision stacks grant SelfBleedChance (up to 10 stacks).
    const rawIncisionStacks = Number(
      auraEnemyDb.getEvalContext().multipliers.IncisionStack ??
        db.getEvalContext().multipliers.IncisionStack ??
        cfg.rawInputs?.multiplierIncisionStackCount ??
        0,
    );
    const incisionStacks = Number.isFinite(rawIncisionStacks)
      ? Math.min(10, Math.max(0, Math.floor(rawIncisionStacks)))
      : 0;
    if (incisionStacks > 0) {
      const incisionPerStack = 10 * Math.max(0, 1 + db.sum('INC', 'IncisionEffect') / 100);
      const incisionBleedChance = incisionPerStack * incisionStacks;
      if (incisionBleedChance > 0) {
        auraEnemyDb.addMod({
          name: 'SelfBleedChance',
          type: 'BASE',
          value: incisionBleedChance,
          flags: 0,
          keywordFlags: 0,
          source: `Incision (${incisionStacks})`,
        });
      }
    }
  }
  if (build.game === 'poe2') {
    // Upstream PoB 2 `ConfigOptions.lua:1885-1892` & `CalcPerform.lua:472-485`:
    // Gate `conditionEnemy<El>Exposure` on `CanApply<El>Exposure` (requires Exposure source on player/skills/items).
    collectPoe2ExposureEffects(build, db, auraEnemyDb);
    const applyPoe2ExposureCfg = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const hasSource =
        db.sum('BASE', `${el}ExposureChance`) > 0 ||
        db.flag('InflictExposure') ||
        !!auraEnemyDb.getEvalContext().conditions['SkillCanApply' + el + 'Exposure'];
      db.setCondition(`CanApply${el}Exposure`, hasSource);
      if (cfgEnabled && hasSource) {
        auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'BASE', value: 30, flags: 0, keywordFlags: 0, source: 'Config' });
        db.setCondition(`Enemy${el}Exposure`, true);
        db.setCondition('EnemyExposure', true);
        auraEnemyDb.setCondition(`${el}Exposure`, true);
        auraEnemyDb.setCondition('Exposure', true);
      }
    };
    applyPoe2ExposureCfg('Fire', Boolean(cfg.enemyFireExposure));
    applyPoe2ExposureCfg('Cold', Boolean(cfg.enemyColdExposure));
    applyPoe2ExposureCfg('Lightning', Boolean(cfg.enemyLightningExposure));
  } else {
    const extraExposure = db.sum('BASE', 'ExtraExposure');
    const exposureEffMult = Math.max(0, 1 + db.sum('INC', 'ExposureEffect') / 100);
    const exposureMinFloor = db.override('ExposureMin'); // e.g. -18 from Elemental Mastery
    const rawWocType = typeof cfg.rawInputs?.waveOfConvictionExposureType === 'string'
      ? cfg.rawInputs.waveOfConvictionExposureType.trim()
      : '';
    const hasEnabledWoc = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'wave of conviction'),
    );
    const hasEnabledFrostBomb = build.skills.some(
      (grp) =>
        grp.enabled &&
        (!attackAuraMain || isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'frost bomb'),
    );
    const wocExposureEl =
      hasEnabledWoc && (rawWocType === 'Fire' || rawWocType === 'Cold' || rawWocType === 'Lightning')
        ? rawWocType
        : '';
    const applyPoe1Exposure = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const statName = `Enemy${el}Resist`;
      const auraStatName = `${el}Resist`;
      // Check existing item/skill exposure mods in db (e.g. Eldritch Gloves "-11% Fire Exposure on Hit")
      // AND exposure mods already placed on auraEnemyDb (e.g. Wave of Conviction / Hydrosphere / Frost Bomb)
      const existingExpVal = db
        .calcStat(statName)
        .sources.filter(
          (s) =>
            s.type === 'BASE' &&
            typeof s.value === 'number' &&
            s.value < 0 &&
            (/exposure/i.test(s.source) || /item \(gloves\)/i.test(s.source)),
        )
        .reduce((acc, s) => acc + (s.value as number), 0);
      const auraExpSources = auraEnemyDb
        .calcStat(auraStatName)
        .sources.filter(
          (s) =>
            s.type === 'BASE' &&
            typeof s.value === 'number' &&
            s.value < 0 &&
            /exposure/i.test(s.source),
        );
      const auraExpSum = auraExpSources.reduce((acc, s) => acc + (s.value as number), 0);
      const auraExpVal = auraExpSources.reduce(
        (strongest, s) => Math.min(strongest, s.value as number),
        0,
      );
      const isWocEl = wocExposureEl === el;
      const isFrostBombCold = el === 'Cold' && hasEnabledFrostBomb;
      const hasAnyExposure = cfgEnabled || isWocEl || isFrostBombCold || existingExpVal < 0 || auraExpVal < 0;
      if (!hasAnyExposure) return;
      // PoB 1 never stacks two Exposures of the same element; auraExpVal from clusterAndReservation / AG
      // already includes its own scaling, so compute dbTarget separately and take the strongest.
      const baseDbExpMag = Math.max(cfgEnabled ? 10 : 0, isWocEl ? 15 : 0, isFrostBombCold ? 15 : 0, Math.abs(existingExpVal));
      let effBaseExp = baseDbExpMag;
      if (effBaseExp > 0 && exposureMinFloor !== null && exposureMinFloor < 0) {
        effBaseExp = Math.max(effBaseExp, Math.abs(exposureMinFloor));
      }
      const elExtraExposure = extraExposure + db.sum('BASE', `Extra${el}Exposure`);
      const dbTargetExp =
        effBaseExp > 0
          ? -Math.floor((effBaseExp + elExtraExposure) * exposureEffMult + 1e-9)
          : 0;
      const targetExp = Math.min(dbTargetExp, auraExpVal,
        auraExpVal < 0 && exposureMinFloor !== null ? exposureMinFloor : 0);
      const currentCombinedExp = existingExpVal + auraExpSum;
      const delta = targetExp - currentCombinedExp;
      if (delta !== 0) {
        db.addMod({ name: statName, type: 'BASE', value: delta, flags: 0, keywordFlags: 0, source: isWocEl ? `Wave of Conviction (${el} Exposure)` : `${el} Exposure` });
      }
      db.setCondition(`Enemy${el}Exposure`, true);
      db.setCondition('EnemyExposure', true);
    };
    applyPoe1Exposure('Fire', Boolean(cfg.enemyFireExposure));
    applyPoe1Exposure('Cold', Boolean(cfg.enemyColdExposure));
    applyPoe1Exposure('Lightning', Boolean(cfg.enemyLightningExposure));
  }

  // Populate ModDB Tag Evaluation Context (Conditions, Multipliers, Equipment Stats)
  const mainWeapon = mainWeaponResolved ?? (build.game === 'poe2' && activeWeapons.main
    ? getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon : undefined);
  const wtMain = mainWeapon?.weaponType;
  if (build.game === 'poe2') {
    const martialWeapons = new Set(['Bow', 'Crossbow', 'Claw', 'Dagger', 'Flail', 'Mace',
      'Quarterstaff', 'Spear', 'Sword', 'Axe', 'Trap']);
    const wtOff = activeWeapons.off ? (resolveItemEffectiveStats(activeWeapons.off, build.game).weaponStats
      ?? getBaseItemStats(activeWeapons.off.baseName, 0, 'poe2')?.weapon)?.weaponType : undefined;
    db.setCondition('UsingMartialWeapon', [wtMain, wtOff]
      .some(type => type !== undefined && martialWeapons.has(type)));
    db.setCondition('UsingTrap', wtMain === 'Trap' || wtOff === 'Trap');
  }
  const usingQuarterstaff = wtMain === 'Quarterstaff' || (build.game === 'poe2' && !activeWeapons.main && !activeWeapons.off &&
    (db.flag('HollowPalmTechnique') || Boolean(db.getEvalContext().conditions.HollowPalm)));
  const usingStaff = wtMain === 'Staff' || usingQuarterstaff;
  const usingTwoHanded = Boolean(mainWeapon?.twoHanded);
  const usingOneHanded = Boolean(mainWeapon && !mainWeapon.twoHanded);
  const activeHeraldCount = auraEval.auras.filter((a) => a.isHerald).length;
  const hasActiveHerald = activeHeraldCount > 0;
  for (const a of auraEval.auras) {
    if (!a.isHerald) continue;
    const hKey = a.gemName.replace(/[^A-Za-z]/g, '');
    if (hKey) {
      db.setCondition(`AffectedBy${hKey}`, true);
    }
  }
  const activeAuraCount = auraEval.auraCountAffectingPlayer;
  const hasLifeResActive = auraEval.lifeReservations.some(
    (r) => !r.zeroedByBlessing && (r.basePct > 0 || r.baseFlat > 0),
  );
  const hasManaResActive = auraEval.manaReservations.some(
    (r) => !r.zeroedByBlessing && (r.basePct > 0 || r.baseFlat > 0),
  );
  if (!bodyArmourEquipped || !bodyArmourHasLifeMod) {
    db.setCondition('NoLifeModOnBodyArmour', true);
  }
  if (hasLifeResActive && hasManaResActive) {
    db.setCondition('ReservedLifeAndMana', true);
  }
  const surroundedEnemiesReq = 5 - db.sum('BASE', 'SurroundedEnemyReduction');
  if (build.game === 'poe2') {
    const extraDecay = cfg.decayInflictedPerSecond ?? Number(cfg.rawInputs?.decayInflictedPerSecond ?? 0);
    if (extraDecay > 0) db.addMod({ name: 'DecayInflictedPerSecond', type: 'BASE', value: extraDecay,
      flags: 0, keywordFlags: 0, source: 'Config' });
    const alwaysDecayed = cfg.conditionEnemyAlwaysDecayed ??
      (cfg.rawInputs?.conditionEnemyAlwaysDecayed !== undefined
        ? Boolean(cfg.rawInputs.conditionEnemyAlwaysDecayed) : Boolean(cfg.rawInputs?.conditionEnemyHasDecay));
    if (alwaysDecayed) db.addMod({ name: 'EnemyAlwaysDecayed', type: 'FLAG', value: true, target: 'player',
      flags: 0, keywordFlags: 0, source: 'Config' });
  }
  const cfgEnemyCount = Number(cfg.rawInputs?.enemyCount ?? cfg.rawInputs?.multiplierNearbyEnemyCount ?? 1);
  if (
    surroundedEnemiesReq <= (Number.isFinite(cfgEnemyCount) && cfgEnemyCount > 0 ? cfgEnemyCount : 1) ||
    (cfg.conditionSurrounded ?? cfg.rawInputs?.conditionSurrounded) === true
  ) {
    db.setCondition('Surrounded', true);
  }
  // Ally & Companion presence (`NearbyAlly`, `HaveCompanion`, `CompanionInPresence`)
  // are resolved authoritatively in `calcSetup.ts` via `resolveAllyPresenceState`.
  const isBloodMageAsc =
    build.game === 'poe2' && (build.ascendancyId ?? '').trim().toLowerCase() === 'blood mage';
  if (isBloodMageAsc || db.flag('BloodMagic') || db.sum('BASE', 'ManaCostConvertToLife') > 0) {
    db.setCondition('SpellCostsLife', true);
  }
  const mainWeaponHandedness = resolveItemWeaponHandedness(activeWeapons.main, build.game, mainWeaponResolved);
  const mainOccupiesBothHands = Boolean(mainWeaponHandedness?.twoHanded && !mainFitsOneHand);
  const offHandEmpty = !activeWeapons.off && !usingShield && focusLocalEs === 0 && !mainOccupiesBothHands;
  db.setCondition('OffHandIsEmpty', offHandEmpty);
  // Automatic PoB CalcPerform combat conditions derived from main skill group (active + linked totem/meta supports)
  if (initialMainGroup) {
    let seenPrimaryActive = false;
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      const tagsL = new Set([
        ...gd.tags.map((t) => t.toLowerCase()),
        ...(gd.skillTypes ?? []).map((t) => t.toLowerCase()),
      ]);
      const isTotemGem =
        tagsL.has('totem') ||
        tagsL.has('summonsattacktotem') ||
        tagsL.has('summonstotem') ||
        tagsL.has('usedbytotem') ||
        gd.name.en.toLowerCase().includes('totem');
      if (isTotemGem) {
        db.setCondition('HaveTotem', true);
      }
      if (gd.category === 'active' && !seenPrimaryActive) {
        seenPrimaryActive = true;
        if (tagsL.has('channelling') || tagsL.has('channel')) {
          db.setCondition('Channelling', true);
        }
      }
    }
  }
  db.setCondition('LowLife', Boolean(cfg.conditionLowLife));
  if (cfg.rawInputs?.conditionLowMana) db.setCondition('LowMana', true);
  db.setCondition(
    'FullLife',
    Boolean(cfg.conditionFullLife) ||
      Boolean(cfg.rawInputs?.conditionFullLife) ||
      db.flag('Condition:FullLife') ||
      db.flag('ChaosInoculation'),
  );
  db.setCondition('FullMana', Boolean(cfg.rawInputs?.conditionFullMana) || db.flag('Condition:FullMana'));
  const dualWeapon = build.game === 'poe1' && !isDualWielding && db.flag('CountsAsDualWielding');
  db.setCondition('DualWielding', isDualWielding || dualWeapon);
  // A single weapon counting as two is discovered after tree collection seeds normal dual wielding.
  if (dualWeapon) {
    const doubled = db.flag('DualWieldBonusesDoubled');
    db.addMod({ name: 'Speed', type: 'MORE', value: doubled || db.flag('DoubledInherentDualWieldingSpeed') ? 20 : 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Dual Wielding' });
    if (!db.flag('NoInherentBlock')) {
      db.addMod({ name: 'BlockChance', type: 'BASE', value: doubled || db.flag('DoubledInherentDualWieldingBlock') ? 40 : 20,
        flags: 0, keywordFlags: 0, source: 'Dual Wielding', sourceId: MECHANIC_SOURCE.dualWieldBlock });
    }
  }
  db.setCondition('UsingShield', usingShield);
  db.setCondition('UsingStaff', usingStaff);
  db.setCondition('UsingTwoHandedWeapon', usingTwoHanded);
  db.setCondition('UsingOneHandedWeapon', usingOneHanded);
  db.setCondition('UsingBow', wtMain === 'Bow');
  const usingArcaneArcheryWand = build.game === 'poe2' && wtMain === 'Bow' &&
    nonFlaskEquippedForUniques.some(({ slot, item }) =>
      isOffHandWeaponSlot(slot) &&
      (item.weaponStats?.weaponType === 'Wand' || /\bwand\b/i.test(item.baseName)));
  db.setCondition('UsingWand', wtMain === 'Wand' || usingArcaneArcheryWand);
  db.setCondition('UsingClaw', wtMain === 'Claw');
  db.setCondition('UsingDagger', wtMain === 'Dagger');
  db.setCondition('UsingSword', wtMain === 'Sword');
  db.setCondition('UsingAxe', wtMain === 'Axe');
  db.setCondition('UsingMace', wtMain === 'Mace');
  db.setCondition('UsingQuarterstaff', usingQuarterstaff);
  db.setCondition('UsingCrossbow', wtMain === 'Crossbow');
  const mainHandItemForCond = nonFlaskEquippedForUniques.find((e) => isMainHandWeaponSlot(e.slot))?.item;
  db.setCondition(
    'UsingSpear',
    (wtMain as string | undefined) === 'Spear' || Boolean(mainHandItemForCond && /spear/i.test(mainHandItemForCond.baseName)),
  );
  const rawCfgEnemyDist = Number(
    cfg.rawInputs?.enemyDistance ??
      cfg.rawInputs?.projectileDistance ??
      (build.game === 'poe2' ? cfg.rawInputs?.enemyDistancePlaceholder : undefined) ??
      20,
  );
  const effEnemyDist = Number.isFinite(rawCfgEnemyDist) && rawCfgEnemyDist >= 0 ? rawCfgEnemyDist : 20;
  db.setStat('EnemyDistance', effEnemyDist);
  db.setMultiplier('enemyDistance', effEnemyDist);
  if (build.game === 'poe2') {
    const initPresenceRadius =
      (40 + db.sum('BASE', 'PresenceRadius')) *
      Math.max(0, 1 + db.sum('INC', 'PresenceRadius') / 100) *
      db.more('PresenceRadius');
    const initInPresence = initPresenceRadius >= effEnemyDist;
    db.setCondition('EnemyInPresence', initInPresence);
    auraEnemyDb.setCondition('EnemyInPresence', initInPresence);
  }
  if (shieldLocalArmour > 0) db.setStat('ShieldArmour', shieldLocalArmour);
  if (shieldLocalEvasion > 0) db.setStat('ShieldEvasion', shieldLocalEvasion);
  mergeEnemyConditions(cfg, db, auraEnemyDb);
  if (build.game === 'poe2') {
    applyEmbankmentAuras(build, db);
    applyPoe2BlockSupport(build, db);
  }
  if (typeof cfg.rawInputs?.multiplierMinionsInPresence === 'number') {
    const mpc = Math.max(0, cfg.rawInputs.multiplierMinionsInPresence);
    db.setMultiplier('MinionPresenceCount', mpc);
    auraEnemyDb.setMultiplier('MinionPresenceCount', mpc);
  }
  // PoE 2 `Inspiring Ally` (`CompanionDamageAppliesToPlayer`): apply CompanionDamage INC to player Damage INC
  if (build.game === 'poe2' && db.flag('CompanionDamageAppliesToPlayer')) {
    const compInc = db.sum('INC', 'CompanionDamage');
    if (compInc !== 0) {
      db.addMod({
        name: 'Damage',
        type: 'INC',
        value: compInc,
        flags: 0,
        keywordFlags: 0,
        source: 'Inspiring Ally (Companion Damage)',
      });
    }
  }
  db.setCondition('AffectedByHerald', hasActiveHerald);
  const onConsGround = Boolean(flaskEval.grantsConsecratedGround || cfg.rawInputs?.conditionOnConsecratedGround);
  db.setCondition('OnConsecratedGround', onConsGround);
  if (build.game === 'poe1' && onConsGround) {
    const consAccBase = db.sum('INC', 'ConsecratedGroundAlsoAccuracy');
    if (consAccBase > 0) {
      const consEffMult = Math.max(0, 1 + db.sum('INC', 'ConsecratedGroundEffect') / 100);
      const consAccInc = Math.floor(consAccBase * consEffMult + 1e-9);
      if (consAccInc > 0) {
        db.addMod({
          name: 'Accuracy',
          type: 'INC',
          value: consAccInc,
          flags: 0,
          keywordFlags: 0,
          source: 'Consecrated Ground',
        });
      }
    }
  }
  db.setMultiplier('Herald', activeHeraldCount);
  db.setMultiplier('AuraAffectingSelf', activeAuraCount);
  db.setMultiplier('AuraOrHeraldAffectingSelf', activeAuraCount + activeHeraldCount);
  db.setMultiplier('RedSocket', socketColorTotals.R);
  db.setMultiplier('GreenSocket', socketColorTotals.G);
  db.setMultiplier('BlueSocket', socketColorTotals.B);
  db.setMultiplier('WhiteSocket', socketColorTotals.W);
  db.setMultiplier('SocketFilled', totalSocketFilledCount);
  const grandSpectrumCount = allJewelItems.filter((j) => /grand spectrum/i.test(j.name)).length;
  if (grandSpectrumCount > 0) {
    db.setMultiplier('GrandSpectrum', grandSpectrumCount);
  }
  db.setMultiplier('RunesSocketedInBody Armour', bodyArmourFilledRunes);
  for (const [slotKey, cols] of Object.entries(socketColorBySlot)) {
    db.setMultiplier(`RedSocketIn${slotKey}`, cols.R);
    db.setMultiplier(`GreenSocketIn${slotKey}`, cols.G);
    db.setMultiplier(`BlueSocketIn${slotKey}`, cols.B);
    db.setMultiplier(`WhiteSocketIn${slotKey}`, cols.W);
  }
  if (
    usingStaff &&
    (socketColorBySlot['Weapon 1']?.R ?? 0) >= 1 &&
    (socketColorBySlot['Weapon 1']?.B ?? 0) >= 1
  ) {
    db.setCondition('StaffHasRedAndBlueSocket', true);
  }
  for (const [infKey, infVal] of Object.entries(influenceCounts)) {
    if (infVal > 0) db.setMultiplier(infKey, infVal);
  }
  // Empty coloured sockets on equipped gear (for The Untouched Soul)
  if (build.game === 'poe1') {
    const socketedGemCountBySlot: Record<string, number> = {};
    for (const grp of build.skills) {
      if (!grp.enabled || !grp.slot || grp.source) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd) continue;
        socketedGemCountBySlot[grp.slot] = (socketedGemCountBySlot[grp.slot] ?? 0) + 1;
      }
    }
    const empty = { R: 0, G: 0, B: 0, W: 0 };
    for (const { slot, item } of equippedItems) {
      if (!socketColorBySlot[slot] || !item.sockets) continue;
      // CalcSetup assigns gems to socket positions in order, independently of
      // their colours. Item-granted skills do not occupy a socket.
      const sockets = item.sockets.toUpperCase().match(/[RGBWA]/g) ?? [];
      const used = socketedGemCountBySlot[slot] ?? 0;
      sockets.forEach((color, index) => {
        if (index >= used && color in empty) empty[color as keyof typeof empty]++;
      });
    }
    const emptyR = Number(cfg.rawInputs?.overrideEmptyRedSockets ?? empty.R);
    const emptyG = Number(cfg.rawInputs?.overrideEmptyGreenSockets ?? empty.G);
    const emptyB = Number(cfg.rawInputs?.overrideEmptyBlueSockets ?? empty.B);
    const emptyW = Number(cfg.rawInputs?.overrideEmptyWhiteSockets ?? empty.W);
    db.setMultiplier('EmptyRedSocketsInAnySlot', emptyR);
    db.setMultiplier('EmptyGreenSocketsInAnySlot', emptyG);
    db.setMultiplier('EmptyBlueSocketsInAnySlot', emptyB);
    db.setMultiplier('EmptyWhiteSocketsInAnySlot', emptyW);
    const lifePerEmptyR = db.sum('BASE', 'LifePerEmptyRedSocket');
    if (lifePerEmptyR > 0 && emptyR > 0) {
      db.addMod({ name: 'Life', type: 'BASE', value: lifePerEmptyR * emptyR, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Red Sockets)' });
    }
    const accPerEmptyG = db.sum('BASE', 'AccuracyPerEmptyGreenSocket');
    if (accPerEmptyG > 0 && emptyG > 0) {
      db.addMod({ name: 'Accuracy', type: 'BASE', value: accPerEmptyG * emptyG, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Green Sockets)' });
    }
    const manaPerEmptyB = db.sum('BASE', 'ManaPerEmptyBlueSocket');
    if (manaPerEmptyB > 0 && emptyB > 0) {
      db.addMod({ name: 'Mana', type: 'BASE', value: manaPerEmptyB * emptyB, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Blue Sockets)' });
    }
    const resPerEmptyW = db.sum('BASE', 'AllEleResPerEmptyWhiteSocket');
    if (resPerEmptyW > 0 && emptyW > 0) {
      for (const rs of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
        db.addMod({ name: rs, type: 'BASE', value: resPerEmptyW * emptyW, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty White Sockets)' });
      }
    }
  }
  // Shrine buffs granted by items (Blunderbore, The Gull) & Config (CalcPerform.lua:142-235)
  // A regular shrine suppresses the corresponding lesser shrine (CalcSetup).
  // Their magnitudes scale with ShrineBuffEffect + BuffEffectOnSelf.
  const attackShrines = usesAttackShrines(build, initialMainGroup);
  const shrineEffMult = Math.max(0, 1 + db.sum('INC', ['ShrineBuffEffect', 'BuffEffectOnSelf']) / 100);
  if (db.sum('BASE', 'ShrineBuff:LesserMassive') > 0 && db.sum('BASE', 'ShrineBuff:Massive') <= 0) {
    const pct = Math.floor(20 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Life', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
    db.addMod({ name: 'AreaOfEffect', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Massive') > 0) {
    const pct = Math.floor(40 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Life', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
    db.addMod({ name: 'AreaOfEffect', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserBrutal') > 0 && db.sum('BASE', 'ShrineBuff:Brutal') <= 0) {
    const pct = Math.floor(20 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Damage', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Brutal Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Brutal') > 0) {
    const pct = Math.floor((attackShrines ? 50 : 40) * shrineEffMult + 1e-9);
    db.addMod({ name: 'Damage', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Brutal Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserAcceleration') > 0 && db.sum('BASE', 'ShrineBuff:Acceleration') <= 0) {
    const pct = Math.floor((attackShrines ? 10 : 15) * shrineEffMult + 1e-9);
    db.addMod({ name: attackShrines ? 'ActionSpeed' : 'Speed', type: 'INC', value: pct, flags: attackShrines ? 0 : ModFlag.Attack, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
    if (!attackShrines) db.addMod({ name: 'Speed', type: 'INC', value: pct, flags: ModFlag.Spell, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Acceleration') > 0) {
    const pct = Math.floor(50 * shrineEffMult + 1e-9);
    db.addMod({ name: attackShrines ? 'ActionSpeed' : 'Speed', type: 'INC', value: pct, flags: attackShrines ? 0 : ModFlag.Attack, keywordFlags: 0, source: 'Acceleration Shrine' });
    if (!attackShrines) db.addMod({ name: 'Speed', type: 'INC', value: pct, flags: ModFlag.Spell, keywordFlags: 0, source: 'Acceleration Shrine' });
    db.addMod({ name: 'ProjectileSpeed', type: 'INC', value: Math.floor(80 * shrineEffMult + 1e-9), flags: 0, keywordFlags: 0, source: 'Acceleration Shrine' });
  }
  if (attackShrines && cfg.rawInputs?.buffEchoingShrine) {
    db.addMod({ name: 'Speed', type: 'MORE', value: Math.floor(100 * shrineEffMult),
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Echoing Shrine' });
    db.addMod({ name: 'RepeatCount', type: 'BASE', value: Math.floor(shrineEffMult),
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Echoing Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserImpenetrable') > 0 && db.sum('BASE', 'ShrineBuff:Impenetrable') <= 0) {
    const pct = Math.floor(50 * shrineEffMult + 1e-9);
    // Upstream PoB1 grants separate Armour and Evasion mods (not hybrid ArmourAndEvasion),
    // so Iron Reflexes applies both Armour INC and Evasion INC to converted Evasion.
    db.addMod({ name: 'Armour', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine (Armour)' });
    db.addMod({ name: 'Evasion', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine (Evasion)' });
    db.addMod({ name: 'EnergyShield', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine (ES)' });
  }
  if (db.sum('BASE', 'ShrineBuff:Impenetrable') > 0) {
    const pct = Math.floor(100 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Armour', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine (Armour)' });
    db.addMod({ name: 'Evasion', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine (Evasion)' });
    db.addMod({ name: 'EnergyShield', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine (ES)' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserResistance') > 0 && db.sum('BASE', 'ShrineBuff:Resistance') <= 0) {
    const resPct = Math.floor(25 * shrineEffMult + 1e-9);
    const maxResPct = Math.floor(2 * shrineEffMult + 1e-9);
    for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
      db.addMod({ name: r, type: 'BASE', value: resPct, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
    }
    for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax', 'ChaosResistMax'] as const) {
      db.addMod({ name: mr, type: 'BASE', value: maxResPct, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
    }
  }
  if (db.sum('BASE', 'ShrineBuff:Resistance') > 0) {
    const resPct = Math.floor(50 * shrineEffMult + 1e-9);
    const maxResPct = Math.floor(10 * shrineEffMult + 1e-9);
    for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
      db.addMod({ name: r, type: 'BASE', value: resPct, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
    }
    for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax', 'ChaosResistMax'] as const) {
      db.addMod({ name: mr, type: 'BASE', value: maxResPct, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
    }
  }
  db.setStat('ShieldBlock', shieldBaseBlock);
  db.setStat('BodyArmourES', bodyLocalEs);
  db.setStat('BodyArmourEvasion', bodyLocalEvasion);
  db.setStat('BodyArmourArmour', bodyLocalArmour);
  db.setStat('EnergyShieldOnBody Armour', bodyLocalEs);
  db.setStat('EvasionOnBody Armour', bodyLocalEvasion);
  db.setStat('ArmourOnBody Armour', bodyLocalArmour);
  db.setStat('HelmetES', helmetLocalEs);
  db.setStat('HelmetArmour', helmetLocalArmour);
  db.setStat('HelmetEvasion', helmetLocalEvasion);
  db.setStat('EnergyShieldOnHelmet', helmetLocalEs);
  db.setStat('ArmourOnHelmet', helmetLocalArmour);
  db.setStat('EvasionOnHelmet', helmetLocalEvasion);
  db.setStat('GlovesArmour', glovesLocalArmour);
  db.setStat('GlovesEvasion', glovesLocalEvasion);
  db.setStat('GlovesES', glovesLocalEs);
  db.setStat('ArmourOnGloves', glovesLocalArmour);
  db.setStat('EvasionOnGloves', glovesLocalEvasion);
  db.setStat('EnergyShieldOnGloves', glovesLocalEs);
  db.setStat('BootsArmour', bootsLocalArmour);
  db.setStat('BootsEvasion', bootsLocalEvasion);
  db.setStat('BootsES', bootsLocalEs);
  db.setStat('ArmourOnBoots', bootsLocalArmour);
  db.setStat('EvasionOnBoots', bootsLocalEvasion);
  db.setStat('EnergyShieldOnBoots', bootsLocalEs);
  db.setStat('FocusES', focusLocalEs);
  db.setStat('ShieldES', shieldLocalEs);
  db.setStat('ShieldArmour', shieldLocalArmour);
  db.setStat('ShieldEvasion', shieldLocalEvasion);
  db.setStat('ArmourOnWeapon 2', shieldLocalArmour);
  db.setStat('EvasionOnWeapon 2', shieldLocalEvasion);
  db.setStat('ArmourOrEvasionOnWeapon 2', shieldLocalArmour + shieldLocalEvasion);
  db.setStat('ArmourEvasionOnWeapon 2', shieldLocalArmour + shieldLocalEvasion);
  db.setStat('EnergyShieldOnWeapon 2', shieldLocalEs + focusLocalEs);
  applyMountainsTeachings(build, db);
  primeEquipmentRequirements(input);
  const armourOnEquippedArmour = bodyLocalArmour + helmetLocalArmour + glovesLocalArmour + bootsLocalArmour + shieldLocalArmour;
  db.setStat('ArmourOnEquippedArmour', armourOnEquippedArmour);
  db.setStat('ArmourOnAllArmourItems', armourOnEquippedArmour);
  db.setStat(
    'EvasionOnAllArmourItems',
    bodyLocalEvasion + helmetLocalEvasion + glovesLocalEvasion + bootsLocalEvasion + shieldLocalEvasion,
  );
  db.setStat(
    'EnergyShieldOnAllArmourItems',
    bodyLocalEs + helmetLocalEs + glovesLocalEs + bootsLocalEs + shieldLocalEs + focusLocalEs,
  );
  // PoE 2 Gemling Legionnaire Virtuous Barrier (`CalcSetup.lua:1839,2270-2285`) & Support-Gem Socket Counts (`CalcSetup.lua:2545-2601`):
  // - `StrengthMoteSkillCount / DexterityMoteSkillCount / IntelligenceMoteSkillCount` start at 3 each and add +2 for single-attribute
  //   active skill gems (+1 per required attribute for hybrid active gems), skipping Tree/Item/Default/VirtuousBarrier granted skills.
  // - `RedSupportGems / GreenSupportGems / BlueSupportGems` count enabled support gems only (for Thaumaturgical Infusion, Gem Studded, Unnatural Resilience).
  let totalStrMoteGems = build.game === 'poe2' ? 3 : 0;
  let totalDexMoteGems = build.game === 'poe2' ? 3 : 0;
  let totalIntMoteGems = build.game === 'poe2' ? 3 : 0;
  let redSupportGems = 0;
  let greenSupportGems = 0;
  let blueSupportGems = 0;
  let hasVirtuousBarrierSkill = false;
  let virtuousBarrierEnabled = false;
  for (const grp of build.skills) {
    const grpIsGranted = Boolean(grp.source && /^(?:Tree|Item):/i.test(grp.source));
    for (const gm of grp.gems) {
      if (/virtuousbarrier/i.test(gm.gemId)) {
        hasVirtuousBarrierSkill = true;
        if (grp.enabled && gm.enabled && gm.enableGlobal1 !== false) {
          virtuousBarrierEnabled = true;
        }
      }
    }
    if (!grp.enabled) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      if (gd.category === 'support') {
        if (gd.color === 'red') redSupportGems++;
        else if (gd.color === 'green') greenSupportGems++;
        else if (gd.color === 'blue') blueSupportGems++;
        // A support can also grant an active skill (for example a triggered
        // warcry). That active effect still contributes a Virtuous Barrier mote.
        if (!gd.tags.includes('grants_active_skill')) continue;
      }
      if (build.game === 'poe2') {
        if (grpIsGranted || Boolean(grp.slot) || /^poe2_playerdefault/i.test(gd.id) || /virtuousbarrier/i.test(gd.id)) {
          continue;
        }
        if (gm.enableGlobal1 === false && (gd.tags.includes('aura') || gd.tags.includes('persistent'))) {
          continue;
        }
        const reqAttrs: Array<'Str' | 'Dex' | 'Int'> = [];
        if (gd.tags.includes('strength')) reqAttrs.push('Str');
        if (gd.tags.includes('dexterity')) reqAttrs.push('Dex');
        if (gd.tags.includes('intelligence')) reqAttrs.push('Int');
        if (reqAttrs.length === 0 && gd.category === 'support') {
          if (gd.color === 'red') reqAttrs.push('Str');
          else if (gd.color === 'green') reqAttrs.push('Dex');
          else if (gd.color === 'blue') reqAttrs.push('Int');
        }
        if (reqAttrs.length === 0) {
          continue;
        }
        const moteValue = reqAttrs.length === 1 ? 2 : 1;
        for (const attr of reqAttrs) {
          if (attr === 'Str') totalStrMoteGems += moteValue;
          else if (attr === 'Dex') totalDexMoteGems += moteValue;
          else if (attr === 'Int') totalIntMoteGems += moteValue;
        }
      }
    }
  }
  db.setMultiplier('StrengthMoteSkillCount', totalStrMoteGems);
  db.setMultiplier('DexterityMoteSkillCount', totalDexMoteGems);
  db.setMultiplier('IntelligenceMoteSkillCount', totalIntMoteGems);
  db.setMultiplier('RedSupportGems', redSupportGems);
  db.setMultiplier('GreenSupportGems', greenSupportGems);
  db.setMultiplier('BlueSupportGems', blueSupportGems);
  if (build.game === 'poe2') {
    if (redSupportGems > greenSupportGems && redSupportGems > blueSupportGems) {
      db.setCondition('MajorityRedSocketedSupports', true);
    } else if (greenSupportGems > redSupportGems && greenSupportGems > blueSupportGems) {
      db.setCondition('MajorityGreenSocketedSupports', true);
    } else if (blueSupportGems > redSupportGems && blueSupportGems > greenSupportGems) {
      db.setCondition('MajorityBlueSocketedSupports', true);
    }
    const mostNumerous = Math.max(redSupportGems, greenSupportGems, blueSupportGems);
    if (mostNumerous > 0) {
      if (redSupportGems === mostNumerous) db.setCondition('MostNumerousRedSocketedSupports', true);
      if (greenSupportGems === mostNumerous) db.setCondition('MostNumerousGreenSocketedSupports', true);
      if (blueSupportGems === mostNumerous) db.setCondition('MostNumerousBlueSocketedSupports', true);
    }
    // Gemling Legionnaire `Essence of Virtue` -> `Virtuous Barrier` (`other.lua:19687-19716`):
    // 2% inc Life per Str Mote; 5% inc Armour/Evasion/ES per Dex Mote; 5% inc Life/Mana Regen per Int Mote.
    const hasEssenceOfVirtue = allAllocatedNodeDefs.some(
      (n) => n.name.en.trim().toLowerCase() === 'essence of virtue',
    );
    const compiledVirtuousBarrier = db.calcStat('Life').sources.some((mod) => mod.source.startsWith('Aura/Buff: Virtuous Barrier'));
    if (!compiledVirtuousBarrier && ((hasEssenceOfVirtue && (!hasVirtuousBarrierSkill || virtuousBarrierEnabled)) || virtuousBarrierEnabled)) {
      const vbSrc = 'Skill: Virtuous Barrier (Essence of Virtue)';
      if (totalStrMoteGems > 0) {
        db.addMod({ name: 'Life', type: 'INC', value: totalStrMoteGems * 2, flags: 0, keywordFlags: 0, source: vbSrc });
      }
      if (totalDexMoteGems > 0) {
        db.addMod({ name: 'Armour', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'Evasion', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'EnergyShield', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
      }
      if (totalIntMoteGems > 0) {
        db.addMod({ name: 'LifeRegen', type: 'INC', value: totalIntMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'ManaRegen', type: 'INC', value: totalIntMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
      }
    }
  }
  if (build.game === 'poe2' && db.flag('UmbralWell')) {
    for (const grp of build.skills) {
      if (!grp.enabled || (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet))) continue;
      for (const gem of grp.gems) {
        if (!gem.enabled || gem.enableGlobal1 === false) continue;
        const def = getGemById('poe2', gem.gemId);
        if (!def || def.name.en !== 'Skeletal Frost Mage') continue;
        const level = resolveEffectiveBuffGemLevel(def, gem, grp, db, (id) => getGemById('poe2', id));
        const mods = resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
        const buff = mods.find((mod) => mod.name === 'UmbralWellBuffValue' && typeof mod.value === 'number');
        if (buff && typeof buff.value === 'number') {
          db.addMod({ name: 'EnergyShield', type: 'INC', value: buff.value * Math.max(0, gem.count ?? 1),
            flags: 0, keywordFlags: 0, source: 'Umbral Well (Skeletal Frost Mage)' });
        }
      }
    }
  }
  if (build.game === 'poe2') {
    const maxCharmCap = /^0[_.]/.test(build.tree.treeVersion || '') ? 3 : 6;
    const explicitCharmOverride = db.override('CharmLimit') ?? db.override('CharmSlots');
    const questCharms = Number(cfg.rawInputs?.__questCharmSlots ?? 0);
    const dbCharmSlots = db.sum('BASE', ['CharmSlots', 'CharmLimit']);
    const beltFallback = beltCharmSlots && !db.calcStat('CharmSlots').sources
      .some(mod => mod.source.startsWith('Item (Belt):')) ? beltCharmSlots : 0;
    const resolvedCharmSlots = dbCharmSlots + beltFallback + questCharms;
    const totalCharmSlots = Math.min(maxCharmCap, Math.max(0, explicitCharmOverride ?? resolvedCharmSlots));
    const equipped = collectEquippedPoe2Charms(build);
    const activeCharms = charmEval?.activeSlots.length ?? equipped.filter(({ slot }) => build.activeFlaskSlots?.[slot]).length;
    const emptyCharmCount = Math.max(0, totalCharmSlots - equipped.length);
    db.setStat('CharmLimit', totalCharmSlots);
    db.setStat('EmptyCharms', emptyCharmCount);
    db.setMultiplier('EmptyCharmSlot', emptyCharmCount);
    // The generic raw-input pass in calcSetup runs first. Resolve aliases here
    // so the canonical checkbox, including explicit false, has final precedence.
    const usingCharm = !db.flag('CannotUseCharms') && (cfg.rawInputs?.conditionUsingCharm === true ||
      (cfg.rawInputs?.conditionUsingCharm !== false && (
        cfg.rawInputs?.conditionActiveCharm === true ||
        (activeCharms > 0 && cfg.rawInputs?.conditionActiveCharm !== false)
      )));
    db.setCondition('UsingCharm', usingCharm);
    db.setCondition('ActiveCharm', usingCharm);
  }
  const distinctMasteryTypes = new Set<string>();
  let allocatedLifeMasteryCount = 0;
  const activeMasteryEntries = Object.entries(build.tree.masteryEffects ?? {}).filter(([id]) =>
    build.game !== 'poe1' || !build.tree.nodeOverrides?.[Number(id)]);
  // An unresolved description still represents a selected mastery; use its
  // node id when the historical mastery type is unavailable.
  for (const [mIdStr, mText] of activeMasteryEntries) {
    if (build.game !== 'poe1' && !mText) continue;
    const mn = tree.nodes[Number(mIdStr)]?.name.en ?? mIdStr;
    distinctMasteryTypes.add(mn);
    if (mn.toLowerCase().includes('life mastery')) {
      allocatedLifeMasteryCount++;
    }
  }
  db.setMultiplier('AllocatedMastery', activeMasteryEntries.length);
  db.setMultiplier('AllocatedMasteryType', distinctMasteryTypes.size);
  db.setMultiplier('AllocatedLifeMastery', allocatedLifeMasteryCount);
  db.setCondition('AtLeast6LifeMasteries', allocatedLifeMasteryCount >= 6);

  // PoE 1 pre-defence Warcry Power (`Warning Call`) & Default Non-Vaal Summoned Minion count (`Bonemeld`)
  if (build.game === 'poe1') {
    const hasEnabledWarcrySkill = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          return Boolean(
            gd &&
              gd.category === 'active' &&
              (gd.tags.includes('warcry') || (gd.skillTypes ?? []).some((t) => /warcry/i.test(t))),
          );
        }),
    );
    if (
      hasEnabledWarcrySkill &&
      cfg.rawInputs?.conditionUsedWarcryRecently !== false &&
      cfg.rawInputs?.conditionUsedWarcryInPast8Seconds !== false
    ) {
      db.setCondition('UsedWarcryInPast8Seconds', true);
    }
    const minWcPower = Math.max(
      db.sum('BASE', ['WarcryMinimumPower', 'MinimumWarcryPower']),
      db.sum('BASE', ['WarcryMinimumPower', 'MinimumWarcryPower'], 0, KeywordFlag.Warcry),
    );
    const defaultWcPower = Math.max(minWcPower, cfg.enemyIsBoss && cfg.enemyIsBoss !== 'None' ? 20 : 5);
    const effWcPower =
      typeof cfg.rawInputs?.multiplierWarcryPower === 'number'
        ? cfg.rawInputs.multiplierWarcryPower
        : defaultWcPower;
    db.setStat('WarcryPower', effWcPower);
    if (db.getEvalContext().multipliers.WarcryPower === undefined) {
      db.setMultiplier('WarcryPower', effWcPower);
    }

    primePoe1SummonedMinionCounts(build, db, nonFlaskEquippedForUniques);
  }

  // Necromancer Commander of Darkness per-aura speed bonus (now that activeAuraCount is resolved)
  if (
    build.game === 'poe1' &&
    activeAuraCount > 0 &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'commander of darkness')
  ) {
    const speedBonus = activeAuraCount * 3;
    let hasParsedCommanderSpeed = false;
    for (const [key, list] of db.entriesByPrefix('Speed')) {
      if (key !== 'Speed') continue;
      if (list.some((m) => m.source.toLowerCase().includes('commander of darkness'))) {
        hasParsedCommanderSpeed = true;
        break;
      }
    }
    if (!hasParsedCommanderSpeed) {
      db.addMod({ name: 'Speed', type: 'INC', value: speedBonus, flags: ModFlag.Attack, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
      db.addMod({ name: 'Speed', type: 'INC', value: speedBonus, flags: ModFlag.Spell, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
    }
    db.addMod({ name: 'MinionSpeed', type: 'INC', value: speedBonus, flags: 0, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
  }

  const { maxPower, maxFrenzy, maxEndurance, activePower, activeEndurance,
    ordinaryFrenzy, affliction, brutal, chargesAndRage } = publishCharges(input, true);
  // PoE 1 Berserk gem (`poe1_berserk`) grants `40 + (lv - 1) + floor(qual * 0.5)%` increased Rage Effect
  // (must be injected BEFORE effRageEffect & Crave the Slaughter so both MORE Attack Damage and Attack Speed scale!).
  if (build.game === 'poe1' && chargesAndRage.rage > 0) {
    let bestPoe1Berserk: { level: number; quality: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'berserk') {
          if (!bestPoe1Berserk || gm.level > bestPoe1Berserk.level) {
            bestPoe1Berserk = { level: gm.level, quality: gm.quality ?? 0 };
          }
        }
      }
    }
    if (bestPoe1Berserk) {
      const alreadyHasBerserkRageEff = db
        .calcStat('RageEffect')
        .sources.some((s) => s.type === 'INC' && /\bberserk\b/i.test(s.source));
      if (!alreadyHasBerserkRageEff) {
        const bLv = Math.min(40, Math.max(1, bestPoe1Berserk.level));
        const attackMain = initialMainGroup?.gems.some((gem) => gem.enabled &&
          (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack);
        const bEff = 40 + (bLv - 1) + (attackMain ? 0 : Math.floor(Math.max(0, bestPoe1Berserk.quality) * 0.5));
        db.addMod({
          name: 'RageEffect',
          type: 'INC',
          value: bEff,
          flags: 0,
          keywordFlags: 0,
          source: `Skill: Berserk (Lv.${bLv})`,
        });
      }
    }
  }
  // PoE 2 Berserk persistent buff (`poe2_berserk`): inject RageEffect INC BEFORE effRageEffect & Defence
  // so `Every Rage also grants 1% increased Armour / Evasion` scales accurately on Defence too!
  if (build.game === 'poe2' && chargesAndRage.rage > 0) {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) {
        continue;
      }
      const bGem = grp.gems.find(
        (gm) => gm.enabled && gm.enableGlobal1 !== false && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk',
      );
      if (!bGem) continue;
      const bDef = getGemById('poe2', bGem.gemId)!;
      const globalGemLv = Math.floor(db.sum('BASE', 'GemLevel:all') + 1e-9);
      const bSupports = grp.gems.flatMap((gm) => {
        if (!gm.enabled || gm === bGem) return [];
        const d = getGemById('poe2', gm.gemId);
        return d && d.category === 'support' ? [{ gem: d, instance: gm }] : [];
      });
      const extraSupLv = resolvePoe2LinkedGemBonuses(bDef, bGem, grp, bSupports, db, []).levelBonus;
      const bLv = Math.min(40, Math.max(1, bGem.level + globalGemLv + extraSupLv));
      const bQual = Math.max(0, (bGem.quality ?? 0) + Math.floor(db.sum('BASE', 'GemQuality:all') + 1e-9));
      const bCmods = resolveGemLevelEntry(bDef, bLv)?.compiledMods ?? bDef.compiledMods ?? [];
      const rawEff =
        (bCmods.find((m) => m.name === 'RageEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        (bLv <= 30 ? 39 + bLv : 69 + Math.floor((bLv - 30) / 2));
      const desiredEff = rawEff + Math.floor(bQual * 0.5);
      const alreadyHas = db
        .calcStat('RageEffect')
        .sources.some((s) => s.type === 'INC' && /\bberserk\b/i.test(s.source));
      if (!alreadyHas && desiredEff > 0) {
        db.addMod({
          name: 'RageEffect',
          type: 'INC',
          value: desiredEff,
          flags: 0,
          keywordFlags: 0,
          source: `Skill: Berserk (Lv.${bLv})`,
        });
      }
      break;
    }
  }
  const rageEffScale =
    Math.max(0, 1 + db.sum('INC', 'RageEffect') / 100) * db.more('RageEffect');
  const rageEffOverride = db.override('RageEffect');
  // Legacy parser entries retain the gain stat instead of PoB's capability
  // flag. Their weapon flags must not hide the existence of a Rage source.
  const legacyCanGainRage = db.entriesByPrefix('RageOn').some(([, mods]) =>
    mods.some((mod) => mod.type === 'BASE' && typeof mod.value === 'number' && mod.value > 0));
  const supportProvidesRage = build.game === 'poe1' && build.skills.some((group) => group.enabled &&
    (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
    group.gems.some((gem) => {
      const def = gem.enabled ? getGemById('poe1', gem.gemId) : undefined;
      return def?.category === 'active' && (def.modFlags & ModFlag.Attack) !== 0 && (def.modFlags & ModFlag.Melee) !== 0;
    }) && group.gems.some((gem) => {
      const def = gem.enabled ? getGemById('poe1', gem.gemId) : undefined;
      return def?.category === 'support' && def.compiledMods?.some((mod) =>
        mod.name === 'Condition:CanGainRage' && mod.type === 'FLAG' && mod.value === true && mod.target === 'player');
    }));
  const effRageEffect =
    build.game === 'poe1' && !db.flag('Condition:CanGainRage') && !supportProvidesRage && !legacyCanGainRage && db.sum('BASE', 'RageRegen') <= 0
      ? 0
      : rageEffOverride !== null
      ? Math.floor(rageEffOverride + 1e-9)
      : Math.floor(chargesAndRage.rage * rageEffScale + 1e-9);
  db.setMultiplier('RageEffect', effRageEffect);
  const inherentRageLossDelay = (build.game === 'poe2' ? 4 : 2) + db.sum('BASE', ['InherentRageLossDelay', 'RageLossDelay']);
  const inherentRageLossInc = db.sum('INC', ['InherentRageLoss', 'RageLossRate']) - db.sum('INC', 'RageLossSlower');
  const inherentRageLoss = db.flag(['InherentRageLossIsPrevented', 'NoInherentRageLoss'])
    ? 0 : (build.game === 'poe2' ? 5 : 10) * Math.max(0, 1 + inherentRageLossInc / 100);
  db.setStat('InherentRageLossDelay', inherentRageLossDelay);
  db.setStat('InherentRageLoss', inherentRageLoss);
  if (build.game === 'poe2' && effRageEffect !== chargesAndRage.rage) {
    db.setStat('Rage', effRageEffect);
  }
  // Explicit `BeenHitRecently` initialization for both PoE 1 & PoE 2 so `modTagEval` never
  // conflates player `HitRecently` (dealing a hit) with `BeenHitRecently` (taking a hit).
  db.setCondition(
    'BeenHitRecently',
    Boolean(
      cfg.rawInputs?.conditionBeenHitRecently ||
        Number(cfg.rawInputs?.multiplierBeenHitRecently ?? 0) > 0,
    ),
  );
  // PoE 2 Pre-Defence Combat & Totem Conditions (`CalcSetup.lua:717-735`):
  // Auto-populate `HitRecently`, `HitWithMeleeAttackRecently`, and `SummonedTotem` when main skill matches.
  if (build.game === 'poe2') {
    // Triggered windows persist independently of current Life and the four-second
    // Recently window. Generic ailments must never imply a damaging ailment.
    for (const name of ['HitByEnemyOnLowLifeInPast8Seconds',
      'InflictedDamagingAilmentInPast8Seconds', 'InflictedDamagingAilmentRecently']) {
      const configured = cfg.rawInputs?.[`condition${name}`];
      if (typeof configured === 'boolean') db.setCondition(name, configured);
    }
  }
  if (build.game === 'poe2' && initialMainGroup) {
    const mainActiveForDef = initialMainGroup.gems
      .filter((gm) => gm.enabled)
      .map((gm) => getGemById('poe2', gm.gemId))
      .find((d) => d && d.category === 'active' && !isPoe2MetaGemDefinition(d));
    const hasTotemSupport = initialMainGroup.gems.some((gm) => {
      if (!gm.enabled) return false;
      const gd = getGemById('poe2', gm.gemId);
      return Boolean(gd && gd.category === 'support' && (gd.tags.includes('totem') || /totem/i.test(gd.name.en)));
    });
    const isTotemMain = Boolean(
      mainActiveForDef &&
        (hasTotemSupport || initialMainGroup.gems.some((gem) => {
          const def = gem.enabled ? getGemById('poe2', gem.gemId) : undefined;
          return def?.skillTypes?.some((type) => /Summons(?:Attack)?Totem/i.test(type));
        }) ||
          mainActiveForDef.tags.includes('totem') ||
          (mainActiveForDef.skillTypes ?? []).some((t) => /^(?:Totem|Summons(?:Attack)?Totem|UsedByTotem)$/i.test(t)) ||
          /mortar cannon|ballista|ancestral warrior|shockwave totem|dark effigy/i.test(mainActiveForDef.name.en)),
    );
    if (isTotemMain && cfg.rawInputs?.conditionSummonedTotemRecently !== false) {
      db.setCondition('SummonedTotemRecently', true);
    }
    if (
      isTotemMain &&
      cfg.rawInputs?.totemsSummoned === undefined &&
      cfg.rawInputs?.multiplierSummonedTotem === undefined
    ) {
      const totemLim = Math.max(1, 1 + Math.floor(db.sum('BASE', ['ActiveTotemLimit', 'ActiveBallistaLimit', 'ActiveBallistaTotemsLimit'])));
      db.setCondition('HaveTotem', true);
      db.setMultiplier('SummonedTotem', totemLim);
      db.setMultiplier('ActiveTotem', totemLim);
      db.setMultiplier('TotemsSummoned', totemLim);
    }
    const isDirectPlayerHit = Boolean(
      mainActiveForDef &&
        !mainActiveForDef.minionBase &&
        !isTotemMain &&
        ((mainActiveForDef.modFlags & ModFlag.Hit) !== 0 ||
          mainActiveForDef.tags.includes('attack') ||
          (mainActiveForDef.tags.includes('spell') && Boolean(mainActiveForDef.baseDamage))),
    );
    if (isDirectPlayerHit && cfg.rawInputs?.conditionHitRecently !== false) {
      db.setCondition('HitRecently', true);
    }
  }
  if (effRageEffect > 0 && !db.flag('NoRageEffect')) {
    const grantsSpell =
      db.flag('Condition:RageSpellDamage') || db.flag('RageSpellDamage');
    db.addMod({
      name: 'Damage',
      type: 'MORE',
      value: effRageEffect,
      flags: grantsSpell ? ModFlag.Spell : ModFlag.Attack,
      keywordFlags: 0,
      source: `Rage (${chargesAndRage.rage})`,
    });
  }
  db.setCondition('WeaponSet1', build.activeWeaponSet === 1);
  db.setCondition('WeaponSet2', build.activeWeaponSet === 2);
  db.setCondition('WeaponSet3', build.activeWeaponSet === 3);

  if (build.game === 'poe1' && activePower > 0) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: activePower * 50,
      flags: 0,
      keywordFlags: 0,
      source: `Power Charges (${activePower})`,
    });
    if (db.flag('InnerConviction')) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: activePower * 3,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: `Inner Conviction (${activePower} Power Charges)`,
      });
    }
  }
  if (build.game === 'poe1') {
    if (brutal > 0) {
      db.addMod({ name: 'TripleDamageChance', type: 'BASE', value: brutal * 3,
        flags: 0, keywordFlags: 0, source: `Brutal Charges (${brutal})` });
    }
    if (affliction > 0) {
      const source = `Affliction Charges (${affliction})`;
      db.addMod({ name: 'Damage', type: 'MORE', value: affliction * 8,
        flags: 0, keywordFlags: KeywordFlag.Ailment, source });
      for (const ailment of ['Chill', 'Shock', 'Freeze', 'Scorch', 'Brittle', 'Sap']) {
        db.addMod({ name: `Enemy${ailment}Effect`, type: 'MORE', value: affliction * 8,
          flags: 0, keywordFlags: 0, source });
      }
    }
    if (ordinaryFrenzy > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: ordinaryFrenzy * 4, flags: ModFlag.Attack, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
      db.addMod({ name: 'Speed', type: 'INC', value: ordinaryFrenzy * 4, flags: ModFlag.Spell, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
      db.addMod({ name: 'Damage', type: 'MORE', value: ordinaryFrenzy * 4, flags: 0, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
    }
  }
  if (build.game === 'poe1' && activeEndurance > 0) {
    // Official PoE 1 3.25+ / 3.30 Endurance Charges: +4% Phys & Ele Damage Reduction per charge (no longer +4% Ele Res)
    db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: activeEndurance * 4, flags: 0, keywordFlags: 0, source: `Endurance Charges (${activeEndurance})` });
    db.addMod({ name: 'ElementalDamageReduction', type: 'BASE', value: activeEndurance * 4, flags: 0, keywordFlags: 0, source: `Endurance Charges (${activeEndurance})` });
  }
  injectChargeScaling(db, 'Power', activePower);
  injectChargeScaling(db, 'Frenzy', ordinaryFrenzy);
  injectChargeScaling(db, 'Endurance', activeEndurance);

  if (cfg.enemyTaunted) {
    const tauntDmg = db.sum('BASE', 'TauntedEnemyDamageTaken');
    if (tauntDmg > 0) {
      db.addMod({
        name: 'EnemyDamageTaken',
        type: 'INC',
        value: tauntDmg,
        flags: 0,
        keywordFlags: 0,
        source: 'Worthy Foe (Taunted Enemy)',
      });
    }
    if (db.flag('TauntedHitsCantBeEvaded')) {
      db.addMod({
        name: 'HitsCantBeEvaded',
        type: 'FLAG',
        value: true,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Worthy Foe (Taunted Enemy)',
      });
    }
  }

  if (cfg.enemyBlinded || db.flag('NearbyEnemiesBlinded')) {
    db.setCondition('EnemyBlinded', true);
    auraEnemyDb.setCondition('Blinded', true);
  }

  // Phase 17 endgame ascendancy / defence mechanics (after tree, items & custom mods load)
  if (db.flag('BodyArmourDoubled') && bodyLocalArmour > 0) {
    db.addMod({
      name: 'Armour',
      type: 'BASE',
      value: bodyLocalArmour,
      flags: 0,
      keywordFlags: 0,
      source: 'Unbreakable (Body Armour doubled)',
    });
  }
  const esPerBodyEvasion = db.sum('BASE', 'EsPerBodyEvasion');
  if (esPerBodyEvasion > 0 && bodyLocalEvasion > 0) {
    db.addMod({
      name: 'EnergyShield',
      type: 'BASE',
      value: Math.floor(bodyLocalEvasion * esPerBodyEvasion),
      flags: 0,
      keywordFlags: 0,
      source: 'Escape Artist (Body Armour Evasion)',
    });
  }
  const evasionPerHelmetEs = db.sum('BASE', 'EvasionPerHelmetEs');
  if (evasionPerHelmetEs > 0 && helmetLocalEs > 0) {
    db.addMod({
      name: 'Evasion',
      type: 'BASE',
      value: Math.floor(helmetLocalEs * evasionPerHelmetEs),
      flags: 0,
      keywordFlags: 0,
      source: 'Escape Artist (Helmet Energy Shield)',
    });
  }
  const lifePerBodyEsPct = db.sum('BASE', 'LifePerBodyEsPct');
  if (lifePerBodyEsPct > 0 && bodyLocalEs > 0) {
    db.addMod({
      name: 'Life',
      type: 'BASE',
      value: Math.floor((bodyLocalEs * lifePerBodyEsPct) / 100),
      flags: 0,
      keywordFlags: 0,
      source: 'Crimson Power (Body Armour Energy Shield)',
    });
  }
  const lifeIncPerCorrupted = db.sum('BASE', 'LifeIncPerCorruptedItem');
  if (lifeIncPerCorrupted > 0 && corruptedEquippedCount > 0) {
    db.addMod({
      name: 'Life',
      type: 'INC',
      value: lifeIncPerCorrupted * corruptedEquippedCount,
      flags: 0,
      keywordFlags: 0,
      source: `Corrupted Items Equipped (${corruptedEquippedCount})`,
    });
  }
  const moreDamagePerMastery = db.sum('BASE', 'MoreDamagePerMastery');
  if (moreDamagePerMastery > 0) {
    const masteryCount = build.game === 'poe1'
      ? distinctMasteryTypes.size
      : Object.keys(build.tree.masteryEffects ?? {}).length;
    if (masteryCount > 0) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: masteryCount * moreDamagePerMastery,
        flags: 0,
        keywordFlags: 0,
        source: `Polymath (${masteryCount} Masteries)`,
      });
    }
  }
  // Crave the Slaughter: Every Rage also grants X% increased Attack Speed (scaled by RageEffect)
  if (chargesAndRage.rage > 0) {
    const rageStacks = chargesAndRage.rage;
    const rageAsPerStack = db.sum('BASE', 'RageGrantsAttackSpeed');
    const rageEffMult = Math.max(0, 1 + db.sum('INC', 'RageEffect') / 100) * db.more('RageEffect');
    const effRageAs = Math.floor(rageStacks * rageAsPerStack * rageEffMult + 1e-9);
    if (effRageAs > 0) {
      db.addMod({
        name: 'Speed',
        type: 'INC',
        value: effRageAs,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: `Crave the Slaughter (${rageStacks} Rage)`,
      });
    }
  }
  if (build.game === 'poe1') applyPoe1PlayerResistancesToMinions(db, auraEval.minionDb);
  return { attackShrines, usingTwoHanded, maxPower, maxFrenzy, maxEndurance, activePower, effEnemyDist };
}
