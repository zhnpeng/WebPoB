import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type EquipmentSlotId, type Item } from '@webpob/core';
import { createEmptyBuild, registerGemsData, registerTreeData } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';

const nonChaosTypes = ['Physical', 'Lightning', 'Cold', 'Fire'] as const;

beforeAll(() => {
  registerGemsData('poe2', JSON.parse(readFileSync(
    new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
  )));
  registerTreeData({ game: 'poe2', version: '1_0', classStartNodeIds: {}, nodes: {} });
});

function fixture(gemId = 'poe2_spark'): Build {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  build.skills = [{ id: 'main', label: 'Main skill', enabled: true,
    gems: [{ instanceId: 'main-gem', gemId, level: 1, quality: 0, enabled: true }] }];
  build.mainSkillGroupId = 'main';
  Object.assign(build.config, {
    enemyLevel: 1, enemyIsBoss: 'None', enemyArmour: 0, enemyShocked: false,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
  });
  build.config.rawInputs = { enemyPhysicalDamage: 100, enemyCritChance: 100, enemyCritDamage: 100 };
  return build;
}

function equip(build: Build, slot: EquipmentSlotId, baseName: string, options: Partial<Item> = {}): Item {
  const item: Item = { id: slot, name: baseName, baseName, slotType: slot, rarity: 'RARE',
    quality: 0, implicits: [], explicits: [], ...options };
  build.items[item.id] = item;
  build.equipped[slot] = item.id;
  return item;
}

function attackBuild(): Build {
  const build = fixture('poe2_playerdefault1hmace');
  equip(build, 'Weapon 1', 'Fixture Mace', {
    localStatsPrecomputed: true,
    weaponStats: {
      weaponType: 'Mace', twoHanded: false, attacksPerSecond: 1, critChance: 0, physicalMin: 100, physicalMax: 100,
      elementalDamage: { Fire: [20, 20], Cold: [30, 30], Lightning: [40, 40] },
    },
  });
  return build;
}

describe('PoE 2 1.0 Round 1 calculation regressions', () => {
  it.each([
    '100% of Non-Chaos Damage Converted to Chaos Damage',
    '100% of Non-Chaos Attack Damage Converted to Chaos Damage',
    'All Attack Damage Converted to Chaos Damage',
  ])('converts all four source damage types into Chaos with %s', line => {
    const build = attackBuild();
    const baseline = calculateBuild(build).offence.damageByType;
    for (const type of nonChaosTypes) expect(baseline[type].average).toBeGreaterThan(0);
    expect(baseline.Chaos.average).toBe(0);

    build.config.customMods = line;
    const converted = calculateBuild(build).offence.damageByType;
    for (const type of nonChaosTypes) expect(converted[type].average).toBe(0);
    expect(converted.Chaos.average).toBeCloseTo(nonChaosTypes.reduce((sum, type) => sum + baseline[type].average, 0));

    const spell = fixture();
    const baselineSpell = calculateBuild(spell).offence.damageByType;
    spell.config.customMods = line;
    const convertedSpell = calculateBuild(spell).offence.damageByType;
    if (line.includes('Attack')) {
      expect(convertedSpell).toEqual(baselineSpell);
    } else {
      expect(convertedSpell.Lightning.average).toBe(0);
      expect(convertedSpell.Chaos.average).toBeCloseTo(baselineSpell.Lightning.average);
    }
  });

  it('applies flat and increased elemental ailment chance to Ignite', () => {
    const build = attackBuild();
    const baseline = calculateBuild(build).offence.igniteDps;
    build.config.customMods = '+12% chance to inflict Elemental Ailments';
    const flat = calculateBuild(build).offence.igniteDps;
    expect(flat).toBeGreaterThan(baseline);
    build.config.customMods += '\n40% increased chance to inflict Elemental Ailments';
    expect(calculateBuild(build).offence.igniteDps).toBeGreaterThan(flat);
  });

  it('regenerates Mana based on final maximum Life', () => {
    const build = fixture();
    build.config.customMods = '+1000 to maximum Life';
    const baseline = calculateBuild(build).defence;
    build.config.customMods += '\nRegenerate Mana per second equal to 2% of maximum Life';
    const result = calculateBuild(build).defence;
    expect(result.life).toBe(baseline.life);
    expect(result.manaRegen - baseline.manaRegen).toBeCloseTo(Math.ceil(result.life * 0.02));
    build.config.customMods += '\n+500 to maximum Life';
    const increasedLife = calculateBuild(build).defence;
    expect(increasedLife.life).toBeGreaterThan(result.life);
    expect(increasedLife.manaRegen - baseline.manaRegen).toBeCloseTo(Math.ceil(increasedLife.life * 0.02));
  });

  it.each(['Armour', 'Item Armour'])('scales Physical Thorns from local Body Armour %s', armour => {
    const build = attackBuild();
    equip(build, 'Body Armour', 'Fixture Body Armour', { armourStats: { armour: 300 } });
    equip(build, 'Helmet', 'Fixture Helmet', { armourStats: { armour: 100 } });
    build.config.customMods = `100% increased Armour\nGain Physical Thorns damage equal to 10% of ${armour} on Equipped Body Armour`;

    const result = calculateBuild(build);
    expect(result.defence.armour).toBe(800);
    expect(result.offence).toMatchObject({ thornsPhysicalMin: 30, thornsPhysicalMax: 30 });
    delete build.equipped['Body Armour'];
    expect(calculateBuild(build).offence.thornsPhysicalMin ?? 0).toBe(0);
  });

  it.each(['poe2_playerdefault1hmace', 'poe2_spark'])('grants Onslaught from an active Silver Charm to %s', gemId => {
    const build = gemId === 'poe2_spark' ? fixture() : attackBuild();
    equip(build, 'Belt', 'Heavy Belt', { implicits: ['Has 2 Charm Slots'] });
    const charm = equip(build, 'Charm 2', 'Silver Charm', {
      name: 'The Fall of the Axe', rarity: 'UNIQUE', explicits: ['Grants Onslaught during effect'],
    });
    build.config.rawInputs!.buffOnslaught = false;
    build.activeFlaskSlots = { 'Charm 2': false };
    const inactive = calculateBuild(build);
    build.activeFlaskSlots['Charm 2'] = true;
    const active = calculateBuild(build);
    expect(inactive.defence.movementSpeedPct).toBe(100);
    expect(active.defence.movementSpeedPct).toBe(110);
    expect(Math.abs(active.offence.speed - inactive.offence.speed * 1.2)).toBeLessThan(0.02);
    const { db } = runCalcSetup(build);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(20);
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(20);
    expect(parseModLine(charm.explicits[0]!, charm.name, { game: 'poe2' })).toEqual([
      expect.objectContaining({ name: 'Condition:Onslaught', type: 'FLAG', value: true }),
    ]);
  });

  it.each(['Hits', 'Strikes'])('gives The Brass Dome the same critical %s protection with or without "You"', critical => {
    const build = fixture();
    const dome = equip(build, 'Body Armour', 'Champion Cuirass', { name: 'The Brass Dome', rarity: 'UNIQUE' });
    const unprotected = calculateBuild(build).defence;
    dome.explicits = ['Take no Extra Damage from Critical Hits'];
    const primary = calculateBuild(build).defence;
    expect(primary.effectiveHitPool).toBeGreaterThan(unprotected.effectiveHitPool);
    dome.explicits = [`You take no Extra Damage from Critical ${critical}`];
    expect(calculateBuild(build).defence).toEqual(primary);
  });

  it('gives Atziri’s Rule the same extra Physical damage for both Life-cost spell wordings', () => {
    const build = fixture();
    const staff = equip(build, 'Weapon 1', 'Reflecting Staff', { name: "Atziri's Rule", rarity: 'UNIQUE' });
    build.config.customMods = 'Skill Mana Costs Converted to Life Costs';
    const baseline = calculateBuild(build).offence;
    expect(baseline.lifeCost).toBeGreaterThan(0);
    expect(baseline.damageByType.Physical.average).toBe(0);

    staff.explicits = ['Spells which cost Life Gain 100% of Damage as Extra Physical Damage'];
    const primary = calculateBuild(build).offence;
    expect(primary.damageByType.Physical.average).toBeCloseTo(baseline.damageByType.Lightning.average);
    staff.explicits = ['Spells that Cost Life Gain 100% of Damage as Extra Physical Damage'];
    expect(calculateBuild(build).offence).toEqual(primary);
    build.config.customMods = '';
    expect(calculateBuild(build).offence.damageByType.Physical.average).toBe(0);
  });

  it('gives Maligaro’s Virtuosity the same no-reroll flag for Critical Hit and Critical Strike wording', () => {
    const build = attackBuild();
    const gloves = equip(build, 'Gloves', 'Fine Bracers', {
      name: "Maligaro's Virtuosity", rarity: 'UNIQUE', explicits: ['Your Critical Hit Chance cannot be Rerolled'],
    });
    expect(runCalcSetup(build).db.flag('CritChanceCannotBeRerolled')).toBe(true);
    const primary = calculateBuild(build).offence;
    gloves.explicits = ['Your Critical Strike Chance cannot be Rerolled'];
    expect(runCalcSetup(build).db.flag('CritChanceCannotBeRerolled')).toBe(true);
    expect(calculateBuild(build).offence).toEqual(primary);
  });
});
