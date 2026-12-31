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
