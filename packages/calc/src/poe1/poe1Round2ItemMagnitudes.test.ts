import { describe, expect, it } from 'vitest';
import { parseItemText, xmlToBuild } from '@webpob/codec';
import { resolveItemEffectiveStats } from '../localItem.js';
import { parseModLine } from '../modParser.js';

function parseItem(text: string) {
  return parseItemText(text.trim(), 'synthetic-item', 'poe1')!;
}

describe('PoE 1 item modifier magnitudes', () => {
  it.each([
    ['Simplex Amulet', '100% increased Explicit Modifier magnitudes', '+120 to Intelligence', '+80 to maximum Life'],
    ['Helical Ring', '50% increased Suffix Modifier magnitudes', '+90 to Intelligence', '+40 to maximum Life'],
    ['Cogwork Ring', '25% increased Suffix Modifier magnitudes', '+75 to Intelligence', '+40 to maximum Life'],
  ])('applies the crafted %s modifier magnitude', (base, magnitude, attribute, life) => {
    const item = parseItem(
      ['Rarity: Rare', 'Synthetic Jewellery', base, 'Crafted: true',
        'Implicits: 1', magnitude, '{suffix}+60 to Intelligence', '{prefix}+40 to maximum Life'].join('\n'),
    );
    expect(item.modLines?.map(line => line.modTags)).toEqual([undefined, ['suffix'], ['prefix']]);
    expect(resolveItemEffectiveStats(item, 'poe1').globalExplicits).toEqual([attribute, life]);
  });

  it('trusts advanced affix headers over conflicting stat text', () => {
    const item = parseItem(
      'Item Class: Rings\nRarity: Rare\nSynthetic Ring\nHelical Ring\n--------\n' +
      '{ Implicit Modifier }\n50% increased Suffix Modifier magnitudes (implicit)\n--------\n' +
      '{ Prefix Modifier "Synthetic" (Tier: 1) — Attribute }\n+60(50-60) to Intelligence\n' +
      '{ Suffix Modifier "Synthetic" (Tier: 1) — Life }\n+40(30-40) to maximum Life',
    );
    expect(item.modLines?.find(line => line.line === '+60 to Intelligence')?.modTags).toEqual(['attribute', 'prefix']);
    expect(item.modLines?.find(line => line.line === '+40 to maximum Life')?.modTags).toEqual(['life', 'suffix']);
    expect(resolveItemEffectiveStats(item, 'poe1').globalExplicits)
      .toEqual(['+60 to Intelligence', '+60 to maximum Life']);
  });

  it('combines an Intrinsic Catalyst with Helical magnitude on ranged and fixed suffixes', () => {
    const item = parseItem(
      'Rarity: Rare\nSynthetic Ring\nHelical Ring\nCrafted: true\nCatalyst: Intrinsic\nCatalystQuality: 20\n' +
      'Implicits: 1\n50% increased Suffix Modifier magnitudes\n' +
      '{suffix}{tags:attribute}+60 to Intelligence\n' +
      '{suffix}{tags:attribute}{range:1}+(50-59) to Strength\n' +
      '{suffix}{tags:resistance}+30% to Fire Resistance\n' +
      '{prefix}{tags:attribute}+60 to Dexterity',
    );
    expect(item.explicits).toEqual(['+72 to Intelligence', '+70 to Strength', '+30% to Fire Resistance', '+72 to Dexterity']);
    expect(resolveItemEffectiveStats(item, 'poe1').globalExplicits)
      .toEqual(['+102 to Intelligence', '+100 to Strength', '+45% to Fire Resistance', '+72 to Dexterity']);
  });

  it('applies a Dextral Catalyst from the inline suffix tag only', () => {
    const item = parseItem(
      'Rarity: Rare\nSynthetic Ring\nHelical Ring\nCrafted: true\nCatalyst: Dextral\nCatalystQuality: 20\n' +
      'Implicits: 1\n50% increased Suffix Modifier magnitudes\n' +
      '{suffix}+60 to Strength\n+60 to Dexterity',
    );
    expect(resolveItemEffectiveStats(item, 'poe1').globalExplicits).toEqual(['+102 to Strength', '+90 to Dexterity']);
  });

  it('keeps separate catalyst provenance for equal parsed rolls', () => {
    const item = parseItem(
      'Rarity: Rare\nSynthetic Ring\nHelical Ring\nCrafted: true\nCatalyst: Intrinsic\nCatalystQuality: 20\n' +
      'Implicits: 1\n50% increased Suffix Modifier magnitudes\n' +
      '{suffix}{tags:attribute}+50 to Strength\n{suffix}+60 to Strength',
    );
    expect(item.explicits).toEqual(['+60 to Strength', '+60 to Strength']);
    expect(resolveItemEffectiveStats(item, 'poe1').globalExplicits).toEqual(['+85 to Strength', '+90 to Strength']);
  });

  it('doubles an Eyes of the Greatwolf ranged implicit after catalyst scaling', () => {
    const item = parseItem(
      'Rarity: Unique\nEyes of the Greatwolf\nGreatwolf Talisman\n' +
      'Catalyst: Intrinsic\nCatalystQuality: 20\nImplicits: 1\n' +
      '{tags:attribute}{range:0.5}(10-20)% increased Attributes\nImplicit Modifier magnitudes are doubled',
    );
    expect(resolveItemEffectiveStats(item, 'poe1').globalImplicits).toEqual(['36% increased Attributes']);
  });

  it('scales only the unveiled explicit rolls on Cane of Kulemak', () => {
    const item = parseItem(
      'Rarity: Unique\nCane of Kulemak\nSerpentine Staff\nCrafted: true\nImplicits: 1\n' +
      '{veiled}+20% to Chaos Resistance\n' +
      '50% increased Unveiled Modifier magnitudes\n' +
      '{veiled}+20 to Strength\n+20 to Dexterity (veiled)\n' +
      '{tags:unveiled}+20 to Intelligence\n{tags:veiled}+20 to all Attributes\n' +
      '+20% to Fire Resistance',
    );
    expect(item.modLines?.filter(line => /^\+20/.test(line.line) && line.modTags?.includes('unveiled'))).toHaveLength(5);
    const result = resolveItemEffectiveStats(item, 'poe1');
    expect(result.globalImplicits).toEqual(['+20% to Chaos Resistance']);
    expect(result.globalExplicits).toEqual([
      '50% increased Unveiled Modifier magnitudes',
      '+30 to Strength', '+30 to Dexterity', '+30 to Intelligence', '+30 to all Attributes',
      '+20% to Fire Resistance',
    ]);
  });

  it('recomputes the local armour panel after a crafted Tailoring Orb magnitude', () => {
    const item = parseItem(
      'Rarity: Rare\nTailored Plate\nGlorious Plate\nCrafted: true\nArmour: 1187\nImplicits: 1\n' +
      '8% increased Explicit Defence Modifier magnitudes\n' +
      '{tags:defences}+100 to Armour\n{tags:life}+100 to maximum Life\n' +
      '{tags:life}+10% to Fire Resistance while you have Energy Shield',
    );
    expect(item.localStatsPrecomputed).toBe(true);
    const result = resolveItemEffectiveStats(item, 'poe1');
    expect(result.armourStats?.armour).toBe(1000);
    expect(result.globalExplicits).toEqual([
      '+100 to maximum Life', '+10% to Fire Resistance while you have Energy Shield',
    ]);
  });

  it('recomputes the local weapon panel and reduced critical magnitude from advanced copy', () => {
    const item = parseItem(
      'Item Class: Bows\nRarity: Rare\nTempered Bow\nSpine Bow\n--------\n' +
      'Physical Damage: 200-400\nCritical Strike Chance: 9.00%\n--------\n' +
      '{ Enchant Modifier }\n10% increased Explicit Physical Modifier magnitudes (enchant)\n' +
      '{ Enchant Modifier }\n25% reduced Explicit Critical Modifier magnitudes (enchant)\n--------\n' +
      '{ Prefix Modifier "Synthetic" (Tier: 1) — Physical, Damage }\n' +
      'Adds 50(40-50) to 100(80-100) Physical Damage\n' +
      '{ Suffix Modifier "Synthetic" (Tier: 1) — Critical }\n40(30-40)% increased Critical Strike Chance',
    );
    expect(item.localStatsPrecomputed).toBe(true);
    expect(resolveItemEffectiveStats(item, 'poe1').weaponStats).toMatchObject({
      physicalMin: 93, physicalMax: 225, critChance: 8.45,
    });
  });

  it('applies an unrolled magnitude to global lines with a saved weapon panel', () => {
    const item = parseItem(
      'Rarity: Rare\nTempered Bow\nSpine Bow\nPhysical Damage: 93-225\nImplicits: 1\n' +
      '10% increased Explicit Physical Modifier magnitudes\n' +
      '{range:1}Adds (40-50) to (80-100) Physical Damage to Spells',
    );
    const result = resolveItemEffectiveStats(item, 'poe1');
    expect(result.weaponStats).toMatchObject({ physicalMin: 93, physicalMax: 225 });
    expect(result.globalExplicits).toEqual(['Adds 55 to 110 Physical Damage to Spells']);
  });

  it('keeps baked character panels and explicit rolls from PoB XML', () => {
    const build = xmlToBuild(
      '<PathOfBuilding><Build className="Marauder" level="90"/><Items>' +
      '<Item id="1">\nRarity: RARE\nBaked Plate\nGlorious Plate\nArmour: 1000\n' +
      'Implicits: 1\n8% increased Explicit Defence Modifier magnitudes\n+108 to Armour\n</Item>' +
      '<Item id="2">\nRarity: RARE\nBaked Bow\nSpine Bow\nPhysical Damage: 93-225\n' +
      'Implicits: 1\n10% increased Explicit Physical Modifier magnitudes\n' +
      'Adds 55 to 110 Physical Damage\nAdds 55 to 110 Physical Damage to Spells\n</Item>' +
      '</Items></PathOfBuilding>',
    );
    const plate = resolveItemEffectiveStats(build.items.imp_item_1!, 'poe1');
    const bow = resolveItemEffectiveStats(build.items.imp_item_2!, 'poe1');
    expect(plate.armourStats?.armour).toBe(1000);
    expect(bow.weaponStats).toMatchObject({ physicalMin: 93, physicalMax: 225 });
    expect(bow.globalExplicits).toEqual(['Adds 55 to 110 Physical Damage to Spells']);
  });

  it('does not double-scale pre-baked character Simplex/Helical XML items that carry <ModRange/> children', () => {
    const build = xmlToBuild(
      '<PathOfBuilding><Build className="Witch" level="100"/><Items>' +
      '<Item id="1">\nRarity: RARE\nEntropy Torc\nSimplex Amulet\nUnique ID: 00000000000000000000000000000001\n' +
      'Catalyst: Intrinsic\nCatalystQuality: 20\nLevelReq: 67\nImplicits: 3\n' +
      '-2 to Maximum Prefixes\n-1 to Maximum Suffixes\n100% increased Explicit Modifier magnitudes\n' +
      '+110 to all Attributes\n26% increased Attributes\n' +
      '<ModRange range="0.5" id="1"/>\n<ModRange range="0.5" id="2"/>\n<ModRange range="0.5" id="3"/>\n' +
      '<ModRange range="0.5" id="4"/>\n<ModRange range="0.5" id="5"/>\n' +
      '</Item></Items></PathOfBuilding>',
    );
    const simplex = resolveItemEffectiveStats(build.items.imp_item_1!, 'poe1');
    expect(simplex.globalExplicits).toEqual(['+110 to all Attributes', '26% increased Attributes']);
  });

  it('marks all non-magnitude explicit lines on advancedCopy Cane of Kulemak as unveiled', () => {
    const item = parseItem(
      'Rarity: Unique\nCane of Kulemak\nSerpentine Staff\nImplicits: 1\n' +
      '18% Chance to Block Spell Damage while wielding a Staff\n' +
      '{range:0.5}(60-90)% increased Unveiled Modifier magnitudes\n' +
      '{range:1}(120-140)% increased Chaos Damage\n' +
      '{range:1}+(30-40)% to Chaos Damage over Time Multiplier',
    );
    const result = resolveItemEffectiveStats(item, 'poe1');
    expect(result.globalExplicits).toEqual([
      '75% increased Unveiled Modifier magnitudes',
      '245% increased Chaos Damage',
      '+70% to Chaos Damage over Time Multiplier',
    ]);
  });
});

describe('PoE 1 zero-base defence uniques', () => {
  it.each([
    ['The Apostate', false],
    ['The Apostate', true],
    ['  FOULBORN THE APOSTATE  ', false],
    ['  FOULBORN THE APOSTATE  ', true],
  ])('uses only local flat defences for %s (precomputed: %s)', (name, precomputed) => {
    const item = {
      ...parseItem('Rarity: Unique\nThe Apostate\nCabalist Regalia\nImplicits: 0\n100% increased Energy Shield'),
      name,
      armourStats: { armour: 100, evasion: 100, energyShield: 88 },
      localStatsPrecomputed: precomputed,
    };
    const empty = resolveItemEffectiveStats(item, 'poe1').armourStats;
    expect(empty?.energyShield ?? 0).toBe(0);
    expect(empty?.armour ?? 0).toBe(0);
    expect(empty?.evasion ?? 0).toBe(0);
    const flat = resolveItemEffectiveStats({ ...item, explicits: ['+25 to maximum Energy Shield', '+15 to Armour'] }, 'poe1');
    expect(flat.armourStats).toEqual({ energyShield: 25, armour: 15 });
    expect(flat.globalExplicits).toEqual([]);
  });
});

describe('PoE 1 Harvest Accuracy enchant', () => {
  const wand = parseItem(
    'Rarity: Rare\nEnchanted Wand\nImbued Wand\nCrafted: true\nQuality: 20\nImplicits: 1\n' +
    '{enchant}Grants 1% increased Accuracy per 2% Quality\n{crafted}+6% to Quality',
  );

  it('uses the effective quality in both crafted and imported headers', () => {
    expect(resolveItemEffectiveStats(wand, 'poe1').globalImplicits)
      .toEqual(['10% increased Global Accuracy Rating']);
    const imported = parseItem(wand.rawText!.replace('Crafted: true\nQuality: 20', 'Quality: +26%'));
    expect(resolveItemEffectiveStats(imported, 'poe1').globalImplicits)
      .toEqual(['13% increased Global Accuracy Rating']);
  });

  it('adds local quality when the item has no quality header', () => {
    const withoutHeader = parseItem(wand.rawText!.replace('Quality: 20\n', ''));
    expect(resolveItemEffectiveStats(withoutHeader, 'poe1').globalImplicits)
      .toEqual(['3% increased Global Accuracy Rating']);
    expect(resolveItemEffectiveStats({ ...wand, rawText: undefined }, 'poe1').globalImplicits)
      .toEqual(['13% increased Global Accuracy Rating']);
  });

  it.each(['Weapon 1', 'Weapon 2'] as const)('emits a global Accuracy increase for %s', slotType => {
    const { globalImplicits } = resolveItemEffectiveStats({ ...wand, slotType }, 'poe1');
    expect(globalImplicits).toEqual(['10% increased Global Accuracy Rating']);
    expect(parseModLine(globalImplicits[0]!, 'Harvest enchant', { game: 'poe1' })).toMatchObject([
      { name: 'Accuracy', type: 'INC', value: 10, flags: 0, keywordFlags: 0 },
    ]);
  });
});
