import { KeywordFlag, ModFlag, type Mod } from '@webpob/core';
import { affinityMods } from './poe2Sync2854Affinity.js';
import type { Poe2ParserRule } from './modParserPoe2.js';

/**
 * PoE 2 modifier parser rules for PoB2 #2854 (Pale Sovereign's Demand Affinity),
 * #2726 (1.0 Unique modifiers), and #2873 (Bloodmarked / Opening Blows / Strike cull).
 */
function base(name: string, value: number, source: string, flags = 0, keywordFlags = 0): Mod {
  return { name, type: 'BASE', value, source, flags, keywordFlags };
}

export const POE2_SYNC_2873_MOD_RULES: Poe2ParserRule[] = [
  { pattern: /^Grants ((?:Lesser|Moderate|Greater) .+ Affinity)(?:\(\.\.\.\))?$/i,
    build: (m, src) => affinityMods(m[1]!, src) },
  { pattern: /^Opening Blows Leech ([\d.]+)% of Physical Attack Damage as Life$/i,
    build: (m, src) => [{
      ...base('PhysicalDamageLifeLeech', Number(m[1]), src, ModFlag.Attack, KeywordFlag.Hit),
      tags: [{ type: 'Condition', var: 'OpeningBlow' }],
    }] },
  { pattern: /^Physical Spell Hits inflict Bleeding$/i,
    build: (_, src) => [{
      ...base('BleedChance', 100, src, ModFlag.Spell | ModFlag.Hit),
      tags: [{ type: 'SkillType', skillType: 'Physical' }],
    }] },
  { pattern: /^Always Poison on Hit with Attacks$/i,
    build: (_, src) => [base('PoisonChance', 100, src, 0, KeywordFlag.Attack)] },
  { pattern: /^Critical Strikes have Culling Strike$/i,
    build: (_, src) => [{
      ...base('CritCanCull', 1, src), type: 'FLAG', value: true,
      tags: [{ type: 'SkillType', skillType: 'Strike' }],
    }] },
  { pattern: /^Lose (\d+)% of current Runic Ward when Effect ends to gain (\d+)% of that amount as Guard for (\d+) seconds$/i,
    build: (m, src) => [
      base('WardLossOnFlaskEnd', Number(m[1]), src),
      base('GuardFromWardOnFlaskEnd', Number(m[1]) * Number(m[2]) / 100, src),
      base('GuardDuration', Number(m[3]), src),
    ] },
  { pattern: /^Gain Guard equal to Current Runic Ward for (\d+) seconds when Effect ends$/i,
    build: (m, src) => [base('GuardFromWardOnFlaskEnd', 100, src), base('GuardDuration', Number(m[1]), src)] },
  { pattern: /^Regenerate ([\d.]+)% of maximum Runic Ward per second during Effect$/i,
    build: (m, src) => [base('WardRegenPercent', Number(m[1]), src)] },
  { pattern: /^Excess Life Recovery added as Guard for (\d+) seconds$/i,
    build: (m, src) => [base('GuardFromLifeFlaskRecovery', 100, src), base('GuardDuration', Number(m[1]), src)] },
];
