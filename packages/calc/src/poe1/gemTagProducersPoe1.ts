import { getGemById } from '@webpob/data';
import { CONFIG_FIELDS, type BuildConfig } from '@webpob/core';
import type { ModDB } from '../modDb.js';

// sup_{dex,int,str}.lua and other.lua. Compact entries without the upstream
// manaMultiplier need a fallback. An explicit exported level always wins.
export function poe1CostMultiplier(id: string, level: number) {
  switch (id) {
    case 'poe1_supportcrabtotem':
    case 'poe1_supportearthbreaker':
    case 'poe1_supportencumbrance': return 2;
    case 'poe1_supportelementalpenetration':
    case 'poe1_supporthextouch': return 1.3;
    case 'poe1_supporttriggerspellonskilluse': return 2.5;
    case 'poe1_supportawakenedenlighten':
    case 'poe1_supportenlighten': {
      const steps = Math.max(0, Math.min(level, id === 'poe1_supportenlighten' ? 10 : 20) - 1);
      return (100 - 4 * Math.min(9, steps) - 2 * Math.max(0, steps - 9)) / 100;
    }
    case 'poe1_supporteclipse': return 1 - Math.min(19, level + Math.min(level, 4)) / 100;
    default: return 1;
  }
}

// Precision's flat cost is level-specific. The compact payload only stores level 20.
export const precisionManaReservation = [
  22, 32, 40, 50, 59, 68, 76, 86, 94, 102, 110, 118, 126, 135, 142, 151, 159, 167, 176, 186,
  195, 202, 208, 215, 222, 228, 235, 242, 248, 255, 270, 278, 286, 294, 303, 311, 319, 327, 335, 343,
];

const sentinelOptions = [
  ['divineSentinelChaosResistance', 'DivineSentinelChaosResistance'],
  ['divineSentinelPhysAsFire', 'DivineSentinelPhysAsFire'],
  ['divineSentinelPhysAsLightning', 'DivineSentinelPhysAsLightning'],
  ['divineSentinelRegenLife', 'DivineSentinelRegenLife'],
  ['divineSentinelRegenMana', 'DivineSentinelRegenMana'],
  ['divineSentinelSelfCurseEffect', 'DivineSentinelSelfCurseEffect'],
] as const;

export function waveExposure(raw: BuildConfig['rawInputs']) {
  const value = raw?.waveOfConvictionExposureType;
  if (value === 1 || value === 'Fire') return 'Fire';
  if (value === 2 || value === 'Cold') return 'Cold';
  if (value === 3 || value === 'Lightning') return 'Lightning';
  return undefined;
}

function stackCount(raw: BuildConfig['rawInputs'], key: string, max = Infinity, fallback = 0) {
  const input = raw?.[key];
  if (typeof input !== 'number' && !(typeof input === 'string' && input.trim())) return fallback;
  const count = Number(input);
  return Number.isFinite(count) ? Math.max(0, Math.min(max, Math.trunc(count))) : fallback;
}

// CalcPerform.lua resolves the override against the buff's final cap after reservation.
export function publishCrabBarriers(db: ModDB, raw: BuildConfig['rawInputs']) {
  const max = Math.max(0, Math.floor(db.sum('BASE', 'CrabBarriersMax')));
  const override = raw?.conditionCombat === false || db.getEvalContext().conditions.Combat === false
    ? max : stackCount(raw, 'overrideCrabBarriers', max, max);
  db.setMultiplier('CrabBarrier', Math.min(max, Math.max(0, db.override('CrabBarriers') ?? override)));
}

export function primePoe1GemTags(db: ModDB, minionBaseDb: ModDB, raw: BuildConfig['rawInputs'], enemyDb?: ModDB) {
  const conditions = db.getEvalContext().conditions;
  const combat = raw?.conditionCombat !== false && conditions.Combat !== false;
  const effective = combat && raw?.conditionEffective !== false && conditions.Effective !== false;
  db.setCondition('Effective', effective);
  minionBaseDb.setCondition('Effective', effective);
  enemyDb?.setCondition('Effective', effective);
  // ConfigOptions.lua 55021d3. The item skills consume their own stack counters.
  db.setMultiplier('CinderflameStacks', stackCount(raw, 'cinderflameStacks', 10));
  db.setMultiplier('WeepingBlackStacks', stackCount(raw, 'weepingBlackStacks', 5));
  db.setMultiplier('LunarProtection', stackCount(raw, 'aspectOfLunarisLunarProtection', 8, 8));
  db.setMultiplier('LunarResistance', stackCount(raw, 'aspectOfLunarisLunarResistance', 8, 8));
  db.setMultiplier('SunscaldStack', effective ? stackCount(raw, 'aspectOfSolarisSunscaldStacks', 5, 5) : 0);
  db.setMultiplier('OverloadedIntensity', stackCount(raw, 'OverloadedIntensity', 3));
  db.setMultiplier('NearbyBleedingEnemies', stackCount(raw, 'nearbyBleedingEnemies'));
  const stunned = effective && (raw?.conditionEnemyStunned === true || enemyDb?.getEvalContext().conditions.Stunned === true);
  const sapped = effective && (raw?.conditionEnemySapped === true || enemyDb?.getEvalContext().conditions.Sapped === true);
  db.setCondition('EnemyStunned', stunned);
  db.setCondition('EnemySapped', sapped);
  enemyDb?.setCondition('Stunned', stunned);
  enemyDb?.setCondition('Sapped', sapped);
  enemyDb?.setCondition('SappedConfig', sapped && raw?.conditionEnemySapped === true);
  db.setCondition('CombatRushActive', raw?.closeCombatCombatRush === true);
  db.setCondition('ChannellingCyclone', raw?.channellingCycloneCheck === true);
  db.setCondition('MeatShieldEnemyNearYou', raw?.meatShieldEnemyNearYou === true);
  db.setCondition('ChangedStanceRecently', raw?.changedStance === true);
  db.setCondition('WardBrokenPast2Seconds', combat && raw?.conditionWardBrokenPast2Seconds === true);
  db.setCondition('RavenousCorpseConsumed', combat && raw?.conditionRavenousCorpseConsumed === true);
  const cfg = { rawInputs: raw };
  const fields = CONFIG_FIELDS.poe1;
  db.setCondition('BloodSacramentReservationEHP', raw?.bloodSacramentReservationEHP === true);
  db.setCondition('Disgorged', raw?.Disgorged === true);
  enemyDb?.setCondition('EnemyInFrostGlobe', effective && raw?.conditionEnemyInFrostGlobe === true);
  enemyDb?.setCondition('MistyReflection', effective && raw?.enemyHitMistyReflection === true);
  const maimed = effective && (raw?.conditionEnemyMaimed === true || enemyDb?.getEvalContext().conditions.Maimed === true);
  enemyDb?.setCondition('Maimed', maimed);
  db.setCondition('EnemyMaimed', maimed);
  if (enemyDb) {
    const ctx = db.getEvalContext();
    db.setEvalContext({ ...ctx, actorConditions: { ...ctx.actorConditions, enemy: enemyDb.getEvalContext().conditions } });
  }
  db.setMultiplier('PlacedDuration', fields.inventionMineTrapPlacedDuration.resolve(cfg).value);
  db.setMultiplier('MomentumStacksRemoved', fields.MomentumSwiftnessStacks.resolve(cfg).value);
  db.setMultiplier('SteelWardCount', fields.steelWards.resolve(cfg).value);
  const crits = combat ? fields.multiplierCritRecently.resolve(cfg).value : 0;
  db.setMultiplier('CritRecently', crits);
  minionBaseDb.setMultiplier('CritRecently', crits);
  db.setMultiplier('RageSacrificedStacks', fields.sacrificedRageCount.resolve(cfg).value);
  db.setCondition('BlockedRecently', combat && (raw?.conditionBlockedRecently === true ||
    raw?.conditionBlockedAttackRecently === true || raw?.conditionBlockedSpellRecently === true));
  db.setCondition('InflictedAilmentRecently', combat && raw?.conditionInflictedAilmentRecently === true);
  db.setCondition('AnimatingLingeringBlades', raw?.animateWeaponLingeringBlade === true);
  db.setCondition('enemyMalignantMadness', db.getEvalContext().conditions.Effective !== false &&
    (raw?.enemyMalignantMadness === true || raw?.conditionEnemyMalignantMadness === true));
  const nearby = combat ? fields.nearbyEnemies.resolve(cfg).value : 0;
  db.setMultiplier('NearbyEnemies', nearby);
  db.setCondition('OnlyOneNearbyEnemy', nearby === 1);
  if (raw?.multiplierNearbyRareOrUniqueEnemies === undefined && raw?.multiplierNearbyEnemies !== undefined) {
    db.setCondition('AtMostOneNearbyRareOrUniqueEnemy', nearby === 1);
  }
  db.setMultiplier('OtherworldlyPressure', combat ? fields.otherworldlyPressure.resolve(cfg).value : 0);
  db.setMultiplier('NearbyNonGolemMinion', fields.nearbyNonGolemMinion.resolve(cfg).value);
  db.setMultiplier('RaisedSpider', fields.raisedSpider.resolve(cfg, { maxOverride: db.override('ActiveSpiderLimit') ??
    (20 + db.sum('BASE', 'ActiveSpiderLimit')) }).value);
  db.setMultiplier('SpectralWolfCount', fields.spectralWolfCount.resolve(cfg, { maxOverride: db.override('ActiveWolfLimit') ??
    (10 + db.sum('BASE', 'ActiveWolfLimit')) }).value);
  const corpses = Number(raw?.multiplierCorpseConsumedRecently);
  const count = combat && Number.isFinite(corpses) ? Math.max(0, Math.trunc(corpses)) : 0;
  db.setMultiplier('CorpseConsumedRecently', count);
  db.setCondition('ConsumedCorpseRecently', combat && (count > 0 || raw?.conditionRavenousCorpseConsumed === true ||
    raw?.conditionConsumedCorpseRecently === true || raw?.conditionConsumedCorpseInPast2Sec === true));
  for (const actor of [db, minionBaseDb]) {
    const mode = raw?.repeatMode ?? 'AVERAGE';
    actor.setCondition('averageRepeat', mode === 'AVERAGE');
    actor.setCondition('alwaysFinalRepeat', mode === 'FINAL' || mode === 'FINAL_DPS');
    actor.setCondition('OnlyFinalRepeat', mode === 'FINAL');
  }
  // Add a BASE modifier so equipment can change the cap without a direct override.
  db.addMod({ name: 'Multiplier:IntensityLimit', type: 'BASE', value: 3, flags: 0, keywordFlags: 0, source: 'Base' });
  for (const [input, condition] of sentinelOptions) {
    if (raw?.[input] !== true) continue;
    db.setCondition(condition, true);
    minionBaseDb.setCondition(condition, true);
  }
  const exposure = waveExposure(raw);
  db.setCondition('WaveOfConvictionFireExposureActive', exposure === 'Fire');
  db.setCondition('WaveOfConvictionColdExposureActive', exposure === 'Cold');
  db.setCondition('WaveOfConvictionLightningExposureActive', exposure === 'Lightning');
}

/** CalcOffence's pre-damage hook sees the unscaled duration exactly once. */
export function frostBombDurationSteps(seconds: number, durationMod: number) {
  return Math.max(0, Math.floor(seconds * durationMod * 10));
}

// The hit pass has resolved support eligibility and the melee flags of hybrid skills.
// Keep that exact plan for the ailment pass on the same per-skill database.
const hitPlans = new WeakMap<ModDB, ReturnType<typeof computeRepeatPlan>>();
export function poe1RepeatPlan(db: ModDB, flags: number, kw: number, repeatable = true) {
  const id = db.getEvalContext().skillId;
  if (id === 'poe1_frostbombalty') {
    const duration = Number(getGemById('poe1', id)?.skillData?.duration ?? 0);
    const stats = ['Duration', 'PrimaryDuration'];
    const scale = (1 + db.sum('INC', stats, flags, kw) / 100) * db.more(stats, flags, kw);
    db.setMultiplier('100msFrostBombDuration', frostBombDurationSteps(duration, scale));
  }
  const plan = computeRepeatPlan(db, flags, kw, repeatable);
  hitPlans.set(db, plan);
  return plan;
}

export function poe1AilmentRepeatPlan(db: ModDB, flags: number, kw: number) {
  const types = db.getEvalContext().skillTypes;
  return hitPlans.get(db) ?? computeRepeatPlan(db, flags, kw,
    !['instant', 'channel', 'triggered', 'retaliation', 'nonrepeatable'].some(type => types?.[type]));
}

/** CalcOffence.lua:823-909,2526. FINAL samples one hit per cycle, FINAL_DPS samples every hit. */
function computeRepeatPlan(db: ModDB, flags: number, kw: number, repeatable: boolean) {
  const conditions = db.getEvalContext().conditions;
  const count = !repeatable || db.flag('CannotRepeat', flags, kw) ? 1 :
    Math.max(1, 1 + Math.round(db.sum('BASE', 'RepeatCount', flags, kw)));
  const final = conditions.alwaysFinalRepeat;
  const onlyFinal = conditions.OnlyFinalRepeat || db.flag('OnlyFinalRepeat', flags, kw);
  const rate = onlyFinal ? 1 / count : 1;
  if (count === 1 || (!final && conditions.averageRepeat === false) || db.flag('NoRepeatBonuses', flags, kw)) {
    return { count, rate, damage: 1, last: 1, doubleChance: 0 };
  }
  const steps = ['One', 'Two', 'Three'].slice(0, count - 1)
    .map(step => db.more('Repeat' + step + 'Damage', flags, kw) - 1);
  const last = 1 + (steps[count - 2] ?? 0);
  const finalMore = db.more('RepeatFinalDamage', flags, kw);
  const per = db.more('RepeatPerRepeatDamage', flags, kw) - 1;
  const doubleChance = db.sum('BASE', 'RepeatFinalDoubleDamageChance', flags, kw) / (final ? 1 : count);
  // Weight the final bonus and per-repeat growth together, not as independent averages.
  const finalDamage = finalMore * (1 + per * (count - 1));
  const mean = ((count - 1) * (1 + per * (count - 2) / 2) + finalDamage) / count;
  const stepBonus = steps.reduce((sum, v) => sum + v, 0) / (count + finalMore - 1);
  const damage = final ? finalDamage * last :
    (onlyFinal ? finalMore * mean * count / (count + finalMore - 1) : mean) * (1 + stepBonus);
  const summed = finalMore > 0 && db.flag('FinalRepeatSumsDamage', flags, kw) ? (count + finalMore - 1) / finalMore : 1;
  return { count, rate, damage: damage * summed, last: finalDamage * last * summed, doubleChance };
}

/** Aspect uses its own ExtraSkillMod. Publish only the resulting stack count on the enemy. */
export function spiderWebStacks(playerDb: ModDB, cfg: BuildConfig, inherited = 0) {
  const skill = playerDb.createChild();
  skill.setEvalContext({ ...playerDb.getEvalContext(), skillName: 'Aspect of the Spider' });
  const mods = getGemById('poe1', 'poe1_aspectofthespider')?.compiledMods ?? [];
  const base = Number(mods.find(m => m.name === 'Multiplier:SpiderWebApplyStackMax')?.value ?? 3);
  const max = base + skill.sum('BASE', 'Multiplier:SpiderWebApplyStackMax');
  const count = CONFIG_FIELDS.poe1.aspectOfTheSpiderWebStacks.storedValue(cfg) ?? inherited;
  skill.setMultiplier('SpiderWebApplyStack', Math.min(count, max));
  const stacks = mods.find(m => m.name === 'stackCount');
  if (!stacks) return Math.min(count, max);
  skill.addMod({ ...stacks, source: 'Aspect of the Spider' });
  return skill.sum('BASE', 'stackCount');
}
