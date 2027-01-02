import { KeywordFlag, type GemInstance } from '@webpob/core';
import { findSpectreCompanionEntry, getPoe2SpectreMonsterData } from '@webpob/data';
import type { ModDB } from '../modDb.js';
import { POE2_ALLY_LIFE_BY_GEM_LEVEL } from './poe2Sync2779Mechanics.js';

// Data/Minions.lua on f5cddbd1. Summons without a monster selection use
// the gem's native Life multiplier and fraction converted to Energy Shield.
const summons: Readonly<Record<string, readonly [life: number, es?: number]>> = {
  poe2_skeletalwarrior: [0.88],
  poe2_skeletalbrute: [1.2],
  poe2_skeletalreaver: [0.7],
  poe2_skeletalarsonist: [0.55, 0.1],
  poe2_skeletalsniper: [0.55],
  poe2_skeletalfrostmage: [0.53, 0.15],
  poe2_skeletalstormmage: [0.53, 0.15],
  poe2_skeletalcleric: [0.53, 0.15],
  poe2_raisezombie: [0.7],
  poe2_ascendancysummoninfernalhound: [0.88],
  poe2_rhoamount: [2],
  poe2_wolfpack: [1.1],
  poe2_hyenacackle: [1.1],
  poe2_ragingspirits: [0.25],
  poe2_ravenousswarm: [0.7],
  poe2_unearth: [0.35],
  poe2_azmerianwolf: [2.7],
  poe2_ascendancycorpsebeetles: [0.4],
  poe2_wildprotector: [1.5],
  poe2_summonsquire: [0.6213],
  poe2_skyfall: [1.2, 0],
  poe2_wardboundminions: [1, 0.15],
};

/** CalcPerform.calcMinion and CalcDefence.doActorLifeManaSpirit, before offence PerStat tags. */
export function poe2MinionLife(
  gem: Partial<Pick<GemInstance, 'gemId' | 'skillMinion' | 'nameSpec'>>,
  level: number,
  db: ModDB,
) {
  const id = gem.gemId?.toLowerCase() ?? '';
  const entry = gem.skillMinion || /(?:spectre|beast)$/.test(id)
    ? findSpectreCompanionEntry('poe2', gem.skillMinion, gem.nameSpec) : undefined;
  const monster = getPoe2SpectreMonsterData(entry?.id ?? gem.skillMinion);
  const [lifeMult, es = 0] = summons[id] ?? [id.includes('skitteringstone') ? 1.5 : 1];
  const base = Math.floor(POE2_ALLY_LIFE_BY_GEM_LEVEL[level - 1]! * (monster?.life || entry?.lifeMult || lifeMult))
    + db.sum('BASE', 'Life', 0, KeywordFlag.Minion);
  const esFraction = (monster?.es ?? entry?.energyShieldMult ?? es) + db.sum('BASE', 'LifeConvertToEnergyShield') / 100;
  const converted = Math.min(1, esFraction + db.sum('BASE', ['LifeConvertToArmour', 'LifeConvertToEvasion']) / 100);
  const lifeInc = db.flag('SquireLifeAppliesToToughness') ? 0 : db.sum('INC', 'Life', 0, KeywordFlag.Minion);
  const scale = (1 + lifeInc / 100) * db.more('Life', 0, KeywordFlag.Minion);
  const override = db.override('Life') ?? (id === 'poe2_manifestweapon' || id === 'poe2_azmerianswarm' ? 1 : undefined);
  return {
    life: override ?? Math.max(1, Math.round((base * (1 - converted) + db.sum('BASE', 'ExtraLife')) * scale + db.sum('BASE', 'LifeTotal'))),
    baseEsFromLife: Math.floor(base * esFraction),
  };
}
