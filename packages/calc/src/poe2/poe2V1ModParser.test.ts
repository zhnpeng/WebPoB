import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag } from '@webpob/core';
import { createSamplePoe2Build, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';

const parse = (line: string) => parseModLine(line, 'Synthetic 1.0 modifier', { game: 'poe2' });
const damageTypes = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;

beforeAll(() => registerGemsData('poe2', { game: 'poe2', count: 3, gems: [
  { id: 'v1_attack', en: 'Synthetic Attack', cat: 'active', color: 'red', tags: ['attack', 'melee'],
    stypes: ['Attack', 'Melee'], am: 100 },
  { id: 'v1_spell', en: 'Synthetic Spell', cat: 'active', color: 'blue', tags: ['spell', 'fire'],
    stypes: ['Spell', 'Damage', 'Hit'], ct: 1, bd: { Fire: [100, 100] } },
  { id: 'poe2_skeletalwarrior', en: 'Skeletal Warrior', cat: 'active', color: 'red', tags: ['minion'],
    stypes: ['Minion', 'Persistent'], sr: 30, mb: { pMin: 100, pMax: 100, aps: 1, cc: 0, cm: 200 } },
] }));

function buildFor(gemId = 'v1_attack', customMods = '') {
  const build = createSamplePoe2Build();
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
  build.items = { weapon: { id: 'weapon', name: 'Synthetic Mace', baseName: 'Mace', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 } } };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.activeWeaponSet = 1;
  build.skills = [{ id: 'main', label: 'Synthetic Main', enabled: true,
    gems: [{ instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyLevel: 1, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, shockValue: 0, customMods, rawInputs: {} };
  return build;
}

describe('PoE 2 1.0 attack damage from maximum Life (#2639)', () => {
  it.each(damageTypes)('parses and evaluates both %s damage endpoints', type => {
    const mods = parse(`ATTACKS HAVE ADDED ${type.toUpperCase()} DAMAGE EQUAL TO 3% OF MAXIMUM LIFE`);
    expect(mods).toEqual(['Min', 'Max'].map(end => expect.objectContaining({
      name: `${type}${end}`, type: 'BASE', value: 1, flags: ModFlag.Attack,
      tags: [{ type: 'PercentStat', stat: 'Life', percent: 3 }],
    })));
    const db = new ModDB();
    db.addMods(mods);
    db.setStat('Life', 1001);
    expect(db.sum('BASE', `${type}Min`, ModFlag.Attack)).toBe(31);
    expect(db.sum('BASE', `${type}Max`, ModFlag.Attack)).toBe(31);
    expect(db.sum('BASE', `${type}Min`, ModFlag.Spell)).toBe(0);
  });

  it.each(damageTypes)('adds %s damage from final maximum Life in calculateBuild', type => {
    const build = buildFor('v1_attack', '+1000 to maximum Life\n50% increased maximum Life');
    const baseline = calculateBuild(build);
    build.config.customMods += `\nAttacks have Added ${type} Damage equal to 3% of maximum Life`;
    const result = calculateBuild(build);
    const expected = Math.ceil(result.defence.life * .03);
    expect(result.offence.damageByType[type].min - baseline.offence.damageByType[type].min).toBeCloseTo(expected, 4);
    expect(result.offence.damageByType[type].max - baseline.offence.damageByType[type].max).toBeCloseTo(expected, 4);
  });

  it('does not add attack damage to spells or accept an unknown damage type', () => {
    const build = buildFor('v1_spell');
    const baseline = calculateBuild(build).offence;
    build.config.customMods = 'Attacks have added Chaos damage equal to 3% of maximum Life';
    expect(calculateBuild(build).offence).toEqual(baseline);
    expect(parse('Attacks have added Elemental damage equal to 3% of maximum Life')).toEqual([]);
  });
});

describe('PoE 2 1.0 ailment magnitude (#2638)', () => {
  it.each(['increased', 'reduced'])('expands %s elemental magnitude without poison or bleed scaling', direction => {
    const value = direction === 'reduced' ? -21 : 21;
    const mods = parse(`21% ${direction} Magnitude of Elemental Ailments you inflict`);
    expect(mods).toEqual([
      expect.objectContaining({ name: 'AilmentMagnitude', value, keywordFlags: KeywordFlag.Ignite }),
      expect.objectContaining({ name: 'EnemyShockMagnitude', value, keywordFlags: 0 }),
      expect.objectContaining({ name: 'EnemyChillMagnitude', value, keywordFlags: 0 }),
    ]);
    const db = new ModDB(); db.addMods(mods);
    expect(db.sum('INC', 'AilmentMagnitude', 0, KeywordFlag.Poison)).toBe(0);
    expect(db.sum('INC', 'AilmentMagnitude', 0, KeywordFlag.Bleed)).toBe(0);
  });

  it.each(['increased', 'reduced'])('requires both spell and ignite keywords for %s spell elemental magnitude', direction => {
    const value = direction === 'reduced' ? -21 : 21;
    const mods = parse(`21% ${direction} Magnitude of Elemental Ailments you inflict with Spells`);
    const db = new ModDB(); db.addMods(mods);
    expect(mods).toHaveLength(3);
    expect(db.sum('INC', 'AilmentMagnitude', ModFlag.Spell, KeywordFlag.Spell | KeywordFlag.Ignite)).toBe(value);
    expect(db.sum('INC', 'AilmentMagnitude', ModFlag.Attack, KeywordFlag.Attack | KeywordFlag.Ignite)).toBe(0);
    expect(db.sum('INC', 'AilmentMagnitude', ModFlag.Spell, KeywordFlag.Spell | KeywordFlag.Poison)).toBe(0);
    expect(db.sum('INC', 'EnemyShockMagnitude', ModFlag.Spell, KeywordFlag.Spell)).toBe(value);
    expect(db.sum('INC', 'EnemyChillMagnitude', ModFlag.Attack, KeywordFlag.Attack)).toBe(0);
  });

  it.each(['', ' with Spells'])('scales spell ignite end to end%s', suffix => {
    const build = buildFor('v1_spell', '100% chance to Ignite');
    const baseline = calculateBuild(build).offence.igniteDps;
    expect(baseline).toBeGreaterThan(0);
    build.config.customMods += `\n21% increased Magnitude of Elemental Ailments you inflict${suffix}`;
    expect(calculateBuild(build).offence.igniteDps).toBeCloseTo(baseline * 1.21, 4);
  });

  it.each(['v1_spell', 'v1_attack'])('applies spell elemental shock magnitude only to spells: %s', gemId => {
    const build = buildFor(gemId);
    build.config.enemyShocked = true;
    build.config.shockValue = 20;
    const baseline = calculateBuild(build).offence.averageHit;
    expect(baseline).toBeGreaterThan(0);
    build.config.customMods = '21% increased Magnitude of Elemental Ailments you inflict with Spells';
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(
      baseline * (gemId === 'v1_spell' ? 1.24 / 1.2 : 1), 4,
    );
  });

  it('does not apply spell elemental magnitude to attack ignite', () => {
    const build = buildFor('v1_attack', 'Adds 100 to 100 Fire Damage to Attacks\n100% chance to Ignite');
    const baseline = calculateBuild(build).offence.igniteDps;
    expect(baseline).toBeGreaterThan(0);
    build.config.customMods += '\n21% increased Magnitude of Elemental Ailments you inflict with Spells';
    expect(calculateBuild(build).offence.igniteDps).toBe(baseline);
  });

  it.each(['increased', 'reduced'])('routes %s damaging ailment magnitude to minions', direction => {
    const value = direction === 'reduced' ? -40 : 40;
    expect(parse(`Minions have 40% ${direction} Magnitude of Damaging Ailments`)).toEqual([
      expect.objectContaining({ name: 'MinionAilmentMagnitude', type: 'INC', value,
        keywordFlags: KeywordFlag.Poison | KeywordFlag.Bleed | KeywordFlag.Ignite }),
    ]);
  });

  it('scales minion bleed without changing minion hits or player ailments', () => {
    const build = buildFor('poe2_skeletalwarrior', 'Minions have 100% chance to inflict Bleeding on Hit');
    const baseline = calculateBuild(build).offence;
    expect(baseline.bleedDps).toBeGreaterThan(0);
    build.config.customMods += '\nMinions have 40% increased Magnitude of Damaging Ailments';
    const result = calculateBuild(build).offence;
    expect(result.bleedDps).toBeCloseTo(baseline.bleedDps * 1.4, 4);
    expect(result.hitDps).toBe(baseline.hitDps);
    const player = buildFor('v1_spell', '100% chance to Ignite');
    const ignite = calculateBuild(player).offence.igniteDps;
    player.config.customMods += '\nMinions have 40% increased Magnitude of Damaging Ailments';
    expect(calculateBuild(player).offence.igniteDps).toBe(ignite);
  });
});

describe('PoE 2 1.0 equipment resistance multipliers (#2640)', () => {
  it.each(['Fire', 'Cold', 'Lightning', 'Chaos'])('uses the existing %s resistance item counter contract', element => {
    const db = new ModDB();
    const mods = parse(`+7% to Fire and Cold Resistances per Equipped Item with a ${element} Resistance Modifier`);
    expect(mods).toEqual(['Fire', 'Cold'].map(type => expect.objectContaining({
      name: `${type}Resist`, type: 'BASE', value: 7,
      tags: [{ type: 'Multiplier', var: `EquippedItemWith${element}Resist` }],
    })));
    db.addMods(mods);
    expect(db.sum('BASE', 'FireResist')).toBe(0);
    db.setMultiplier(`EquippedItemWith${element}Resist`, 2);
    expect(db.sum('BASE', 'FireResist')).toBe(14);
    expect(db.sum('BASE', 'ColdResist')).toBe(14);
  });

  it('supports signed single and all elemental resistances', () => {
    expect(parse('-5% to Chaos Resistance per Equipped Item with a Fire Resistance Modifier'))
      .toEqual([expect.objectContaining({ name: 'ChaosResist', value: -5 })]);
    expect(parse('+8% to all Elemental Resistances per Equipped Item with a Cold Resistance Modifier').map(mod => mod.name))
      .toEqual(['FireResist', 'ColdResist', 'LightningResist']);
  });

  it('populates EquippedItemWith<Type>Resist in setup and evaluates end-to-end without double counting', () => {
    const build = buildFor('v1_spell');
    build.items = {
      r1: { id: 'r1', name: 'Ring One', baseName: 'Topaz Ring', rarity: 'RARE', slotType: 'Ring 1', quality: 0, implicits: [], explicits: ['+30% to Lightning Resistance'] },
      r2: { id: 'r2', name: 'Ring Two', baseName: 'Topaz Ring', rarity: 'RARE', slotType: 'Ring 2', quality: 0, implicits: [], explicits: ['+30% to Lightning Resistance'] },
      b1: { id: 'b1', name: 'Estra Boots', baseName: 'Wrapped Sandals', rarity: 'UNIQUE', slotType: 'Boots', quality: 0, implicits: [], explicits: ['+7% to Fire and Cold Resistances per Equipped Item with a Lightning Resistance Modifier'] },
    };
    build.equipped = { 'Ring 1': 'r1', 'Ring 2': 'r2', Boots: 'b1' };
    const withoutBoots = calculateBuild({ ...build, equipped: { 'Ring 1': 'r1', 'Ring 2': 'r2' } });
    const withBoots = calculateBuild(build);
    expect(withBoots.defence.fireResist - withoutBoots.defence.fireResist).toBe(14);
    expect(withBoots.defence.coldResist - withoutBoots.defence.coldResist).toBe(14);
  });
});

describe('PoE 2 1.0 shield wording', () => {
  it.each(['Shield', 'Tower Shield', 'Crest Shield', 'Round Shield'])('preserves shield stat names for %s', shield => {
    for (const line of [
      '20% increased Defences from Equipped Shield',
      '20% increased Armour from Equipped Shield',
      '20% increased Armour, Evasion Rating and Energy Shield from Equipped Shield',
      '4% increased Attack Damage per 75 Item Armour and Evasion Rating on Equipped Shield',
      "Gain 40% Base Chance to Block from Equipped Shield instead of the Shield's value",
      '10% increased Attack Speed while holding a Shield',
      'Attack Skills deal 10% increased Damage with Hits and Ailments while holding a Shield',
      '10% increased Attack and Cast Speed while holding a Shield',
      '10% increased Physical Damage while holding a Shield',
      '10% increased Accuracy Rating while holding a Shield',
      '10% increased Movement Speed while holding a Shield',
      '10% increased Damage while wielding a Shield',
      '10% increased Block chance with Shields',
      '10% reduced Chance to Block with Shields',
    ]) {
      const baseline = parse(line);
      expect(baseline.length, line).toBeGreaterThan(0);
      expect(parse(line.replace(/(?<!Energy )Shield/g, shield)), line).toEqual(baseline);
    }
  });

  it('keeps shield conditions inactive without a shield and excludes Energy Shield text', () => {
    const db = new ModDB(); db.addMods(parse('10% increased Damage while wielding a Tower Shield'));
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition('UsingShield', true);
    expect(db.sum('INC', 'Damage')).toBe(10);
    expect(parse('10% increased Block chance with Energy Shields')).toEqual([]);
    expect(parse('20% increased Defences from Equipped Towering Shield')).toEqual([]);
  });
});

describe('PoE 2 1.0 Embrace the Darkness wording', () => {
  it('parses the base Darkness pool and level scaling without granting Nightguard absorption', () => {
    const db = new ModDB();
    db.addMods(parse('Base Maximum Darkness is 100.'));
    db.addMods(parse('+10 to Maximum Darkness per level.'));
    db.setMultiplier('Level', 90);
    expect(db.flag('PlayerHasNightguard')).toBe(false);
    expect(db.flag('DarknessAbsorbsDamage')).toBe(false);
    expect(db.sum('BASE', 'Darkness')).toBe(1000);
  });

  it.each(['Remove all Spirit', 'Removes all Spirit.'])('removes Spirit end to end: %s', line => {
    const build = buildFor('v1_attack', '+100 to Spirit');
    expect(calculateBuild(build).defence.spirit).toBeGreaterThan(0);
    build.config.customMods += `\n${line}`;
    expect(calculateBuild(build).defence.spirit).toBe(0);
    expect(parse(line)).toContainEqual(expect.objectContaining({ name: 'Spirit', type: 'OVERRIDE', value: 0 }));
  });
});
