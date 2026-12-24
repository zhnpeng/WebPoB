import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, registerGemsData, registerTreeData } from '@webpob/data';
import { resolveActiveTreeReachability, resolveEntwinedRealitiesRadiusPx } from '../alternateClassStart.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluateSpiritReservations } from './spiritReservation.js';

const parse = (...lines: string[]) => parseModLines(lines, 'Test', { game: 'poe2' });
function node(id: number, en: string, props: Partial<PassiveNode> = {}): PassiveNode {
  return { id, name: { en, zh: en }, x: 0, y: 0, kind: 'small', stats: [], adjacent: [], ...props };
}

function item(line: string): Item {
  return { id: 'test', name: 'Test', baseName: 'Amulet', slotType: 'Amulet', rarity: 'RARE',
    quality: 0, implicits: [], explicits: [line] };
}

const grant = (label: string) =>
  `Non-Keystone Passive Skills in ${label} Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree`;

describe('Entwined Realities in 1.0.1', () => {
  const tree: PassiveTreeData = {
    game: 'poe2', version: '1_0', classStartNodeIds: { Druid: 1 },
    nodes: {
      1: node(1, 'Druid', { kind: 'start', adjacent: [2, 32905] }),
      2: node(2, 'Center', { kind: 'keystone' }),
      3: node(3, 'Beyond Medium', { x: 1100 }),
      4: node(4, 'Edge', { kind: 'notable', x: 1260 }),
      5: node(5, 'Outside', { x: 1261 }),
      6: node(6, 'Other keystone', { kind: 'keystone', x: 500 }),
      32905: node(32905, 'Entwined Realities', { kind: 'notable', ascendancyId: 'Oracle', stats: [grant('Medium')] }),
    },
  };

  it('corrects the stale Medium export and includes the Very Large boundary', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Druid';
    build.ascendancyId = 'Oracle';
    build.tree.allocatedNodeIds = [1, 2, 3, 4, 5, 6, 32905];
    expect(resolveActiveTreeReachability(build, tree).reachable).toEqual(new Set([1, 2, 3, 4, 32905]));
    expect(resolveEntwinedRealitiesRadiusPx(build, { ...tree, version: '0_5' }, new Set([32905]))).toBe(1380);
  });

  it.each([['Small', 840], ['Medium', 966], ['large', 1092], ['Very Large', 1260], ['Massive', 1260]] as const)(
    'respects explicit %s grants outside the Oracle notable', (label, radius) => {
      const build = createEmptyBuild('poe2');
      build.classId = 'Druid';
      build.tree.allocatedNodeIds = [1, 2, 3, 4, 5];
      build.items.test = item(grant(label));
      build.equipped.Amulet = 'test';
      const { reachable } = resolveActiveTreeReachability(build, tree);
      expect(resolveEntwinedRealitiesRadiusPx(build, tree, reachable)).toBe(radius);
      expect(reachable.has(3)).toBe(radius >= 1100);
      expect(reachable.has(5)).toBe(false);
    },
  );
});

const wardLine = (base: string) => `Chosen Skill has 100% increased Runic Ward Cost Efficiency and no ${base}Reservation`;
const forge = "Target: Cadigan's Forge";
const tree: PassiveTreeData = {
  game: 'poe2', version: '1_0_patch101', classStartNodeIds: { Shadow: 1, Warrior: 1 },
  nodes: {
    1: node(1, 'Start', { kind: 'start', adjacent: [2, 15622, 30115, 1053] }),
    2: node(2, 'Small', { stats: ['10% increased Armour'] }),
    1053: node(1053, "Prospero's Blade", { kind: 'notable', ascendancyId: 'Assassin' }),
    30115: node(30115, 'Hulking Form', { kind: 'notable', ascendancyId: 'Titan',
      stats: ['50% increased effect of Small Passive Skills'] }),
    15622: node(15622, forge, { kind: 'notable', ascendancyId: 'Infiltrator', stats: [wardLine('')],
      variantEffects: [
        { id: 53147, name: { en: forge, zh: forge }, stats: [wardLine('base '), 'Grants Skill: Leylines'] },
        { id: 51605, name: { en: forge, zh: forge }, stats: [wardLine(''), 'Grants Skill: Remnants of Kalguur'] },
      ] }),
  },
};

beforeAll(() => {
  registerTreeData(tree);
  registerGemsData('poe2', { game: 'poe2', count: 3, gems: [
    { id: 'test_ley', en: 'Leylines', cat: 'active', color: 'white', tags: ['persistent'], sr: 30,
      stypes: ['HasReservation', 'Persistent', 'Buff'], sdata: { spiritReservationPercent: 5 } },
    { id: 'test_remnant', en: 'Remnants of Kalguur', cat: 'active', color: 'white', tags: ['persistent'], sr: 30,
      stypes: ['HasReservation', 'Persistent', 'Buff'] },
    { id: 'test_support', en: 'Test Support', cat: 'support', color: 'blue', tags: ['support'], sr: 10,
      reqTypes: ['Persistent'] },
  ] });
});

function fixture(ascendancy: string, ...ids: number[]) {
  const build = createEmptyBuild('poe2');
  build.ascendancyId = ascendancy;
  build.classId = ascendancy === 'Titan' ? 'Warrior' : 'Shadow';
  build.tree.treeVersion = tree.version;
  build.tree.allocatedNodeIds = [1, ...ids];
  build.skills = [];
  return build;
}

describe(forge, () => {
  it.each(['base ', ''])('gates both bonuses on ChosenSkill for no %sReservation', base => {
    const db = new ModDB();
    db.addMods(parse(`• ${wardLine(base)}`));
    expect(db.flag('SkillHasNoBaseReservation')).toBe(false);
    expect(db.sum('INC', 'RunicWardCostEfficiency')).toBe(0);
    db.setCondition('ChosenSkill', true);
    expect(db.flag('SkillHasNoBaseReservation')).toBe(true);
    expect(db.sum('INC', 'RunicWardCostEfficiency')).toBe(100);
  });

  it('waives flat and percentage base costs only on the selected effect, retaining support and ExtraSpirit', () => {
    const build = fixture('Infiltrator', 15622);
    const gem = (gemId: string) => ({ gemId, instanceId: gemId, enabled: true, level: 20, quality: 0 });
    build.skills = [
      { id: 'ley', label: 'Leylines', enabled: true, gems: [gem('test_ley'), gem('test_support')] },
      { id: 'remnant', label: 'Remnants', enabled: true, gems: [gem('test_remnant')] },
    ];
    build.mainSkillGroupId = 'remnant';
    const costs = (extra = 0) => {
      const { db } = runCalcSetup(build);
      db.addMod({ name: 'ExtraSpirit', type: 'BASE', value: extra, flags: 0, keywordFlags: 0, source: 'Test' });
      return evaluateSpiritReservations(build, db, 100).entries.map(entry => entry.reserved);
    };
    expect(costs()).toEqual([45, 30]);
    build.tree.masteryEffects[15622] = '53147';
    expect(costs()).toEqual([10, 30]);
    expect(costs(4)).toEqual([14, 34]);
    build.tree.masteryEffects[15622] = '51605';
    expect(costs()).toEqual([45, 0]);
    delete build.tree.masteryEffects[15622];
    build.tree.nodeOverrides = { 15622: { stats: [wardLine('base '), 'Grants Skill: Leylines'] } };
    expect(costs()).toEqual([10, 30]);
  });
});

describe('Hulking Form', () => {
  it.each([1, 2])('applies the buff once with %i equipped Coin(s), leaving small passives unchanged', count => {
    const build = fixture('Assassin', 2, 1053);
    const baseline = runCalcSetup(build).db;
    const coin = (id: string, line: string): Item => ({
      ...item(line), id, baseName: "Prospero's Coin", slotType: "Prospero's Coin 1", rarity: 'MAGIC',
    });
    build.items.first = coin('first', '[HulkingForm|Hulking Form]');
    build.equipped["Prospero's Coin 1"] = 'first';
    if (count === 2) {
      build.items.second = coin('second', 'Hulking Form');
      build.equipped["Prospero's Coin 2"] = 'second';
    }
    const { db } = runCalcSetup(build);
    expect(db.flag('HasProsperoHulkingForm')).toBe(true);
    expect(db.sum('INC', 'Life') - baseline.sum('INC', 'Life')).toBe(7);
    expect(db.sum('BASE', 'DamageGainAsPhysical')).toBe(10);
    expect(db.sum('INC', 'AreaOfEffect', ModFlag.Attack)).toBe(10);
    expect(db.sum('INC', 'AreaOfEffect', ModFlag.Spell)).toBe(0);
    expect(db.sum('INC', 'SmallPassiveEffect')).toBe(0);
    expect(db.sum('INC', 'Armour')).toBe(10);
  });

  it('keeps Titan small-passive scaling independent of the Coin keyword', () => {
    const baseline = runCalcSetup(fixture('Titan', 2)).db;
    const { db } = runCalcSetup(fixture('Titan', 2, 30115));
    expect(db.sum('INC', 'SmallPassiveEffect')).toBe(50);
    expect(db.sum('INC', 'Armour')).toBe(15);
    expect(db.flag('HasProsperoHulkingForm')).toBe(false);
    expect(db.sum('INC', 'Life')).toBe(baseline.sum('INC', 'Life'));
    expect(db.sum('BASE', 'DamageGainAsPhysical')).toBe(0);
    expect(db.sum('INC', 'AreaOfEffect', ModFlag.Attack)).toBe(0);
  });
});

describe('PoE 2 1.0.1 modifiers', () => {
  it('caps Infinite Incantation by total cast speed and never scales attacks', () => {
    const db = new ModDB();
    db.addMods(parse('6% increased Cast Speed per Spell Echoed Recently, up to 30%'));
    expect(db.sum('INC', 'Speed', ModFlag.Cast)).toBe(0);
    db.setMultiplier('SpellsEchoedRecently', 3);
    expect(db.sum('INC', 'Speed', ModFlag.Cast)).toBe(18);
    db.setMultiplier('SpellsEchoedRecently', 8);
    expect(db.sum('INC', 'Speed', ModFlag.Cast)).toBe(30);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
  });

  it('keeps fractional regeneration and gates sprint regeneration', () => {
    const db = new ModDB();
    db.addMods(parse('Regenerate 2.5% of maximum Life per second', 'Regenerate 2% of maximum Life per second while Sprinting'));
    expect(db.sum('BASE', 'LifeRegenPercent')).toBe(2.5);
    db.setCondition('Sprinting', true);
    expect(db.sum('BASE', 'LifeRegenPercent')).toBe(4.5);
  });

  it('distinguishes Bat Idol minion leech from the share passed to the player', () => {
    expect(parse('Minions Leech 8% of Physical Attack Damage as Life',
      'Minions Leeching Life from their Hits also causes you to Leech 25% of that much Life')).toEqual([
      expect.objectContaining({ name: 'MinionPhysicalDamageLifeLeech', value: 8, flags: ModFlag.Attack, keywordFlags: KeywordFlag.Minion }),
      expect.objectContaining({ name: 'MinionLifeLeechToPlayer', type: 'BASE', value: 25 }),
    ]);
  });

  it.each([
    ['+1 to maximum number of Summoned Totems', 'ActiveTotemLimit', 'BASE', 1],
    ['+(2-4)% to maximum Block chance', 'BlockChanceMax', 'BASE', 3],
    ['Hits against you have 80% reduced Critical Damage Bonus', 'CritExtraDamageTaken', 'INC', -80],
    ['25% increased Cooldown Recovery Rate', 'CooldownRecovery', 'INC', 25],
    ['Supported Skills have -1 Cooldown use', 'AdditionalCooldownUses', 'BASE', -1],
    ['Supported Skills have +1 Cooldown uses', 'AdditionalCooldownUses', 'BASE', 1],
  ] as const)('parses Bloodvial and Multitrap line %s', (line, name, type, value) => {
    expect(parse(line)).toEqual([expect.objectContaining({ name, type, value })]);
  });

  it('scopes Explosives Expert detonation and critical modifiers to Traps', () => {
    expect(parse('15% reduced Trap Detonation Time', '40% increased Critical Damage Bonus with Traps')).toEqual([
      expect.objectContaining({ name: 'DetonationTime', type: 'INC', value: -15, keywordFlags: KeywordFlag.Trap }),
      expect.objectContaining({ name: 'CritDamageBonusInc', type: 'INC', value: 40, keywordFlags: KeywordFlag.Trap }),
    ]);
  });

  it('merges both Stormweaver Shaper of Storms flags without PoE 1 Elementalist effects', () => {
    const lines = ['All Damage from Hits Contributes to Shock Chance', 'All Damage from Hits Contributes to Chill Magnitude'];
    const db = new ModDB();
    db.addMods(parseModLines(lines, 'Tree: Shaper of Storms', { game: 'poe2' }));
    expect(db.flag('AllDamageContributesToShock')).toBe(true);
    expect(db.flag('AllDamageContributesToChill')).toBe(true);
    expect(db.flag('AllDamageCanShock')).toBe(false);
    expect(parse('all_damage_can_shock', 'all_damage_can_chill')).toEqual(parse(...lines));
    expect(parseModLines(['Hulking Form', 'all_damage_can_shock', 'all_damage_can_chill'], 'Test', { game: 'poe1' })).toEqual([]);
  });
});
