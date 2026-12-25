import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import {
  createEmptyBuild, instantiateUniqueItem, registerBaseItems, registerTreeData,
  type CompactBaseItemsPayload, type CompactUniqueEntry,
} from '@webpob/data';
import { getWeaponSlotsForSet, type Item, type PassiveNode } from '@webpob/core';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { addItemToBuild, normalizeActiveBuildSets } from './itemBuildTransition';
import { candidateFitsSlot } from './tradeCandidate';
import {
  canOfferUniqueOffHand,
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  getDisabledPoe2OffHands,
  fitsSquireSlot,
  hasCantUseBodyArmour,
  matchesUniqueLibrarySearch,
  reconcilePoe2MainHandOffHand,
  resolveItemWeaponHandedness,
  resolveSceptreEquipSlot,
  selectedWeaponPair,
  validatePoe2OffHandSlot,
} from './itemSlotRules';

describe('emptyCalcOutput & itemSlotRules (main-thread lightweight helpers)', () => {
  it.each(['Targe', 'Crest Shield', 'Tower Shield', 'Buckler'])('accepts %s in the Squire offhand only', type => {
    const shield = { baseName: 'Synthetic ' + type };
    expect(fitsSquireSlot(shield, 'Squire Weapon 1')).toBe(false);
    expect(fitsSquireSlot(shield, 'Squire Weapon 2')).toBe(true);
  });

  it('keeps PoE 2 Traps two-handed with absent or stale stats', () => {
    const trap: Item = { id: 'test', name: 'Test', baseName: 'Synthetic Trap', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [] };
    expect(resolveItemWeaponHandedness(trap, 'poe2')).toEqual({ weaponType: 'Trap', twoHanded: true });
    trap.weaponStats = { weaponType: 'Trap', twoHanded: false, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 };
    expect(resolveItemWeaponHandedness(trap, 'poe2')?.twoHanded).toBe(true);
  });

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

describe("PoE 2 Giant's Blood from equipment, jewels and custom modifiers (#55)", () => {
  let gloves: Item;
  let mace: Item;
  let shield: Item;
  let jewel: Item;

  beforeAll(() => {
    registerBaseItems(JSON.parse(
      fs.readFileSync(new URL('../../public/data/poe2-bases.json', import.meta.url), 'utf8'),
    ) as CompactBaseItemsPayload);
    const { uniques } = JSON.parse(
      fs.readFileSync(new URL('../../public/data/poe2-uniques.json', import.meta.url), 'utf8'),
    ) as { uniques: CompactUniqueEntry[] };
    const unique = (name: string) => instantiateUniqueItem('poe2', uniques.find(u => u.en === name)!);
    gloves = { ...unique('Treefingers'), nameZhTw: '樹木之指' };
    mace = { ...unique('Marohi Erqi'), nameZhTw: '爾奇的巨靈之錘' };
    shield = { ...unique("Chernobog's Pillar"), nameZhTw: '五芒屏障' };
    jewel = { ...unique('Flesh Crucible'), explicits: ["Giant's Blood"] };
  });

  it.each([1, 2, 3] as const)('supports either equip order and flags glove removal in set %i', set => {
    const { main, off } = getWeaponSlotsForSet(set);
    const build = addItemToBuild(createEmptyBuild('poe2'), gloves, 'Gloves');
    const withMace = addItemToBuild(build, mace, main);
    expect(canWieldTwoHandedMartialInOneHand(withMace)).toBe(true);
    expect(canOfferUniqueOffHand('poe2', 'Totemic Greatclub', true)).toBe(true);
    expect(validatePoe2OffHandSlot(withMace, shield, off, 'zh-TW')).toEqual({ valid: true });
    const paired = addItemToBuild(withMace, shield, off);
    expect(getDisabledPoe2OffHands(paired, 'zh-TW')).toEqual({});
    const shieldFirst = addItemToBuild(build, shield, off);
    expect(addItemToBuild(shieldFirst, mace, main).equipped).toEqual(paired.equipped);

    delete paired.equipped.Gloves;
    expect(canWieldTwoHandedMartialInOneHand(paired)).toBe(false);
    expect(validatePoe2OffHandSlot(paired, shield, off, 'zh-TW').valid).toBe(false);
    expect(getDisabledPoe2OffHands(paired, 'zh-TW')).toEqual({ [off]: '此副手裝備與主手武器不相容。' });
    expect(paired.equipped[off]).toBe(shield.id);
    expect(getDisabledPoe2OffHands(addItemToBuild(paired, gloves, 'Gloves'), 'zh-TW')).toEqual({});
    const cleaned = reconcilePoe2MainHandOffHand(paired, main, paired.equipped);
    expect(cleaned[off]).toBeUndefined();
    expect(getDisabledPoe2OffHands({ ...paired, equipped: cleaned }, 'en')).toEqual({});
  });

  it.each(["Giant's Blood", '巨人之血', '配置 巨人之血', '分配巨人之血', 'Allocates Giant’s Blood',
    'You can wield Two-Handed Axes, Maces and Swords in one hand',
  ])('recognizes %s on gloves and in normalized custom lines', line => {
    const build = addItemToBuild(createEmptyBuild('poe2'), mace, 'Weapon 1');
    const equipped = addItemToBuild(build, { ...gloves, explicits: [line] }, 'Gloves');
    expect(canWieldTwoHandedMartialInOneHand(equipped)).toBe(true);
    build.config.customMods = '+10 to Strength\r\n{custom} ' + line + '  ';
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2').valid).toBe(true);
  });

  it('ignores inactive variants and checks active grouped variants on implicit lines', () => {
    const variant = { ...gloves, selectedVariant: 1, explicits: ["{variant:2}Giant's Blood"] };
    const build = addItemToBuild(createEmptyBuild('poe2'), variant, 'Gloves');
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.items[variant.id] = { ...variant, variantAlts: [2], implicits: variant.explicits, explicits: [] };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
  });

  it('keeps Squire Treefingers separate from player equipment', () => {
    const build = addItemToBuild(createEmptyBuild('poe2'), mace, 'Weapon 1');
    build.items[gloves.id] = gloves;
    build.equipped['Squire Gloves'] = gloves.id;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2').valid).toBe(false);
  });

  it.each(['Helmet', 'Body Armour'] as const)('ignores grants on disabled %s and respects variant and config overrides', slot => {
    const build = addItemToBuild(createEmptyBuild('poe2'), mace, 'Weapon 1');
    const armour: Item = { ...gloves, name: 'Test Armour', slotType: slot };
    const ring: Item = {
      id: 'ring', name: 'Test Ring', baseName: 'Iron Ring', rarity: 'RARE', slotType: 'Ring 1',
      quality: 0, selectedVariant: 1, implicits: [`{variant:2}Can't use ${slot}`], explicits: [],
    };
    const equipped = addItemToBuild(addItemToBuild(build, armour, slot), ring, 'Ring 1');
    expect(canWieldTwoHandedMartialInOneHand(equipped)).toBe(true);
    ring.variantAlts = [2];
    expect(canWieldTwoHandedMartialInOneHand(equipped)).toBe(false);
    expect(validatePoe2OffHandSlot(equipped, shield, 'Weapon 2').valid).toBe(false);
    equipped.config.rawInputs = { ignoreItemDisablers: true };
    expect(canWieldTwoHandedMartialInOneHand(equipped)).toBe(true);
  });

  it('honors a helmet disabler on the active tree', () => {
    const build = addItemToBuild(createEmptyBuild('poe2'), { ...gloves, name: 'Test Helmet' }, 'Helmet');
    const node: PassiveNode = {
      id: 99997, kind: 'keystone', name: { en: 'Test', zh: '测试' },
      x: 0, y: 0, adjacent: [], stats: ["Can't use Helmets"],
    };
    expect(canWieldTwoHandedMartialInOneHand(build, [node])).toBe(false);
    expect(canWieldTwoHandedMartialInOneHand(build, [])).toBe(true);
  });

  it.each([1, 2, 3] as const)('prevents the shield from authorizing its own pairing with Marohi in set %i', set => {
    const { main, off } = getWeaponSlotsForSet(set);
    const grantingShield = { ...shield, explicits: ["Giant's Blood"] };
    const build = addItemToBuild(createEmptyBuild('poe2'), grantingShield, off);
    build.activeWeaponSet = set;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    build.items[mace.id] = mace;
    build.equipped[main] = mace.id;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(validatePoe2OffHandSlot(build, grantingShield, off).valid).toBe(false);
    expect(reconcilePoe2MainHandOffHand(build, main, build.equipped)[off]).toBeUndefined();
  });

  it.each(["Giant's Blood", '巨人之血', 'Allocates Giant’s Blood'])('uses Flesh Crucible granting %s only in allocated sockets of the requested set', line => {
    const build = addItemToBuild(createEmptyBuild('poe2'), mace, 'Weapon 1 Set 3');
    build.items[jewel.id] = { ...jewel, explicits: [line] };
    build.tree.socketedJewels = { 99999: jewel.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.tree.weaponSet3NodeIds = [99999];
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2 Set 3').valid).toBe(true);
    expect(canWieldTwoHandedMartialInOneHand({ ...build, activeWeaponSet: 3 })).toBe(true);
    build.tree.weaponSet3NodeIds = [];
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2 Set 3').valid).toBe(false);
    build.tree.allocatedNodeIds = [99999];
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
  });

  it.each([11184, 3367, 62152, 26178, 23960, 39087, 17788])('excludes Flesh Crucible from restricted socket %i', nodeId => {
    const build = addItemToBuild(createEmptyBuild('poe2'), mace, 'Weapon 1');
    build.items[jewel.id] = jewel;
    build.tree.allocatedNodeIds = [nodeId];
    build.tree.socketedJewels = { [nodeId]: jewel.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2').valid).toBe(false);
    build.items[jewel.id] = { ...jewel, rarity: 'RARE' };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
  });

  it('checks tree-defined Sinister sockets and the active Voices socket count', () => {
    const build = createEmptyBuild('poe2');
    const socket: PassiveNode = {
      id: 15484, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' },
      x: 0, y: 0, adjacent: [], stats: [],
    };
    build.tree.treeVersion = 'sinister-slot-regression';
    registerTreeData({
      game: 'poe2', version: build.tree.treeVersion, classStartNodeIds: {},
      nodes: { 15484: socket, 26725: { ...socket, id: 26725, stats: ['Sinister Jewel Socket'] } },
    });
    build.items[jewel.id] = jewel;
    build.tree.allocatedNodeIds = [15484, 26725, 99999, 23960];
    build.tree.socketedJewels = { 26725: jewel.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.items.voices = { ...jewel, id: 'voices', name: 'Voices', rawText: '', explicits: ['Allocates 2 Sinister Jewel sockets'] };
    build.tree.socketedJewels = { 15484: 'voices', 99999: jewel.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.items.basic = { ...jewel, id: 'basic', rarity: 'RARE', name: 'Test Jewel', rawText: '' };
    build.tree.socketedJewels = { 15484: 'voices', 23960: 'basic' };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.items.voices.explicits = ['Allocates 3 Sinister Jewel sockets'];
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
  });

  it('prefers the active Zarokh socket over its legacy alias', () => {
    const build = createEmptyBuild('poe2');
    build.items.basic = { ...jewel, id: 'basic', rarity: 'RARE', name: 'Test Jewel', rawText: '' };
    build.items.other = { ...build.items.basic, id: 'other', explicits: [] };
    build.tree.allocatedNodeIds = [3367];
    build.tree.socketedJewels = { 3367: 'basic' };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.tree.allocatedNodeIds.push(11184);
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    build.tree.socketedJewels[11184] = 'other';
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
  });

  it.each([
    ['Flesh Crucible', 'Flesh Crucible', false],
    ['血肉玄炉', '血肉玄炉', false],
    ['血肉坩堝', '血肉坩堝', false],
    ['血肉坩堝', '血肉坩堝', true],
    ['Flesh Crucible', '血肉坩堝', false],
    ['Flesh Crucible', '血肉坩堝', true],
    ['血肉玄炉', '血肉坩堝', true],
  ] as const)('counts only eligible Flesh Crucibles across localized aliases (%s / %s, explicitLimit=%s)', (firstName, secondName, explicitLimit) => {
    const build = addItemToBuild(createEmptyBuild('poe2'), mace, 'Weapon 1');
    const rawLimit = explicitLimit ? 'Limited to: 1' : '';
    const first = { ...jewel, id: 'first', name: firstName, implicits: [], explicits: ['Vaal Pact'], rawText: rawLimit };
    const second = { ...jewel, name: secondName, implicits: [], rawText: rawLimit };
    build.items[first.id] = first;
    build.items[second.id] = second;
    build.tree.allocatedNodeIds = [26725, 15484];
    build.tree.socketedJewels = { 26725: second.id, 15484: first.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2').valid).toBe(false);
    build.tree.allocatedNodeIds = [26725, 11184];
    build.tree.weaponSet2NodeIds = [15484];
    build.tree.socketedJewels[11184] = first.id;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(validatePoe2OffHandSlot(build, shield, 'Weapon 2').valid).toBe(true);
    expect(canWieldTwoHandedMartialInOneHand({ ...build, activeWeaponSet: 2 })).toBe(false);
  });

  it('applies explicit limits across matching names before checking grant lines', () => {
    const build = createEmptyBuild('poe2');
    const limited = { ...jewel, name: 'Test Jewel', implicits: [], rawText: 'Limited to: 2' };
    build.items[limited.id] = limited;
    build.items.a = { ...limited, id: 'a', explicits: [] };
    build.items.b = { ...limited, id: 'b', explicits: [] };
    build.tree.allocatedNodeIds = [15484, 26725, 99999];
    build.tree.socketedJewels = { 15484: 'a', 26725: 'b', 99999: limited.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    delete build.tree.socketedJewels[15484];
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
  });

  it.each(['Adherent Bow', 'Ashen Staff', 'Aegis Quarterstaff', 'Alpha Talisman'])(
    'keeps %s incompatible with a Tower Shield even with Treefingers', baseName => {
      const build = addItemToBuild(createEmptyBuild('poe2'), gloves, 'Gloves');
      const main = { ...mace, name: baseName, baseName, weaponStats: undefined };
      const equipped = addItemToBuild(build, main, 'Weapon 1');
      expect(validatePoe2OffHandSlot(equipped, shield, 'Weapon 2').valid).toBe(false);
      if (baseName === 'Ashen Staff') {
        const focus = { ...shield, baseName: 'Crystal Focus' };
        expect(validatePoe2OffHandSlot(equipped, focus, 'Weapon 2').valid).toBe(false);
      }
    },
  );

  it('preserves the three unique items and the permission through PoB XML export and import', () => {
    const build = addItemToBuild(createEmptyBuild('poe2'), gloves, 'Gloves');
    const paired = addItemToBuild(addItemToBuild(build, mace, 'Weapon 1'), shield, 'Weapon 2');
    const imported = xmlToBuild(buildToPobXml(normalizeActiveBuildSets(paired)));
    expect(imported.items[imported.equipped.Gloves!]?.explicits).toContain("Giant's Blood");
    expect(imported.items[imported.equipped['Weapon 1']!]?.name).toBe(mace.name);
    const off = imported.items[imported.equipped['Weapon 2']!]!;
    expect(off.name).toBe(shield.name);
    expect(validatePoe2OffHandSlot(imported, off, 'Weapon 2', 'zh-TW')).toEqual({ valid: true });
    delete imported.equipped.Gloves;
    expect(validatePoe2OffHandSlot(imported, off, 'Weapon 2').valid).toBe(false);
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

  it('rejects real catalog PoE 2 caster Staves beside Sceptres across all 3 sets, preserves Focus/Wand rules, and reconciles reverse equip order', () => {
    registerBaseItems(
      JSON.parse(
        fs.readFileSync(new URL('../../public/data/poe2-bases.json', import.meta.url), 'utf8'),
      ) as CompactBaseItemsPayload,
    );
    const duskVigil: Item = {
      id: 'dusk_vigil',
      name: 'Dusk Vigil',
      baseName: 'Ashen Staff',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: ['Grants Skill: Level 10 Firebolt', 'Grants Skill: Level 10 Ember Fusillade'],
      explicits: ['Gain 40% of Damage as Extra Fire Damage', '55% more Spell Damage'],
    };
    const sacredFlame: Item = {
      id: 'sacred_flame',
      name: 'Sacred Flame',
      baseName: 'Shrine Sceptre',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: ['Grants Skill: Level 10 Purity of Fire'],
      explicits: ['50% reduced Spirit', 'Gain 50% of Damage as Extra Fire Damage'],
    };
    const focus: Item = {
      id: 'crystal_focus',
      name: 'Crystal Focus',
      baseName: 'Crystal Focus',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      armourStats: { energyShield: 100 },
      implicits: [],
      explicits: [],
    };
    const wand: Item = {
      id: 'withered_wand',
      name: 'Withered Wand',
      baseName: 'Withered Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const giant: PassiveNode = {
      id: 1,
      name: { en: "Giant's Blood", zh: '巨人之血' },
      kind: 'keystone',
      x: 0,
      y: 0,
      adjacent: [],
      stats: [],
    };
    const instruments: PassiveNode = {
      id: 2,
      name: { en: 'Instruments of Power', zh: '力量之器' },
      kind: 'keystone',
      x: 0,
      y: 0,
      adjacent: [],
      stats: ['You can equip a Focus while wielding a Staff'],
    };

    expect(resolveItemWeaponHandedness(duskVigil, 'poe2')).toEqual({ weaponType: 'Staff', twoHanded: true });
    expect(resolveItemWeaponHandedness(sacredFlame, 'poe2')).toEqual({ weaponType: 'Sceptre', twoHanded: false });
    expect(resolveItemWeaponHandedness(wand, 'poe2')).toEqual({ weaponType: 'Wand', twoHanded: false });

    for (const set of [1, 2, 3] as const) {
      const { main, off } = getWeaponSlotsForSet(set);
      const build = createEmptyBuild('poe2');
      build.activeWeaponSet = set;
      build.items = { [duskVigil.id]: duskVigil, [sacredFlame.id]: sacredFlame, [focus.id]: focus, [wand.id]: wand };
      build.equipped = { [main]: duskVigil.id };

      // Staff + Sceptre rejected in every locale, even with Giant's Blood.
      const enCheck = validatePoe2OffHandSlot(build, sacredFlame, off, 'en', [giant]);
      const zhCheck = validatePoe2OffHandSlot(build, sacredFlame, off, 'zh-CN', [giant]);
      const twCheck = validatePoe2OffHandSlot(build, sacredFlame, off, 'zh-TW', [giant]);
      expect(enCheck.valid).toBe(false);
      expect(enCheck.reason).toContain('incompatible');
      expect(zhCheck.valid).toBe(false);
      expect(zhCheck.reason).toContain('不兼容');
      expect(twCheck.valid).toBe(false);
      expect(twCheck.reason).toContain('不相容');
      expect(resolveSceptreEquipSlot(build, sacredFlame, main)).toBe(main);
      expect(resolveSceptreEquipSlot(build, sacredFlame, off)).toBe(off);
      expect(candidateFitsSlot(sacredFlame, undefined, off, 'poe2', false, build)).toBe(false);

      // Staff + Focus requires Instruments of Power.
      expect(validatePoe2OffHandSlot(build, focus, off, 'en', []).valid).toBe(false);
      expect(validatePoe2OffHandSlot(build, focus, off, 'en', [instruments]).valid).toBe(true);

      // One-handed caster Wand (also without attack stats) remains compatible with off-hand Sceptre.
      const wandBuild = { ...build, equipped: { [main]: wand.id } };
      expect(validatePoe2OffHandSlot(wandBuild, sacredFlame, off, 'en', []).valid).toBe(true);

      // Reverse equip order: equipping Sacred Flame in off-hand first, then Dusk Vigil in main-hand
      // automatically unequips Sacred Flame in that set while keeping it in build.items.
      const reverseStart = createEmptyBuild('poe2');
      reverseStart.activeWeaponSet = set;
      reverseStart.items = { [sacredFlame.id]: sacredFlame, [spear.id]: spear };
      reverseStart.equipped = { [off]: sacredFlame.id };
      const afterStaffAdd = addItemToBuild(reverseStart, duskVigil, main);
      expect(afterStaffAdd.equipped[main]).toBe(duskVigil.id);
      expect(afterStaffAdd.equipped[off]).toBeUndefined();
      expect(afterStaffAdd.items[sacredFlame.id]).toBeDefined();

      // Equipping a one-handed Spear into main-hand preserves the pre-equipped Sacred Flame.
      const afterSpearEquip = reconcilePoe2MainHandOffHand(
        reverseStart,
        main,
        { ...reverseStart.equipped, [main]: spear.id },
        [],
      );
      expect(afterSpearEquip[main]).toBe(spear.id);
      expect(afterSpearEquip[off]).toBe(sacredFlame.id);
    }

    // Equipping a Staff in Set I must NOT disturb a Sceptre equipped in Set II.
    const crossSet = createEmptyBuild('poe2');
    crossSet.items = { [sacredFlame.id]: sacredFlame };
    crossSet.equipped = { 'Weapon 2 Swap': sacredFlame.id };
    const afterSet1Staff = addItemToBuild(crossSet, duskVigil, 'Weapon 1');
    expect(afterSet1Staff.equipped['Weapon 1']).toBe(duskVigil.id);
    expect(afterSet1Staff.equipped['Weapon 2 Swap']).toBe(sacredFlame.id);
  });

  it('matches PoE 2 Unique Library queries for both official zh-TW names and Traditional-converted zh-CN aliases', () => {
    const uniquesPayload = JSON.parse(
      fs.readFileSync(new URL('../../public/data/poe2-uniques.json', import.meta.url), 'utf8'),
    ) as {
      uniques: Array<{ en: string; zh?: string; zhTw?: string; b: string; bz?: string; bzTw?: string; e: string[] }>;
    };
    const sacredFlameEntry = uniquesPayload.uniques.find((u) => u.en === 'Sacred Flame');
    expect(sacredFlameEntry).toBeDefined();
    // Simulate shipped TW overlay enriching zhTw to official TW name 神聖烈焰 while zh stays 神圣之火.
    const enrichedSacredFlame = { ...sacredFlameEntry!, zhTw: '神聖烈焰' };
    expect(matchesUniqueLibrarySearch(enrichedSacredFlame, '神聖烈焰')).toBe(true);
    expect(matchesUniqueLibrarySearch(enrichedSacredFlame, '神聖之火')).toBe(true);
    expect(matchesUniqueLibrarySearch(enrichedSacredFlame, '神圣之火')).toBe(true);
    expect(matchesUniqueLibrarySearch(enrichedSacredFlame, 'Sacred Flame')).toBe(true);
    expect(matchesUniqueLibrarySearch(enrichedSacredFlame, '神殿權杖')).toBe(true);
    expect(matchesUniqueLibrarySearch(enrichedSacredFlame, '聖地權杖')).toBe(true);
  });
});
