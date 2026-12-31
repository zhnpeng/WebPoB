import type { BuildConfig } from '@webpob/core';
import type { ModDB } from '../modDb.js';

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

export function primePoe1GemTags(db: ModDB, minionBaseDb: ModDB, raw: BuildConfig['rawInputs']) {
  const combat = db.getEvalContext().conditions.Combat !== false;
  const corpses = Number(raw?.multiplierCorpseConsumedRecently);
  const count = combat && Number.isFinite(corpses) ? Math.max(0, Math.trunc(corpses)) : 0;
  db.setMultiplier('CorpseConsumedRecently', count);
  db.setCondition('ConsumedCorpseRecently', combat && (count > 0 ||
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

/** CalcOffence.lua:823-909,2526. FINAL samples one hit per cycle, FINAL_DPS samples every hit. */
export function poe1RepeatPlan(db: ModDB, flags: number, kw: number, repeatable = true) {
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
