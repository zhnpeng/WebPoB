import { CONFIG_FIELDS } from '@webpob/core';
import type { Build, BuildConfig, CalcDefenceOutput, DamageType, GemLevelStats } from '@webpob/core';
import { getRuleset } from '@webpob/data';
import type { ModDB } from '../modDb.js';
import { poe2FlaskFitsSlot, poe2FlaskMaxCharges, poe2FlaskRecovery, poe2FlaskResource } from './poe2GuardAndFlasks.js';

const DAMAGE_TYPES: readonly DamageType[] = ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos'];

/** Cyclone's sustained hit interval when all overlapping sand disks connect. */
export function computePoe2CycloneSandDiskHitTime(
  skillData: GemLevelStats['skillData'],
  duration: number | undefined,
): number | undefined {
  const spawn = skillData?.sandDiskSpawnInterval;
  const hit = skillData?.sandDiskHitInterval;
  if (typeof spawn !== 'number' || typeof hit !== 'number' || duration === undefined ||
      spawn <= 0 || hit <= 0 || duration <= 0) return undefined;
  const interval = spawn * hit / duration;
  return Number.isFinite(interval) && interval > 0 ? interval : undefined;
}

/** Projectile count includes the first projectile. Round only the final stage bonus. */
export function computePoe2AdditionalProjectileStages(
  stagesPerProjectile: number,
  projectileCountBase: number,
  projectileCountMore: number,
): number {
  return Math.floor((projectileCountBase * projectileCountMore - 1) * stagesPerProjectile);
}

/** Flat physical damage before the inherited attack damage multiplier. */
export function computePoe2BloodNovaBaseDamage(
  lifeUnreserved: number,
  currentLifePct: number,
  consumedPct = 25,
): number {
  const lifeFraction = Math.max(0, Math.min(100, currentLifePct)) / 100;
  return Math.ceil(lifeUnreserved * lifeFraction * (consumedPct / 100));
}

export function computePoe2InfernalStepSelfHit(
  fireDamagePerFlame: number,
  flames: number,
): { rawFireDamage: number; flames: number } {
  const stacks = Math.max(1, flames);
  return { rawFireDamage: fireDamagePerFlame * stacks, flames: stacks };
}

/** Infernal Step lands one normal-speed strike before the faster repeats. */
export function computePoe2InfernalStepAverageMoreSpeed(strikes: number, flickerMoreSpeed: number): number {
  if (strikes <= 1) return 0;
  const elapsed = 1 + (strikes - 1) / (1 + flickerMoreSpeed / 100);
  return (strikes / elapsed - 1) * 100;
}

/** Eviscerate spends one attack time winding up before its first damaging strike. */
export function computePoe2EvisceratePreDamage(
  strikes: number,
  flickersMoreSpeed: number,
  damagePerFlicker: number,
): { averageMoreSpeedPct: number; averageMoreDamagePct: number; averageBurstHits: number } {
  if (strikes <= 0) return { averageMoreSpeedPct: 0, averageMoreDamagePct: 0, averageBurstHits: 0 };
  const elapsed = 1 + strikes / (1 + flickersMoreSpeed / 100);
  return {
    averageMoreSpeedPct: (strikes / elapsed - 1) * 100,
    averageMoreDamagePct: (strikes - 1) * damagePerFlicker / 2,
    averageBurstHits: strikes,
  };
}

/** Sacrificial Flame is a hit on the player. Resolve each damage-taken shift once,
 * then apply the player's resistances and hit mitigation for each type. */
export function computePoe2SacrificialFlameHit(
  db: ModDB,
  defence: CalcDefenceOutput,
  firePerFlame: number,
): { selfHitDamageTaken: number; selfHitBreakdown: string[] } {
  const { rawFireDamage: raw, flames } = computePoe2InfernalStepSelfHit(
    firePerFlame,
    db.sum('BASE', 'Multiplier:SacrificialFlame'),
  );
  const resist = {
    Fire: defence.fireResist,
    Cold: defence.coldResist,
    Lightning: defence.lightningResist,
    Chaos: defence.chaosResist,
    Physical: 0,
  };
  const shares = { Fire: 100, Cold: 0, Lightning: 0, Chaos: 0, Physical: 0 };
  for (const type of DAMAGE_TYPES) {
    if (type === 'Fire') continue;
    shares[type] = Math.max(0, db.sum('BASE', [
      `FireDamageTakenAs${type}`, `FireDamageFromHitsTakenAs${type}`,
      `ElementalDamageTakenAs${type}`, `ElementalDamageFromHitsTakenAs${type}`,
    ]));
    shares.Fire -= shares[type];
  }
  const selfHitBreakdown = [`${firePerFlame} Fire × ${flames} Sacrificial Flames = ${raw} Fire`];
  let total = 0;
  for (const type of DAMAGE_TYPES) {
    if (shares[type] <= 0) continue;
    const damage = raw * shares[type] / 100;
    const elemental = type !== 'Physical' && type !== 'Chaos';
    const resistance = db.flag(`SelfIgnore${type}Resistance`) ? 0 : resist[type];
    const taken = ['DamageTaken', 'DamageTakenWhenHit', `${type}DamageTaken`, `${type}DamageTakenWhenHit`,
      ...(elemental ? ['ElementalDamageTaken', 'ElementalDamageTakenWhenHit'] : [])];
    const takenMult = Math.max(0, (1 + db.sum('INC', taken) / 100) * db.more(taken));
    const baseReduction = db.flag(`SelfIgnoreBase${type}DamageReduction`) ? 0
      : db.sum('BASE', [`${type}DamageReduction`, `Base${type}DamageReduction`,
        ...(elemental ? ['ElementalDamageReduction'] : [])]);
    const applies = (pool: string) => {
      if (db.flag(`${pool}DoesNotApplyTo${type}DamageTaken`)) return 0;
      const typeSpecific = db.sum('BASE', `${pool}AppliesTo${type}DamageTaken`);
      const eleGeneric =
        pool === 'Armour' && elemental
          ? db.sum('BASE', ['ArmourAppliesToEle', 'ArmourAppliesToElementalPct'])
          : 0;
      return (typeSpecific + eleGeneric) / 100;
    };
    const armour = defence.armour * applies('Armour') * (defence.armourDefendPct ?? 100) / 100 +
      defence.evasion * applies('Evasion') + defence.energyShield * applies('EnergyShield');
    const armourReduction = armour > 0
      ? Math.round(100 * armour / (armour + getRuleset('poe2').armourFormulaFactor * damage)) : 0;
    const reduction = Math.min(90, Math.max(0, baseReduction + armourReduction));
    const mitigated = damage * (1 - resistance / 100) * (1 - reduction / 100) * takenMult;
    total += mitigated;
    selfHitBreakdown.push(`${damage} ${type} × (1 − ${resistance}%) × (1 − ${reduction}%) × ${takenMult} = ${mitigated.toFixed(2)}`);
  }
  selfHitBreakdown.push(`Total Sacrificial Flame damage taken per use = ${total.toFixed(2)}`);
  return { selfHitDamageTaken: Math.round(total * 100) / 100, selfHitBreakdown };
}

/** PoB 2 checks the unrounded chance against LightStunMinimumChancePlayer (15%) before avoidance. */
export function computePoe2SelfStunChance(
  effectiveEnemyDamage: number,
  stunThreshold: number,
  stunAvoidChance: number,
): number {
  if (effectiveEnemyDamage <= 0) return 0;
  const baseChance = stunThreshold > 0 ? Math.min(200 * effectiveEnemyDamage / stunThreshold, 100) : 100;
  const notAvoidChance = Math.min(100, Math.max(0, 100 - stunAvoidChance));
  return baseChance >= 15 ? Math.round(baseChance * notAvoidChance) / 100 : 0;
}

function poe2ConfigInput(cfg: BuildConfig, key: string): unknown {
  const direct = (cfg as unknown as Record<string, unknown>)[key];
  return direct !== undefined ? direct : cfg.rawInputs?.[key];
}

function poe2ConfigCount(cfg: BuildConfig, key: string): number | undefined {
  const raw = poe2ConfigInput(cfg, key);
  if (typeof raw !== 'number' && !(typeof raw === 'string' && raw.trim())) return undefined;
  const number = Number(raw);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : undefined;
}

/** Upstream ConfigTab.lua:1243-1247: `count` treats omitted or 0 as placeholder; `countAllowZero` preserves explicit 0. */
function poe2ResolvedCount(cfg: BuildConfig, key: string, defaultPlaceholder: number, allowZero: boolean): number {
  const configured = poe2ConfigCount(cfg, key);
  if (configured === undefined) return defaultPlaceholder;
  if (!allowZero && configured === 0) return defaultPlaceholder;
  return configured;
}

export function primePoe2DarkWhispers(cfg: BuildConfig, db: ModDB): void {
  if (db.flag('Condition:CanGainDarkWhispers')) {
    db.setCondition('CanGainDarkWhispers', true);
  }
  const whispers = poe2ResolvedCount(cfg, 'multiplierDarkWhisper', 10, true);
  if (whispers <= 0) return;
  db.addMod({
    name: 'CurseEffect',
    type: 'INC',
    value: 4 * Math.min(10, whispers),
    flags: 0,
    keywordFlags: 0,
    source: 'Dark Whispers',
    tags: [{ type: 'Condition', var: 'CanGainDarkWhispers' }],
  });
}

/** Resolve PoE 2 skill inputs after the generic importer has seeded raw multipliers. */
export function primePoe2SkillConfig(input: {
  cfg: BuildConfig;
  db: ModDB;
  flaskEval: { activeSlots: string[] };
  build: Build;
}): void {
  const { cfg, db, flaskEval, build } = input;
  const value = (key: string) => poe2ConfigInput(cfg, key);
  const count = (key: string) => poe2ConfigCount(cfg, key);
  const config = { flags: 0, keywordFlags: 0, source: 'Config' };
  const combat = db.getEvalContext().conditions.Combat !== false;
  const life = Math.min(100, count('multiplierCurrentLifePercentage') ?? 100);
  db.setMultiplier('CurrentLifePercentage', life);
  db.setStat('CurrentLifePercentage', life);
  db.addMod({ ...config, name: 'Multiplier:CurrentLifePercentage', type: 'BASE', value: life });
  const rawMissingManaPct = value('missingManaPercent') ?? value('missingManaPercentage');
  const rawCurrentManaPct = value('manaPercent') ?? value('currentManaPercent') ?? value('currentManaPercentage');
  const missingManaPct = rawMissingManaPct !== undefined && Number.isFinite(Number(rawMissingManaPct))
    ? Math.max(0, Math.min(100, Number(rawMissingManaPct)))
    : rawCurrentManaPct !== undefined && Number.isFinite(Number(rawCurrentManaPct))
      ? Math.max(0, Math.min(100, 100 - Number(rawCurrentManaPct)))
      : 0;
  db.setStat('MissingManaPercent', missingManaPct);
  const highMana = value('conditionHighMana');
  if (typeof highMana === 'boolean') db.setCondition('HighMana', highMana);
  const element = value('cycloneElement');
  if (element === 'Cold' || element === 'Fire' || element === 'Lightning') {
    db.setCondition(`Cyclone${element}`, true);
  }

  // Meta energy reads BASE directly. Corrupted Blood also respects OVERRIDE.
  // Upstream ConfigOptions.lua:727 uses type="count", defaultPlaceholderState=20 (0 or omitted -> 20).
  const rawPower = poe2ConfigCount(cfg, 'monsterPower');
  const power = poe2ResolvedCount(cfg, 'monsterPower', 20, false);
  db.addMod({
    ...config,
    name: 'MonsterPower',
    type: 'BASE',
    value: power,
    source: rawPower && rawPower > 0 ? 'Config' : 'PoE2 default',
  });
  if (rawPower !== undefined && rawPower > 0) {
    db.addMod({ ...config, name: 'MonsterPower', type: 'OVERRIDE', value: power });
  }
  // Upstream ConfigOptions.lua:846-854:
  // Sacrificial Flame defaults to 3 when omitted and preserves an explicit zero.
  // - multiplierLeviathanScale: type="countAllowZero", defaultPlaceholderState=10 (omitted -> 10; explicit 0 -> 0)
  const flames = combat ? CONFIG_FIELDS.poe2.sacrificialFlame.resolve(cfg).value : 0;
  db.setMultiplier('SacrificialFlame', flames);
  db.addMod({ ...config, name: 'Multiplier:SacrificialFlame', type: 'BASE', value: flames });

  const scales = CONFIG_FIELDS.poe2.leviathanScale.resolve(cfg).value;
  db.setMultiplier('LeviathanScale', scales);
  if (scales > 0) {
    db.addMod({ ...config, name: 'Multiplier:LeviathanScale', type: 'BASE', value: scales });
  }
  // Preserve the tagged modifier for conditions supplied later by the skill.
  if (!db.flag('Condition:CanGainDarkWhispers')) primePoe2DarkWhispers(cfg, db);
  for (const [slot, index] of [['Flask 1', 1], ['Flask 2', 2]] as const) {
    const item = build.items[build.equipped[slot] ?? ''];
    const resource = item && poe2FlaskResource(item);
    if (!item || !resource || !poe2FlaskFitsSlot(build, slot, item)) continue;
    db.setStat(`${resource}Flask${index}MaxCharges`, poe2FlaskMaxCharges(item));
  }
  let usedLife = false;
  let usedMana = false;
  for (const slot of flaskEval.activeSlots) {
    const id = build.equipped[slot as keyof typeof build.equipped];
    const item = id ? build.items[id] : undefined;
    if (!item || /\btincture\b/i.test(`${item.baseName} ${item.name}`)) continue;
    const resource = poe2FlaskResource(item);
    if (resource === 'Mana') {
      usedMana = true;
      db.setMultiplier('ManaFlask2MaxCharges', poe2FlaskMaxCharges(item));
      if (poe2FlaskRecovery(item, resource, db) <= 0) continue;
    } else if (resource === 'Life') {
      usedLife ||= poe2FlaskRecovery(item, resource, db) > 0;
    }
    if (resource) db.setCondition(`Using${resource}Flask`, true);
    db.setCondition('UsingFlask', true);
  }
  for (const resource of ['Life', 'Mana']) {
    const using = `Using${resource}Flask`;
    const recent = `Used${resource}FlaskInPast8Sec`;
    const toggled = value(`condition${using}`) === true;
    const active = toggled || db.getEvalContext().conditions[using];
    if (active) {
      db.setCondition(using, true);
      db.setCondition('UsingFlask', true);
    }
    const used = resource === 'Life' ? toggled || usedLife : active || usedMana;
    db.setCondition(recent, combat && (active || used || value(`condition${recent}`) === true));
    const recently = `Used${resource}FlaskRecently`;
    db.setCondition(recently, combat && (used || value(`condition${recently}`) === true));
  }
  if (combat && usedMana && db.flag('Bloodwell')) {
    const maximum = db.getEvalContext().multipliers.ManaFlask2MaxCharges ?? 0;
    const consumed = Math.min(maximum, count('bloodwellChargesConsumed') ?? maximum);
    const effect = Math.max(0, 100 + db.sum('INC', 'BuffEffectOnSelf'));
    // Bloodwell scales all damage. Floor only after applying buff effect.
    db.addMod({ ...config, source: 'Bloodwell', name: 'DamageGainAsPhysical', type: 'BASE',
      value: Math.floor(consumed * effect / 1000) });
  }
  for (const [seconds, window] of [[4, 'Four'], [8, 'Eight']] as const) {
    const bolts = count(`multiplierBoltsReloadedPer${seconds}Seconds`);
    if (bolts !== undefined) {
      db.addMod({ ...config, name: `Multiplier:BoltsReloadedPast${window}Seconds`, type: 'OVERRIDE', value: bolts });
    }
  }
}
