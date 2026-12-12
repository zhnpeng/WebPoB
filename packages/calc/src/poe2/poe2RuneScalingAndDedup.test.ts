import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Item, type Poe2RunesDataset } from '@webpob/core';
import { createSamplePoe2Build, registerBaseItems, registerPoe2RunesData, resolvePoe2RuneNameToEn } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { classifyPoe2RuneSlotCategory, evaluatePoe2UnbakedSocketedRunes, refreshPoe2ItemRunesFromDataset } from './poe2RuneRuntime.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { runCalcSetup } from '../calcSetup.js';

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'));
const dataset: Poe2RunesDataset = read('poe2-runes');
beforeAll(() => { registerBaseItems(read('poe2-bases')); registerPoe2RunesData(dataset); });
const item = (baseName: string, runes: string[], effect = 0): Item => ({ id: 'rune-item', name: baseName, baseName, rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: effect ? [`${effect}% increased effect of Socketed Runes`] : [], runes });
const effects = (weapon: Item, slot = 'Weapon 1', data: Poe2RunesDataset | null = dataset) => evaluatePoe2UnbakedSocketedRunes([{ item: weapon, slot }], 'poe2', { datasetRunes: data }).addedStatLines.flatMap(g => g.lines);

describe('upstream #2725 rune scaling and slot classifications', () => {
  it.each(['Attuned Wand', 'Runic Fork', 'Druidic Staff'])('applies 200%% rune effect to the caster %s', base => {
    expect(classifyPoe2RuneSlotCategory('Weapon 1', item(base, []))).toBe('caster');
    expect(effects(item(base, ['Lesser Desert Rune'], 200))).toEqual(['Gain 36% of Damage as Extra Fire Damage']);
    expect(effects(item(base, ['Perfect Iron Rune', 'Perfect Iron Rune'], 200))).toEqual(['180% increased Spell Damage', '180% increased Spell Damage']);
  });
  it.each([dataset, null])('keeps dataset and fallback martial leech equal', data => {
    const weapon = item('Claymore', ['Lesser Body Rune']);
    expect(classifyPoe2RuneSlotCategory('Weapon 1', weapon)).toBe('weapon');
    expect(effects(weapon, 'Weapon 1', data)).toEqual(['Leeches 5% of Physical Damage as Life']);
  });
  it('scales raw caster rune implicits but preserves settled enchant values', () => {
    for (const [line, expected] of [['{rune}Gain 12% of Damage as Extra Fire Damage', 'Gain 36% of Damage as Extra Fire Damage'], ['{enchant}{rune}Gain 36% of Damage as Extra Fire Damage', 'Gain 36% of Damage as Extra Fire Damage']]) {
      const parsed = parseItemText(`Rarity: Rare\nTest\nAttuned Wand\nRune: Lesser Desert Rune\nImplicits: 1\n${line}\n200% increased effect of Socketed Runes`, 'scaled', 'poe2')!;
      expect(resolveItemEffectiveStats(parsed, 'poe2').globalImplicits).toEqual([expected]);
    }
  });
  it.each(['rune', 'soul core'])('scales unlabelled raw %s lines with category-specific effect', kind => {
    const parsed = item('Attuned Wand', []);
    parsed.explicits = [`200% increased effect of Socketed ${kind === 'rune' ? 'Runes' : 'Soul Cores'}`];
    parsed.implicits = ['{rune}12% increased Spell Damage'];
    expect(resolveItemEffectiveStats(parsed, 'poe2').globalImplicits).toEqual(['36% increased Spell Damage']);
    parsed.implicits = ['{enchant}{rune}36% increased Spell Damage'];
    expect(resolveItemEffectiveStats(parsed, 'poe2').globalImplicits[0]).toContain('36%');
  });
  it.each([
    ['Plated Buckler', 'Ancient Rune of Dueling', '30% increased Parried Debuff Magnitude'],
    ['Painted Targe', 'Idol of Greust', 'Gain Deflection Rating equal to 20% of Evasion Rating'],
    ['Crest Shield', 'Idol of Greust', '+25% of Armour also applies to Elemental Damage'],
  ])('matches the upstream shield slot key on %s', (base, rune, line) => {
    expect(effects(item(base, [rune]), 'Weapon 2')).toEqual([line]);
  });
  it('accepts both Mjolner spellings with identical dataset effects', () => {
    expect(resolvePoe2RuneNameToEn('Legacy of Mjolner')).toBe(resolvePoe2RuneNameToEn('Legacy of Mjölner'));
    expect(dataset.runes!['Legacy of Mjolner']).toEqual(dataset.runes!['Legacy of Mjölner']);
  });
});

describe('settled rune deduplication', () => {
  it('recomputes a legacy Torment Jacket header using the 1.0 Reckoner base', () => {
    const legacy = parseItemText('Rarity: Rare\nPhoenix Shell\nTorment Jacket\nEvasion: 248\nEnergy Shield: 76\nImplicits: 1\n30% increased Elemental Ailment Threshold\n+37 to maximum Life', 'legacy', 'poe2')!;
    expect(resolveItemEffectiveStats(legacy, 'poe2').armourStats).toMatchObject({ evasion: 234, energyShield: 72 });
  });
  it('merges wrapped rune lines before removing stale exported values', () => {
    const data = { game: 'poe2', runes: { 'Synthetic Rune': { wand: { type: 'Rune', lines: ['Gain 20% of Damage as Extra Fire Damage if you have an additional Power Charge'] } } } } as Poe2RunesDataset;
    const weapon = item('Attuned Wand', ['Synthetic Rune']);
    weapon.implicits = ['Gain 10% of Damage as Extra Fire Damage if you have an additional Power Charge', '+5 to maximum Mana'];
    weapon.rawText = 'Rune: Synthetic Rune\n{enchant}{rune}Gain 10% of Damage as Extra Fire Damage if you have an\n{enchant}{rune}additional Power Charge\n+5 to maximum Mana';
    const refreshed = refreshPoe2ItemRunesFromDataset(weapon, data);
    expect(refreshed.implicits).toEqual(['+5 to maximum Mana']);
    expect(effects(refreshed, 'Weapon 1', data)).toEqual(['Gain 20% of Damage as Extra Fire Damage if you have an additional Power Charge']);
    expect(refreshPoe2ItemRunesFromDataset(refreshed, data)).toBe(refreshed);
  });
  it('keeps composite rune effects on refreshed Unique ID items exactly once', () => {
    const weapon = parseItemText('Rarity: Rare\nTest\nRunic Fork\nUnique ID: synthetic-rune-id\nRune: Rune of Reach\nImplicits: 2\n{enchant}{rune}Remnants you create have 75% reduced effect\n{enchant}{rune}Remnants can be collected from 150% further away\n200% increased effect of Socketed Runes', 'reach', 'poe2')!;
    const refreshed = refreshPoe2ItemRunesFromDataset(weapon, dataset);
    expect(refreshed.implicits).toEqual([]);
    expect(effects(refreshed)).toEqual(['Remnants you create have 75% reduced effect', 'Remnants can be collected from 150% further away']);
  });
  it('integrates two Perfect Iron Runes as 360% Spell Damage without duplicate implicits', () => {
    const weapon = parseItemText('Rarity: Rare\nTest\nAttuned Wand\nUnique ID: synthetic-iron-id\nRune: Perfect Iron Rune\nRune: Perfect Iron Rune\nImplicits: 1\n{enchant}{rune}360% increased Spell Damage\n200% increased effect of Socketed Runes', 'iron', 'poe2')!;
    const build = createSamplePoe2Build(); build.ascendancyId = ''; build.tree.allocatedNodeIds = []; build.items = { iron: weapon }; build.equipped = { 'Weapon 1': 'iron' }; build.config.customMods = '';
    const setup = runCalcSetup(build);
    const spell = setup.db.entriesByPrefix('').flatMap(([, mods]) => mods).filter(m => m.name === 'Damage' && m.type === 'INC' && (m.flags & ModFlag.Spell) !== 0 && /Rune/.test(m.source));
    expect(spell.reduce((sum, m) => sum + Number(m.value), 0)).toBe(360);
  });
});
