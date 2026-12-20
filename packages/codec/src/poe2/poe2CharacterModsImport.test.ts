import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerCraftMods, registerItemMods } from '@webpob/data';
import { parseCharacterJsonToBuild, type GggRawItem } from '../characterImporter.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';

const read = (name: string) => JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/' + name, import.meta.url), 'utf8'));
beforeAll(() => {
  registerCraftMods(read('poe2-craft-mods.json'));
  registerItemMods(read('poe2-item-mods.json'));
});

const cold = { id: 'ColdResist7', stats: { 'base_cold_damage_resistance_%': 39 } };
function importRing(extra: GggRawItem) {
  const gear = [{ inventoryId: 'Ring', name: 'Beast Spiral', frameType: 2, typeLine: 'Gold Ring', id: 'ring', ilvl: 80, ...extra }];
  const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { class: 'Warrior', level: 90, equipment: gear } } });
  return build.items.ggg_ring!;
}

describe('PoE 2 character affixes', () => {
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
});
