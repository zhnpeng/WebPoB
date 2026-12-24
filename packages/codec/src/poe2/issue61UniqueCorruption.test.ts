import { describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { buildItemViaCanonicalPipeline, type CanonicalItemSpec } from '../canonicalItemBuilder.js';
import { formatItemToPobText, inferPoe2AugmentSockets, inferPoe2JewelSockets, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

const spec: CanonicalItemSpec = {
  game: 'poe2', id: 'unique', rarity: 'UNIQUE', name: 'Test Gauntlets',
  baseName: 'Burnished Gauntlets', slotType: 'Gloves', quality: 0,
};

describe('PoE 2 unique corruption and socket imports', () => {
  function shareAmulet(text: string) {
    const build = createEmptyBuild('poe2');
    build.items.amulet = parseItemText(text, 'amulet', 'poe2')!;
    build.equipped.Amulet = 'amulet';
    const shared = xmlToBuild(buildToPobXml(build));
    return shared.items[shared.equipped.Amulet!]!;
  }

  it('keeps max Astramentis rolls editable independently of Adaptive Catalyst quality through XML', () => {
    const implicit = '{tags:attribute}{range:1}+(5-7) to all Attributes';
    const explicit = '{tags:attribute}{range:1}+(50-100) to all Attributes';
    let text = ['Rarity: UNIQUE', 'Astramentis', 'Stellar Amulet', 'Catalyst: Adaptive',
      'CatalystQuality: 20', 'Implicits: 1', implicit, explicit].join('\n');
    for (let pass = 0; pass < 2; pass++) {
      const shared = shareAmulet(text);
      expect(shared.implicits).toEqual(['+8 to all Attributes']);
      expect(shared.explicits).toEqual(['+120 to all Attributes']);
      text = formatItemToPobText(shared, 'poe2');
      expect(text).toContain(implicit);
      expect(text).toContain(explicit);
      expect(text).not.toContain('{unscalable}');
    }
    expect(shareAmulet(text.replaceAll('{range:1}', '{range:0.5}'))).toMatchObject({
      implicits: ['+7 to all Attributes'], explicits: ['+90 to all Attributes'],
    });
    expect(shareAmulet(text.replace('CatalystQuality: 20', 'CatalystQuality: 0'))).toMatchObject({
      catalystQuality: 0, implicits: ['+7 to all Attributes'], explicits: ['+100 to all Attributes'],
    });
  });

  it.each([
    ['Astramentis', 'Stellar Amulet', '-4 Physical Damage taken from Attack Hits', '-5 Physical Damage taken from Attack Hits'],
    ["Xoph's Blood", 'Amber Amulet', 'Enemies in your Presence have -25% to Fire Resistance',
      'Enemies in your Presence have -31% to Fire Resistance'],
  ])('restores unscaled fixed and midpoint rolls for %s after XML', (name, base, fixed, scaled) => {
    const mult = '{corruptedRange:1.22}';
    const astramentis = name === 'Astramentis';
    let text = ['Rarity: UNIQUE', name, base, 'Implicits: 0',
      ...(astramentis ? [mult + '+(50-100) to all Attributes'] : []), mult + fixed, 'Corrupted'].join('\n');
    for (let pass = 0; pass < 2; pass++) {
      const shared = shareAmulet(text);
      expect(shared.explicits).toEqual(astramentis ? ['+92 to all Attributes', scaled] : [scaled]);
      expect(shared.modLines?.at(-1)).toMatchObject({
        corruptedRange: 1.22, corruptionSource: { body: fixed, resolved: scaled },
      });
      text = formatItemToPobText(shared, 'poe2');
      expect(text).toContain(mult + fixed);
    }
    expect(shareAmulet(text.replaceAll(mult, '').replace('\nCorrupted', '')).explicits)
      .toEqual(astramentis ? ['+75 to all Attributes', fixed] : [fixed]);
  });

  it('keeps independent Dreadroar endpoints through sanctification and catalyst scaling', () => {
    const roll = '{range:0,1}Adds (8-13) to (17-22) Physical Damage to Attacks';
    const text = ['Rarity: UNIQUE', 'Dreadroar', 'Bloodstone Amulet', 'Catalyst: Reaver', 'CatalystQuality: 20',
      'Implicits: 0', '{tags:attack}{corruptedRange:1.22}' + roll, 'Sanctified'].join('\n');
    const shared = shareAmulet(text);
    expect(shared.sanctified).toBe(true);
    expect(shared.explicits).toEqual(['Adds 12 to 32 Physical Damage to Attacks']);
    const formatted = formatItemToPobText(shared, 'poe2');
    expect(formatted).toContain('{tags:attack}{corruptedRange:1.22}' + roll);
    const reset = shareAmulet(formatted.replace('{corruptedRange:1.22}', '').replace('CatalystQuality: 20', 'CatalystQuality: 0'));
    expect(reset.explicits).toEqual(['Adds 8 to 22 Physical Damage to Attacks']);
    expect(formatItemToPobText(reset, 'poe2')).toContain(roll);
  });

  it('distinguishes editable inputs from equal baked rolls and rounds negative midpoints before scaling', () => {
    const text = ['Rarity: RARE', 'Test Amulet', 'Amber Amulet', 'Catalyst: Sinistral', 'Implicits: 0',
      '{prefix}+50 to maximum Life', '{tags:prefix}{unscalable}+60 to maximum Life',
      '{corruptedRange:1.22}(-25--24)% to Fire Resistance', '+(10-20) to Dexterity'].join('\n');
    const shared = shareAmulet(text);
    expect(shared.explicits).toEqual([
      '+60 to maximum Life', '+60 to maximum Life', '-31% to Fire Resistance', '+15 to Dexterity',
    ]);
    const formatted = formatItemToPobText(shared, 'poe2');
    expect(formatted).toContain('{prefix}+50 to maximum Life\n{tags:prefix}{unscalable}+60 to maximum Life');
    expect(formatted).toContain('+(10-20) to Dexterity');
    expect(shareAmulet(formatted.replace('CatalystQuality: 20', 'CatalystQuality: 0')).explicits.slice(0, 2))
      .toEqual(['+50 to maximum Life', '+60 to maximum Life']);
  });

  it.each(['S S S', 'S S S S S'])('applies corruption once with extra sockets %s', sockets => {
    const runes = sockets.split(' ').map(() => 'Iron Rune');
    let item = buildItemViaCanonicalPipeline({
      ...spec, doubleCorrupted: true, sockets, runes,
      enchantMods: ['20% increased Armour', '+1 to Level of all Skill Gems', 'Allocates Crushing Fear'],
      implicitMods: ['+10 to Strength'],
      mutatedMods: ['{range:0.75}{corruptedRange:1.22}+(40-120) to maximum Life'],
      explicitMods: ['{corruptedRange:1.22}+50 to maximum Mana'],
    });
    for (let pass = 0; pass < 3; pass++) {
      expect(item).toMatchObject({
        doubleCorrupted: true, corrupted: true, socketCount: runes.length, sockets, runes,
        explicits: ['+122 to maximum Life', '+61 to maximum Mana'],
      });
      expect(item.modLines?.map(m => m.bucket)).toEqual(['enchant', 'enchant', 'enchant', 'implicit', 'explicit', 'explicit']);
      expect(item.modLines?.[4]).toMatchObject({ mutated: true, corruptedRange: 1.22 });
      const text = formatItemToPobText(item, 'poe2');
      expect(text).toContain('Twice Corrupted');
      expect(text).toContain('{corruptedRange:1.22}{range:0.75}+(40-120) to maximum Life');
      const rebuilt = buildItemViaCanonicalPipeline({
        ...spec, explicitMods: text.split('\n').filter(l => l.includes('{corruptedRange:')),
      });
      expect(rebuilt.explicits).toEqual(item.explicits);
      item = parseItemText(text, spec.id, 'poe2')!;
    }
  });

  it('never reattaches a corruption scalar to a flat value without its source template', () => {
    const item = buildItemViaCanonicalPipeline({
      ...spec, explicitMods: ['{unscalable}{corruptedRange:1.22}+122 to maximum Life'],
    });
    expect(item.explicits).toEqual(['+122 to maximum Life']);
    const text = formatItemToPobText(item, 'poe2');
    expect(text).not.toContain('{corruptedRange:');
    expect(parseItemText(text, spec.id, 'poe2')?.explicits).toEqual(item.explicits);
  });

  it.each([false, true])("converts Cadigan's Epiphany with an expanded rune line = %s", expanded => {
    const runes = ["Cadigan's Epiphany"];
    const runeMods = expanded ? ['Destroys all Augment Sockets on the item to create a Jewel Socket'] : [];
    const raw = ['Rarity: UNIQUE', spec.name, spec.baseName, 'Sockets: S', 'Rune: ' + runes[0],
      'Implicits: ' + runeMods.length, ...runeMods.map(line => '{rune}' + line)].join('\n');
    const source = { implicits: runeMods, explicits: [], runes };
    expect(inferPoe2JewelSockets(source)).toBe(1);
    expect(inferPoe2AugmentSockets(source)).toBe(0);
    for (const gloves of [
      parseItemText(raw, spec.id, 'poe2')!,
      buildItemViaCanonicalPipeline({ ...spec, sockets: 'S', runes, runeMods }),
    ]) {
      expect(gloves).toMatchObject({ socketCount: 0, jewelSocketCount: 1 });
      expect(formatItemToPobText(gloves, 'poe2')).toContain('Sockets: J\n');
      const build = createEmptyBuild('poe2');
      build.items = { unique: gloves, jewel: parseItemText('Rarity: RARE\nTest Jewel\nSapphire\nImplicits: 0\n+7 to Dexterity', 'jewel', 'poe2')! };
      build.equipped = { Gloves: 'unique', 'Gloves Jewel Socket 1': 'jewel' } as typeof build.equipped;
      const shared = xmlToBuild(buildToPobXml(build));
      expect(shared.items[shared.equipped.Gloves!]).toMatchObject({ socketCount: 0, jewelSocketCount: 1, runes });
      const id = (shared.equipped as Record<string, string>)['Gloves Jewel Socket 1']!;
      expect(shared.items[id]?.baseName).toBe('Sapphire');
    }
  });
});
