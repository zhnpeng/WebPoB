import { describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { getCleanItemModLines, getDisplayItemModEntries, stripItemModTags } from '@webpob/core';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { formatItemToPobText } from './itemParser.js';

describe('formatItemToPobText defensive resilience against non-string runtime mods', () => {
  it('never throws TypeError: raw.match is not a function when item mods contain objects/numbers/nulls (PoE 1)', () => {
    const pollutedItem = {
      id: 'corrupt_poe1_item',
      name: 'Corrupt Armor',
      baseName: 'Vaal Regalia',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      implicits: [
        { description: '+20 to maximum Life' },
        null,
        123,
        { unknown: true },
      ],
      explicits: [
        '+80 to maximum Life',
        { text: '+35% to Fire Resistance' },
        ['+30% to Cold Resistance', undefined, 456],
        { values: ['+25% to Lightning Resistance'] },
        {},
      ],
    } as unknown as Item;

    const text = formatItemToPobText(pollutedItem, 'poe1');
    expect(text).toContain('Rarity: RARE');
    expect(text).toContain('Vaal Regalia');
    expect(text).toContain('Implicits: 1');
    expect(text).toContain('+20 to maximum Life');
    expect(text).toContain('+80 to maximum Life');
    expect(text).toContain('+35% to Fire Resistance');
    expect(text).toContain('+30% to Cold Resistance');
    expect(text).toContain('+25% to Lightning Resistance');
  });

  it('handles non-array implicits/explicits and Time-Lost radius matching safely (PoE 2)', () => {
    const nonArrayItem = {
      id: 'corrupt_poe2_jewel',
      name: 'Brimstone Eye',
      baseName: 'Time-Lost Emerald',
      rarity: 'RARE',
      slotType: 'Jewel',
      quality: 0,
      implicits: null,
      explicits: [
        { description: 'Upgrades radius to Large' },
        'Small Passive Skills in Radius have 12% increased Effect',
        42,
        null,
        { nested: 'ignored' },
      ],
      runes: ['Iron Rune', 123, null],
    } as unknown as Item;

    const text = formatItemToPobText(nonArrayItem, 'poe2');
    expect(text).toContain('Radius: Large');
    expect(text).toContain('Rune: Iron Rune');
    expect(text).toContain('Upgrades radius to Large');
  });

  it('core itemContract & i18n normalizer safely ignore runtime non-string entries', () => {
    const pollutedItem = {
      implicits: ['+10 to Strength', { description: 'obj' }, 99, null],
      explicits: null,
    } as unknown as Item;

    expect(getCleanItemModLines(pollutedItem)).toEqual(['+10 to Strength']);
    expect(getDisplayItemModEntries(pollutedItem.implicits)).toEqual([
      { text: '+10 to Strength', isCrafted: false, isFractured: false },
    ]);
    expect(stripItemModTags(123 as unknown as string)).toBe('');
    expect(normalizeStatLineToEn({ description: 'x' } as unknown as string)).toBe('');
    expect(normalizeStatLineToPoe2En(null as unknown as string)).toBe('');
  });
});
