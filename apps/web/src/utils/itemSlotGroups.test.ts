import { describe, expect, it } from 'vitest';
import type { EquipmentSlotId, Locale } from '@webpob/core';
import { getRuleset } from '@webpob/data';
import {
  getEquipmentSlotGroupLabel,
  groupEquipmentSlots,
  isCraftableEquipmentSlot,
  type EquipmentSlotGroupId,
} from './itemSlotGroups';

describe('groupEquipmentSlots', () => {
  it('groups every PoE 1 ruleset slot in canonical order', () => {
    const slots = getRuleset('poe1').equipmentSlots;
    const groups = groupEquipmentSlots(slots);
    expect(groups).toEqual([
      { id: 'weapons', slots: ['Weapon 1', 'Weapon 2'] },
      { id: 'armour', slots: ['Helmet', 'Body Armour', 'Gloves', 'Boots'] },
      { id: 'accessories', slots: ['Amulet', 'Ring 1', 'Ring 2', 'Belt'] },
      { id: 'flasks', slots: ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] },
    ]);
    expect(groups.flatMap((group) => group.slots)).toEqual(slots);
  });

  it('groups every PoE 2 ruleset slot including weapon swaps and charms', () => {
    const slots = getRuleset('poe2').equipmentSlots;
    const groups = groupEquipmentSlots(slots);
    expect(groups).toEqual([
      { id: 'weapons', slots: ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap'] },
      { id: 'armour', slots: ['Helmet', 'Body Armour', 'Gloves', 'Boots'] },
      { id: 'accessories', slots: ['Amulet', 'Ring 1', 'Ring 2', 'Belt'] },
      { id: 'flasks', slots: ['Flask 1', 'Flask 2'] },
      { id: 'charms', slots: ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] },
    ]);
    expect(groups.flatMap((group) => group.slots)).toEqual(slots);
  });

  it('includes optional Ritualist rings, grafts, and PoE 2 Transcendent Limbs without mutating the input', () => {
    const slots: readonly EquipmentSlotId[] = Object.freeze([
      'Graft 2', 'Leg 2', 'Belt', 'Arm 2', 'Ring 3', 'Graft 1', 'Arm 1', 'Ring 2', 'Leg 1',
    ]);
    expect(groupEquipmentSlots(slots)).toEqual([
      { id: 'accessories', slots: ['Ring 2', 'Ring 3', 'Belt'] },
      { id: 'grafts', slots: ['Graft 1', 'Graft 2', 'Arm 1', 'Arm 2', 'Leg 1', 'Leg 2'] },
    ]);
    expect(slots).toEqual(['Graft 2', 'Leg 2', 'Belt', 'Arm 2', 'Ring 3', 'Graft 1', 'Arm 1', 'Ring 2', 'Leg 1']);
  });

  it('omits empty groups and returns fresh slot arrays', () => {
    expect(groupEquipmentSlots([])).toEqual([]);
    const groups = groupEquipmentSlots(['Helmet']);
    groups[0]!.slots.push('Boots');
    expect(groupEquipmentSlots(['Helmet'])).toEqual([{ id: 'armour', slots: ['Helmet'] }]);
  });

  it('groups both optional Coins as accessories in stable order', () => {
    expect(groupEquipmentSlots(["Prospero's Coin 2", 'Belt', "Prospero's Coin 1"])).toEqual([
      { id: 'accessories', slots: ['Belt', "Prospero's Coin 1", "Prospero's Coin 2"] },
    ]);
  });

  it('preserves future slots in accessories and deduplicates repeated slot identifiers', () => {
    const futureSlot = 'Future Relic' as EquipmentSlotId;
    expect(groupEquipmentSlots([futureSlot, 'Flask 1', 'Belt', futureSlot, 'Belt'])).toEqual([
      { id: 'accessories', slots: ['Belt', futureSlot] },
      { id: 'flasks', slots: ['Flask 1'] },
    ]);
  });
});

describe('getEquipmentSlotGroupLabel', () => {
  const labels: Array<[EquipmentSlotGroupId, string, string, string]> = [
    ['weapons', 'Weapons', '武器', '武器'],
    ['armour', 'Armour', '护甲', '護甲'],
    ['accessories', 'Accessories', '首饰', '飾品'],
    ['flasks', 'Flasks', '药剂', '藥劑'],
    ['charms', 'Charms', '咒符', '護符'],
    ['grafts', 'Grafts', '移植物', '移植物'],
  ];

  it.each(labels)('localizes %s in all three locales', (id, en, zhCn, zhTw) => {
    const locales: Locale[] = ['en', 'zh-CN', 'zh-TW'];
    expect(locales.map((locale) => getEquipmentSlotGroupLabel(id, locale))).toEqual([en, zhCn, zhTw]);
  });
});

describe('isCraftableEquipmentSlot', () => {
  const craftable: EquipmentSlotId[] = [
    'Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap',
    'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt',
    "Prospero's Coin 1", "Prospero's Coin 2",
    'Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5',
    'Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6',
  ];
  const other: EquipmentSlotId[] = [
    'Graft 1', 'Graft 2',
    'Head', 'Body', 'Arm', 'Leg', 'Arm 1', 'Arm 2', 'Leg 1', 'Leg 2',
  ];

  it.each(craftable)('enables the rare workbench for %s', (slot) => {
    expect(isCraftableEquipmentSlot(slot)).toBe(true);
  });

  it.each(other)('excludes %s from the rare workbench', (slot) => {
    expect(isCraftableEquipmentSlot(slot)).toBe(false);
  });

  it('requires an explicit craftable category for future slots', () => {
    expect(isCraftableEquipmentSlot('Future Relic' as EquipmentSlotId)).toBe(false);
  });
});
