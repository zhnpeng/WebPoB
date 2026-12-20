import type { Mod } from '@webpob/core';
import { parseModCompositional } from '../compositionalModParser.js';
import type { Poe2ParserRule } from './modParserPoe2.js';

const conditions: Record<string, string> = {
  curse: 'Cursed', mark: 'Marked', shock: 'Shocked', electrocute: 'Electrocuted',
  freeze: 'FrozenByYou', chill: 'ChilledByYou', poison: 'Poisoned', ignite: 'Ignited',
  blind: 'Blinded', hinder: 'Hindered', maim: 'Maimed',
};

function enemyMods(text: string, source: string): Mod[] {
  const base = { source, flags: 0, keywordFlags: 0 };
  if (/^cannot recharge energy shield$/i.test(text)) {
    return [{ ...base, name: 'NoEnergyShieldRecharge', type: 'FLAG', value: true }];
  }
  const res = /^([+-]?\d+)% to (all |all elemental |fire |cold |lightning |chaos |elemental )resistances?$/i.exec(text);
  if (res) {
    const kind = res[2]!.trim().toLowerCase();
    return ['Fire', 'Cold', 'Lightning', 'Chaos'].filter(el =>
      kind === 'all' || (kind.endsWith('elemental') && el !== 'Chaos') || kind === el.toLowerCase()
    ).map(el => ({ ...base, name: el + 'Resist', type: 'BASE', value: Number(res[1]) }));
  }
  return parseModCompositional(text, source, { game: 'poe2' });
}

export const POE2_SYNC_2779_MOD_RULES: Poe2ParserRule[] = [
  {
    pattern: /^Enemies you (?!Electrocute have \d+% (?:increased|reduced) Damage taken$)(Curse|Mark|Shock|Electrocute|Freeze|Chill|Poison|Ignite|Blind|Hinder|Maim) (?:have (.+)|(cannot Recharge Energy Shield))$/i,
    build: (m, source) => enemyMods(m[2] ?? m[3]!, source).map(mod => ({
      ...mod, target: 'enemy',
      tags: [...(mod.tags ?? []), { type: 'Condition', var: conditions[m[1]!.toLowerCase()]! }],
    })),
  },
  {
    pattern: /^(\d+)% of Damage from Deflected Hits is taken from your Damageable Companion's Life before you$/i,
    build: (m, source) => [{
      name: 'TakenFromCompanionBeforeYouFromDeflected',
      type: 'BASE', value: Number(m[1]), flags: 0, keywordFlags: 0, source,
    }],
  },
];
