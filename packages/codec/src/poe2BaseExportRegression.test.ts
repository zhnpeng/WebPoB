import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, registerBaseItems, resolveBaseItemName } from '@webpob/data';
import type { Item } from '@webpob/core';
import { formatItemToPobText, parseItemText } from './itemParser.js';
import { buildToPobXml } from './pobCode.js';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'synthetic', name: 'Synthetic Armour', baseName: '圣礼束衣', rarity: 'RARE', slotType: 'Body Armour', quality: 20,
    armourStats: { energyShield: 874 }, implicits: [], explicits: ['+100 to maximum Life'], ...overrides };
}

beforeAll(() => registerBaseItems({ game: 'poe2', count: 7, bases: {
  'Sacramental Robe': { a: [0, 0, 153, 0] },
  'Baroque Gloves': { a: [0, 0, 61, 0] },
  'Luxurious Slippers': { a: [0, 0, 71, 0] },
  'Blacksteel Crest Shield': { a: [256, 0, 71, 25] },
  'Omen Crest Shield': { a: [100, 0, 30, 25] },
  'Aegis Buckler': { a: [0, 148, 0, 20] },
  'Synthetic Vestments': { zh: '合成法衣', a: [0, 0, 100, 0] },
} }));

describe('PoE 2 canonical bases for Desktop PoB exports', () => {
  it.each([
    ['5% increased Critical Strike Chance', '5% increased Critical Hit Chance'],
    ['10% increased Critical Strike Chance for Spells', '10% increased Critical Hit Chance for Spells'],
    ['+10% to Global Critical Strike Multiplier', '10% increased Critical Damage Bonus'],
    ['-10% to Global Critical Strike Multiplier', '10% reduced Critical Damage Bonus'],
    ['暴击几率提高 5%', '5% increased Critical Hit Chance'],
    ['42% increased effect of Suffix Modifiers', '42% increased Effect of Suffixes'],
    ['60% increased effect of Socketed Items', '60% increased effect of Socketed Augment Items'],
    ['Companions deal 82% increased Damage to Marked Enemies', 'Companions deal 82% increased Damage to your Marked targets'],
    ['Minion Command Skills have 30% increased Cooldown Recovery Rate', 'Minions have 30% increased Cooldown Recovery Rate for Command Skills'],
    ['Minion Skills have 8% increased Reservation Efficiency', '8% increased Reservation Efficiency of Minion Skills'],
    ['Companion Skills have 15% increased Reservation Efficiency', '15% increased Reservation Efficiency of Companion Skills'],
    ['Gain Ailment Threshold equal to 10% of Maximum Energy Shield', 'Gain additional Ailment Threshold equal to 10% of Maximum Energy Shield'],
    ['14% increased Recoup Effect Speed', '14% increased speed of Recoup Effects'],
    ['12% increased Spell Damage with Triggered Spells', 'Triggered Spells deal 12% increased Spell Damage'],
    ['25% increased Magnitude of Aura Skills', '25% increased Aura Magnitudes'],
    ['15% increased Reservation Efficiency of Meta Skills', 'Meta Skills have 15% increased Reservation Efficiency'],
    ['8% increased Energy gained by Meta Skills', 'Meta Skills gain 8% increased Energy'],
    ['19% increased Area of Effect of Attack Skills', '19% increased Area of Effect for Attacks'],
    ['Offering Skills have 12% increased Effect', 'Offering Skills have 12% increased Buff effect'],
    ['Small Passive Skills in Radius have 25% increased Effect', '25% increased effect of Small Passive Skills in Radius'],
    ['Jewel Socket Passive Skills containing Corrupted Magic Jewels have 42% increased Effect', '42% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels'],
    ['50% chance to fire an additional Projectile', '+50% Surpassing chance to fire an additional Projectile'],
    ['Spell Skills have 25% chance to fire 2 additional Projectiles', '25% chance for Spell Skills to fire 2 additional Projectiles'],
    ['You take no Extra Damage from Critical Hits', 'Take no Extra Damage from Critical Hits'],
    ['50% reduced Extra Damage taken from Critical Hits', 'You take 50% reduced Extra Damage from Critical Hits'],
    ['Spells that Cost Life Gain 105% of Damage as Extra Physical Damage', 'Gain 105% of Damage as Extra Physical Damage with Spells that Cost Life'],
  ])('uses upstream PoE 2 wording for %s', (source, canonical) => {
    expect(normalizeStatLineToPoe2En(source)).toBe(canonical);
    expect(normalizeStatLineToPoe2En(canonical)).toBe(canonical);
  });

  it('normalizes each gameplay line and preserves established non-critical import aliases', () => {
    const source = '{rune}5% increased Critical Strike Chance\nMinion Command Skills have 30% increased Cooldown Recovery Rate';
    expect(normalizeStatLineToPoe2En(source)).toBe('{rune}5% increased Critical Hit Chance\nMinions have 30% increased Cooldown Recovery Rate for Command Skills');
    expect(normalizeStatLineToPoe2En('95% increased effect of Socketed Items', { target: 'import' })).toBe('95% increased effect of Socketed Items');
    expect(normalizeStatLineToPoe2En('5% increased Critical Strike Chance', { target: 'import' })).toBe('5% increased Critical Hit Chance');
  });

  it('keeps the legacy PoE 1 normalization and XML wording', () => {
    expect(normalizeStatLineToEn('暴击几率提高 5%')).toBe('5% increased Critical Strike Chance');
    const source = item({ baseName: 'Diamond', explicits: ['5% increased Critical Strike Chance', '+10% to Global Critical Strike Multiplier'] });
    const build = createSamplePoe2Build();
    build.items = { [source.id]: source };
    const poe1 = buildToPobXml({ ...build, game: 'poe1' });
    expect(poe1).toContain('5% increased Critical Strike Chance');
    expect(poe1).toContain('+10% to Global Critical Strike Multiplier');
    const poe2 = buildToPobXml(build);
    expect(poe2).toContain('5% increased Critical Hit Chance');
    expect(poe2).toContain('10% increased Critical Damage Bonus');
    expect(source.explicits[0]).toBe('5% increased Critical Strike Chance');
  });

  it('preserves modifier tags and the upstream 0_5 Oasis keystone for From Nothing', () => {
    const source = item({ baseName: 'Diamond', name: 'From Nothing', rarity: 'UNIQUE',
      implicits: ['{rune}5% increased Critical Strike Chance'],
      explicits: ['Passives in radius of Oasis can be Allocated without being connected to your tree'] });
    const build = createSamplePoe2Build();
    build.items = { [source.id]: source };
    const xml = buildToPobXml(build);
    expect(xml).toContain('Radius: Small');
    expect(xml).toContain('{rune}5% increased Critical Hit Chance');
    expect(xml).toContain('Passives in radius of Oasis can be Allocated without being connected to your tree');
  });

  it.each([
    ['圣礼束衣', 'Sacramental Robe'], ['巴洛克手套', 'Baroque Gloves'], ['奢华便鞋', 'Luxurious Slippers'],
    ['邪恶束衣', 'Vile Robe'], ['罪孽权杖', 'Omen Sceptre'], ['红玉', 'Ruby'],
    ['融冰咒符', 'Thawing Charm'], ['融冰护符', 'Thawing Charm'], ['终极生命药剂', 'Ultimate Life Flask'],
    ['终极魔力药剂', 'Ultimate Mana Flask'], ['非凡魔力药剂', 'Transcendent Mana Flask'],
  ])('resolves the CN base %s', (base, canonical) => {
    expect(resolveBaseItemName(base, 'poe2')).toBe(canonical);
    expect(formatItemToPobText(item({ baseName: base }), 'poe2').split('\n')[2]).toBe(canonical);
  });

  it('accepts localized names from an enriched base contract', () => {
    expect(resolveBaseItemName('合成法衣', 'poe2')).toBe('Synthetic Vestments');
  });

  it('keeps imported total defence headers authoritative when resolving a Chinese base', () => {
    const parsed = parseItemText('Rarity: RARE\nSynthetic Armour\n圣礼束衣\nQuality: 20\nEnergy Shield: 874\nImplicits: 0\n100% increased Energy Shield', 'armour', 'poe2')!;
    expect(parsed.baseName).toBe('Sacramental Robe');
    expect(parsed.armourStats?.energyShield).toBe(874);
    expect(parsed.localStatsPrecomputed).toBe(true);
    expect(formatItemToPobText(parsed, 'poe2')).toContain('Energy Shield: 874');
  });

  it.each([
    ['充沛之终极生命药剂', 'Ultimate Life Flask'],
    ['丰盛终极魔力药剂之充能', 'Ultimate Mana Flask'],
    ['Bubbling Ultimate Life Flask of Recovery', 'Ultimate Life Flask'],
    ['恢弘融冰咒符之恢复', 'Thawing Charm'],
  ])('exports a Magic item using its canonical base instead of its display name: %s', (name, canonical) => {
    const source = item({ name, baseName: name, rarity: 'MAGIC', slotType: 'Flask 1', armourStats: undefined });
    const text = formatItemToPobText(source, 'poe2');
    expect(text.split('\n')[1]).toBe(canonical);
    expect(parseItemText(text, 'magic', 'poe2')?.baseName).toBe(canonical);
  });

  it('replaces a generic Shield with a valid base of the same defence types without changing totals', () => {
    const source = item({ baseName: 'Shield', slotType: 'Weapon 2', quality: 0,
      armourStats: { armour: 256, energyShield: 71, blockChance: 25 } });
    const text = formatItemToPobText(source, 'poe2');
    expect(text.split('\n')[2]).toBe('Blacksteel Crest Shield');
    expect(text).toContain('Armour: 256');
    expect(text).toContain('Energy Shield: 71');
    expect(text).toContain('Chance to Block: 25%');
    expect(source.baseName).toBe('Shield');
    expect(source.armourStats).toEqual({ armour: 256, energyShield: 71, blockChance: 25 });
  });

  it.each([['Buckler', 'Aegis Buckler'], ['Quiver', 'Blunt Quiver'], ['Focus', 'Antler Focus']])(
    'exports the generic %s using a valid PoE 2 base', (baseName, expected) => {
      const text = formatItemToPobText(item({ baseName, slotType: 'Weapon 2', quality: 0,
        armourStats: baseName === 'Buckler' ? { evasion: 148, blockChance: 20 } : undefined }), 'poe2');
      expect(text.split('\n')[2]).toBe(expected);
    },
  );

  it('passes the build game through XML serialization and keeps Rune/Bonded metadata together', () => {
    const source = item({ runes: ['Fox Idol'], implicits: ['Bonded: +5% to Quality of all Skills'] });
    const build = createSamplePoe2Build();
    build.items = { [source.id]: source };
    build.equipped = { 'Body Armour': source.id };
    const xml = buildToPobXml(build);
    expect(xml).toContain('Sacramental Robe');
    expect(xml).not.toContain('圣礼束衣');
    expect(xml).toContain('Rune: Fox Idol');
    expect(xml).toContain('{rune}Bonded: +5% to Quality of all Skills');
  });

  it('restores a missing local Sceptre Spirit roll from the authoritative total header', () => {
    const source = item({ baseName: '罪孽权杖', slotType: 'Weapon 1', armourStats: undefined, quality: 0,
      implicits: ['+153 to Spirit'], explicits: ['+20 to Intelligence'] });
    const text = formatItemToPobText(source, 'poe2');
    expect(text).toContain('Omen Sceptre');
    expect(text).toContain('Spirit: 153');
    expect(text).toContain('53% increased Spirit');
    expect(source.explicits).toEqual(['+20 to Intelligence']);
    source.explicits = ['53% increased Spirit'];
    expect(formatItemToPobText(source, 'poe2').match(/53% increased Spirit/g)).toHaveLength(1);
  });
});
