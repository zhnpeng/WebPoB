import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import {
  applyLocaleOverlayToTree,
  createEmptyBuild,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerLocaleOverlay,
  registerTreeData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
  type LocaleOverlayPack,
} from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { resolveActiveTreeReachability, resolveEntwinedRealitiesRadiusPx } from '../alternateClassStart.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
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

  it('rejects half-bracketed Hulking Form markup and parses Bat Idol boots Blood Ground', () => {
    expect(parse('Hulking Form]')).toEqual([]);
    expect(parse('[HulkingForm|Hulking Form')).toEqual([]);
    expect(parse('[HulkingForm|Hulking Form]')).toEqual([
      expect.objectContaining({ name: 'HasProsperoHulkingForm', type: 'FLAG', value: true }),
    ]);
    expect(parse('Drop Blood Ground while moving, dealing 25% of your maximum Life per second as Physical Damage')).toEqual([
      expect.objectContaining({ name: 'DropsBloodGroundWhileMoving', type: 'FLAG', value: true }),
      expect.objectContaining({ name: 'BloodGroundOnMoveLifePctPerSec', type: 'BASE', value: 25 }),
    ]);
  });
});

describe('PoE 2 1.0.1 shipped data integration regressions', () => {
  const readData = <T>(file: string): T =>
    JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8')) as T;
  let tree10: PassiveTreeData;
  let tree05: PassiveTreeData;
  let twPack: LocaleOverlayPack;

  beforeAll(() => {
    twPack = readData<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
    registerLocaleOverlay('poe2', 'zh-TW', twPack);
    tree05 = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-0_5.json'));
    applyLocaleOverlayToTree(tree05);
    registerTreeData(tree05);
    tree10 = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json'));
    applyLocaleOverlayToTree(tree10);
    registerTreeData(tree10);
    registerGemsData('poe2', readData<CompactGemsPayload>('poe2-gems.json'));
    registerBaseItems(readData<CompactBaseItemsPayload>('poe2-bases.json'));
  });

  it('keeps non-chosen item-granted totem reservation (75 Spirit) under Ancestral Bond without Forge', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.items.wand = {
      id: 'wand', name: 'Ashcaller', baseName: 'Volatile Wand', slotType: 'Weapon 1', rarity: 'UNIQUE',
      quality: 0, implicits: ['Grants Skill: Level 10 Burning Effigy'], explicits: [],
    };
    build.equipped['Weapon 1'] = 'wand';
    build.config.customMods = '+200 to Spirit\nTotems Reserve 75 Spirit';
    build.skills = [{
      id: 'effigy', label: 'Burning Effigy', slot: 'Weapon 1', source: 'Item:Weapon 1:Ashcaller', enabled: true,
      gems: [{ instanceId: 'g1', gemId: 'poe2_burningeffigy', level: 10, quality: 0, enabled: true, fromItem: true }],
    }];
    const { db } = runCalcSetup(build);
    db.addMod({ name: 'TotemSpiritReservation', type: 'BASE', value: 75, flags: 0, keywordFlags: 0, source: 'Ancestral Bond' });
    const res = evaluateSpiritReservations(build, db, 200);
    expect(res.total).toBe(75);
    expect(res.entries[0]?.reserved).toBe(75);
  });

  it('disables zero-use PoE 2 traps (Null Trap part 2 + Amphora Trap + Multitrap) including Full DPS until +1 Cooldown Use is added', () => {
    const makeNullTrap = (extraMod = '') => {
      const build = createEmptyBuild('poe2');
      build.level = 90;
      build.classId = 'Shadow';
      build.tree.allocatedNodeIds = [];
      build.items.trap = {
        id: 'trap', name: 'Synthetic Amphora Trap', baseName: 'Amphora Trap', slotType: 'Weapon 1', rarity: 'NORMAL',
        quality: 0, implicits: [], explicits: [],
        weaponStats: { weaponType: 'Trap', twoHanded: true, physicalMin: 46, physicalMax: 69, attacksPerSecond: 1.75, critChance: 10 },
      };
      build.equipped['Weapon 1'] = 'trap';
      build.skills = [{
        id: 'main', label: 'Null Trap', enabled: true, includeInFullDps: true, mainActiveSkillIndex: 2,
        gems: [
          { instanceId: 't1', gemId: 'poe2_nulltrap', level: 20, quality: 0, enabled: true },
          { instanceId: 's1', gemId: 'poe2_multitrapsupport', level: 1, quality: 0, enabled: true },
        ],
      }];
      build.mainSkillGroupId = 'main';
      build.config.customMods = extraMod;
      return calculateBuild(build).offence;
    };
    const disabled = makeNullTrap();
    expect(disabled.storedUses).toBe(0);
    expect(disabled.totalDps).toBe(0);
    expect(disabled.hitDps).toBe(0);
    expect(disabled.averageHit).toBe(0);
    expect(disabled.fullDps ?? 0).toBe(0);

    const enabled = makeNullTrap('Non-Instant Skills with Cooldowns have +1 Cooldown Use');
    expect(enabled.storedUses).toBe(1);

    // Zero-use trap with Culling Strike must never leak cullMult into another Full DPS group.
    const makeTwoTraps = (withCullingOnNull: boolean, extraMod = '') => {
      const build = createEmptyBuild('poe2');
      build.level = 90;
      build.classId = 'Shadow';
      build.tree.allocatedNodeIds = [];
      build.config.enemyIsBoss = 'Pinnacle';
      build.config.customMods = extraMod;
      build.items.trap = {
        id: 'trap', name: 'Synthetic Amphora Trap', baseName: 'Amphora Trap', slotType: 'Weapon 1', rarity: 'NORMAL',
        quality: 0, implicits: [], explicits: [],
        weaponStats: { weaponType: 'Trap', twoHanded: true, physicalMin: 46, physicalMax: 69, attacksPerSecond: 1.75, critChance: 10 },
      };
      build.equipped['Weapon 1'] = 'trap';
      build.skills = [
        {
          id: 'null', label: 'Null Trap', enabled: true, includeInFullDps: true, mainActiveSkillIndex: 2,
          gems: [
            { instanceId: 't1', gemId: 'poe2_nulltrap', level: 20, quality: 0, enabled: true },
            { instanceId: 's1', gemId: 'poe2_multitrapsupport', level: 1, quality: 0, enabled: true },
            ...(withCullingOnNull ? [{ instanceId: 'c1', gemId: 'poe2_cullingstrikesupport', level: 1, quality: 0, enabled: true }] : []),
          ],
        },
        {
          id: 'fire', label: 'Fire Trap', enabled: true, includeInFullDps: true,
          gems: [{ instanceId: 'f1', gemId: 'poe2_firetrap', level: 20, quality: 0, enabled: true }],
        },
      ];
      build.mainSkillGroupId = 'fire';
      return calculateBuild(build).offence;
    };
    const withoutCull = makeTwoTraps(false);
    const withZeroUseCull = makeTwoTraps(true);
    expect(withZeroUseCull.fullDps).toBe(withoutCull.fullDps);
    const withRestoredUseCull = makeTwoTraps(true, 'Non-Instant Skills with Cooldowns have +1 Cooldown Use');
    expect(withRestoredUseCull.fullDps).toBeGreaterThan(withoutCull.fullDps!);
  });

  it('grants both Shock and Chill contribution on the shipped 1_0 Stormweaver Shaper of Storms path unless overridden', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Sorceress';
    build.ascendancyId = 'Stormweaver';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [40721, 49759, 2857, 7998, 39640];
    const { db } = runCalcSetup(build);
    expect(db.flag('AllDamageContributesToShock')).toBe(true);
    expect(db.flag('AllDamageContributesToChill')).toBe(true);

    build.tree.nodeOverrides = { 39640: { stats: ['+10 to maximum Life'] } };
    const overridden = runCalcSetup(build).db;
    expect(overridden.flag('AllDamageContributesToShock')).toBe(false);
    expect(overridden.flag('AllDamageContributesToChill')).toBe(false);
  });

  it('honors active anoints and customMods while ignoring locked Ring 3, locked Coin 1 and overridden node 32905 on 1_0', () => {
    const bfsPath = (from: number, to: number): number[] => {
      const queue: number[][] = [[from]];
      const visited = new Set<number>([from]);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const last = cur[cur.length - 1]!;
        if (last === to) return cur;
        for (const nxt of tree10.nodes[last]?.adjacent ?? []) {
          if (visited.has(nxt) || tree10.nodes[nxt]?.ascendancyId) continue;
          visited.add(nxt);
          queue.push([...cur, nxt]);
        }
      }
      throw new Error(`No path from ${from} to ${to}`);
    };
    const pathToKeystone = bfsPath(61525, 56349);
    const druidPath = [...pathToKeystone, 1022];
    const makeBase = () => {
      const build = createEmptyBuild('poe2');
      build.classId = 'Druid';
      build.tree.treeVersion = '1_0';
      build.tree.allocatedNodeIds = [...druidPath];
      return build;
    };
    // 1. Active Amber Amulet with Allocates Entwined Realities grants 1260 and reaches 1022
    const anointed = makeBase();
    anointed.items.amu = {
      id: 'amu', name: 'Amber Amulet', baseName: 'Amber Amulet', slotType: 'Amulet', rarity: 'RARE',
      quality: 0, implicits: [], explicits: ['Allocates Entwined Realities'],
    };
    anointed.equipped.Amulet = 'amu';
    expect(resolveEntwinedRealitiesRadiusPx(anointed, tree10, new Set(druidPath))).toBe(1260);
    expect(resolveActiveTreeReachability(anointed, tree10).reachable.has(1022)).toBe(true);

    // 2. Explicit Medium line in config.customMods grants 966 (not 1260)
    const custom = makeBase();
    custom.config.customMods = grant('Medium');
    expect(resolveEntwinedRealitiesRadiusPx(custom, tree10, new Set(druidPath))).toBe(966);

    // 3. Locked Ring 3 and locked Prospero's Coin 1 grant 0
    for (const lockedSlot of ['Ring 3', "Prospero's Coin 1"] as const) {
      const locked = makeBase();
      locked.items.bad = {
        id: 'bad', name: 'Locked', baseName: lockedSlot === 'Ring 3' ? 'Gold Ring' : "Prospero's Coin",
        slotType: lockedSlot, rarity: 'RARE', quality: 0, implicits: [], explicits: [grant('Medium')],
      };
      locked.equipped[lockedSlot] = 'bad';
      expect(resolveEntwinedRealitiesRadiusPx(locked, tree10, new Set(druidPath)), lockedSlot).toBe(0);
    }

    // 4. Overriding node 32905 with +10 to maximum Life revokes the official 1260 grant
    const overridden = makeBase();
    overridden.tree.allocatedNodeIds = [...druidPath, 32905];
    overridden.tree.nodeOverrides = { 32905: { stats: ['+10 to maximum Life'] } };
    expect(resolveEntwinedRealitiesRadiusPx(overridden, tree10, new Set(overridden.tree.allocatedNodeIds))).toBe(0);

    // 5. Shipped raw en, zh-CN, and zh-TW Entwined Realities stat lines on gear and in customMods resolve exact radii
    const enVeryLarge = tree10.nodes[32905]!.stats[0]!;
    const zhCnVeryLarge = tree10.nodes[32905]!.statsZh![0]!;
    const zhTwVeryLarge = twPack.treeOverlays!['1_0']!.nodeStats['32905']![0]!;
    const zhCnMedium = tree05.nodes[32905]!.statsZh![0]!;
    const zhTwMedium = twPack.nodeStats['32905']![0]!;
    for (const [label, rawLine, expectedRadius] of [
      ['1_0 en Very Large', enVeryLarge, 1260],
      ['1_0 zh-CN Very Large', zhCnVeryLarge, 1260],
      ['1_0 zh-TW Very Large', zhTwVeryLarge, 1260],
      ['0_5 zh-CN Medium', zhCnMedium, 966],
      ['0_5 zh-TW Medium', zhTwMedium, 966],
    ] as const) {
      const onGear = makeBase();
      onGear.items.amu = {
        id: 'amu', name: 'Amber Amulet', baseName: 'Amber Amulet', slotType: 'Amulet', rarity: 'RARE',
        quality: 0, implicits: [], explicits: [rawLine],
      };
      onGear.equipped.Amulet = 'amu';
      expect(resolveEntwinedRealitiesRadiusPx(onGear, tree10, new Set(druidPath)), `${label} gear`).toBe(expectedRadius);
      expect(resolveActiveTreeReachability(onGear, tree10).reachable.has(1022), `${label} gear reachability`).toBe(true);

      const inCustom = makeBase();
      inCustom.config.customMods = rawLine;
      expect(resolveEntwinedRealitiesRadiusPx(inCustom, tree10, new Set(druidPath)), `${label} customMods`).toBe(expectedRadius);
      expect(resolveActiveTreeReachability(inCustom, tree10).reachable.has(1022), `${label} customMods reachability`).toBe(true);
    }
  });

  it('remaps legacy 1_0 Stormweaver Shaper of Winter (18849 -> 39640) during xmlToBuild import while preserving 0_5 18849', () => {
    const importSpec = (treeVersion: '1_0' | '0_5', tailNodes: string) =>
      xmlToBuild(`<PathOfBuilding2>
  <Build className="Sorceress" ascendClassName="Stormweaver" level="90"/>
  <Tree activeSpec="1">
    <Spec treeVersion="${treeVersion}" nodes="54447,40721,13673,61985,29398,${tailNodes}"/>
  </Tree>
</PathOfBuilding2>`);

    const only18849On10 = importSpec('1_0', '18849');
    expect(only18849On10.tree.allocatedNodeIds).toContain(39640);
    expect(only18849On10.tree.allocatedNodeIds).not.toContain(18849);
    const db10Only = runCalcSetup(only18849On10).db;
    expect(db10Only.flag('AllDamageContributesToChill')).toBe(true);
    expect(db10Only.flag('AllDamageContributesToShock')).toBe(true);

    const bothIdsOn10 = importSpec('1_0', '18849,39640');
    expect(bothIdsOn10.tree.allocatedNodeIds.filter((id) => id === 39640)).toEqual([39640]);
    expect(bothIdsOn10.tree.allocatedNodeIds).not.toContain(18849);
    const db10Both = runCalcSetup(bothIdsOn10).db;
    expect(db10Both.flag('AllDamageContributesToChill')).toBe(true);
    expect(db10Both.flag('AllDamageContributesToShock')).toBe(true);

    const only18849On05 = importSpec('0_5', '18849');
    expect(only18849On05.tree.allocatedNodeIds).toContain(18849);
    expect(only18849On05.tree.allocatedNodeIds).not.toContain(39640);
    const db05 = runCalcSetup(only18849On05).db;
    expect(db05.flag('AllDamageContributesToChill')).toBe(true);
    expect(db05.flag('AllDamageContributesToShock')).toBe(false);
  });

  it('evaluates newly synced 1.0.1 passive nodes and imports legacy 1.0.0 Stormweaver specs containing removed 18849 without errors', () => {
    const bfsPath = (from: number, to: number): number[] => {
      const queue: number[][] = [[from]];
      const visited = new Set<number>([from]);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const last = cur[cur.length - 1]!;
        if (last === to) return cur;
        for (const nxt of tree10.nodes[last]?.adjacent ?? []) {
          if (visited.has(nxt) || tree10.nodes[nxt]?.ascendancyId) continue;
          visited.add(nxt);
          queue.push([...cur, nxt]);
        }
      }
      throw new Error(`No path from ${from} to ${to}`);
    };
    const build = createEmptyBuild('poe2');
    build.classId = 'Sorceress';
    build.ascendancyId = 'Stormweaver';
    build.tree.treeVersion = '1_0';
    // Connect Sorceress start (54447) to Burnout (35324), Harmony of Elements (16395), and Explosives Expert (27417),
    // allocate Stormweaver Chill path -> Shaper of Storms (39640), plus legacy removed 18849.
    build.tree.allocatedNodeIds = [
      ...new Set([
        ...bfsPath(54447, 35324),
        ...bfsPath(54447, 16395),
        ...bfsPath(54447, 27417),
        40721, 13673, 61985, 29398, 39640,
        18849,
      ]),
    ];
    const { db } = runCalcSetup(build);
    expect(db.sum('BASE', 'GemLevel:fire')).toBeGreaterThanOrEqual(1);
    expect(db.sum('BASE', 'FireResistMax')).toBeGreaterThanOrEqual(1);
    expect(db.sum('BASE', 'ColdResistMax')).toBeGreaterThanOrEqual(1);
    expect(db.sum('BASE', 'LightningResistMax')).toBeGreaterThanOrEqual(1);
    expect(db.sum('INC', 'ExposureEffect')).toBeGreaterThanOrEqual(25);
    expect(db.sum('INC', 'DetonationTime', 0, KeywordFlag.Trap)).toBeLessThanOrEqual(-15);
    expect(db.sum('INC', 'CritDamageBonusInc', 0, KeywordFlag.Trap)).toBeGreaterThanOrEqual(40);
    expect(db.flag('AllDamageContributesToShock')).toBe(true);
    expect(db.flag('AllDamageContributesToChill')).toBe(true);

    // Isolate exact single-node deltas by comparing against path without each target notable
    const baseWithout35324 = { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter((id) => id !== 35324) } };
    expect(db.sum('BASE', 'GemLevel:fire') - runCalcSetup(baseWithout35324).db.sum('BASE', 'GemLevel:fire')).toBe(1);
    const baseWithout16395 = { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter((id) => id !== 16395) } };
    const dbNo16395 = runCalcSetup(baseWithout16395).db;
    expect(db.sum('BASE', 'FireResistMax') - dbNo16395.sum('BASE', 'FireResistMax')).toBe(1);
    expect(db.sum('INC', 'ExposureEffect') - dbNo16395.sum('INC', 'ExposureEffect')).toBe(25);
    const baseWithout27417 = { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter((id) => id !== 27417) } };
    const dbNo27417 = runCalcSetup(baseWithout27417).db;
    expect(db.sum('INC', 'DetonationTime', 0, KeywordFlag.Trap) - dbNo27417.sum('INC', 'DetonationTime', 0, KeywordFlag.Trap)).toBe(-15);
    expect(db.sum('INC', 'CritDamageBonusInc', 0, KeywordFlag.Trap) - dbNo27417.sum('INC', 'CritDamageBonusInc', 0, KeywordFlag.Trap)).toBe(40);

    const out = calculateBuild(build);
    expect(Number.isFinite(out.defence.life)).toBe(true);
    expect(Number.isFinite(out.offence.totalDps)).toBe(true);
  });

  it('normalizes and evaluates official Tencent CN and TW 1.0.1 modifiers end-to-end in calc', () => {
    const parseCn = (line: string) =>
      parseModLines([normalizeStatLineToPoe2En(line, { target: 'import', item: true })], 'CN101', { game: 'poe2' });

    // Sceptre Puppet Master (CN official + TW official + legacy CN aliases)
    for (const line of [
      '使用命令技能时，有 40% 的溢出几率获得一层傀儡大师',
      '每當你使用號令技能時，有40%滿溢機率獲得一層傀儡大師',
      '每当你使用指令技能时，有 40% 超额几率获得一层傀儡大师',
      '每当你使用号令技能时，有 40% 溢出几率获得一层傀儡大师',
    ]) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'PuppetMasterStackChance', type: 'BASE', value: 40 }),
      ]);
    }

    // Bat Idol boots & sceptre official CN and TW lines
    for (const line of [
      '移动时留下鲜血地面，每秒造成等同于你生命上限 25% 的物理伤害',
      '移動時掉落鮮血地面，每秒造成等同於你25%最大生命的物理傷害',
    ]) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'DropsBloodGroundWhileMoving', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'BloodGroundOnMoveLifePctPerSec', type: 'BASE', value: 25 }),
      ]);
    }
    for (const line of [
      '奔跑时，每秒再生生命上限的 2%',
      '衝刺時每秒回復2%最大生命',
    ]) {
      const db = new ModDB();
      db.addMods(parseCn(line));
      expect(db.sum('BASE', 'LifeRegenPercent')).toBe(0);
      db.setCondition('Sprinting', true);
      expect(db.sum('BASE', 'LifeRegenPercent'), line).toBe(2);
    }
    for (const line of [
      '召唤生物将物理攻击伤害的 8% 转化为生命偷取',
      '召喚物偷取等同於8%物理攻擊傷害的生命',
    ]) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'MinionPhysicalDamageLifeLeech', value: 8, flags: ModFlag.Attack, keywordFlags: KeywordFlag.Minion }),
      ]);
    }
    for (const line of [
      '召唤生物通过击中偷取生命时，你也会偷取相当于其偷取量 25% 的生命',
      '召喚物擊中所偷取的生命量同時會使你偷取等同於25%該數值的生命',
    ]) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'MinionLifeLeechToPlayer', type: 'BASE', value: 25 }),
      ]);
    }

    // Explosives Expert official CN & TW trap lines
    for (const line of ['陷阱引爆时间降低 15%', '減少15%陷阱的引爆時間']) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'DetonationTime', type: 'INC', value: -15, keywordFlags: KeywordFlag.Trap }),
      ]);
    }
    for (const line of ['陷阱的暴击伤害加成提高 40%', '增加40%陷阱的暴擊傷害加成']) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'CritDamageBonusInc', type: 'INC', value: 40, keywordFlags: KeywordFlag.Trap }),
      ]);
    }

    // Prospero's Coin Hulking Form in CN & TW (and half-bracket rejection)
    for (const line of ['雄伟英姿', '壓倒性的身姿', '[HulkingForm|雄伟英姿]']) {
      expect(parseCn(line), line).toEqual([
        expect.objectContaining({ name: 'HasProsperoHulkingForm', type: 'FLAG', value: true }),
      ]);
    }
    expect(parseCn('雄伟英姿]')).toEqual([]);
    expect(parseCn('[HulkingForm|雄伟英姿')).toEqual([]);

    // Titan ascendancy node 30115 ("雄伟英姿") remains evaluated via its stats without setting Coin flag
    const titanBuild = createEmptyBuild('poe2');
    titanBuild.classId = 'Warrior';
    titanBuild.ascendancyId = 'Titan';
    titanBuild.tree.treeVersion = '1_0';
    titanBuild.tree.allocatedNodeIds = [30115];
    expect(runCalcSetup(titanBuild).db.flag('HasProsperoHulkingForm')).toBe(false);

    // Entwined Realities official Tencent CN 1.0.1 text (and legacy CN text) resolves to Very Large (1260 px)
    for (const cnEntwined of [
      '位于已配置的基石天赋极大范围内的非基石天赋，无需与天赋树相连即可配置',
      '已配置的钥石天赋的极大范围内的非钥石天赋无需连接到你的天赋树即可配置',
    ]) {
      const customBuild = createEmptyBuild('poe2');
      customBuild.tree.treeVersion = '1_0';
      customBuild.config.customMods = cnEntwined;
      expect(resolveEntwinedRealitiesRadiusPx(customBuild, tree10, new Set()), cnEntwined).toBe(1260);

      const gearBuild = createEmptyBuild('poe2');
      gearBuild.tree.treeVersion = '1_0';
      gearBuild.items.amulet = item(cnEntwined);
      gearBuild.equipped.Amulet = 'amulet';
      expect(resolveEntwinedRealitiesRadiusPx(gearBuild, tree10, new Set()), cnEntwined).toBe(1260);
    }
  });
});
