import { ModFlag, type CalcOffenceOutput, type GemDefinition, type GemInstance } from '@webpob/core';
import { ModDB } from '../modDb.js';
import { getPoe2MonsterLife } from '../offenceUpgrade.js';

/** PoB2 d6633d64 Data.lua: server ticks are 33ms, not 1/30 seconds. */
export const POE2_SERVER_TICK = 0.033;
export const roundPoe2Cooldown = (seconds: number): number =>
  Math.ceil(seconds / POE2_SERVER_TICK - 1e-9) * POE2_SERVER_TICK;

export interface Poe2TriggerSkill { inst: GemInstance; def: GemDefinition }
/** Unrounded rates from the ordinary offence calculation, before display formatting. */
export interface Poe2TriggerSourceRates { hitRate: number; useRate: number; critChance: number }
export interface Poe2EnergySource {
  name: string;
  hitRate: number;
  critChance: number;
  shockChance?: number;
  igniteChance?: number;
  igniteDamage?: number;
  ailmentThreshold?: number;
  freezeRate?: number;
  energyMultiplier?: number;
  melee?: boolean;
}

/** Build an energy source from an ordinary skill's calculated offence, never from
 * its tooltip base damage. The public offence output has no shock/freeze event
 * counters, so those rates are estimated from damage and the enemy threshold. */
export function estimatePoe2EnergySource(input: {
  def: GemDefinition;
  offence: CalcOffenceOutput;
  db: ModDB;
  enemyLevel: number;
  ailmentThreshold?: number;
  attackHitRate?: number;
  rates?: Poe2TriggerSourceRates;
}): Poe2EnergySource {
  const { def, offence, db } = input;
  const flags = def.modFlags | ModFlag.Hit;
  const keywords = def.keywordFlags;
  const threshold = Math.max(1, input.ailmentThreshold ?? getPoe2MonsterLife(input.enemyLevel));
  const chance = (ailment: string, damage: number) => db.flag(`Cannot${ailment}`, flags, keywords) ? 0 :
    Math.min(100, Math.max(0, (db.sum('BASE', [`${ailment}Chance`, `Enemy${ailment}Chance`], flags, keywords) +
      100 * damage / threshold) * (1 + db.sum('INC', [`${ailment}Chance`, `Enemy${ailment}Chance`], flags, keywords) / 100) *
      db.more([`${ailment}Chance`, `Enemy${ailment}Chance`], flags, keywords)));
  const hitRate = input.rates?.hitRate ?? (offence.skillType === 'Attack'
    ? input.attackHitRate ?? 0 : offence.speed * offence.hitChance / 100);
  const chaosAvg = offence.damageByType.Chaos.average;
  const shockDamage =
    (db.flag('LightningCannotShock', flags, keywords) ? 0 : offence.damageByType.Lightning.average) +
    (db.flag('ChaosContributesToShock', flags, keywords) ? chaosAvg : 0);
  const igniteDamage =
    offence.damageByType.Fire.average +
    (db.flag('ChaosContributesToIgnite', flags, keywords) ? chaosAvg : 0);
  const freezeDamage =
    offence.damageByType.Cold.average +
    (db.flag('ChaosContributesToFreeze', flags, keywords) ? chaosAvg : 0);
  return {
    name: def.name.en, hitRate, critChance: input.rates?.critChance ?? offence.critChance,
    shockChance: chance('Shock', shockDamage),
    igniteChance: chance('Ignite', igniteDamage),
    igniteDamage: offence.igniteDps, ailmentThreshold: threshold,
    freezeRate: db.flag('CannotFreeze', flags, keywords) ? 0 :
      Math.min(hitRate, hitRate * freezeDamage / threshold),
    melee: def.skillTypes?.includes('Melee') || def.tags.includes('melee'),
  };
}
export interface Poe2EnergyResult {
  triggered: boolean;
  triggerRate: number;
  maxEnergy: number;
  energyCostTotal: number;
  capacity?: number;
  energyPerSecond: number;
  triggerRateCap: number;
  triggerSource?: string;
  triggerInfoMessage?: string;
}

/** Added total cast time costs twice as much Energy as the base cast time. */
export function calcSocketedSkillEnergy(skill: GemDefinition, addedTotalCastTime?: number): number {
  const added = addedTotalCastTime ?? (skill.compiledMods ?? []).reduce((n, m) =>
    n + (m.name === 'TotalCastTime' && m.type === 'BASE' ? Number(m.value) : 0), 0);
  return (1000 / Number(skill.skillData?.energyPerCastTimeMs ?? 10)) *
    ((skill.castTime ?? 0) + 2 * added);
}

/** Independent refund/half-consumption rolls belong to each payload, not the total. */
export function poe2EnergyRefundOutcomes(costs: readonly number[], refundChance: number, halfChance = 0): Map<number, number> {
  const r = Math.max(0, Math.min(1, refundChance));
  const h = Math.max(0, Math.min(1, halfChance));
  let outcomes = new Map([[0, 1]]);
  for (const cost of costs) {
    const next = new Map<number, number>();
    for (const [saved, chance] of outcomes) {
      for (const [amount, odds] of [[0, (1 - h) * (1 - r)],
        [cost / 2, h * (1 - r) + (1 - h) * r], [cost * 0.75, h * r]]) {
        if (odds! > 0) next.set(saved + amount!, (next.get(saved + amount!) ?? 0) + chance * odds!);
      }
    }
    outcomes = next;
  }
  return outcomes;
}

export function resolvePoe2EnergyTrigger(input: {
  meta: Poe2TriggerSkill;
  payloads: readonly Poe2TriggerSkill[];
  supports?: readonly Poe2TriggerSkill[];
  db?: ModDB;
  sources?: readonly Poe2EnergySource[];
  movementSpeedMod?: number;
  actionSpeedMod?: number;
  skillCooldown?: number;
}): Poe2EnergyResult {
  const { meta, payloads } = input;
  const db = input.db?.clone() ?? new ModDB();
  const skillTypes = Object.fromEntries((meta.def.skillTypes ?? []).map(t => [t, true]));
  db.setEvalContext({ ...db.getEvalContext(), skillTypes });
  db.setCondition('DodgeRolledRecently', true);
  for (const { def, inst } of [meta, ...(input.supports ?? [])]) {
    const mods = def.levelScaling?.[inst.level]?.compiledMods ?? def.compiledMods ?? [];
    for (const mod of [...mods, ...(def.qualityCompiledMods ?? []).map(m => ({ ...m,
      value: typeof m.value === 'number' ? m.value * inst.quality : m.value }))]) {
      if (!/^(EnergyGenerated|MaximumEnergy|EnergyRefundChance|EnergyConsumeHalfChance|CooldownRecovery)$/.test(mod.name)) continue;
      db.addMod({ ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Meta: ${def.name.en}` });
    }
  }
  const data = { ...meta.def.skillData, ...meta.def.levelScaling?.[meta.inst.level]?.skillData };
  const costs = payloads.filter(p => !p.def.supportContext && !p.def.skillData?.fromSupport)
    .map(p => calcSocketedSkillEnergy(p.def));
  const total = costs.reduce((n, cost) => n + cost, 0);
  const invocation = Boolean(skillTypes.Invocation);
  const mult = (name: string) => Math.max(0, 1 + db.sum('INC', name) / 100) * db.more(name);
  const capacity = invocation ? Math.round((Number(data.maxEnergy ?? 0) + db.sum('BASE', 'MaximumEnergy')) * mult('MaximumEnergy')) : undefined;
  const result: Poe2EnergyResult = { triggered: false, triggerRate: 0, maxEnergy: total,
    energyCostTotal: total, energyPerSecond: 0, triggerRateCap: Infinity, ...(capacity !== undefined ? { capacity } : {}) };
  const fallback = (message: string) => ({ ...result, triggerInfoMessage: message });
  if (total <= 0) return fallback(`${meta.def.name.en} has no socketed skills that use Energy`);
  if (capacity !== undefined && total > capacity) return fallback(`${meta.def.name.en} cannot store enough Energy to trigger its socketed skills`);
  const energyMult = mult('EnergyGenerated');
  let energy = 0, eventRate = 0;
  if (typeof data.energyPerMetreDodgeRolling === 'number') {
    const movement = input.movementSpeedMod ?? 1;
    const rollSpeed = mult('DodgeRollSpeed') * movement;
    const baseDistance = db.sum('BASE', 'DodgeRollDistance') || 4.6;
    const alternateQuality = db.flag('GemlingQuality') ? Number(data.alternateQualityDodgeRollDistance ?? 0) * meta.inst.quality : 0;
    const distance = Math.floor((baseDistance + alternateQuality) * mult('DodgeRollDistance') * Math.sqrt(movement) * 10 + 1e-9) / 10;
    if (!db.flag('CannotDodgeRoll') && !db.flag('Condition:CannotDodgeRoll') && rollSpeed > 0) {
      const rollTime = (db.sum('BASE', 'DodgeRollTime') || 1) * mult('DodgeRollTime') /
        Math.sqrt(rollSpeed) / (input.actionSpeedMod ?? 1);
      eventRate = Math.floor(distance + 1e-9) / rollTime;
    }
    energy = data.energyPerMetreDodgeRolling;
    result.triggerSource = meta.def.name.en;
  } else if (data.energyPerPowerOnCrit !== undefined || data.energyPerPowerOnShock !== undefined || data.energyPerPowerOnMeleeHit !== undefined) {
    const power = db.sum('BASE', 'MonsterPower') || 20;
    let bestRate = -1;
    for (const source of input.sources ?? []) {
      const sourceMult = source.energyMultiplier ?? 1;
      const maxAward = capacity !== undefined && sourceMult * energyMult > 0 ? capacity / (sourceMult * energyMult) : Infinity;
      let award = 0, rate = source.hitRate;
      if (data.energyPerPowerOnCrit !== undefined) {
        award = Number(data.energyPerPowerOnCrit) * power;
        rate *= source.critChance / 100;
      } else if (data.energyPerPowerOnMeleeHit !== undefined) {
        if (!source.melee) continue;
        award = Number(data.energyPerPowerOnMeleeHit) * power;
      } else {
        const shock = rate * (source.shockChance ?? 0) / 100;
        const ignite = rate * (source.igniteChance ?? 0) / 100;
        const freeze = source.freezeRate ?? 0;
        rate = shock + ignite + freeze;
        if (rate <= 0) continue;
        award = (shock * Math.min(Number(data.energyPerPowerOnShock ?? 0) * power, maxAward) +
          ignite * Math.min(Number(data.energyPerPowerOnIgnite ?? 0) * power *
            (source.igniteDamage ?? 0) / Math.max(1, source.ailmentThreshold ?? 1), power, maxAward) +
          freeze * Math.min(Number(data.energyPerPowerOnFreeze ?? 0) * power, maxAward)) / rate;
      }
      award = Math.floor(award * sourceMult * energyMult * 100 + 1e-9) / 100;
      const candidate = award > 0 ? rate / Math.ceil(total / award - 1e-9) : 0;
      if (candidate > bestRate) {
        bestRate = candidate; energy = energyMult > 0 ? award / energyMult : 0; eventRate = rate;
        result.triggerSource = source.name;
      }
    }
    if (bestRate < 0) return fallback(`No ${meta.def.name.en} Triggering Skill Found`);
  } else {
    return fallback(`No ${meta.def.name.en} Triggering Skill Found`);
  }
  const energyPerEvent = Math.floor(energy * energyMult * 100 + 1e-9) / 100;
  if (energyPerEvent * eventRate <= 0 && !result.triggerSource) return fallback(`${meta.def.name.en} gains no Energy`);
  if (eventRate <= 0 && data.energyPerMetreDodgeRolling !== undefined) return fallback(`${meta.def.name.en} gains no Energy from dodge roll metres`);
  if (energyPerEvent <= 0 || eventRate <= 0) return fallback(`${meta.def.name.en} gains no Energy`);
  let events = 0, averageCost = 0;
  for (const [refund, chance] of poe2EnergyRefundOutcomes(costs, db.sum('BASE', 'EnergyRefundChance') / 100,
    invocation ? db.sum('BASE', 'EnergyConsumeHalfChance') / 100 : 0)) {
    const cost = total - refund;
    const needed = cost / energyPerEvent;
    events += chance * (invocation ? needed : Math.ceil(needed - 1e-9));
    averageCost += chance * cost;
  }
  if ((input.skillCooldown ?? 0) > 0) result.triggerRateCap = 1 / roundPoe2Cooldown(input.skillCooldown!);
  if (capacity !== undefined) {
    const cooldown = roundPoe2Cooldown(Number(data.cooldown ?? meta.def.cooldown ?? 0.2) / mult('CooldownRecovery'));
    result.triggerRateCap = Math.min(result.triggerRateCap, Math.floor(capacity / averageCost + 1e-9) / cooldown);
  }
  result.triggered = true;
  result.energyPerSecond = energyPerEvent * eventRate;
  result.triggerRate = energyPerEvent > 0 ? Math.min(eventRate / events, result.triggerRateCap) : 0;
  return result;
}
