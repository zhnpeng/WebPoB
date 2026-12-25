import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePobCodeToXml, encodeBuildToPobCode, formatItemToPobText, parseItemText, xmlToBuild } from '@webpob/codec';
import { corruptionMode, cultivationOptions, setCorruptionMode, uniqueRolls } from './uniqueWorkbench';
import type { Item } from '@webpob/core';
import { createEmptyBuild, getUniquesForGame, instantiateUniqueItem, registerBaseItems, registerUniques, type CompactBaseItemsPayload, type CompactUniquesPayload } from '@webpob/data';
import {
  applyBaseImplicitVariantToItem,
  applyUniqueVariantToItem,
  getBaseImplicitVariantState,
  getUniqueVariantOptions,
} from './itemVariantSwitch';

const read = <T,>(name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../public/data/${name}`, import.meta.url)), 'utf8')) as T;
const baseItem = (baseName: string, implicits: string[], extras: Partial<Item> = {}): Item => ({
  id: 'item-1', name: baseName, baseName, slotType: 'Amulet', rarity: 'RARE', quality: 20,
  implicits, explicits: ['+20 to maximum Life'], sockets: 'S S', runes: ['Iron Rune'], ...extras,
});

describe('PoE 2 in-place item variant switching', () => {
  it.each([
    ['Darkness Enthroned', 'Shield'],
    ['Controlled Metamorphosis', 'Massive'],
    ['Split Personality', 'Warrior'],
  ])('matches the default %s by its modifiers before using dropdown position', (name, expected) => {
    registerUniques(read<CompactUniquesPayload>('poe2-uniques.json'));
    const entry = getUniquesForGame('poe2').find(u => u.en === name)!;
    const item = instantiateUniqueItem('poe2', entry);
    const options = getUniqueVariantOptions('poe2', item)!;
    const selected = options.variants.find(v => v.id === options.currentVariantId)!;
    expect(selected.e).toEqual(item.explicits);
    expect(selected.e.join(' ')).toContain(expected);
  });

  it('honors upstream identities outside the dropdown bounds unless contradicted by the stats', () => {
    registerUniques({ game: 'poe2', count: 1, uniques: [{
      en: 'Test Belt', b: 'Fine Belt', s: 'Belt', e: ['+10 to Strength'],
      variants: [
        { id: 'first', en: 'First', variant: 8, e: ['+10 to Strength'] },
        { id: 'second', en: 'Second', variant: 4, e: ['+20 to Strength'] },
      ],
    }] });
    const item = { ...baseItem('Fine Belt', [], { name: 'Test Belt', rarity: 'UNIQUE',
      explicits: ['+20 to Strength'], selectedVariant: 4 }), craftState: { uniqueExplicits: [] } };
    expect(getUniqueVariantOptions('poe2', item)?.currentVariantId).toBe('second');
    expect(getUniqueVariantOptions('poe2', { ...item, explicits: ['+10 to Strength'] })?.currentVariantId).toBe('first');
    const switched = applyUniqueVariantToItem('poe2', item, 'first');
    expect(switched).toMatchObject({ variant: 8, selectedVariant: 8, craftState: undefined });
    expect(getUniqueVariantOptions('poe2', switched)?.currentVariantId).toBe('first');
  });

  it('switches a multi-variant unique while preserving crafted fields', () => {
    registerUniques({ game: 'poe2', count: 1, uniques: [{
      en: 'Rite of Passage', b: 'Golden Charm', s: 'Charm 1', i: [], e: ['Spirit Of The Cat'],
      variants: [
        { id: 'cat', en: 'Cat', zh: '猫', zhTw: '貓', e: ['Spirit Of The Cat'] },
        { id: 'bear', en: 'Bear', zh: '熊', zhTw: '熊', e: ['Spirit Of The Bear'] },
      ],
    }] });
    const item = baseItem('Golden Charm', ['Used when you kill a Rare enemy'], { name: 'Rite of Passage', rarity: 'UNIQUE', slotType: 'Charm 1', explicits: ['Spirit Of The Cat'], corrupted: true });
    const state = getUniqueVariantOptions('poe2', item);
    expect(state?.currentVariantId).toBe('cat');
    const switched = applyUniqueVariantToItem('poe2', item, 'bear');
    expect(switched.explicits).toEqual(['Spirit Of The Bear']);
    expect(switched.id).toBe(item.id);
    expect(switched.runes).toEqual(item.runes);
    expect(switched.variant).toBe(2);
    expect(switched.rawText).toContain('Implicits: 1');
  });

  it.each(['Lament Amulet', 'Portent Amulet', 'Absent Amulet'])('switches real %s base skill variants', (baseName) => {
    registerBaseItems(read<CompactBaseItemsPayload>('poe2-bases.json'));
    const item = baseItem(baseName, ['-1 Prefix Modifier allowed', 'Grants Skill: Level 7 Herald of Ice']);
    const state = getBaseImplicitVariantState('poe2', item);
    expect(state?.options.length).toBeGreaterThan(1);
    const option = state!.options.find((candidate) => candidate.skillName === 'Archmage') ?? state!.options[1]!;
    const switched = applyBaseImplicitVariantToItem('poe2', item, option.variantIndex, 12);
    expect(switched.implicits).toContain(`Grants Skill: Level 12 ${option.skillName}`);
    expect(switched.implicits).toContain('-1 Prefix Modifier allowed');
    expect(switched.explicits).toEqual(item.explicits);
    expect(switched.rawText).toContain('Implicits: 2');
  });

  it('falls back to the first variant and appends a missing skill implicit', () => {
    registerBaseItems({ game: 'poe2', count: 1, bases: { 'Test Amulet': {
      t: 'Amulet', g: ['amulet'], i: '{variant:1}Grants Skill: Level (1-20) Herald of Ice\\n{variant:2}Grants Skill: Level (1-20) Archmage',
    } } });
    const item = baseItem('Test Amulet', ['+5 to maximum Life']);
    const next = applyBaseImplicitVariantToItem('poe2', item, 2, 99);
    expect(next.implicits).toContain('Grants Skill: Level 20 Archmage');
    expect(next.implicits).toContain('+5 to maximum Life');
  });

  it('resolves authoritative variant metadata and distinguishing lines on real multi-line PoE 2 uniques', () => {
    registerUniques(read<CompactUniquesPayload>('poe2-uniques.json'));
    const findUnique = (name: string) => getUniquesForGame('poe2').find((u) => u.en === name)!;

    for (const [name, expectedLastId] of [
      ['Controlled Metamorphosis', '8'],
      ['Heroic Tragedy', '3'],
      ["Taryn's Shiver", '2'],
      ['The Adorned', '2'],
      ['Rite of Passage', 'cat'],
    ] as const) {
      const entry = findUnique(name);
      const lastVariant = entry.variants![entry.variants!.length - 1]!;
      expect(lastVariant.id).toBe(expectedLastId);

      // With authoritative numeric variant metadata from instantiateUniqueItem
      const instantiated = instantiateUniqueItem('poe2', entry, 20, lastVariant.id);
      expect(getUniqueVariantOptions('poe2', instantiated)?.currentVariantId).toBe(expectedLastId);

      // Without variant metadata (imported item) — must still match by distinguishing lines, not shared lines
      const withoutMeta: Item = { ...instantiated, variant: undefined, selectedVariant: undefined };
      expect(getUniqueVariantOptions('poe2', withoutMeta)?.currentVariantId).toBe(expectedLastId);

      // Switching back to the first variant must work cleanly and report the first variant ID
      const firstId = entry.variants![0]!.id;
      const switchedToFirst = applyUniqueVariantToItem('poe2', instantiated, firstId);
      expect(getUniqueVariantOptions('poe2', switchedToFirst)?.currentVariantId).toBe(firstId);
    }

    // Rolled distinguishing lines without metadata (custom seed / rolled Cold Damage / rolled duration)
    const heroicRolled: Item = {
      ...instantiateUniqueItem('poe2', findUnique('Heroic Tragedy'), 20, '3'),
      variant: undefined,
      selectedVariant: undefined,
      explicits: ['Remembrancing 7777 songworthy deeds by the line of Olroth', 'Passives in radius are Conquered by the Kalguur'],
    };
    expect(getUniqueVariantOptions('poe2', heroicRolled)?.currentVariantId).toBe('3');

    const tarynRolled: Item = {
      ...instantiateUniqueItem('poe2', findUnique("Taryn's Shiver"), 20, '1'),
      variant: undefined,
      selectedVariant: undefined,
      explicits: ['112% increased Cold Damage', '15% increased Cast Speed', '100% increased Freeze Buildup', 'Enemies Frozen by you take 50% increased Damage'],
    };
    expect(getUniqueVariantOptions('poe2', tarynRolled)?.currentVariantId).toBe('1');

    // Matches Chinese-named unique via lookupUniqueNameEnFromZh
    const cnHeroic: Item = { ...heroicRolled, name: '英雄的悲歌' };
    expect(getUniqueVariantOptions('poe2', cnHeroic)?.currentVariantId).toBe('3');
  });
});

it('round-trips a historical unique and keeps anoint, enchant, catalyst and socket provenance', () => {
  registerUniques(read<CompactUniquesPayload>('poe2-uniques.json'));
  const entry = getUniquesForGame('poe2').find(e => e.en === 'Carnage Heart')!;
  const item: Item = { ...instantiateUniqueItem('poe2', entry), corrupted: true, sockets: 'S S',
    runes: ['Iron Rune'], catalyst: 'Flesh', catalystQuality: 20, quality: 12,
    implicits: [...entry.i!, '{enchant}Allocates Arcane Intensity', '{enchant}+1 to Level of all Skills'] };
  const historical = applyUniqueVariantToItem('poe2', item, entry.legacyVersions![0]!.id);
  const current = applyUniqueVariantToItem('poe2', historical, 'current');
  for (const next of [historical, current]) {
    expect(next).toMatchObject({ id: item.id, rarity: 'UNIQUE', quality: 12, catalyst: 'Flesh',
      catalystQuality: 20, corrupted: true, sockets: 'S S', runes: ['Iron Rune'], localStatsPrecomputed: false });
    expect(next.implicits.slice(-2)).toEqual(['Allocates Arcane Intensity', '+1 to Level of all Skills']);
    expect(next.modLines?.filter(m => m.bucket === 'enchant').map(m => m.line)).toEqual(next.implicits.slice(-2));
    expect(next.rawText).toContain('{enchant}Allocates Arcane Intensity');
  }
  expect(historical.explicits).not.toEqual(current.explicits);
});

describe('The Adorned version and corruption transitions', () => {
  function catalog() {
    registerUniques(read<CompactUniquesPayload>('poe2-uniques.json'));
    return getUniquesForGame('poe2').find(e => e.en === 'The Adorned')!;
  }
  const selected = (item: Item) => getUniqueVariantOptions('poe2', item)?.currentVariantId;

  it('separates curated versions from reused legacy IDs and preserves historical ranges', () => {
    const entry = catalog();
    const initial = instantiateUniqueItem('poe2', entry);
    const options = getUniqueVariantOptions('poe2', initial)!;
    expect(options.variants.map(v => v.id)).toEqual(['1', 'cultivated', '2', 'version-2']);
    expect(options.variants.at(-1)?.variant).toBeUndefined();
    expect(selected(instantiateUniqueItem('poe2', entry, 0, 'version-1'))).toBe('2');
    expect(selected(instantiateUniqueItem('poe2', entry, 0, 'version-2'))).toBe('version-2');
    expect(selected({ ...initial, selectedVariant: 2, variant: 2 })).toBe('1');
    for (const [id, range] of [['2', '(0-100)%'], ['version-2', '(0-150)%']] as const) {
      const historical = applyUniqueVariantToItem('poe2', initial, id);
      expect(historical.rawText).toContain(range);
      for (const item of [historical, parseItemText(formatItemToPobText(historical, 'poe2'), undefined, 'poe2')!]) {
        expect(selected(item)).toBe(id);
        expect(cultivationOptions(item).slots).toEqual([]);
        expect(item.explicits[0]).toContain('Corrupted Magic Jewels');
      }
    }
  });

  it('sets the mutated flag, enables corruption controls and resets to the clean preset', () => {
    const initial = instantiateUniqueItem('poe2', catalog());
    const cultivated = applyUniqueVariantToItem('poe2', { ...initial, sanctified: true }, 'cultivated');
    expect(cultivated).toMatchObject({ corrupted: true, sanctified: false, variant: 2, selectedVariant: 2 });
    expect(cultivated.modLines?.[0]?.mutated).toBe(true);
    expect(corruptionMode(cultivated)).toBe('corrupted');
    expect(uniqueRolls(cultivated)[0]).toMatchObject({ multiplier: 1, roll: .5 });
    expect(formatItemToPobText(cultivated, 'poe2')).toMatch(/\{mutated\}.*Rare Jewels\nCorrupted/);
    expect(selected(cultivated)).toBe('cultivated');
    for (const id of ['1', '2', 'version-2']) {
      const restored = applyUniqueVariantToItem('poe2', { ...cultivated, doubleCorrupted: true }, id);
      expect(selected(restored)).toBe(id);
      expect(corruptionMode(restored)).toBe('clean');
      expect(restored.rawText).not.toContain('{mutated}');
      expect(restored.explicits[0]).toContain('Corrupted Magic Jewels');
    }
    const reset = setCorruptionMode(cultivated, 'clean', 'Any');
    expect(reset).toMatchObject({ variant: 1, selectedVariant: 1, explicits: initial.explicits });
    expect(reset.rawText).toContain('(13-127)%');
    expect(reset.rawText).not.toContain('{mutated}');
  });

  it('retains independent corruption effects on returning to the Magic Jewel preset', () => {
    const initial = instantiateUniqueItem('poe2', catalog());
    const cultivated = applyUniqueVariantToItem('poe2', initial, 'cultivated');
    for (const patch of [{ quality: 24 }, { socketCount: 1 }, { implicits: ['{enchant}+1 to Level of all Skills'] }]) {
      const switched = applyUniqueVariantToItem('poe2', { ...cultivated, ...patch }, '1');
      expect(switched.corrupted).toBe(true);
      expect(switched.rawText).not.toContain('{mutated}');
      if (patch.implicits) expect(switched.modLines?.[0]?.bucket).toBe('enchant');
    }
  });

  it('preserves all 14 PoE 1 legacyVersions and isolated Current options through applyUniqueVariantToItem and compressed share codes', () => {
    registerBaseItems(read<CompactBaseItemsPayload>('poe1-bases.json'));
    registerUniques(read<CompactUniquesPayload>('poe1-uniques.json'));
    const entries = getUniquesForGame('poe1').filter(entry => entry.legacyVersions?.length);
    expect(entries).toHaveLength(7);
    expect(entries.flatMap(entry => entry.legacyVersions!)).toHaveLength(14);

    for (const entry of entries) {
      const initial = instantiateUniqueItem('poe1', entry);
      for (const version of entry.legacyVersions!) {
        const switched = applyUniqueVariantToItem('poe1', initial, version.id);
        expect(switched.variant).toBeUndefined();
        expect(switched.selectedVariant).toBeUndefined();
        expect(switched.explicits).toEqual(version.e);
        expect(getUniqueVariantOptions('poe1', switched)?.currentVariantId).toBe(version.id);

        const build = createEmptyBuild('poe1');
        build.items[switched.id] = switched;
        const xml = decodePobCodeToXml(encodeBuildToPobCode(build));
        expect(xml).not.toMatch(/<Item [^>]*variant="/);
        const restored = Object.values(xmlToBuild(xml).items).find(it => it.name === switched.name)!;
        expect(getUniqueVariantOptions('poe1', restored)?.currentVariantId).toBe(version.id);
      }

      if (!entry.variants?.length) {
        const legacy = applyUniqueVariantToItem('poe1', initial, 'version-1');
        const current = applyUniqueVariantToItem('poe1', legacy, 'current');
        expect(current.variant).toBeUndefined();
        expect(current.selectedVariant).toBeUndefined();
        expect(current.explicits).toEqual(entry.e);
        expect(getUniqueVariantOptions('poe1', current)?.currentVariantId).toBe('current');
      }
    }
  });
});
