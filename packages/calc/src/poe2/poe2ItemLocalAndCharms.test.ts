import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item, type Poe2RunesDataset } from '@webpob/core';
import { createEmptyBuild, registerPoe2RunesData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import {
  evaluateActiveCharms,
  evaluateSpecialUniqueGearMechanics,
  scaleModLineByMultiplier,
} from '../equipmentAndFlasks.js';
import { ModDB } from '../modDb.js';
import { evaluateModTags } from '../modTagEval.js';
import { parseModLines } from '../modParser.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { weaponTypeToModFlags } from '../calcSharedHelpers.js';
import {
  evaluatePoe2UnbakedSocketedRunes,
  resolvePoe2ItemLocalRuneLines,
} from './poe2RuneRuntime.js';

const poe2RunesDataset: Poe2RunesDataset = JSON.parse(
  fs.readFileSync(
    path.resolve(process.cwd(), 'apps/web/public/data/poe2-runes.json'),
    'utf-8',
  ),
);
registerPoe2RunesData(poe2RunesDataset);

function makeItem(partial: Partial<Item> & Pick<Item, 'id' | 'name' | 'baseName'>): Item {
  return {
    rarity: 'RARE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [],
    ...partial,
  };
}

function makePoe2Build(overrides?: Partial<Build>): Build {
  const base = createEmptyBuild('poe2');
  return {
    ...base,
    level: 90,
    classId: 'Monk',
    ascendancyId: 'None',
    activeWeaponSet: 1,
    tree: {
      ...base.tree,
      treeVersion: '0_5',
      allocatedNodeIds: [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
      socketedJewels: {},
    },
    items: {},
    equipped: {},
    activeFlaskSlots: {},
    skills: [],
    mainSkillGroupId: '',
    config: {
      ...base.config,
      customMods: '',
      rawInputs: {},
    },
    ...overrides,
  };
}

describe('PoE 2 Item Local Stats, Runes/Bonded, Charms, Slot Scaling & ItemCondition (W3)', () => {
  describe('1. Multi-bucket Runes/Soul Cores, Bonded Local Runes, Idols & Augment Counters', () => {
    it('collects BOTH caster and wand/staff buckets for Robust/Adept/Resolve runes and extra Soul Core slots', () => {
      const wand = makeItem({
        id: 'wand-robust',
        name: 'Bone Wand',
        baseName: 'Withered Wand',
        slotType: 'Weapon 1',
        runes: ['Greater Robust Rune'],
      });
      const evalNoBonded = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Weapon 1', item: wand }],
        'poe2',
        { datasetRunes: poe2RunesDataset, allowBonded: false },
      );
      const flatNoBonded = evalNoBonded.addedStatLines.flatMap((e) => e.lines);
      // Caster bucket (+12 to Strength) MUST apply without Bonded
      expect(flatNoBonded.some((l) => /\+12 to Strength/i.test(l))).toBe(true);

      // With Bonded unlocked (Wisdom of the Maji), BOTH caster (+12 Str) AND wand bonded mod apply!
      const evalBonded = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Weapon 1', item: wand }],
        'poe2',
        { datasetRunes: poe2RunesDataset, allowBonded: true },
      );
      const flatBonded = evalBonded.addedStatLines.flatMap((e) => e.lines);
      expect(flatBonded.some((l) => /\+12 to Strength/i.test(l))).toBe(true);
      expect(flatBonded.length).toBeGreaterThan(flatNoBonded.length);

      // Staff with Perfect Adept Rune gets both caster (+15 Dex) and staff bonded line
      const staff = makeItem({
        id: 'staff-adept',
        name: 'Ashen Staff',
        baseName: 'Ashen Staff',
        slotType: 'Weapon 1',
        runes: ['Perfect Adept Rune'],
      });
      const staffEval = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Weapon 1', item: staff }],
        'poe2',
        { datasetRunes: poe2RunesDataset, allowBonded: true },
      );
      const staffLines = staffEval.addedStatLines.flatMap((e) => e.lines);
      expect(staffLines.some((l) => /\+15 to Dexterity/i.test(l))).toBe(true);
      expect(staffLines.length).toBeGreaterThanOrEqual(2);

      // Extra Soul Core slot wording ("This item gains bonuses from Socketed Soul Cores as though it were also a Gloves")
      const extraCoreWeapon = makeItem({
        id: 'extra-core-weapon',
        name: 'Azcapa Blade',
        baseName: 'Broad Sword',
        rarity: 'UNIQUE',
        slotType: 'Weapon 1',
        explicits: ['This item gains bonuses from Socketed Soul Cores as though it were also a Gloves'],
        runes: ['Soul Core of Azcapa'],
      });
      const atziriEval = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Weapon 1', item: extraCoreWeapon }],
        'poe2',
        { datasetRunes: poe2RunesDataset, allowBonded: false },
      );
      const atziriNativeLines = atziriEval.addedStatLines.flatMap((e) => e.lines);
      const atziriExtraLines = resolveItemEffectiveStats(extraCoreWeapon, 'poe2').globalImplicits;
      const combinedAtziriLines = [...atziriNativeLines, ...atziriExtraLines];
      // Native weapon bonus (+15 to Spirit) comes from unbaked rune runtime; extra Gloves bonus
      // (Quantity of Gold) is injected once by `localItem.ts` without double-counting.
      expect(combinedAtziriLines.some((l) => /Spirit/i.test(l))).toBe(true);
      expect(combinedAtziriLines.filter((l) => /Quantity of Gold/i.test(l))).toHaveLength(1);
    });

    it('routes local bonded rune mods (Ancient Rune of Dueling) through localItem resolution without double-counting, and prevents Rune-only effect from scaling Idols', () => {
      const shield = makeItem({
        id: 'dueling-shield',
        name: 'Iron Buckler',
        baseName: 'Wooden Buckler',
        slotType: 'Weapon 2',
        runes: ['Ancient Rune of Dueling'],
      });
      // Without allowBonded, Ancient Rune of Dueling bonded local block chance does NOT emit
      const noBondedLocal = resolvePoe2ItemLocalRuneLines('Weapon 2', shield, poe2RunesDataset, {
        allowBonded: false,
      });
      expect(noBondedLocal.some((l) => /Block chance/i.test(l))).toBe(false);

      // With allowBonded, local Block chance emits via resolvePoe2ItemLocalRuneLines and NOT global unbaked runes
      const bondedLocal = resolvePoe2ItemLocalRuneLines('Weapon 2', shield, poe2RunesDataset, {
        allowBonded: true,
      });
      expect(bondedLocal.some((l) => /Block chance/i.test(l))).toBe(true);
      const unbakedBonded = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Weapon 2', item: shield }],
        'poe2',
        { datasetRunes: poe2RunesDataset, allowBonded: true },
      );
      expect(unbakedBonded.addedStatLines.flatMap((e) => e.lines).some((l) => /Block chance/i.test(l))).toBe(false);

      // Rune-only "100% increased effect of Socketed Runes" must NOT scale an Idol;
      // "100% increased effect of Socketed Augment Items" MUST scale an Idol.
      const runeOnlyHelm = makeItem({
        id: 'idol-helm-rune-only',
        name: 'Rune Helm',
        baseName: 'Twig Circlet',
        slotType: 'Helmet',
        explicits: ['100% increased effect of Socketed Runes'],
        runes: ['Idol of Ralakesh'],
      });
      const augmentHelm = makeItem({
        ...runeOnlyHelm,
        id: 'idol-helm-augment',
        explicits: ['100% increased effect of Socketed Augment Items'],
      });
      const baseHelm = makeItem({
        ...runeOnlyHelm,
        id: 'idol-helm-base',
        explicits: [],
      });
      const baseLines = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Helmet', item: baseHelm }],
        'poe2',
        { datasetRunes: poe2RunesDataset },
      ).addedStatLines.flatMap((e) => e.lines);
      const runeOnlyLines = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Helmet', item: runeOnlyHelm }],
        'poe2',
        { datasetRunes: poe2RunesDataset },
      ).addedStatLines.flatMap((e) => e.lines);
      const augmentLines = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Helmet', item: augmentHelm }],
        'poe2',
        { datasetRunes: poe2RunesDataset },
      ).addedStatLines.flatMap((e) => e.lines);

      expect(baseLines.length).toBeGreaterThan(0);
      expect(runeOnlyLines).toEqual(baseLines);
      expect(augmentLines).not.toEqual(baseLines);
    });

    it('tracks RunesSocketedIn<SlotName> across all active slots and excludes disabled Body Armour from IdolsInEquipment', () => {
      const bringerHelm = makeItem({
        id: 'helm-bor',
        name: 'The Bringer of Rain',
        baseName: 'Nightmare Bascinet',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
        sockets: 'S S',
        runes: ['Iron Rune', 'Iron Rune'],
        explicits: ["Can't use Body Armour"],
      });
      const disabledBody = makeItem({
        id: 'body-disabled',
        name: 'Disabled Chest',
        baseName: 'Expert Hexer Robe',
        slotType: 'Body Armour',
        sockets: 'S S',
        runes: ['Idol of Ralakesh', 'Soul Core of Azcapa'],
      });
      const build = makePoe2Build({
        items: { [bringerHelm.id]: bringerHelm, [disabledBody.id]: disabledBody },
        equipped: { Helmet: bringerHelm.id, 'Body Armour': disabledBody.id },
      });
      const setup = runCalcSetup(build);
      expect(setup.nonFlaskEquippedForUniques.map((e) => e.slot)).toEqual(['Helmet']);
      // Helmet's 2 filled rune sockets are tracked on RunesSocketedInHelmet
      expect(setup.db.getEvalContext().multipliers['RunesSocketedInHelmet']).toBe(2);
      // Disabled Body Armour's Idol & Soul Core must NOT be counted
      expect(setup.db.getEvalContext().multipliers['IdolsInEquipment']).toBe(0);
      expect(setup.db.getEvalContext().multipliers['NonIdolAugmentsInEquipment']).toBe(2);
    });
  });

  describe('2. PoE 2 Active Charms (Base Buffs, Scaling, Deduplication, Caps & Isolation)', () => {
    it('evaluates canonical Charm base buffs, scales by global+local+magic CharmEffect, deduplicates, and caps at charmLimit', () => {
      const belt1Slot = makeItem({
        id: 'belt-1',
        name: 'Plate Belt',
        baseName: 'Plate Belt',
        slotType: 'Belt',
        implicits: ['Has 2 Charm Slots'],
      });
      const ruby1 = makeItem({
        id: 'c1',
        name: 'Ruby Charm',
        baseName: 'Ruby Charm',
        rarity: 'MAGIC',
        slotType: 'Charm 1',
        explicits: ['20% increased effect', '+10% to Cold Resistance during Effect'],
      });
      const ruby2 = makeItem({
        id: 'c2',
        name: 'Ruby Charm',
        baseName: 'Ruby Charm',
        rarity: 'NORMAL',
        slotType: 'Charm 2',
        explicits: ['+15% to Cold Resistance during Effect'],
      });
      const stone3 = makeItem({
        id: 'c3',
        name: 'Stone Charm',
        baseName: 'Stone Charm',
        rarity: 'NORMAL',
        slotType: 'Charm 3',
        explicits: ['+50 to Armour'],
      });

      const build = makePoe2Build({
        items: { belt1: belt1Slot, c1: ruby1, c2: ruby2, c3: stone3 },
        equipped: { Belt: 'belt1', 'Charm 1': 'c1', 'Charm 2': 'c2', 'Charm 3': 'c3' },
        activeFlaskSlots: { 'Charm 1': true, 'Charm 2': true, 'Charm 3': true },
        config: {
          ...createEmptyBuild('poe2').config,
          customMods: 'Charms applied to you have 30% increased Effect',
          rawInputs: {},
        },
      });

      // Belt has 2 Charm Slots -> only Charm 1 and Charm 2 apply; Charm 3 (Stone Charm) is excluded by limit!
      // PoE 2 campaign penalty is -50% to elemental resistances.
      // Charm 1 (Magic Ruby): 1 + (30 global + 20 local)/100 = 1.5x -> base FireRes = trunc(25 * 1.5) = 37 (-50 + 37 = -13), ColdRes = trunc(10 * 1.5) = 15
      // Charm 2 (Normal Ruby): 1 + 30/100 = 1.3x -> base FireRes deduped (37 > 32), ColdRes = trunc(15 * 1.3) = 19 (wins dedup over 15 -> -50 + 19 = -31)
      const setup = runCalcSetup(build);
      expect(setup.db.sum('BASE', 'FireResist')).toBe(-13);
      expect(setup.db.sum('BASE', 'ColdResist')).toBe(-31);
      expect(setup.db.flag('StunImmune')).toBe(false);
      expect(setup.db.getEvalContext().conditions.UsingCharm).toBe(true);
      expect(setup.db.getEvalContext().conditions.UsingRubyCharm).toBe(true);
      expect(setup.db.getEvalContext().conditions.UsingStoneCharm).toBeUndefined();

      // Charms must NEVER enter nonFlaskEquippedForUniques, rarity counters, or EquippedItemWithFireResist
      expect(setup.nonFlaskEquippedForUniques.some((e) => e.slot.startsWith('Charm '))).toBe(false);
      expect(setup.db.getEvalContext().multipliers.EquippedItemWithFireResist).toBe(0);
      expect(setup.db.getEvalContext().multipliers.MagicItem).toBe(0);
    });

    it('caps PoE 2 0.5 builds at 3 Charm Slots and enforces CannotUseCharms / immunity base buffs', () => {
      const belt = makeItem({
        id: 'belt-3',
        name: 'Heavy Belt',
        baseName: 'Heavy Belt',
        slotType: 'Belt',
        implicits: ['Has 3 Charm Slots'],
      });
      const c1 = makeItem({ id: 'c1', name: 'Thawing Charm', baseName: 'Thawing Charm', rarity: 'NORMAL', slotType: 'Charm 1' });
      const c2 = makeItem({ id: 'c2', name: 'Amethyst Charm', baseName: 'Amethyst Charm', rarity: 'NORMAL', slotType: 'Charm 2' });
      const c3 = makeItem({ id: 'c3', name: 'Golden Charm', baseName: 'Golden Charm', rarity: 'NORMAL', slotType: 'Charm 3' });
      const c4 = makeItem({ id: 'c4', name: 'Topaz Charm', baseName: 'Topaz Charm', rarity: 'NORMAL', slotType: 'Charm 4' });

      const build = makePoe2Build({
        items: { belt, c1, c2, c3, c4 },
        equipped: { Belt: 'belt', 'Charm 1': 'c1', 'Charm 2': 'c2', 'Charm 3': 'c3', 'Charm 4': 'c4' },
        activeFlaskSlots: { 'Charm 1': true, 'Charm 2': true, 'Charm 3': true, 'Charm 4': true },
        config: {
          ...createEmptyBuild('poe2').config,
          customMods: '+2 Charm Slots',
          rawInputs: {},
        },
      });
      const setup = runCalcSetup(build);
      // 0_5 caps at 3 slots: Charm 1..3 apply, Charm 4 (Topaz +25% Lightning Res) is NOT applied
      expect(setup.db.flag('FreezeImmune')).toBe(true);
      expect(setup.db.sum('BASE', 'ChaosResist')).toBe(18);
      expect(setup.db.sum('INC', 'LootRarity')).toBe(15);
      expect(setup.db.sum('BASE', 'LightningResist')).toBe(-50);

      // Direct evaluateActiveCharms with charmLimit = 0 disables all charms
      const zeroEval = evaluateActiveCharms(build, 0, 50, 50);
      expect(zeroEval.activeSlots).toEqual([]);
      expect(zeroEval.mods).toEqual([]);
      expect(zeroEval.usingCharm).toBe(false);
    });
  });

  describe('3. Slot Bonus Scaling (Wand/Quiver/Amulet/Focus) & Fixed-Constant Preservation', () => {
    it('scales PoE 2 Wands even when weaponStats is undefined and preserves fixed per/every/for/up-to constants', () => {
      // Fixed constants preserved in scaleModLineByMultiplier
      expect(
        scaleModLineByMultiplier('10% increased Attack Speed per 100 Accuracy Rating', 2),
      ).toBe('20% increased Attack Speed per 100 Accuracy Rating');
      expect(
        scaleModLineByMultiplier('Gain 20% increased Damage for 4 seconds', 1.5),
      ).toBe('Gain 30% increased Damage for 4 seconds');
      expect(
        scaleModLineByMultiplier('4% increased Damage every 2 seconds, up to 40%', 2),
      ).toBe('8% increased Damage every 2 seconds, up to 40%');

      // Real PoE 2 Wand with weaponStats === undefined scaled by -50% EffectOfBonusesFromWand
      const wand = makeItem({
        id: 'wand-no-wstats',
        name: 'Siphoning Wand',
        baseName: 'Siphoning Wand',
        slotType: 'Weapon 1',
        explicits: ['80% increased Spell Damage', '+40 to maximum Mana'],
      });
      const build = makePoe2Build({
        items: { [wand.id]: wand },
        equipped: { 'Weapon 1': wand.id },
        config: {
          ...createEmptyBuild('poe2').config,
          customMods: '50% reduced bonuses gained from equipped Wand',
          rawInputs: {},
        },
      });
      const setup = runCalcSetup(build);
      expect(setup.db.sum('INC', 'Damage', ModFlag.Spell)).toBe(40);
      // Base Mana (30 + 90*4 = 390) + 20 scaled wand Mana = 410
      expect(setup.db.sum('BASE', 'Mana')).toBe(30 + 90 * 4 + 20);

      // Negative QuiverEffect & AmuletEffect via parse-then-scale without corrupting PerStat divisors
      const db = new ModDB();
      const quiver = makeItem({
        id: 'q1',
        name: 'Test Quiver',
        baseName: 'Broadhead Quiver',
        slotType: 'Weapon 2',
        explicits: ['+40 to maximum Life', '10% increased Attack Speed'],
      });
      db.addMods(parseModLines(quiver.explicits, 'Item (Weapon 2): Test Quiver', { game: 'poe2' }));
      db.addMod({ name: 'EffectOfBonusesFromQuiver', type: 'INC', value: -50, flags: 0, keywordFlags: 0, source: 'Test' });
      evaluateSpecialUniqueGearMechanics([{ slot: 'Weapon 2', item: quiver }], db, 'poe2');
      expect(db.sum('BASE', 'Life')).toBe(20);
      expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(5);
    });
  });

  describe('4. Weapon Flags (Spear/Flail/Trap), Hand Scoping & Semi-Local Weapon Mods', () => {
    it('maps Spear, Flail, and Trap weapon types to exact ModFlags', () => {
      expect(weaponTypeToModFlags('Spear', false, 'poe2')).toBe(ModFlag.Spear | ModFlag.WeaponMelee | ModFlag.Weapon1H);
      expect(weaponTypeToModFlags('Flail', false, 'poe2')).toBe(ModFlag.Flail | ModFlag.WeaponMelee | ModFlag.Weapon1H);
      expect(weaponTypeToModFlags('Trap', false, 'poe2')).toBe(ModFlag.TrapTool | ModFlag.WeaponRanged | ModFlag.Weapon1H);
    });

    it('isolates dual-wield semi-local weapon mods and "while in your Main-Hand / Off-Hand" clauses by hand', () => {
      const mainSword = makeItem({
        id: 'mh-sword',
        name: 'Main Blade',
        baseName: 'Broad Sword',
        slotType: 'Weapon 1',
        localStatsPrecomputed: false,
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 40,
          physicalMax: 80,
          critChance: 5,
          attacksPerSecond: 1.5,
        },
        explicits: [
          '+200 to Accuracy Rating',
          '25% chance to Poison on Hit',
          '30% increased Attack Speed while in your Main-Hand',
          '40% increased Attack Speed while in your Off-Hand',
        ],
      });
      const offSword = makeItem({
        id: 'oh-sword',
        name: 'Off Blade',
        baseName: 'Broad Sword',
        slotType: 'Weapon 2',
        localStatsPrecomputed: false,
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 40,
          physicalMax: 80,
          critChance: 5,
          attacksPerSecond: 1.5,
        },
        explicits: [
          '+500 to Accuracy Rating',
          '40% chance to cause Bleeding on Hit',
          '15% increased Movement Speed while in your Off-Hand',
          '25% increased Movement Speed while in your Main-Hand',
        ],
      });
      const build = makePoe2Build({
        items: { [mainSword.id]: mainSword, [offSword.id]: offSword },
        equipped: { 'Weapon 1': mainSword.id, 'Weapon 2': offSword.id },
      });
      const setup = runCalcSetup(build);

      // "while in your Main-Hand" kept on MH (not OH); "while in your Off-Hand" kept on OH (not MH)
      expect(setup.db.sum('INC', 'MovementSpeed')).toBe(15);

      // MainHand attack query sees MH Accuracy (+200) & MH Poison (25%), NOT OH Accuracy (+500) or OH Bleed (40%)
      const baseAcc = Math.max(0, build.level - 1) * 6;
      setup.db.setCondition('MainHandAttack', true);
      setup.db.setCondition('OffHandAttack', false);
      expect(setup.db.sum('BASE', 'Accuracy', ModFlag.Attack)).toBe(baseAcc + 200);
      expect(setup.db.sum('BASE', 'PoisonChance', ModFlag.Attack)).toBe(25);
      expect(setup.db.sum('BASE', 'BleedChance', ModFlag.Attack)).toBe(0);
      // Weapon PoisonChance must NOT leak to Spells
      expect(setup.db.sum('BASE', 'PoisonChance', ModFlag.Spell)).toBe(0);

      // OffHand attack query sees OH Accuracy (+500) & OH Bleed (40%), NOT MH Accuracy or MH Poison
      setup.db.setCondition('MainHandAttack', false);
      setup.db.setCondition('OffHandAttack', true);
      expect(setup.db.sum('BASE', 'Accuracy', ModFlag.Attack)).toBe(baseAcc + 500);
      expect(setup.db.sum('BASE', 'BleedChance', ModFlag.Attack)).toBe(40);
      expect(setup.db.sum('BASE', 'PoisonChance', ModFlag.Attack)).toBe(0);
    });
  });

  describe('5. CannotGainSpiritFromEquipment, QualityOn/Rarity Counters & ItemCondition/Slot Tags', () => {
    it('strips ALL equipment Spirit sources (Item, Rune, Amulet Effect, Ring-scaled) under CannotGainSpiritFromEquipment while keeping Campaign Spirit', () => {
      const weaponWithCore = makeItem({
        id: 'wep-sp',
        name: 'Spirit Sword',
        baseName: 'Broad Sword',
        slotType: 'Weapon 1',
        explicits: ['+40 to Spirit'],
        runes: ['Soul Core of Azcapa'],
      });
      const amulet = makeItem({
        id: 'amu-sp',
        name: 'Solar Pendant',
        baseName: 'Solar Amulet',
        slotType: 'Amulet',
        implicits: ['+20 to Spirit'],
      });
      const build = makePoe2Build({
        items: { [weaponWithCore.id]: weaponWithCore, [amulet.id]: amulet },
        equipped: { 'Weapon 1': weaponWithCore.id, Amulet: amulet.id },
        config: {
          ...createEmptyBuild('poe2').config,
          customMods: [
            'Cannot gain Spirit from Equipment',
            '50% increased bonuses gained from Equipped Amulet',
          ].join('\n'),
          rawInputs: {},
        },
      });
      const out = calculateBuild(build);
      // Only Campaign Base Spirit (100) remains; Item (+40), Rune (+15), Amulet (+20), Amulet Effect (+10) are all removed!
      expect(out.defence.spirit).toBe(100);
    });

    it('populates QualityOn<SlotName>, rarity/non-corrupted multipliers, and evaluates ItemCondition/SlotNumber/InSlot cleanly', () => {
      const body = makeItem({
        id: 'b-q',
        name: 'Shaper Plate',
        baseName: 'Plate Vest',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 20,
        corrupted: false,
        rawText: 'Rarity: UNIQUE\nShaper Plate\nPlate Vest\nShaper Item',
        implicits: ['15% increased maximum Life if there are no Life Modifiers on Equipped Body Armour'],
        explicits: ['+30% to Fire Resistance'],
      });
      const ring1 = makeItem({
        id: 'r1-q',
        name: 'Ruby Band',
        baseName: 'Ruby Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 14,
        corrupted: true,
        explicits: ['+40 to maximum Life'],
      });
      const ring2 = makeItem({
        id: 'r2-k',
        name: "Kalandra's Touch",
        baseName: 'Ring',
        rarity: 'UNIQUE',
        slotType: 'Ring 2',
        quality: 0,
        corrupted: false,
        explicits: ['Reflects your other Ring'],
      });
      const weaponSwap = makeItem({
        id: 'w1-s2',
        name: 'Swap Blade',
        baseName: 'Broad Sword',
        rarity: 'MAGIC',
        slotType: 'Weapon 1 Swap',
        quality: 10,
      });

      const build = makePoe2Build({
        activeWeaponSet: 2,
        items: { [body.id]: body, [ring1.id]: ring1, [ring2.id]: ring2, [weaponSwap.id]: weaponSwap },
        equipped: {
          'Body Armour': body.id,
          'Ring 1': ring1.id,
          'Ring 2': ring2.id,
          'Weapon 1 Swap': weaponSwap.id,
        },
      });
      const setup = runCalcSetup(build);
      const ctx = setup.db.getEvalContext();

      // QualityOn & rarity / non-corrupted multipliers
      expect(ctx.multipliers['QualityOnBody Armour']).toBe(20);
      expect(ctx.multipliers['QualityOnRing 1']).toBe(14);
      expect(ctx.multipliers['QualityOnWeapon 1']).toBe(10);
      expect(ctx.multipliers.UniqueItem).toBe(2);
      expect(ctx.multipliers.RareItem).toBe(1);
      expect(ctx.multipliers.MagicItem).toBe(1);
      // PoB 2 #3104: Kalandra's Touch inherits corrupted status from reflected ring1, while keeping its own Unique rarity.
      expect(ctx.multipliers.CorruptedItem).toBe(2);
      expect(ctx.multipliers.NonCorruptedItem).toBe(2);
      expect(ctx.conditions['UniqueItemInBody Armour']).toBe(true);
      expect(ctx.conditions['MagicItemInWeapon 1']).toBe(true);

      // ItemCondition: Weapon Set II item normalized to "Weapon 1"
      expect(
        evaluateModTags(
          {
            name: 'Damage',
            type: 'INC',
            value: 10,
            flags: 0,
            keywordFlags: 0,
            source: 'Test',
            tags: [{ type: 'ItemCondition', itemSlot: 'Weapon 1', rarityCond: 'MAGIC' }],
          },
          ctx,
        ).active,
      ).toBe(true);

      // ItemCondition: Shaper flag populated from rawText
      expect(
        evaluateModTags(
          {
            name: 'Damage',
            type: 'INC',
            value: 10,
            flags: 0,
            keywordFlags: 0,
            source: 'Test',
            tags: [{ type: 'ItemCondition', itemSlot: 'Body Armour', shaperCond: true }],
          },
          ctx,
        ).active,
      ).toBe(true);

      // ItemCondition: FindModifierSubstring rejects "no Life Modifiers" false positive!
      expect(
        evaluateModTags(
          {
            name: 'Life',
            type: 'INC',
            value: 15,
            flags: 0,
            keywordFlags: 0,
            source: 'Test',
            tags: [{ type: 'ItemCondition', itemSlot: 'Body Armour', searchCond: 'life', neg: true }],
          },
          ctx,
        ).active,
      ).toBe(true);

      // ItemCondition: Kalandra's Touch in Ring 2 resolves Ring 1's properties (bothSlots rarity=RARE)
      const kalandraCtx = {
        ...ctx,
        items: {
          'Ring 1': { name: 'Ruby Band', rarity: 'RARE', modifierLines: ['+40 to maximum Life'] },
          'Ring 2': { name: "Kalandra's Touch", rarity: 'UNIQUE', modifierLines: ['Reflects your other Ring'] },
        },
      };
      expect(
        evaluateModTags(
          {
            name: 'Damage',
            type: 'INC',
            value: 20,
            flags: 0,
            keywordFlags: 0,
            source: 'Test',
            tags: [{ type: 'ItemCondition', itemSlot: 'Ring', bothSlots: true, rarityCond: 'RARE' }],
          },
          kalandraCtx,
        ).active,
      ).toBe(true);

      // SlotNumber & InSlot direct evaluation
      const ring2Ctx = { ...ctx, slotName: 'Ring 2' };
      expect(
        evaluateModTags(
          {
            name: 'Damage',
            type: 'INC',
            value: 10,
            flags: 0,
            keywordFlags: 0,
            source: 'Test',
            tags: [{ type: 'SlotNumber', num: 2 }, { type: 'InSlot', slotName: 'Ring 2' }],
          },
          ring2Ctx,
        ).active,
      ).toBe(true);
      expect(
        evaluateModTags(
          {
            name: 'Damage',
            type: 'INC',
            value: 10,
            flags: 0,
            keywordFlags: 0,
            source: 'Test',
            tags: [{ type: 'SlotNumber', num: 1 }],
          },
          ring2Ctx,
        ).active,
      ).toBe(false);
    });

    it('does not double-count canonical Charm base buffs when already present in item.implicits', () => {
      const belt = makeItem({
        id: 'belt-c',
        name: 'Heavy Belt',
        baseName: 'Heavy Belt',
        slotType: 'Belt',
        implicits: ['Has 2 Charm Slots'],
      });
      const rubyWithImplicit = makeItem({
        id: 'charm-ruby-imp',
        name: 'Ruby Charm',
        baseName: 'Ruby Charm',
        rarity: 'MAGIC',
        slotType: 'Charm 1',
        implicits: ['+25% to Fire Resistance'],
        explicits: ['+10% to Cold Resistance'],
      });
      const build = makePoe2Build({
        items: { 'belt-c': belt, 'charm-ruby-imp': rubyWithImplicit },
        equipped: { Belt: 'belt-c', 'Charm 1': 'charm-ruby-imp' },
        activeFlaskSlots: { 'Charm 1': true },
      });
      const setup = runCalcSetup(build);
      // PoE 2 campaign penalty is -50% to elemental resistances.
      // Base Ruby Charm (+25% Fire) MUST NOT double-count with item.implicits (+25% Fire): -50 + 25 = -25 (NOT 0!)
      expect(setup.db.sum('BASE', 'FireResist')).toBe(-25);
      expect(setup.db.sum('BASE', 'ColdResist')).toBe(-40);
    });
  });
});
