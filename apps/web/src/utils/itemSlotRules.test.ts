import { describe, expect, it } from 'vitest';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { getWeaponSlotsForSet, type Item, type PassiveNode } from '@webpob/core';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { candidateFitsSlot } from './tradeCandidate';
import {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  hasCantUseBodyArmour,
  resolveSceptreEquipSlot,
  selectedWeaponPair,
  validatePoe2OffHandSlot,
} from './itemSlotRules';

describe('emptyCalcOutput & itemSlotRules (main-thread lightweight helpers)', () => {
  it('produces finite zero-NaN placeholder CalcOutput for both PoE 1 and PoE 2', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const build = createEmptyBuild(game);
      const calc = createEmptyCalcOutput(build);
      expect(calc.game).toBe(game);
      expect(Number.isFinite(calc.offence.totalDps)).toBe(true);
      expect(Number.isFinite(calc.defence.effectiveHitPool)).toBe(true);
      expect(calc.defence.spirit).toBe(game === 'poe2' ? 100 : 0);
      expect(calc.defence.fireMaxResist).toBe(75);
    }
  });

  it("recognizes Giant's Blood keystone and Bringer of Rain item constraints in PoE 2", () => {
    const poe2Build = createEmptyBuild('poe2');
    expect(canWieldTwoHandedMartialInOneHand(poe2Build, [])).toBe(false);
    expect(hasCantUseBodyArmour(poe2Build)).toBe(false);

    const giantsBloodNode: PassiveNode = {
      id: 99999,
      name: { en: "Giant's Blood", zh: '巨人之血' },
      kind: 'keystone',
      x: 0,
      y: 0,
      stats: ['You can wield Two-Handed Axes, Maces and Swords in one hand'],
      adjacent: [],
    };
    expect(canWieldTwoHandedMartialInOneHand(poe2Build, [giantsBloodNode])).toBe(true);
    expect(canWieldWeaponInOneHand({ weaponType: 'Mace', twoHanded: true }, true)).toBe(true);
    expect(canWieldWeaponInOneHand({ weaponType: 'Bow', twoHanded: true }, true)).toBe(false);

    const bringerHelmet: Item = {
      id: 'helm_bor',
      name: '祭礼之雨',
      baseName: 'Greathelm',
      rarity: 'UNIQUE',
      slotType: 'Helmet',
      quality: 20,
      implicits: [],
      explicits: ['无法使用胸甲'],
    };
    const withBringer = {
      ...poe2Build,
      items: { [bringerHelmet.id]: bringerHelmet },
      equipped: { Helmet: bringerHelmet.id },
    };
    expect(canWieldTwoHandedMartialInOneHand(withBringer, [])).toBe(true);
    expect(hasCantUseBodyArmour(withBringer)).toBe(true);
  });
});

describe('PoE 2 Arcane Archery off-hand validation', () => {
  const archery: PassiveNode = {
    id: 99998, name: { en: 'Arcane Archery', zh: '奥术箭术' }, kind: 'keystone',
    x: 0, y: 0, adjacent: [], stats: ['You can equip a Wand while wielding a Bow'],
  };
  const bow: Item = {
    id: 'bow', name: 'Synthetic Bow', baseName: 'Crude Bow', rarity: 'NORMAL',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 },
  };
  const wand: Item = { ...bow, id: 'wand', name: 'Synthetic Wand', baseName: 'Dueling Wand',
    weaponStats: { ...bow.weaponStats!, weaponType: 'Wand', twoHanded: false } };

  it.each(['Weapon 2', 'Weapon 2 Swap'] as const)('requires Arcane Archery in %s', slot => {
    const build = createEmptyBuild('poe2');
    build.items = { bow, wand };
    build.equipped[slot === 'Weapon 2' ? 'Weapon 1' : 'Weapon 1 Swap'] = bow.id;
    expect(validatePoe2OffHandSlot(build, wand, slot, 'en', [archery])).toEqual({ valid: true });
    expect(validatePoe2OffHandSlot(build, wand, slot, 'en', [])).toEqual({
      valid: false, reason: 'Equipping a Wand alongside a Bow requires Arcane Archery.',
    });
    const unnamed = { ...archery, name: { en: 'Synthetic permission', zh: '测试' } };
    expect(validatePoe2OffHandSlot(build, wand, slot, 'en', [unnamed]).valid).toBe(true);
    const withCustomMod = { ...build, config: { ...build.config, customMods: 'You can equip a Wand while wielding a Bow' } };
    expect(validatePoe2OffHandSlot(withCustomMod, wand, slot, 'en', [])).toEqual({ valid: true });
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('explains the missing keystone in %s', locale => {
    const build = createEmptyBuild('poe2');
    build.items = { bow };
    build.equipped['Weapon 1'] = bow.id;
    const result = validatePoe2OffHandSlot(build, wand, 'Weapon 2', locale, []);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain(locale === 'en' ? 'Arcane Archery' : locale === 'zh-CN' ? '奥术箭术' : '奧術箭術');
  });

  it('preserves Bow + Quiver and rejects other Bow off-hand equipment even with Arcane Archery', () => {
    const build = createEmptyBuild('poe2');
    build.items = { bow };
    build.equipped['Weapon 1'] = bow.id;
    const quiver = { ...wand, baseName: 'Broadhead Quiver', weaponStats: undefined };
    expect(validatePoe2OffHandSlot(build, quiver, 'Weapon 2', 'en', []).valid).toBe(true);
    const sceptre = { ...wand, baseName: 'Rattling Sceptre', weaponStats: { ...wand.weaponStats!, weaponType: 'Mace' as const } };
    expect(validatePoe2OffHandSlot(build, sceptre, 'Weapon 2', 'en', [archery]).valid).toBe(false);
  });

  it('uses the requested weapon pair and leaves PoE 1 validation unchanged', () => {
    const build = createEmptyBuild('poe2');
    build.items = { bow };
    build.equipped['Weapon 1'] = bow.id;
    expect(validatePoe2OffHandSlot(build, wand, 'Weapon 2 Swap', 'en', []).valid).toBe(true);
    build.game = 'poe1';
    expect(validatePoe2OffHandSlot(build, wand, 'Weapon 2', 'en', [])).toEqual({ valid: true });
  });

  it.each(['Weapon 2', 'Weapon 2 Swap'] as const)('enforces Arcane Archery in live candidate validation for %s', slot => {
    registerTreeData({ game: 'poe2', version: 'arcane-slot-regression',
      nodes: { [archery.id]: archery }, classStartNodeIds: {} });
    const build = createEmptyBuild('poe2');
    build.tree = { ...build.tree, treeVersion: 'arcane-slot-regression', allocatedNodeIds: [] };
    build.items = { bow };
    build.equipped[slot === 'Weapon 2' ? 'Weapon 1' : 'Weapon 1 Swap'] = bow.id;
    const base = { itemType: 'Wand', weapon: wand.weaponStats };
    expect(candidateFitsSlot(wand, base, slot, 'poe2', false, build)).toBe(false);
    const setNodes = slot === 'Weapon 2' ? 'weaponSet1NodeIds' : 'weaponSet2NodeIds';
    build.tree[setNodes] = [archery.id];
    expect(candidateFitsSlot(wand, base, slot, 'poe2', false, build)).toBe(true);
    build.tree[setNodes] = [];
    expect(candidateFitsSlot(wand, base, slot, 'poe2', false, build)).toBe(false);
  });
});

describe('PoE 2 Sceptre placement', () => {
  const sceptre: Item = { id: 'sceptre', baseName: 'Shrine Sceptre', name: 'Sacred Flame',
    slotType: 'Weapon 1', rarity: 'UNIQUE', quality: 0, implicits: [], explicits: [] };
  const spear: Item = { ...sceptre, id: 'spear', name: 'Test Spear', baseName: 'Akoyan Spear',
    weaponStats: { weaponType: 'Spear', twoHanded: false, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 6 } };

  it.each([1, 2, 3] as const)('targets the selected weapon pair even when set %i is inactive', set => {
    const build = createEmptyBuild('poe2');
    const { main, off } = getWeaponSlotsForSet(set);
    build.activeWeaponSet = set === 1 ? 2 : 1;
    build.items = { spear, sceptre };
    expect(resolveSceptreEquipSlot(build, sceptre, main)).toBe(main);
    expect(resolveSceptreEquipSlot(build, sceptre, off)).toBe(off);
    expect(selectedWeaponPair(build, main).off).toBe(off);
    build.equipped[main] = spear.id;
    expect(validatePoe2OffHandSlot(build, sceptre, off).valid).toBe(true);
    expect(candidateFitsSlot(sceptre, undefined, off, 'poe2', false, build)).toBe(true);
    expect(resolveSceptreEquipSlot(build, sceptre, main)).toBe(off);
    build.activeWeaponSet = set;
    expect(resolveSceptreEquipSlot(build, sceptre, 'Helmet')).toBe(off);
    build.equipped[off] = 'occupied';
    expect(resolveSceptreEquipSlot(build, sceptre, main)).toBe(main);
    expect(resolveSceptreEquipSlot(build, sceptre, off)).toBe(off);
    build.equipped[main] = sceptre.id;
    expect(validatePoe2OffHandSlot(build, sceptre, off).valid).toBe(true);
  });

  it.each(['Mace', 'Sword', 'Axe', 'Bow', 'Crossbow', 'Staff', 'Quarterstaff'] as const)(
    'validates a two-handed %s with and without keystone permissions', weaponType => {
      const build = createEmptyBuild('poe2');
      build.items = { spear: { ...spear, weaponStats: { ...spear.weaponStats!, weaponType, twoHanded: true } } };
      build.equipped['Weapon 1'] = spear.id;
      build.config.customMods = 'You can equip a Wand while wielding a Bow';
      expect(validatePoe2OffHandSlot(build, sceptre, 'Weapon 2', 'en', []).valid).toBe(false);
      const giant: PassiveNode = { id: 1, name: { en: "Giant's Blood", zh: '巨人之血' }, kind: 'keystone',
        x: 0, y: 0, adjacent: [], stats: [] };
      expect(validatePoe2OffHandSlot(build, sceptre, 'Weapon 2', 'en', [giant]).valid)
        .toBe(['Mace', 'Sword', 'Axe'].includes(weaponType));
    },
  );

  it('keeps PoE 1 Sceptres on the existing weapon path', () => {
    const build = createEmptyBuild('poe1');
    build.equipped['Weapon 1'] = spear.id;
    expect(resolveSceptreEquipSlot(build, sceptre, 'Weapon 1')).toBe('Weapon 1');
    expect(candidateFitsSlot(sceptre, undefined, 'Weapon 2', 'poe1', false, build)).toBe(false);
  });
});
