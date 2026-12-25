import type { Mod } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import type { ModDB } from '../modDb.js';

// Unlevelled item curses have their own stat table. A specified level selects the gem instead.
const defaults: Record<string, [string, 'BASE' | 'MORE' | 'INC', number]> = {
  despair: ['ChaosResist', 'BASE', -30],
  'elemental weakness': ['ElementalResist', 'BASE', -30],
  enfeeble: ['Damage', 'MORE', -20],
  'temporal chains': ['TemporalChainsActionSpeed', 'INC', -26],
  vulnerability: ['Armour', 'BASE', -191],
};

export interface ItemCurse {
  curseName: string;
  level?: number;
  effectPct: number;
  source: string;
}

export function parseItemCurse(line: string, source: string): ItemCurse | undefined {
  const match = line.match(/^Curse Enemies with (?:Level (\d+) )?(.+?) on \w+(?:,? with (\d+)% (increased|reduced) Effect)?$/i);
  if (!match || !defaults[match[2]!.toLowerCase()]) return;
  return { curseName: match[2]!, level: match[1] ? Number(match[1]) : undefined, source,
    effectPct: Number(match[3] ?? 0) * (match[4]?.toLowerCase() === 'reduced' ? -1 : 1) };
}

function curseStats(curse: string, level?: number): Pick<Mod, 'name' | 'type' | 'value'>[] {
  const fallback = defaults[curse];
  if (!fallback) return [];
  const gem = getGemById('poe2', 'poe2_' + curse.replaceAll(' ', ''));
  const mods = gem ? resolveGemLevelEntry(gem, level || 1)?.compiledMods ?? gem.compiledMods ?? [] : [];
  const stats = mods.filter(mod => mod.target === 'enemy')
    .map(mod => mod.name === 'IgnoreArmour'
      ? { name: 'Armour', type: 'BASE' as const, value: -Number(mod.value) }
      : { name: mod.name, type: mod.type, value: mod.value });
  if (level) return stats;
  // Defaults replace only the keyword's stat. Keep auxiliary level-one effects such as slower expiry.
  return [{ name: fallback[0], type: fallback[1], value: fallback[2] }, ...stats.filter(stat => stat.name !== fallback[0])];
}

export function applyItemCurse(target: ModDB, entry: ItemCurse, effect: number, self = false) {
  const stats = curseStats(entry.curseName.toLowerCase(), entry.level);
  for (const stat of stats) {
    // Player defences read individual resistances, enemy mitigation reads the combined stat.
    const names = self && stat.name === 'ElementalResist' ? ['FireResist', 'ColdResist', 'LightningResist'] : [stat.name];
    for (const name of names) {
      target.addMod({ ...stat, name, value: Math.trunc(Number(stat.value) * Math.max(0, effect)),
        flags: 0, keywordFlags: 0, source: entry.source + ' (' + entry.curseName + ')' });
    }
  }
  return stats.length > 0;
}

export function applySelfCurses(db: ModDB) {
  if (db.flag(['CurseImmune', 'UnaffectedByCurses'])) return;
  const seen = new Set<string>();
  for (const [, mods] of db.entriesByPrefix('SelfCursedWith')) {
    for (const mod of mods) {
      const match = String(mod.value).match(/^(?:Level (\d+) )?(.+?)(?:,? with (\d+)% increased Effect)?$/i);
      const name = match?.[2]?.toLowerCase();
      if (!match || !name || seen.has(name)) continue;
      const entry = { curseName: match[2]!, source: mod.source, level: Number(match[1]), effectPct: Number(match[3] ?? 0) };
      const effect = (1 + (db.sum('INC', 'CurseEffectOnSelf') + entry.effectPct) / 100) * db.more('CurseEffectOnSelf');
      if (applyItemCurse(db, entry, effect, true)) seen.add(name);
    }
  }
  if (seen.size) {
    db.addMod({ name: 'Condition:Cursed', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Self Curse' });
    db.setCondition('Cursed', true);
    db.setMultiplier('CurseOnSelf', seen.size);
  }
}
