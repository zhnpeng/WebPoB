import { resolveOffencePresentation } from './offencePresentation.js';
import { linkAttackClock, type AttackSource } from './poe1/activationPoe1.js';
import { elementalExpressionShare, primaryPoe2Action } from './poe2/skillPartTiming.js';
import { wingedEntropy } from './poe2/poe2SpectreOffence.js';
import { externalItemTriggers } from './poe2/activationPoe2.js';
import { combinePoe2WeaponHits } from './poe2/dualWieldHits.js';
import { applyPoe2LightRadiusToArea } from './poe2/uniqueMechanicsPoe2.js';
import { computePoe2Leech, type LeechHand, type Poe2Leech } from './poe2/leech.js';
import { novaId, plagueBearerRelease } from './poe2/poe2Sync2779Mechanics.js';
import { applyModTagEval, evaluateModTags } from './modTagEval.js';
import { resolvePoe2PersistentUndeadMinionTypes } from './minionOffenceEngine.js';
import { curseTiming, curseTriggerRate, migratePoe2SkillLimits, slamAftershock, type CurseTiming } from './poe2/poe2Sync2535AftershockAndTriggers.js';
import { enumerateGroupActiveSkills } from './poe2/poe2SupportGrantedSkills.js';
import { computePoe2EvisceratePreDamage, computePoe2SacrificialFlameHit } from './poe2/poe2Sync2822Skills.js';
import { isPoe2EnergyMetaDefinition, isPoe2MetaGemDefinition, type Poe2MetaGemResolution } from './multiPartAndMetaRuntime.js';
import { calcSocketedSkillEnergy, estimatePoe2EnergySource, poe2EnergyRefundOutcomes, roundPoe2Cooldown, type Poe2EnergySource, type Poe2TriggerSourceRates } from './poe2/poe2MetaTriggers.js';
import { calcActionSpeedMod, strongestShockOverride } from './calcSharedHelpers.js';
export { resolveDynamicSupportModFlags } from './activeSkillResolver.js';
import { resolveActiveSkill, resolveGroupActiveCandidates } from './activeSkillResolver.js';
import { computeReservationAmounts } from './auraAndBuffRuntime.js';
import { grantSourceId } from './grantedEffects.js';
import { activationKey, groupActivation, solveTriggerActivation, candidateIdentity, type Action,
  type Edge, type TriggerActivationSummary, type ReservationIntent, settleReservations } from './triggerActivation.js';
import type { CalcSetupResult } from './calcSetup.js';
import type { CalcDefenceResult } from './calcDefence.js';
import { collectSquireSupportsForMainHand } from './multiPartAndMetaRuntime.js';
import { buildOffenceBaseBuses, aggregateFullDps } from './fullDpsAggregator.js';
import type { FullDpsGroupComponents } from './offenceRuntimeTypes.js';
import { computeMirageContributions, computeProxySequence } from './mirageAndProxyOffence.js';
import {
  applyPoe2SkillShockMagnitude,
  computeOffenceCostAndExertion,
  computeSkillResourceCosts,
  primeOffenceScaling,
} from './offenceCostAndScaling.js';
import { computeOffenceCriticalHit } from './offenceCritAndMitigation.js';
import { buildOffenceBreakdowns, scalingSteps } from './offenceBreakdown.js';
import { applyPoe2HitConditions } from './poe2/hitConditions.js';
import { calcPoe2HitAilments } from './poe2/hitAilments.js';
import { computeOffenceBaseDamage } from './offenceWeaponAndBaseDamage.js';
import { computeSkillCadence, isPoe2EnergyMeta } from './trapMineTotemOffence.js';
/**
 * Stage 3 & 4 — CalcActiveSkill + CalcOffence:
 *   Resolves active skill groups, compatible supports, weapon-set & local weapon damage,
 *   hits, crit, damage conversion, ailments/DoT, totems, traps/mines, meta triggers, and minions.
 */
import {
  CONFIG_FIELDS,
  isSlotActiveForWeaponSet,
  getWeaponSlotsForSet,
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type CalcOffenceOutput,
  type CompiledGemMod,
  type Poe2DecaySummary,
  type DamageRange,
  type DamageType,
  type GemDefinition,
  type GemInstance,
  type Item,
  type ItemGrantedSupportSummary,
  type Mod,
} from '@webpob/core';
import {
  getBaseItemStats,
  getGemById,
  getPoe1SpectreProfile,
  getRuleset,
  getTreeForGame,
} from '@webpob/data';
import {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  getActiveEquippedItems,
  getActiveWeapons,
  getLevelScalingFactor,
  resolveGemLevelEntry,
  weaponTypeToModFlags,
} from './calcSharedHelpers.js';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { resolveGemBonuses } from './gemBonus.js';
import { countPoe2EquipmentAugments, resolveItemEffectiveStats } from './localItem.js';
import { isMartialArtistSkill, martialArtistOption, type HollowBellInput } from './poe2/martialArtistRuntime.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import {
  getEffectivePoe2SkillWeaponTypes,
  matchesPoe2WeaponType,
  POE2_HOLLOW_PALM_PHYSICAL,
  resolvePoe1TotemLimit,
} from './multiPartAndMetaRuntime.js';
import { getPoe2MonsterLife } from './offenceUpgrade.js';
import { baseFlammabilityDuration } from './poe2/flammability.js';
import { resolvePoe1SelectedMinion } from './poe1/poe1MinionRuntime.js';
import { combineWeaponIgnites, withTemporaryCondition } from './ailmentAndDotEngine.js';
import { WEAPON_MOD_FLAGS } from './actorBusRuntime.js';
import { computePoe2MinionRevivalTime, resolveActiveMinionCount, resolvePoe1GuardianOffence, type MinionGroupOffenceResult } from './minionOffenceEngine.js';
import { findGrantedMetaGem, isSkillGroupValidForActiveWeaponSet } from './skillGroupEligibility.js';
import {
  computeAuthenticAilmentAndSkillDots,
  computeMinionGroupOffence,
  resolvePoe2MinionProfile,
  resolvePoe2OfferingSupportEffects,
  resolvePoe2PersistentMinionTypes,
  routeModsToActorBuses,
  type ActorModBuses,
  type MinionBaseProfile,
} from './skillActorRuntime.js';
import type { PostPoolUniqueResult, PreStatUniqueResult } from './uniqueMechanicsRuntime.js';

export interface MainSkillLeechMeta {
  poe2?: Poe2Leech[];
  rawLifeLeechPerSec: number;
  rawEsLeechPerSec: number;
  instantLifeLeechPct: number;
}

const mainSkillLeechMetaByOffence = new WeakMap<CalcOffenceOutput, MainSkillLeechMeta>();

interface MainSkillAilmentBreakdownMeta {
  skillDb: ModDB;
  enemyDb: ModDB;
  flags: number;
  keywordFlags: number;
}

const mainSkillAilmentMetaByOffence = new WeakMap<CalcOffenceOutput, MainSkillAilmentBreakdownMeta>();

export function getMainSkillAilmentBreakdownMeta(offence: CalcOffenceOutput): MainSkillAilmentBreakdownMeta | undefined {
  return mainSkillAilmentMetaByOffence.get(offence);
}

type MinionBreakdownMeta = NonNullable<MinionGroupOffenceResult['breakdownContext']> & {
  skillDb: ModDB;
  aoeFlags: number;
  aoeKwFlags: number;
  appliedItemSupports: ItemGrantedSupportSummary[];
  dominantDamage: ReturnType<ModDB['calcStat']>;
  ailmentFlags: number;
  ailmentKwFlags: number;
  poisonStats: string[];
};

const mainSkillMinionMetaByOffence = new WeakMap<CalcOffenceOutput, MinionBreakdownMeta>();

export function getMainSkillMinionBreakdownMeta(offence: CalcOffenceOutput) {
  return mainSkillMinionMetaByOffence.get(offence);
}

export interface EnemyChillOutput {
  enemyChillEffect: number;
  enemyActionSpeedMod: number;
}

/** Defensive trap/mine limit resolution; PoE 2 has no PoE 1 15-mine fallback. */
export function resolveTrapMineLimit(
  game: Build['game'], baseNumber: number | undefined, trapBaseLimit: number | undefined = 0,
): number {
  if (game === 'poe1') return Math.max(1, 15 + Math.round(trapBaseLimit ?? 0));
  return Math.max(0, Math.round(baseNumber ?? trapBaseLimit ?? 0));
}

// Old imports only have a display label. Never let a label override a
// different mechanic ID, even if both render the same English text.
function hasOffenceSource(mod: { source: string; sourceId?: string }, id: string, legacy: string) {
  return mod.sourceId === undefined
    ? mod.source === legacy || mod.source.startsWith(legacy + ' (')
    : mod.sourceId === id;
}

export function applyStoicism(skillDb: ModDB, seconds: number) {
  // The gem's limitTotal caps damage after applying its per-second rate.
  const stoicismCap = Math.max(0, 20 + skillDb.sum('BASE', 'StoicismCap'));
  skillDb.setCondition('UsingStoicism', true);
  skillDb.setMultiplier('StoicismCap', stoicismCap);
  skillDb.setMultiplier('StoicismSeconds', Number.isFinite(seconds) ? Math.min(stoicismCap, Math.max(0, seconds)) : 0);
}

/** PoB 2 #2621: apply Chill once, then scale its slow independently of its magnitude. */
export function applyEnemyChill(
  build: Build, playerDb: ModDB, enemyDb: ModDB, flags = 0, kwFlags = 0,
): EnemyChillOutput | undefined {
  if (build.game !== 'poe2' || playerDb.getEvalContext().conditions.Effective === false) return undefined;
  const chilled = build.config.enemyChilled || build.config.rawInputs?.conditionEnemyChilled === true ||
    playerDb.getEvalContext().conditions.EnemyChilled || enemyDb.getEvalContext().conditions.Chilled ||
    enemyDb.flag('Chill');
  enemyDb.setCondition('Chilled', Boolean(chilled));
  playerDb.setCondition('EnemyChilled', Boolean(chilled));
  const magnitudeStats = ['EnemyChillMagnitude', 'ChillMagnitude', 'AilmentMagnitude'];
  const configured = Number(build.config.rawInputs?.conditionEnemyChilledEffect ?? 0);
  const magnitude = Math.max(0, 1 + playerDb.sum('INC', magnitudeStats, flags, kwFlags) / 100) *
    playerDb.more(magnitudeStats, flags, kwFlags);
  const maxChill = playerDb.override('ChillMax', flags, kwFlags) ?? 50;
  const perStack = chilled ? Math.min(maxChill, Math.max(0,
    Math.floor((configured > 0 ? configured : 30 * magnitude) + 1e-9))) : 0;
  const stackLimit = playerDb.override('ChillStacksMax', flags, kwFlags) ??
    playerDb.sum('BASE', 'ChillStacksMax', flags, kwFlags);
  const stacks = playerDb.flag('ChillCanStack', flags, kwFlags)
    ? Math.max(0, Math.min(stackLimit, enemyDb.getEvalContext().multipliers.ChillStacks ??
      enemyDb.sum('BASE', 'Multiplier:ChillStacks')))
    : 1;
  const chillEffect = perStack * stacks;

  // Configured bosses are Unique enemies: 50% less slowing potency, not less Chill.
  if (build.config.enemyIsBoss && build.config.enemyIsBoss !== 'None' &&
      !enemyDb.entriesByPrefix('SlowEffectOnSelf').some(([stat, mods]) => stat === 'SlowEffectOnSelf' &&
        mods.some(mod => mod.type === 'MORE' && mod.value === -50 &&
          hasOffenceSource(mod, 'mech:poe2.unique_slow_penalty', 'Unique')))) {
    enemyDb.addMod({ name: 'SlowEffectOnSelf', type: 'MORE', value: -50,
      flags: 0, keywordFlags: 0, source: 'Unique', sourceId: 'mech:poe2.unique_slow_penalty' });
  }
  const potency = Math.max(0, 1 + enemyDb.sum('INC', ['SlowEffectOnSelf', 'SlowPotencyOnSelf']) / 100) *
    enemyDb.more(['SlowEffectOnSelf', 'SlowPotencyOnSelf']);
  const slowMagnitude = Math.max(0, 1 + playerDb.sum('INC', 'SlowMagnitude', flags, kwFlags) / 100) *
    playerDb.more('SlowMagnitude', flags, kwFlags);
  const previous = enemyDb.entriesByPrefix('ActionSpeed').flatMap(([stat, mods]) => stat === 'ActionSpeed' ? mods : [])
    .reduce((sum, mod) => {
      if (mod.type !== 'INC' || typeof mod.value !== 'number' ||
          !(hasOffenceSource(mod, 'mech:poe2.chill', 'Chill') ||
            hasOffenceSource(mod, 'mech:poe2.chill_stacks', 'Chill Stacks'))) return sum;
      const result = evaluateModTags(mod, enemyDb.getEvalContext());
      return result.active ? sum + applyModTagEval(mod.value, result) : sum;
    }, 0);
  const adjustment = -chillEffect * potency * slowMagnitude - previous;
  if (adjustment !== 0) enemyDb.addMod({ name: 'ActionSpeed', type: 'INC', value: adjustment,
    flags: 0, keywordFlags: 0, source: 'Chill', sourceId: 'mech:poe2.chill' });
  playerDb.setMultiplier('EnemyChillEffect', chillEffect);
  enemyDb.setStat('CurrentChill', chillEffect);
  const actionSpeed = calcActionSpeedMod(enemyDb, build.game);
  enemyDb.setStat('ActionSpeedMod', actionSpeed);
  if (actionSpeed < 1) {
    enemyDb.setCondition('Slowed', true);
    playerDb.setCondition('EnemySlowed', true);
  }
  return { enemyChillEffect: chillEffect, enemyActionSpeedMod: actionSpeed };
}

export function getMainSkillLeechMeta(offence: CalcOffenceOutput): MainSkillLeechMeta | undefined {
  return mainSkillLeechMetaByOffence.get(offence);
}

/** Count enemy chaos debuffs once after resolving the selected skill's local effects. */
export function primePoe2ChaosDebuffs(
  skillDb: ModDB, enemyDb: ModDB, sharedEnemyDb: ModDB, activeEffectId: string,
): number {
  const source = `Skill Debuff: ${activeEffectId}`;
  const sharedSources = sharedEnemyDb.calcStat('Multiplier:ChaosDebuff').sources;
  if (sharedSources.some(mod => mod.source === source)) {
    const inheritedSources = new Set(sharedSources.map(mod => mod.source));
    for (const [, mods] of enemyDb.entriesByPrefix('Multiplier:ChaosDebuff')) {
      for (let i = mods.length - 1; i >= 0; i--) {
        if (!inheritedSources.has(mods[i]!.source)) mods.splice(i, 1);
      }
    }
  }
  // The injector eagerly exposes enemy Multiplier mods to the skill actor.
  // Resolve conditional effects (including Poison) on the enemy before syncing.
  const count = enemyDb.sum('BASE', 'Multiplier:ChaosDebuff');
  skillDb.setMultiplier('ChaosDebuff', count);
  return count;
}

/** PoE 2 1.0 stores up to 20 Impales; PoE 1 retains its five-hit baseline. */
export function resolveImpaleMaxStacks(
  game: Build['game'], extraStacks: number, additionalDurationMultiplier = 1, configuredStacks = 0,
): number {
  const maximum = ((game === 'poe2' ? 20 : 5) + extraStacks) * additionalDurationMultiplier;
  return configuredStacks > 0 ? Math.min(maximum, configuredStacks) : maximum;
}

export function computeOffence(
  build: Build,
  globalDb: ModDB,
  defence: CalcDefenceOutput,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges = 0,
  auraMinionDb?: ModDB,
  auraEnemyDb?: ModDB,
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
  activation?: TriggerActivationSummary,
): CalcOffenceOutput & Partial<EnemyChillOutput> {
  return aggregateFullDps(computeGroupOffence, build, globalDb, defence, uniqueGearResult,
    activePowerCharges, auraMinionDb, auraEnemyDb, preUniqueRes, postUniqueRes, expandPoe2LocalRunes, activation);
}

// The minion kernel has already scaled these totals by active count.
function minionComponents(result: MinionGroupOffenceResult): FullDpsGroupComponents {
  const { total } = result;
  return { hitDps: total.hitDps, impaleDps: total.impaleDps, poisonDps: total.poisonDps,
    spellDotDps: total.skillDotDps, dotCanStack: true, causticGroundDps: 0, burningGroundDps: 0,
    mirageAndWispsDps: 0, mirageAndWispsPoisonDps: 0, igniteDps: total.igniteDps,
    bleedDps: total.bleedDps, cullMult: result.cullMultiplier, reservationDpsMult: 1, alreadyCountScaled: true };
}

export function isSpellslingerMeta(def: GemDefinition | undefined): boolean {
  return Boolean(def && (def.id === 'poe2_spellslinger' || def.altIds?.includes('MetaSpellslingerPlayer') ||
    def.name.en === 'Spellslinger'));
}

export function spellslingerPayloadCosts(meta: Poe2MetaGemResolution): number[] {
  return meta.payloadActives.filter(({ def }) => !def.supportContext && !def.skillData?.fromSupport &&
    def.skillTypes?.includes('Spell') && def.skillTypes.includes('Triggerable'))
    .map(({ def }) => calcSocketedSkillEnergy(def));
}

const nonPlayerEnergySourceTypes = new Set(['Triggered', 'InbuiltTrigger', 'OtherThingUsesSkill', 'UsedByProxy',
  'Aura', 'Herald', 'IsBlasphemy', 'SummonsTotem', 'Totem', 'ThrowsTrap', 'Trap', 'RemoteMined', 'Mine']);

function isWrappedByPoe2MetaSupport(metaDef: GemDefinition, payloadDef: GemDefinition): boolean {
  const has = (type: string) => Boolean(payloadDef.skillTypes?.includes(type));
  const hasAny = (...types: string[]) => types.some(has);
  const id = metaDef.id.toLowerCase();
  const name = metaDef.name.en.trim().toLowerCase();
  const alts = metaDef.altIds ?? [];
  const metaTypes = metaDef.skillTypes ?? [];

  if (id === 'poe2_spiritvessel' || name === 'spirit vessel' || alts.includes('SpiritVesselPlayer')) {
    return has('Shapeshift') && hasAny('Bear', 'Wolf', 'Wyvern') && !has('InbuiltTrigger');
  }
  if (
    id === 'poe2_deadringer' || name === 'dead ringer' || alts.includes('DeadRingerPlayer') ||
    id === 'poe2_demonmagus' || name === 'demon magus' || alts.includes('DemonMagusPlayer')
  ) {
    return has('Spell') && !hasAny(
      'InbuiltTrigger', 'CreatesMinion', 'Meta', 'HasUsageCondition', 'Triggered', 'Persistent', 'UsedByProxy',
    );
  }
  if (
    id === 'poe2_summoncompanion' || name === 'summon companion' ||
    id === 'poe2_hydrafamiliar' || name === 'hydra familiar' ||
    id === 'poe2_keeperoftheflame' || name === 'keeper of the flame'
  ) {
    return false;
  }
  if (id === 'poe2_metaspelltotem' || name === 'spell totem' || alts.some(a => /metatotemspelltotem/i.test(a))) {
    return has('Spell') && has('Totemable') && !hasAny(
      'Meta', 'HasUsageCondition', 'Cooldown', 'Triggered', 'Persistent', 'UsedByProxy',
    );
  }
  if (id === 'poe2_ancestralwarriortotem' || name === 'ancestral warrior totem' || alts.some(a => /ancestralwarriortotem/i.test(a))) {
    return has('Attack') && has('Totemable') && !hasAny(
      'Meta', 'HasUsageCondition', 'Cooldown', 'Channel', 'Triggered', 'Persistent', 'UsedByProxy',
    );
  }
  if (id === 'poe2_mortarcannon' || name === 'mortar cannon' || alts.some(a => /mortarcannon/i.test(a))) {
    return has('Grenade') && !hasAny('Meta', 'HasUsageCondition', 'Triggered', 'Persistent', 'UsedByProxy');
  }
  if (id === 'poe2_hollowform' || name === 'hollow form' || alts.some(a => /hollowform/i.test(a))) {
    return has('Melee') && !hasAny('HasUsageCondition', 'Meta', 'Triggered', 'Persistent', 'Channel', 'UsedByProxy');
  }
  if (
    id === 'poe2_miragedeadeye' || name === 'mirage deadeye' ||
    id === 'poe2_miragearcher' || name === 'mirage archer' ||
    id === 'poe2_projectedmirage' || name === 'projected mirage' ||
    alts.some(a => /miragedeadeye|miragearcher/i.test(a))
  ) {
    return has('MirageArcherCanUse') && hasAny('RangedAttack', 'CrossbowAmmoSkill') && !hasAny(
      'HasUsageCondition', 'Melee', 'Meta', 'Triggered', 'Persistent', 'UsedByProxy',
    );
  }
  if (id === 'poe2_animussplinters' || name === 'animus splinters' || alts.includes('MetaAnimusSplintersPlayer')) {
    return !hasAny('HasUsageCondition', 'Cooldown', 'Meta', 'Triggered', 'Channel', 'Persistent', 'UsedByProxy');
  }
  if (id === 'poe2_handofchayula' || name === 'hand of chayula' || alts.includes('HandOfChayulaPlayer')) {
    return hasAny('AppliesCurse', 'Mark');
  }
  if (id === 'poe2_wolfpounce' || name === 'pounce' || alts.includes('WolfPouncePlayer')) {
    return has('Mark') && has('Triggerable') && !has('InbuiltTrigger');
  }
  if (metaTypes.includes('IsBlasphemy') || id === 'poe2_blasphemy' || id === 'poe2_ezomytestandard') {
    return has('AppliesCurse') && !has('InbuiltTrigger');
  }
  if (id === 'poe2_metadeadeyemarks' || name === 'called shots' || alts.includes('MetaDeadeyeMarksPlayer')) {
    return has('Mark');
  }
  if (id === 'poe2_ferociousroar' || name === 'ferocious roar' || alts.includes('FerociousRoarMetaPlayer')) {
    return has('Warcry') && !hasAny('Meta', 'InbuiltTrigger', 'Shapeshift');
  }
  if (id === 'poe2_enduringlegacy' || name === 'enduring legacy' || alts.includes('EnduringLegacyReservationPlayer')) {
    return has('Banner') && !hasAny('UsedByProxy', 'Triggered');
  }
  if (id === 'poe2_weaverstrap' || name === "weaver's trap" || alts.includes('WeaverTrapThrowPlayer')) {
    return hasAny('ThrowsTrap', 'TriggeredByTrap');
  }
  return true;
}

export function* poe2EnergySourceCandidates(
  build: Build,
  metaGroup: Build['skills'][number],
  spellslinger: boolean,
  db?: ModDB,
) {
  const lookup = (id: string) => getGemById('poe2', id);
  for (const group of build.skills) {
    if (group.id === metaGroup.id || !isSkillGroupValidForActiveWeaponSet(build, group, undefined, db)) continue;
    const { poe2MetaResolution: groupMeta, activeCandidates } = resolveGroupActiveCandidates(build, group);
    if (isPoe2EnergyMetaDefinition(groupMeta?.metaDef) || groupMeta?.isSquireMeta) continue;

    for (const [index, candidate] of activeCandidates.entries()) {
      const { def, inst } = candidate;
      const types = def.skillTypes;
      if (groupMeta?.isMetaGroup && groupMeta.metaDef && inst !== groupMeta.metaGem &&
          isWrappedByPoe2MetaSupport(groupMeta.metaDef, def)) continue;
      if (inst.count === 0 || candidate.supportInstanceId || def.skillData?.fromSupport ||
          types?.some(type => nonPlayerEnergySourceTypes.has(type))) continue;
      if (spellslinger) {
        if (def.isAuraOrBuff || !types?.includes('Spell') || types.includes('HasReservation') || !(def.castTime && def.castTime > 0)) continue;
      } else {
        const hits = types?.includes('Hit') || (!types?.length && (def.modFlags & (ModFlag.Attack | ModFlag.Spell)) !== 0);
        if (!hits || def.hit === false || def.skillData?.fakeHit) continue;
        if ((types?.includes('Minion') || resolvePoe2MinionProfile(inst, def.minionBase, inst.level)) &&
            (def.modFlags & ModFlag.Attack) === 0) {
          const damage = resolveGemLevelEntry(def, inst.level)?.baseDamage ?? def.baseDamage;
          if (def.skillData?.noDirectHit || !DAMAGE_TYPES.some(type => (damage?.[type]?.[1] ?? 0) > 0)) continue;
        }
      }
      const instEffectIndex = groupMeta?.isMetaGroup
        ? activeCandidates.slice(0, index + 1).filter(c => c.inst === inst).length
        : index + 1;
      yield { ...candidate, group: groupMeta?.isMetaGroup
        ? { ...group, mainActiveSkillIndex: instEffectIndex, gems: group.gems.filter(g => g === inst || lookup(g.gemId)?.category === 'support') }
        : { ...group, mainActiveSkillIndex: index + 1 } };
    }
  }
}

type Group = Build['skills'][number];

/** Collect unrounded producer events once per weapon-set evaluation. The
 * solver receives only values, never the temporary kernel cache or actor DBs. */
export function prepareTriggerActivation(build: Build, setup: CalcSetupResult, defence: CalcDefenceResult,
  defaultSet = build.activeWeaponSet, companionLife?: number): TriggerActivationSummary {
  const actions: Action[] = [];
  const edges: Edge[] = [];
  const reservations: ReservationIntent[] = [];
  const buses = buildOffenceBaseBuses(build, setup.db, setup.auraMinionDb, setup.auraEnemyDb);
  const bridge = collectSquireSupportsForMainHand(build.skills, getActiveEquippedItems(build),
    id => getGemById(build.game, id), build.activeWeaponSet).bridgedSupports;
  const energyEvents = new Map<string, Poe2EnergySource>();
  const attacks: AttackSource[] = [];
  const clockTargets: AttackSource[] = [];
  const results = new Map<string, ReturnType<typeof computeGroupOffence>>();
  const evaluate = (group: Group, key: string) => {
    let result = results.get(key);
    if (!result) {
      result = computeGroupOffence(build, buses, defence.defence, group, setup.uniqueGearResult,
        setup.activePower, bridge, setup.preUniqueRes, defence.postUniqueRes, setup.expandPoe2LocalRunes);
      results.set(key, result);
    }
    return result;
  };
  for (const group of build.skills) {
    const conflictingOwner = group.sourceItemId && group.slot && build.equipped[group.slot] &&
      group.sourceItemId !== build.equipped[group.slot];
    const valid = !conflictingOwner && isSkillGroupValidForActiveWeaponSet(build, group, setup.allAllocatedNodeDefs, setup.db);
    const metaDef = valid && build.game === 'poe2'
      ? group.gems.map(g => g.enabled ? getGemById('poe2', g.gemId) : undefined).find(isPoe2EnergyMetaDefinition)
      : undefined;
    const sources = metaDef && collectEnergySources(build, group, metaDef, buses, defence.defence, bridge,
      setup.uniqueGearResult, evaluate);
    for (const source of sources?.energySources ?? []) {
      if (source.key) energyEvents.set(source.key, source);
    }
    const { effectiveActiveCandidates: entries, poe2MetaResolution: meta } = resolveGroupActiveCandidates(build, group, {
      energyContext: metaDef ? {
        db: buses.playerDb, sources: sources?.energySources,
        movementSpeedMod: Math.max(0, buses.playerDb.calcStat('MovementSpeed').total / 100),
        actionSpeedMod: calcActionSpeedMod(buses.playerDb, build.game, 0, 0),
      } : undefined,
    });
    if (metaDef && isSpellslingerMeta(metaDef)) applySpellslinger(metaDef, meta, buses, sources?.spellEnergySource);
    const energy = meta?.energy;
    const members = entries.map((entry, index): Action => {
      const { inst, def, grant } = entry;
      const identity = candidateIdentity(build, group, entry);
      const wrapped = meta?.isMetaGroup && meta.metaDef && inst !== meta.metaGem && isWrappedByPoe2MetaSupport(meta.metaDef, def);
      if (wrapped && !energy) {
        if (meta.isSpellTotemMeta || meta.addedSkillTypes?.includes('Totem')) identity.executor = 'totem';
        else if (meta.isSquireMeta) identity.executor = 'companion';
        else identity.executor = 'mirage';
      }
      const action: Action = { ...identity, sourceId: grantSourceId(inst, grant?.slot),
        fullDps: Boolean(group.includeInFullDps && (build.game === 'poe2' || index + 1 === (group.mainActiveSkillIndex ?? 1))),
        count: inst.count, temporary: def.skillTypes?.includes('Duration'),
        reason: !group.enabled ? 'disabled' : conflictingOwner ? 'missing_grant' : !valid ? 'wrong_set' : undefined,
        cadence: { kind: identity.executor === 'player' ? 'native' : 'proxy', useHz: 0 },
      };
      // A sustained storm has periodic hits even without a player use
      // clock. Preserve the separate event when no meta source is needed.
      if (def.id === 'poe2_stormcaster' && (grant?.slot ?? 1) === 1) {
        const interval = Number(def.skillData?.hitTimeOverride);
        if (interval > 0) action.events = { hits: 1 / interval };
      }
      if (energy && !def.skillData?.fromSupport) {
        action.cadence = { kind: 'trigger', triggerHz: energy.triggerRate, capHz: energy.triggerRateCap,
          source: energy.sourceKey, energy: { cost: energy.energyCostTotal, capacity: energy.capacity,
            expectedCost: energy.expectedCost ?? energy.energyCostTotal, perEvent: energy.energyPerEvent ?? 0,
            perSec: energy.energyPerSecond, sourceLabel: energy.triggerSource, message: energy.triggerInfoMessage } };
        if (energy.triggerRate <= 0) action.reason ??= energy.energyCostTotal <= 0 ? 'invalid_payload' :
          energy.energyCostTotal > (energy.capacity ?? Infinity) ? 'capacity' : energy.sourceKey ? 'no_event' : 'no_source';
        if (energy.sourceKey) edges.push({ from: energy.sourceKey, to: activationKey(action), kind: 'generates', accepted: true });
      } else if (externalItemTriggers.has(def.id) || def.id === 'poe2_triggeredexplosivetransmutationexplosionplayer') {
        action.cadence = { kind: 'trigger', triggerHz: 0 };
      }
      return action;
    });
    actions.push(...members);
    for (const [i, { def, inst }] of entries.entries()) {
      const parent = members[i]!;
      const reservation = defence.defence.spiritReservations?.find(row =>
        row.groupId === group.id && row.instanceId === inst.instanceId);
      if (reservation && def.skillTypes?.includes('MultipleReservation') && !parent.temporary) {
        parent.count = reservation.count;
        parent.executor = def.skillTypes.includes('Companion') ? 'companion' : 'minion';
      }
      if (def.id !== 'poe2_skyfall') continue;
      // The comet and army are independent contributions. Only the player
      // cast can generate Energy, and its activation gates both branches.
      const minionBase = resolvePoe2MinionProfile(inst, def.minionBase, inst.level);
      if (!minionBase) continue;
      const resolved = resolveActiveSkill({ build, mainGroup: { ...group, mainActiveSkillIndex: i + 1 },
        baseBuses: buses, _defence: defence.defence, squireBridgedSupports: bridge, uniqueGearResult: setup.uniqueGearResult });
      const limit = resolveActiveMinionCount({ game: build.game, minionBase, playerDb: resolved.skillDb,
        minionDb: resolved.groupMinionDb, gemInst: { ...inst, count: undefined }, effLevel: resolved.activeLevel });
      parent.count = inst.count === 0 ? 0 : 1;
      const child: Action = { ...parent, parent: activationKey(parent), display: false, executor: 'minion',
        branch: 'summon', count: inst.count ?? limit, limit, temporary: true, canGenerate: false,
        cadence: { kind: 'proxy', useHz: minionBase.attacksPerSecond } };
      actions.push(child);
      edges.push({ from: activationKey(parent), to: activationKey(child), kind: 'summons', accepted: true });
    }
    if (build.game === 'poe1') {
      const hasClock = group.gems.some(g => g.enabled &&
        /(?:spellslinger|castoncriticalstrike|castwhilechannelling)/.test(g.gemId));
      const hasPayload = entries.some(({ def }) => def.id !== 'poe1_spellslinger' && Boolean(def.modFlags & ModFlag.Spell));
      for (const [i, { def }] of entries.entries()) {
        const action = members[i]!;
        const source = { group: { ...group, mainActiveSkillIndex: i + 1 }, action, def };
        if (def.modFlags & ModFlag.Attack) attacks.push(source);
        else if (hasClock && valid) {
          if (!hasPayload && def.id === 'poe1_spellslinger') action.reason = 'invalid_payload';
          clockTargets.push(source);
        }
      }
    }
    if (!valid) continue;
    for (const [i, target] of entries.entries()) {
      const { def, supportInstanceId } = target;
      const data = def.skillData;
      if (!supportInstanceId || !data?.fromSupport || data.livingBolt || data.doomBlastOnCurseRemoved ||
          data.frogOnCursedGround || def.skillTypes?.includes('CreatesMinion')) continue;
      const action = members[i]!;
      const groupForTarget = { ...group, mainActiveSkillIndex: i + 1 };
      const resolved = resolveActiveSkill({ build, mainGroup: groupForTarget, baseBuses: buses, _defence: defence.defence,
        squireBridgedSupports: bridge, uniqueGearResult: setup.uniqueGearResult });
      const db = resolved.skillDb;
      const recovery = Math.max(0.01, (1 + db.sum('INC', 'CooldownRecovery', def.modFlags, def.keywordFlags) / 100) *
        db.more('CooldownRecovery', def.modFlags, def.keywordFlags));
      const cooldown = Number(def.cooldown ?? data.cooldown ?? 0);
      action.linked = true;
      action.cadence = { kind: 'trigger', triggerHz: 0,
        capHz: cooldown > 0 ? 1 / roundPoe2Cooldown(cooldown / recovery) : undefined };
      action.hitInterval = Number(data.hitTimeOverride ?? 0);
      action.hitsPerUse = def.skillTypes?.includes('Hit') ? 1 : 0;
      action.critProbability = (def.baseCritChance ?? 0) / 100;
      const raw = build.config.rawInputs;
      const condition = data.requiresEnemyCondition;
      if (condition && !resolved.groupEnemyDb.getEvalContext().conditions[String(condition)] &&
          !raw?.[`conditionEnemy${condition}`] && !Reflect.get(build.config, 'enemy' + condition)) action.reason = 'condition';
      if (data.requiresFullMana && Number(raw?.currentManaPercentage ?? 100) < 100) action.reason = 'full_mana';
      for (const [j, candidate] of entries.entries()) {
        if (i === j || candidate.supportInstanceId === supportInstanceId ||
            !candidate.supportedBy?.includes(supportInstanceId) ||
            (def.supportContext === 'attack' && !(candidate.def.modFlags & ModFlag.Attack)) ||
            (def.supportContext === 'spell' && !(candidate.def.modFlags & ModFlag.Spell))) continue;
        const producer = members[j]!;
        const accepted = Boolean(data.allowTriggered || !(meta?.isMetaGroup || candidate.def.skillData?.fromSupport ||
          candidate.def.skillTypes?.includes('Triggered')));
        const from = activationKey(producer);
        edges.push({ from, to: activationKey(action), kind: 'triggers', accepted,
          reason: accepted ? undefined : 'invalid_payload', syncCrit: Boolean(data.triggerOnCrit),
          event: data.triggerOnUse ? 'uses' : data.triggerOnCrit ? 'crits' : 'hits',
          chance: Number(data.triggerChancePct ?? 100) / 100 });
        if (accepted && !candidate.def.skillData?.fromSupport) evaluate({ ...group, mainActiveSkillIndex: j + 1 }, from);
      }
    }
  }
  if (clockTargets.length) {
    const weapons = getActiveWeapons(build);
    const wand = [weapons.main, weapons.off].some(item => item &&
      resolveItemEffectiveStats(item, 'poe1').weaponStats?.weaponType === 'Wand');
    for (const { group, action, def } of clockTargets) {
      const resolved = resolveActiveSkill({ build, mainGroup: group, baseBuses: buses, _defence: defence.defence,
        squireBridgedSupports: bridge, uniqueGearResult: setup.uniqueGearResult });
      linkAttackClock(group, action, def, resolved.skillDb, resolved.compatibleSupportNames, attacks, wand, edges, evaluate);
    }
  }
  for (const action of actions) {
    const result = results.get(activationKey(action));
    if (!result) continue;
    const rates = result.triggerSourceRates;
    const uses = rates?.useRate ?? result.offence.speed;
    const hits = rates?.hitRate ?? result.attackHitRate ?? 0;
    if (action.cadence.kind !== 'trigger') action.cadence.useHz = uses;
    if (build.game === 'poe1' && result.attackUseRate === 0) action.canGenerate = false;
    const source = energyEvents.get(activationKey(action));
    action.events = { uses, hits, crits: hits * (rates?.critChance ?? result.offence.critChance) / 100,
      shocks: hits * (source?.shockChance ?? 0) / 100, freezes: source?.freezeRate ?? 0,
      ignites: hits * (source?.igniteChance ?? 0) / 100 };
  }
  for (const row of defence.defence.spiritReservations ?? []) {
    const action = actions.find(a => a.instance === row.instanceId && a.groupId === row.groupId);
    const owner = action ? activationKey(action) : JSON.stringify([row.groupId, row.instanceId]);
    const { exactSpirit, convertedLifePct } = row as typeof row & { exactSpirit?: number; convertedLifePct?: number };
    reservations.push({ owner, resource: 'spirit', units: row.count, free: row.freeCount ?? 0,
      requested: exactSpirit ?? row.reserved, blocks: false });
    if (convertedLifePct) reservations.push({ owner, resource: 'life', units: row.count,
      free: row.freeCount ?? 0, requested: defence.defence.life * convertedLifePct / 100, blocks: false });
  }
  const generic = setup.db.sum('INC', 'ReservationEfficiency');
  for (const row of [...setup.auraEval.manaReservations, ...setup.auraEval.lifeReservations]) {
    if (!row.sourceId) continue;
    const action = actions.find(a => a.sourceId === row.sourceId);
    const pool = row.pool === 'Life' ? defence.defence.life : defence.defence.mana;
    const efficiency = Math.max(-90, generic + setup.db.sum('INC', row.pool + 'ReservationEfficiency'));
    const amounts = computeReservationAmounts(row.basePct, row.baseFlat, row.multiplier,
      efficiency + row.localEfficiencyPct, 0, row.reservationIncPct);
    reservations.push({ owner: action ? activationKey(action) : row.sourceId,
      resource: row.pool === 'Life' ? 'life' : 'mana', units: 1, free: Number(row.zeroedByBlessing),
      requested: row.zeroedByBlessing ? 0 : amounts.effectiveFlat + amounts.effectivePct * pool / 100, blocks: false });
  }
  const { spirit, mana, life } = defence.defence;
  return solveTriggerActivation({ game: build.game, activeSet: build.activeWeaponSet, defaultSet,
    actions, edges, reservations: settleReservations(reservations, { spirit: spirit ?? 0, mana, life }),
    presence: setup.allyPresence, companionLife });
}

function collectEnergySources(build: Build, mainGroup: Build['skills'][number], metaDef: GemDefinition,
  baseBuses: ActorModBuses, _defence: CalcDefenceOutput, squireBridgedSupports: GemInstance[],
  uniqueGearResult: SpecialUniqueGearResult | undefined,
  evaluate: (group: Build['skills'][number], key: string) => ReturnType<typeof computeGroupOffence>) {
  const energySources: Poe2EnergySource[] = [];
  const spellslinger = isSpellslingerMeta(metaDef);
  const energyPerPowerOnCrit = Number(metaDef?.skillData?.energyPerPowerOnCrit ?? 0);
  let spellEnergySource: { name: string; key: string; energyPerSecond: number } | undefined;
  if (metaDef && (spellslinger || ['energyPerPowerOnCrit', 'energyPerPowerOnShock',
      'energyPerPowerOnMeleeHit', 'energyPerPowerOnFreeze'].some(key => metaDef.skillData?.[key] !== undefined))) {
    for (const { def, group, inst, grant } of poe2EnergySourceCandidates(build, mainGroup, spellslinger, baseBuses.playerDb)) {
      const key = activationKey(candidateIdentity(build, group, { def, inst, grant }));
      const source = evaluate(group, key);
      const useRate = source.triggerSourceRates?.useRate ?? source.offence.speed;
      if (source.offence.triggerRate !== undefined || !(useRate > 0)) continue;
      if (spellslinger) {
        // MetaSpellslingerPlayer grants 20 centienergy per 10ms of base spell cast time.
        const energyPerSecond = 20 * (def.castTime ?? 0) * useRate;
        if (energyPerSecond > (spellEnergySource?.energyPerSecond ?? 0) ||
            (energyPerSecond > 0 && energyPerSecond === spellEnergySource?.energyPerSecond && key < spellEnergySource.key)) {
          spellEnergySource = { key, name: def.name.en, energyPerSecond };
        }
        continue;
      }
      if (!source.triggerSourceRates) continue;
      const sourceDb = resolveActiveSkill({ baseBuses, build, mainGroup: group,
        squireBridgedSupports, uniqueGearResult, _defence }).skillDb;
      const energySource = estimatePoe2EnergySource({
        def, offence: source.offence, db: sourceDb,
        enemyDb: baseBuses.enemyDb,
        enemyLevel: build.config.enemyLevel,
        ailmentThreshold: typeof build.config.rawInputs?.enemyAilmentThreshold === 'number'
          ? build.config.rawInputs.enemyAilmentThreshold : undefined,
        attackHitRate: source.attackHitRate,
        rates: source.triggerSourceRates,
        hitAilments: source.poe2HitAilments,
      });
      if (energyPerPowerOnCrit > 0 && source.criticalHitSource) {
        // CalcTriggers.lua scales base Energy with unmitigated crit damage,
        // capped at Monster Power before Energy generation modifiers apply.
        const { damage, hitRate } = source.criticalHitSource;
        energySource.hitRate = hitRate; // The effective crit chance already includes accuracy.
        energySource.energyMultiplier = Math.min(1 / energyPerPowerOnCrit, damage / (energySource.ailmentThreshold ?? 1)) *
          sourceDb.more('EnergyGeneratedFromSkill', def.modFlags | ModFlag.Hit, def.keywordFlags);
      }
      energySources.push({ ...energySource, key });
    }
  }

  return { energySources, spellEnergySource };
}

function applySpellslinger(metaDef: GemDefinition, poe2MetaResolution: Poe2MetaGemResolution | null,
  baseBuses: ActorModBuses, spellEnergySource?: ReturnType<typeof collectEnergySources>['spellEnergySource']) {
  if (poe2MetaResolution?.metaGem && poe2MetaResolution.energy) {
    const invocation = poe2MetaResolution.metaGem;
    const costs = spellslingerPayloadCosts(poe2MetaResolution);
    const energyCost = costs.reduce((total, cost) => total + cost, 0);
    const capacity = poe2MetaResolution.energy.capacity ?? 0;
    if (!spellEnergySource || energyCost <= 0 || capacity < energyCost) {
      poe2MetaResolution.estimatedTriggerRate = 0;
      poe2MetaResolution.energy = {
        ...poe2MetaResolution.energy,
        triggered: false, triggerRate: 0, energyPerSecond: 0,
        triggerInfoMessage: !spellEnergySource ? 'No Spellslinger Triggering Skill Found' :
          capacity < energyCost ? 'Spellslinger cannot store enough Energy to trigger its socketed skills' :
            'Spellslinger has no socketed skills that use Energy',
      };
    } else {
      const energyDb = baseBuses.playerDb.clone();
      for (const { inst, def } of [{ inst: invocation, def: metaDef }, ...(poe2MetaResolution.routedSupports ?? [])]) {
        const mods = resolveGemLevelEntry(def, inst.level)?.compiledMods ?? def.compiledMods ?? [];
        for (const mod of [...mods, ...(def.qualityCompiledMods ?? []).map(mod => ({
          ...mod, value: typeof mod.value === 'number' ? mod.value * inst.quality : mod.value,
        }))]) {
          if (!['EnergyGenerated', 'EnergyRefundChance', 'EnergyConsumeHalfChance', 'CooldownRecovery'].includes(mod.name)) continue;
          energyDb.addMod({ ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: def.name.en });
        }
      }
      const scale = (name: string) => Math.max(0, 1 + energyDb.sum('INC', name) / 100) * energyDb.more(name);
      const outcomes = poe2EnergyRefundOutcomes(costs, energyDb.sum('BASE', 'EnergyRefundChance') / 100,
        energyDb.sum('BASE', 'EnergyConsumeHalfChance') / 100);
      const averageCost = [...outcomes].reduce((total, [refund, chance]) =>
        total + Math.max(1, energyCost - refund) * chance, 0);
      const energyPerSecond = spellEnergySource.energyPerSecond * scale('EnergyGenerated');
      const cooldown = roundPoe2Cooldown((metaDef.cooldown ?? 0.2) / scale('CooldownRecovery'));
      const triggerRateCap = Math.floor(capacity / averageCost) / cooldown;
      const triggerRate = Math.min(energyPerSecond / averageCost, triggerRateCap);
      poe2MetaResolution.estimatedTriggerRate = triggerRate;
      poe2MetaResolution.energy = {
        ...poe2MetaResolution.energy,
        triggered: triggerRate > 0, triggerRate, maxEnergy: energyCost, energyCostTotal: energyCost,
        energyPerSecond, expectedCost: averageCost, sourceKey: spellEnergySource.key, triggerRateCap, triggerSource: spellEnergySource.name,
        triggerInfoMessage: triggerRate > 0 ? undefined : 'Spellslinger gains no Energy',
      };
    }
  }
}

export function computeGroupOffence(
  build: Build,
  baseBuses: ActorModBuses,
  _defence: CalcDefenceOutput,
  mainGroup: Build['skills'][number] | undefined,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges = 0,
  squireBridgedSupports: GemInstance[] = [],
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
  hollowBellInput?: HollowBellInput,
  includeBreakdowns = false,
  evaluatingRelicTrigger = false,
  decaySummary?: Poe2DecaySummary,
  options?: { preferMinionActor?: boolean },
): { offence: CalcOffenceOutput; activeCount: number; groupStackingDps?: number; fullDpsComponents?: FullDpsGroupComponents; minionComponents?: FullDpsGroupComponents; attackHitRate?: number; attackUseRate?: number; attackCritRate?: number; bellTriggerRate?: number; triggerSourceRates?: Poe2TriggerSourceRates; curseTiming?: CurseTiming; criticalHitSource?: { damage: number; hitRate: number }; poe2HitAilments?: ReturnType<typeof calcPoe2HitAilments> } {
  const emptyRanges: Record<DamageType, DamageRange> = {
    Physical: { min: 0, max: 0, average: 0 },
    Lightning: { min: 0, max: 0, average: 0 },
    Cold: { min: 0, max: 0, average: 0 },
    Fire: { min: 0, max: 0, average: 0 },
    Chaos: { min: 0, max: 0, average: 0 },
  };

  if (!mainGroup || (build.game === 'poe2' && findGrantedMetaGem(mainGroup) &&
      !isSkillGroupValidForActiveWeaponSet(build, mainGroup, undefined, baseBuses.playerDb))) {
    return {
      activeCount: 1,
      offence: {
        mainSkillName: { en: 'No Active Skill', zh: '未选择主动技能' },
        skillType: 'None',
        damageByType: emptyRanges,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 150,
        hitChance: 100,
        effectiveCritMultiplier: 1,
        hitDps: 0,
        igniteDps: 0,
        bleedDps: 0,
        poisonDps: 0,
        totalDps: 0,
        manaCost: 0,
        manaPerSecond: 0,
      },
    };
  }

  // The parent and its granted storm share an import alias. Resolve the exact
  // granted effect before part selection, keeping the parent display label.
  const hailstorm = build.game === 'poe2' && mainGroup.gems.find(gem =>
    gem.enabled && gem.gemId === 'poe2_apocalypse' && gem.skillIdAttr === 'ApocalypseColdPlayer');
  if (hailstorm) {
    mainGroup = { ...mainGroup, gems: mainGroup.gems.map(gem =>
      gem === hailstorm ? { ...gem, gemId: 'poe2_apocalypsecoldplayer' } : gem) };
  }
  const activation = groupActivation(baseBuses.activation, mainGroup.id, mainGroup.mainActiveSkillIndex);
  const cadence = activation?.cadence;
  const solvedEnergy = cadence?.kind === 'trigger' && cadence.energy ? {
    triggered: cadence.triggerHz > 0, triggerRate: cadence.triggerHz, triggerRateCap: cadence.capHz ?? Infinity,
    energyCostTotal: cadence.energy.cost, capacity: cadence.energy.capacity, maxEnergy: cadence.energy.cost,
    energyPerSecond: cadence.energy.perSec, triggerSource: cadence.energy.sourceLabel,
    triggerInfoMessage: cadence.energy.message,
  } : undefined;
  const metaDef = build.game === 'poe2' && !options?.preferMinionActor
    ? mainGroup.gems.map(inst => inst.enabled ? getGemById('poe2', inst.gemId) : undefined).find(isPoe2MetaGemDefinition)
    : undefined;
  const energyPerPowerOnCrit = Number(metaDef?.skillData?.energyPerPowerOnCrit ?? 0);
  const sources = metaDef && !solvedEnergy ? collectEnergySources(build, mainGroup, metaDef, baseBuses,
    _defence, squireBridgedSupports, uniqueGearResult, group => computeGroupOffence(build, baseBuses,
      _defence, group, uniqueGearResult, activePowerCharges, squireBridgedSupports,
      preUniqueRes, postUniqueRes, expandPoe2LocalRunes)) : undefined;

  let {
    activeCount, activeDef, activeLevel, resolvedPartStats,
    effectiveSkillTypeSet, chosenActiveInst, activeQuality, skillDb,
    groupEnemyDb, groupMinionDb, activeBaseLevel, compatibleSupportNames,
    activeCandidates, socketedRules, consumeMatchingSocketBonus, poe1SupportCostMultiplier,
    supportCandidates, supportEffectiveLevels, triggerAttackDef, poe2MetaResolution,
    appliedItemSupports,
  } = resolveActiveSkill({ baseBuses, build, mainGroup, squireBridgedSupports, uniqueGearResult, _defence, energySources: sources?.energySources, solvedEnergy });

  if (!activeDef) {
    return {
      activeCount: 1,
      offence: {
        mainSkillName: { en: 'No Active Skill', zh: '未选择主动技能' },
        skillType: 'None',
        damageByType: emptyRanges,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 150,
        hitChance: 100,
        effectiveCritMultiplier: 1,
        hitDps: 0,
        igniteDps: 0,
        bleedDps: 0,
        poisonDps: 0,
        totalDps: 0,
        manaCost: 0,
        manaPerSecond: 0,
      },
    };
  }
  // A support-granted Discharge with no consumption event is a hit
  // preview. With explicit consumption flags only the chosen elements apply.
  if (activeDef.id === 'poe2_triggeredelementaldischargeplayer' &&
      !['Ignite', 'Freeze', 'Shock'].some(ailment => build.config.rawInputs?.['condition' + ailment + 'Consumed'] !== undefined) &&
      !activation?.usable) {
    for (const ailment of ['Ignite', 'Freeze', 'Shock']) skillDb.setCondition(ailment + 'Consumed', true);
  }
  if (!solvedEnergy && metaDef && isSpellslingerMeta(metaDef)) {
    applySpellslinger(metaDef, poe2MetaResolution, baseBuses, sources?.spellEnergySource);
  }
  // SupportMetaCastOnCritPlayer applies to the triggered spell only.
  if (energyPerPowerOnCrit > 0 && poe2MetaResolution?.energy && activeDef !== metaDef) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: -20, flags: 0, keywordFlags: 0,
      source: 'Cast on Critical', sourceId: 'mech:poe2.cast_on_critical' });
  }
  const unsatisfiedEnergyMeta = !options?.preferMinionActor && isPoe2EnergyMeta(poe2MetaResolution) &&
    poe2MetaResolution.estimatedTriggerRate <= 0;
  if (build.game === 'poe2' && activeDef.skillData?.manaFlareCurrentManaPct) {
    const currentManaPct = Math.max(0, Math.min(100, Number(build.config.rawInputs?.currentManaPercentage ?? 100)));
    const damage = _defence.mana * currentManaPct / 100 * Number(activeDef.skillData.manaFlareCurrentManaPct) / 100;
    for (const name of ['FireMin', 'FireMax']) skillDb.addMod({ name, type: 'BASE', value: damage,
      flags: 0, keywordFlags: 0, source: 'Mana Flare current Mana' });
  }
  const activeBaseQuality = chosenActiveInst?.quality ?? 0;
  if (build.game === 'poe2') {
    migratePoe2SkillLimits(skillDb, supportEffectiveLevels, id => getGemById('poe2', id));
    applyPoe2LightRadiusToArea(skillDb);
    primePoe2ChaosDebuffs(skillDb, groupEnemyDb, baseBuses.enemyDb, activeDef.id);
    // Setup has already consolidated Parried into one magnitude-scaled
    // debuff. Selecting Parry can inject its unscaled grant again locally.
    if (effectiveSkillTypeSet.has('appliesparried') && chosenActiveInst) {
      const sourceId = grantSourceId(chosenActiveInst);
      for (const [name, mods] of groupEnemyDb.entriesByPrefix('DamageTaken')) {
        if (name !== 'DamageTaken') continue;
        for (let i = mods.length - 1; i >= 0; i--) {
          const mod = mods[i]!;
          if (mod.sourceId === sourceId && mod.type === 'MORE' && mod.flags === ModFlag.Attack &&
              mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'ParryActive')) mods.splice(i, 1);
        }
      }
    }
    // ActorCondition tags (e.g. Corrupted Cry's penalty against Uniques) query
    // the enemy actor directly, independently of player condition aliases.
    const enemyCtx = groupEnemyDb.getEvalContext();
    groupEnemyDb.setEvalContext({ ...enemyCtx, actorConditions: { ...enemyCtx.actorConditions, enemy: enemyCtx.conditions } });
    if (groupEnemyDb.flag('Condition:Blinded') && !groupEnemyDb.flag('CannotBeBlinded')) {
      groupEnemyDb.setCondition('Blinded', true);
      skillDb.setCondition('EnemyBlinded', true);
    }
    const ctx = skillDb.getEvalContext();
    skillDb.setEvalContext({ ...ctx, actorConditions: {
      ...ctx.actorConditions, enemy: groupEnemyDb.getEvalContext().conditions,
    } });
  }
  const globalSkillQualityBonus = Math.max(0, Math.round(baseBuses.playerDb.sum('BASE', 'GemQuality:all')));

  if (build.game === 'poe2') skillDb.setCondition('CorruptedGem', chosenActiveInst?.corrupted === true);
  const activeLevelEntry = resolveGemLevelEntry(activeDef, activeLevel);
  const usePartOverride = Boolean(
    resolvedPartStats?.selectedPart || resolvedPartStats?.corpseExplosionDamageType,
  );
  const nativeAction = build.game === 'poe2' && build.tree.treeVersion === '1_0'
    ? primaryPoe2Action(activeDef, resolvedPartStats?.partIndex ?? 1, chosenActiveInst?.skillIdAttr) : undefined;
  const mergedActiveSkillData: Record<string, number | boolean | string> = {
    ...(activeDef.skillData ?? {}),
    ...(activeLevelEntry?.skillData ?? {}),
    ...(usePartOverride && resolvedPartStats ? resolvedPartStats.skillData : {}),
    ...(build.game === 'poe2' && !usePartOverride ? resolvedPartStats?.skillData : {}),
    ...(resolvedPartStats?.skillData.necroticPoison ? { necroticPoison: true } : {}),
  };
  if (activeDef.id === 'poe2_ascendancypoisonousconcoction' && resolvedPartStats?.partIndex === 1 &&
      !mergedActiveSkillData.legacyAcidicBurst) {
    // The compact quality stat is in metres. Radius here uses tenths of a metre.
    const perQuality = activeDef.qualityCompiledMods?.find(mod => mod.name === 'AreaOfEffectRadius')?.value;
    mergedActiveSkillData.radius = Number(mergedActiveSkillData.radius ?? 18) +
      Math.floor(activeQuality * (typeof perQuality === 'number' ? perQuality * 10 : 0.2));
  }
  if (nativeAction?.castOnly || nativeAction?.attackContainer) {
    mergedActiveSkillData.noDirectHit = true;
    mergedActiveSkillData.fakeHit = false;
  }
  if (nativeAction?.setupSpell || nativeAction?.setupAttack) {
    mergedActiveSkillData.activationOnly = true;
    if (nativeAction.setupSpell || activeDef.skillTypes?.includes('NoAttackOrCastTime')) {
      mergedActiveSkillData.CritChance = resolvedPartStats?.critChance ?? 0;
      activeDef = { ...activeDef, baseCritChance: resolvedPartStats?.critChance || undefined };
    }
  }
  const earthquakeAftershock = build.game === 'poe2' && activeDef.id === 'poe2_earthquake' &&
    resolvedPartStats?.partIndex === 2;
  if (earthquakeAftershock) mergedActiveSkillData.showAverage = false;
  const isParryWithoutShield =
    build.game === 'poe2' &&
    activeDef.id === 'poe2_parry' &&
    !skillDb.getEvalContext().conditions.UsingShield;
  if (
    build.game === 'poe2' &&
    ((effectiveSkillTypeSet.has('activeblock') && effectiveSkillTypeSet.has('requiresshield')) ||
      (effectiveSkillTypeSet.has('shieldskill') && (activeDef.modFlags & ModFlag.Attack) !== 0 && !isParryWithoutShield))
  ) {
    mergedActiveSkillData.setOffHandAttackTime = Number(
      mergedActiveSkillData.attackTime ?? (effectiveSkillTypeSet.has('shieldskill') ? 1000 : 550),
    );
  }
  if (build.game === 'poe1' && usePartOverride && resolvedPartStats?.selectedPart &&
    !Object.keys(resolvedPartStats.selectedPart.levels ?? {}).length) {
    // A part with no level table inherits the skill's level-scaled values.
    // Shared exported level-20 defaults must not replace those values, while
    // constants that differ for this part (e.g. duration) remain authoritative.
    const partDefaults = resolvedPartStats.selectedPart.skillData ?? {};
    for (const [key, value] of Object.entries(activeLevelEntry?.skillData ?? {})) {
      if (partDefaults[key] === activeDef.skillData?.[key]) {
        mergedActiveSkillData[key] = value;
      }
    }
  }
  const activeSkillData: Record<string, number | boolean | string> | undefined =
    Object.keys(mergedActiveSkillData).length > 0 ? mergedActiveSkillData : undefined;
  // The compact trap definition holds the damaging effect and its separate
  // throw. PoB lists the damage first and the non-damaging throw second.
  if (build.game === 'poe2' && activeSkillData && effectiveSkillTypeSet.has('throwstrap') &&
      ((!mainGroup.mainActiveSkillIndex && chosenActiveInst?.skillIdAttr?.endsWith('ThrowPlayer')) ||
       (mainGroup.mainActiveSkillIndex === 2 && mainGroup.gems.filter(g => g.enabled &&
         getGemById('poe2', g.gemId)?.category === 'active').length === 1))) {
    activeSkillData.noDirectHit = true;
    activeSkillData.showAverage = false;
  }
  if (build.game === 'poe2' && (activeDef.id === 'poe2_pinnacleofpower' ||
    (activeDef.id === 'poe2_winddancer' && (resolvedPartStats?.partIndex ?? 1) === 1))) {
    const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
    disabled.offence.skillType = 'Spell';
    disabled.offence.mainSkillName = activeDef.name;
    return disabled;
  }
  if (build.game === 'poe2' && activeSkillData) {
    if (activeDef.id === 'poe2_bloodboil') {
      activeSkillData.PhysicalDot = getPoe2MonsterLife(build.config.enemyLevel) * 0.02;
      activeSkillData.noDirectHit = true;
      activeSkillData.dotIsArea = false;
    } else if (activeDef.id === 'poe2_bloodbarrierplayer') {
      const lifeDamagePct = skillDb.sum('BASE', 'BloodbarrierLifeDamagePct');
      if (lifeDamagePct > 0) {
        activeSkillData.PhysicalDot = Math.ceil(_defence.life * lifeDamagePct / 100);
        activeSkillData.duration = skillDb.sum('BASE', 'BloodbarrierDuration');
      }
      activeSkillData.noDirectHit = true;
      activeSkillData.dotIsArea = false;
    }
  }
  if (build.game === 'poe1' && activeDef.name.en.toLowerCase() === 'storm burst' && activeSkillData) {
    activeSkillData.duration = Number(activeSkillData.duration ?? 1.2) + activeQuality * 0.02;
  }
  if (build.game === 'poe1' && activeDef.name.en.toLowerCase() === 'frozen sweep') {
    const configuredRage = Number(build.config.rawInputs?.multiplierRage ?? build.config.rage ?? 0);
    if (configuredRage > 0 && !skillDb.calcStat('Damage', ModFlag.Attack).sources.some(source => source.source.startsWith('Rage ('))) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: configuredRage,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Statue inherited Rage' });
    }
    const parent = mainGroup.gems.find(instance => getGemById('poe1', instance.gemId)?.name.en === 'Frozen Legion');
    const parentDef = parent && getGemById('poe1', parent.gemId);
    if (parent && parentDef && activeSkillData) {
      const recovery = (1 + (skillDb.sum('INC', 'CooldownRecovery') + parent.quality) / 100) * skillDb.more('CooldownRecovery');
      const cooldown = Number(parentDef.skillData?.cooldown ?? parentDef.cooldown ?? 0.8);
      activeSkillData.hitTimeOverride = Math.ceil(cooldown / recovery / 0.033) * 0.033;
      activeSkillData.showAverage = false;
    }
  }
  if (build.game === 'poe1' && /^Nearby enemies are scorched$/im.test(build.config.customMods) &&
      !groupEnemyDb.entriesByPrefix('').some(([, mods]) => mods.some(mod =>
        /^(?:Elemental|Fire|Cold|Lightning)Resist$/.test(mod.name) && /scorch/i.test(mod.source)))) {
    const effect = Number(build.config.customMods.match(/^(\d+)% increased effect of scorch$/im)?.[1] ?? 0);
    const magnitude = Math.min(30, Math.floor(10 * (1 + effect / 100)));
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE', value: -magnitude,
        flags: 0, keywordFlags: 0, source: 'Custom nearby Scorch' });
    }
  }
  // Hybrid Attack+Minion skills (e.g. Dominating Blow / of Inspiring) default to Player Melee Attack in PoB1 (`CalcOffence.lua`)
  const selectedMinion = build.game === 'poe1'
    ? resolvePoe1SelectedMinion(chosenActiveInst, activeLevel, activeSkillData, groupMinionDb, build.level) : undefined;
  const minionShowAverage = selectedMinion?.showAverage ??
    (activeDef.id === 'poe2_ascendancysummonfiredjinn' && !chosenActiveInst?.skillMinionSkill);
  let resolvedMinionBase: MinionBaseProfile | undefined =
    selectedMinion?.profile ??
    (build.game === 'poe2' ? resolvePoe2MinionProfile(chosenActiveInst, activeDef.minionBase, activeLevel) : activeDef.minionBase) ??
    (build.game === 'poe1' && /^poe1_raisespectre/i.test(activeDef.id)
      ? (() => {
          const sp = getPoe1SpectreProfile((chosenActiveInst as { skillMinion?: string })?.skillMinion);
          const atkTime = sp?.attackTime ?? 1.5;
          const dmgMult = sp?.damageMult ?? 1.0;
          const baseDmg = Math.round(550 * dmgMult);
          return {
            physicalMin: Math.round(baseDmg * 0.8),
            physicalMax: Math.round(baseDmg * 1.2),
            attacksPerSecond: 1 / Math.max(0.2, atkTime),
            critChance: 5,
            critMultiplier: 130,
            defaultCount: activeDef.id === 'poe1_raisespectrealtx' ? 6 : 2,
            limitStat: 'ActiveSpectreLimit',
            baseLevel: 20,
          };
        })()
      : undefined);
  // The summon is a container. The separately selected command still uses its attack profile.
  if (nativeAction && !chosenActiveInst?.skillMinionSkill &&
      ['poe2_spiralingconspiracy', 'poe2_mistraven', 'poe2_triggeredskitteringstoneonslam'].includes(activeDef.id)) {
    resolvedMinionBase = undefined;
    mergedActiveSkillData.noDirectHit = true;
    mergedActiveSkillData.fakeHit = false;
    if (activeDef.id === 'poe2_spiralingconspiracy') {
      Object.assign(mergedActiveSkillData, wingedEntropy(activeLevel, Number(build.config.rawInputs?.configMistRavenCount ?? 0)));
    }
  }
  // Hostile phantasms use their own projectile spell with no base crit.
  if (build.game === 'poe1' && resolvedMinionBase && activeSkillData?.minionLevelIsEnemyLevel &&
      activeDef.skillTypes?.includes('Mark')) {
    resolvedMinionBase = { ...resolvedMinionBase, critChance: 0 };
  }
  const directDamage = resolvedPartStats?.baseDamage ?? activeLevelEntry?.baseDamage ?? activeDef.baseDamage;
  const hasDirectDamage = !activeSkillData?.noDirectHit && DAMAGE_TYPES.some(type => (directDamage?.[type]?.[1] ?? 0) > 0);
  const hybrid = (activeDef.id === 'poe2_skyfall' ||
    (activeDef.id === 'poe2_unearth' && !chosenActiveInst?.skillMinionSkill)) &&
    Boolean(resolvedMinionBase) && hasDirectDamage;
  const isMinion = Boolean(resolvedMinionBase) && (hybrid
    ? options?.preferMinionActor === true
    : (activeDef.modFlags & ModFlag.Attack) === 0);
  let minionRes: MinionGroupOffenceResult | undefined;
  let hybridMinionOffence: CalcOffenceOutput['minionOffence'];

  // Full PoE 1 & PoE 2 Minion Offence Delegation (`minionDb` + `enemyDb` + `Data/Minions.lua`)
  if ((isMinion || hybrid) && resolvedMinionBase && !unsatisfiedEnergyMeta) {
    if (build.game === 'poe1') {
      const minionContext = groupMinionDb.getEvalContext();
      groupMinionDb.setEvalContext({ ...minionContext, summonSkillName: activeDef.name.en });
      const raw = build.config.rawInputs ?? {};
      groupMinionDb.setCondition('MinionFullLife',
        raw.minionsConditionFullLife === true || raw.minionConditionFullLife === true);
      const isGuardian = chosenActiveInst?.skillMinion === 'AnimatedArmour' ||
        activeDef.id === 'poe1_animateguardian' || activeDef.id === 'poe1_animateguardianaltx';
      groupMinionDb.setCondition('MinionConstruct', isGuardian || Boolean(chosenActiveInst?.skillMinion &&
        /^(?:AnimatedWeapon|HolyLivingRelic|GuardianRelic)/.test(chosenActiveInst.skillMinion)));
      if (isGuardian && chosenActiveInst) {
        resolvedMinionBase = resolvePoe1GuardianOffence(build, chosenActiveInst, activeDef, activeLevel, groupMinionDb);
      }
      if (groupMinionDb.flag('AttackCritIsEqualToParentMainHand') && !resolvedMinionBase.isSpell) {
        const mainWeapon = getActiveWeapons(build).main;
        const critChance = mainWeapon ? resolveItemEffectiveStats(mainWeapon, 'poe1').weaponStats?.critChance : undefined;
        if (critChance !== undefined) resolvedMinionBase = { ...resolvedMinionBase, critChance };
      }
      groupMinionDb.setMultiplier('ParentPowerChargeMax', skillDb.getEvalContext().stats.PowerChargesMax ?? 3);
      groupMinionDb.setCondition('EnemyHasDeathmark', Boolean(raw.deathmarkDeathmarkActive));
      if (Number(raw.multiplierNearbyCorpse ?? 0) > 0) groupMinionDb.setCondition('CorpseNearby', true);
      for (const [key, value] of Object.entries(skillDb.getEvalContext().multipliers)) {
        if (groupMinionDb.getEvalContext().multipliers[key] === undefined) groupMinionDb.setMultiplier(key, value);
      }
      const addMinionMod = (name: string, type: Mod['type'], value: number) =>
        groupMinionDb.addMod({ name, type, value, flags: 0, keywordFlags: 0, source: 'Minion Configuration' });
      for (const [element, color] of [['Fire', 'Red'], ['Cold', 'Green'], ['Lightning', 'Blue'], ['Chaos', 'White']] as const) {
        const perSocket = groupMinionDb.sum('BASE', `PhysConvertTo${element}Per${color}Socket`);
        const sockets = skillDb.getEvalContext().multipliers[`${color}SocketInGloves`] ?? 0;
        if (perSocket > 0 && sockets > 0) addMinionMod(`PhysicalDamageConvertTo${element}`, 'BASE', perSocket * sockets);
      }
      for (const [key, value] of Object.entries(raw)) {
        if (key.startsWith('minionsCondition')) groupMinionDb.setCondition(key.slice(16), Boolean(value));
        if (key.startsWith('minionCondition')) groupMinionDb.setCondition(key.slice(15), Boolean(value));
      }
      if (raw.minionsUsePowerCharges) {
        const charges = Math.max(0, Number(raw.minionsOverridePowerCharges ?? 3));
        groupMinionDb.setMultiplier('PowerCharge', charges);
        addMinionMod('CritChance', 'INC', 50 * charges);
      }
      if (raw.minionsUseFrenzyCharges) {
        const charges = Math.max(0, Number(raw.minionsOverrideFrenzyCharges ?? 3));
        groupMinionDb.setMultiplier('FrenzyCharge', charges);
        addMinionMod('Speed', 'INC', 4 * charges);
        addMinionMod('Damage', 'MORE', 4 * charges);
      }
      if (raw.minionbuffChaoticMight) addMinionMod('PhysicalDamageGainAsChaos', 'BASE', 30);
      if (raw.minionBuffOnslaught || groupMinionDb.flag('Onslaught')) {
        addMinionMod('Speed', 'INC', Math.floor(20 * (1 + groupMinionDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']) / 100)));
      }
      if (raw.minionbuffUnholyMight && !groupMinionDb.flag('UnholyMight')) {
        addMinionMod('PhysicalDamageConvertToChaos', 'BASE', 100);
      }
      if (raw.feedingFrenzyFeedingFrenzyActive) {
        addMinionMod('Damage', 'MORE', 10);
        addMinionMod('Speed', 'INC', 10);
      }
      if (activeDef.id === 'poe1_heraldofagony' && typeof raw.heraldOfAgonyVirulenceStack === 'number') {
        const bonusMaxStacks = baseBuses.playerDb.calcStat(
          ['VirulenceStacksMax', 'MaxVirulenceStacks', 'Multiplier:VirulenceStacksMax']).sources
          .filter((mod) => mod.type === 'BASE' && !/^(?:Aura\/Buff:|Skill:)/.test(mod.source))
          .reduce((sum, mod) => sum + (typeof mod.value === 'number' ? mod.value : 0), 0);
        const maxStacks = 40 + bonusMaxStacks + Math.floor(activeQuality * 0.25);
        groupMinionDb.setMultiplier('VirulenceStack', Math.max(0, Math.min(maxStacks, raw.heraldOfAgonyVirulenceStack)));
      }
    }
    const summonedKey = activation && baseBuses.activation?.summons[activation.key];
    const actor = summonedKey ? baseBuses.activation?.byKey[summonedKey] : activation;
    const charge = actor?.reservationKeys.map(key => baseBuses.activation?.reservations[key])
      .find(row => row?.resource === 'spirit');
    // Free units and paid units both belong to the same reserved army.
    const granted = build.game === 'poe2' && (chosenActiveInst?.fromItem ||
      (mainGroup.source?.startsWith('Item:') && !findGrantedMetaGem(mainGroup)) ||
      activeDef.skillData?.requiresItemSource);
    const reservedCount = charge && activeDef.skillTypes?.includes('MultipleReservation') &&
      !activeDef.skillTypes.includes('Duration') ? charge.units : undefined;
    if (build.game === 'poe1') {
      const unholyMight = skillDb.flag('MinionUnholyMight') || groupMinionDb.flag('UnholyMight') ||
        groupMinionDb.flag('Condition:UnholyMight') || Boolean(build.config.rawInputs?.minionBuffUnholyMight);
      const chaoticMight = groupMinionDb.flag('Condition:ChaoticMight') || groupMinionDb.flag('ChaoticMight');
      if (unholyMight) {
        groupMinionDb.addMod({ name: 'PhysicalDamageConvertToChaos', type: 'BASE', value: 100,
          flags: 0, keywordFlags: 0, source: 'Unholy Might' });
      }
      if (chaoticMight) {
        groupMinionDb.addMod({ name: 'PhysicalDamageGainAsChaos', type: 'BASE', value: 30,
          flags: 0, keywordFlags: 0, source: 'Chaotic Might' });
      }
    }
    if (build.game === 'poe2' && !skillDb.flag('MinionAccuracyEqualsAccuracy') && !groupMinionDb.flag('AccuracyEqualsAccuracy')) {
      // PoE 2 (patch 0.3.0+, upstream CalcPerform.lua:1287-1292): minion attacks cannot be evaded unless MinionAccuracyEqualsAccuracy is active.
      groupMinionDb.addMod({ name: 'CannotBeEvaded', type: 'FLAG', value: true,
        flags: 0, keywordFlags: 0, source: 'Minion Attacks always hit' });
    }
    if (build.game === 'poe2' && resolvedMinionBase.isSpell && !hybrid) {
      // Controlled Destruction applies its critical strike restriction to the supported spell.
      for (const [name, mods] of skillDb.entriesByPrefix('NeverCrit')) {
        if (name === 'NeverCrit') groupMinionDb.addMods(mods.filter(mod => mod.source.startsWith('Support: ')));
      }
    }
    let relicTriggerHitRate: number | undefined;
    if (build.game === 'poe1' && /^poe1_summonholyrelic/.test(activeDef.id) && !evaluatingRelicTrigger) {
      let fastestAttack = 0;
      const weaponSlotIsActive = (slot: string | undefined) =>
        isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game);
      for (const sourceGroup of build.skills) {
        if (!sourceGroup.enabled || !weaponSlotIsActive(sourceGroup.slot) ||
          (sourceGroup.weaponSets?.length && !sourceGroup.weaponSets.includes(build.activeWeaponSet)) ||
          !sourceGroup.gems.some((gem) => gem.enabled &&
            ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) continue;
        const source = computeGroupOffence(
          build, baseBuses, _defence, sourceGroup, uniqueGearResult, activePowerCharges,
          squireBridgedSupports, preUniqueRes, postUniqueRes, expandPoe2LocalRunes, undefined, false, true,
        );
        if ((source.attackUseRate ?? 0) > fastestAttack) {
          fastestAttack = source.attackUseRate!;
          relicTriggerHitRate = source.attackHitRate;
        }
      }
    }
    const rawPresence = build.config.rawInputs?.minionInPresence ??
      build.config.rawInputs?.conditionMinionInPresence ?? build.config.rawInputs?.conditionAllyInPresence;
    const minionInput: Parameters<typeof computeMinionGroupOffence>[0] = {
      game: build.game,
      activation: actor,
      explicitCount: summonedKey ? actor?.count : reservedCount,
      minionBase: resolvedMinionBase,
      minionDb: groupMinionDb,
      enemyDb: groupEnemyDb,
      playerDb: skillDb,
      effLevel: activeLevel,
      ...(relicTriggerHitRate !== undefined ? { relicTriggerHitRate } : {}),
      gemInst: granted && chosenActiveInst && !chosenActiveInst.fromItem
        ? { ...chosenActiveInst, fromItem: true } : chosenActiveInst,
      minionUnholyMight: Boolean(build.config.rawInputs?.minionbuffUnholyMight),
      minionInPresence: typeof rawPresence === 'boolean' ? rawPresence : undefined,
      offeringSupportEffects: build.game === 'poe2'
        ? resolvePoe2OfferingSupportEffects(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      enemyMarked: typeof build.config.rawInputs?.conditionEnemyMarked === 'boolean'
        ? build.config.rawInputs.conditionEnemyMarked
        : build.skills.some(group => group.enabled &&
          (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
          group.gems.some(gem => gem.enabled && getGemById(build.game, gem.gemId)?.tags.includes('mark'))),
      persistentMinionTypes: build.game === 'poe2'
        ? resolvePoe2PersistentMinionTypes(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      persistentUndeadMinionTypes: build.game === 'poe2'
        ? resolvePoe2PersistentUndeadMinionTypes(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      equipmentAugments: build.game === 'poe2' ? countPoe2EquipmentAugments(
        Object.entries(build.equipped)
          .filter(([slot]) => isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game))
          .flatMap(([, id]) => id && build.items[id] ? [build.items[id]!] : []),
      ) : undefined,
      mainWeaponStats: (() => {
        // Animate Weapon defaults to the first equipment set. Self Reflection and
        // Manifest Dancing Dervishes instead copy the active hand (CalcActiveSkill.lua).
        if (build.game === 'poe1' && /^poe1_(?:vaal)?animateweapon/.test(activeDef.id) &&
            !activeSkillData?.minionUseMainHandWeapon && build.itemSets?.length) {
          const set = build.itemSets.find(s => s.id === chosenActiveInst?.skillMinionItemSet) ?? build.itemSets[0]!;
          const item = build.items[set.equipped[getWeaponSlotsForSet(set.weaponSet ?? 1).main] ?? ''];
          return item && resolveItemEffectiveStats(item, 'poe1').weaponStats;
        }
        const weapon = getActiveWeapons(build).main;
        if (!weapon) return undefined;
        const slot = getWeaponSlotsForSet(build.activeWeaponSet).main;
        return resolveItemEffectiveStats(expandPoe2LocalRunes ? expandPoe2LocalRunes(slot, weapon) : weapon, build.game).weaponStats;
      })(),
      spiritReserved: reservedCount !== undefined ? charge?.requested : undefined,
      skillData: selectedMinion ? { ...activeSkillData,
        minionCooldown: selectedMinion.cooldown ?? 0,
        minionDpsMultiplier: selectedMinion.dpsMultiplier ?? 1,
        minionShowAverage,
      } : minionShowAverage ? { ...activeSkillData, minionShowAverage,
            baseFlammabilityDuration: baseFlammabilityDuration(build.tree.treeVersion) } : hybrid ? undefined : activeSkillData,
      enemyConfig: {
        enemyLevel: build.config.enemyLevel,
        enemyFireResist: build.config.enemyFireResist,
        enemyColdResist: build.config.enemyColdResist,
        enemyLightningResist: build.config.enemyLightningResist,
        enemyChaosResist: build.config.enemyChaosResist,
        enemyArmour: build.config.enemyArmour,
        enemyEvasion: build.config.enemyEvasion,
      },
    };
    minionRes = computeMinionGroupOffence(minionInput);
    if (hybrid && !isMinion) {
      const { perMinion, total, activeCount } = minionRes;
      const maxCount = actor?.limit ?? resolveActiveMinionCount({
        ...minionInput, explicitCount: undefined,
        gemInst: minionInput.gemInst ? { ...minionInput.gemInst, count: undefined } : undefined,
      });
      hybridMinionOffence = {
        activeCount,
        maxCount,
        perMinionDps: perMinion.totalDps,
        totalDps: total.totalDps,
        averageHit: perMinion.averageHit,
        speed: perMinion.speed,
        critChance: perMinion.critChance,
      };
    }
  }
  if (isMinion && minionRes) {
    const pm = minionRes.perMinion;
    const minionCostFlags = activeDef.modFlags | ModFlag.Spell;
    const minionCostKw = activeDef.keywordFlags | KeywordFlag.Minion;
    const { manaCost, manaPerSecond: minionManaPerSecond, lifeCost, energyShieldCost, energyShieldPercentCost,
      energyShieldPerSecond, energyShieldPercentPerSecond } = computeSkillResourceCosts({
      activeLevelEntry,
      activeDef,
      activeLevel,
      build,
      compatibleSupportNames,
      poe1SupportCostMultiplier,
      skillDb,
      flags: minionCostFlags,
      kwFlags: minionCostKw,
      isAttack: false,
      effectiveSkillTypeSet,
      _defence,
    });
    const playerCastRate = activeDef.castTime && activeDef.castTime > 0
      ? (1 / activeDef.castTime) * (1 + skillDb.sum('INC', 'Speed', ModFlag.Spell | ModFlag.Cast) / 100) *
        skillDb.more('Speed', ModFlag.Spell | ModFlag.Cast)
      : undefined;
    const castSpeed = playerCastRate !== undefined ? Math.round(playerCastRate * 100) / 100 : pm.speed;
    const minionRevivalTime = computePoe2MinionRevivalTime(build.game, activeDef, skillDb, minionCostFlags, minionCostKw);
    const minionContext = minionRes.breakdownContext;
    const slamContext = minionContext?.minionDb.getEvalContext().skillId === 'ZombieSlam' ? minionContext : undefined;
    const areaDb = slamContext?.minionDb ?? skillDb;
    const areaFlags = slamContext?.flags ?? minionCostFlags;
    const areaKeywords = slamContext?.kwFlags ?? minionCostKw;
    const minionAreaOfEffectMod = Math.round(Math.max(0,
      (1 + areaDb.sum('INC', 'AreaOfEffect', areaFlags, areaKeywords) / 100) *
      areaDb.more('AreaOfEffect', areaFlags, areaKeywords)) * 10000) / 10000;
    const offence: CalcOffenceOutput = {
      mainSkillName: activeDef.name,
      ...(chosenActiveInst?.instanceId ? { mainSkillGemInstanceId: chosenActiveInst.instanceId } : {}),
      mainSkillLevel: activeLevel,
      mainSkillBaseLevel: activeBaseLevel,
      mainSkillQuality: activeQuality,
      mainSkillBaseQuality: activeBaseQuality,
      ...(globalSkillQualityBonus > 0 ? { globalSkillQualityBonus } : {}),
      skillType: 'Spell',
      ...(build.game === 'poe2' || minionAreaOfEffectMod !== 1 ? { areaOfEffectMod: minionAreaOfEffectMod } : {}),
      ...(minionRevivalTime !== undefined ? { minionRevivalTime } : {}),
      damageByType: pm.damageByType,
      averageHit: pm.averageHit,
      speed: pm.speed,
      critChance: pm.critChance,
      critMultiplier: pm.critMultiplier,
      hitChance: pm.hitChance,
      effectiveCritMultiplier: pm.effectiveCritMultiplier,
      hitDps: pm.hitDps,
      ...(pm.impaleDps > 0 ? { impaleDps: pm.impaleDps } : {}),
      igniteDps: pm.igniteDps,
      bleedDps: pm.bleedDps,
      poisonDps: pm.poisonDps,
      totalDps: pm.totalDps,
      ...(minionShowAverage ? { showAverage: true } : {}),
      ...(!options?.preferMinionActor && isPoe2EnergyMeta(poe2MetaResolution) ?
        { triggerRate: poe2MetaResolution.estimatedTriggerRate } : {}),
      manaCost,
      energyShieldCost, energyShieldPercentCost, energyShieldPerSecond, energyShieldPercentPerSecond,
      manaPerSecond: minionManaPerSecond ?? Math.round(manaCost * castSpeed * 10) / 10,
      ...(lifeCost > 0 ? { lifeCost } : {}),
    };
    const context = minionRes.breakdownContext;
    if (includeBreakdowns && context) {
      const { minionDb, flags, kwFlags, accuracyRating, enemyEvasion } = context;
      // Match the ailment engine so hit-only repeats cannot leak into poison scaling.
      const ailmentFlags = (flags & WEAPON_MOD_FLAGS) | ModFlag.Ailment | ModFlag.Dot;
      const ailmentKwFlags = (kwFlags & ~KeywordFlag.Hit) | KeywordFlag.Ailment;
      const poisonStats = ['Damage', 'ChaosDamage', 'PoisonDamage', 'DotDamage', 'DamageOverTime'];
      if (pm.damageByType.Physical.average > 0) poisonStats.push('PhysicalDamage');
      const poisonDominates = pm.poisonDps > pm.hitDps;
      const dominantDamageType = poisonDominates ? 'Chaos' : DAMAGE_TYPES.reduce((a, b) =>
        pm.damageByType[b].average > pm.damageByType[a].average ? b : a);
      const hitStats = ['Damage', dominantDamageType + 'Damage'];
      if (dominantDamageType !== 'Physical' && dominantDamageType !== 'Chaos') hitStats.push('ElementalDamage');
      const dominantDamage = poisonDominates
        ? minionDb.calcStat(poisonStats, ailmentFlags, ailmentKwFlags | KeywordFlag.Poison | KeywordFlag.Chaos | KeywordFlag.ChaosDot)
        : minionDb.calcStat(hitStats, flags | ModFlag.Hit, kwFlags);
      mainSkillMinionMetaByOffence.set(offence, {
        ...context, skillDb, aoeFlags: minionCostFlags, aoeKwFlags: minionCostKw, appliedItemSupports,
        dominantDamage, ailmentFlags, ailmentKwFlags, poisonStats,
      });
      offence.offenceSummary = {
        baseCritChance: context.baseCritChance, incCritChancePct: context.critInc, moreCritChanceMult: context.critMore,
        preEffectiveCritChance: pm.critChance, effectiveCritChance: pm.critChance, dominantDamageType,
        dominantIncDamagePct: dominantDamage.incPct, dominantMoreDamageMult: dominantDamage.moreMultiplier,
        cannotBeEvaded: context.cannotBeEvaded, doubleDamageMult: context.doubleDamageMult, accuracyRating, enemyEvasion,
        ...(appliedItemSupports.length > 0 ? { itemGrantedSupports: appliedItemSupports } : {}),
      };
    }
    return {
      activeCount: minionRes.activeCount,
      fullDpsComponents: minionComponents(minionRes),
      offence,
      ...(build.game === 'poe2' && playerCastRate !== undefined && !effectiveSkillTypeSet.has('hasreservation')
        ? { triggerSourceRates: { hitRate: 0, useRate: playerCastRate, critChance: 0 } } : {}),
    };
  }

  const activeWeapons = getActiveWeapons(build);
  if (
    build.game === 'poe2' &&
    (effectiveSkillTypeSet.has('requiresshield') ||
      (effectiveSkillTypeSet.has('shieldskill') && (activeDef.modFlags & ModFlag.Attack) !== 0 && !isParryWithoutShield)) &&
    !skillDb.getEvalContext().conditions.UsingShield
  ) {
    const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
    disabled.offence.skillType = 'Attack';
    disabled.offence.mainSkillName = activeDef.name;
    return disabled;
  }
  const hollowPalmActive = build.game === 'poe2' && !activeWeapons.main && !activeWeapons.off &&
    (skillDb.flag('HollowPalmTechnique') || Boolean(skillDb.getEvalContext().conditions.HollowPalm));
  const mainSlotLabel =
    getWeaponSlotsForSet(build.game === 'poe2' ? build.activeWeaponSet : 1).main;
  const offSlotLabel =
    getWeaponSlotsForSet(build.game === 'poe2' ? build.activeWeaponSet : 1).off;
  const energyBladeWeaponStats = postUniqueRes?.energyBlade?.active
    ? postUniqueRes.energyBlade.weaponStats
    : undefined;
  const mainWeaponStats = energyBladeWeaponStats
    ? energyBladeWeaponStats
    : activeWeapons.main
      ? resolveItemEffectiveStats(
          expandPoe2LocalRunes
            ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
            : activeWeapons.main,
          build.game,
        ).weaponStats
      : undefined;
  const rawOffWeaponStats = energyBladeWeaponStats
    ? (postUniqueRes?.energyBlade?.twoHanded ? undefined : activeWeapons.off ? energyBladeWeaponStats : undefined)
    : activeWeapons.off
      ? resolveItemEffectiveStats(
          expandPoe2LocalRunes
            ? expandPoe2LocalRunes(offSlotLabel, activeWeapons.off)
            : activeWeapons.off,
          build.game,
        ).weaponStats
      : undefined;
  const canWield2HIn1H = canWieldTwoHandedMartialInOneHand(build);
  const isDualWield = Boolean(
    mainWeaponStats &&
      rawOffWeaponStats &&
      canWieldWeaponInOneHand(mainWeaponStats, canWield2HIn1H) &&
      canWieldWeaponInOneHand(rawOffWeaponStats, canWield2HIn1H),
  );
  const offWeaponStats = isDualWield ? rawOffWeaponStats : undefined;
  const weaponStats = mainWeaponStats;

  // A totem's placement uses the player's cast time. Weapon multipliers
  // belong to the separately granted attack, even on merged compact gems.
  const placingTotem = build.game === 'poe2' && effectiveSkillTypeSet.has('summonstotem') &&
    !effectiveSkillTypeSet.has('meta') && !effectiveSkillTypeSet.has('attack') && !effectiveSkillTypeSet.has('hit');
  if (placingTotem && activeDef.castTime === undefined) {
    // The compact loader omits castTime on attack gems. PoB's projectile
    // ballistas take 1s to deploy, melee totems take 0.6s.
    activeDef = { ...activeDef, castTime: effectiveSkillTypeSet.has('melee') ? 0.6 : 1 };
  }
  // The compact attack tag can belong to a follow-up skill. A buff without
  // Attack or Hit in its own skill types only performs the initial cast.
  const castingBuff = build.game === 'poe2' && activeDef.tags.includes('attack') &&
    activeDef.skillTypes?.includes('Buff') &&
    (!activeDef.skillTypes.includes('HasReservation') || activeDef.skillTypes.includes('Limit')) &&
    !activeDef.skillTypes.some(type => type === 'Attack' || type === 'Hit') &&
    !usePartOverride && !activeSkillData?.fakeHit && !activeSkillData?.usesDefaultSkillFlags;
  const castingBuffPart = build.game === 'poe2' && activeDef.skillTypes?.includes('Buff') &&
    activeDef.parts?.[0]?.name === 'Buff' &&
    activeDef.parts[0].hit === false && (resolvedPartStats?.partIndex ?? 1) === 1;
  if ((castingBuff || nativeAction?.castOnly) && activeDef.castTime === undefined) {
    const types = activeDef.skillTypes ?? [];
    const castTime = types.includes('Warcry') ? 0.8 : types.includes('Channel') ? 1.125 :
      activeDef.id === 'poe2_icetippedarrows' ? 0.7 : types.includes('Spell') ? 0.75 : 1;
    activeDef = { ...activeDef, castTime };
  }
  const isAttack = !nativeAction?.castOnly && !castingBuff && !placingTotem && (usePartOverride && resolvedPartStats
    ? resolvedPartStats.attack : (activeDef.modFlags & ModFlag.Attack) !== 0);
  const isSpell = effectiveSkillTypeSet.has('spell') || activeDef.tags.some((tag) => tag.toLowerCase() === 'spell');
  if (build.game === 'poe1' && isAttack) {
    // PoB's default Animate Guardian equipment set is set 1. When there is
    // only one loadout, its nearby enemy resistance auras stack with ours.
    if (!build.itemSets?.length && build.skills.some((group) => group.enabled &&
      group.gems.some((gem) => gem.enabled && gem.gemId === 'poe1_animateguardian'))) {
      for (const { slot, item } of getActiveEquippedItems(build)) {
        if (!['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(slot)) continue;
        const resistanceAuras = [...item.implicits, ...item.explicits].filter((line) =>
          /^Nearby Enemies have -\d+% to (?:Fire|Cold|Lightning|Chaos|all Elemental) Resistances?$/i.test(line));
        routeModsToActorBuses({ playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
          parseModLines(resistanceAuras, `Animate Guardian: ${item.name}`, { game: 'poe1' }), { game: 'poe1' });
      }
    }
    if (skillDb.flag('ResoluteTechniqueWithoutElementalOverload') &&
      !skillDb.getEvalContext().conditions.HaveElementalOverload) {
      skillDb.setCondition('HaveResoluteTechnique', true);
      for (const name of ['NeverCrit', 'HitsCantBeEvaded']) skillDb.addMod({
        name, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Resolute Technique' });
    }
    if (skillDb.flag('DiamondShrineWhenNoFlasks')) skillDb.addMod({ name: 'DiamondShrineCrit', type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: 'Diamond Shrine' });
  }
  const isParryWithoutShieldEarly =
    build.game === 'poe2' &&
    activeDef.id === 'poe2_parry' &&
    !skillDb.getEvalContext().conditions.UsingShield;
  const isShieldOffHandEarly =
    typeof (activeSkillData?.setOffHandPhysicalMin ?? activeDef.skillData?.setOffHandPhysicalMin) === 'number' ||
    typeof (activeSkillData?.setOffHandFireMin ?? activeDef.skillData?.setOffHandFireMin) === 'number' ||
    (typeof (activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime) === 'number' &&
      Number(activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime) > 0) ||
    (build.game === 'poe2' && isAttack && effectiveSkillTypeSet.has('shieldskill') && !isParryWithoutShieldEarly);
  const isUnarmedConcoctionEarly =
    effectiveSkillTypeSet.has('requiresoffhandnotweapon') ||
    (build.game === 'poe2' && /\bconcoction\b/i.test(activeDef.name.en));
  const isNonWeaponAttack = build.game === 'poe2' && effectiveSkillTypeSet.has('nonweaponattack') &&
    effectiveSkillTypeSet.has('useglobalstats');
  if (build.game === 'poe2' && isAttack && !effectiveSkillTypeSet.has('usedbytotem')) {
    const requiredWeapons = activeDef.id === 'poe2_defaultunarmedattack'
      ? undefined
      : getEffectivePoe2SkillWeaponTypes(activeDef, {
          skillId: chosenActiveInst?.skillIdAttr,
          canUseGrenadesWithAnyMartialWeapon: skillDb.flag('CanUseGrenadesWithAnyMartialWeapon'),
        });
    const isDualWieldOnly =
      chosenActiveInst?.skillIdAttr === 'MeleeMaceMacePlayer' ||
      chosenActiveInst?.skillIdAttr === 'PlayerDefaultMaceMace' ||
      (effectiveSkillTypeSet.has('dualwieldonly') && activeDef.id !== 'poe2_playerdefault1hmace');
    const isRequiresBothHands = effectiveSkillTypeSet.has('requiresbothhands');
    if (
      (isDualWieldOnly && !isDualWield) ||
      (isRequiresBothHands && !isDualWield && !mainWeaponStats?.twoHanded &&
        activeWeapons.off && !matchesPoe2WeaponType('Buckler', {
          usingShield: Boolean(skillDb.getEvalContext().conditions.UsingShield),
          offHandBase: getBaseItemStats(activeWeapons.off.baseName, 0, 'poe2'),
        }))
    ) {
      const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
      disabled.offence.skillType = 'Attack';
      disabled.offence.mainSkillName = activeDef.name;
      return disabled;
    }
    const hasUsableWeaponBase = !activeWeapons.main?.rawText ||
      !/^(?:Bow|Crossbow|Quarterstaff|Spear|Mace|Talisman|Sword|Axe|Dagger|Trap|Claw|Flail)$/i.test(activeWeapons.main.baseName) ||
      Boolean(getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon);
    const usingShieldCond = Boolean(skillDb.getEvalContext().conditions.UsingShield);
    const matchesMainWeapon = (type: string) =>
      matchesPoe2WeaponType(type, {
        weaponStats: mainWeaponStats,
        item: activeWeapons.main,
        usingShield: usingShieldCond,
        offHandBase: activeWeapons.off && getBaseItemStats(activeWeapons.off.baseName, 0, 'poe2'),
        hollowPalmActive,
        isUnarmedConcoction: isUnarmedConcoctionEarly,
        hasUsableWeaponBase,
      });
    const offHandMismatch =
      isDualWield &&
      (isDualWieldOnly || isRequiresBothHands) &&
      Boolean(requiredWeapons?.length) &&
      !requiredWeapons!.some((type) =>
        matchesPoe2WeaponType(type, {
          weaponStats: offWeaponStats,
          item: activeWeapons.off,
          usingShield: false,
          hollowPalmActive: false,
          isUnarmedConcoction: false,
          hasUsableWeaponBase: true,
        }),
      );
    if ((requiredWeapons?.length && !requiredWeapons.some(matchesMainWeapon)) || offHandMismatch) {
      const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
      disabled.offence.skillType = 'Attack';
      disabled.offence.mainSkillName = activeDef.name;
      return disabled;
    }
  }
  const weaponModFlags =
    isAttack && !isShieldOffHandEarly && !isUnarmedConcoctionEarly && !isNonWeaponAttack
      ? weaponTypeToModFlags(
          hollowPalmActive ? 'Quarterstaff' : weaponStats?.weaponType,
          hollowPalmActive || weaponStats?.twoHanded,
          build.game,
        ) |
        (build.game === 'poe1' && skillDb.flag('CountsAsAllOneHandedMeleeWeaponTypes')
          ? ModFlag.Weapon1H | ModFlag.Sword | ModFlag.Axe | ModFlag.Mace | ModFlag.Dagger | ModFlag.Claw
          : 0)
      : 0;
  // Supports are scoped to this skill and are added after global Strength conversion.
  if (build.game === 'poe1') {
    const bonus = skillDb.getEvalContext().stats.StrengthDamageBonus ?? 0;
    for (const [flag, name, scope] of [
      ['IronWill', 'Damage', ModFlag.Spell],
      ['IronGrip', 'PhysicalDamage', ModFlag.Attack | ModFlag.Projectile],
    ] as const) {
      if (bonus && skillDb.flag(flag) && !baseBuses.playerDb.flag(flag)) {
        skillDb.addMod({ name, type: 'INC', value: bonus, flags: scope, keywordFlags: 0,
          source: flag === 'IronWill' ? 'Support: Iron Will (Strength)' : 'Support: Iron Grip (Strength)' });
      }
    }
  }
  let partModFlags = activeDef.modFlags;
  // Lightning Arrow's area describes its secondary targeting radius, not the arrow hit.
  if (activeDef.id === 'poe1_lightning_arrow') partModFlags &= ~ModFlag.Area;
  if (usePartOverride && resolvedPartStats) {
    if (resolvedPartStats.melee) partModFlags |= ModFlag.Melee;
    else partModFlags &= ~ModFlag.Melee;
    if (resolvedPartStats.projectile) partModFlags |= ModFlag.Projectile;
    else partModFlags &= ~ModFlag.Projectile;
    if (resolvedPartStats.area) partModFlags |= ModFlag.Area;
    else partModFlags &= ~ModFlag.Area;
  }
  const activeNameLower = activeDef.name.en.trim().toLowerCase();
  if (build.game === 'poe1' && (partModFlags & ModFlag.Projectile)) {
    skillDb.setStat('SkillDistance', Number(build.config.rawInputs?.projectileDistance ?? 40));
  }
  if (build.game === 'poe1' && isAttack && activeNameLower === 'shield charge') {
    skillDb.setStat('SkillDistance', Number(build.config.rawInputs?.enemyDistance ??
      build.config.rawInputs?.meleeDistance ?? build.config.rawInputs?.projectileDistance ?? 15));
  }
  if (isAttack && (isUnarmedConcoctionEarly || (!weaponStats && !isShieldOffHandEarly))) {
    // This engine represents the Unarmed scope through these conditions.
    const unarmedAttack = build.game !== 'poe2' || !isUnarmedConcoctionEarly;
    skillDb.setCondition('UsingUnarmed', unarmedAttack);
    skillDb.setCondition('Unarmed', unarmedAttack);
  }
  const secondaryCorpseExplosion = build.game === 'poe1' &&
    activeNameLower === 'detonate dead of scavenging' && Boolean(resolvedPartStats?.corpseExplosionDamageType);
  const isSecondaryHerald = build.game === 'poe1' && effectiveSkillTypeSet.has('herald') && !isAttack;
  const flags = activeSkillData?.usesDefaultSkillFlags
    ? ModFlag.Hit
    : secondaryCorpseExplosion
      ? (partModFlags & ~(ModFlag.Spell | ModFlag.Cast)) | ModFlag.Hit
      : isAttack
        ? partModFlags | ModFlag.Attack | ModFlag.Hit | weaponModFlags
        : isSecondaryHerald
          ? (partModFlags & ~ModFlag.Spell) | ModFlag.Cast | ModFlag.Hit
          : build.game === 'poe2' && !isSpell
            ? partModFlags | ModFlag.Hit
            : partModFlags | ModFlag.Spell | ModFlag.Cast | ModFlag.Hit;
  if (hollowPalmActive && isAttack) {
    const [min, max] = POE2_HOLLOW_PALM_PHYSICAL[activeLevel - 1] ?? [0, 0];
    const armourSlots = ['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const;
    const eva = armourSlots.reduce((sum, slot) => sum + (skillDb.getEvalContext().stats[`EvasionOn${slot}`] ?? 0), 0);
    const es = armourSlots.reduce((sum, slot) => sum + (skillDb.getEvalContext().stats[`EnergyShieldOn${slot}`] ?? 0), 0);
    skillDb.addMod({ name: 'PhysicalMin', type: 'BASE', value: min, flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'PhysicalMax', type: 'BASE', value: max, flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'Speed', type: 'MORE', value: Math.floor(eva / 75) * skillDb.sum('BASE', 'HollowPalmAttackSpeedPerEvasion', flags) * 75,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'BaseCritChance', type: 'BASE', value: Math.floor(es / 10) * skillDb.sum('BASE', 'HollowPalmCritPerEs', flags) * 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
  }
  const proxyKwFlags =
    (effectiveSkillTypeSet.has('totem') ||
    effectiveSkillTypeSet.has('summonsattacktotem') ||
    (build.game === 'poe2' &&
      (effectiveSkillTypeSet.has('usedbytotem') || effectiveSkillTypeSet.has('summonstotem')))
      ? KeywordFlag.Totem
      : 0) |
    (effectiveSkillTypeSet.has('trap') || effectiveSkillTypeSet.has('trapped') ||
      (build.game === 'poe2' && (effectiveSkillTypeSet.has('throwstrap') || effectiveSkillTypeSet.has('triggeredbytrap')))
      ? KeywordFlag.Trap
      : 0) |
    (effectiveSkillTypeSet.has('mine') || effectiveSkillTypeSet.has('remotemined')
      ? KeywordFlag.Mine
      : 0);
  const kwFlags = activeSkillData?.usesDefaultSkillFlags ? KeywordFlag.Attack | KeywordFlag.Hit : (
    (isAttack
      ? activeDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit
      : isSecondaryHerald
        ? (activeDef.keywordFlags & ~KeywordFlag.Spell) | KeywordFlag.Hit
        : activeDef.keywordFlags | (build.game === 'poe2' && !isSpell ? 0 : KeywordFlag.Spell) | KeywordFlag.Hit) | proxyKwFlags) &
    // PoB 2 sustained ground channels do not have the `hit` base flag.
    // Keep their source damage available for ignite without hit keywords.
    (build.game === 'poe2' && effectiveSkillTypeSet.has('sustained') &&
      effectiveSkillTypeSet.has('createsgroundeffect') && effectiveSkillTypeSet.has('damageovertime')
      ? ~KeywordFlag.Hit : ~0);
  if (build.game === 'poe1') {
    // initialFunc in act_dex.lua. The compact weapon record omits rangeBonus,
    // so read local range from each hand separately before averaging.
    if (/^poe1_(?:vaal)?cyclone(?:altx)?$/.test(activeDef.id)) {
      // Legacy passive records store sub-metre strike bonuses as fractional
      // MeleeWeaponRange. Convert each source before summing across a hand.
      const strikeRange = (handFlags: number, unarmed = false) => {
        let units = 0;
        let metres = 0;
        for (const source of skillDb.calcStat('MeleeWeaponRange', handFlags, kwFlags).sources) {
          if (source.type !== 'BASE' || typeof source.value !== 'number') continue;
          if (Math.abs(source.value) < 1) metres += source.value;
          else units += source.value;
        }
        return unarmed
          ? skillDb.sum('BASE', 'UnarmedRange', handFlags, kwFlags) +
            10 * (metres + skillDb.sum('BASE', 'UnarmedRangeMetre', handFlags, kwFlags))
          : units + 10 * (metres + skillDb.sum('BASE', 'MeleeWeaponRangeMetre', handFlags, kwFlags));
      };
      const handRange = (weapon: NonNullable<typeof weaponStats>, item?: Item) => {
        const handFlags = (flags & ~weaponModFlags) |
          weaponTypeToModFlags(weapon.weaponType, weapon.twoHanded, 'poe1');
        const local = new ModDB();
        if (item) {
          const lines = [...item.implicits, ...item.explicits].filter(line => /weapon range/i.test(line));
          local.addMods(parseModLines(lines, 'Weapon', { game: 'poe1' }));
        }
        const rangeBonus = local.sum('BASE', 'WeaponRange') + 10 * local.sum('BASE', 'WeaponRangeMetre') +
          Math.floor((item?.quality ?? 0) / 10 * local.sum('BASE', 'AlternateQualityLocalWeaponRangePer10Quality'));
        return strikeRange(handFlags) + rangeBonus;
      };
      let range = weaponStats ? handRange(weaponStats, activeWeapons.main) : strikeRange(flags, true);
      if (weaponStats && offWeaponStats) range = (range + handRange(offWeaponStats, activeWeapons.off)) / 2;
      skillDb.setMultiplier('AdditionalMeleeRange', range);
    }
    if (activeDef.id === 'poe1_ragevortex' && Number(skillDb.getEvalContext().skillPart) === 2) {
      const { RageMax, RageSacrificedStacks = 0 } = skillDb.getEvalContext().multipliers;
      const max = Math.floor((RageMax ?? _defence.maxRage ?? 0) *
        Number(activeSkillData?.MaxRageVortexSacrificePercentage ?? 0) / 100);
      skillDb.setMultiplier('RageSacrificed', RageSacrificedStacks > 0 ? Math.min(max, RageSacrificedStacks) : max);
    }
    if (activeDef.id === 'poe1_voltaxicburst') {
      const queued = CONFIG_FIELDS.poe1.voltaxicBurstSpellsQueued.resolve(build.config).value;
      skillDb.setMultiplier('VoltaxicWaitingStages', queued);
      skillDb.setMultiplier('BuffOnSelf', (skillDb.getEvalContext().multipliers.BuffOnSelf ?? 0) + queued);
    }
  }
  if (martialArtistOption(build, 'haveMountainsTeachings') && skillDb.flag('HasWayOfTheMountain') &&
      isAttack && !activeDef.minionBase && proxyKwFlags === 0 &&
      (!effectiveSkillTypeSet.has('usedbyproxy') || effectiveSkillTypeSet.has('supportedbyhollowform') ||
       isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer') ||
       isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer'))) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: 15, flags: ModFlag.Attack,
      keywordFlags: 0, source: 'Way of the Mountain' });
  }
  if (build.game === 'poe2' && activeSkillData?.consumeFreezeDamage &&
      (build.config.rawInputs?.conditionEnemyFrozen || skillDb.getEvalContext().conditions.EnemyFrozen ||
       groupEnemyDb.getEvalContext().conditions.Frozen)) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: Number(activeSkillData.consumeFreezeDamage),
      flags: 0, keywordFlags: 0, source: activeDef.name.en });
  }
  const shards = Number(build.config.rawInputs?.jaggedEdgeShards ?? 0);
  if (build.game === 'poe2' && isAttack && (flags & ModFlag.Melee) && shards > 0) {
    // Only the strongest enabled copy of the persistent buff applies.
    let level = 0;
    for (const group of build.skills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
          !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) continue;
      for (const gem of group.gems) {
        if (gem.enabled && gem.gemId === 'poe2_jaggededge') level = Math.max(level, gem.level);
      }
    }
    const buff = level > 0 && getGemById('poe2', 'poe2_jaggededge');
    if (buff) {
      const effectiveLevel = level + resolveGemBonuses(buff, baseBuses.playerDb, []).levelBonus;
      const stats = resolveGemLevelEntry(buff, effectiveLevel)?.skillData ?? buff.skillData;
      const count = Math.min(Math.floor(shards), Number(stats?.jaggedEdgeShardsLimit ?? 0));
      for (const bound of ['Min', 'Max']) {
        skillDb.addMod({ name: `Physical${bound}`, type: 'BASE', value: count * Number(stats?.[`jaggedEdge${bound}`] ?? 0),
          flags: ModFlag.Melee, keywordFlags: 0, source: buff.name.en });
      }
    }
  }
  if (build.game === 'poe2' && activeSkillData?.warcryDamageAppliesToSkill) {
    const damageMods = skillDb.entriesByPrefix('Damage').find(([name]) => name === 'Damage')?.[1] ?? [];
    for (const mod of damageMods) {
      if ((mod.type === 'INC' || mod.type === 'MORE') && (mod.keywordFlags & KeywordFlag.Warcry) !== 0) {
        skillDb.addMod({ ...mod, keywordFlags: mod.keywordFlags & ~KeywordFlag.Warcry });
      }
    }
  }
  if (build.game === 'poe2') {
    if (activeDef.id === 'poe2_perfectstrike' && activeQuality > 0) {
      // PerfectStrikePlayer.altQualityStats is applied alongside its primary
      // quality stat in PoB 2: 2% more Attack Speed per quality.
      skillDb.addMod({ name: 'Speed', type: 'MORE', value: 2 * activeQuality,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Perfect Strike quality' });
    }
    if (!effectiveSkillTypeSet.has('thorns')) {
      // The compact data cannot represent upstream's Thorns mod flag. Its
      // Scavenged Plating flat damage belongs exclusively to reflected Thorns.
      for (const name of ['PhysicalMin', 'PhysicalMax'] as const) {
        const thornsFlat = skillDb.calcStat(name, flags, kwFlags).sources.reduce((sum, mod) =>
          sum + (mod.type === 'BASE' && hasOffenceSource(mod, 'mech:poe2.scavenged_plating', 'Aura/Buff: Scavenged Plating') &&
            typeof mod.value === 'number' ? mod.value : 0), 0);
        if (thornsFlat !== 0) skillDb.addMod({ name, type: 'BASE', value: -thornsFlat,
          flags: 0, keywordFlags: 0, source: 'Scavenged Plating Thorns scope' });
      }
    }
    // A zero-effect curse is still a curse on the enemy (e.g. Liminal Coil).
    if (skillDb.more('CurseEffect') === 0) {
      const curses = new Set<string>();
      const curseNames = new Set<string>();
      for (const group of build.skills) {
        if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
        for (const gem of group.gems) {
          if (!gem.enabled) continue;
          const def = getGemById('poe2', gem.gemId);
          // CalcPerform counts populated curse slots, excluding marks and
          // curses whose effect is not implemented upstream (e.g. Repulsion).
          // An implemented curse with zero scaled magnitude still has a slot.
          if (def?.category === 'active' && def.tags.includes('curse') && !def.tags.includes('mark') &&
            (def.compiledMods ?? []).some((mod) => mod.target === 'enemy')) {
            curses.add(def.id);
            curseNames.add(def.name.en);
          }
        }
      }
      skillDb.setMultiplier('CurseOnEnemy', Math.min(curses.size,
        Math.max(1, 1 + skillDb.sum('BASE', ['AdditionalCurse', 'CurseLimit', 'EnemyCurseLimit']))));
      // Preserve the occupied slots above while removing their magnitudes.
      // Aura evaluation and the subsequent curse correction can otherwise
      // leave resistance penalties behind despite 100% less Curse Effect.
      for (const [, mods] of groupEnemyDb.entriesByPrefix('')) {
        for (let i = mods.length - 1; i >= 0; i--) {
          const source = mods[i]!.source;
          if (source.startsWith('PoE2 Curse Scaling (') || [...curseNames].some((name) =>
            source === `Aura/Buff: ${name}` || source.startsWith(`Aura/Buff: ${name} (`))) mods.splice(i, 1);
        }
      }
    }
  }

  // Populate dynamic skill stats & combat multipliers on skillDb for ModTag evaluation
  let { noSpaceSkill } = primeOffenceScaling({
    activeDef, skillDb, _defence, build,
    flags, kwFlags, groupEnemyDb, activeNameLower,
    effectiveSkillTypeSet, compatibleSupportNames, isAttack, activePowerCharges,
  });
  if (build.game === 'poe2') {
    skillDb.setStat('LifeUnreserved', _defence.lifeUnreserved);
    // PercentStat applies the current-life percentage and rounds up once, before
    // spell effectiveness. Accept raw points and SkillStatMap's pre-divided
    // fraction for Blood Nova without modifying shared gem data.
    for (const [name, mods] of skillDb.entriesByPrefix('Physical')) {
      if (name !== 'PhysicalMin' && name !== 'PhysicalMax') continue;
      for (const [i, mod] of mods.entries()) {
        if (mod.type === 'BASE' && typeof mod.value === 'number' && mod.value > 1 &&
          mod.tags?.some(tag => tag.type === 'PercentStat' && tag.stat === 'LifeUnreserved' &&
            tag.percentVar === 'CurrentLifePercentage')) {
          mods[i] = { ...mod, value: mod.value / 100 };
        }
      }
    }
    if (activeSkillData?.sandDiskSpawnInterval && activeSkillData.sandDiskHitInterval) {
      const baseDuration = Number(activeSkillData.duration ?? 0) +
        skillDb.sum('BASE', ['Duration', 'PrimaryDuration'], flags, kwFlags);
      const durationStats = ['Duration', 'PrimaryDuration'];
      const duration = baseDuration * (1 + skillDb.sum('INC', durationStats, flags, kwFlags) / 100) *
        skillDb.more(durationStats, flags, kwFlags);
      if (duration > 0) {
        activeSkillData.hitTimeOverride =
          Number(activeSkillData.sandDiskSpawnInterval) * Number(activeSkillData.sandDiskHitInterval) / duration;
      }
    }
  }
  const effFrenzyCharges = skillDb.getEvalContext().multipliers.FrenzyCharge ?? (build.config.useFrenzyCharges ? build.config.frenzyCharges : 0);
  if (effFrenzyCharges > 0) {
    skillDb.setMultiplier('FrenzyCharge', effFrenzyCharges);
    skillDb.setStat('FrenzyCharges', effFrenzyCharges);
    if (skillDb.getEvalContext().multipliers.RemovableFrenzyCharge === undefined) {
      skillDb.setMultiplier('RemovableFrenzyCharge',
        Math.max(0, effFrenzyCharges - skillDb.sum('BASE', ['MinFrenzyCharges', 'FrenzyChargesMin'])));
    }
  }
  const effEnduranceCharges = skillDb.getEvalContext().multipliers.EnduranceCharge ?? (build.config.useEnduranceCharges ? build.config.enduranceCharges : 0);
  if (effEnduranceCharges > 0) {
    skillDb.setMultiplier('EnduranceCharge', effEnduranceCharges);
    skillDb.setStat('EnduranceCharges', effEnduranceCharges);
    if (skillDb.getEvalContext().multipliers.RemovableEnduranceCharge === undefined) {
      skillDb.setMultiplier('RemovableEnduranceCharge',
        Math.max(0, effEnduranceCharges - skillDb.sum('BASE', ['MinEnduranceCharges', 'EnduranceChargesMin'])));
    }
  }
  if (build.game === 'poe2') {
    // TotalCharges is the evaluator fallback for upstream varList charge thresholds.
    skillDb.setMultiplier('TotalCharges', ['FrenzyCharge', 'PowerCharge', 'EnduranceCharge']
      .reduce((total, name) => total + (skillDb.getEvalContext().multipliers[name] ?? 0), 0));
    // Eviscerate preDamageFunc (upstream Data/Skills/act_str.lua:24731-24739)
    const eviscerateStrikes = skillDb.sum('BASE', 'EviscerateStrikes', flags, kwFlags);
    if (eviscerateStrikes > 0) {
      const ev = computePoe2EvisceratePreDamage(
        eviscerateStrikes,
        Number(activeSkillData?.flickersMoreSpeed ?? 0),
        Number(activeSkillData?.damagePerFlicker ?? 0),
      );
      if (activeSkillData) activeSkillData.averageBurstHits = ev.averageBurstHits;
      if (ev.averageMoreSpeedPct !== 0) {
        skillDb.addMod({
          name: 'Speed',
          type: 'MORE',
          value: ev.averageMoreSpeedPct,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Eviscerate Strikes',
        });
      }
      if (ev.averageMoreDamagePct !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: ev.averageMoreDamagePct,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Eviscerate damage per strike',
        });
      }
    }
  }
  const enemyChill = applyEnemyChill(build, skillDb, groupEnemyDb, flags, kwFlags);
  if (
    build.game === 'poe1' &&
    (build.config.enemyChilled || skillDb.getEvalContext().conditions.EnemyChilled) &&
    skillDb.getEvalContext().multipliers.EnemyChillEffect === undefined
  ) {
    skillDb.setMultiplier('EnemyChillEffect', 10);
  }
  const arcQualChains =
    build.game === 'poe1' &&
    activeNameLower === 'arc' &&
    !(activeDef.qualityCompiledMods && activeDef.qualityCompiledMods.length > 0)
      ? Math.trunc(Math.max(0, activeQuality) * 0.05)
      : 0;
  const rawExtraProj = Math.max(
    0,
    skillDb.sum('BASE', 'ProjectileCount', flags, kwFlags) +
      skillDb.sum('BASE', `ProjectileCount:${activeNameLower}`, flags, kwFlags) +
      (build.game === 'poe2' ? skillDb.sum('BASE', 'ExtraProjectileChance', flags, kwFlags) / 100 : 0),
  );
  const addProjAsChains = skillDb.flag('AdditionalProjectilesAddChainsInstead', flags, kwFlags);
  // PoE 1 3.28+ Pact Uptime (CalcOffence.lua:2923-2985: Pact of Beidat / Ghorr / K'Tash / Lycia)
  let pactBeidatExtraChains = 0;
  if (build.game === 'poe1' && !isAttack) {
    let activePactGem: { gem: GemInstance; def: GemDefinition } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (
          gd &&
          (gd.id === 'poe1_pactofbeidat' ||
            gd.id === 'poe1_pactofghorr' ||
            gd.id === 'poe1_pactofktash' ||
            gd.id === 'poe1_pactoflycia')
        ) {
          activePactGem = { gem: gm, def: gd };
          break;
        }
      }
      if (activePactGem) break;
    }
    if (activePactGem) {
      const { gem: pactGem, def: pactDef } = activePactGem;
      const spellSpdMult =
        Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', ModFlag.Spell, 0) / 100) *
        skillDb.more('Speed', ModFlag.Spell, 0);
      const mainSpdMult =
        Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
        skillDb.more('Speed', flags, kwFlags);
      const mainBaseCastTime = Math.max(0.05, activeDef.castTime ?? 0.75);
      const mainPrelimSpeed = mainSpdMult / mainBaseCastTime;
      const repeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
      const empoweredUseRate = Math.max(0.01, mainPrelimSpeed / repeats);
      const pactCastTime = (pactDef.castTime ?? 0.8) / spellSpdMult;
      const pactCdr =
        Math.max(
          0,
          skillDb.sum('INC', 'CooldownRecovery', 0, 0) +
            (pactDef.id === 'poe1_pactofktash' ? Math.floor(Math.max(0, pactGem.quality) * 0.5) : 0),
        );
      const pactCd = (pactDef.cooldown ?? (pactDef.id === 'poe1_pactofktash' ? 6 : 4)) / (1 + pactCdr / 100);
      const pactCount =
        pactDef.id === 'poe1_pactofbeidat'
          ? 6 + Math.floor(Math.max(0, pactGem.quality) * 0.1)
          : pactDef.id === 'poe1_pactofktash'
            ? 1
            : 3;
      const storedUses = 1;
      const uptime = Math.min(1, Math.max(0, ((pactCount / empoweredUseRate) / (pactCd + pactCastTime)) * storedUses));
      const pactMode = String(build.config.rawInputs?.pactMode ?? 'AVERAGE').toUpperCase();
      const effectMult = pactMode === 'MAX' ? 1 : uptime;
      if (pactDef.id === 'poe1_pactofbeidat' && activeNameLower.startsWith('arc')) {
        const sharedEffect = skillDb.calcStat('BeidatPactEffect');
        pactBeidatExtraChains = 4 * (sharedEffect.sources.length ? sharedEffect.base : effectMult);
      }
      if (pactDef.id === 'poe1_pactofghorr') {
        const fleshrendStacks = Number(build.config.rawInputs?.fleshrendStacks ?? 0);
        if (Number.isFinite(fleshrendStacks) && fleshrendStacks > 0) {
          groupEnemyDb.addMod({
            name: 'DamageTakenOverTime',
            type: 'INC',
            value: fleshrendStacks * 25,
            flags: 0,
            keywordFlags: 0,
            source: `Pact of Ghorr (${fleshrendStacks} Fleshrend)`,
          });
        }
      }
    }
  }
  const chainStats = build.game === 'poe2' && !(flags & ModFlag.Projectile)
    ? ['ChainCountMax', 'BeamChainCountMax'] : ['ChainCountMax'];
  const rawChainBase =
    skillDb.sum('BASE', chainStats, flags, kwFlags) +
    (build.game === 'poe2' ? skillDb.sum('BASE', 'ChainChance', flags, kwFlags) / 100 : 0) +
    arcQualChains +
    pactBeidatExtraChains +
    (addProjAsChains && !skillDb.flag('SingleProjectile', flags, kwFlags)
      ? Math.floor(rawExtraProj * skillDb.more('ProjectileCount', flags, kwFlags))
      : 0);
  const chainLimit = rawChainBase * skillDb.more(chainStats, flags, kwFlags);
  const chainMax = skillDb.flag(['CannotChain', 'NoAdditionalChains'], flags, kwFlags) ? 0 :
    Math.max(0, build.game === 'poe2' ? chainLimit : Math.floor(chainLimit));
  const configuredChain = build.game === 'poe1' ? Number(build.config.rawInputs?.skillChainCount) : NaN;
  const usedChains = Number.isFinite(configuredChain) ? configuredChain : skillDb.sum('BASE', 'ChainCount', flags, kwFlags);
  const skillChainsUsed = Math.max(0, Math.min(chainMax, usedChains));
  const chainRemaining = Math.max(0, chainMax - skillChainsUsed);
  skillDb.setStat('Chain', skillChainsUsed);
  if (build.game === 'poe2') {
    const stationary = Number(build.config.adhesiveGrenadesStationary ?? build.config.rawInputs?.adhesiveGrenadesStationary ?? 0);
    skillDb.setMultiplier('GrenadeStationarySeconds', Number.isFinite(stationary) ? Math.max(0, stationary) : 0);
  }
  skillDb.setStat('ChainMax', chainMax);
  skillDb.setMultiplier('ChainMax', chainMax);
  skillDb.setStat('ChainRemaining', chainRemaining);
  skillDb.setMultiplier('ChainRemaining', chainRemaining);
  const isProjectileForPierce = (flags & ModFlag.Projectile) !== 0;
  if (build.game === 'poe2') {
    const forkMax = isProjectileForPierce && !skillDb.flag('CannotFork', flags, kwFlags) &&
      skillDb.flag('ForkOnce', flags, kwFlags)
      ? Math.max(0, Math.min(skillDb.sum('BASE', 'ForkCountMax', flags, kwFlags),
        skillDb.flag('ForkTwice', flags, kwFlags) ? 2 : 1)) : 0;
    const forked = Math.max(0, Math.min(forkMax, skillDb.sum('BASE', 'ForkedCount', flags, kwFlags)));
    skillDb.setStat('ForkCountMax', forkMax);
    skillDb.setStat('ForkedCount', forked);
  }
  const maxPierceCount =
    !isProjectileForPierce || skillDb.flag('CannotPierce', flags, kwFlags)
      ? 0
      : skillDb.flag('PierceAllTargets', flags, kwFlags) || groupEnemyDb.flag('AlwaysPierceSelf')
        ? 100
        : Math.max(
            0,
            skillDb.sum('BASE', 'PierceCount', flags, kwFlags) +
              (build.game === 'poe2' ? skillDb.sum('BASE', 'PierceChance', flags, kwFlags) / 100 : 0),
          );
  // Setup resolves the config aliases, integer count and Effective gate exactly once.
  const configuredPiercedCount = (skillDb.getEvalContext().stats.PiercedCount ?? 0) +
    skillDb.sum('BASE', 'PiercedCount', flags, kwFlags);
  const effPiercedCount = Math.max(0, Math.min(maxPierceCount, configuredPiercedCount));
  skillDb.setStat('PiercedCount', effPiercedCount);
  skillDb.setMultiplier('PiercedCount', effPiercedCount);
  if (build.game === 'poe2' && activeDef.id === 'poe2_arc' && skillDb.flag('GemlingQuality')) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: Math.trunc(Math.max(0, activeQuality) * 0.15),
      flags: ModFlag.Projectile, keywordFlags: 0, source: 'Arc alternate quality',
      tags: [{ type: 'Multiplier', var: 'ChainRemaining' }] });
  }
  if (build.game === 'poe2' && activeDef.id === 'poe2_windserpentsfury' && skillDb.flag('GemlingQuality')) {
    // WindSerpentsFuryPlayer.altQualityStats grants 1% extra chaos damage per quality.
    skillDb.addMod({
      name: 'SkillDamageGainAsChaos',
      type: 'BASE',
      value: Math.trunc(Math.max(0, activeQuality)),
      flags: 0,
      keywordFlags: 0,
      source: "Wind Serpent's Fury alternate quality",
    });
  }
  const projCount = build.game === 'poe2' && activeSkillData?.fixedProjectileCount
    ? 1 + Number(activeSkillData.extraBaseProjectiles ?? 0)
    : addProjAsChains || skillDb.flag('NoAdditionalProjectiles', flags, kwFlags) ||
      skillDb.flag('SingleProjectile', flags, kwFlags)
      ? 1
      : Math.max(1, Math.floor((1 + rawExtraProj) * skillDb.more('ProjectileCount', flags, kwFlags)));
  skillDb.setStat('ProjectileCount', projCount);
  skillDb.setMultiplier('ProjectileCount', projCount);
  if (build.game === 'poe2') {
    const stagesPerProjectile = skillDb.sum('BASE', 'MaxStagesPerAdditionalProjectile', flags, kwFlags);
    if (stagesPerProjectile !== 0) {
      // Crushing Earth and Worldcutter suppress the extra projectiles themselves,
      // but convert the unrounded bonus into stages before that restriction.
      const additionalProjectiles = (1 + rawExtraProj) * skillDb.more('ProjectileCount', flags, kwFlags) - 1;
      const name = `Multiplier:${noSpaceSkill}MaxStages`;
      skillDb.addMod({ name, type: 'BASE', value: Math.floor(additionalProjectiles * stagesPerProjectile),
        flags: 0, keywordFlags: 0, source: 'Additional Projectiles' });
      skillDb.setMultiplier(`${noSpaceSkill}MaxStages`, skillDb.sum('BASE', name, flags, kwFlags));
    }
  }

  // Kinetic Fusillade Part 1 sequential projectile MORE damage (must apply BEFORE Step E hit damage!)
  if (
    (activeNameLower === 'kinetic fusillade' || activeNameLower === 'kinetic fusillade of detonation') &&
    (resolvedPartStats?.partIndex ?? 1) === 1
  ) {
    const rawMorePerProj =
      typeof activeSkillData?.damagePerProjectile === 'number' ? activeSkillData.damagePerProjectile : 0;
    // PoB1 `act_int.lua:11220`: Kinetic Fusillade scales base `3..9%` by gem level (`floor(3 + (lv-1)*0.25 + 0.5)`) + `0.2%` per 1% quality
    const morePerProj =
      activeNameLower === 'kinetic fusillade'
        ? Math.floor(3 + Math.max(0, Math.min(40, activeLevel) - 1) * 0.25 + 0.5) +
          Math.trunc(Math.max(0, activeQuality) * 0.2)
        : rawMorePerProj;
    if (morePerProj !== 0 && projCount > 1) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: (morePerProj * (projCount - 1)) / 2,
        flags: 0,
        keywordFlags: 0,
        source: `Skill: ${activeDef.name.en}`,
      });
    }
  }

  // PoE 2 1.0 Fist Of Kalguur support: Runically Boosted Slams gain 20% Damage as Extra Physical
  if (
    build.game === 'poe2' &&
    compatibleSupportNames.has('fist of kalguur') &&
    build.config.rawInputs?.conditionRunicallyBoosted !== false &&
    effectiveSkillTypeSet.has('slam') &&
    !effectiveSkillTypeSet.has('channel')
  ) {
    skillDb.addMod({
      name: 'Condition:RunicallyBoosted',
      type: 'FLAG',
      value: true,
      flags: 0,
      keywordFlags: 0,
      source: 'Support: Fist Of Kalguur',
    });
    skillDb.addMod({
      name: 'DamageGainAsPhysical',
      type: 'BASE',
      value: 20,
      flags: 0,
      keywordFlags: 0,
      source: 'Support: Fist Of Kalguur',
    });
  }

  // Sync skill-injected `Multiplier:*` BASE mods and `Condition:*` FLAG mods into skillDb's eval context
  // (e.g. Blade Vortex `Multiplier:BladeVortexBlade`, `Condition:HaveBladeVortex`, brand/stage part multipliers)
  for (const [mKey] of skillDb.entriesByPrefix('Multiplier:')) {
    const varName = mKey.slice('Multiplier:'.length);
    if (!varName || varName.endsWith('MaxStages')) continue;
    const mVal = skillDb.sum('BASE', mKey, flags, kwFlags);
    if (mVal !== 0) {
      skillDb.setMultiplier(varName, mVal);
    }
  }
  const isPoe2WarcryMaxHit =
    build.game === 'poe2' && String(build.config.rawInputs?.warcryMode ?? 'AVERAGE').toUpperCase() === 'MAX';
  const hasPoe2MaxBoostedFlag =
    build.game === 'poe2' &&
    (skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) ||
      skillDb.flag('MaxEmpoweredUptimeRatio', flags, kwFlags));
  const hasPoe2MaxVampiricFlag =
    build.game === 'poe2' && skillDb.flag('MaxVampiricBoostUptime', flags, kwFlags);
  const rawCfgInputs = build.config.rawInputs;
  const isDeferredPeriodicBoostCond = (condName: string): boolean => {
    if (build.game !== 'poe2' || isPoe2WarcryMaxHit) return false;
    if (condName === 'AncestrallyBoosted') {
      return (
        !hasPoe2MaxBoostedFlag &&
        rawCfgInputs?.conditionAncestrallyBoosted !== true &&
        (skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags) > 0 ||
          skillDb.sum('BASE', 'AncestralCallCooldown', flags, kwFlags) > 0 ||
          skillDb.flag('AncestralEmpowerment', flags, kwFlags))
      );
    }
    if (condName === 'VampiricallyBoosted') {
      return (
        !hasPoe2MaxBoostedFlag &&
        !hasPoe2MaxVampiricFlag &&
        rawCfgInputs?.conditionVampiricallyBoosted !== true &&
        skillDb.sum('BASE', 'VampiricBoostCooldown', flags, kwFlags) > 0
      );
    }
    if (condName === 'HolyflameBoosted') {
      return (
        !hasPoe2MaxBoostedFlag &&
        rawCfgInputs?.conditionHolyflameBoosted !== true &&
        skillDb.sum('BASE', 'HolyflameBoostCooldown', flags, kwFlags) > 0
      );
    }
    return false;
  };
  for (const [cKey] of skillDb.entriesByPrefix('Condition:')) {
    const condName = cKey.slice('Condition:'.length);
    if (!condName || isDeferredPeriodicBoostCond(condName)) continue;
    if (skillDb.flag(cKey, flags, kwFlags)) {
      skillDb.setCondition(condName, true);
    }
  }
  // PoE 2 1.0 core rule: all Boosted skills (Ancestral, Vampiric, Holyflame, Lunaris, Runic)
  // count as Boosted -> Empowered -> EmpoweredAttack (for Attacks), and Empowered FLAG (Mana Tempest / Unleash) syncs in.
  if (build.game === 'poe2') {
    if (skillDb.flag('Empowered', flags, kwFlags)) {
      skillDb.setCondition('Empowered', true);
    }
    const conds = skillDb.getEvalContext().conditions;
    const isAnyBoosted = Boolean(
      conds.Boosted ||
      (!isDeferredPeriodicBoostCond('AncestrallyBoosted') && conds.AncestrallyBoosted) ||
      (!isDeferredPeriodicBoostCond('VampiricallyBoosted') && conds.VampiricallyBoosted) ||
      (!isDeferredPeriodicBoostCond('HolyflameBoosted') && conds.HolyflameBoosted) ||
      conds.LunarisBoosted ||
      conds.RunicallyBoosted,
    );
    if (isAnyBoosted) {
      skillDb.setCondition('Boosted', true);
      skillDb.setCondition('Empowered', true);
    }
    if ((skillDb.getEvalContext().conditions.Empowered || skillDb.flag('Empowered', flags, kwFlags)) && isAttack) {
      skillDb.setCondition('EmpoweredAttack', true);
    }
    // Second pass: sync derived Condition:* mods gated on Boosted / Empowered / EmpoweredAttack
    // (e.g. For Battle Condition:Onslaught / Condition:CanGainOnslaught, For Honour Condition:CanGainGlory)
    for (const [cKey] of skillDb.entriesByPrefix('Condition:')) {
      const condName = cKey.slice('Condition:'.length);
      if (!condName || isDeferredPeriodicBoostCond(condName) || skillDb.getEvalContext().conditions[condName]) continue;
      if (skillDb.flag(cKey, flags, kwFlags)) {
        skillDb.setCondition(condName, true);
      }
    }
    if (
      skillDb.getEvalContext().conditions.Onslaught &&
      !skillDb.calcStat('Speed', flags, kwFlags).sources.some((s) => /onslaught|thrillsteel/i.test(s.source))
    ) {
      const onslaughtEffInc = skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf'], flags, kwFlags);
      const onslaughtVal = Math.floor(20 * Math.max(0, 1 + onslaughtEffInc / 100) + 1e-9);
      if (onslaughtVal > 0) {
        skillDb.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Attack, keywordFlags: 0, source: 'Onslaught' });
        skillDb.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Spell, keywordFlags: 0, source: 'Onslaught' });
      }
    }
  }

  const linkedSnipe = build.game === 'poe1' && activeDef.id !== 'poe1_snipe'
    ? activeCandidates.find((candidate) => candidate.def.id === 'poe1_snipe') : undefined;
  let linkedSnipeStages = 0;
  const snipeSupport = build.game === 'poe1' && skillDb.flag('TriggeredBySnipe', flags, kwFlags);
  if (linkedSnipe || snipeSupport) {
    let maxStages = 6;
    let linkedMods: readonly CompiledGemMod[] = [];
    if (linkedSnipe) {
      const bonuses = resolveGemBonuses(linkedSnipe.def, baseBuses.playerDb, socketedRules);
      const quality = linkedSnipe.inst.quality + bonuses.qualityBonus +
        consumeMatchingSocketBonus(linkedSnipe.def, linkedSnipe.inst.instanceId).qualBonus;
      const level = linkedSnipe.inst.level + bonuses.levelBonus;
      linkedMods = resolveGemLevelEntry(linkedSnipe.def, level)?.compiledMods ?? linkedSnipe.def.compiledMods ?? [];
      maxStages = Number(linkedMods.find(mod => mod.name === 'Multiplier:SnipeStagesMax')?.value ?? 6) +
        Math.floor(quality * 0.05);
    }
    const configured = Number(build.config.rawInputs?.configSnipeStages ?? build.config.rawInputs?.snipeStages ??
      skillDb.getEvalContext().multipliers.SnipeStage ?? maxStages);
    linkedSnipeStages = Number.isFinite(configured) ? Math.max(1, Math.min(maxStages, Math.round(configured))) : maxStages;
    // The granted support already supplies the less-damage penalty. Only
    // legacy gems without that support need the direct Snipe modifiers.
    if (!snipeSupport) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: -40, flags: 0,
        keywordFlags: 0, source: 'Channelled Snipe Support' });
    }
    for (const [stat, damageFlags] of [['snipeHitMulti', ModFlag.Hit], ['snipeAilmentMulti', ModFlag.Ailment]] as const) {
      const perStage = snipeSupport ? skillDb.sum('BASE', stat, flags, kwFlags)
        : Number(linkedMods.find(mod => mod.name === stat)?.value ?? 0);
      if (perStage > 0) skillDb.addMod({
        name: 'Damage', type: 'MORE', value: perStage * linkedSnipeStages,
        flags: damageFlags, keywordFlags: 0, source: `Snipe (${linkedSnipeStages} stages)`,
      });
    }
  }

  if (build.game === 'poe1') {
    // Configured mana expenditure is additive with expenditure from guard skills.
    const spentContext = skillDb.getEvalContext();
    const configuredManaSpent = spentContext.stats.ManaSpentRecently ?? 0;
    if (configuredManaSpent > 0) {
      skillDb.setMultiplier('ManaSpentRecently', configuredManaSpent +
        (spentContext.multipliers.ManaSpentRecently ?? 0));
    }
  }

  if (build.game === 'poe1' && effectiveSkillTypeSet.has('brand') &&
      skillDb.getEvalContext().multipliers.BrandsAttachedToEnemy === undefined) {
    const attached = Math.max(1, skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags));
    skillDb.setMultiplier('BrandsAttachedToEnemy', attached);
    groupEnemyDb.setMultiplier('BrandsAttachedToEnemy', attached);
  }

  if (build.game === 'poe1') {
    // Bonechill includes generic non-damaging ailment effect as well as chill effect.
    const genericChillEffect = skillDb.sum('INC', 'NonDamagingAilmentEffect');
    const configuredChill = Number(build.config.rawInputs?.conditionEnemyChilledEffect ?? 0) ||
      (!isAttack && (build.config.enemyChilled || build.config.rawInputs?.conditionEnemyChilled === true) ? 30 : 0);
    if (genericChillEffect !== 0 || configuredChill > 0) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('ColdDamageTaken')) {
        for (let index = 0; index < mods.length; index++) {
          const mod = mods[index]!;
          if (hasOffenceSource(mod, 'mech:poe1.bonechill', 'Support: Bonechill') && mod.type === 'INC' && typeof mod.value === 'number') {
            mods[index] = { ...mod, value: Math.min(30, Math.max(configuredChill, mod.value + Math.floor(genericChillEffect / 10))) };
          }
        }
      }
    }
  }

  if (build.game === 'poe1') {
    const manaToShockPct = skillDb.sum('BASE', 'ManaIncAppliesToShockEffectPct');
    if (manaToShockPct > 0) {
      // Upstream applies signed Mana increases and reductions to EnemyShockEffect.
      const convertedInc = Math.floor(skillDb.sum('INC', 'Mana') * (manaToShockPct / 100));
      skillDb.addMod({ name: 'EnemyShockEffect', type: 'INC', value: convertedInc, flags: 0, keywordFlags: 0,
        source: 'Lightning Mastery: Maximum Mana applies to Shock Effect' });
    }
    const shockCap = skillDb.override('ShockMax') ?? 50 + Math.max(0, skillDb.sum('BASE', ['ShockMax', 'MaximumShock', 'ShockMaxEffect']));
    const currentShock = skillDb.getEvalContext().multipliers.EnemyShockEffect ?? 0;
    const configuredShock = build.config.enemyShocked ? build.config.shockValue : 0;
    const minimumShock = skillDb.sum('BASE', 'ShockMinimum');
    const shockOverride = strongestShockOverride(skillDb, groupEnemyDb);
    const shockStacks = Math.max(1, Number(build.config.rawInputs?.ShockStacks ?? 1));
    const recalculatesMinimum = manaToShockPct > 0 && minimumShock > 0;
    let skillShock = build.config.enemyShocked ? Math.min(shockCap, Math.max(currentShock, configuredShock)) : currentShock;
    if (recalculatesMinimum) {
      const shockStats = ['ShockEffect', 'EnemyShockEffect', 'NonDamagingAilmentEffect'];
      const shockEffect = Math.max(0, 1 + skillDb.sum('INC', shockStats) / 100) * skillDb.more(shockStats);
      const scaledMinimum = Math.floor(minimumShock * shockEffect + 1e-9);
      skillShock = Math.min(shockStacks > 1 ? 100 : shockCap,
        Math.max(configuredShock, shockOverride, scaledMinimum) * shockStacks);
    }
    if (skillShock > currentShock || (recalculatesMinimum && skillShock < currentShock)) {
      if (build.config.enemyShocked || shockOverride > 0) {
        groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: skillShock - currentShock,
          flags: 0, keywordFlags: 0, source: recalculatesMinimum ? 'Lightning Mastery: Shock Effect' : 'Skill maximum shock effect' });
      }
      groupEnemyDb.setMultiplier('ShockEffect', skillShock);
      skillDb.setMultiplier('EnemyShockEffect', skillShock);
      skillDb.setMultiplier('ShockEffect', skillShock / 5);
    }
  }
  skillDb.setStat('EnemyShockEffect', skillDb.getEvalContext().multipliers.EnemyShockEffect ?? 0);

  if (build.game === 'poe1') {
    for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
      const item = build.items[build.equipped[slot] ?? ''];
      const unlinked = item?.sockets?.trim().split(/\s+/).filter(group => /^[RGBWA]$/i.test(group)).length ?? 0;
      skillDb.setMultiplier(`UnlinkedSocketIn${slot}`, unlinked);
    }
  }

  // Stage multipliers for Channelling & Brand stage skills (CalcPerform.lua:2375-2392)
  const rawStage = build.game === 'poe2' ? Number(build.config.rawInputs?.[`multiplier${noSpaceSkill}Stage`]) : NaN;
  const xmlExplicitStages = chosenActiveInst?.stageCount ?? mainGroup.stageCount ??
    (Number.isFinite(rawStage) ? rawStage : undefined);
  const blightBaseMaxStages = Math.round(skillDb.sum('BASE', 'BlightBaseMaxStages', flags, kwFlags));
  const isBlightVariant =
    activeNameLower === 'blight' ||
    activeNameLower === 'blight of contagion' ||
    activeNameLower === 'blight of atrophy';
  let declaredMaxStages = Math.round(
    (build.game === 'poe1'
      ? skillDb.sum('BASE', [...skillDb.entriesByPrefix('Multiplier:')].find(([key]) => key.toLowerCase() === `multiplier:${noSpaceSkill}maxstages`.toLowerCase())?.[0] ?? `Multiplier:${noSpaceSkill}MaxStages`)
      : skillDb.sum('BASE', `Multiplier:${noSpaceSkill}MaxStages`, flags, kwFlags)) ||
      (activeNameLower === 'scorching ray' || activeNameLower === 'scorching ray of immolation' ? 8 : 0) ||
      (activeNameLower === 'vaal flameblast' ? 15 : 0) ||
      (activeNameLower === 'bonestorm' ? 20 : 0),
  );
  if (isBlightVariant && (resolvedPartStats?.partIndex ?? 1) === 2) {
    const baseDur =
      typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.5;
    const estCastRate =
      (1 / (activeDef.castTime ?? 0.25)) *
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const estDur =
      baseDur *
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    const maxCap = blightBaseMaxStages > 0 ? blightBaseMaxStages : activeNameLower === 'blight' ? 20 : 6;
    const sustAfterFirst = Math.max(0, Math.min(Math.floor(estCastRate * estDur) - 1, maxCap - 1));
    declaredMaxStages = sustAfterFirst + 1;
    const lcOfSkill = noSpaceSkill.replace(/Of/g, 'of');
    skillDb.setMultiplier(`${noSpaceSkill}Stage`, declaredMaxStages);
    skillDb.setMultiplier(`${noSpaceSkill}StageAfterFirst`, sustAfterFirst);
    skillDb.setMultiplier(`${lcOfSkill}Stage`, declaredMaxStages);
    skillDb.setMultiplier(`${lcOfSkill}StageAfterFirst`, sustAfterFirst);
  } else if (declaredMaxStages > 0 || isBlightVariant) {
    const effMaxCap =
      declaredMaxStages > 0
        ? declaredMaxStages
        : blightBaseMaxStages > 0
          ? blightBaseMaxStages
          : activeNameLower === 'blight'
            ? 20
            : 6;
    let effStages =
      xmlExplicitStages !== undefined
        ? Math.max(1, Math.min(effMaxCap, xmlExplicitStages))
        : build.game === 'poe2' &&
            (activeNameLower === 'supercharged slam' || activeNameLower === 'bonestorm' ||
              activeNameLower === 'flameblast' ||
              activeNameLower === 'crushing earth' ||
              activeNameLower === 'worldcutter')
          ? 1
          : effMaxCap;
    if (activeNameLower === 'penance brand of dissipation' && xmlExplicitStages === undefined) {
      effStages = Math.min(20, effMaxCap);
    }
    if (build.game === 'poe2' && ['poe2_detonatingarrow', 'poe2_flameblast'].includes(activeDef.id) && activeSkillData) {
      if (activeDef.id === 'poe2_detonatingarrow' && resolvedPartStats?.partIndex === 2) effStages = effMaxCap;
      activeSkillData.hitTimeMultiplier = effStages;
      activeSkillData.channelTimeMultiplier = effStages;
    }
    const afterFirst = Math.max(0, effStages - 1);
    const lcOfSkill = noSpaceSkill.replace(/Of/g, 'of');
    skillDb.setMultiplier(`${noSpaceSkill}Stage`, effStages);
    skillDb.setMultiplier(`${noSpaceSkill}StageAfterFirst`, afterFirst);
    skillDb.setMultiplier(`${lcOfSkill}Stage`, effStages);
    skillDb.setMultiplier(`${lcOfSkill}StageAfterFirst`, afterFirst);
  }
  // Bane / Bane of Condemnation: `Multiplier:CurseApplied` = count of enabled linked Curse gems
  if (build.game === 'poe1' && (activeNameLower === 'bane' || activeNameLower === 'bane of condemnation')) {
    let linkedCurses = 0;
    for (const gm of mainGroup.gems) {
      if (!gm.enabled || gm === chosenActiveInst) continue;
      const gd = getGemById('poe1', gm.gemId);
      if (gd && gd.tags.some((t) => t.toLowerCase() === 'curse' || t.toLowerCase() === 'hex')) {
        linkedCurses++;
      }
    }
    if (linkedCurses > 0) {
      skillDb.setMultiplier('CurseApplied', linkedCurses);
    }
  }
  // Elemental Hit: 10% more Damage per Elemental Ailment on Enemy (only when not already provided by compiledMods)
  if (build.game === 'poe1' && activeNameLower.startsWith('elemental hit')) {
    const conds = skillDb.getEvalContext().conditions;
    const eConds = groupEnemyDb.getEvalContext().conditions;
    let eleAilments = 0;
    for (const [pKey, eKey] of [
      ['EnemyIgnited', 'Ignited'],
      ['EnemyChilled', 'Chilled'],
      ['EnemyFrozen', 'Frozen'],
      ['EnemyShocked', 'Shocked'],
      ['EnemyScorched', 'Scorched'],
      ['EnemyBrittle', 'Brittle'],
      ['EnemySapped', 'Sapped'],
    ] as const) {
      if (conds[pKey] || eConds[eKey]) eleAilments++;
    }
    if (eleAilments > 0) {
      skillDb.setMultiplier('ElementalHitAilmentOnEnemy', eleAilments);
      const damageEntry = skillDb.entriesByPrefix('Damage').find(([k]) => k === 'Damage');
      const alreadyHasEhCmod = Boolean(
        damageEntry &&
          damageEntry[1].some(
            (m) =>
              m.type === 'MORE' &&
              m.tags?.some((t) => t.type === 'Multiplier' && t.var === 'ElementalHitAilmentOnEnemy'),
          ),
      );
      if (!alreadyHasEhCmod) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: eleAilments * 10,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: `Elemental Hit (${eleAilments} Elemental Ailments)`,
        });
      }
    }
  }

  // Wintertide Brand Part 1 (Average Damage) & Part 2 (Manual Stages) stage multiplier (PoB1 act_int.lua:21275)
  if (activeNameLower === 'wintertide brand') {
    const wbMaxStages = Math.max(1, Math.round(skillDb.sum('BASE', 'Multiplier:WintertideBrandMaxStages') || 20));
    const wbDmgPerStage = skillDb.sum('BASE', 'Multiplier:WintertideBrandDamagePerStage') || 20;
    const wbPartIdx = resolvedPartStats?.partIndex ?? 1;
    if (wbPartIdx === 1) {
      const repFreq =
        typeof activeSkillData?.repeatFrequency === 'number' && activeSkillData.repeatFrequency > 0
          ? activeSkillData.repeatFrequency
          : 0.25;
      const actRate =
        (1 + skillDb.sum('INC', ['Speed', 'BrandActivationFrequency'], flags, kwFlags) / 100) *
        skillDb.more('BrandActivationFrequency', flags, kwFlags);
      const hitInterval = repFreq / Math.max(0.05, actRate);
      const baseDur =
        typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
          ? activeSkillData.duration
          : 3.0;
      const durMult =
        Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const effDur = baseDur * durMult;
      const reachedStages = Math.min(Math.floor(effDur / Math.max(0.01, hitInterval)), wbMaxStages);
      const timeToMax = reachedStages * hitInterval;
      const timeAtMax = Math.max(0, effDur - timeToMax);
      const avgStages =
        effDur > 0
          ? ((reachedStages * (reachedStages - 1) * 0.5) * hitInterval + reachedStages * timeAtMax) / effDur
          : reachedStages;
      const avgDmgMult = avgStages * wbDmgPerStage;
      const endBase = typeof activeSkillData?.durationTertiary === 'number' ? activeSkillData.durationTertiary : 1.0;
      const endDur = endBase * durMult;
      const endUptime = effDur > 0 ? Math.min(1, endDur / effDur) : 0;
      const attachedLimit = Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)));
      const endDmgMult = reachedStages * wbDmgPerStage;
      const wbTotalMore = attachedLimit * (100 + avgDmgMult) + endUptime * (100 + endDmgMult) - 100;
      if (wbTotalMore !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: wbTotalMore,
          flags: ModFlag.Dot,
          keywordFlags: 0,
          source: 'Wintertide Brand Average Multiplier',
        });
      }
    } else if (wbPartIdx === 2 && wbDmgPerStage > 20) {
      // Part 2 cmods already apply base 20% MORE per stage; apply only the quality delta (+0.25%/Q per stage)
      const manualStages = Math.min(wbMaxStages, Math.max(0, xmlExplicitStages ?? wbMaxStages));
      if (manualStages > 0) {
        const baseMult = 100 + manualStages * 20;
        const qualMult = 100 + manualStages * wbDmgPerStage;
        const qualDeltaMore = (qualMult / baseMult - 1) * 100;
        if (qualDeltaMore > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: qualDeltaMore,
            flags: ModFlag.Dot,
            keywordFlags: 0,
            source: `Wintertide Brand Quality (${manualStages} Stages)`,
          });
        }
      }
    }
  }

  // Blood Sacrament (Relic of the Pact): ChannelledLifeReservedPerStage (PoB1 other.lua:669-688)
  if (activeNameLower === 'blood sacrament' && _defence.life > 1) {
    // The legacy parser names generic efficiency ManaReservationEfficiency.
    // Resolve the generic text separately here so mana-only efficiency cannot affect life reservation.
    const reservationTree = getTreeForGame('poe1', build.tree.treeVersion);
    const genericLines = build.config.customMods.split(/\r?\n/);
    const activeItemIds = new Set([...Object.values(build.equipped), ...Object.values(build.tree.socketedJewels ?? {})]);
    for (const id of activeItemIds) {
      const item = build.items[id];
      if (item) genericLines.push(...item.implicits, ...item.explicits);
    }
    for (const id of build.tree.allocatedNodeIds) {
      const node = reservationTree.nodes[id];
      if (!node) continue;
      const override = build.tree.nodeOverrides?.[id];
      genericLines.push(...(override?.stats ?? node.stats));
      if (!override) genericLines.push(...(node.masteryEffects?.find(effect =>
        effect.id === Number(build.tree.masteryEffects?.[id]))?.stats ?? []));
    }
    const genericEfficiency = genericLines.reduce((sum, line) => {
      const match = line.replace(/\{[^}]*\}/g, '').trim()
        .match(/^(\d+)% (increased|reduced) Reservation Efficiency of Skills$/i);
      return sum + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
    }, 0);
    const efficiency = genericEfficiency + skillDb.sum('INC', 'LifeReservationEfficiency', flags, kwFlags);
    const reservedMore = skillDb.more(['LifeReserved', 'Reserved'], flags, kwFlags);
    const reservedInc = skillDb.sum('INC', ['LifeReserved', 'Reserved'], flags, kwFlags);
    const percentPerStage = Math.round(200 * poe1SupportCostMultiplier *
      (1 + reservedInc / 100) * reservedMore / Math.max(0.001, 1 + efficiency / 100)) / 100;
    const reservedPercent = percentPerStage * (xmlExplicitStages ?? declaredMaxStages);
    const canRelease = reservedPercent < 100;
    skillDb.setMultiplier('ChannelledLifeReservedPercentPerStage', canRelease ? reservedPercent : 0);
    skillDb.setMultiplier('ChannelledLifeReservedPerStage',
      canRelease ? Math.floor(_defence.life * reservedPercent / 1000) : 0);
  }

  // Boneshatter / Complex Trauma sustainable TraumaStacks (CalcOffence.lua:2890-2928)
  if (build.game === 'poe1' && skillDb.flag('HasTrauma', flags, kwFlags)) {
    const explicitTrauma = Number(build.config.rawInputs?.traumaStacks ?? build.config.rawInputs?.multiplierTraumaStacks ?? 0);
    let traumaStacks = explicitTrauma > 0 ? Math.round(explicitTrauma) : 0;
    if (traumaStacks <= 0) {
      const baseTraumaDur = Math.max(1, skillDb.sum('BASE', 'TraumaDuration', flags, kwFlags) || 6);
      const durMult =
        Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const effTraumaDur = baseTraumaDur * durMult;
      const wAps = weaponStats?.attacksPerSecond ?? 1.2;
      const atkSpdMult =
        (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
        activeDef.attackSpeedMultiplier ??
        (typeof activeSkillData?.attackSpeedMultiplier === 'number'
          ? Math.max(0.05, 1 + activeSkillData.attackSpeedMultiplier / 100)
          : 1);
      const actionSpeed = calcActionSpeedMod(skillDb, build.game, flags, kwFlags);
      const speedPerTrauma = skillDb.sum('INC', 'SpeedPerTrauma', flags, kwFlags);
      const speedInc = skillDb.sum('INC', 'Speed', flags, kwFlags);
      const rateBeforeInc =
        wAps *
        atkSpdMult *
        skillDb.more('Speed', flags, kwFlags) * actionSpeed;
      const repeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
      const traumaPerAttack = 1 + Math.min(skillDb.sum('BASE', 'ExtraTrauma', flags, kwFlags), 100) / 100;
      const accuracy = Math.max(1, skillDb.calcStat('Accuracy', flags, kwFlags).total * skillDb.more('AccuracyVsEnemy', flags, kwFlags));
      const enemyEvasion = Math.max(1, (build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion')) *
        Math.max(0.1, 1 + groupEnemyDb.sum('INC', 'Evasion') / 100) * groupEnemyDb.more('Evasion') *
        (build.config.enemyBlinded || skillDb.getEvalContext().conditions.EnemyBlinded || groupEnemyDb.getEvalContext().conditions.Blinded
          ? Math.max(
              0.1,
              1 -
                0.2 *
                  Math.max(
                    0,
                    1 +
                      (groupEnemyDb.sum('INC', ['BlindEffect', 'BuffEffectOnSelf']) +
                        skillDb.sum('INC', ['BlindEffect', 'EnemyBlindEffect'], flags, kwFlags)) /
                        100,
                  ),
            )
          : 1));
      const hitChance = skillDb.flag('HitsCantBeEvaded', flags, kwFlags) || skillDb.flag('CannotBeEvaded', flags, kwFlags) || activeSkillData?.cannotBeEvaded
        ? 1 : Math.min(100, Math.max(5, Math.round(125 * accuracy / (accuracy + Math.pow(enemyEvasion / 5, 0.9))) *
          Math.max(0, 1 + skillDb.sum('INC', 'HitChance', flags, kwFlags) / 100) * skillDb.more('HitChance', flags, kwFlags))) / 100;
      const traumaRate = traumaPerAttack * hitChance * rateBeforeInc / repeats;
      // Solve the feedback from attack speed per Trauma; upstream retains the
      // fractional sustainable count and floors only when a modifier asks for it.
      traumaStacks = traumaRate * Math.max(0.05, 1 + speedInc / 100) /
        (1 / effTraumaDur - traumaRate * speedPerTrauma / 100);
      if (traumaStacks < 0 || rateBeforeInc * (1 + (speedInc + speedPerTrauma * traumaStacks) / 100) > repeats / 0.033) {
        traumaStacks = traumaPerAttack * hitChance * effTraumaDur / 0.033;
      }
      // The skill's Multiplier tag enforces TraumaStacksMax. The hit that
      // reaches the cap still receives its damage bonus before stacks clear.
    }
    skillDb.setMultiplier('TraumaStacks', traumaStacks);
    skillDb.setMultiplier('SustainableTraumaStacks', traumaStacks);
  }

  // Nightblade Elusive Crit Multiplier scaling (PoB1 CalcPerform.lua:828-855 & CalcOffence.lua:558-562)
  if (
    build.game === 'poe1' &&
    skillDb.flag('SupportedByNightblade') &&
    (Boolean(build.config.rawInputs?.buffElusive) || skillDb.flag('Condition:CanBeElusive'))
  ) {
    skillDb.setCondition('Elusive', true);
    const nbBase = skillDb.sum('BASE', 'NightbladeElusiveCritMultiplier', flags, kwFlags);
    if (nbBase > 0) {
      const overrideElusive =
        typeof build.config.rawInputs?.overrideBuffElusive === 'number'
          ? build.config.rawInputs.overrideBuffElusive
          : typeof build.config.rawInputs?.overrideElusive === 'number'
            ? build.config.rawInputs.overrideElusive
            : undefined;
      const maxSkillElusiveInc = Math.max(0, skillDb.max('ElusiveEffect', flags, kwFlags) ?? 40);
      const elusiveInc =
        skillDb.sum(
          'INC',
          ['ElusiveEffect', 'NightbladeElusiveEffect', 'NightbladeSupportedElusiveEffect', 'BuffEffectOnSelf', 'BuffEffect'],
          flags,
          kwFlags,
        ) + maxSkillElusiveInc;
      const elusiveMore = skillDb.more(['ElusiveEffect', 'BuffEffectOnSelf'], flags, kwFlags);
      const peakElusivePct = Math.max(0, (100 + elusiveInc) * elusiveMore);
      const avgElusivePct =
        overrideElusive !== undefined ? Math.min(overrideElusive, peakElusivePct) : peakElusivePct * 0.5;
      const nbCritBonus = Math.floor((nbBase * Math.max(0, avgElusivePct)) / 100 + 1e-9);
      if (nbCritBonus > 0) {
        skillDb.addMod({
          name: 'CritMultiplier',
          type: 'BASE',
          value: nbCritBonus,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Nightblade (Elusive)',
        });
      }
    }
  }

  // Cruelty default DoT multiplier when linked (40% max Cruelty unless overridden)
  if (skillDb.flag('Cruelty') && skillDb.getEvalContext().multipliers.Cruelty === undefined) {
    skillDb.setMultiplier('Cruelty', 40);
  }
  // Linking Lifetap converts the cost; its damage buff is configured separately.
  if (compatibleSupportNames.has('lifetap')) {
    skillDb.setCondition('Lifetap', build.game !== 'poe1' || Boolean(
      build.config.rawInputs?.buffLifetap === true ||
      skillDb.getEvalContext().conditions.Lifetap ||
      skillDb.flag('Condition:Lifetap'),
    ));
  }
  if (build.game === 'poe1' && skillDb.flag('CostLifeInsteadOfMana', flags, kwFlags)) {
    skillDb.addMod({ name: 'HybridManaAndLifeCost_Life', type: 'BASE', value: 100,
      flags: 0, keywordFlags: 0, source: 'Life Cost Conversion' });
  }
  if (compatibleSupportNames.has('inspiration') || compatibleSupportNames.has('awakened inspiration')) {
    const maxInsp = Math.max(5, 5 + skillDb.sum('BASE', 'InspirationMaxCharges', flags, kwFlags));
    skillDb.setMultiplier('InspirationCharge', maxInsp);
  }
  if (compatibleSupportNames.has('trinity') || compatibleSupportNames.has('awakened trinity')) {
    if (
      build.config.rawInputs?.configResonanceCount === undefined &&
      skillDb.getEvalContext().multipliers.ResonanceCount === undefined
    ) {
      const resVal = build.game === 'poe2' ? 0 : 50;
      skillDb.setMultiplier('ResonanceCount', resVal);
      skillDb.setStat('ResonanceCount', resVal);
    }
  }
  if (build.game === 'poe1' && compatibleSupportNames.has('unholy trinity')) {
    if (
      build.config.rawInputs?.configUnholyResonanceCount === undefined &&
      skillDb.getEvalContext().multipliers.UnholyResonanceCount === undefined
    ) {
      skillDb.setMultiplier('UnholyResonanceCount', 0);
      skillDb.setStat('UnholyResonanceCount', 0);
    }
  }
  skillDb.setCondition('MeleeProximity', true);
  if (build.game === 'poe2' && (compatibleSupportNames.has('stoicism i') || compatibleSupportNames.has('stoicism ii'))) {
    applyStoicism(skillDb, Number(build.config.rawInputs?.stoicismSeconds ?? 0));
  }
  if (
    effectiveSkillTypeSet.has('channelling') ||
    effectiveSkillTypeSet.has('channel') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'channelling')
  ) {
    skillDb.setCondition('Channelling', true);
    if (build.game === 'poe2') {
      const burgeonCap = skillDb.sum('BASE', 'Multiplier:BurgeonDamageCap', flags, kwFlags);
      const burgeonPerSec = compatibleSupportNames.has('burgeon ii') ? 20 : 10;
      const maxChanSec = burgeonCap > 0 ? burgeonCap / burgeonPerSec : 2;
      // PoB 2 defaults ChannellingTime to 0 unless explicitly configured (prevents bogus Burgeon II +40% MORE)
      const rawChanSec = Number(build.config.rawInputs?.channellingTime ?? 0);
      if (Number.isFinite(rawChanSec) && rawChanSec > 0) {
        skillDb.setMultiplier('ChannellingTime', Math.min(maxChanSec, rawChanSec));
      }
    } else {
      // PoE 1 Focused Channelling (`24% MORE/s`, cap 60% = 2.5s)
      const rawChanSec = Number(
        build.config.rawInputs?.configChannellingTime ??
          build.config.rawInputs?.channellingTime ??
          (compatibleSupportNames.has('focused channelling') ? 2.5 : 0),
      );
      if (Number.isFinite(rawChanSec) && rawChanSec > 0) {
        skillDb.setMultiplier('ChannellingTime', Math.min(2.5, rawChanSec));
      }
    }
  }
  // PoE 2 support penetration fallback when a compatible support lists
  // "Supported Skills Penetrate X% of Enemy ... Resistances" without compiled mods
  // (e.g. `Elemental Penetration`). Guarded against double-counting if parsed upstream.
  if (build.game === 'poe2') {
    for (const sc of supportCandidates) {
      if (!sc.enabled) continue;
      const supNameLower = sc.gem.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      if (!compatibleSupportNames.has(supNameLower)) continue;
      const supLv = supportEffectiveLevels.get(sc.instance.instanceId) ?? sc.instance.level;
      const supStats = resolveGemLevelEntry(sc.gem, supLv)?.stats ?? sc.gem.stats ?? [];
      for (const line of supStats) {
        const mPen = line
          .trim()
          .match(/^Supported Skills Penetrate (\d+)% of Enemy (Elemental|Fire|Cold|Lightning|Chaos) Resistances?$/i);
        if (!mPen) continue;
        const penKey = `${mPen[2]!.charAt(0).toUpperCase()}${mPen[2]!.slice(1).toLowerCase()}Penetration`;
        const supSrc = `Support: ${sc.gem.name.en}`;
        const alreadyInjected = skillDb
          .calcStat(penKey, flags, kwFlags)
          .sources.some((s) => s.source === supSrc || s.source.startsWith(`${supSrc} (`));
        if (!alreadyInjected) {
          skillDb.addMod({
            name: penKey,
            type: 'BASE',
            value: Number(mPen[1]),
            flags: ModFlag.Hit,
            keywordFlags: 0,
            source: supSrc,
          });
        }
      }
    }
  }
  let {
    repeatCountVal,
    repeatRate,
    poe1FistOfWarHitEffect,
    generalsCry,
    isExertableMelee,
    manaCost: resolvedManaCost,
    manaPerSecond: resolvedManaPerSecond,
    lifePerSecond: resolvedLifePerSecond,
    energyShieldPerSecond: resolvedEnergyShieldPerSecond,
    energyShieldCost: resolvedEnergyShieldCost,
    energyShieldPercentCost: resolvedEnergyShieldPercentCost,
    energyShieldPercentPerSecond: resolvedEnergyShieldPercentPerSecond,
    lifeCost: resolvedLifeCost,
  } = computeOffenceCostAndExertion({
    activeLevelEntry, activeDef, activeLevel, build,
    compatibleSupportNames, poe1SupportCostMultiplier, skillDb, flags,
    kwFlags, isAttack, effectiveSkillTypeSet, _defence,
    activeNameLower, activeSkillData, activeQuality, mainGroup,
    baseBuses, isDualWield, mainWeaponStats, offWeaponStats,
    weaponStats, usePartOverride, resolvedPartStats, groupMinionDb,
    postUniqueRes, activePowerCharges,
  });
  if (build.game === 'poe2' && skillDb.flag('Empowered', flags, kwFlags)) {
    skillDb.setCondition('Empowered', true);
  }
  let wardCost = 0;
  let corruptedBlood: number | undefined;
  let storedUses: number | undefined;
  if (build.game === 'poe2') {
    skillDb.setStat('EnemyShockEffect', skillDb.getEvalContext().multipliers.EnemyShockEffect ?? 0);
    if (!skillDb.flag('HasNoCost', flags, kwFlags)) {
      const manaShare = skillDb.sum('BASE', 'WardCostAsPercentOfManaCost', flags, kwFlags);
      const lifeShare = skillDb.sum('BASE', 'WardCostAsPercentOfLifeCost', flags, kwFlags);
      wardCost = skillDb.sum('BASE', 'WardCost', flags, kwFlags) +
        Math.round(resolvedManaCost * manaShare / 100) + Math.round(resolvedLifeCost * lifeShare / 100);
      if (wardCost > 0) skillDb.setStat('WardCost', wardCost);
    }
    skillDb.setStat('RunicWardCost', wardCost);
    // Stored cooldown uses increase the initial burst, not the sustained rate.
    if (activeSkillData?.storedUses !== undefined || activeDef.cooldown || activeSkillData?.cooldown) {
      storedUses = Math.max(0, Number(activeSkillData?.storedUses ?? 1) +
        skillDb.sum('BASE', 'AdditionalCooldownUses', flags, kwFlags));
      skillDb.setStat('StoredUses', storedUses);
    }
    // Corrupted Blood is an amount per application, independent of DoT DPS.
    const baseBlood = skillDb.sum('BASE', 'CorruptedBlood', flags, kwFlags);
    if (baseBlood > 0) {
      const inc = 1 + skillDb.sum('INC', 'CorruptedBlood', flags, kwFlags) / 100;
      const more = skillDb.more('CorruptedBlood', flags, kwFlags);
      const power = skillDb.flag('CorruptedBloodMultiplyByMonsterPower', flags, kwFlags)
        ? skillDb.override('MonsterPower', flags, kwFlags) ?? (skillDb.sum('BASE', 'MonsterPower', flags, kwFlags) || 20)
        : 1;
      corruptedBlood = Math.round(baseBlood * inc * more * power * 1000) / 1000;
    }
  }

  const hasResolvedPartDmg = Boolean(
    usePartOverride && resolvedPartStats && Object.keys(resolvedPartStats.baseDamage).length > 0,
  );
  const inheritsPartDamage = build.game === 'poe1' && hasResolvedPartDmg &&
    !Object.keys(resolvedPartStats?.selectedPart?.levels ?? {}).length &&
    DAMAGE_TYPES.every(type => (resolvedPartStats?.baseDamage[type] ?? []).every((value, index) =>
      value === activeDef.baseDamage?.[type]?.[index]) &&
      Boolean(resolvedPartStats?.baseDamage[type]) === Boolean(activeDef.baseDamage?.[type]));
  const resolvedPartOrBaseDmg = inheritsPartDamage
    ? (activeLevelEntry?.baseDamage ?? activeDef.baseDamage)
    : hasResolvedPartDmg ? resolvedPartStats!.baseDamage
      : (activeLevelEntry?.baseDamage ?? activeDef.baseDamage);
  const levelFactor = activeLevelEntry || hasResolvedPartDmg ? 1 : getLevelScalingFactor(activeLevel);
  let effectiveness =
    ((usePartOverride && !inheritsPartDamage ? resolvedPartStats?.damageEffectivenessPct : undefined) ??
      activeLevelEntry?.damageEffectivenessPct ??
      activeDef.damageEffectivenessPct ??
      100) / 100;
  if (build.game === 'poe2' && isSpell && !isAttack) {
    // PoB2 applies the spell's base multiplier to added damage, defaulting to one.
    effectiveness = Number(activeSkillData?.baseMultiplier ?? 1);
  }

  if (build.game === 'poe1' && (kwFlags & KeywordFlag.Totem) !== 0) {
    skillDb.setCondition('SummonedTotemRecently', true);
    const configured = build.config.rawInputs?.TotemsSummoned;
    const limit = resolvePoe1TotemLimit(skillDb, flags, kwFlags,
      compatibleSupportNames.has('ballista totem') || effectiveSkillTypeSet.has('totemsareballistae'));
    const summoned = typeof configured === 'number' && Number.isFinite(configured)
      ? Math.max(0, Math.floor(configured))
      : Math.max(limit, skillDb.getEvalContext().multipliers.SummonedTotem ?? 0);
    skillDb.setStat('ActiveTotemLimit', limit);
    for (const name of ['SummonedTotem', 'TotemsSummoned', 'ActiveTotem']) {
      skillDb.setMultiplier(name, summoned);
      groupEnemyDb.setMultiplier(name, summoned);
    }
  }

  if (build.game === 'poe2' && (kwFlags & KeywordFlag.Totem) !== 0) {
    const isBallista = Boolean(
      activeDef.skillTypes?.includes('TotemsAreBallistae') || skillDb.flag('Condition:BallistaSkill', flags, kwFlags),
    );
    const limitStats = isBallista
      ? ['ActiveTotemLimit', 'ActiveBallistaLimit', 'ActiveBallistaTotemsLimit']
      : ['ActiveTotemLimit'];
    const limitOverride =
      (isBallista ? skillDb.override('ActiveBallistaLimit', flags, kwFlags) : null) ??
      skillDb.override('ActiveTotemLimit', flags, kwFlags);
    const activeTotemLimit = limitOverride !== null
      ? Math.max(0, Math.floor(limitOverride))
      : Math.max(1, Math.floor(
          skillDb.sum('BASE', limitStats, flags, kwFlags) *
            Math.max(0, 1 + skillDb.sum('INC', limitStats, flags, kwFlags) / 100) *
            skillDb.more(limitStats, flags, kwFlags) +
            1e-9,
        ));
    skillDb.setStat('ActiveTotemLimit', activeTotemLimit);
    const configured = build.config.rawInputs?.TotemsSummoned;
    if (typeof configured === 'number' && Number.isFinite(configured)) {
      const count = Math.max(0, Math.floor(configured));
      for (const name of ['SummonedTotem', 'TotemsSummoned', 'ActiveTotem']) skillDb.setMultiplier(name, count);
    }
  }

  const skillMovementSpeedMore = skillDb.more('SkillMovementSpeed', flags, kwFlags);
  const hasMovementSkillModifier = skillDb.calcStat('SkillMovementSpeed', flags, kwFlags).sources.length > 0 ||
    skillDb.flag(['UsableWhileMoving', 'CanPerformSkillWhileMoving'], flags, kwFlags);
  const penaltyMod = Math.max(0, (1 + (skillDb.sum('INC', 'MovementSpeedPenalty', flags, kwFlags) -
    skillDb.sum('INC', 'MoveSpeedPenaltyReduction', flags, kwFlags)) / 100) *
    skillDb.more('MovementSpeedPenalty', flags, kwFlags));
  const movementSpeedWhileUsingSkillPercent = hasMovementSkillModifier
    ? Math.round(Math.max(0, (1 - (1 - (skillDb.flag('NoMovementSpeedPenalty', flags, kwFlags) ? 1 : skillMovementSpeedMore)) * penaltyMod) * 100) * 1000) / 1000
    : undefined;
  if (build.game === 'poe2' && effectiveSkillTypeSet.has('perfecttiming')) {
    // Having a timing window does not imply the release landed in it.
    skillDb.setCondition('PerfectTiming', build.config.rawInputs?.conditionPerfectTiming === true ||
      skillDb.flag('Condition:PerfectTiming', flags, kwFlags));
  }
  const thornsPhysicalMin = Math.round(skillDb.sum('BASE', 'ThornsPhysicalMin', flags, kwFlags));
  const thornsPhysicalMax = Math.round(skillDb.sum('BASE', 'ThornsPhysicalMax', flags, kwFlags));
  const minionRevivalTime = computePoe2MinionRevivalTime(build.game, activeDef, skillDb, flags, kwFlags);

  // Step A: Base Min/Max per DamageType before conversion
  const baseInput = {
    isNonWeaponAttack,
    build, isAttack, isDualWield, mainWeaponStats,
    offWeaponStats, skillDb, flags, kwFlags,
    activeSkillData, activeDef, effectiveSkillTypeSet, usePartOverride,
    resolvedPartStats, activeLevelEntry, activeLevel, effectiveness,
    resolvedPartOrBaseDmg, levelFactor, activeNameLower, weaponStats,
    hollowPalmActive, activeWeapons, expandPoe2LocalRunes, mainSlotLabel,
    groupEnemyDb, compatibleSupportNames, mainGroup, _defence,
    postUniqueRes, activePowerCharges, xmlExplicitStages, supportCandidates,
    baseBuses, socketedRules, supportEffectiveLevels,
  };
  const computeOffenceBaseDamageResult = computeOffenceBaseDamage(baseInput);
  let {
    isShieldOffHandAttack, offHandSetMin, isUnarmedConcoction, linkedSupportNames,
    specialSkillDmg, packets, handPackets, forceMainHand, offHandAttackTimeMs,
    finalBaseMin, finalBaseMax, doubleHitsDualWield, finalBaseAvg,
  } = computeOffenceBaseDamageResult;
  ({ effectiveness } = computeOffenceBaseDamageResult);
  const explicitHitFalsePoe2 =
    build.game === 'poe2' &&
    (resolvedPartStats?.hit === false ||
      (resolvedPartStats?.hit === undefined && activeDef.hit === false));
  const isFakeHitPoe2 = build.game === 'poe2' && Boolean(activeSkillData?.fakeHit);
  const isPoe2DegenOnly = build.game === 'poe2' && effectiveSkillTypeSet.has('degenonlyspelldamage');
  const isPoe2PureDotPart = isPoe2DegenOnly ||
    (build.game === 'poe2' && activeNameLower === 'essence drain' && (resolvedPartStats?.partIndex ?? 1) === 2);
  const hasPoe2HitSource = isAttack || Boolean(activeSkillData?.usesDefaultSkillFlags) || effectiveSkillTypeSet.has('damage') || effectiveSkillTypeSet.has('hit') ||
    effectiveSkillTypeSet.has('projectile') ||
    Object.values(resolvedPartOrBaseDmg ?? {}).some((range) => range[1] > 0) ||
    Object.values(computeOffenceBaseDamageResult.preFlatBaseDamageByType).some((range) => range.max > 0) ||
    Object.values(specialSkillDmg.flatAddedDamage).some((range) => range.max > 0);
  // Socketed utility spells and non-hit warcries can add damage to another actor or skill.
  // Without a hit of their own they must never consume that flat damage.
  const utilitySpell = build.game === 'poe1' &&
    !effectiveSkillTypeSet.has('damage') && !effectiveSkillTypeSet.has('hit') && !hasDirectDamage &&
    ((!isAttack && isSpell && (effectiveSkillTypeSet.has('buff') || effectiveSkillTypeSet.has('appliescurse') ||
      activeSkillData?.buffAllies || effectiveSkillTypeSet.has('hasreservation'))) ||
      (!isAttack && effectiveSkillTypeSet.has('warcry')));
  const effectiveCanCrit = !utilitySpell && !castingBuff && !castingBuffPart && !placingTotem && specialSkillDmg.canHit && !isPoe2DegenOnly && !activeSkillData?.noDirectHit &&
    (build.game !== 'poe2' || hasPoe2HitSource);
  // RedbladeForgePlayer has base_deal_no_damage. Its thrown weapon's
  // damage is for the separately triggered flare.
  const placingForge = activeDef.id === 'poe2_forgeofthemoltenone' && chosenActiveInst?.skillIdAttr === 'RedbladeForgePlayer';
  const activationOnly = build.game === 'poe2' && (activeSkillData?.activationOnly ||
    (effectiveSkillTypeSet.has('meta') && effectiveSkillTypeSet.has('channel') &&
      !effectiveSkillTypeSet.has('hit') && !effectiveSkillTypeSet.has('damage')));
  const effectiveCanHit = effectiveCanCrit && !activationOnly && !placingForge && !isPoe2PureDotPart && !explicitHitFalsePoe2;
  if (build.game === 'poe2' && effectiveCanHit && !isFakeHitPoe2) {
    applyPoe2HitConditions(skillDb, groupEnemyDb, flags, kwFlags);
  }

  // Step C: Enemy mitigation & DamageTaken from groupEnemyDb (with Double & Triple Damage + High-Impact Mine aura)
  const ruleset = getRuleset(build.game);
  let highImpactMineDd = 0;
  let mineNearbyTakenInc = 0;
  if (build.game === 'poe1') {
    const isMineEarly =
      effectiveSkillTypeSet.has('mine') ||
      effectiveSkillTypeSet.has('remotemined') ||
      activeDef.tags.some((t) => t.toLowerCase() === 'mine');
    const minePerDd = groupEnemyDb.sum('BASE', 'SelfDoubleDamageChance', flags, kwFlags);
    const rawCfgMines =
      build.config.rawInputs?.multiplierActiveMines ??
      build.config.rawInputs?.activeMineCount ??
      (isMineEarly ? build.config.rawInputs?.multiplierMineDetonatedRecently : undefined);
    const parsedCfgMines = rawCfgMines !== undefined ? Number(rawCfgMines) : 0;
    const maxActiveMines = resolveTrapMineLimit(build.game, undefined,
      skillDb.sum('BASE', 'ActiveMineLimit', flags, kwFlags));
    const effMines =
      Number.isFinite(parsedCfgMines) && parsedCfgMines > 0
        ? Math.min(maxActiveMines, Math.max(1, parsedCfgMines))
        : 0;
    if (minePerDd > 0 && effMines > 0) {
      const mineAuraMult = Math.max(0, 1 + skillDb.sum('INC', ['MineAuraEffect', 'AuraEffect'], flags, kwFlags) / 100);
      highImpactMineDd = Math.floor(minePerDd * effMines * mineAuraMult + 1e-9);
    }
    const mineTakenCap = skillDb.sum('BASE', 'MineNearbyEnemyDmgTakenCap', flags, kwFlags);
    if (mineTakenCap > 0 && effMines > 0) {
      mineNearbyTakenInc = Math.min(mineTakenCap, effMines * 2);
    }
  }
  const baseDoubleDamagePct = skillDb.sum('BASE', 'DoubleDamageChance', flags, kwFlags) + highImpactMineDd;
  const hasEleSkillTriple =
    skillDb.flag('TripleDamageElementalSkill') &&
    ((kwFlags & (KeywordFlag.Fire | KeywordFlag.Cold | KeywordFlag.Lightning)) !== 0 ||
      activeDef.tags.some((t) => /^(fire|cold|lightning|elemental|prismatic)$/i.test(t)));
  const baseTripleDamagePct =
    (hasEleSkillTriple ? 100 : 0) +
    skillDb.sum('BASE', 'TripleDamageChance', flags, kwFlags) +
    groupEnemyDb.sum('BASE', 'SelfTripleDamageChance', flags, kwFlags);

  // DamageTakenConsecratedGround applies ONLY when the ENEMY is on Consecrated Ground (not player-only conditionOnConsecratedGround!).
  const enemyOnConsecGround = Boolean(
    (build.game === 'poe1' ? groupEnemyDb.flag('Condition:OnConsecratedGround')
      : groupEnemyDb.getEvalContext().conditions.OnConsecratedGround) ||
      skillDb.getEvalContext().conditions.EnemyOnConsecratedGround ||
      build.config.rawInputs?.conditionEnemyOnConsecratedGround,
  );
  const consecGroundTakenInc = enemyOnConsecGround
    ? Math.floor(
        groupEnemyDb.sum('INC', 'DamageTakenConsecratedGround') *
          Math.max(0, 1 + skillDb.sum('INC', 'ConsecratedGroundEffect') / 100) +
          1e-9,
      )
    : 0;
  if (consecGroundTakenInc > 0) {
    groupEnemyDb.addMod({
      name: 'DamageTaken',
      type: 'INC',
      value: consecGroundTakenInc,
      flags: 0,
      keywordFlags: 0,
      source: 'Consecrated Ground',
    });
  }
  const yokePerAilment = skillDb.sum('BASE', 'EnemyDamageTakenPerAilmentType', flags, kwFlags);
  let yokeTakenInc = 0;
  if (yokePerAilment > 0) {
    const pConds = skillDb.getEvalContext().conditions;
    const eConds = groupEnemyDb.getEvalContext().conditions;
    let ailmentTypes = 0;
    for (const [pKey, eKey] of [
      ['EnemyIgnited', 'Ignited'],
      ['EnemyChilled', 'Chilled'],
      ['EnemyFrozen', 'Frozen'],
      ['EnemyShocked', 'Shocked'],
      ['EnemyBleeding', 'Bleeding'],
      ['EnemyPoisoned', 'Poisoned'],
      ['EnemyScorched', 'Scorched'],
      ['EnemyBrittle', 'Brittle'],
      ['EnemySapped', 'Sapped'],
    ] as const) {
      if (pConds[pKey] || eConds[eKey]) ailmentTypes++;
    }
    yokeTakenInc = yokePerAilment * ailmentTypes;
  }
  if (build.game === 'poe2') {
    const enemyIntimidated = Boolean(
      (build.config.enemyIntimidated ?? build.config.rawInputs?.conditionEnemyIntimidated) ||
      groupEnemyDb.getEvalContext().conditions.Intimidated,
    );
    if (enemyIntimidated) {
      const intimidateEffectInc = skillDb.sum('INC', 'IntimidateEffect', flags, kwFlags);
      if (intimidateEffectInc !== 0) {
        const scaledIntimidate = Math.floor(10 * Math.max(0, 1 + intimidateEffectInc / 100) + 1e-9);
        const intimidateDelta = scaledIntimidate - 10;
        if (intimidateDelta !== 0) {
          groupEnemyDb.addMod({
            name: 'DamageTaken',
            type: 'INC',
            value: intimidateDelta,
            flags: 0,
            keywordFlags: 0,
            source: 'Intimidate Effect',
          });
        }
      }
    }
  }
  const enemyGlobalDmgTakenInc =
    groupEnemyDb.sum('INC', 'DamageTaken', flags, kwFlags) +
    ((flags & ModFlag.Projectile) !== 0 ? groupEnemyDb.sum('INC', 'ProjectileDamageTaken', flags, kwFlags) : 0) +
    ((flags & ModFlag.Area) !== 0 ? groupEnemyDb.sum('INC', 'AreaDamageTaken', flags, kwFlags) : 0) +
    yokeTakenInc +
    mineNearbyTakenInc;
  const enemyGlobalDmgTakenMore = groupEnemyDb.more('DamageTaken', flags, kwFlags);
  const curseEleRes = groupEnemyDb.sum('BASE', 'ElementalResist', flags, kwFlags);
  if (build.game === 'poe1' && isAttack && skillDb.flag('ElementalEquilibrium')) {
    const hitElements = (['Fire', 'Cold', 'Lightning'] as const).filter((element) =>
      build.config.rawInputs?.[`enemyConditionHitBy${element}Damage`] === true);
    if (hitElements.length > 0) {
      for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
        if (hitElements.includes(element)) continue;
        const priorExposure = Math.max(0, ...groupEnemyDb.calcStat(`${element}Resist`).sources
          .filter((source) => source.type === 'BASE' && typeof source.value === 'number' &&
            source.value < 0 && /exposure/i.test(source.source)).map((source) => -Number(source.value)));
        if (priorExposure < 25) groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE',
          value: priorExposure - 25, flags: 0, keywordFlags: 0, source: 'Elemental Equilibrium Exposure' });
      }
    }
  }
  // PoE 2 CalcPerform scales each Exposure by its source's effect and the enemy's
  // ExposureEffectOnSelf, then takes the strongest result for each element.
  // Also normalize raw Fire/Cold/LightningResist BASE < 0 injected directly by main-skill Exposure gems (e.g. Frost Bomb as main skill!).
  if (build.game === 'poe2' && (activeNameLower === 'frost bomb' || activeNameLower === 'primal strikes')) {
    const els: ReadonlyArray<'Fire' | 'Cold' | 'Lightning'> = ['Fire', 'Cold', 'Lightning'];
    const mainSkillSrc = `Skill: ${activeDef.name.en}`;
    for (const el of els) {
      const stName = `${el}Resist`;
      for (const s of groupEnemyDb.calcStat(stName).sources) {
        if (s.type === 'BASE' && typeof s.value === 'number' && s.value < 0 && s.source === mainSkillSrc) {
          groupEnemyDb.addMod({ name: stName, type: 'BASE', value: -s.value, flags: 0, keywordFlags: 0, source: `Normalize Main Exposure (${activeDef.name.en})` });
          groupEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: Math.abs(s.value), flags: 0, keywordFlags: 0, source: mainSkillSrc });
        }
      }
    }
  }
  const resolvePoe2Exposure = (el: 'Fire' | 'Cold' | 'Lightning'): number => {
    if (build.game !== 'poe2') return 0;
    const stat = el + 'Exposure';
    const extra = groupEnemyDb.sum('BASE', ['ExtraExposure', 'Extra' + stat]) +
      skillDb.sum('BASE', ['ExtraExposure', 'Extra' + stat]);
    const globalEffect = baseBuses.playerDb.sum('INC', ['ExposureEffect', stat + 'Effect']) +
      groupEnemyDb.sum('INC', ['ExposureEffect', stat + 'Effect']);
    const penalty = groupEnemyDb.more('ExposureEffectOnSelf');
    let strongest = 0;
    for (const [name, mods] of groupEnemyDb.entriesByPrefix(stat)) {
      if (name !== stat) continue;
      for (const mod of mods) {
        if ((mod.type !== 'BASE' && mod.type !== 'MAX') || typeof mod.value !== 'number') continue;
        const evaluated = evaluateModTags(mod, groupEnemyDb.getEvalContext());
        if (!evaluated.active) continue;
        const base = applyModTagEval(mod.value, evaluated);
        const source = mod.source.replace(/^(?:Skill|Support|Aura\/Buff):\s*/, '').replace(/\s*\(Lv\.\d+\)$/, '');
        const effect = globalEffect + (groupEnemyDb.max(stat + 'Effect:' + source) ?? 0);
        if (base > 0) strongest = Math.max(strongest, Math.floor((base + extra) * (1 + effect / 100) * penalty + 1e-9));
      }
    }
    return strongest;
  };
  const poe2FireExp = resolvePoe2Exposure('Fire');
  const poe2ColdExp = resolvePoe2Exposure('Cold');
  const poe2LightExp = resolvePoe2Exposure('Lightning');
  // Exposure changes enemy resistance for both hits and damage over time.
  for (const [element, magnitude] of [['Fire', poe2FireExp], ['Cold', poe2ColdExp], ['Lightning', poe2LightExp]] as const) {
    if (magnitude > 0) groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE', value: -magnitude,
      flags: 0, keywordFlags: 0, source: `${element} Exposure` });
  }
  // PoB1 scales the entire enemy resistance, including the configured base, before penetration.
  const enemyElementalResistDelta = (element: 'Fire' | 'Cold' | 'Lightning', base: number) => {
    const statNames = [`${element}Resist`, 'ElementalResist'];
    const delta = curseEleRes + groupEnemyDb.sum('BASE', `${element}Resist`, flags, kwFlags);
    if (build.game !== 'poe1') return delta;
    const scale = Math.max(0, 1 + groupEnemyDb.sum('INC', statNames, flags, kwFlags) / 100) *
      groupEnemyDb.more(statNames, flags, kwFlags);
    return Math.max(-200, (base + delta) * scale) - base;
  };
  const curseFireRes = enemyElementalResistDelta('Fire', build.config.enemyFireResist);
  const curseColdRes = enemyElementalResistDelta('Cold', build.config.enemyColdResist);
  const curseLightRes = enemyElementalResistDelta('Lightning', build.config.enemyLightningResist);
  const curseChaosRes = groupEnemyDb.sum('BASE', 'ChaosResist', flags, kwFlags);

  // Step D: Accuracy / Hit Chance (exact PoE 1 & PoE 2 PoB formulas incl. Enemy Blind & AccuracyVsEnemy)
  let hitChance = 100;
  const handExcess: number[] = [];
  let handHitChances: [number, number] | undefined;
  let accuracyRating: number | undefined;
  let effectiveEnemyEvasion: number | undefined;
  const cannotBeEvaded =
    (build.game === 'poe2' && groupEnemyDb.flag('CannotEvade')) ||
    skillDb.flag('HitsCantBeEvaded', flags, kwFlags) ||
    skillDb.flag('CannotBeEvaded', flags, kwFlags) ||
    Boolean(activeSkillData?.cannotBeEvaded) || isFakeHitPoe2 || isNonWeaponAttack;
  const canExceedHitChance =
    build.game === 'poe2' &&
    isAttack &&
    (skillDb.flag('HitChanceCanExceed100', flags, kwFlags) ||
      skillDb.flag('Condition:HitChanceCanExceed100', flags, kwFlags));
  if (isAttack && !utilitySpell && (!cannotBeEvaded || canExceedHitChance)) {
    let accuracy = Math.max(
      1,
      skillDb.calcStat('Accuracy', flags, kwFlags).total * skillDb.more('AccuracyVsEnemy', flags, kwFlags),
    );
    let distanceFactor = 1;
    // PoE 2 Accuracy distance falloff (`CalcOffence.lua:2715-2731`: AccuracyFalloffStart=20, End=90, MaxPenalty=90%)
    if (build.game === 'poe2' && !skillDb.flag('NoAccuracyDistancePenalty', flags, kwFlags)) {
      const rawEnemyDist = Number(
        build.config.rawInputs?.enemyDistance ??
          build.config.rawInputs?.projectileDistance ??
          build.config.rawInputs?.enemyDistancePlaceholder ??
          20,
      );
      const distUnits = Number.isFinite(rawEnemyDist) ? rawEnemyDist : 20;
      const distCapped = Math.max(20, Math.min(90, distUnits));
      if (distCapped > 20) {
        const penMod =
          Math.max(0, 1 + skillDb.sum('INC', 'AccuracyPenalty', flags, kwFlags) / 100) *
          skillDb.more('AccuracyPenalty', flags, kwFlags);
        const maxPenPct = Math.floor(90 * penMod);
        const accPenaltyFactor = Math.max(0.05, 1 - ((distCapped - 20) / 70) * (maxPenPct / 100));
        distanceFactor = accPenaltyFactor;
        accuracy = Math.max(1, Math.floor(accuracy * distanceFactor));
      }
    }
    const enemyEvaBase = Math.max(0, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
    const enemyBlindMult =
      (build.config.enemyBlinded ||
        groupEnemyDb.getEvalContext().conditions.Blinded ||
        skillDb.getEvalContext().conditions.EnemyBlinded)
        ? Math.max(
            0.1,
            1 -
              0.2 *
                Math.max(
                  0,
                  1 +
                    (groupEnemyDb.sum('INC', ['BlindEffect', 'BuffEffectOnSelf']) +
                      skillDb.sum('INC', ['BlindEffect', 'EnemyBlindEffect'], flags, kwFlags)) /
                      100,
                ),
          )
        : 1;
    const enemyEva = Math.max(
      1,
      enemyEvaBase *
        Math.max(0.1, 1 + groupEnemyDb.sum('INC', 'Evasion') / 100) *
        groupEnemyDb.more('Evasion') *
        enemyBlindMult,
    );
    accuracyRating = Math.floor(accuracy);
    effectiveEnemyEvasion = Math.round(enemyEvaBase <= 0 ? 0 : enemyEva);
    const hitChanceMod =
      Math.max(0, 1 + skillDb.sum('INC', 'HitChance', flags, kwFlags) / 100) *
      skillDb.more('HitChance', flags, kwFlags);
    const rawHitChance =
      build.game === 'poe2'
        ? ((accuracy * 1.25) / (accuracy + enemyEva * 0.3)) * 100
        : (accuracy / (accuracy + Math.pow(enemyEva / 5, 0.9))) * 125;
    if (!cannotBeEvaded || canExceedHitChance) {
      if (!cannotBeEvaded) hitChance = Math.min(100, Math.max(5, Math.round(rawHitChance) * hitChanceMod));
      if (isDualWield && mainWeaponStats && offWeaponStats && (build.game === 'poe1' || handPackets)) {
        const hitForHand = (main: boolean, weapon: typeof mainWeaponStats): number => {
          const handFlags = (flags & ~weaponModFlags) | weaponTypeToModFlags(weapon!.weaponType, weapon!.twoHanded, build.game);
          const condition = main ? 'MainHandAttack' : 'OffHandAttack';
          const oldCondition = Boolean(skillDb.getEvalContext().conditions[condition]);
          skillDb.setCondition(condition, true);
          let handAccuracy = Math.max(1, skillDb.calcStat('Accuracy', handFlags, kwFlags).total *
            skillDb.more('AccuracyVsEnemy', handFlags, kwFlags));
          const handHitMod = Math.max(0, 1 + skillDb.sum('INC', 'HitChance', handFlags, kwFlags) / 100) *
            skillDb.more('HitChance', handFlags, kwFlags);
          skillDb.setCondition(condition, oldCondition);
          if (distanceFactor < 1) handAccuracy = Math.max(1, Math.floor(handAccuracy * distanceFactor));
          if (main) accuracyRating = Math.floor(handAccuracy);
          if (build.game === 'poe2') {
            const uncapped = Math.round(handAccuracy * 125 / (handAccuracy + enemyEva * 0.3)) * handHitMod;
            if (canExceedHitChance) handExcess[main ? 0 : 1] = Math.max(0, Math.round((uncapped - 100) * 100) / 100);
            return cannotBeEvaded ? 100 : Math.min(100, Math.max(5, uncapped));
          }
          return Math.min(100, Math.max(5, Math.round(handAccuracy /
            (handAccuracy + Math.pow(enemyEva / 5, 0.9)) * 125) * handHitMod));
        };
        const mainHit = hitForHand(true, mainWeaponStats);
        handHitChances = forceMainHand ? undefined : [mainHit, hitForHand(false, offWeaponStats)];
        hitChance = handHitChances ? (handHitChances[0] + handHitChances[1]) / 2 : mainHit;
      }
    }
    if (canExceedHitChance) {
      skillDb.setMultiplier('ExcessHitChance', handExcess[0] ??
        Math.max(0, Math.round((Math.round(rawHitChance) * hitChanceMod - 100) * 100) / 100));
    }
  }

  // Precise Technique & Point Blank (PoE 1)
  if (build.game === 'poe1' && isAttack) {
    const ptMorePct = skillDb.sum('BASE', 'PreciseTechniqueMorePct', flags, kwFlags);
    if (ptMorePct > 0) {
      const accCheck = skillDb.calcStat('Accuracy', flags, kwFlags).total;
      if (accCheck > _defence.life) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: ptMorePct,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Precise Technique',
        });
      }
    }
    if (skillDb.flag('FarShot', flags, kwFlags) && (flags & ModFlag.Projectile) !== 0) {
      // Historical builds may resolve to a newer static tree when their exact
      // tree is unavailable; the pre-3.25 Far Shot keyword still uses its old ramp.
      const treeVersion = build.tree.treeVersion.match(/^(\d+)[_.](\d+)/);
      const legacyFarShot = !skillDb.flag('FarShotModern') ||
        (treeVersion !== null && Number(treeVersion[1]) === 3 && Number(treeVersion[2]) < 25);
      skillDb.setCondition('LegacyFarShot', legacyFarShot);
      const projDist = Number(build.config.rawInputs?.projectileDistance ?? 0);
      if (legacyFarShot && projDist > 0) {
        let fsMore = 0;
        if (projDist <= 10) fsMore = -20;
        else if (projDist <= 25) fsMore = -20 * (1 - (projDist - 10) / 15);
        else fsMore = 60 * Math.min(1, (projDist - 25) / 45);
        if (fsMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: Math.round(fsMore * 100) / 100,
            flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Far Shot',
          });
        }
      }
    }
    if (skillDb.flag('PointBlank', flags, kwFlags) && (flags & ModFlag.Projectile) !== 0) {
      // PoB1 ConfigOptions defaults travel distance to 40; zero is an explicit
      // point-blank hit, and the penalty reaches its cap at 120 units.
      const projDist = Number(build.config.rawInputs?.projectileDistance ?? 40);
      if (Number.isFinite(projDist) && projDist >= 0) {
        let pbMore = 0;
        if (projDist <= 10) pbMore = 30;
        else if (projDist <= 35) pbMore = 30 * (1 - (projDist - 10) / 25);
        else pbMore = -30 * Math.min(1, (projDist - 35) / 85);
        if (pbMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: pbMore,
            flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Point Blank',
          });
        }
      }
    }
  } else if (
    build.game === 'poe2' &&
    isAttack &&
    (flags & ModFlag.Projectile) !== 0 &&
    skillDb.flag('PointBlank', flags, kwFlags)
  ) {
    // PoE 2 Point Blank (`Tree:41875` / Deadeye): up to 20% MORE within 3.5m (35 units), scaling to 0% at 7m (70 units)
    // Skip if already injected via `modParserPoe2` DistanceRamp rule so it never double-counts.
    const alreadyHasPbRamp = skillDb
      .calcStat('Damage', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('point blank'));
    if (!alreadyHasPbRamp) {
      const dist = Number(
        build.config.rawInputs?.enemyDistance ?? build.config.rawInputs?.projectileDistance ?? 20,
      );
      const d = Number.isFinite(dist) ? dist : 20;
      const pbMore = d <= 35 ? 20 : d >= 70 ? 0 : 20 * (1 - (d - 35) / 35);
      if (pbMore > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: Math.round(pbMore * 100) / 100,
          flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
          keywordFlags: 0,
          source: 'Point Blank',
        });
      }
    }
  }

  const hexblastRate = () => {
    let fastest = 0;
    for (const group of build.skills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
          !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) ||
          group.gems.some(g => g.enabled && isPoe2MetaGemDefinition(getGemById('poe2', g.gemId)))) continue;
      const candidates = enumerateGroupActiveSkills('poe2', group, id => getGemById('poe2', id));
      for (const [index, candidate] of candidates.entries()) {
        if (candidate.def.id !== 'poe2_hexblast' || candidate.supportInstanceId) continue;
        const hex = computeGroupOffence(build, baseBuses, _defence, { ...group, mainActiveSkillIndex: index + 1 },
          uniqueGearResult, activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes, expandPoe2LocalRunes);
        if (hex.offence.triggerRate === undefined) fastest = Math.max(fastest, hex.triggerSourceRates?.useRate ?? 0);
      }
    }
    return fastest;
  };
  // Keep source selection, cycle detection and cooldown caps in the generic
  // support handler. Only the event rate differs from the curse's cast rate.
  const curseTrigger = build.game === 'poe2' &&
    (activeSkillData?.doomBlastOnCurseRemoved || activeSkillData?.frogOnCursedGround);
  const resolveCadence = (weaponBaseCrit = 0, enemyCritBonus = 0, hasDiamondShrine = false) => computeSkillCadence({
    effectiveSkillTypeSet, activeDef, isNonWeaponAttack, build, supportEffectiveLevels,
    isUnarmedConcoction, forceMainHand, mainWeaponStats, isDualWield,
    offWeaponStats, skillDb, flags, kwFlags,
    weaponStats: build.game === 'poe2' && !isAttack ? undefined : weaponStats,
    activeSkillData, offHandAttackTimeMs, isShieldOffHandAttack,
    usePartOverride, resolvedPartStats, activeWeapons, offSlotLabel,
    isAttack, expandPoe2LocalRunes, mainSlotLabel, compatibleSupportNames,
    postUniqueRes, specialSkillDmg, activeNameLower, proxyKwFlags,
    mainGroup, linkedSnipe, linkedSnipeStages, activeCandidates,
    computeGroupOffence: !curseTrigger ? computeGroupOffence : (...args) => {
      const source = computeGroupOffence(...args);
      if (source.triggerSourceRates && source.curseTiming) {
        source.triggerSourceRates.useRate = curseTriggerRate(source.curseTiming, source.triggerSourceRates.useRate,
          Boolean(activeSkillData?.frogOnCursedGround), build.config, hexblastRate);
      }
      return source;
    },
    baseBuses, _defence, uniqueGearResult,
    activePowerCharges, squireBridgedSupports, preUniqueRes, triggerAttackDef,
    groupEnemyDb, weaponBaseCrit, enemyCritBonus, hasDiamondShrine,
    poe2MetaResolution, supportCandidates, socketedRules, groupMinionDb,
    weaponModFlags, activeLevel, hollowBellInput,
  });
  // Rapid Clip and Fresh Clip scale hit damage by the reload cycle. Resolve it
  // once before hit scaling, retaining the same speed for the DPS calculation.
  const isPoe2CrossbowNonGrenade = build.game === 'poe2' && isAttack &&
    weaponStats?.weaponType === 'Crossbow' && !effectiveSkillTypeSet.has('grenade');
  const crossbowCadence = isPoe2CrossbowNonGrenade ? resolveCadence() : undefined;

  // PoE 1 Explosive Arrow fuse calculation (upstream Data/Skills/act_dex.lua:6701-6750 explosiveArrowFunc)
  // Must run BEFORE Step E (damage/crit) so `ExplosiveArrowStage` and `ExplosiveArrowStageAfterFirst`
  // MORE damage multipliers apply to both explosion hit damage and Ignite DPS.
  let eaHitTimeOverride: number | undefined;
  let eaBarrageProjToCancel = 1;
  if (build.game === 'poe1' && activeNameLower === 'explosive arrow') {
    const eaPart = resolvedPartStats?.partIndex ?? 1;
    if (eaPart === 1 || eaPart === 2) {
      const fuseLimit = Math.max(
        1,
        Math.floor(skillDb.sum('BASE', 'ExplosiveArrowMaxFuseCount', flags, kwFlags) || 20),
      );
      const baseDur = Number(activeSkillData?.duration ?? 1);
      const eaDuration =
        baseDur *
        Math.max(0.05, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const eaCadence = resolveCadence();
      const isTotemEa = (kwFlags & KeywordFlag.Totem) !== 0;
      const eaActiveTotems = isTotemEa
        ? Math.max(
            1,
            skillDb.getEvalContext().multipliers.SummonedTotem ??
              skillDb.getEvalContext().stats.ActiveTotemLimit ??
              1,
          )
        : 1;
      const eaBarrageProj =
        skillDb.flag('SequentialProjectiles', flags, kwFlags) &&
        !skillDb.flag('OneShotProj', flags, kwFlags) &&
        !skillDb.flag('NoAdditionalProjectiles', flags, kwFlags) &&
        !skillDb.flag('SingleProjectile', flags, kwFlags)
          ? Math.max(1, projCount)
          : 1;
      eaBarrageProjToCancel = eaBarrageProj;
      const fuseApplicationRate =
        (hitChance / 100) * eaCadence.speedExact * eaActiveTotems * eaBarrageProj;
      const existingEaStage = skillDb.getEvalContext().multipliers.ExplosiveArrowStage;
      const explicitEaStage = chosenActiveInst?.stageCount ?? mainGroup.stageCount;
      const fuses =
        eaPart === 2
          ? Math.max(1, Math.min(Math.floor(fuseApplicationRate * eaDuration) + 1, fuseLimit))
          : Math.max(
              1,
              Math.min(
                fuseLimit,
                explicitEaStage ?? (existingEaStage && existingEaStage > 0 ? existingEaStage : fuseLimit),
              ),
            );
      skillDb.setMultiplier('ExplosiveArrowStage', fuses);
      skillDb.setMultiplier('ExplosiveArrowStageAfterFirst', Math.max(0, fuses - 1));
      if (fuseApplicationRate > 0) {
        const timeToMaxFuses = fuseLimit / fuseApplicationRate;
        eaHitTimeOverride =
          eaPart === 2 || fuses >= fuseLimit
            ? Math.min(eaDuration, timeToMaxFuses)
            : eaDuration;
      }
    }
  }

  if (build.game === 'poe2') {
    linkedSupportNames = new Set(linkedSupportNames);
    linkedSupportNames.delete("rakiata's flow");
    linkedSupportNames.delete('rakiatas flow');
    const invertChance = skillDb.entriesByPrefix('HitsInvertEleResChance').flatMap(([, mods]) => mods)
      .filter(mod => String(mod.type) === 'CHANCE')
      .reduce((total, mod) => {
        const evaluated = evaluateModTags(mod, skillDb.getEvalContext());
        return total + (evaluated.active && typeof mod.value === 'number' ? applyModTagEval(mod.value, evaluated) : 0);
      }, 0);
    if (invertChance > 0) skillDb.addMod({ name: 'HitsInvertEleResChance', type: 'BASE', value: invertChance * 100,
      flags: 0, keywordFlags: 0, source: 'Empowered resistance inversion' });
  }

  // Step E: Crit Chance & Crit Multiplier (PoE 1 additive CritMulti vs PoE 2 scaled CritDamageBonus + Lucky/Bifurcated)
  if (build.game === 'poe2' && isAttack && !handPackets && !isNonWeaponAttack && !isUnarmedConcoction) {
    skillDb.setCondition('MainHandAttack', !isShieldOffHandAttack && Boolean(mainWeaponStats));
    skillDb.setCondition('OffHandAttack', isShieldOffHandAttack);
  }
  const critInput = {
    skillDb, flags, kwFlags, build,
    groupEnemyDb, isAttack, mainWeaponStats, isShieldOffHandAttack,
    activeSkillData, offHandSetMin, isNonWeaponAttack, activeDef,
    isUnarmedConcoction, isDualWield, offWeaponStats, weaponStats,
    isSpell, effectiveCanHit: effectiveCanCrit, linkedSupportNames, ruleset, hitChance, handHitChances,
    weaponModFlags, activeNameLower, resolvedPartStats, chosenActiveInst,
    activeQuality, specialSkillDmg,
    baseDoubleDamagePct, baseTripleDamagePct, emptyRanges, packets,
    physicalOnly: computeOffenceBaseDamageResult.physicalOnly,
    enemyGlobalDmgTakenInc, enemyGlobalDmgTakenMore, poe1FistOfWarHitEffect, curseFireRes,
    curseColdRes, postUniqueRes, curseLightRes, uniqueGearResult,
    preUniqueRes, curseChaosRes,
  };
  const evaluateHitAilments = (db: ModDB, hitFlags: number, hits: ReturnType<typeof computeOffenceCriticalHit>) => calcPoe2HitAilments({
    db, enemyDb: groupEnemyDb, flags: hitFlags | ModFlag.Hit, keywords: kwFlags,
    enemyLevel: build.config.enemyLevel,
    ailmentThreshold: typeof build.config.rawInputs?.enemyAilmentThreshold === 'number'
      ? build.config.rawInputs.enemyAilmentThreshold : undefined,
    critChance: hits.critChance, critMultiplier: hits.noCritExtra ? 1 : Math.max(1, hits.critMultiplier / 100),
    damage: hits.ailmentHitAverages?.hit ?? Object.fromEntries(DAMAGE_TYPES.map(type => [type, hits.damageByType[type].average])),
    criticalDamage: hits.ailmentHitAverages?.crit,
  });
  let hands: LeechHand[] | undefined;
  const rollHits = () => {
    if (!handPackets || !mainWeaponStats || !offWeaponStats) return computeOffenceCriticalHit(critInput);
    // Carry each weapon through flat damage, conversion, crit and mitigation
    // before averaging. Leech must still see the individual hits and tags.
    hands = [mainWeaponStats, offWeaponStats].map((weapon, index) => {
      const db = skillDb.clone();
      if (canExceedHitChance) db.setMultiplier('ExcessHitChance', handExcess[index] ?? 0);
      db.setCondition('MainHandAttack', index === 0);
      db.setCondition('OffHandAttack', index === 1);
      const handWeaponFlags = weaponTypeToModFlags(weapon.weaponType, weapon.twoHanded, build.game);
      const handFlags = (flags & ~weaponModFlags) | handWeaponFlags;
      const hit = computeOffenceCriticalHit({ ...critInput,
        skillDb: db, flags: handFlags, weaponModFlags: handWeaponFlags, groupEnemyDb: groupEnemyDb.clone(),
        isDualWield: false, mainWeaponStats: weapon, weaponStats: weapon, offWeaponStats: undefined,
        hitChance: handHitChances?.[index] ?? hitChance,
        separateWeaponHit: true, packets: handPackets[index]!,
      });
      return { db, flags: handFlags, hit };
    });
    return combinePoe2WeaponHits(hands[0]!.hit, hands[1]!.hit);
  };
  let critHitResult = rollHits();
  if (build.game === 'poe2' && build.config.enemyShocked &&
      ['EnemyShockMagnitude', 'ShockMagnitude', 'AilmentMagnitude', 'EnemyShockEffect', 'ShockEffect'].some(stat =>
        skillDb.entriesByPrefix(stat).some(([name, mods]) => name === stat && mods.some(mod =>
          mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'CriticalStrike'))))) {
    const shock = evaluateHitAilments(skillDb, flags, critHitResult);
    const delta = applyPoe2SkillShockMagnitude(build, skillDb, groupEnemyDb, shock.shockMagnitude);
    if (delta > 0) {
      critInput.enemyGlobalDmgTakenInc += delta;
      critHitResult = rollHits();
    }
  }
  let {
    weaponBaseCrit, enemyCritBonus, hasDiamondShrine, totalAvgHit,
    effectiveCritMultiplier, doubleDamageMult, critChance, preMitigationHitByType,
    noCritExtra, critMultiplier, damageByType, rawPoe1CritMulti,
    isPoe1PerfectAgony,
  } = critHitResult;

  // Step F: Attack / Cast Speed (with Dual-Wield harmonic APS, Trap/Mine throw times, Cooldowns & CoC)
  let { speedExact, effCooldown, actionSpeedMult, hollowFormChannel, sustainedFocus, sustainedResonance,
    baseSkillCooldown, isTrapSkill, isMineSkill, triggerRate, triggerRateCap, speedBreakdownMeta } =
    crossbowCadence ?? resolveCadence(weaponBaseCrit, enemyCritBonus, hasDiamondShrine);
  if (build.game === 'poe2' && build.tree.treeVersion === '1_0' && triggerRate === undefined) {
    // A linked item attack has a cooldown preview even without an external
    // source. A standalone event has only a per-hit preview.
    const linkedItemAttack = isAttack && activeSkillData?.fromItem && effCooldown && compatibleSupportNames.size > 0;
    if (activeDef.id === 'poe2_ascendancyelementalexpression') {
      speedExact *= elementalExpressionShare(resolvedPartStats?.partName ?? '', _defence);
      triggerRate = speedExact;
    } else if (nativeAction?.zeroTime && !linkedItemAttack && !activeSkillData?.castTimeOverride) {
      speedExact = 0;
      speedBreakdownMeta.zeroSpeedReason = 'no_source';
    } else if (activeDef.id === 'poe2_uniquebreachlightningbolt' && !skillDb.sum('BASE', 'CooldownRecoveryFromTemporalis', flags, kwFlags)) {
      // The default critical event is one 5% roll per second.
      triggerRate = 1 / 20;
      speedExact = triggerRate;
    } else if (effCooldown && Number(activeSkillData?.storedUses ?? 1) <= 1 &&
        !skillDb.flag('CooldownDoesNotLimitSkillSpeed', flags, kwFlags) && !isTrapSkill && !specialSkillDmg.bypassCooldown &&
        (speedBreakdownMeta.effectiveCooldownSec || speedExact * effCooldown === 1)) {
      const rounded = roundPoe2Cooldown(speedBreakdownMeta.effectiveCooldownSec ?? effCooldown);
      speedBreakdownMeta.effectiveCooldownSec = rounded;
      speedBreakdownMeta.cooldownCapRate = (speedBreakdownMeta.cooldownRepeats ?? 1) / rounded;
      speedExact = Math.min(speedExact, speedBreakdownMeta.cooldownCapRate);
    }
  }
  // An inbuilt trigger without its parent has a hit but no event rate.
  const standaloneStorm = hailstorm && activeDef.id === 'poe2_apocalypsecoldplayer';
  const standaloneTrigger = build.game === 'poe2' && triggerRate === undefined &&
    effectiveSkillTypeSet.has('inbuilttrigger') && !chosenActiveInst?.fromItem &&
    activeDef.altIds?.some(id => /^(?:Apocalypse(?:Fire|Lightning|Cold)|ElementalStorm|TheStarsAnswerComet|ValakosCharge)Player$/.test(id));
  const instantSpell = build.game === 'poe1' && Boolean(chosenActiveInst?.skillIdAttr) && !isAttack && triggerRate === undefined &&
    effectiveSkillTypeSet.has('instant') && !isTrapSkill && !isMineSkill &&
    (effectiveSkillTypeSet.has('blink') || activeSkillData?.hitFrequency || effectiveSkillTypeSet.has('herald'));
  if (standaloneStorm || standaloneTrigger || instantSpell) {
    speedExact = 0;
    if (!instantSpell) speedBreakdownMeta.zeroSpeedReason = 'no_source';
  }
  const release = activeDef.id === novaId ? plagueBearerRelease(skillDb, activeQuality, speedExact,
    build.config.enemyArmour, ruleset.armourFormulaFactor, (1 + enemyGlobalDmgTakenInc / 100) * enemyGlobalDmgTakenMore,
    damageByType, preMitigationHitByType) : undefined;
  if (release) {
    speedExact = release.speed;
    totalAvgHit = damageByType.Physical.average;
    effectiveCritMultiplier = doubleDamageMult = 1;
    critChance = 0;
  }
  // CalcTriggers releases at full storage (100 percentage points) whenever a source is available.
  const novaArea = release?.plagueBearerStored ? 1 + Number(activeSkillData?.areaPerStoredPercent ?? 0) : 1;
  const areaOfEffectMod = Math.round(Math.max(0,
    (1 + skillDb.sum('INC', 'AreaOfEffect', flags, kwFlags) / 100) *
    skillDb.more('AreaOfEffect', flags, kwFlags) * novaArea) * 10000) / 10000;
  // PoE 2 cooldown traps with 0 stored uses after all bonuses (e.g. 1-use trap + Multitrap -1) cannot be thrown.
  const zeroUsePoe2Trap = build.game === 'poe2' && isTrapSkill && storedUses !== undefined && storedUses <= 0;
  if (zeroUsePoe2Trap) {
    speedExact = 0;
    triggerRate = undefined;
    triggerRateCap = undefined;
  }
  if (unsatisfiedEnergyMeta) {
    speedExact = 0;
    triggerRate = 0;
  }
  const externalPreview = build.game === 'poe2' && !triggerRate &&
    ((externalItemTriggers.has(activeDef.id) && activation?.reason !== 'wrong_set') || activeDef.id === 'poe2_triggeredexplosivetransmutationexplosionplayer' ||
      (activeDef.id === 'poe2_triggeredelementaldischargeplayer' && !speedExact));
  if (externalPreview) {
    speedExact = 0;
    triggerRate = 0;
    speedBreakdownMeta.zeroSpeedReason = 'no_source';
  }
  // Minion actors have already returned above. Proxies still use the player's damage stats.
  const selfDamageBlocked = build.game === 'poe1' && skillDb.flag('DealNoDamageYourself') &&
    !isTrapSkill && !isMineSkill && !effectiveSkillTypeSet.has('totem') && !(kwFlags & KeywordFlag.Totem);
  const cannotUseSkill = zeroUsePoe2Trap || unsatisfiedEnergyMeta || selfDamageBlocked;
  const preciseEvent = speedBreakdownMeta.triggerKind === 'global_trigger' || speedBreakdownMeta.triggerKind === 'hollow_resonance';
  const speed = speedExact > 0 && speedExact < (preciseEvent ? 0.1 : 0.01) ? speedExact : Math.round(speedExact * 100) / 100;

  // Fist of War cooldown-uptime average multiplier (CalcOffence.lua:2812)
  const fowDmgMult = isAttack ? skillDb.sum('BASE', 'FistOfWarDamageMultiplier', flags, kwFlags) : 0;
  let fowAvgMult = 1;
  if (fowDmgMult > 0 && speedExact > 0) {
    const fowCd = Math.max(0.1, skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags) || 1.8);
    const maxFistOfWar = build.game === 'poe1' && Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
    const fowUptime = maxFistOfWar ? 1 : Math.min(1, (1 / speedExact) / fowCd);
    fowAvgMult = poe1FistOfWarHitEffect > 1 ? poe1FistOfWarHitEffect : 1 + (fowDmgMult / 100) * fowUptime;
  }

  if (build.game === 'poe1' && activeSkillData) {
    if (activeNameLower === 'penance brand') {
      const energy = skillDb.sum('BASE', 'Multiplier:PenanceBrandMaxEnergy', flags, kwFlags) || 20;
      const frequency = (1 + skillDb.sum('INC', ['Speed', 'BrandActivationFrequency'], flags, kwFlags) / 100) *
        skillDb.more('BrandActivationFrequency', flags, kwFlags);
      activeSkillData.hitTimeOverride = Number(activeSkillData.repeatFrequency ?? 0.1) * energy / Math.max(0.01, frequency);
    } else if (activeNameLower === 'divine ire of disintegration') {
      activeSkillData.hitTimeMultiplier = Math.max(1, skillDb.getEvalContext().multipliers.DivineIreofDisintegrationStage ?? 10);
    }
  }

  if (build.game === 'poe1' && activeSkillData && /^perforate(?: of |$)/.test(activeNameLower)) {
    const max = skillDb.sum('BASE', 'Multiplier:' + activeDef.name.en.replace(/ /g, '') + 'MaxSpikes', flags, kwFlags);
    const count = Number(build.config.rawInputs?.perforateSpikeOverlap);
    skillDb.setMultiplier('PerforateSpikeOverlap', Number.isFinite(count) ? Math.max(0, Math.min(max, Math.trunc(count))) : 0);
    // Compiled dpsMultiplier carries BloodStance on Perforate and Duality only.
    activeSkillData.dpsMultiplier = Math.max(1, skillDb.sum('BASE', 'dpsMultiplier', flags, kwFlags));
  }

  // Dynamic PoB `preDamageFunc` multi-projectile & sequence `dpsMultiplier` rules
  let { hitRateForDps, dpsMult } = computeProxySequence({
    resolvedPartStats, skillDb, flags, kwFlags,
    activeNameLower, projCount, build, activeSkillData,
    groupEnemyDb, activeQuality, activeDef, effectiveSkillTypeSet,
    effCooldown, speedExact, isAttack, declaredMaxStages,
    noSpaceSkill, actionSpeedMult,
  });

  if (build.game === 'poe2' && typeof activeSkillData?.maxHitRatePerEnemy === 'number' && activeSkillData.maxHitRatePerEnemy > 0) {
    hitRateForDps = Math.min(hitRateForDps, 1 / activeSkillData.maxHitRatePerEnemy);
  }
  if (build.game === 'poe2' && effectiveSkillTypeSet.has('slam')) {
    const aftershock = slamAftershock(skillDb, flags, kwFlags, activeDef.id === 'poe2_earthquake',
      resolvedPartStats?.partIndex ?? 1, activeLevel, activeQuality);
    dpsMult *= aftershock.effect;
    if (aftershock.cap !== undefined) hitRateForDps = Math.min(hitRateForDps, aftershock.cap);
  }
  const avgHitWithCrit = effectiveCanHit
    ? build.game === 'poe2'
      ? totalAvgHit * effectiveCritMultiplier * doubleDamageMult * fowAvgMult
      : Math.round(totalAvgHit * effectiveCritMultiplier * doubleDamageMult * fowAvgMult * 100) / 100
    : 0;
  // Accuracy and damage can be correlated. Apply accuracy to each hand before averaging.
  const averageDamage = hands && handHitChances && effectiveCanHit
    ? hands.reduce((total, hand, index) => total + hand.hit.totalAvgHit * hand.hit.effectiveCritMultiplier *
        hand.hit.doubleDamageMult * fowAvgMult * handHitChances![index]! / 200, 0)
    : avgHitWithCrit * hitChance / 100;
  const averageBurstHits = Math.max(1, Number(activeSkillData?.averageBurstHits ?? repeatCountVal ?? 1)) *
    (hands && isDualWield && activeSkillData?.doubleHitsWhenDualWielding ? 2 : 1);
  const whirlingStrikes = build.game === 'poe2' &&
    isMartialArtistSkill(activeDef, 'poe2_whirlingassault', 'WhirlingAssaultPlayer')
      ? Math.max(1, chosenActiveInst?.stageCount ?? mainGroup.stageCount ?? 1) : 1;
  const strikesPerUse = hollowFormChannel
    ? Math.max(1, chosenActiveInst?.stageCount ?? mainGroup.stageCount ?? 1) : whirlingStrikes;
  if (hollowFormChannel || sustainedFocus || sustainedResonance) hitRateForDps = speedExact;
  if (eaHitTimeOverride !== undefined && eaHitTimeOverride > 0) hitRateForDps = 1 / eaHitTimeOverride;
  // Upstream PoB1 `act_dex.lua:6723` (`explosiveArrowFunc`): Barrage projectiles accelerate EA fuse
  // stacking above, so cancel out the sequential-projectile damage multiplier on Part 1/2 explosions.
  if (eaBarrageProjToCancel > 1) dpsMult /= eaBarrageProjToCancel;
  // Keep cycle frequency exact. MORE buckets would round 1/3 to 0.33.
  hitRateForDps *= strikesPerUse * repeatRate;
  if (instantSpell && !activeSkillData?.hitFrequency && !activeSkillData?.repeatFrequency) hitRateForDps = 0;
  if (cannotUseSkill || externalPreview) {
    hitRateForDps = 0;
    dpsMult = 0;
  }
  // Preserve the contribution of rare triggers through the DPS sum too.
  const roundDps = (value: number) => (speedExact > 0 && speedExact < 0.01 || value > 0 && value < 0.01)
    ? value : Math.round(value * 100) / 100;
  let hitDps = effectiveCanHit && !cannotUseSkill ? roundDps(averageDamage * hitRateForDps * dpsMult) : 0;

  // Impale DPS (PoB 1 CalcOffence.lua:5648-5680: 10% stored PRE-MITIGATION phys hit * (1 + impaleEffect) * impaleStacks,
  // mitigated by enemy armour against the combined impale hit + EnemyImpalePhysicalDamageReduction, capped at 75% PDR)
  const spellCritImpales = build.game === 'poe1' && !isAttack && skillDb.flag('SpellCritInflictsImpale', flags, kwFlags);
  // PoB 2 CalcOffence zeros both chances before computing even a single-hit preview.
  const canImpale = build.game === 'poe1' && effectiveCanHit && (isAttack || isSpell);
  const impaleChanceFor = (crit: boolean) => withTemporaryCondition(skillDb, 'CriticalStrike', crit, () =>
    Math.min(100, Math.max(0, skillDb.sum('BASE', crit ? ['ImpaleChance', 'ImpaleChanceOnCrit'] : 'ImpaleChance', flags, kwFlags))));
  const impaleChanceNonCrit = canImpale ? impaleChanceFor(false) : 0;
  const impaleChanceOnCrit = spellCritImpales ? 100 : canImpale ? impaleChanceFor(true) : 0;
  const impaleCritFrac = Math.min(1, Math.max(0, critChance / 100));
  const impaleChance = canImpale
    ? impaleChanceNonCrit * (1 - impaleCritFrac) + impaleChanceOnCrit * impaleCritFrac
    : 0;
  let impaleDps = 0;
  let impalePerHit = 0;
  if (canImpale && impaleChance > 0 && preMitigationHitByType.Physical > 0) {
    const bleedChanceForImpale = Math.min(
      1,
      Math.max(0, skillDb.sum('BASE', 'BleedChance', flags, kwFlags) / 100),
    );
    const impaleEffectOnBleed =
      skillDb.sum('INC', 'ImpaleEffectOnBleed', flags, kwFlags) * bleedChanceForImpale;
    const impaleEffectInc =
      skillDb.sum('INC', 'ImpaleEffect', flags, kwFlags) + impaleEffectOnBleed;
    const impaleEffectMore = Math.round(skillDb.more('ImpaleEffect', flags, kwFlags) * 100) / 100;
    const impaleStoredDamage = 0.1 * Math.max(0, 1 + impaleEffectInc / 100) * impaleEffectMore;
    const impaleAddDurMult =
      1 + Math.max(0, skillDb.sum('BASE', build.game === 'poe1' ? ['ImpaleAdditionalDurationChance', 'ImpaleAdditionalHitChance'] : 'ImpaleAdditionalDurationChance', flags, kwFlags)) / 100;
    const configImpaleStacks = groupEnemyDb.sum('BASE', 'Multiplier:ImpaleStacks');
    const maxImpaleHits = resolveImpaleMaxStacks(build.game,
      skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags), impaleAddDurMult, configImpaleStacks);
    const impaleHitDamageMod = impaleStoredDamage * maxImpaleHits;
    const storedHitAvg = preMitigationHitByType.Physical * fowAvgMult *
      (spellCritImpales && effectiveCritMultiplier > 0
        ? impaleCritFrac * (noCritExtra ? 1 : critMultiplier / 100) / effectiveCritMultiplier : 1);
    const impaleEnemyArmour = Math.max(
      0,
      (build.config.enemyArmour + groupEnemyDb.sum('BASE', 'Armour')) *
        Math.max(0, 1 + groupEnemyDb.sum('INC', 'Armour') / 100) *
        groupEnemyDb.more('Armour'),
    );
    const impaleArmourPdr =
      impaleEnemyArmour > 0 && impaleHitDamageMod * storedHitAvg > 0
        ? impaleEnemyArmour / (impaleEnemyArmour + ruleset.armourFormulaFactor * impaleHitDamageMod * storedHitAvg)
        : 0;
    const impaleBasePdr =
      (groupEnemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags) +
        skillDb.sum('BASE', 'EnemyImpalePhysicalDamageReduction', flags, kwFlags) +
        (build.game === 'poe1' && (build.config.rawInputs?.conditionEnemyCrushed ||
          skillDb.flag('CrushesEnemiesOnHit', flags, kwFlags) || groupEnemyDb.getEvalContext().conditions.Crushed) ? -15 : 0)) /
      100;
    const impaleResist = skillDb.flag('IgnoreEnemyImpalePhysicalDamageReduction', flags, kwFlags)
      ? 0
      : Math.min(0.75, Math.max(0, impaleBasePdr + impaleArmourPdr));
    // Upstream PoB1 CalcOffence.lua:5670-5672: Impale reflected damage taken uses `ModFlag.Hit` only
    // (excludes Attack/Melee-scoped modifiers like Intimidated's +10% Attack Damage Taken).
    const impalePhysTakenInc = groupEnemyDb.sum(
      'INC',
      ['DamageTaken', 'PhysicalDamageTaken', 'ReflectedDamageTaken'],
      ModFlag.Hit,
      0,
    );
    const impalePhysTakenMore = groupEnemyDb.more(
      ['DamageTaken', 'PhysicalDamageTaken', 'ReflectedDamageTaken'],
      ModFlag.Hit,
      0,
    );
    const impaleEnemyFactor =
      (1 - impaleResist) * Math.max(0, 1 + impalePhysTakenInc / 100) * impalePhysTakenMore;
    const impaleDmgMod = impaleHitDamageMod * impaleEnemyFactor * (impaleChance / 100);
    impalePerHit = storedHitAvg * impaleDmgMod * dpsMult * (hitChance / 100);
    impaleDps = Math.round(impalePerHit * hitRateForDps * 100) / 100;
  }

  // Authentic Ailments (Poison stacks, Mamba single-poison, Crimson Dance/Aggravated Bleed, Ignite) & skillData DoTs
  const wintertideAttachedLimit =
    build.game === 'poe1' && activeNameLower === 'wintertide brand'
      ? Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)))
      : 0;
  const hasCompiledDebuffDot = build.game === 'poe1' && skillDb.entriesByPrefix('PhysicalDot').some(([name, mods]) =>
    name === 'PhysicalDot' && mods.some(mod => mod.type === 'BASE' && mod.tags?.some(tag =>
      tag.type === 'Condition' && (tag.var === 'ReapDebuffIsFireDamage' || tag.var === 'ExsanguinateDebuffIsFireDamage'))));
  const mergedSkillData: Record<string, unknown> = {
    ...(activeSkillData ?? {}),
    ...(build.game === 'poe1' ? { dotIsArea: Boolean(activeSkillData?.dotIsArea),
      dotIsProjectile: Boolean(activeSkillData?.dotIsProjectile) } : {}),
    ...(wintertideAttachedLimit > 1 ? { dotMaxStacks: wintertideAttachedLimit } : {}),
    ...(!hasCompiledDebuffDot && Object.keys(specialSkillDmg.baseDotDps).length > 0
      ? {
          dotDamageByType: specialSkillDmg.baseDotDps,
          spellDmgAppliesToDot: specialSkillDmg.spellDmgAppliesToDot,
        }
      : {}),
  };
  let decayBonusUptime: number | undefined;
  if (build.game === 'poe2') {
    const flammability = baseFlammabilityDuration(build.tree.treeVersion);
    if (flammability !== undefined) mergedSkillData.baseFlammabilityDuration = flammability;
    const statLines = activeLevelEntry?.stats ?? activeDef.stats ?? [];
    if (effectiveSkillTypeSet.has('degenonlyspelldamage')) {
      mergedSkillData.spellDmgAppliesToDot = true;
    }
    const decayUptime = decaySummary?.hasInteraction ? decaySummary.uptimeRatio / 100 :
      ((build.config.conditionEnemyAlwaysDecayed ?? Boolean(build.config.rawInputs?.conditionEnemyAlwaysDecayed ??
        build.config.rawInputs?.conditionEnemyHasDecay)) ? 1 : 0);
    // Structured level data takes precedence over rounded display text, including
    // conditional bonuses. Remember the original keys before the text fallback runs.
    const structuredDotTypes = new Set(DAMAGE_TYPES.filter((dt) =>
      mergedSkillData[`${dt}Dot`] !== undefined || mergedSkillData[`${dt}DotIfDecay`] !== undefined ||
        mergedSkillData[`${dt}DotDecayBonus`] !== undefined));
    const structuredDecayBonusTypes = new Set(DAMAGE_TYPES.filter((dt) =>
      mergedSkillData[`${dt}DotIfDecay`] !== undefined || mergedSkillData[`${dt}DotDecayBonus`] !== undefined));
    for (const dt of DAMAGE_TYPES) {
      const bonus = mergedSkillData[`${dt}DotIfDecay`] ?? mergedSkillData[`${dt}DotDecayBonus`];
      if (typeof bonus === 'number' && bonus > 0) {
        mergedSkillData[`${dt}Dot`] = Number(mergedSkillData[`${dt}Dot`] ?? 0) + bonus * decayUptime;
        decayBonusUptime = decayUptime;
      }
    }
    for (const rawLine of statLines) {
      const line = rawLine.trim();
      if (/^Modifiers to Spell Damage apply to .*Damage over Time$/i.test(line)) {
        mergedSkillData.spellDmgAppliesToDot = true;
        continue;
      }
      const mDot = line.match(
        /^Deals\s+([\d.]+)\s+(Physical|Fire|Cold|Lightning|Chaos)\s+damage\s+per\s+second$/i,
      );
      if (mDot) {
        const dt = `${mDot[2]!.charAt(0).toUpperCase()}${mDot[2]!.slice(1).toLowerCase()}`;
        const dotKey = `${dt}Dot`;
        if (!structuredDotTypes.has(dt as DamageType)) {
          mergedSkillData[dotKey] = Number(mDot[1]);
        }
        continue;
      }
      const mDecayDot = line.match(
        /^Deals\s+\+([\d.]+)\s+(Physical|Fire|Cold|Lightning|Chaos)\s+damage\s+per\s+second\s+if\s+target\s+has\s+Decay$/i,
      );
      if (mDecayDot) {
        const dt = `${mDecayDot[2]!.charAt(0).toUpperCase()}${mDecayDot[2]!.slice(1).toLowerCase()}`;
        const dotKey = `${dt}Dot`;
        if (structuredDecayBonusTypes.has(dt as DamageType)) continue;
        const prev = typeof mergedSkillData[dotKey] === 'number' ? (mergedSkillData[dotKey] as number) : 0;
        mergedSkillData[dotKey] = prev + Number(mDecayDot[1]) * decayUptime;
        decayBonusUptime = decayUptime;
        continue;
      }
      if (/^Hits\s+(?:always\s+)?inflict\s+Poison$/i.test(line)) {
        const skillSrc = `Skill: ${activeDef.name.en}`;
        const alreadyHasSkillPoison = skillDb
          .calcStat('PoisonChance', flags, kwFlags | KeywordFlag.Poison)
          .sources.some((s) => s.source === skillSrc && s.type === 'BASE' && typeof s.value === 'number' && s.value >= 100);
        if (!alreadyHasSkillPoison) {
          skillDb.addMod({
            name: 'PoisonChance',
            type: 'BASE',
            value: 100,
            flags: ModFlag.Hit,
            keywordFlags: 0,
            source: skillSrc,
          });
        }
        continue;
      }
      const mDualPoison = line.match(
        /^Targets can be affected by \+(\d+) Poisons? from this Skill at the same time while you are Dual Wielding$/i,
      );
      if (mDualPoison) {
        const skillSrc = `Skill: ${activeDef.name.en}`;
        const alreadyHasDualStack = skillDb
          .entriesByPrefix('PoisonStacks')
          .some(([, mods]) => mods.some((m) => m.source === skillSrc && m.tags?.some((t) => t.type === 'Condition' && t.var === 'DualWielding')));
        if (!alreadyHasDualStack) {
          skillDb.addMod({
            name: 'PoisonStacks',
            type: 'BASE',
            value: Number(mDualPoison[1]),
            flags: 0,
            keywordFlags: KeywordFlag.Poison,
            source: skillSrc,
            tags: [{ type: 'Condition', var: 'DualWielding' }],
          });
        }
      }
    }
    if (activeDef.id === 'poe2_viperstrike') {
      const skillSrc = `Skill: ${activeDef.name.en}`;
      for (const [, mods] of skillDb.entriesByPrefix('AilmentMagnitude')) {
        for (let i = 0; i < mods.length; i++) {
          const m = mods[i]!;
          if ((m.source === skillSrc || m.source.startsWith(`${skillSrc} (`)) && m.keywordFlags === 0) {
            mods[i] = { ...m, keywordFlags: KeywordFlag.Poison };
          }
        }
      }
    }
  }
  if (fowAvgMult > 1) mergedSkillData.fistOfWarAilmentEffect = fowAvgMult;
  if (specialSkillDmg.ailmentMoreMult !== 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (specialSkillDmg.ailmentMoreMult - 1) * 100,
      flags: ModFlag.Ailment | ModFlag.Dot,
      keywordFlags: 0,
      source: `${activeDef.name.en} Ailment Multiplier`,
    });
  }
  if (specialSkillDmg.dotMoreMult !== 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (specialSkillDmg.dotMoreMult - 1) * 100,
      flags: ModFlag.Dot,
      keywordFlags: 0,
      source: `${activeDef.name.en} DoT Multiplier`,
    });
  }
  // Skills with inherent Ignite keyword in curated gems have at least 25% base ignite chance if none in cmods
  if (
    build.game === 'poe1' &&
    (kwFlags & KeywordFlag.Ignite) !== 0 &&
    skillDb.sum('BASE', 'IgniteChance', flags, kwFlags) === 0
  ) {
    skillDb.addMod({
      name: 'IgniteChance',
      type: 'BASE',
      value: 25,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: `Skill: ${activeDef.name.en}`,
    });
  }

  // PoE 1 Assassin: Noxious Strike (`5% increased Poison Duration for each Poison you have inflicted Recently`)
  if (build.game === 'poe1') {
    const perRecentPoison = skillDb.sum('BASE', 'PoisonDurationPerRecentPoison');
    const recentPoisons = Number(build.config.rawInputs?.multiplierPoisonAppliedRecently ?? 0);
    if (perRecentPoison > 0 && Number.isFinite(recentPoisons) && recentPoisons > 0) {
      skillDb.addMod({
        name: 'PoisonDuration',
        type: 'INC',
        value: perRecentPoison * recentPoisons,
        flags: 0,
        keywordFlags: 0,
        source: 'Tree: Noxious Strike',
      });
    }
  }

  const baseRangeByType: Record<DamageType, [number, number]> = {
    Physical: [finalBaseMin.Physical, finalBaseMax.Physical],
    Lightning: [finalBaseMin.Lightning, finalBaseMax.Lightning],
    Cold: [finalBaseMin.Cold, finalBaseMax.Cold],
    Fire: [finalBaseMin.Fire, finalBaseMax.Fire],
    Chaos: [finalBaseMin.Chaos, finalBaseMax.Chaos],
  };
  const hitsPerUseForAilments = Math.max(1, dpsMult * (doubleHitsDualWield ? 2 : 1));
  // Expected value of poison's chance to deal 100% more damage; the chance modifier
  // carries its own condition (e.g. Master Toxicist requires UsingFlask).
  if (build.game === 'poe1') {
    const poisonDoubleChance = Math.min(100, Math.max(0,
      skillDb.sum('BASE', 'PoisonDoubleDamageChance', flags, kwFlags | KeywordFlag.Poison)));
    if (poisonDoubleChance > 0) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: poisonDoubleChance,
        flags: 0, keywordFlags: KeywordFlag.Poison, source: 'Poison double damage chance' });
    }
  }
  // A non-hitting damage skill may still carry an intrinsic ailment, such as a poison cloud or fakeHit ground.
  const hasAilmentDamageSource =
    (build.game === 'poe1' && !utilitySpell) ||
    (build.game === 'poe2' && !activationOnly && !castingBuff && !castingBuffPart && !placingForge && !placingTotem && !explicitHitFalsePoe2 &&
      (effectiveCanHit || effectiveSkillTypeSet.has('damage') || effectiveSkillTypeSet.has('hit'))) ||
    isFakeHitPoe2;
  const hasHitTimeOverride =
    typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0;
  const previewTrigger = effectiveSkillTypeSet.has('triggered') && triggerRate === undefined &&
    (build.game === 'poe1' || activeDef.id === 'poe2_smashtosmithereens' ||
      activeDef.id === 'poe2_thestarsanswercometplayer');
  const selfCastCooldownDisablesAvg =
    Boolean(baseSkillCooldown > 0) && !previewTrigger &&
    !isTrapSkill &&
    !isMineSkill &&
    !(build.game === 'poe2' && Boolean(activeSkillData?.channelRelease));
  const warcryMaxHitShowAvg =
    (build.game === 'poe2' || isExertableMelee) &&
    Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
        String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
  const continuousThrow = build.game === 'poe1' && (isTrapSkill || isMineSkill) &&
    baseSkillCooldown <= 0 && !activeSkillData?.trapCooldown;
  const defaultShowAverage = (instantSpell && Boolean(activeSkillData?.showAverage)) || (externalPreview && (Boolean(activeSkillData?.showAverage) ||
    activeDef.id === 'poe2_triggeredexplosivetransmutationexplosionplayer' ||
    activeDef.id === 'poe2_triggeredelementaldischargeplayer')) || !continuousThrow &&
    activeDef.id !== 'poe2_infernalstep' &&
    !hollowFormChannel && !sustainedFocus && !sustainedResonance &&
    (Boolean(activeSkillData?.showAverage) || warcryMaxHitShowAvg) &&
    triggerRate === undefined &&
    (!isPoe2CrossbowNonGrenade || effectiveSkillTypeSet.has('activeblock')) &&
    (!hasHitTimeOverride || previewTrigger || (build.game === 'poe1' && Boolean(activeSkillData?.requiresManaReservation))) &&
    (!selfCastCooldownDisablesAvg || (build.game === 'poe1' && Boolean(activeSkillData?.requiresManaReservation)));
  const heraldStormInterval = activeSkillData?.repeatFrequency;
  const heraldStormSpeed = activeDef.id === 'poe1_heraldofthunder' && hitRateForDps > 0 &&
    typeof heraldStormInterval === 'number' && heraldStormInterval > 0
    ? Math.round(hitRateForDps * 100) / 100 : undefined;
  const isPoe1InstantBuffDisplayZeroSpeed =
    build.game === 'poe1' &&
    heraldStormSpeed === undefined &&
    !isAttack &&
    effectiveSkillTypeSet.has('instant') &&
    effectiveSkillTypeSet.has('buff') &&
    triggerRate === undefined;
  const defaultDisplaySpeed = heraldStormSpeed ?? (isPoe1InstantBuffDisplayZeroSpeed ? 0 : speed);
  // A sustained storm has a hit interval but no player cast clock. Its
  // capacity says nothing about simultaneous coverage of a single target.
  const storm = activeDef.id === 'poe2_stormcaster';
  const presentation = resolveOffencePresentation({
    game: build.game, activeDef, activeSkillData, effectiveSkillTypeSet, isAttack,
    externalPreview, effCooldown, hitRateForDps,
    defaultShowAverage: storm || defaultShowAverage ||
      (nativeAction?.zeroTime && speedExact === 0 && Boolean(activeDef.skillData?.showAverage) && !isFakeHitPoe2) ||
      (nativeAction !== undefined && speedExact === 0 && Boolean(activeSkillData?.showAverage) && effectiveSkillTypeSet.has('inbuilttrigger') && triggerRate === undefined),
    defaultDisplaySpeed: storm ? 0 : defaultDisplaySpeed,
  });
  const { displaySpeed } = presentation;
  const dotInput = {
    game: build.game,
    skillDb,
    enemyDb: groupEnemyDb,
    baseDamageByType: hasAilmentDamageSource ? finalBaseAvg : {},
    baseDamageRangeByType: hasAilmentDamageSource ? baseRangeByType : undefined,
    baseDamagePacketsByType: hasAilmentDamageSource ? packets : undefined,
    preMitigationHitByType: hasAilmentDamageSource ? preMitigationHitByType : undefined,
    hitDamageRangeByType: hasAilmentDamageSource ? damageByType : undefined,
    flags,
    keywordFlags: kwFlags,
    speed: presentation.ailmentRate,
    singleApplicationPreview: presentation.ailmentSinglePreview,
    isGrenade: build.game === 'poe2' && effectiveSkillTypeSet.has('grenade'),
    hitChancePct: hitChance,
    critChancePct: critChance,
    critMultiplierPct: critMultiplier,
    ...(build.game === 'poe1' ? { rawCritMultiplierPct: rawPoe1CritMulti -
      (isPoe1PerfectAgony ? groupEnemyDb.sum('BASE', 'SelfCritMultiplier', flags, kwFlags) : 0) } : {}),
    hitsPerUse: hitsPerUseForAilments,
    isAttack,
    // PoB1 applies generic skill duration to poison only for poisonIsSkillEffect
    // (e.g. Viper Strike), not merely because the skill has a duration (Caustic Arrow).
    skillHasDurationTag: build.game !== 'poe1' && effectiveSkillTypeSet.has('duration'),
    skillData:
      Object.keys(mergedSkillData).length > 0
        ? {
            ...mergedSkillData,
            ...(activeDef.skillData?.dotIsProjectile ? { dotIsProjectile: true } : {}),
            ...(activeDef.skillData?.dotIsArea ? { dotIsArea: true } : {}),
          }
        : undefined,
    enemyConfig: {
      enemyLevel: build.config.enemyLevel,
      enemyFireResist: build.config.enemyFireResist,
      enemyColdResist: build.config.enemyColdResist,
      enemyLightningResist: build.config.enemyLightningResist,
      enemyChaosResist: build.config.enemyChaosResist,
      enemyArmour: build.config.enemyArmour,
      enemyEvasion: build.config.enemyEvasion,
      enemyAggravatedBleed: build.game === 'poe2' && Boolean(build.config.rawInputs?.conditionBleedAggravated),
    },
  } as Parameters<typeof computeAuthenticAilmentAndSkillDots>[0];
  const dotResult = computeAuthenticAilmentAndSkillDots(dotInput);
  if (build.game === 'poe2' && hands && handPackets && hasAilmentDamageSource && !/^0[._]/.test(build.tree.treeVersion)) {
    const handDots = hands.map(({ db, flags: handFlags, hit }, index) =>
      computeAuthenticAilmentAndSkillDots({
        ...dotInput, skillDb: db, flags: handFlags, baseDamagePacketsByType: handPackets[index],
        preMitigationHitByType: hit.preMitigationHitByType, hitDamageRangeByType: hit.damageByType,
        hitChancePct: handHitChances?.[index] ?? hitChance, critChancePct: hit.critChance,
        critMultiplierPct: hit.critMultiplier,
      }));
    const maxStacks = skillDb.override('IgniteStacksMax', flags, kwFlags) ??
      1 + skillDb.sum('BASE', 'AdditionalIgniteStack', flags, kwFlags);
    dotResult.ignite = combineWeaponIgnites(handDots[0]!.ignite, handDots[1]!.ignite,
      skillDb.getEvalContext().multipliers.IgniteStacks ?? 1, maxStacks);
    // A local bleed chance remains associated with the damage of its own weapon.
    if (hands.some(({ db, flags: handFlags }) => db.sum('BASE', 'BleedChance', handFlags, kwFlags) !==
        skillDb.sum('BASE', 'BleedChance', flags, kwFlags))) {
      const [{ bleed: main }, { bleed: off }] = handDots as [typeof dotResult, typeof dotResult];
      const stronger = main.totalDps >= off.totalDps ? main : off;
      dotResult.bleed = { ...stronger, chancePct: (main.chancePct + off.chancePct) / 2 };
    }
  }

  const DOT_DPS_CAP = 35_791_394; // floor((2^31 - 1) / 60), shared by both games
  const dealNoDot = (build.game === 'poe2' && skillDb.flag('DealNoDoT', flags, kwFlags)) || cannotUseSkill;
  const capPoe1Dot = (v: number) => dealNoDot ? 0 : Math.min(DOT_DPS_CAP, v);
  const igniteDps = capPoe1Dot(dotResult.ignite.totalDps);
  const bleedDps = capPoe1Dot(dotResult.bleed.totalDps);
  const poisonDps = capPoe1Dot(dotResult.poison.totalDps);
  const spellDotDps = capPoe1Dot(dotResult.skillDot.totalDps);
  const causticGroundDps = capPoe1Dot(dotResult.causticGroundDps ?? 0);
  const burningGroundDps = capPoe1Dot(dotResult.burningGroundDps ?? 0);

  // Mirage Archer, Sacred Wisps & General's Cry CombinedDPS contribution (CalcMirages.lua / CalcOffence.lua)
  let { generalsCryHitDps, generalsCryImpaleDps, mirageAndWispsHitDps, mirageAndWispsPoisonDps } = computeMirageContributions({
    build, hitDps, impaleDps, poisonDps,
    skillDb, compatibleSupportNames, flags, kwFlags,
    activeSkillData, generalsCry, avgHitWithCrit, activeNameLower,
    hitRateForDps, speedExact, dpsMult,
    hitChance,
  });

  hitDps = cannotUseSkill ? 0 : (generalsCryHitDps ?? hitDps);
  impaleDps = cannotUseSkill ? 0 : (generalsCryImpaleDps ?? impaleDps);
  if (cannotUseSkill) {
    mirageAndWispsHitDps = 0;
    mirageAndWispsPoisonDps = 0;
  }

  // Culling Strike Multiplier (PoB1 CalcOffence.lua:3345-3352 & PoB2 CalcOffence.lua:4069-4079): requires a hitting skill
  const effHitRateForCull = Math.max(0, hitRateForDps * dpsMult * (hitChance / 100));
  let cullPct = 0;
  if (!effectiveCanHit || avgHitWithCrit <= 0 || cannotUseSkill) {
    cullPct = 0;
  } else if (build.game === 'poe2') {
    const enemyRarityThreshold = build.config.enemyIsBoss !== 'None' ? 5 : 30;
    const critCullOverride = skillDb.override('CriticalCullPercent', flags, kwFlags);
    const hasCritCull =
      skillDb.flag('CritCanCull', flags, kwFlags) ||
      skillDb.flag('CritCullingStrike', flags, kwFlags);
    let critCull = critCullOverride ?? (hasCritCull ? enemyRarityThreshold : 0);
    if (critCull > 0 && effHitRateForCull > 0) {
      critCull = Math.min(critCull, critCull * (1 - Math.pow(Math.max(0, 1 - critChance / 100), effHitRateForCull)));
    }
    const regCullOverride = skillDb.override('CullPercent', flags, kwFlags);
    const hasRegCull =
      skillDb.flag('CanCull', flags, kwFlags) ||
      skillDb.flag('CullingStrike', flags, kwFlags) ||
      compatibleSupportNames.has('culling strike') ||
      compatibleSupportNames.has('culling strike i') ||
      compatibleSupportNames.has('culling strike ii');
    const regCull = regCullOverride ?? (hasRegCull ? enemyRarityThreshold : 0);
    const incCullMult = Math.max(0, 1 + skillDb.sum('INC', 'CullPercent', flags, kwFlags) / 100);
    cullPct = Math.min(90, Math.max(critCull, regCull) * incCullMult);
  } else {
    const critCullBase = Math.max(
      skillDb.max('CriticalCullPercent', flags, kwFlags) ?? 0,
      skillDb.sum('BASE', 'CriticalCullPercent', flags, kwFlags),
      skillDb.flag('CritCullingStrike', flags, kwFlags) ? 10 : 0,
    );
    const critCull =
      critCullBase > 0 && effHitRateForCull > 0
        ? Math.min(
            critCullBase,
            critCullBase * (1 - Math.pow(Math.max(0, 1 - critChance / 100), effHitRateForCull)),
          )
        : 0;
    const regCull = Math.max(
      skillDb.max('CullPercent', flags, kwFlags) ?? 0,
      skillDb.sum('BASE', 'CullPercent', flags, kwFlags),
      skillDb.sum('BASE', 'CullingStrikeThreshold', flags, kwFlags),
      skillDb.flag('CullingStrike', flags, kwFlags) || compatibleSupportNames.has('culling strike') ||
        /^power siphon(?: of|$)/.test(activeNameLower) ? 10 : 0,
    );
    cullPct = Math.min(90, Math.max(critCull, regCull));
  }
  const cullMult = cullPct > 0 ? 100 / (100 - cullPct) : 1;
  const enemyReservationPct = build.game === 'poe2'
    ? Math.min(99, Math.max(0, groupEnemyDb.sum('BASE', 'LifeReservationPercent', flags, kwFlags)))
    : 0;
  const reservationDpsMult = cannotUseSkill ? 1 : 100 / (100 - enemyReservationPct);

  const pureNonHitDotPoe2 =
    build.game === 'poe2' &&
    !effectiveCanHit &&
    spellDotDps + igniteDps + bleedDps + poisonDps + causticGroundDps + burningGroundDps > 0;
  // The cloud's synthetic attack supplies poison damage but has no average hit to display.
  // Other fake hits (e.g. Incinerate) still follow their own display mode.
  const poisonWithoutHitPoe2 = isFakeHitPoe2 && isAttack && poisonDps > 0 &&
    (effectiveSkillTypeSet.has('createsgascloud') || activeSkillData?.poisonsWithoutHit ||
      activeSkillData?.poisonDurationIsSkillDuration);
  const showAverage = presentation.showAverage && (externalPreview ||
    ((!pureNonHitDotPoe2 || effectiveSkillTypeSet.has('channel')) && !poisonWithoutHitPoe2));
  // Upstream PoB 2 CalcOffence.lua:4819: fakeHit damage feeds ailments only; AverageHit and HitDPS are 0.
  const effectiveAvgHit = isFakeHitPoe2 || cannotUseSkill ? 0 : avgHitWithCrit;
  const effectiveHitDps = isFakeHitPoe2 || cannotUseSkill ? 0 : hitDps;
  const avgDamagePerHit = effectiveAvgHit ? Math.round(averageDamage * 100) / 100 : 0;
  const showAvgImpalePerHit = showAverage && !cannotUseSkill ? impalePerHit / whirlingStrikes : 0;
  if (showAverage) impaleDps = Math.round(showAvgImpalePerHit * 100) / 100;
  const totalDps = showAverage
    ? Math.round((avgDamagePerHit + showAvgImpalePerHit) * cullMult * reservationDpsMult * whirlingStrikes * 100) / 100
    : roundDps(
        (effectiveHitDps +
          impaleDps +
          mirageAndWispsHitDps +
          Math.min(
            DOT_DPS_CAP,
            igniteDps +
              bleedDps +
              poisonDps +
              mirageAndWispsPoisonDps +
              spellDotDps +
              causticGroundDps +
              burningGroundDps,
          )) *
          cullMult * reservationDpsMult,
      );
  const manaCost = resolvedManaCost;
  const manaPerSecond =
    resolvedManaPerSecond !== undefined
      ? resolvedManaPerSecond
      : Math.round(manaCost * displaySpeed * 10) / 10;
  const dotCanStack = Boolean(
    activeSkillData?.dotCanStack ||
      skillDb.flag('DotCanStack', flags, kwFlags) ||
      (skillDb.flag('DotCanStackAsTotems', flags, kwFlags) && (kwFlags & KeywordFlag.Totem) !== 0),
  );

  const isProjectileSkill = Boolean(
    (flags & ModFlag.Projectile) !== 0 ||
      effectiveSkillTypeSet.has('projectile') ||
      activeDef.tags.some((tag) => tag.toLowerCase() === 'projectile'),
  );
  const secondaryProjectileCount =
    build.game === 'poe1' &&
    (activeNameLower === 'tornado shot' || activeNameLower === 'tornado shot of cloudburst')
      ? Math.max(0, Math.round(skillDb.sum('BASE', 'tornadoShotSecondaryProjectiles', flags, kwFlags) || 3))
      : undefined;
  const innateBaseDamageSource = isAttack
    ? isShieldOffHandAttack
      ? activeWeapons.off
        ? `Item (${getWeaponSlotsForSet(build.activeWeaponSet).off}): ${activeWeapons.off.name}`
        : `Skill: ${activeDef.name.en}`
      : isUnarmedConcoction
        ? `Skill: ${activeDef.name.en}`
        : isDualWield && activeWeapons.main && activeWeapons.off && !forceMainHand
          ? `Dual Wield (${activeWeapons.main.name} + ${activeWeapons.off.name})`
          : activeWeapons.main
            ? `Item (${mainSlotLabel}): ${activeWeapons.main.name}`
            : 'Unarmed Base Damage'
    : `Skill: ${activeDef.name.en}`;
  // Hit mitigation already floors PoE 2 elemental penetration at zero while
  // preserving negative resistance. Report only the resistance penetrated so
  // the numeric summary stays finite for Lua's math.huge and compact sentinels.
  const dominantType = critHitResult.dominantDamageType;
  const infinitePenetration = build.game === 'poe2' && includeBreakdowns &&
    (dominantType === 'Fire' || dominantType === 'Cold' || dominantType === 'Lightning') &&
    (critHitResult.penetrationByType[dominantType] ?? 0) >= 1e9;
  if (infinitePenetration) {
    critHitResult.penetrationByType[dominantType] =
      Math.max(0, Math.min(75, critHitResult.enemyResistByType[dominantType] ?? 0));
  }
  const breakdownBundle = includeBreakdowns
    ? buildOffenceBreakdowns({
        build,
        skillDb,
        groupEnemyDb,
        flags,
        kwFlags,
        isAttack,
        activeNameLower,
        speed: build.game === 'poe2' && release ? release.speed : displaySpeed,
        baseSpeed: displaySpeed > 0 ? speedBreakdownMeta.effectiveBaseSpeed : 0,
        speedBreakdownMeta: isPoe1InstantBuffDisplayZeroSpeed
          ? {
              ...speedBreakdownMeta,
              triggerKind: undefined,
              triggerLabel: undefined,
              triggerLabelZh: undefined,
              triggerLabelZhTw: undefined,
              triggerRate: undefined,
              zeroSpeedReason: 'instant_buff',
            }
          : build.game === 'poe2' && release
            ? {
                ...speedBreakdownMeta,
                triggerKind: 'poe2_meta',
                triggerRate: release.speed,
                triggerLabel: 'Plague Bearer Discharge',
                triggerLabelZh: '瘟疫使者释放',
                triggerLabelZhTw: '病疫之難釋放',
              }
            : speedBreakdownMeta,
        hitChance,
        ...(accuracyRating !== undefined ? { accuracyRating } : {}),
        ...(effectiveEnemyEvasion !== undefined ? { enemyEvasion: effectiveEnemyEvasion } : {}),
        cannotBeEvaded,
        isProjectileSkill,
        ...(isProjectileSkill ? { projectileCount: projCount } : {}),
        ...(secondaryProjectileCount !== undefined ? { secondaryProjectileCount } : {}),
        baseDamageByType: {
          Physical: { min: finalBaseMin.Physical, max: finalBaseMax.Physical },
          Fire: { min: finalBaseMin.Fire, max: finalBaseMax.Fire },
          Cold: { min: finalBaseMin.Cold, max: finalBaseMax.Cold },
          Lightning: { min: finalBaseMin.Lightning, max: finalBaseMax.Lightning },
          Chaos: { min: finalBaseMin.Chaos, max: finalBaseMax.Chaos },
        },
        preFlatBaseDamageByType: computeOffenceBaseDamageResult.preFlatBaseDamageByType,
        innateBaseDamageSource,
        addedDamageEffectiveness: computeOffenceBaseDamageResult.effectiveness,
        flatScaleByType: computeOffenceBaseDamageResult.flatScaleByType,
        doubleHitsDualWield,
        critResult: critHitResult,
        weaponHands: hands,
        appliedItemSupports,
      })
    : undefined;

  if (heraldStormSpeed !== undefined && typeof heraldStormInterval === 'number' && breakdownBundle) {
    const row = breakdownBundle.offenceBreakdowns.find(row => row.section === 'offence_speed');
    if (row) {
      // Query the same frequency modifiers used by computeProxySequence.
      const frequency = skillDb.calcStat(['HeraldStormFrequency', 'HeraldOfThunderHitFrequency', 'HitRate'], flags, kwFlags);
      row.label = 'Storm Hit Frequency';
      row.labelZh = '风暴击中频率';
      row.labelZhTw = '風暴擊中頻率';
      delete row.note;
      delete row.noteZh;
      delete row.noteZhTw;
      row.base = 1 / heraldStormInterval;
      row.incPct = frequency.incPct;
      row.moreMultiplier = frequency.moreMultiplier;
      row.total = heraldStormSpeed;
      row.sources = [
        { source: activeDef.name.en, type: 'BASE', value: row.base },
        ...frequency.sources.filter(source => source.type === 'INC' || source.type === 'MORE'),
      ];
      row.formulaSteps = scalingSteps(row);
    }
  }
  if (build.game === 'poe2' && activeSkillData?.singleSandDisk && breakdownBundle) {
    const row = breakdownBundle.offenceBreakdowns.find(r => r.section === 'offence_speed');
    if (row) {
      row.note = [row.note, activeSkillData.infoMessage].filter(Boolean).join(' · ');
      row.noteZh = [row.noteZh, '单个沙盘的每秒伤害'].filter(Boolean).join(' · ');
      row.noteZhTw = [row.noteZhTw, '單個沙盤的每秒傷害'].filter(Boolean).join(' · ');
    }
  }
  if (infinitePenetration && breakdownBundle) {
    const row = breakdownBundle.offenceBreakdowns.find(r => r.label === `${dominantType} Penetration & Enemy Res`);
    for (const source of row?.sources ?? []) {
      if (typeof source.value === 'number' && source.value >= 1e9) source.value = '∞';
    }
  }
  const isProxySkillForLeech = (build.game === 'poe1' && (isTrapSkill || isMineSkill)) || effectiveSkillTypeSet.has('totem');
  let rawLifeLeechPerSec = 0;
  let rawEsLeechPerSec = 0;
  let poe2: Poe2Leech[] | undefined;
  if (build.game === 'poe2') {
    poe2 = !isFakeHitPoe2 && effectiveCanHit ? computePoe2Leech({
      db: skillDb, enemy: groupEnemyDb, hands: hands ?? [{ db: skillDb, flags, hit: critHitResult }],
      kw: kwFlags, enemyLevel: build.config.enemyLevel,
      source: isTrapSkill ? 'trap' : isMineSkill ? 'mine' : !isAttack ? 'skill' : !hands && weaponStats?.twoHanded ? 'twoHand' : 'weapon',
      simultaneous: Boolean(activeSkillData?.doubleHitsWhenDualWielding),
      combined: Boolean(activeSkillData?.combinesHitsWhenDualWielding),
      showAverage, hitRate: hitRateForDps * dpsMult * hitChance / 100, totem: isProxySkillForLeech,
    }) : [];
  } else if (effectiveHitDps > 0) {
    const totalAvgHitByType = DAMAGE_TYPES.reduce(
      (sum, dt) => sum + (damageByType[dt].min + damageByType[dt].max) * 0.5,
      0,
    );
    if (isProxySkillForLeech) {
      if (!skillDb.flag('CannotLeechLife', flags, kwFlags) && !skillDb.flag('CannotGainLife', flags, kwFlags)) {
        const toPlayerPct = skillDb.sum('BASE', 'DamageLifeLeechToPlayer', flags, kwFlags);
        rawLifeLeechPerSec = hitDps * (toPlayerPct / 100);
      }
    } else {
      const canLeechLife =
        !skillDb.flag('CannotLeechLife', flags, kwFlags) && !skillDb.flag('CannotGainLife', flags, kwFlags);
      const canLeechEs =
        !skillDb.flag('CannotLeechEnergyShield', flags, kwFlags) &&
        !skillDb.flag('CannotGainEnergyShield', flags, kwFlags);
      const genericLifeLeechPct = canLeechLife
        ? skillDb.sum('BASE', ['LifeLeech', 'DamageLifeLeech', 'DamageLeech'], flags, kwFlags)
        : 0;
      const genericEsLeechPct = canLeechEs
        ? skillDb.sum('BASE', ['EsLeech', 'EnergyShieldLeech', 'DamageEnergyShieldLeech'], flags, kwFlags)
        : 0;
      for (const dt of DAMAGE_TYPES) {
        const share =
          totalAvgHitByType > 0
            ? ((damageByType[dt].min + damageByType[dt].max) * 0.5) / totalAvgHitByType
            : dt === 'Physical'
              ? 1
              : 0;
        if (share <= 0) continue;
        const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
        if (canLeechLife) {
          const dtLifePct =
            genericLifeLeechPct +
            skillDb.sum(
              'BASE',
              isEle ? [`${dt}DamageLifeLeech`, 'ElementalDamageLifeLeech'] : `${dt}DamageLifeLeech`,
              flags,
              kwFlags,
            );
          if (dtLifePct > 0) rawLifeLeechPerSec += hitDps * share * (dtLifePct / 100);
        }
        if (canLeechEs) {
          const dtEsPct =
            genericEsLeechPct +
            skillDb.sum(
              'BASE',
              isEle
                ? [`${dt}DamageEnergyShieldLeech`, 'ElementalDamageEnergyShieldLeech']
                : `${dt}DamageEnergyShieldLeech`,
              flags,
              kwFlags,
            );
          if (dtEsPct > 0) rawEsLeechPerSec += hitDps * share * (dtEsPct / 100);
        }
      }
    }
  }
  const instantLifeLeechPct = Math.min(
    100,
    Math.max(
      0,
      skillDb.flag('InstantLifeLeech', flags, kwFlags)
        ? 100
        : skillDb.sum('BASE', ['InstantLifeLeech', 'LifeInstantLeechPct', 'InstantLeechPct'], flags, kwFlags),
    ),
  );

  const offenceOutput: CalcOffenceOutput = {
      ...(hybridMinionOffence ? { minionOffence: hybridMinionOffence } : {}),
      ...(corruptedBlood !== undefined ? { corruptedBlood } : {}),
      ...(wardCost > 0 ? { wardCost } : {}),
      ...(storedUses !== undefined ? { storedUses } : {}),
      ...(build.game === 'poe2' && Number(activeSkillData?.fireDamagePerFlame) > 0
        ? computePoe2SacrificialFlameHit(skillDb, _defence, Number(activeSkillData?.fireDamagePerFlame)) : {}),
      ...(decaySummary?.hasInteraction ? {
        ...(Number(decaySummary.perSkillInflicted[activeDef.id]) > 0
          ? { decayInflicted: decaySummary.perSkillInflicted[activeDef.id] } : {}),
        decayInflictedTotal: decaySummary.inflictedTotal,
        decayRemovedTotal: decaySummary.removedTotal,
        decayUptimeRatio: decaySummary.uptimeRatio,
        ...(decayBonusUptime !== undefined ? { decayBonusUptime } : {}),
      } : {}),
      ...enemyChill,
      mainSkillName: standaloneStorm ? getGemById('poe2', hailstorm.gemId)!.name : activeDef.name,
      ...(chosenActiveInst?.instanceId ? { mainSkillGemInstanceId: chosenActiveInst.instanceId } : {}),
      mainSkillLevel: activeLevel,
      mainSkillBaseLevel: activeBaseLevel,
      mainSkillQuality: activeQuality,
      mainSkillBaseQuality: activeBaseQuality,
      ...(globalSkillQualityBonus > 0 ? { globalSkillQualityBonus } : {}),
      skillType: isAttack ? 'Attack' : 'Spell',
      ...(build.game === 'poe2' || areaOfEffectMod !== 1 ? { areaOfEffectMod } : {}),
      ...(movementSpeedWhileUsingSkillPercent !== undefined ? { movementSpeedWhileUsingSkillPercent } : {}),
      ...(build.game === 'poe2' && (kwFlags & KeywordFlag.Totem) !== 0 && skillDb.getEvalContext().stats.ActiveTotemLimit !== undefined
        ? { activeTotemLimit: skillDb.getEvalContext().stats.ActiveTotemLimit } : {}),
      ...(minionRevivalTime !== undefined ? { minionRevivalTime } : {}),
      ...(thornsPhysicalMin > 0 || thornsPhysicalMax > 0 ? { thornsPhysicalMin, thornsPhysicalMax } : {}),
      ...(poe2MetaResolution?.energy ? {
        maxEnergy: poe2MetaResolution.energy.maxEnergy,
        energyPerSecond: poe2MetaResolution.energy.energyPerSecond,
        triggerRateCap: poe2MetaResolution.energy.triggerRateCap,
        ...(poe2MetaResolution.energy.triggerSource ? { triggerSource: poe2MetaResolution.energy.triggerSource } : {}),
        energyCostTotal: poe2MetaResolution.energy.energyCostTotal,
        ...(poe2MetaResolution.energy.triggerInfoMessage ? { triggerInfoMessage: poe2MetaResolution.energy.triggerInfoMessage } : {}),
      } : {}),
      damageByType: selfDamageBlocked || castingBuff || castingBuffPart || nativeAction?.castOnly || activationOnly ? emptyRanges : damageByType,
      averageHit: Math.round(effectiveAvgHit * 100) / 100,
      ...(build.game === 'poe2' ? {
        averageBurstHits, averageBurstDamage: effectiveAvgHit ? averageDamage * averageBurstHits : 0,
      } : {}),
      speed: displaySpeed,
      // Keep the displayed cadence stable while retaining fractional rates
      // for support comparisons (e.g. 1/12 divided by 1/6).
      ...(build.game === 'poe2' && effCooldown && speedExact > 0 && speedExact < 1 && displaySpeed === speed
        ? { cooldownUseRate: speedExact } : {}),
      ...(build.game === 'poe2' ? {
        ...release,
        gasCloudPoison: Boolean(activeSkillData?.gasCloudPoison),
        necroticPoison: Boolean(activeSkillData?.necroticPoison),
        poisonStacksMax: dotResult.poison.maxStacks,
        poisonDpsUnmitigated: dealNoDot ? 0 : dotResult.poison.unmitigatedDps,
        areaOfEffectRadius: Math.floor((Number(activeSkillData?.radius ?? 0) + skillDb.sum('BASE', 'AreaOfEffect', flags, kwFlags)) * Math.sqrt(areaOfEffectMod)),
      } : {}),
      critChance,
      preEffectiveCritChance: critHitResult.preEffectiveCritChance,
      critMultiplier,
      hitChance,
      ...(isAttack && accuracyRating !== undefined ? { accuracyRating } : {}),
      ...(isAttack && effectiveEnemyEvasion !== undefined ? { enemyEvasion: effectiveEnemyEvasion } : {}),
      ...(isAttack && cannotBeEvaded ? { cannotBeEvaded: true } : {}),
      ...(isProjectileSkill ? { projectileCount: projCount } : {}),
      ...(secondaryProjectileCount !== undefined ? { secondaryProjectileCount } : {}),
      ...(critHitResult.doubleDamageChance > 0 ? { doubleDamageChance: critHitResult.doubleDamageChance } : {}),
      ...(breakdownBundle
        ? {
            offenceSummary: breakdownBundle.offenceSummary,
            offenceBreakdowns: breakdownBundle.offenceBreakdowns,
          }
        : {}),
      effectiveCritMultiplier: Math.round(effectiveCritMultiplier * 100) / 100,
      hitDps: effectiveHitDps,
      ...(impaleDps > 0 ? { impaleDps } : {}),
      igniteDps,
      bleedDps,
      poisonDps,
      totalDps,
      ...(showAverage ? { showAverage: true } : {}),
      ...(triggerRate !== undefined ? { triggerRate } : {}),
      ...(triggerRateCap !== undefined ? { triggerRateCap } : {}),
      manaCost,
      manaPerSecond,
      energyShieldCost: resolvedEnergyShieldCost,
      energyShieldPercentCost: resolvedEnergyShieldPercentCost,
      energyShieldPercentPerSecond: resolvedEnergyShieldPercentPerSecond,
      ...(resolvedManaPerSecond !== undefined ? {
        lifePerSecond: resolvedLifePerSecond,
        energyShieldPerSecond: resolvedEnergyShieldPerSecond,
      } : {}),
      ...(resolvedLifeCost > 0 ? { lifeCost: resolvedLifeCost } : {}),
    };
  mainSkillLeechMetaByOffence.set(offenceOutput, {
    poe2,
    rawLifeLeechPerSec,
    rawEsLeechPerSec,
    instantLifeLeechPct,
  });
  if (build.game === 'poe2' && includeBreakdowns) {
    mainSkillAilmentMetaByOffence.set(offenceOutput, { skillDb, enemyDb: groupEnemyDb, flags, keywordFlags: kwFlags });
  }

  const canTriggerOnHit =
    (effectiveCanHit ||
      (build.game === 'poe2' &&
        isPoe2DegenOnly &&
        !explicitHitFalsePoe2 &&
        (activeDef.modFlags & ModFlag.Hit) !== 0)) &&
    !isFakeHitPoe2;
  const triggerHitRate = canTriggerOnHit ? (hitRateForDps * hitChance) / 100 : 0;
  let poe2HitAilments: ReturnType<typeof calcPoe2HitAilments> | undefined;
  const resolveHitAilments = () => {
    if (build.game !== 'poe2' || !canTriggerOnHit) return undefined;
    if (poe2HitAilments) return poe2HitAilments;
    if (hands?.length !== 2) {
      poe2HitAilments = evaluateHitAilments(skillDb, flags, critHitResult);
      return poe2HitAilments;
    }
    const main = evaluateHitAilments(hands[0]!.db, hands[0]!.flags, hands[0]!.hit);
    const off = evaluateHitAilments(hands[1]!.db, hands[1]!.flags, hands[1]!.hit);
    const combinedShockChance = main.shockChance + off.shockChance;
    poe2HitAilments = {
      freezeBuildup: (main.freezeBuildup + off.freezeBuildup) / 2,
      electrocuteBuildup: (main.electrocuteBuildup + off.electrocuteBuildup) / 2,
      heavyStunBuildup: (main.heavyStunBuildup + off.heavyStunBuildup) / 2,
      pinBuildup: (main.pinBuildup + off.pinBuildup) / 2,
      shockChance: combinedShockChance / 2,
      shockMagnitude: combinedShockChance > 0
        ? (main.shockMagnitude * main.shockChance + off.shockMagnitude * off.shockChance) / combinedShockChance
        : (main.shockMagnitude + off.shockMagnitude) / 2,
    };
    return poe2HitAilments;
  };
  const criticalHitSource = build.game === 'poe2' && canTriggerOnHit
    ? { damage: DAMAGE_TYPES.reduce((total, type) => total + preMitigationHitByType[type], 0) *
        (noCritExtra ? 1 : Math.max(1, critMultiplier / 100)) / effectiveCritMultiplier,
      hitRate: hitRateForDps * dpsMult }
    : undefined;

  return {
    // A zero-count gem can still preview a single use, but contributes no Full DPS.
    activeCount: chosenActiveInst?.count === 0 ? 0 : hybrid && activation ? activation.count : activeCount,
    ...(minionRes && hybridMinionOffence ? { minionComponents: minionComponents(minionRes) } : {}),
    fullDpsComponents: {
      hitDps: effectiveHitDps,
      impaleDps,
      poisonDps: externalPreview ? 0 : poisonDps,
      spellDotDps: externalPreview ? 0 : spellDotDps,
      dotCanStack,
      causticGroundDps: externalPreview ? 0 : causticGroundDps,
      burningGroundDps: externalPreview ? 0 : burningGroundDps,
      mirageAndWispsDps: externalPreview ? 0 : mirageAndWispsHitDps,
      mirageAndWispsPoisonDps: externalPreview ? 0 : mirageAndWispsPoisonDps,
      igniteDps: externalPreview ? 0 : igniteDps,
      bleedDps: externalPreview ? 0 : bleedDps,
      cullMult,
      reservationDpsMult,
    },
    ...(sustainedFocus ? { bellTriggerRate: speedExact } : {}),
    ...(build.game === 'poe2' && effectiveSkillTypeSet.has('appliescurse')
      ? { curseTiming: curseTiming(skillDb, flags, kwFlags, activeSkillData, compatibleSupportNames) } : {}),
    triggerSourceRates: { hitRate: triggerHitRate,
      useRate: build.game === 'poe2' && activeSkillData?.channelPercentOfAttackTime ? hitRateForDps : speedExact, critChance },
    attackHitRate: isAttack ? triggerHitRate : 0,
    get poe2HitAilments() { return resolveHitAilments(); },
    criticalHitSource,
    attackUseRate: isAttack && !isTrapSkill && !isMineSkill && !effectiveSkillTypeSet.has('totem') &&
      triggerRate === undefined ? hitRateForDps : 0,
    attackCritRate: isAttack ? (triggerHitRate * critChance) / 100 : 0,
    offence: offenceOutput,
  };
}
