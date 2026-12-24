import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Item } from '@webpob/core';
import { createEmptyBuild, getBaseItemStats } from '@webpob/data';
import { parseWatchersEyeEffectLine } from '../auraAndBuffRuntime.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

const talisman = 'Condemned Talisman';
const mace = 'Construct Hammer';
const crossbow = 'Sturdy Crossbow';
const parse = (line: string) => parseModLine(line, 'Test', { game: 'poe2' });

function equipped(baseName: string, skill: string, ...explicits: string[]) {
  const item: Item = {
    id: 'weapon', name: 'Test', baseName, slotType: 'Weapon 1', rarity: 'UNIQUE', quality: 0,
    implicits: [], explicits, localStatsPrecomputed: false, weaponStats: getBaseItemStats(baseName, 0, 'poe2')!.weapon,
  };
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Warrior';
  b.items = { weapon: item };
  b.equipped = { 'Weapon 1': item.id };
  b.tree = { ...b.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  b.skills = [{ id: skill, label: skill, enabled: true, includeInFullDps: true,
    gems: [{ gemId: 'poe2_' + skill, instanceId: skill, level: 14, quality: 0, enabled: true }] }];
  b.mainSkillGroupId = skill;
  b.config = { ...b.config, enemyArmour: 0, enemyEvasion: 0, enemyIsBoss: 'None', enemyShocked: false,
    enemyChilled: false, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    rawInputs: {}, customMods: '' };
  return b;
}

describe("Zalatl's Ire", () => {
  const conversion = '100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage';
  const added = ['Adds 20 to 20 Fire Damage', 'Adds 20 to 20 Cold Damage', 'Adds 10 to 10 Chaos Damage'];
  const freeze = 'Your Skills treat Electrocuted targets as though also Frozen';
  const consume = 'Can Consume Electrocution from targets as though it was Freeze';

  it.each(['stormhunt', 'lunarassault', 'wolfcrossslash', 'wolfshred', 'wolfpounce', 'wolfarctichowl', 'icefragments'])(
    'converts the entire hit after innate conversion for %s', skill => {
      const before = calculateBuild(equipped(talisman, skill, ...added)).offence.damageByType;
      const after = calculateBuild(equipped(talisman, skill, ...added, conversion)).offence.damageByType;
      expect(before.Cold.average).toBeGreaterThan(0);
      expect(after.Lightning.average).toBeCloseTo(Object.values(before).reduce((sum, hit) => sum + hit.average, 0), 1);
      for (const type of ['Physical', 'Cold', 'Fire', 'Chaos'] as const) expect(after[type].average).toBe(0);
    });

  it.each(['moltencrash', 'fireball'])('leaves %s untouched', skill => {
    const before = calculateBuild(equipped(talisman, skill, ...added)).offence.damageByType;
    expect(before.Fire.average).toBeGreaterThan(0);
    expect(calculateBuild(equipped(talisman, skill, ...added, conversion)).offence.damageByType).toEqual(before);
  });

  it.each(['Fire', 'Cold', 'Lightning', 'Chaos'])('excludes self-conversion to %s and avoids overlapping scopes', target => {
    const db = new ModDB();
    db.addMods(parse(conversion.replace('Lightning', target).replace('100%', '30%')));
    db.setEvalContext({ ...db.getEvalContext(), skillId: 'poe2_stormhunt', skillTypes: { Wolf: true } });
    for (const from of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos']) {
      expect(db.sum('BASE', from + 'DamageConvertTo' + target)).toBe(from === target ? 0 : 30);
    }
  });

  it('grants Stormhunt, scales weapon Lightning and speed locally, and applies Mark and Electrocution mods', () => {
    const b = equipped(talisman, 'stormhunt', 'Grants Skill: Level 14 Stormhunt', '15% increased Effect of your Mark Skills',
      'Adds 4 to 1024 Lightning Damage', '15% increased Attack Speed',
      'Lightning damage from Hits Contributes to Electrocution Buildup', freeze, consume);
    expect(discoverGrantedSkills(b)).toMatchObject([{ level: 14, gem: { id: 'poe2_stormhunt' } }]);
    expect(resolveItemEffectiveStats(b.items.weapon!, 'poe2').weaponStats).toMatchObject({
      elementalDamage: { Lightning: [4, 1024] }, attacksPerSecond: 1.32,
    });
    const { db } = runCalcSetup(b);
    expect(db.sum('INC', 'MarkEffect')).toBe(15);
    expect(db.flag('LightningDamageContributesToElectrocution')).toBe(true);
    expect(db.flag('TreatElectrocutedAsFrozen')).toBe(true);
    expect(db.flag('CanConsumeElectrocutionAsFreeze')).toBe(true);
  });

  it('supports the Cultivated alternate ailment, Perfect Timing and unconditional gain', () => {
    const b = equipped(talisman, 'wolfcrossslash',
      'Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance',
      'Skills have a 50% longer Perfect Timing window', 'Gain 25% of Damage as Extra Lightning Damage');
    const { db } = runCalcSetup(b);
    expect(db.flag('LightningCanFreeze', ModFlag.Hit)).toBe(true);
    expect(db.flag('LightningCannotShock', ModFlag.Hit)).toBe(true);
    expect(db.sum('INC', 'PerfectTimingWindow')).toBe(50);
    const hit = calculateBuild(b).offence.damageByType;
    expect(hit.Lightning.average).toBeCloseTo(hit.Physical.average * 0.25, 1);
  });

  it.each([
    [true, false, true, true],
    [false, false, true, false],
    [true, false, false, false],
    [false, true, false, true],
    [true, true, true, true],
  ])('evaluates Frozen gain and penetration with Electrocuted=%s, Frozen=%s, treatment=%s',
    (electrocuted, frozen, treatment, active) => {
      const b = equipped(talisman, 'lunarassault', consume, ...(treatment ? [freeze] : []),
        'Gain 50% of Damage as Extra Lightning Damage against Frozen targets',
        'Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies');
      b.config.rawInputs = { conditionEnemyFrozen: frozen, conditionEnemyElectrocuted: electrocuted };
      b.config.enemyColdResist = 70;
      const { db, auraEnemyDb } = runCalcSetup(b);
      expect(db.getEvalContext().conditions.EnemyFrozen).toBe(active);
      expect(auraEnemyDb.getEvalContext().conditions.Frozen).toBe(active);
      expect(db.sum('BASE', 'DamageGainAsLightning')).toBe(active ? 50 : 0);
      const hit = calculateBuild(b).offence.damageByType;
      expect(hit.Lightning.average > 0).toBe(active);
      b.config.enemyColdResist = 0;
      const unresisted = calculateBuild(b).offence.damageByType.Cold.average;
      expect(hit.Cold.average).toBeCloseTo(unresisted * (active ? 0.8 : 0.3), 1);
    });

  it.each([
    [100, false, false, 50],
    [100, true, false, 20],
    [100, true, true, 11],
    [100, false, true, 50],
    [25, false, true, 50],
    [25, true, false, 20],
    [25, true, true, 11],
    [0, true, false, 50],
  ] as const)('gates %i%% generic Exposure on Config toggle=%s and Potent=%s', (chance, toggle, potent, resist) => {
    const b = equipped(talisman, 'fireball', chance + '% chance to inflict Exposure on Hit');
    if (potent) b.skills[0]!.gems.push({
      gemId: 'poe2_potentexposuresupport', instanceId: 'potent', level: 1, enabled: true, quality: 0,
    });
    b.config.enemyFireExposure = toggle;
    b.config.enemyFireResist = 50;
    const { db, auraEnemyDb } = runCalcSetup(b);
    for (const el of ['Fire', 'Cold', 'Lightning']) {
      expect(db.sum('BASE', el + 'ExposureChance')).toBe(chance);
      expect(db.getEvalContext().conditions[`CanApply${el}Exposure`]).toBe(chance > 0);
      const applied = chance > 0 && toggle && el === 'Fire';
      expect(auraEnemyDb.sum('BASE', el + 'Exposure')).toBe(applied ? 30 : 0);
    }
    expect(calculateBuild(b).offence.offenceSummary?.dominantEnemyResistPct).toBe(resist);
  });
});

describe('Goldshaper', () => {
  const attack = 'playerdefault1hmace';
  it('adds global Armour and Fire Resistance and scales local mace damage', () => {
    const before = calculateBuild(equipped(mace, attack)).defence;
    const b = equipped(mace, attack, '+300 to Armour', '138% increased Physical Damage', '+35% to Fire Resistance');
    const local = resolveItemEffectiveStats(b.items.weapon!, 'poe2');
    expect(local.weaponStats).toMatchObject({ physicalMin: 88, physicalMax: 107 });
    expect(local.globalExplicits).toContain('+300 to Armour');
    const { defence } = calculateBuild(b);
    expect(defence.armour - before.armour).toBe(300);
    expect(defence.fireResist - before.fireResist).toBe(35);
    b.config.customMods = '50% increased Armour';
    expect(calculateBuild(b).defence.armour).toBe(450);
  });

  it('gains both types of extra damage only for attacks', () => {
    const mods = ['Attacks Gain 15% of Damage as Extra Physical Damage', 'Attacks Gain 15% of Damage as Extra Fire Damage'];
    const before = calculateBuild(equipped(mace, attack)).offence;
    const after = calculateBuild(equipped(mace, attack, ...mods)).offence;
    expect(after.damageByType.Physical.average).toBeCloseTo(before.damageByType.Physical.average * 1.15, 1);
    expect(after.damageByType.Fire.average).toBeCloseTo(before.damageByType.Physical.average * 0.15, 1);
    expect(after.totalDps).toBeCloseTo(before.totalDps * 1.3, 1);
    expect(calculateBuild(equipped(mace, 'fireball', ...mods)).offence.totalDps)
      .toBe(calculateBuild(equipped(mace, 'fireball')).offence.totalDps);
  });

  it('keeps Ignite, stun buildup, Molten Gold and Jagged Ground separate', () => {
    const { db } = runCalcSetup(equipped(mace, attack, 'You are Unaffected by Ignite', 'Causes 45% increased Stun Buildup',
      'Inflicts Molten Gold on Hit if you have Heavy Stunned a target in the past 10 seconds',
      '25% chance for Slam Skills to create Jagged Ground'));
    expect(db.flag('UnaffectedByIgnite')).toBe(true);
    expect(db.flag('IgniteImmune')).toBe(false);
    expect(db.sum('INC', 'StunBuildup')).toBe(45);
    expect(db.flag('InflictMoltenGoldOnHitAfterHeavyStun')).toBe(true);
    expect(db.sum('BASE', 'SlamJaggedGroundChance')).toBe(25);
  });

  it('preserves zero Chill and Bleed effect when prefixed with You are', () => {
    expect(parse('You are Unaffected by Bleeding')).toMatchObject([
      { name: 'UnaffectedByBleeding', type: 'FLAG', value: true },
      { name: 'SelfBleedEffect', type: 'MORE', value: -100 },
    ]);
    expect(parse('You are Unaffected by Chill')).toContainEqual(
      expect.objectContaining({ name: 'SelfChillEffect', type: 'MORE', value: -100 }));
  });

  it.each(['Ignite', 'Shock', 'Chill', 'Elemental Ailments', 'Corrupted Blood'])(
    'recognizes both Unaffected by %s wordings', ailment => {
      const flag = { name: 'UnaffectedBy' + ailment.replaceAll(' ', ''), type: 'FLAG', value: true };
      for (const prefix of ['', 'You are ']) {
        const line = prefix + 'Unaffected by ' + ailment;
        expect(parse(line)).toContainEqual(expect.objectContaining(flag));
        expect(parseWatchersEyeEffectLine(line, 'Test')).toContainEqual(expect.objectContaining(flag));
      }
    });
});

describe('Gatecrasher', () => {
  it('grants scalable, capped Block without a shield', () => {
    expect(calculateBuild(equipped(crossbow, 'kineticoverload')).defence.blockChance).toBe(0);
    const b = equipped(crossbow, 'kineticoverload', '+25% to Block chance');
    expect(calculateBuild(b).defence.blockChance).toBe(25);
    b.config.customMods = '60% increased Block chance';
    expect(calculateBuild(b).defence.blockChance).toBe(40);
    b.config.customMods = '120% increased Block chance';
    expect(calculateBuild(b).defence.blockChance).toBe(50);
  });

  it('grants Kinetic Overload, local physical damage and reload speed, extra ammunition and physical shock', () => {
    const b = equipped(crossbow, 'kineticoverload', 'Grants Skill: Level 4 Kinetic Overload',
      'Adds 1 to 47 Physical Damage', '11% increased Reload speed', 'Loads an additional bolt',
      'Physical Damage from Hits also Contributes to Shock Chance');
    expect(discoverGrantedSkills(b)).toMatchObject([{ level: 4, gem: { id: 'poe2_kineticoverload' } }]);
    const local = resolveItemEffectiveStats(b.items.weapon!, 'poe2');
    expect(local.weaponStats).toMatchObject({ physicalMin: 12, physicalMax: 72, reloadTime: 0.68 });
    const { db } = runCalcSetup(b);
    expect(db.sum('BASE', 'CrossbowBoltCount')).toBe(1);
    expect(db.flag('PhysicalDamageCanShock')).toBe(true);
  });
});
