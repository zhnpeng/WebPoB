import { describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { getCleanItemModLines, getDisplayItemModEntries, stripItemModTags } from '@webpob/core';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { formatItemToPobText, parseItemText } from './itemParser.js';
import { decodePobCodeToXml, encodeBuildToPobCode, importBuildFromCode } from './pobCode.js';
import { getSampleBuild } from '@webpob/data';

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

  it('scales tagged Intrinsic Catalyst mods per upstream PoB1 and stays idempotent across parse->format->parse & build round-trips', () => {
    const pobRingText = [
      'Rarity: RARE',
      'Omni Band',
      'Amethyst Ring',
      'Catalyst: Intrinsic',
      'CatalystQuality: 20',
      'Implicits: 1',
      '{tags:attribute}+16 to all Attributes',
      '{tags:attribute}{crafted}+20 to Strength and Intelligence',
      '{tags:attribute}{range:1}+(16-20) to Strength',
      '{tags:attribute}15% increased Attributes',
      '{tags:attribute}{unscalable}+10 to Dexterity',
      '+20 to Intelligence',
      '+35% to Fire Resistance',
    ].join('\n');
    const first = parseItemText(pobRingText, 'poe1');
    expect(first).not.toBeNull();
    // Tagged lines scale by 1.2x (floor toward zero), matching upstream PoB1 `Item.lua:36`
    expect(first!.implicits).toEqual(['+19 to all Attributes']);
    expect(first!.explicits).toEqual([
      '+24 to Strength and Intelligence',
      '+24 to Strength',
      '18% increased Attributes',
      '+10 to Dexterity', // {unscalable} is never scaled
      '+20 to Intelligence', // untagged / already-baked line is never scaled
      '+35% to Fire Resistance', // non-attribute tag is never scaled
    ]);

    // Multi-pass item text round-trip (`parse -> format -> parse -> format -> parse`) must be 100% idempotent
    const second = parseItemText(formatItemToPobText(first!, 'poe1'), 'poe1');
    const third = parseItemText(formatItemToPobText(second!, 'poe1'), 'poe1');
    expect(second!.implicits).toEqual(first!.implicits);
    expect(second!.explicits).toEqual(first!.explicits);
    expect(third!.implicits).toEqual(first!.implicits);
    expect(third!.explicits).toEqual(first!.explicits);
    expect(third!.catalyst).toBe('Intrinsic');
    expect(third!.catalystQuality).toBe(20);

    // Full build -> PoB share code -> build -> PoB share code -> build idempotence
    const base = getSampleBuild('poe1');
    const withRing = {
      ...base,
      items: { ...base.items, 'cat-ring-1': { ...first!, id: 'cat-ring-1' } },
      equipped: { ...base.equipped, 'Ring 1': 'cat-ring-1' },
    };
    const reimported1 = importBuildFromCode(encodeBuildToPobCode(withRing)).build;
    const reimported2 = importBuildFromCode(encodeBuildToPobCode(reimported1)).build;
    const ring1 = Object.values(reimported1.items).find((it) => it.name === 'Omni Band');
    const ring2 = Object.values(reimported2.items).find((it) => it.name === 'Omni Band');
    expect(ring1?.implicits).toEqual(first!.implicits);
    expect(ring1?.explicits).toEqual(first!.explicits);
    expect(ring2?.implicits).toEqual(first!.implicits);
    expect(ring2?.explicits).toEqual(first!.explicits);

    // Already-baked in-game copy (`Quality (Attribute Modifiers): +20%`) without `{tags:}` must never rescale
    const ingameBaked = [
      'Rarity: RARE',
      'Baked Ring',
      'Amethyst Ring',
      'Quality (Attribute Modifiers): +20%',
      'Implicits: 0',
      '+24 to Strength',
    ].join('\n');
    const baked1 = parseItemText(ingameBaked, 'poe1');
    const baked2 = parseItemText(formatItemToPobText(baked1!, 'poe1'), 'poe1');
    expect(baked1!.explicits).toEqual(['+24 to Strength']);
    expect(baked2!.explicits).toEqual(['+24 to Strength']);
  });

  it('round-trips PoE 1 & PoE 2 Self-Chill config inputs (conditionChilled, conditionChilledEffect, conditionSelfChill) through PoB XML', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const sample = getSampleBuild(game);
      const build = {
        ...sample,
        config: {
          ...sample.config,
          rawInputs: {
            ...sample.config.rawInputs,
            conditionChilled: true,
            conditionChilledEffect: game === 'poe2' ? 40 : 30,
            ...(game === 'poe2' ? { conditionSelfChill: true } : {}),
          },
        },
      };
      const code = encodeBuildToPobCode(build);
      const xml = decodePobCodeToXml(code);
      expect(xml).toContain('name="conditionChilled" boolean="true"');
      expect(xml).toContain(`name="conditionChilledEffect" number="${game === 'poe2' ? 40 : 30}"`);
      const reimported = importBuildFromCode(code).build;
      expect(reimported.config.rawInputs?.conditionChilled).toBe(true);
      expect(reimported.config.rawInputs?.conditionChilledEffect).toBe(game === 'poe2' ? 40 : 30);
      if (game === 'poe2') {
        expect(reimported.config.rawInputs?.conditionSelfChill).toBe(true);
      }
    }
  });
});
