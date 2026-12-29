import { DAMAGE_TYPES, type Mod } from '@webpob/core';
import type { Poe2ParserRule } from './modParserPoe2.js';

function modifier(name: string, source: string, value: number | true = true): Mod {
  return { name, type: value === true ? 'FLAG' : 'BASE', value, source, flags: 0, keywordFlags: 0 };
}

// Keep the original restriction for attribution and feed the existing per-type and DoT gates.
export function damageRestrictionFlags(all: boolean): string[] {
  return all
    ? ['CannotDealDamage', ...DAMAGE_TYPES.map(type => 'DealNo' + type), 'DealNoDoT']
    : ['CannotDealDot', 'DealNoDoT'];
}

export const POE2_V027_TRACK3_RULES: Poe2ParserRule[] = [
  {
    pattern: /^Banners also grant \+(\d+)% to all Elemental Resistances(?: for affected targets)?$/i,
    build: (m, src) => [modifier('BannerBonusAllEleResist', src, Number(m[1]))],
  },
  {
    pattern: /^Banners also grant (\d+(?:\.\d+)?)% of Life Regenerated per second(?: to affected targets)?$/i,
    build: (m, src) => [modifier('BannerBonusLifeRegenPercent', src, Number(m[1]))],
  },
  {
    pattern: /^(?:You (?:and (?:your |the Supported )?Minions? )?)?Gain Unholy Might(?: for \d+(?:\.\d+)? seconds)? (?:on Command|when you Command (?:them|a Minion))$/i,
    build: (_, src) => [modifier('UnholyMightOnCommand', src)],
  },
  {
    pattern: /^(?:You |(?:Supported )?Skills? )?(?:deal no|cannot deal|can't deal) Damage( over Time)?$/i,
    build: (m, src) => damageRestrictionFlags(!m[1]).map(name => modifier(name, src)),
  },
];
