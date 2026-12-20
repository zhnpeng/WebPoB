import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerCraftMods, registerItemMods } from '@webpob/data';
import { parseCharacterJsonToBuild, type GggRawItem } from '../characterImporter.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

const read = (name: string) => JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/' + name, import.meta.url), 'utf8'));
beforeAll(() => {
  registerCraftMods(read('poe2-craft-mods.json'));
  registerItemMods(read('poe2-item-mods.json'));
});

const cold = { id: 'ColdResist7', stats: { 'base_cold_damage_resistance_%': 39 } };
function importBuild(extra: GggRawItem) {
  const gear = [{ inventoryId: 'Ring', name: 'Beast Spiral', frameType: 2, typeLine: 'Gold Ring', id: 'ring', ilvl: 80, ...extra }];
  return parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { class: 'Warrior', level: 90, equipment: gear } } });
}
function importRing(extra: GggRawItem) {
  return importBuild(extra).items.ggg_ring!;
}

describe('PoE 2 character affixes', () => {
  it.each([false, true])('converts regeneration and keeps partial descriptions with item registry %s', full => {
    const registry = read('poe2-item-mods.json');
    registerItemMods(full ? registry : { ...registry, mods: [] });
    try {
      const regen = { id: 'LifeRegeneration2', stats: { base_life_regeneration_rate_per_minute: 150 } };
      const line = '2.5 Life Regeneration per second';
      for (const explicitMods of [undefined, [line]]) {
        const belt = importRing({ inventoryId: 'Belt', typeLine: 'Leather Belt', explicitMods, mods: { explicit: [regen] } });
        expect(belt.explicits).toEqual([line]);
        expect(belt.modLines?.[0]?.modTags).toContain('flat_life_regen');
      }
      const explicitMods = ['+39% to Cold Resistance', '+18 to Strength'];
      const ring = importRing({ explicitMods, mods: { explicit: [cold] } });
      expect(ring.explicits).toEqual(explicitMods);
      expect(ring.modLines?.[0]?.modTags).toContain('cold');
      expect(ring.modLines?.[1]?.modTags).toBeUndefined();
    } finally {
      registerItemMods(registry);
    }
  });

  it('uses the displayed roll and attaches tags even with incomplete or ambiguous raw stats', () => {
    const explicitMods = ['+18 to Strength', '2.8 Life Regeneration per second'];
    const ring = importRing({ explicitMods, mods: { explicit: [
      { id: 'LifeRegeneration2', stats: { future_rate: 280, extra: 1 } },
      { id: 'ColdResist7', stats: {} },
    ] } });
    expect(ring.explicits).toEqual(explicitMods);
    expect(ring.modLines?.[0]?.modTags).toBeUndefined();
    expect(ring.modLines?.[1]?.modTags).toContain('life');
  });

  it('converts permyriads, base crit, milliseconds, negative reductions and reversed hybrid rolls', () => {
    const ring = importRing({ mods: { explicit: [
      { id: 'LifeLeech1', stats: { base_life_leech_from_physical_attack_damage_permyriad: 550 } },
      { id: 'LocalCriticalStrikeChance1', stats: { local_critical_strike_chance: 125 } },
      { id: 'BerserkInfluenceRageLossDelay2', stats: { 'rage_loss_delay_ms_+': 4000 } },
      { id: 'ReducedBleedDuration1', stats: { 'self_bleed_duration_+%': -38 } },
      { id: 'LocalBaseArmourAndEvasionRating1', stats: { local_base_evasion_rating: 8, local_base_physical_damage_reduction_rating: 14 } },
    ] } });
    expect(ring.explicits).toEqual([
      'Leech 5.5% of Physical Attack Damage as Life', '+1.25% to Critical Hit Chance',
      'Inherent Rage loss starts 4 seconds later', '38% reduced Duration of Bleeding on You',
      '+14 to Armour', '+8 to Evasion Rating',
    ]);
  });

  it.each([false, true])('keeps catalyst rolls and tags in text and XML with descriptions %s', supplied => {
    const line = '+46% to Cold Resistance';
    const build = importBuild({
      properties: [{ name: 'Quality (Cold Modifiers)', values: [['+20%', 1]] }],
      explicitMods: supplied ? [line] : undefined,
      mods: { explicit: [cold] },
    });
    const ring = build.items.ggg_ring!;
    const text = formatItemToPobText(ring, 'poe2');
    expect(text).toContain('{tags:');
    const copy = parseItemText(text, 'copy', 'poe2')!;
    const shared = Object.values(xmlToBuild(buildToPobXml(build)).items)[0]!;
    for (const item of [ring, copy, shared]) {
      expect(item.explicits).toEqual([line]);
      expect(item.catalystQuality).toBe(20);
      expect(item.modLines?.[0]?.modTags?.slice().sort()).toEqual([
        'cold', 'cold_resistance', 'elemental', 'elemental_resistance', 'resistance',
      ]);
    }
  });

  it('describes independent affix rolls, flags and tags without preformatted lines', () => {
    const ring = importRing({ mods: {
      implicit: [{ id: 'RingImplicitItemFoundRarityIncrease1', stats: { 'base_item_found_rarity_+%': 15 } }],
      explicit: [{ id: 'AddedLightningDamage6', stats: { attack_maximum_added_lightning_damage: 35, attack_minimum_added_lightning_damage: 2 } }],
      crafted: [cold],
      desecrated: [{ id: 'AbyssModArmourJewelleryKurgalSuffixColdChaosResistance', stats: { 'cold_and_chaos_damage_resistance_%': 17 } }],
    } });
    expect(ring.implicits).toContain('15% increased Rarity of Items found');
    expect(ring.explicits.join(' ')).toMatch(/Adds 2 to 35 Lightning damage to Attacks/i);
    expect(ring.modLines).toContainEqual(expect.objectContaining({
      line: '+39% to Cold Resistance', crafted: true, modTags: expect.arrayContaining(['cold']),
    }));
    expect(ring.modLines).toContainEqual(expect.objectContaining({ line: '+17% to Cold and Chaos Resistances', desecrated: true }));
  });

  it('falls back to all descriptions on unknown data, retaining grouping and quality', () => {
    const ring = importRing({
      properties: [{ name: 'Quality (Cold Modifiers)', values: [['+20%', 1]] }],
      implicitMods: ['15% increased Rarity of Items found'],
      explicitMods: ['+46% to Cold Resistance', '12% increased Future Stat'],
      mods: {
        implicit: [{ id: 'RingImplicitItemFoundRarityIncrease1', stats: { 'base_item_found_rarity_+%': 15 } }],
        explicit: [cold, { id: 'FutureMod', stats: { future: 12 } }],
      },
    });
    expect(ring.implicits).toHaveLength(1);
    expect(ring.explicits).toEqual(['+46% to Cold Resistance', '12% increased Future Stat']);
    expect(ring.modLines?.some(line => line.modTags?.length)).toBe(false);
    expect(ring.catalystQuality).toBe(20);
  });

  it('round-trips Bloodmarked as fractured with tags', () => {
    const item = importRing({ inventoryId: 'Gloves', typeLine: 'Iron Gauntlets',
      mods: { explicit: [{ id: 'ConquerorsGlovesCriticalCullingStrike1', stats: {} }] } });
    const copy = parseItemText(formatItemToPobText(item, 'poe2'), 'copy', 'poe2');
    expect(copy?.modLines).toContainEqual(expect.objectContaining({
      line: 'Critical Strikes have Culling Strike', fractured: true, modTags: ['conquerors_ezomyte_mod'],
    }));
  });

  it('orders numbered and named alternate selections and retains the league', () => {
    const item = parseItemText([
      'Rarity: UNIQUE', "Pale Sovereign's Demand", 'Diamond', 'League: Conquerors of Wraeclast',
      'Selected Variant: 1', 'Has Alt Variant: true', 'Selected Alt Variant: 2',
      'Selected Alt Variant5: 6', 'Selected Alt Variant2: 3', 'Selected Alt Variant Three: 4',
      'Selected Alt Variant4: 5', 'Implicits: 0', '{variant:6}Grants Lesser Molten Affinity',
      '{variant:7}Grants Lesser Arcana Affinity',
    ].join('\n'), 'test', 'poe2')!;
    expect(item.variantAlts).toEqual([2, 3, 4, 5, 6]);
    expect(item.explicits).toEqual(['Grants Lesser Molten Affinity']);
    expect(parseItemText(formatItemToPobText(item, 'poe2'), 'copy', 'poe2')).toMatchObject({
      variant: 1, variantAlts: [2, 3, 4, 5, 6], league: 'Conquerors of Wraeclast',
    });
  });

  it('matches fixed-minimum flat damage endpoints regardless of key order', () => {
    for (const stats of [
      { attack_minimum_added_lightning_damage: 1, attack_maximum_added_lightning_damage: 20 },
      { attack_maximum_added_lightning_damage: 20, attack_minimum_added_lightning_damage: 1 },
      { attack_maximum_added_lightning_damage: 20 },
    ]) {
      const ring = importRing({ mods: { explicit: [{ id: 'AddedLightningDamage3', stats }] } });
      expect(ring.explicits).toEqual(['Adds 1 to 20 Lightning damage to Attacks']);
    }
  });

  it('uses current 30% Bloodmarked Opening Blows leech and avoids duplicating unflagged descriptions', () => {
    const openingId = {
      id: 'ConquerorsAmuletOpeningStrikeLeech1',
      stats: { base_life_leech_from_physical_attack_damage_permyriad_on_opening_strike: 3000 },
    };
    const expectedLine = 'Opening Blows Leech 30% of Physical Attack Damage as Life';
    for (const extra of [
      { explicitMods: [expectedLine], mods: { explicit: [openingId] } },
      { explicitMods: [expectedLine], mods: { fractured: [openingId] } },
      { mods: { fractured: [openingId] } },
    ]) {
      const build = importBuild({ inventoryId: 'Amulet', typeLine: 'Gold Amulet', ...extra });
      const amulet = build.items.ggg_ring!;
      const shared = Object.values(xmlToBuild(buildToPobXml(build)).items)[0]!;
      for (const item of [amulet, shared]) {
        expect(item.explicits).toEqual([expectedLine]);
        expect(item.modLines).toContainEqual(expect.objectContaining({
          line: expectedLine, fractured: true, modTags: ['conquerors_vampire_mod'],
        }));
      }
    }
  });

  it.each([false, true])('handles signed Bloodmarked rolls with external minus and polarity flips (item registry %s)', full => {
    const registry = read('poe2-item-mods.json');
    registerItemMods(full ? registry : { ...registry, mods: [] });
    try {
      const stormBuild = importBuild({
        mods: { fractured: [{ id: 'ConquerorsMarakethRingEnemyStormElementalResistance1', stats: { 'enemies_in_your_storms_have_resist_all_elements_%': -20 } }] },
      });
      const stormRing = stormBuild.items.ggg_ring!;
      const stormShared = Object.values(xmlToBuild(buildToPobXml(stormBuild)).items)[0]!;
      for (const item of [stormRing, stormShared]) {
        expect(item.explicits).toEqual(['Enemies in your Storms have -20% to all Elemental Resistances']);
        expect(item.modLines?.[0]?.fractured).toBe(true);
      }

      for (const [val, expected] of [
        [20, 'Curse Skills have 20% increased Skill Effect Duration'],
        [-20, 'Curse Skills have 20% reduced Skill Effect Duration'],
        [40, 'Curse Skills have 40% increased Skill Effect Duration'],
      ] as const) {
        const helmBuild = importBuild({
          inventoryId: 'Helm',
          typeLine: 'Iron Greathelm',
          mods: { fractured: [{ id: 'ConquerorsHelmetReducedCurseDuration1', stats: { 'curse_skill_effect_duration_+%': val } }] },
        });
        const helm = helmBuild.items.ggg_ring!;
        const helmShared = Object.values(xmlToBuild(buildToPobXml(helmBuild)).items)[0]!;
        for (const item of [helm, helmShared]) {
          expect(item.explicits).toEqual([expected]);
          expect(item.modLines?.[0]?.fractured).toBe(true);
        }
      }
    } finally {
      registerItemMods(registry);
    }
  });
});
