import { KeywordFlag, type Build, type GemDefinition } from '@webpob/core';
import type { ModDB } from '../modDb.js';
import { roundPoe2Cooldown } from './poe2MetaTriggers.js';

// Older compact exports assigned these supports' base_limit_+ to cooldown uses.
// Correct the local skill DB only, and skip already migrated gem definitions.
export function migratePoe2SkillLimits(db: ModDB, supports: Map<string, number>,
  lookup: (id: string) => GemDefinition | undefined): void {
  for (const id of supports.keys()) {
    if (!['poe2_increaselimitsupport', 'poe2_increaselimitsupporttwo', 'poe2_morganastempestsupport'].includes(id)) continue;
    for (const mod of lookup(id)?.compiledMods ?? []) {
      if (mod.name !== 'AdditionalCooldownUses' || typeof mod.value !== 'number') continue;
      db.addMod({ ...mod, source: id, value: -mod.value });
      db.addMod({ ...mod, source: id, name: 'SkillLimit' });
    }
  }
}

export function slamAftershock(db: ModDB, flags: number, keywords: number,
  earthquake: boolean, part: number, level: number, quality: number) {
  if (earthquake && part !== 2) return { effect: 1 };
  const chance = db.sum('BASE', ['AftershockChance', 'AftershockSurpassingChance'], flags, keywords);
  const effect = 1 + chance / 100;
  if (!earthquake) return { effect };

  // act_str.lua EarthquakePlayer stat set 2. Quality adds one patch per 10%.
  const base = db.sum('BASE', 'ActiveEarthquakeLimit', flags, keywords) ||
    (level < 9 ? 2 : level < 16 ? 3 : 4 + Math.floor((level - 16) / 5)) + quality / 10;
  const limit = Math.floor(base + db.sum('BASE', 'SkillLimit', flags, keywords));
  const seconds = db.sum('BASE', 'DetonationTime', flags, keywords) *
    (1 + db.sum('INC', 'DetonationTime', flags, keywords) / 100) * db.more('DetonationTime', flags, keywords);
  return { effect, cap: limit > 0 && seconds > 0 ? limit / seconds : undefined };
}

export interface CurseTiming {
  duration: number;
  delay: number;
  groundLimit: number;
  areasPerCast: number;
  frogInterval: number;
}

export function curseTiming(db: ModDB, flags: number, keywords: number,
  data: Record<string, number | boolean | string> | undefined, supports: Set<string>): CurseTiming {
  const kw = keywords | KeywordFlag.Curse;
  const mult = (stats: string | string[]) =>
    (1 + db.sum('INC', stats, flags, kw) / 100) * db.more(stats, flags, kw);
  const duration = (Number(data?.duration ?? 0) + db.sum('BASE', ['Duration', 'PrimaryDuration'], flags, kw)) *
    mult(['Duration', 'PrimaryDuration', 'CurseDuration']) * (supports.has('imminent doom') ? 0.4 : 1);
  const delay = (Number(data?.curseDelay ?? 0) + db.sum('BASE', 'CurseDelayBase', flags, kw)) *
    mult('CurseDelay') / Math.max(0.01, mult('CurseActivation'));
  const ground = supports.has('cursed ground') || supports.has("doedre's undoing") || supports.has("hayoxi's fulmination");
  const repeats = 1 + db.sum('BASE', 'RepeatCount', flags, kw);
  return {
    duration: roundPoe2Cooldown(duration),
    delay: roundPoe2Cooldown(delay),
    groundLimit: ground ? 2 + db.sum('BASE', 'SkillLimit', flags, kw) : 0,
    areasPerCast: (supports.has('spell cascade') ? 3 : 1) * repeats,
    frogInterval: db.sum('BASE', 'ToadSpawnInterval', flags, kw) / 1000,
  };
}

// CalcTriggers.lua doomBlastRate / frogRate. The support trigger resolver applies
// cooldown caps after selecting the fastest compatible source.
export function curseTriggerRate(source: CurseTiming, casts: number, frogs: boolean,
  config: Build['config'], hexblastRate: () => number): number {
  if (casts <= 0) return 0;
  if (frogs) {
    const active = Math.min(casts * source.areasPerCast * source.duration, source.groundLimit);
    return source.frogInterval > 0 ? active / source.frogInterval : 0;
  }
  if (source.groundLimit > 0) return casts;
  const mode = config.rawInputs?.doomBlastSource;
  if (mode === 'hexblast') {
    const speed = hexblastRate();
    return speed > 0 ? 1 / (1 / casts + Math.max(1 / speed, source.delay)) : casts;
  }
  if (mode !== 'replacement' && source.duration > 1 / casts) return 1 / source.duration;
  return casts * Math.max(1, Number(config.rawInputs?.curseOverlaps) || 1);
}
