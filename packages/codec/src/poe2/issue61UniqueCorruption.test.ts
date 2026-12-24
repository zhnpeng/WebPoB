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
