import { readFileSync } from 'node:fs';
import { ModFlag, type Build, type EquipmentSlotId, type Item } from '@webpob/core';
import { createEmptyBuild, registerGemsData, registerPoe2RunesData } from '@webpob/data';
import { beforeAll, describe, expect, it } from 'vitest';
import { getActiveEquippedItems } from '../calcSharedHelpers.js';
import { runCalcSetup } from '../calcSetup.js';
import { evaluateActiveFlasks, resolveActiveFlaskSlots } from '../equipmentAndFlasks.js';
import { calculateBuild } from '../engine.js';

beforeAll(() => {
  const gems = new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url);
  registerGemsData('poe2', JSON.parse(readFileSync(gems, 'utf8')));
  const runes = new URL('../../../../apps/web/public/data/poe2-runes.json', import.meta.url);
  registerPoe2RunesData(JSON.parse(readFileSync(runes, 'utf8')));
});

function equip(build: Build, slot: EquipmentSlotId, name: string, baseName: string, properties: Partial<Item> = {}) {
  build.items[slot] = { id: slot, slotType: slot, name, baseName, rarity: 'UNIQUE',
    quality: 0, implicits: [], explicits: [], ...properties };
  build.equipped[slot] = slot;
}

function rotation() {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Ranger';
  build.ascendancyId = 'Deadeye';
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0,
    enemyShocked: false, onslaught: false, useFrenzyCharges: false,
    customMods: '+2 to Maximum Frenzy Charges',
    rawInputs: { buffOnslaught: false, conditionHitMeleeRecently: true },
  });
  equip(build, 'Weapon 1', 'Doomfletch', 'Composite Bow', {
    weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 40, physicalMax: 60, attacksPerSecond: 1.2, critChance: 5 },
    explicits: ['Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element'],
  });
  equip(build, 'Weapon 2', 'The Lethal Draw', 'Sacral Quiver', {
    explicits: ["Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 5% of Flask's Life Recovery amount"],
  });
  equip(build, 'Belt', 'Waistgate', 'Heavy Belt', {
    implicits: ['Has 2 Charm Slot'],
    explicits: ['Life and Mana Flasks can be equipped in either slot'],
  });
  equip(build, 'Flask 1', 'Life Flask', 'Ultimate Life Flask', { rarity: 'NORMAL' });
  equip(build, 'Flask 2', 'Opportunity', 'Ultimate Life Flask', {
    quality: 20, explicits: ['150% increased Amount Recovered'],
  });
  equip(build, 'Charm 1', 'The Fall of the Axe', 'Silver Charm', {
    implicits: ['Used when you are affected by a Slow'],
    explicits: ['Grants Onslaught during effect'],
  });
  equip(build, 'Weapon 2 Swap', 'Greentusk', 'Sanctuary Sword', {
    weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 40, physicalMax: 60, attacksPerSecond: 1.4, critChance: 5 },
    implicits: ['Grants Skill: Parry', 'Parried lasts for an additional +1 second'],
    explicits: ['Engage applies Parried on Hit while in Off-hand'],
  });
  equip(build, 'Gloves', 'Fixture Gloves', 'Fixture Gloves', { rarity: 'RARE', runes: ['Emergent Possibility'] });
  build.activeFlaskSlots = { 'Flask 1': true, 'Flask 2': true, 'Charm 1': false };
  build.skills = [
    { id: 'spiral', label: 'Spiral Volley', enabled: true, weaponSets: [1], gems: [
      { instanceId: 'spiral', gemId: 'poe2_spiralvolley', level: 20, quality: 0, enabled: true },
      { instanceId: 'retreat', gemId: 'poe2_retreatsupportthree', level: 1, quality: 0, enabled: true },
    ] },
    { id: 'trinity', label: 'Trinity', enabled: false,
      gems: [{ instanceId: 'trinity', gemId: 'poe2_trinity', level: 20, quality: 20, enabled: true }] },
  ];
  build.mainSkillGroupId = 'spiral';
  return build;
}

function enableParry(build: Build) {
  // Parry on weapon set 2, then return to weapon set 1 while the debuff persists.
  build.activeWeaponSet = 2;
  expect(getActiveEquippedItems(build).map(({ item }) => item.name)).toContain('Greentusk');
  build.config.rawInputs!.parryActive = true;
  build.activeWeaponSet = 1;
}

function enableCharges(build: Build) {
  build.config.useFrenzyCharges = true;
  build.config.frenzyCharges = 5;
}

function enableTrinity(build: Build) {
  build.skills[1]!.enabled = true;
  build.config.rawInputs!.configResonanceCount = 300;
}

function rotationStats(build: Build) {
  const { offence, defence } = calculateBuild(build);
  return { totalDps: offence.totalDps, speed: offence.speed, movementSpeedPct: defence.movementSpeedPct };
}

describe('PoE 2 1.0 #FB-77 Spiral Volley rotation', () => {
  it('gains DPS at each step from the second Life Flask to full Trinity resonance', () => {
    const build = rotation();
    delete build.equipped.Belt;
    expect(resolveActiveFlaskSlots(build).activeFlasks.map(({ slot }) => slot)).toEqual(['Flask 1']);
    const baseline = rotationStats(build);
    expect(baseline.totalDps).toBeGreaterThan(0);
    const withoutRune = structuredClone(build);
    withoutRune.items.Gloves!.runes = [];
    expect(baseline.totalDps).toBeGreaterThan(rotationStats(withoutRune).totalDps);

    build.equipped.Belt = 'Belt';
    expect(resolveActiveFlaskSlots(build).activeFlasks.map(({ slot }) => slot)).toEqual(['Flask 1', 'Flask 2']);
    const twoFlasks = rotationStats(build);
    expect(twoFlasks.totalDps).toBeGreaterThan(baseline.totalDps);
    expect(twoFlasks.speed).toBe(baseline.speed);

    build.activeFlaskSlots!['Charm 1'] = true;
    const onslaught = rotationStats(build);
    expect(onslaught.totalDps).toBeGreaterThan(twoFlasks.totalDps);
    expect(onslaught.speed).toBeGreaterThan(twoFlasks.speed);
    expect(onslaught.movementSpeedPct - twoFlasks.movementSpeedPct).toBe(10);

    enableParry(build);
    const { auraEnemyDb } = runCalcSetup(build);
    expect(auraEnemyDb.more('DamageTaken', ModFlag.Attack)).toBe(1.5);
    expect(auraEnemyDb.flag('CannotEvade')).toBe(true);
    const parried = rotationStats(build);
    expect(parried.totalDps).toBeGreaterThan(onslaught.totalDps);

    enableCharges(build);
    expect(runCalcSetup(build).db.getEvalContext().stats.FrenzyCharges).toBe(5);
    const charged = rotationStats(build);
    expect(charged.totalDps).toBeGreaterThan(parried.totalDps);

    enableTrinity(build);
    const fullResonance = rotationStats(build);
    expect(fullResonance.totalDps).toBeGreaterThan(charged.totalDps);
    expect(fullResonance.speed).toBeGreaterThan(charged.speed);
  });

  it.each([
    ['zh-CN', '腰际之门', '攫命', '落刃时刻', '具有 2 个咒符栏', '生命和魔力药剂可装备于任意药剂栏位内',
      '弓类攻击尽量消耗最大生命药剂充能的 10%，附加相当于药剂生命回复量 5% 的物理伤害',
      '当你受到减速影响时使用', '效果期间获得猛攻'],
    ['zh-TW', '腰際之門', '攫命', '落刃時刻', '具有 2 個護符欄位', '生命和魔力藥劑可以裝備在任一藥劑欄位',
      '若充能足夠，弓攻擊消耗生命藥劑充能上限的 10%，附加等同於該藥劑生命回復量 5% 的物理傷害',
      '當你受到減速影響時使用', '效果期間獲得猛攻'],
  ])('preserves full-rotation DPS and speed for %s item imports', (
    _locale, belt, quiver, charm, charmSlots, flaskSlots, bowDamage, charmTrigger, onslaught,
  ) => {
    const build = rotation();
    build.activeFlaskSlots!['Charm 1'] = true;
    enableParry(build);
    enableCharges(build);
    enableTrinity(build);
    const english = rotationStats(build);
    equip(build, 'Belt', belt, 'Heavy Belt', { implicits: [charmSlots], explicits: [flaskSlots] });
    equip(build, 'Weapon 2', quiver, 'Sacral Quiver', { explicits: [bowDamage] });
    equip(build, 'Charm 1', charm, 'Silver Charm', { implicits: [charmTrigger], explicits: [onslaught] });
    expect(rotationStats(build)).toEqual(english);
  });

  it.each(['击败时回复 2% 生命', '擊敗時回復 2% 生命'])('keeps the maximum-pool wording on active flask lines: %s', line => {
    const build = createEmptyBuild('poe2');
    equip(build, 'Flask 1', 'Fixture Flask', 'Ultimate Life Flask', {
      explicits: [`{crafted}${line}`],
    });
    build.activeFlaskSlots = { 'Flask 1': true };
    expect(evaluateActiveFlasks(build).modLines).toContain('Recover 2% of maximum Life on Kill');
  });
});
