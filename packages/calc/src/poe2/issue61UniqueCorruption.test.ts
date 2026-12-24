import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, formatItemToPobText, parseItemText, xmlToBuild } from '@webpob/codec';
import { POE2_UNFURLED_FINGER_NODE_ID, type Build, type EquipmentSlotId, type Item } from '@webpob/core';
import { createEmptyBuild, createItemFromUniqueEntry, type CompactUniquesPayload } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { collectExtraSocketedEquipment } from '../equipmentAndFlasks.js';
import { registerOracleData } from '../oracleTestFixtures.js';

const catalog: CompactUniquesPayload = JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url), 'utf8'));
const unique = (name: string) => createItemFromUniqueEntry('poe2', catalog.uniques.find(entry => entry.en === name)!);
const equip = (build: Build, slot: string, item: Item) => {
  build.items[item.id] = item;
  build.equipped[slot as EquipmentSlotId] = item.id;
};

beforeAll(registerOracleData);

describe('PoE 2 equipment rolls and jewel sockets', () => {
  it('applies Adaptive Catalyst to both Astramentis rolls exactly once', () => {
    const build = createEmptyBuild('poe2');
    const base = calculateBuild(build).defence;
    let item: Item = { ...unique('Astramentis'), catalyst: 'Adaptive', catalystQuality: 20 };
    for (let pass = 0; pass < 2; pass++) {
      item = parseItemText(formatItemToPobText(item, 'poe2'), 'amulet', 'poe2')!;
      expect(item.implicits).toEqual(['+7 to all Attributes']);
      expect(item.explicits[0]).toBe('+90 to all Attributes');
      expect(item.modLines?.slice(0, 2).map(m => m.modTags)).toEqual([['attribute'], ['attribute']]);
      equip(build, 'Amulet', item);
      const stats = calculateBuild(build).defence;
      for (const key of ['str', 'dex', 'int'] as const) expect(stats[key] - base[key]).toBe(97);
    }
  });

  it('retains both corruptions, native implicit, anoint, runes and mutated roll through XML', () => {
    const build = createEmptyBuild('poe2');
    const body = parseItemText([
      'Rarity: UNIQUE', 'Test Plate', 'Full Plate', 'Sockets: S S S',
      'Rune: Iron Rune', 'Rune: Iron Rune', 'Rune: Iron Rune', 'Implicits: 3',
      '{enchant}50% increased Armour', '{enchant}+1 to Level of all Skill Gems',
      '+10 to Dexterity', '{range:0.75}{corruptedRange:1.22}+(40-120) to maximum Life',
      '{mutated}+25 to maximum Mana', 'Twice Corrupted',
    ].join('\n'), 'plate', 'poe2')!;
    const amulet = parseItemText([
      'Rarity: UNIQUE', 'Test Amulet', 'Stellar Amulet', 'Implicits: 2',
      '{enchant}Allocates Crushing Fear', '+6 to all Attributes',
    ].join('\n'), 'amulet', 'poe2')!;
    equip(build, 'Amulet', amulet);
    const base = calculateBuild(build);
    const baselineDb = runCalcSetup(build).db;
    equip(build, 'Body Armour', body);
    const before = calculateBuild(build);
    const shared = xmlToBuild(buildToPobXml(build));
    const after = calculateBuild(shared);
    const restored = shared.items[shared.equipped['Body Armour']!]!;
    expect(restored).toMatchObject({
      corrupted: true, doubleCorrupted: true, socketCount: 3, filledSocketCount: 3, runes: body.runes,
      implicits: body.implicits, explicits: ['+122 to maximum Life', '+25 to maximum Mana'],
    });
    expect(restored.modLines?.map(m => m.bucket)).toEqual(['enchant', 'enchant', 'implicit', 'explicit', 'explicit']);
    expect(restored.modLines?.[4]?.mutated).toBe(true);
    expect(shared.items[shared.equipped.Amulet!]!.modLines?.[0]).toMatchObject({
      bucket: 'enchant', line: 'Allocates Crushing Fear',
    });
    const db = runCalcSetup(shared).db;
    expect(db.sum('BASE', 'Life') - baselineDb.sum('BASE', 'Life')).toBe(122);
    expect(db.sum('BASE', 'Mana') - baselineDb.sum('BASE', 'Mana')).toBe(25);
    expect(after.defence.life - base.defence.life).toBe(128); // Includes the 5% campaign bonus.
    expect(after.defence.dex - base.defence.dex).toBe(10);
    expect(after.defence.armour).toBeGreaterThan(body.armourStats!.armour!);
    expect(db.sum('BASE', 'GemLevel:all')).toBe(1);
    for (const key of ['armour', 'life', 'mana', 'dex'] as const) expect(after.defence[key]).toBe(before.defence[key]);
  });

  it.each(['Ring 1', 'Ring 2', 'Ring 3'])('counts only active Sapphire sockets on %s', slot => {
    const build = createEmptyBuild('poe2');
    if (slot === 'Ring 3') build.tree.allocatedNodeIds.push(POE2_UNFURLED_FINGER_NODE_ID);
    const ring = unique("Eshtera's Path");
    expect(ring).toMatchObject({ sockets: 'J', jewelSocketCount: 1, socketCount: 0 });
    equip(build, slot, ring);
    const base = calculateBuild(build).defence;
    const jewel = parseItemText('Rarity: RARE\nTest Jewel\nSapphire\nImplicits: 0\n+8% to Cold Resistance', 'jewel', 'poe2')!;
    equip(build, slot + ' Jewel Socket 1', jewel);
    equip(build, slot + ' Jewel Socket 2', { ...jewel, id: 'stale' });
    expect(collectExtraSocketedEquipment(build).map(e => e.slot)).toEqual([slot + ' Jewel Socket 1']);
    expect(calculateBuild(build).defence.coldResist - base.coldResist).toBe(8);
    delete build.equipped[slot as EquipmentSlotId];
    expect(collectExtraSocketedEquipment(build)).toEqual([]);
  });

  const rings = [
    ["Eshtera's Path", 'Sapphire'],
    ["Safrin's Resolve", 'Ruby'],
    ["Zaida's Longevity", 'Emerald'],
  ] as const;
  it.each(['Ring 1', 'Ring 2', 'Ring 3'])('rechecks retained jewels on %s after ring swaps and XML import', slot => {
    const socket = slot + ' Jewel Socket 1';
    for (const [, colour] of rings) {
      const build = createEmptyBuild('poe2');
      if (slot === 'Ring 3') build.tree.allocatedNodeIds.push(POE2_UNFURLED_FINGER_NODE_ID);
      const jewel = parseItemText(['Rarity: RARE', 'Test Jewel', colour, 'Implicits: 0',
        '+8% to Cold Resistance'].join('\n'), 'jewel', 'poe2')!;
      equip(build, socket, jewel);
      for (const [name, required] of rings) {
        equip(build, slot, unique(name));
        const withoutJewel = { ...build, equipped: { ...build.equipped } };
        delete withoutJewel.equipped[socket as EquipmentSlotId];
        const baseline = calculateBuild(withoutJewel).defence.coldResist;
        for (const candidate of [build, xmlToBuild(buildToPobXml(build))]) {
          const jewelId = candidate.equipped[socket as EquipmentSlotId]!;
          expect(candidate.items[jewelId]?.baseName).toBe(colour);
          expect(calculateBuild(candidate).defence.coldResist - baseline, name + ' / ' + colour)
            .toBe(required === colour ? 8 : 0);
        }
      }
    }
  });

  it.each(rings)('accepts only the matching Time-Lost colour for %s', (name, colour) => {
    const build = createEmptyBuild('poe2');
    equip(build, 'Ring 1', unique(name));
    for (const [, base] of rings) {
      const jewel = parseItemText('Rarity: RARE\nTest Jewel\nTime-Lost ' + base + '\nImplicits: 0', 'jewel', 'poe2')!;
      equip(build, 'Ring 1 Jewel Socket 1', jewel);
      expect(collectExtraSocketedEquipment(build)).toHaveLength(base === colour ? 1 : 0);
    }
  });

  it.each([
    ['此物品只能镶嵌蓝玉珠宝', '蓝玉', '红玉'],
    ['此物品只能鑲嵌紅玉珠寶', '紅玉', '翡翠'],
    ['You can only Socket Diamond Jewels in this item', 'Diamond', 'Emerald'],
    ['You can only Socket Time-Lost Jewels in this item', 'Time-Lost Ruby', 'Ruby'],
  ])('reads the active socket restriction from the modifier "%s"', (line, allowed, rejected) => {
    const build = createEmptyBuild('poe2');
    const parent = parseItemText('Rarity: RARE\nTest Gloves\nBurnished Gauntlets\nSockets: J\nImplicits: 0', 'gloves', 'poe2')!;
    equip(build, 'Gloves', { ...parent, explicits: [line] });
    const jewel = parseItemText('Rarity: RARE\nTest Jewel\nRuby\nImplicits: 0', 'jewel', 'poe2')!;
    equip(build, 'Gloves Jewel Socket 1', { ...jewel, baseName: allowed });
    expect(collectExtraSocketedEquipment(build)).toHaveLength(1);
    equip(build, 'Gloves Jewel Socket 1', { ...jewel, baseName: rejected });
    expect(collectExtraSocketedEquipment(build)).toHaveLength(0);
  });
});
