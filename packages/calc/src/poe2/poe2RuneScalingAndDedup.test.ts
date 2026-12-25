import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Item, type Poe2RunesDataset } from '@webpob/core';
import { createSamplePoe2Build, getBaseItemStats, registerBaseItems, registerPoe2RunesData, resolvePoe2RuneNameToEn } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { classifyPoe2RuneSlotCategory, evaluatePoe2UnbakedSocketedRunes, refreshPoe2ItemRunesFromDataset, resolvePoe2ItemLocalRuneLines } from './poe2RuneRuntime.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { runCalcSetup } from '../calcSetup.js';

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'));
const dataset = read('poe2-runes') as Poe2RunesDataset & {
  runes: Record<string, Record<string, { lines: string[]; bonded?: string[] }>>;
};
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

describe('Darkness Enthroned generic Shield augments (#3019)', () => {
  const shield = 'This item gains bonuses from Socketed Items as though it was a Shield';
  const effect = '75% increased effect of Socketed Augment Items';
  const belt = (name: string): Item => ({
    ...item('Fine Belt', [name]), name: 'Darkness Enthroned', rarity: 'UNIQUE', slotType: 'Belt',
    explicits: [shield, effect],
  });
  function baked(original: Item, lines: string[]) {
    return parseItemText([
      'Rarity: UNIQUE', original.name, original.baseName, 'Rune: ' + original.runes![0],
      'Implicits: ' + lines.length, ...lines.map(l => '{enchant}{rune}' + l), ...original.explicits,
    ].join('\n'), original.id, 'poe2')!;
  }
  function augmentMods(testBelt: Item) {
    const build = createSamplePoe2Build();
    build.ascendancyId = '';
    build.tree.allocatedNodeIds = [];
    build.config.customMods = '';
    build.items = { [testBelt.id]: testBelt };
    build.equipped = { Belt: testBelt.id };
    return runCalcSetup(build).db.entriesByPrefix('').flatMap(([, mods]) => mods)
      .filter(m => m.source.includes(testBelt.name) && !['SocketedItemsEffect', 'IdolsGainBondedModifiers'].includes(m.name))
      .map(m => [m.name, m.value]);
  }

  it.each(['Idol of Greust', 'Ancient Rune of Dueling', 'Legacy of Dunkelhalt', 'Legacy of Rondel de Ezo'])(
    'excludes subtype-only %s from imported, refreshed and unbaked belts', name => {
      const direct = belt(name);
      const entry = dataset.runes[name]!;
      expect(entry.shield).toBeUndefined();
      const subtype = entry['tower shield'] ?? entry.buckler!;
      const imported = baked(direct, [...subtype.lines, ...(subtype.bonded ?? []).map(l => 'Bonded: ' + l)]);
      const refreshed = refreshPoe2ItemRunesFromDataset(imported, dataset);
      expect(refreshed.implicits).toEqual([]);
      expect(resolveItemEffectiveStats(imported, 'poe2', { allowBonded: true }).globalImplicits).toEqual([]);
      for (const testBelt of [direct, imported, refreshed]) {
        const result = evaluatePoe2UnbakedSocketedRunes([{ item: testBelt, slot: 'Belt' }], 'poe2',
          { datasetRunes: dataset, allowBonded: true });
        expect(result.addedStatLines).toEqual([]);
        expect(result.addedMods).toEqual([]);
        expect(resolvePoe2ItemLocalRuneLines('Belt', testBelt, dataset, { allowBonded: true })).toEqual([]);
        expect(augmentMods(testBelt)).toEqual([]);
      }
    },
  );

  it.each([
    { name: 'Rune of Vitality', expected: ['Recover 26 Life when you Block'], mods: [['LifeOnBlock', 26]] },
    { name: 'Soul Core of Ticaba', expected: ['Hits against you have 87% reduced Critical Damage Bonus'],
      mods: [['CritExtraDamageTaken', -87]] },
    { name: 'Idol of Silk', expected: ['26% increased Block chance while your Companion is in your Presence',
      '+5% to maximum Block chance'], mods: [['BlockChance', 26], ['BlockChanceMax', 5]] },
  ])('scales $name exactly once and ignores stale Parry Range', ({ name, expected, mods }) => {
    const direct = belt(name);
    const generic = dataset.runes[name]!.shield!;
    const raw = [...generic.lines];
    if (name === 'Idol of Silk') {
      direct.explicits.push('Idols socketed in this item gain the benefits of their Bonded modifiers');
      expect(generic.bonded).toEqual(['+3% to maximum Block chance']);
      raw.push('Bonded: +3% to maximum Block chance', 'Bonded: 30% increased Parry Range');
    }
    const imported = baked(direct, raw);
    const refreshed = refreshPoe2ItemRunesFromDataset(imported, dataset);
    expect(refreshed.implicits).toEqual([]);
    expect(resolveItemEffectiveStats(imported, 'poe2').globalImplicits).toEqual(expected);
    expect(effects(direct, 'Belt')).toEqual(expected);
    expect(effects(refreshed, 'Belt')).toEqual(expected);
    for (const testBelt of [direct, imported, refreshed]) expect(augmentMods(testBelt)).toEqual(mods);
  });

  it('keeps unrelated implicits and valid generic and Armour bonuses alongside a stale subtype line', () => {
    const mixed = belt('Idol of Greust');
    mixed.runes = ['Idol of Greust', 'Rune of Vitality', 'Lesser Desert Rune'];
    mixed.implicits = ['+9 to maximum Mana', '{enchant}{rune}+43% of Armour also applies to Elemental Damage',
      '{enchant}{rune}Recover 15 Life when you Block', '{enchant}{rune}+10% to Fire Resistance'];
    expect(resolveItemEffectiveStats(mixed, 'poe2').globalImplicits).toEqual([
      '+9 to maximum Mana', 'Recover 26 Life when you Block', '+17% to Fire Resistance',
    ]);
    const refreshed = refreshPoe2ItemRunesFromDataset(mixed, dataset);
    expect(refreshed.implicits).toEqual(['+9 to maximum Mana']);
    expect(effects(refreshed, 'Belt')).toEqual(['Recover 26 Life when you Block', '+17% to Fire Resistance']);
  });
});

describe('four shield rune subtypes', () => {
  it.each([false, true])('uses only the Darkness Enthroned Shield bucket (generic key present: %s)', current => {
    const belt = item('Wide Belt', ['Synthetic Rune'], 100);
    belt.name = 'Darkness Enthroned';
    belt.slotType = 'Belt';
    belt.explicits.push('This item gains bonuses from Socketed Items as though it was a Shield');
    const bucket = (value: number) => ({ type: 'Rune', lines: ['+' + value + ' to maximum Life'] });
    const data = { runes: { 'Synthetic Rune': { weapon: bucket(1), caster: bucket(2), targe: bucket(3),
      'tower shield': bucket(4), ...(current ? { shield: bucket(5) } : {}) } } } as Poe2RunesDataset;
    expect(effects(belt, 'Belt', data)).toEqual([current ? '+10 to maximum Life' : '+8 to maximum Life']);
    registerPoe2RunesData(data);
    try {
      belt.implicits = [current ? '{rune}+5 to maximum Life' : '{rune}+4 to maximum Life'];
      expect(resolveItemEffectiveStats(belt, 'poe2').globalImplicits).toEqual([
        current ? '+10 to maximum Life' : '+8 to maximum Life',
      ]);
    } finally {
      registerPoe2RunesData(dataset);
    }
  });
  const shields = [
    ['Plated Buckler', 'buckler'], ['Aureate Targe', 'targe'],
    ['Emblem Crest Shield', 'crest shield'], ['Splintered Tower Shield', 'tower shield'],
    ['Venerable Defender', 'targe'], ['Glacial Fortress', 'tower shield'],
  ] as const;
  const withBonded = (shield: Item) => evaluatePoe2UnbakedSocketedRunes(
    [{ item: shield, slot: 'Weapon 2' }], 'poe2', { datasetRunes: dataset, allowBonded: true },
  ).addedStatLines.flatMap(g => g.lines);

  it('resolves Ward shields from tags and keeps catalog tags ahead of supplied defences', () => {
    const bases = read('poe2-bases').bases as Record<string, { t?: string; a?: number[]; g?: string[] }>;
    const wardShields = Object.entries(bases).filter(([, base]) => base.t === 'Shield' && Boolean(base.a?.[4]));
    expect(wardShields.length).toBeGreaterThanOrEqual(13);
    for (const [base, entry] of wardShields) {
      const parrying = entry.g?.includes('dex_shield') || entry.g?.includes('str_dex_shield');
      expect(effects(item(base, ['Ancient Rune of Dueling']), 'Weapon 2'), base).toEqual(parrying ? ['30% increased Parried Debuff Magnitude'] : []);
      expect(effects(item(base, ['Soul Core of Ticaba']), 'Weapon 2'), base).toEqual(['Hits against you have 50% reduced Critical Damage Bonus']);
      expect(resolvePoe2ItemLocalRuneLines('Weapon 2', item(base, ['Ox Idol']), dataset), base).toEqual(['15% increased Block chance']);
    }
    expect(effects({ ...item('Glacial Fortress', ['Ancient Rune of Dueling']), armourStats: { evasion: 100 } }, 'Weapon 2')).toEqual([]);
    expect(effects({ ...item('Venerable Defender', ['Ancient Rune of Dueling']), armourStats: { armour: 100 } }, 'Weapon 2')).toEqual(['30% increased Parried Debuff Magnitude']);
  });
  it.each([
    ['Synthetic Buckler', { armour: 100 }, true], ['Synthetic Targe', { armour: 100 }, true],
    ['Synthetic Crest Shield', { evasion: 100 }, false], ['Synthetic Tower Shield', { evasion: 100 }, false],
    ['Shield', { evasion: 100 }, true], ['Shield', { armour: 100, evasion: 100 }, true],
    ['Shield', { armour: 100, energyShield: 100 }, false], ['Shield', { armour: 100 }, false],
    ['Shield', {}, false],
  ])('uses name then defences then the generic fallback for %s', (base, armourStats, parrying) => {
    expect(effects({ ...item(base, ['Ancient Rune of Dueling']), armourStats }, 'Weapon 2')).toEqual(parrying ? ['30% increased Parried Debuff Magnitude'] : []);
  });

  it.each(shields)('gives Idol of Silk the correct block and Bonded effects on %s', (base, subtype) => {
    const shield = item(base, ['Idol of Silk']);
    expect(classifyPoe2RuneSlotCategory('Weapon 2', shield)).toBe('armour');
    expect(effects(shield, 'Weapon 2')).toEqual(['15% increased Block chance while your Companion is in your Presence']);
    expect(withBonded(shield)).toEqual([
      '15% increased Block chance while your Companion is in your Presence', '+3% to maximum Block chance',
      ...(subtype === 'buckler' ? ['30% increased Parry Range'] : []),
    ]);
  });
  it.each(shields)('selects Greust and Dueling by subtype on %s', (base, subtype) => {
    const parrying = subtype === 'buckler' || subtype === 'targe';
    expect(withBonded(item(base, ['Idol of Greust']))).toEqual([
      parrying ? 'Gain Deflection Rating equal to 20% of Evasion Rating' : '+25% of Armour also applies to Elemental Damage',
      '12% increased Damage for each type of Elemental Ailment on Enemy',
    ]);
    expect(effects(item(base, ['Ancient Rune of Dueling']), 'Weapon 2')).toEqual(
      parrying ? ['30% increased Parried Debuff Magnitude'] : [],
    );
  });
  it.each(shields)('applies Ticaba and local Ox Idol block on %s', (base) => {
    expect(effects(item(base, ['Soul Core of Ticaba']), 'Weapon 2')).toEqual(['Hits against you have 50% reduced Critical Damage Bonus']);
    const shield: Item = { ...item(base, ['Ox Idol']), slotType: 'Weapon 2', armourStats: getBaseItemStats(base, 0, 'poe2')!.armour, localStatsPrecomputed: false };
    const lines = resolvePoe2ItemLocalRuneLines('Weapon 2', shield, dataset);
    expect(lines).toEqual(['15% increased Block chance']);
    const before = resolveItemEffectiveStats({ ...shield, runes: [] }, 'poe2').armourStats!.blockChance!;
    const after = resolveItemEffectiveStats({ ...shield, implicits: lines }, 'poe2').armourStats!.blockChance!;
    expect(after).toBe(Math.floor(before * 1.15));
  });
  it.each(['Idol of the Sycophant', 'Idol of the Martyr', 'Idol of the Pharisee'])('resolves %s on martial weapons, wands and staves', name => {
    for (const base of ['Claymore', 'Attuned Wand', 'Druidic Staff']) {
      expect(withBonded(item(base, [name]))).toEqual([
        ...dataset.runes![name]!['weapon']!.lines!, ...dataset.runes![name]!['weapon']!.bonded!,
      ]);
    }
  });
  it('refreshes an imported Aureate Targe with Idol of Silk exactly once', () => {
    const parsed = parseItemText('Rarity: Rare\nSilken Guard\nAureate Targe\nRune: Idol of Silk\nImplicits: 3\n{enchant}{rune}15% increased Block chance while your Companion is in your Presence\n{enchant}{rune}Bonded: +3% to maximum Block chance\n{enchant}{rune}Bonded: 30% increased Parry Range', 'silk', 'poe2')!;
    const refreshed = refreshPoe2ItemRunesFromDataset(parsed, dataset);
    expect(refreshed.implicits).toEqual([]);
    expect(withBonded(refreshed)).toEqual(['15% increased Block chance while your Companion is in your Presence', '+3% to maximum Block chance']);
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
