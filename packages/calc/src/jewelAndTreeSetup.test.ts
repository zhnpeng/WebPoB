import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  getTimelessJewelData,
  getTreeForGame,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
} from '@webpob/data';
import {
  applyClusterJewelAllocationFix,
  collectAllocatedAnointNodes,
  computeJewelEffectScale,
  computeSplitPersonalityDistance,
  evaluateRadiusAndDistanceJewels,
  getJewelRadiusPx,
  resolveActiveSocketedJewels,
  scaleJewelModLines,
  scaleStatLineNumeric,
} from './jewelAndTreeSetup.js';
import { calculateBuild } from './engine.js';
import { parseModLines } from './modParser.js';

function mkNode(
  id: number,
  name: string,
  kind: PassiveNode['kind'],
  x: number,
  y: number,
  stats: string[] = [],
  adjacent: number[] = [],
  ascendancyId?: string,
): PassiveNode {
  return {
    id,
    name: { en: name, zh: name },
    kind,
    x,
    y,
    stats,
    adjacent,
    ascendancyId,
  };
}

function mkItem(partial: Partial<Item> & { id: string; name: string; baseName: string }): Item {
  return {
    rarity: 'RARE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [],
    ...partial,
  };
}

function mkBuild(overrides: Partial<Build> = {}): Build {
  return {
    id: 'test-build',
    name: 'Test Build',
    game: 'poe2',
    level: 95,
    classId: 'witch',
    ascendancyId: 'bloodmage',
    activeWeaponSet: 1,
    tree: {
      title: 'Default',
      treeVersion: '0_5',
      allocatedNodeIds: [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
      socketedJewels: {},
    },
    skills: [],
    mainSkillGroupId: '',
    items: {},
    equipped: {},
    config: {
      enemyLevel: 82,
      enemyIsBoss: 'Pinnacle',
      enemyFireResist: 50,
      enemyColdResist: 50,
      enemyLightningResist: 50,
      enemyChaosResist: 0,
      enemyArmour: 0,
      enemyEvasion: 0,
      usePowerCharges: false,
      powerCharges: 0,
      useFrenzyCharges: false,
      frenzyCharges: 0,
      useEnduranceCharges: false,
      enduranceCharges: 0,
      onslaught: false,
      enemyShocked: false,
      shockValue: 0,
      enemyChilled: false,
      customMods: '',
    },
    notes: '',
    ...overrides,
  };
}

describe('collectAllocatedAnointNodes', () => {
  const tree: PassiveTreeData = {
    game: 'poe2',
    version: '0_5',
    classStartNodeIds: { witch: 1 },
    nodes: {
      1: mkNode(1, 'Witch Start', 'start', 0, 0),
      32976: mkNode(32976, "Zarokh's Gift", 'notable', 100, 0, ['5% increased maximum Mana']),
      41000: mkNode(41000, 'Barbaric Strength', 'notable', 200, 0, ['+10 to Strength', '45% increased Critical Damage Bonus']),
      42001: mkNode(42001, 'Beastial Skin', 'notable', 300, 0, ['100% increased Evasion Rating from Equipped Body Armour']),
      42002: mkNode(42002, 'Subterfuge Mask', 'notable', 400, 0, ['+2 to Evasion Rating per 1 Maximum Energy Shield on Equipped Helmet']),
      42003: mkNode(42003, 'Pure Power', 'notable', 500, 0, ['2% increased Lightning Damage per 10 Intelligence']),
      50001: mkNode(50001, 'Knife in the Back', 'notable', 600, 0, ['+25% to Critical Strike Multiplier'], [], 'assassin'),
      50002: mkNode(50002, 'Unmatched Notable', 'notable', 700, 0, ['+10 to Intelligence'], [], 'assassin'),
    },
  };

  it('resolves Amulet anoints (Zarokh\'s Gift / Barbaric Strength) and ignores Voices socket lines', () => {
    const amulet = mkItem({
      id: 'amulet-1',
      name: 'Defiance of Destiny',
      baseName: 'Jade Amulet',
      rarity: 'UNIQUE',
      slotType: 'Amulet',
      implicits: ["{enchant}Allocates Zarokh's Gift"],
    });
    const helmet = mkItem({
      id: 'helm-1',
      name: 'Fate Corona',
      baseName: 'Ancestral Tiara',
      slotType: 'Helmet',
      implicits: ['Raven-Touched', '{enchant}Allocates Barbaric Strength'],
    });
    const voices = mkItem({
      id: 'jewel-voices',
      name: 'Voices',
      baseName: 'Sapphire',
      rarity: 'UNIQUE',
      explicits: ['Allocates 2 Sinister Jewel sockets'],
    });

    const build = mkBuild({
      items: { 'amulet-1': amulet, 'helm-1': helmet, 'jewel-voices': voices },
      equipped: { Amulet: 'amulet-1', Helmet: 'helm-1' },
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [1],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: { 26196: 'jewel-voices' },
      },
    });

    const nodes = collectAllocatedAnointNodes(build, tree, new Set([1]));
    expect(nodes.map((n) => n.name.en)).toEqual(["Zarokh's Gift", 'Barbaric Strength']);
  });

  it('resolves Megalomaniac 3 notables and deduplicates against activeTreeNodes', () => {
    const megalomaniac = mkItem({
      id: 'mega-1',
      name: 'Megalomaniac',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      explicits: [
        '{enchant}Allocates Beastial Skin',
        '{enchant}Allocates Subterfuge Mask',
        'Allocates Pure Power',
      ],
    });

    const build = mkBuild({
      items: { 'mega-1': megalomaniac },
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [1, 42002], // Subterfuge Mask already allocated on tree
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: { 21984: 'mega-1' },
      },
    });

    const nodes = collectAllocatedAnointNodes(build, tree, new Set([1, 42002]));
    expect(nodes.map((n) => n.name.en)).toEqual(['Beastial Skin', 'Pure Power']);
  });

  it('grants matching Forbidden Flame + Forbidden Flesh ascendancy notable exactly once and ignores unpaired ones', () => {
    const flame = mkItem({
      id: 'ff-flame',
      name: 'Forbidden Flame',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Allocates Knife in the Back if you have the matching modifier on Forbidden Flesh',
      ],
    });
    const flesh = mkItem({
      id: 'ff-flesh',
      name: 'Forbidden Flesh',
      baseName: 'Cobalt Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Allocates Knife in the Back if you have the matching modifier on Forbidden Flame',
      ],
    });
    const unpairedFlame = mkItem({
      id: 'ff-unpaired',
      name: 'Forbidden Flame',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Allocates Unmatched Notable if you have the matching modifier on Forbidden Flesh',
      ],
    });

    const build = mkBuild({
      game: 'poe1',
      items: {
        'ff-flame': flame,
        'ff-flesh': flesh,
        'ff-unpaired': unpairedFlame,
      },
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: [1],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: {
          18436: 'ff-flame',
          22748: 'ff-flesh',
          22749: 'ff-unpaired',
        },
      },
    });

    const nodes = collectAllocatedAnointNodes(build, tree, new Set([1]));
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.id).toBe(50001);
    expect(nodes[0]!.name.en).toBe('Knife in the Back');
  });
});

describe('resolveActiveSocketedJewels', () => {
  const tree: PassiveTreeData = {
    game: 'poe2',
    version: '0_5',
    classStartNodeIds: { witch: 1 },
    nodes: {
      1: mkNode(1, 'Start', 'start', 0, 0),
      21984: mkNode(21984, 'Jewel Socket', 'jewel', 100, 100),
      30001: mkNode(30001, 'WS2 Socket', 'jewel', 200, 200),
    },
  };

  it('preserves Voices Sinister sockets and historical sockets while excluding inactive Weapon Set sockets', () => {
    const normalJewel = mkItem({
      id: 'j1',
      name: 'Voices',
      baseName: 'Sapphire',
      rarity: 'UNIQUE',
      explicits: ['Allocates 3 Sinister Jewel sockets'],
    });
    const voicesJewel = mkItem({ id: 'j2', name: 'Hypnotic Splinter', baseName: 'Sapphire' });
    const ws2Jewel = mkItem({ id: 'j3', name: 'Swap Jewel', baseName: 'Emerald' });

    const build = mkBuild({
      game: 'poe2',
      activeWeaponSet: 1,
      items: { j1: normalJewel, j2: voicesJewel, j3: ws2Jewel },
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [1, 21984],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [30001],
        masteryEffects: {},
        socketedJewels: {
          21984: 'j1',
          26178: 'j2', // Voices Sinister socket (not in activeTreeNodes)
          30001: 'j3', // Inactive Weapon Set 2 socket -> excluded
        },
      },
    });

    const active = resolveActiveSocketedJewels(build, tree, new Set([1, 21984]));
    expect(active).toHaveLength(2);
    expect(active.find((j) => j.nodeId === 21984)?.isVoicesOrVirtual).toBe(false);
    expect(active.find((j) => j.nodeId === 26178)?.isVoicesOrVirtual).toBe(true);
    expect(active.find((j) => j.nodeId === 30001)).toBeUndefined();
  });
});

describe('computeJewelEffectScale & scaleStatLineNumeric', () => {
  it('scales numeric values with PoB integer truncation and preserves decimals', () => {
    expect(scaleStatLineNumeric('+6% to Fire Resistance', 1.48)).toBe('+8% to Fire Resistance');
    expect(scaleStatLineNumeric('20% increased maximum Energy Shield', 1.48)).toBe(
      '29% increased maximum Energy Shield',
    );
    expect(scaleStatLineNumeric('Adds 10 to 25 Fire Damage', 1.53)).toBe(
      'Adds 15 to 38 Fire Damage',
    );
    expect(scaleStatLineNumeric('+1.5% to Critical Hit Chance', 1.5)).toBe(
      '+2.25% to Critical Hit Chance',
    );
  });

  it('applies The Adorned 48% corrupted rare scaling and PoE 2 53% Effect of Suffixes', () => {
    const adorned = mkItem({
      id: 'adorned',
      name: 'The Adorned',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      corrupted: true,
      explicits: [
        '48% increased Effect of Jewel Socket Passive Skills containing Corrupted Rare Jewels',
      ],
    });

    const corruptedRare = mkItem({
      id: 'rare-1',
      name: 'Cataclysm Creed',
      baseName: 'Sapphire',
      rarity: 'RARE',
      corrupted: true,
      implicits: ['+6% to Fire Resistance'],
      explicits: [
        '20% increased maximum Energy Shield',
        '15% increased Spell Damage',
        '20% increased Critical Spell Damage Bonus',
        '10% increased Critical Hit Chance for Spells',
        '53% increased Effect of Suffixes',
      ],
      rawText: [
        'Prefixes:',
        'EnergyShield1',
        'SpellDamage1',
        'Suffixes:',
        'CritMulti1',
        'CritChance1',
        'Corrupted',
      ].join('\n'),
    });

    const uncorruptedRare = mkItem({
      id: 'rare-2',
      name: 'Plain Sapphire',
      baseName: 'Sapphire',
      rarity: 'RARE',
      corrupted: false,
      explicits: ['20% increased maximum Energy Shield'],
    });

    const allJewels = [adorned, corruptedRare, uncorruptedRare];

    const scale = computeJewelEffectScale(corruptedRare, allJewels, 'poe2');
    expect(scale.globalScale).toBeCloseTo(1.48, 5);
    expect(scale.prefixScale).toBeCloseTo(1, 5);
    expect(scale.suffixScale).toBeCloseTo(1.53, 5);

    const plainScale = computeJewelEffectScale(uncorruptedRare, allJewels, 'poe2');
    expect(plainScale.globalScale).toBe(1);

    const scaled = scaleJewelModLines(corruptedRare, allJewels, 'poe2');
    expect(scaled.implicits).toEqual(['+8% to Fire Resistance']);
    // Prefixes: 1.48x -> trunc(20*1.48)=29, trunc(15*1.48)=22
    expect(scaled.explicits[0]).toBe('29% increased maximum Energy Shield');
    expect(scaled.explicits[1]).toBe('22% increased Spell Damage');
    // Suffixes: 1.48 * 1.53 = 2.2644x -> trunc(20*2.2644)=45, trunc(10*2.2644)=22
    expect(scaled.explicits[2]).toBe('45% increased Critical Spell Damage Bonus');
    expect(scaled.explicits[3]).toBe('22% increased Critical Hit Chance for Spells');
  });
});

describe('versioned jewel radius contracts', () => {
  it.each([
    ['Small', 840, 1200, 960, 800],
    ['Medium', 966, 1380, 1440, 1200],
    ['Large', 1092, 1560, 1800, 1500],
    ['Very Large', 1260, 1800, 2400, 1800],
    ['Massive', 1260, 1800, 2880, 1800],
  ] as const)('preserves both games and historical versions for %s', (label, current, historical, poe1, legacyPoe1) => {
    expect(getJewelRadiusPx(label, 'poe2', '1_0')).toBe(current);
    expect(getJewelRadiusPx(label, 'poe2')).toBe(current);
    expect(getJewelRadiusPx(label, 'poe2', '0_5')).toBe(historical);
    expect(getJewelRadiusPx(label, 'poe1', '3_30')).toBe(poe1);
    expect(getJewelRadiusPx(label, 'poe1', '3_15')).toBe(legacyPoe1);
  });
});

describe('evaluateRadiusAndDistanceJewels', () => {
  it('evaluates PoE 2 Time-Lost Notable radius grants, Notable Effect (+22%), and Against the Darkness', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { witch: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        100: mkNode(100, 'Socket', 'jewel', 0, 0),
        101: mkNode(101, 'Notable A', 'notable', 500, 0, ['+10 to Strength']),
        102: mkNode(102, 'Notable B', 'notable', 0, 1400, ['+10 to Intelligence']),
        103: mkNode(103, 'Notable Out', 'notable', 2500, 0, ['+10 to Dexterity']),
        104: mkNode(104, 'Small In', 'small', 400, 400, ['+5 to Strength']),
      },
    };

    const timeLost = mkItem({
      id: 'tl-1',
      name: 'Brood Spark',
      baseName: 'Time-Lost Emerald',
      explicits: [
        'Upgrades Radius to Very Large',
        'Notable Passive Skills in Radius also grant 10% increased Critical Damage Bonus',
        '22% increased Effect of Notable Passive Skills in Radius',
      ],
    });

    const againstTheDarkness = mkItem({
      id: 'atd-1',
      name: 'Against the Darkness',
      baseName: 'Time-Lost Diamond',
      rarity: 'UNIQUE',
      explicits: [
        'Notable Passive Skills in Radius also grant Gain 4% of Damage as Extra Cold Damage',
      ],
    });

    expect(getJewelRadiusPx('Very Large', 'poe2', tree.version)).toBe(1800);
    expect(getJewelRadiusPx('Large', 'poe2', tree.version)).toBe(1560);

    const active = new Set([1, 100, 101, 102, 103, 104]);
    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 100, jewel: timeLost },
        { nodeId: 100, jewel: againstTheDarkness },
      ],
      tree,
      active,
      1,
    );

    // Time-Lost Very Large (1800px): Notable A (500px) & Notable B (1400px) in radius; Notable Out (2500px) out
    // PoB 2 CalcSetup.lua:404-407: +22% Notable effect also scales `Notable Passive Skills in Radius also grant`
    // (`trunc(10 * 1.22) = 12%`) as well as the notable's native stats (`+2 Str`, `+2 Int`).
    const tlLines = res.addedStatLines.filter((s) => s.source.includes('Brood Spark')).flatMap(s => s.lines);
    expect(tlLines.filter((l) => l === '12% increased Critical Damage Bonus')).toHaveLength(2);
    // +22% Notable effect: trunc(10 * 1.22) - 10 = +2 Str and +2 Int
    expect(tlLines).toContain('+2 to Strength');
    expect(tlLines).toContain('+2 to Intelligence');
    expect(tlLines).not.toContain('+2 to Dexterity');

    // Against the Darkness Small (1200px in PoE 2 0.5): Notable A (500px) in radius; Notable B (1400px) out
    const atdLines = res.addedStatLines.find((s) => s.source.includes('Against the Darkness'))!.lines;
    expect(atdLines).toEqual([
      'Gain 4% of Damage as Extra Cold Damage',
    ]);
  });

  it('preserves PoE 1 radius-grant diagnostics when another jewel socket is nearby', () => {
    const tree: PassiveTreeData = { game: 'poe1', version: '3_30', classStartNodeIds: {}, nodes: {
      1: mkNode(1, 'Socket', 'jewel', 0, 0),
      2: mkNode(2, 'Nearby socket', 'jewel', 100, 0),
      3: mkNode(3, 'Notable', 'notable', 100, 0),
    } };
    const item = mkItem({ id: 'poe1-radius', name: 'Synthetic', baseName: 'Cobalt Jewel',
      explicits: ['Notable Passive Skills in Radius also grant +7 to maximum Life'] });
    const result = evaluateRadiusAndDistanceJewels([{ nodeId: 1, jewel: item }], tree, new Set([1, 2, 3]), 0);
    expect(result.details[0]).toMatchObject({ nodesInRadius: 2, notablesInRadius: 1 });
    expect(result.addedStatLines.flatMap(entry => entry.lines)).toEqual(['+7 to maximum Life']);
  });

  it('evaluates PoE 1 The Light of Meaning, Might of the Meek, and Fluid Motion attribute conversion', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      classStartNodeIds: { shadow: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        200: mkNode(200, 'Socket', 'jewel', 0, 0),
        201: mkNode(201, 'Small Str 1', 'small', 500, 0, ['+10 to Strength']),
        202: mkNode(202, 'Small Str 2', 'small', 0, 1000, ['+10 to Strength']),
        203: mkNode(203, 'Notable Str', 'notable', 1200, 0, ['+20 to Strength']),
        204: mkNode(204, 'Far Node', 'small', 3000, 0, ['+10 to Strength']),
      },
    };

    const lightOfMeaning = mkItem({
      id: 'lom',
      name: 'The Light of Meaning',
      baseName: 'Prismatic Jewel',
      rarity: 'UNIQUE',
      explicits: ['Passive Skills in Radius also grant +4% to Chaos Resistance'],
    });

    const mightOfTheMeek = mkItem({
      id: 'motm',
      name: 'Might of the Meek',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        '50% increased Effect of non-Keystone Passive Skills in Radius',
        'Notable Passive Skills in Radius grant nothing',
      ],
    });

    const fluidMotion = mkItem({
      id: 'fm',
      name: 'Fluid Motion',
      baseName: 'Viridian Jewel',
      rarity: 'UNIQUE',
      explicits: ['Strength from Passives in Radius is Transformed to Dexterity'],
    });

    const active = new Set([1, 200, 201, 202, 203, 204]);
    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 200, jewel: lightOfMeaning },
        { nodeId: 200, jewel: mightOfTheMeek },
        { nodeId: 200, jewel: fluidMotion },
      ],
      tree,
      active,
      1,
    );

    // Light of Meaning: two small passives gain 50% effect; the notable is suppressed.
    const lomLines = res.addedStatLines.find((s) => s.source.includes('The Light of Meaning'))!.lines;
    expect(lomLines).toEqual(['+6% to Chaos Resistance', '+6% to Chaos Resistance']);

    // Might of the Meek: suppresses notable 203, grants +50% (+5 Str) to smalls 201 and 202
    expect(res.suppressedNodeIds.has(203)).toBe(true);
    const motmLines = res.addedStatLines.filter((s) => s.source.includes('Might of the Meek')).flatMap(s => s.lines);
    expect(motmLines).toEqual(['+5 to Strength', '+5 to Strength']);

    // Fluid Motion: converts 15 + 15 = 30 Strength to 30 Dexterity (notable 203 is suppressed by Might of the Meek while smalls 201 & 202 scale by +50%)
    expect(res.addedMods).toContainEqual(
      expect.objectContaining({ name: 'Str', type: 'BASE', value: -30 }),
    );
    expect(res.addedMods).toContainEqual(
      expect.objectContaining({ name: 'Dex', type: 'BASE', value: 30 }),
    );
  });

  it('evaluates PoE 1 Split Personality BFS shortest-path distance scaling', () => {
    // Graph: Start(1) -- N2 -- N3 -- N4 -- N5 -- Socket(6)
    // Plus a longer branch: Start(1) -- N7 -- N8 -- N9 -- N10 -- N11 -- Socket(6)
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      classStartNodeIds: { marauder: 1 },
      nodes: {
        1: mkNode(1, 'Marauder Start', 'start', 0, 0, [], [2, 7]),
        2: mkNode(2, 'N2', 'small', 100, 0, [], [1, 3]),
        3: mkNode(3, 'N3', 'small', 200, 0, [], [2, 4]),
        4: mkNode(4, 'N4', 'small', 300, 0, [], [3, 5]),
        5: mkNode(5, 'N5', 'small', 400, 0, [], [4, 6]),
        6: mkNode(6, 'Jewel Socket', 'jewel', 500, 0, [], [5, 11]),
        7: mkNode(7, 'N7', 'small', 0, 100, [], [1, 8]),
        8: mkNode(8, 'N8', 'small', 0, 200, [], [7, 9]),
        9: mkNode(9, 'N9', 'small', 0, 300, [], [8, 10]),
        10: mkNode(10, 'N10', 'small', 0, 400, [], [9, 11]),
        11: mkNode(11, 'N11', 'small', 0, 500, [], [10, 6]),
      },
    };

    const splitPersonality = mkItem({
      id: 'sp-1',
      name: 'Split Personality',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        "This Jewel's Socket has 25% increased effect per Allocated Passive Skill between",
        "it and your Class' starting location",
        '+5 to Strength',
        '+5 to Intelligence',
      ],
    });

    // Shortest path is 1 -> 2 -> 3 -> 4 -> 5 -> 6 (4 nodes strictly between Start and Socket)
    const active = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(computeSplitPersonalityDistance(tree, active, 1, 6)).toBe(4);

    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 6, jewel: splitPersonality }],
      tree,
      active,
      1,
    );

    // mult = 1 + 0.25 * 4 = 2.0 -> delta = trunc(5 * 2.0) - 5 = +5 Str, +5 Int
    expect(res.details[0]).toMatchObject({
      kind: 'split-personality',
      bfsDistance: 4,
    });
    expect(res.addedStatLines[0]!.lines).toEqual(['+5 to Strength', '+5 to Intelligence']);
  });

  it('scales Corrupted Magic Time-Lost Jewels via The Adorned inside evaluateRadiusAndDistanceJewels without double-scaling and excludes PoE 2 attribute travel nodes', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      nodes: {
        1: mkNode(1, 'Socket 1', 'jewel', 0, 0),
        2: mkNode(2, 'Socket 2', 'jewel', 5000, 0),
        10: mkNode(10, 'Heartbreaking', 'notable', 500, 0, [
          '25% increased Critical Damage Bonus',
          '+10 to Strength',
        ]),
        11: mkNode(11, 'Attribute', 'small', 300, 0, ['+5 to any Attribute']),
        12: mkNode(12, 'Fire Damage', 'small', 400, 0, ['10% increased Fire Damage']),
      },
      classStartNodeIds: {},
    };
    const active = new Set([1, 2, 10, 11, 12]);

    const adorned = mkItem({
      id: 'adorned',
      name: 'The Adorned',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      corrupted: true,
      explicits: [
        '100% increased Effect of Jewel Socket Passive Skills',
        'containing Corrupted Magic Jewels',
      ],
    });
    const timeLost = mkItem({
      id: 'tl1',
      name: 'Potent Time-Lost Sapphire',
      baseName: 'Time-Lost Sapphire',
      rarity: 'MAGIC',
      corrupted: true,
      explicits: [
        'Notable Passive Skills in Radius also grant 10% increased Critical Damage Bonus',
        'Small Passive Skills in Radius also grant +2% to Fire Resistance',
        '20% increased Effect of Notable Passive Skills in Radius',
      ],
    });

    // Direct call (un-pre-scaled): The Adorned +100% doubles 10% -> 20%, +2% -> +4%, 20% notable effect -> 40%
    const directRes = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 1, jewel: timeLost },
        { nodeId: 2, jewel: adorned },
      ],
      tree,
      active,
      0,
    );
    expect(directRes.details[0]).toMatchObject({
      kind: 'time-lost',
      notablesInRadius: 1,
      smallsInRadius: 1, // Attribute travel node (11) excluded in PoE 2!
    });
    const directLines = directRes.addedStatLines.flatMap(s => s.lines);
    // The Adorned +100% scales 10% -> 20%, while Time-Lost 20% Notable Effect is unscalable in PoB 2;
    // CalcSetup.lua:404-407 then scales the Notable grant by 1.2x: trunc(20 * 1.2) = 24% increased Critical Damage Bonus!
    expect(directLines).toContain('24% increased Critical Damage Bonus');
    expect(directLines).toContain('+4% to Fire Resistance');
    // Notable Heartbreaking (25% Crit Damage Bonus, +10 Str) scaled by unscaled +20% (1.2x) -> delta +5% Crit, +2 Str
    expect(directLines).toContain('5% increased Critical Damage Bonus');
    expect(directLines).toContain('+2 to Strength');

    // Pre-scaled call (like engine.ts): MUST produce identical lines with ZERO double-scaling!
    const preScaled = scaleJewelModLines(timeLost, [timeLost, adorned], 'poe2');
    const preScaledRes = evaluateRadiusAndDistanceJewels(
      [
        {
          nodeId: 1,
          jewel: { ...timeLost, implicits: preScaled.implicits, explicits: preScaled.explicits },
        },
        { nodeId: 2, jewel: adorned },
      ],
      tree,
      active,
      0,
    );
    expect(preScaledRes.addedStatLines.flatMap(s => s.lines)).toEqual(directLines);
  });

  it('evaluates PoE 1 Transcendent Flesh / Mind per-attribute Allocated and Unallocated radius modifiers', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_28',
      nodes: {
        1: mkNode(1, 'Jewel Socket', 'jewel', 0, 0),
        10: mkNode(10, 'Alloc Str', 'small', 400, 0, ['+10 to Strength']),
        11: mkNode(11, 'Unalloc Str 1', 'small', 600, 0, ['+10 to Strength']),
        12: mkNode(12, 'Unalloc Str 2', 'notable', 800, 0, ['+30 to Strength']),
        13: mkNode(13, 'Far Str', 'small', 3000, 0, ['+30 to Strength']),
      },
      classStartNodeIds: {},
    };
    const active = new Set([1, 10]);

    const tFlesh = mkItem({
      id: 'tf',
      name: 'Transcendent Flesh',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        '-1 Strength per 1 Strength on Allocated Passives in Radius',
        '+7% to Critical Strike Multiplier per 10 Strength on Unallocated Passives in Radius',
        '1% additional Physical Damage Reduction per 10 Strength on Allocated Passives in Radius',
      ],
    });

    const res = evaluateRadiusAndDistanceJewels([{ nodeId: 1, jewel: tFlesh }], tree, active, 0);
    expect(res.details[0]).toMatchObject({ kind: 'transcendent' });
    // Allocated in Medium radius (1440px): +10 Str -> -10 Str mod + 1% PDR
    expect(res.addedMods).toEqual([
      expect.objectContaining({ name: 'Str', type: 'BASE', value: -10 }),
    ]);
    // Unallocated in Medium radius: 10 + 30 = 40 Str -> 4 * 7% = +28% Crit Multi
    expect(res.addedStatLines[0]!.lines).toEqual([
      '+28% to Critical Strike Multiplier',
      '1% additional Physical Damage Reduction',
    ]);
  });

  it('evaluates Transcendent Flesh overlapping Lethal Pride (+4/+2 Str small passives) with exact PoB 1 getPerStat floor rounding', () => {
    // Socket 1 = Transcendent Flesh (Medium 1440px) at (0, 0)
    // Socket 2 = Lethal Pride (Large 1800px) at (500, 0)
    const nodes: PassiveTreeData['nodes'] = {
      1: mkNode(1, 'Jewel Socket', 'jewel', 0, 0),
      2: mkNode(2, 'Jewel Socket', 'jewel', 500, 0),
      // Unallocated Notable (+20 Str, untouched by Lethal Pride small-node rule)
      10: mkNode(10, 'Path of the Warrior', 'notable', 300, 0, ['+20 to Strength']),
      // Unallocated Attribute small (+10 Str base +2 Str Karui = 12 Str)
      11: mkNode(11, 'Strength', 'small', 400, 0, ['+10 to Strength']),
      // Unallocated non-attr small (+4 Str Karui each): 27 nodes -> 27 * 4 = 108 Str
      // Wait: 20 + 12 + 110 -> let's construct exact 142 Str = 20 (notable) + 12 (attr small) + 27 * 4 (non-attr small) + 2 (tattooed attr small)!
      12: mkNode(12, 'Tattooed Node', 'small', 450, 0, ['+10 to Strength']),
      // Allocated non-attr smalls inside both radii: 6 nodes * +4 Str = 24 alloc Str -> -24 Str & +7% Life Recovery Rate
    };
    const active = new Set<number>([1, 2]);
    for (let i = 0; i < 27; i++) {
      nodes[100 + i] = mkNode(100 + i, `Life ${i}`, 'small', 200 + i * 10, 100, [
        '5% increased maximum Life',
      ]);
    }
    for (let i = 0; i < 6; i++) {
      const id = 200 + i;
      nodes[id] = mkNode(id, `Proj ${i}`, 'small', 200 + i * 10, -100, [
        '8% increased Projectile Damage',
      ]);
      active.add(id);
    }

    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_28',
      nodes,
      classStartNodeIds: {},
    };

    const tFlesh = mkItem({
      id: 'tf',
      name: 'Transcendent Flesh',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        '-1 Strength per 1 Strength on Allocated Passives in Radius',
        '+7% to Critical Strike Multiplier per 10 Strength on Unallocated Passives in Radius',
        '3% increased Life Recovery Rate per 10 Strength on Allocated Passives in Radius',
        '2% reduced Life Recovery Rate per 10 Strength on Unallocated Passives in Radius',
      ],
    });
    const lethalPride = mkItem({
      id: 'lp',
      name: 'Lethal Pride',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Commanded leadership over 14954 warriors under Kaom',
        'Passives in radius are Conquered by the Karui',
      ],
    });

    // Override node 12 with a non-Str Tattoo (so base Str = 0, Karui adds +2 Str for tattooed small!)
    const nodeOverrides = {
      12: { name: 'Tattoo of the Ngamahu Firewalker', stats: ['+6% to Fire Resistance'] },
    };

    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 1, jewel: tFlesh },
        { nodeId: 2, jewel: lethalPride },
      ],
      tree,
      active,
      0,
      undefined,
      nodeOverrides,
    );

    // Unallocated Str = 20 (notable) + (10 + 2) (Strength small) + (0 + 2) (tattooed small) + 27 * 4 (non-attr smalls) = 142
    // PoB 1 ModParser.lua:6504 exact floor: floor(142 * 7 / 10) = +99% CritMulti, floor(142 * 2 / 10) = 28% reduced Life Recovery Rate
    // Allocated Str = 6 * 4 = 24 -> -24 Str mod and floor(24 * 3 / 10) = 7% increased Life Recovery Rate
    expect(res.addedMods).toEqual([
      expect.objectContaining({ name: 'Str', type: 'BASE', value: -24 }),
    ]);
    expect(res.addedStatLines[0]!.lines).toEqual([
      '+99% to Critical Strike Multiplier',
      '7% increased Life Recovery Rate',
      '28% reduced Life Recovery Rate',
    ]);
  });

  it('evaluates Foulborn The Red Dream (including Ngamahu Firewalker Tattoos) and Nightmare resistance-in-radius conversions', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      nodes: {
        1: mkNode(1, 'Jewel Socket', 'jewel', 0, 0),
        10: mkNode(10, 'Barbarism', 'notable', 600, 0, ['8% increased maximum Life', '+8% to Fire Resistance']),
        11: mkNode(11, 'Diamond Skin', 'notable', 1600, 0, ['+15% to all Elemental Resistances']),
        12: mkNode(12, 'Strength', 'small', 900, 0, ['+10 to Strength']),
        13: mkNode(13, 'Out of Large Radius', 'notable', 2000, 0, ['+20% to Fire Resistance']),
      },
      classStartNodeIds: {},
    };
    const active = new Set([1, 10, 11, 12, 13]);
    const nodeOverrides: Record<number, { name?: string; stats?: string[] }> = {
      12: { name: 'Tattoo of the Ngamahu Firewalker', stats: ['+6% to Fire Resistance'] },
    };

    const foulbornRedDream = mkItem({
      id: 'frd',
      name: 'Foulborn The Red Dream',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Gain 8% of Fire Damage as Extra Chaos Damage',
        '{mutated}Passives granting Fire Resistance or all Elemental Resistances in Radius',
        'also grant increased Maximum Life at 50% of its value',
      ],
    });

    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 1, jewel: foulbornRedDream }],
      tree,
      active,
      0,
      undefined,
      nodeOverrides,
    );
    expect(res.details[0]).toMatchObject({
      kind: 'resist-conversion',
      radiusLabel: 'Large',
      radiusPx: 1800,
    });
    // Per-mod Math.floor(val * 0.5): Barbarism (8->4) + Diamond Skin (15->7) + Ngamahu Tattoo (6->3) = 14% INC Life!
    // Node 13 at 2000px (> 1800px Large radius) is excluded.
    expect(res.addedMods).toEqual([
      expect.objectContaining({ name: 'Life', type: 'INC', value: 14 }),
    ]);

    const blueNightmare = mkItem({
      id: 'bn',
      name: 'The Blue Nightmare',
      baseName: 'Cobalt Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Passives granting Lightning Resistance or all Elemental Resistances in Radius',
        'also grant Chance to Block Spell Damage at 50% of its value',
      ],
    });
    const resBlue = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 1, jewel: blueNightmare }],
      tree,
      active,
      0,
      undefined,
      nodeOverrides,
    );
    // Only Diamond Skin (+15% all Ele -> floor(15*0.5) = 7% Spell Block) matches Lightning/All Ele
    expect(resBlue.addedMods).toEqual([
      expect.objectContaining({ name: 'SpellBlockChance', type: 'BASE', value: 7 }),
    ]);

    const greenNightmare = mkItem({
      id: 'gn',
      name: 'The Green Nightmare',
      baseName: 'Viridian Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Passives granting Cold Resistance or all Elemental Resistances in Radius',
        'also grant Chance to Suppress Spell Damage at 50% of its value',
      ],
    });
    const resGreen = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 1, jewel: greenNightmare }],
      tree,
      active,
      0,
      undefined,
      nodeOverrides,
    );
    expect(resGreen.addedMods).toEqual([
      expect.objectContaining({ name: 'SpellSuppressionChance', type: 'BASE', value: 7 }),
    ]);
  });
});

describe('applyClusterJewelAllocationFix', () => {
  const largeCluster = mkItem({
    id: 'cluster-1',
    name: 'Large Cluster Jewel',
    baseName: 'Large Cluster Jewel',
    implicits: [
      'Adds 8 Passive Skills',
      '2 Added Passive Skills are Jewel Sockets',
      'Added Small Passive Skills grant: 12% increased Cold Damage',
    ],
    explicits: [
      'Added Small Passive Skills have 25% increased effect',
      'Added Small Passive Skills also grant: +4 to Dexterity',
      '1 Added Passive Skill is Blanketed Snow',
      '1 Added Passive Skill is Doryani\'s Lesson',
    ],
  });

  it('prevents over-allocating unallocated small cluster nodes when >=65536 XML IDs are present', () => {
    // 8 total added = 2 sockets + 2 notables + 4 max smalls.
    // Suppose XML only allocated 6 cluster nodes total (2 sockets + 2 notables + 2 smalls):
    const rawIds = [100, 200, 65536, 65537, 65538, 65539, 65540, 65541];
    const res = applyClusterJewelAllocationFix(largeCluster, rawIds);

    expect(res.totalAdded).toBe(8);
    expect(res.socketCount).toBe(2);
    expect(res.notableNames).toEqual(['Blanketed Snow', "Doryani's Lesson"]);
    expect(res.maxSmallCount).toBe(4);
    expect(res.allocatedSmallCount).toBe(2);
    expect(res.usedRawClusterIds).toBe(true);
    // +25% small effect: 12 * 1.25 = 15%, 4 * 1.25 = 5
    expect(res.scaledSmallGrants).toEqual([
      '15% increased Cold Damage',
      '+5 to Dexterity',
    ]);
  });

  it('falls back cleanly to maxSmallCount when no raw >=65536 cluster IDs are provided', () => {
    const res = applyClusterJewelAllocationFix(largeCluster, [100, 200]);
    expect(res.usedRawClusterIds).toBe(false);
    expect(res.allocatedSmallCount).toBe(4);
  });
});

describe('PoE 2 The Adorned Sinister Sockets & Undying Hate Conquered Passives', () => {
  it('excludes PoE 2 Voices Sinister Jewel sockets from The Adorned scaling while still scaling normal tree sockets', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { druid: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        100: mkNode(100, 'Tree Socket Normal', 'jewel', 200, 0),
        101: mkNode(101, 'Tree Socket Adorned', 'jewel', 400, 0),
        102: mkNode(102, 'Tree Socket Voices', 'jewel', 600, 0),
      },
    };
    const adorned = mkItem({
      id: 'adorned',
      name: 'The Adorned',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      explicits: ['48% increased Effect of Socketed Corrupted Magic or Rare Jewels'],
    });
    const voices = mkItem({
      id: 'voices',
      name: 'Voices',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      explicits: ['Allocates 3 Sinister Jewel sockets'],
    });
    const normalJewel = mkItem({
      id: 'j-normal',
      name: 'Normal Sapphire',
      baseName: 'Sapphire',
      rarity: 'RARE',
      corrupted: true,
      explicits: ['10% increased maximum Energy Shield'],
    });
    const sinisterJewel = mkItem({
      id: 'j-sinister',
      name: 'Sinister Sapphire',
      baseName: 'Sapphire',
      rarity: 'RARE',
      corrupted: true,
      explicits: ['10% increased maximum Energy Shield'],
    });

    const build = mkBuild({
      game: 'poe2',
      name: 'AdornedVoices',
      classId: 'druid',
      ascendancyId: 'oracle',
      level: 95,
      activeWeaponSet: 1,
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [1, 100, 101, 102],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: {
          100: 'j-normal',
          101: 'adorned',
          102: 'voices',
          // Virtual Voices Sinister socket ID absent from tree.nodes
          11184: 'j-sinister',
        },
      },
      items: {
        adorned,
        voices,
        'j-normal': normalJewel,
        'j-sinister': sinisterJewel,
      },
    });

    const activeNodes = new Set([1, 100, 101, 102]);
    const resolved = resolveActiveSocketedJewels(build, tree, activeNodes);
    const allJewels = resolved.map((r) => r.jewel);

    expect(computeJewelEffectScale(normalJewel, allJewels, 'poe2').globalScale).toBeCloseTo(1.48, 4);
    expect(computeJewelEffectScale(sinisterJewel, allJewels, 'poe2').globalScale).toBe(1);
  });

  it('evaluates PoE 2 Undying Hate Conquered Attribute/Small/Notable Passive Skills in Very Large (1800px) radius', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_3',
      classStartNodeIds: { witch: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        21984: mkNode(21984, 'Jewel Socket', 'jewel', 0, 0),
        10382: mkNode(10382, 'Attribute', 'small', 954, 0, ['+5 to Intelligence']),
        4059: mkNode(4059, 'Attribute', 'small', 1620, 0, ['+5 to Intelligence']),
        9999: mkNode(9999, 'Attribute Far', 'small', 1950, 0, ['+5 to Intelligence']),
      },
    };
    const undyingHate = mkItem({
      id: 'uh-1',
      name: 'Undying Hate',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Glorifying the defilement of 712 souls in tribute to Tecrod',
        'Passives in radius are Conquered by the Abyssals',
        'Conquered Attribute Passive Skills also grant +8 to Strength',
      ],
    });
    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 21984, jewel: undyingHate }],
      tree,
      new Set([1, 21984, 10382, 4059, 9999]),
      1,
    );
    const uhLines = res.addedStatLines.find((s) => s.source.includes('Undying Hate'))?.lines ?? [];
    // Both 954px and 1620px are inside Very Large (1800px), while 1950px is outside -> 2 x "+8 to Strength"
    expect(uhLines).toEqual(['+8 to Strength', '+8 to Strength']);
  });

  it('suppresses pre-conquest Time-Lost deltas while preserving radius grants', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { Witch: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        2: mkNode(2, 'Jewel Socket', 'jewel', 0, 0),
        3: mkNode(3, 'Jewel Socket', 'jewel', 100, 0),
        4: mkNode(4, 'Life', 'small', 200, 0, ['+40 to maximum Life']),
      },
    };
    const previous = getTreeForGame('poe2', tree.version);
    const hate = mkItem({
      id: 'hate', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      explicits: ['Glorifying the defilement of 4575 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals'],
    });
    const timeLost = mkItem({
      id: 'time-lost', name: 'Time-Lost Sapphire', baseName: 'Time-Lost Sapphire',
      explicits: ['50% increased Effect of Small Passive Skills in Radius'],
    });
    const build = mkBuild({
      level: 13, classId: 'Witch', ascendancyId: '',
      config: { ...mkBuild().config, customMods: '-16 to maximum Life' },
      items: { [hate.id]: hate, [timeLost.id]: timeLost },
      tree: { title: 'Test', treeVersion: tree.version, allocatedNodeIds: [1, 2, 3, 4],
        masteryEffects: {}, weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: { 2: hate.id, 3: timeLost.id } },
    });
    registerTreeData(tree);
    try {
      delete build.tree.socketedJewels![3];
      const baseline = calculateBuild(build).defence.life;
      expect(baseline).toBe(200);
      build.tree.socketedJewels![3] = timeLost.id;
      expect(calculateBuild(build).defence.life).toBe(baseline);
      timeLost.explicits.push('Small Passive Skills in Radius also grant +10 to maximum Life');
      expect(calculateBuild(build).defence.life).toBeGreaterThan(baseline);
      delete build.tree.socketedJewels![2];
      expect(calculateBuild(build).defence.life).toBeGreaterThan(baseline + 40);
    } finally {
      registerTreeData(previous);
    }
  });

  it('scales PoE 2 Time-Lost Notable grants (including overlapping jewels) and base crit decimals (Struck Through +1% -> +0.22%)', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { ranger: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        32763: mkNode(32763, 'Socket A', 'jewel', 0, 0),
        61834: mkNode(61834, 'Socket B', 'jewel', 500, 0),
        39369: mkNode(39369, 'Struck Through', 'notable', 300, 0, [
          'Attacks have +1% to Critical Hit Chance',
        ]),
      },
    };
    const broodSpark = mkItem({
      id: 'tl-a',
      name: 'Brood Spark',
      baseName: 'Time-Lost Emerald',
      explicits: [
        '22% increased Effect of Notable Passive Skills in Radius',
        'Notable Passive Skills in Radius also grant 12% increased Critical Damage Bonus for Attack Damage',
        'Upgrades Radius to Very Large',
      ],
    });
    const raptureShard = mkItem({
      id: 'tl-b',
      name: 'Rapture Shard',
      baseName: 'Time-Lost Emerald',
      explicits: [
        'Notable Passive Skills in Radius also grant 12% increased Critical Damage Bonus for Attack Damage',
        'Upgrades Radius to Very Large',
      ],
    });
    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 32763, jewel: broodSpark },
        { nodeId: 61834, jewel: raptureShard },
      ],
      tree,
      new Set([1, 32763, 61834, 39369]),
      1,
    );
    const linesA = res.addedStatLines.filter((s) => s.source.includes('Brood Spark')).flatMap(s => s.lines);
    const linesB = res.addedStatLines.find((s) => s.source.includes('Rapture Shard'))?.lines ?? [];
    // 12 * 1.22 = 14.64 -> 14% on BOTH Brood Spark and overlapping Rapture Shard!
    expect(linesA).toContain('14% increased Critical Damage Bonus for Attack Damage');
    expect(linesB).toContain('14% increased Critical Damage Bonus for Attack Damage');
    // Struck Through +1% * 1.22 -> +0.22% delta preserved!
    expect(linesA).toContain('Attacks have +0.22% to Critical Hit Chance');
  });

  it("transforms Melee and Claw nodes in Medium radius (1440px) to Bow modifiers for PoE 1 Lioneye's Fall", () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_29',
      classStartNodeIds: { ranger: 1 },
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        61834: mkNode(61834, 'Jewel Socket', 'jewel', 0, 0),
        54791: mkNode(54791, 'Claws of the Magpie', 'notable', 1200, 0, [
          'Claw Attacks deal 25% increased Damage with Hits and Ailments',
          '10% increased Attack Speed with Claws',
        ]),
        27788: mkNode(27788, 'Blood Drinker', 'notable', 500, 0, [
          '10% increased maximum Life',
        ]),
        99999: mkNode(99999, 'Far Claw Node', 'notable', 1700, 0, [
          'Claw Attacks deal 30% increased Damage with Hits and Ailments',
        ]),
      },
    };
    const lioneye = mkItem({
      id: 'lf-1',
      name: "Lioneye's Fall",
      baseName: 'Viridian Jewel',
      rarity: 'UNIQUE',
      explicits: ['Melee and Melee Weapon Type modifiers in Radius are Transformed to Bow Modifiers'],
      rawText: 'Rarity: UNIQUE\nLioneye\'s Fall\nViridian Jewel\nRadius: Medium',
    });

    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 61834, jewel: lioneye }],
      tree,
      new Set([1, 61834, 54791, 27788, 99999]),
      1,
    );
    expect(res.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'lioneyes-fall', radiusLabel: 'Medium', radiusPx: 1440 }),
      ]),
    );
    // Claws of the Magpie (1200px <= 1440px): Claw Damage +25% & Claw Speed +10% negated and converted to Bow!
    const bowDmg = res.addedMods.find((m) => m.name === 'Damage' && m.value === 25);
    const bowSpd = res.addedMods.find((m) => m.name === 'Speed' && m.value === 10);
    expect(bowDmg).toBeDefined();
    expect(bowDmg!.flags & 4096).not.toBe(0); // ModFlag.Bow = 1 << 12 = 4096
    expect(bowDmg!.flags & (1 << 19)).toBe(0); // ModFlag.Claw stripped
    expect(bowSpd).toBeDefined();
    expect(bowSpd!.flags & 4096).not.toBe(0);
    // Negation mods present so original Claw mods cancel out
    expect(res.addedMods.some((m) => m.name === 'Damage' && m.value === -25)).toBe(true);
    expect(res.addedMods.some((m) => m.name === 'Speed' && m.value === -10)).toBe(true);
    // Out-of-radius (1700px) and non-melee Life nodes are NOT transformed
    expect(res.addedMods.some((m) => m.name === 'Life')).toBe(false);
    expect(res.addedMods.some((m) => Math.abs(Number(m.value)) === 30)).toBe(false);
  });

  it('evaluates PoE 1 Unnatural Instinct (Small 960px default) overlapping The Light of Meaning and Timeless Jewels (Elegant Hubris / Lethal Pride)', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      classStartNodeIds: { Scion: 1 },
      nodes: {
        1: mkNode(1, 'Scion', 'start', 0, 0),
        10: mkNode(10, 'UI Socket', 'jewel', 0, 0),
        20: mkNode(20, 'LoM Socket', 'jewel', 400, 0),
        30: mkNode(30, 'LP Socket', 'jewel', -400, 0),
        // Allocated small inside UI Small radius (500px <= 960px): suppressed by UI and excluded from LoM
        101: mkNode(101, 'Dexterity', 'small', 500, 0, ['+10 to Dexterity']),
        // Unallocated small inside UI (600px <= 960px), LoM (200px <= 1800px), AND LP (1000px <= 1800px):
        // granted by UI + receives LoM bonus + receives LP +4 Str!
        102: mkNode(102, 'Life Small', 'small', 600, 0, ['5% increased maximum Life']),
        // Unallocated small at 1100px from UI (> 960px Small radius, <= 1440px Medium): must NOT be granted!
        103: mkNode(103, 'Outside Small Radius', 'small', 1100, 0, ['+10 to Dexterity']),
        // Allocated notable inside LoM radius (800px from LoM): included in LoM
        104: mkNode(104, 'Constitution', 'notable', 1200, 0, ['10% increased maximum Life']),
      },
    };
    const unnatural = mkItem({
      id: 'ui-1',
      name: 'Unnatural Instinct',
      baseName: 'Viridian Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Allocated Small Passive Skills in Radius grant nothing',
        'Grants all bonuses of Unallocated Small Passive Skills in Radius',
      ],
      // Intentionally omit `Radius: Small` header to verify default Small (960px) radius
      rawText: 'Rarity: UNIQUE\nUnnatural Instinct\nViridian Jewel',
    });
    const lightOfMeaning = mkItem({
      id: 'lom-1',
      name: 'The Light of Meaning',
      baseName: 'Prismatic Jewel',
      rarity: 'UNIQUE',
      explicits: ['Passive Skills in Radius also grant 3% increased maximum Energy Shield'],
    });
    const lethalPride = mkItem({
      id: 'lp-1',
      name: 'Lethal Pride',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Commanded leadership over 12000 warriors under Kaom',
        'Passives in radius are Conquered by the Karui',
      ],
    });

    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 10, jewel: unnatural },
        { nodeId: 20, jewel: lightOfMeaning },
        { nodeId: 30, jewel: lethalPride },
      ],
      tree,
      new Set([1, 10, 20, 30, 101, 104]),
      1,
    );

    // 1. Node 101 suppressed; node 103 (1100px > 960px) NOT granted
    expect(res.suppressedNodeIds.has(101)).toBe(true);
    const uiEntry = res.addedStatLines.find((e) => e.source.includes('Unnatural Instinct'));
    expect(uiEntry?.lines).toEqual(['5% increased maximum Life']);

    // 2. Lethal Pride +4 Str granted on unallocated small 102 via Unnatural Instinct
    expect(res.addedMods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Str', type: 'BASE', value: 4 }),
      ]),
    );

    // 3. The Light of Meaning counts 2 passives: allocated notable 104 + UI-granted unallocated small 102
    //    (excludes UI-suppressed allocated small 101!)
    const lomEntry = res.addedStatLines.find((e) => e.source.includes('The Light of Meaning'));
    expect(lomEntry?.lines).toEqual([
      '3% increased maximum Energy Shield',
      '3% increased maximum Energy Shield',
    ]);
  });

  it('excludes PoE 2 non-tree Sinister jewel sockets from The Adorned scaling even without Voices in active sockets (PoB 2 CalcSetup.lua:120-126)', () => {
    // Build a >50-node PoE 2 tree so isFullTree is true
    const nodeMap: Record<number, PassiveNode> = {
      1: mkNode(1, 'Start', 'start', 0, 0),
      46882: mkNode(46882, 'Jewel Socket', 'jewel', 200, 0),
      7960: mkNode(7960, 'Jewel Socket', 'jewel', 400, 0),
    };
    for (let i = 100; i < 160; i++) {
      nodeMap[i] = mkNode(i, `Small ${i}`, 'small', i * 10, 50, ['+5 to Dexterity']);
    }
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      nodes: nodeMap,
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: 0, maxX: 2000, minY: -500, maxY: 500 },
    };
    const adorned = mkItem({
      id: 'adorned',
      name: 'The Adorned',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      corrupted: true,
      explicits: [
        '45% increased Effect of Jewel Socket Passive Skills',
        'containing Corrupted Rare Jewels',
      ],
    });
    const normalRare = mkItem({
      id: 'normal-rare',
      name: 'Loath Curio',
      baseName: 'Emerald',
      rarity: 'RARE',
      corrupted: true,
      explicits: ['34% increased Critical Damage Bonus for Attack Damage'],
    });
    const sinisterRare = mkItem({
      id: 'sinister-rare',
      name: 'Apocalypse Creed',
      baseName: 'Emerald',
      rarity: 'RARE',
      corrupted: true,
      explicits: ['33% increased Critical Damage Bonus for Attack Damage'],
    });
    const build = mkBuild({
      game: 'poe2',
      tree: {
        title: 'Main',
        treeVersion: '0_5',
        allocatedNodeIds: [1, 46882, 7960],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: {
          46882: 'adorned',
          7960: 'normal-rare',
          11184: 'sinister-rare', // Sinister socket absent from base tree (no Voices present)
        },
      },
      items: {
        adorned,
        'normal-rare': normalRare,
        'sinister-rare': sinisterRare,
      },
    });

    const activeSockets = resolveActiveSocketedJewels(build, tree, new Set([1, 46882, 7960]));
    const allJewels = activeSockets.map((s) => s.jewel);

    const normalScale = computeJewelEffectScale(normalRare, allJewels, 'poe2');
    const sinisterScale = computeJewelEffectScale(sinisterRare, allJewels, 'poe2');

    expect(normalScale.globalScale).toBeCloseTo(1.45, 4);
    expect(sinisterScale.globalScale).toBe(1);
  });

  it('scales Grand Spectrum jewels by socketed count (capped at 3) across PoE 1 & PoE 2', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket', 'jewel', 200, 0),
        20: mkNode(20, 'Jewel Socket', 'jewel', 400, 0),
        30: mkNode(30, 'Jewel Socket', 'jewel', 600, 0),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: 0, maxX: 1000, minY: -500, maxY: 500 },
    };
    const gs1 = mkItem({
      id: 'gs1',
      name: 'Grand Spectrum',
      baseName: 'Ruby',
      rarity: 'UNIQUE',
      explicits: ['2% increased Maximum Life per socketed Grand Spectrum'],
    });
    const gs2 = mkItem({
      id: 'gs2',
      name: 'Grand Spectrum',
      baseName: 'Sapphire',
      rarity: 'UNIQUE',
      explicits: ['2% increased Spirit per socketed Grand Spectrum'],
    });
    const gs3 = mkItem({
      id: 'gs3',
      name: 'Grand Spectrum',
      baseName: 'Emerald',
      rarity: 'UNIQUE',
      explicits: ['+7% to all Elemental Resistances per socketed Grand Spectrum'],
    });

    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 10, jewel: gs1 },
        { nodeId: 20, jewel: gs2 },
        { nodeId: 30, jewel: gs3 },
      ],
      tree,
      new Set([1, 10, 20, 30]),
      1,
    );

    const allLines = res.addedStatLines.flatMap((e) => e.lines);
    expect(allLines).toContain('6% increased Maximum Life');
    expect(allLines).toContain('6% increased Spirit');
    expect(allLines).toContain('+21% to all Elemental Resistances');
  });

  it('transforms Life INC to Mana INC at 200% for PoE 1 Healthy Mind and Life INC to ES INC for Energy From Within (ModParser.lua:6288-6293)', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_28',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket', 'jewel', 0, 0),
        101: mkNode(101, 'Life Node', 'small', 400, 0, ['5% increased maximum Life']),
        102: mkNode(102, 'Notable Life', 'notable', 600, 0, ['10% increased maximum Life']),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000 },
    };
    const healthyMind = mkItem({
      id: 'hm-1',
      name: 'Healthy Mind',
      baseName: 'Cobalt Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Radius: Large',
        'Increases and Reductions to Life in Radius are Transformed to apply to Mana at 200% of their value',
      ],
    });

    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 10, jewel: healthyMind }],
      tree,
      new Set([1, 10, 101, 102]),
      1,
    );

    const lifeDelta = res.addedMods
      .filter((m) => m.name === 'Life' && m.type === 'INC')
      .reduce((s, m) => s + Number(m.value), 0);
    const manaDelta = res.addedMods
      .filter((m) => m.name === 'Mana' && m.type === 'INC')
      .reduce((s, m) => s + Number(m.value), 0);
    expect(lifeDelta).toBe(-15);
    expect(manaDelta).toBe(30);
  });

  it('honors Tattoo nodeOverrides on unallocated small passives granted by PoE 1 Unnatural Instinct', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_28',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket', 'jewel', 0, 0),
        101: mkNode(101, 'Dexterity', 'small', 400, 0, ['+10 to Dexterity']),
        102: mkNode(102, 'Dexterity', 'small', 500, 0, ['+10 to Dexterity']),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000 },
    };
    const unnatural = mkItem({
      id: 'ui-1',
      name: 'Unnatural Instinct',
      baseName: 'Viridian Jewel',
      rarity: 'UNIQUE',
      explicits: [
        'Radius: Small',
        'Allocated Small Passive Skills in Radius grant nothing',
        'Grants all bonuses of Unallocated Small Passive Skills in Radius',
      ],
    });

    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 10, jewel: unnatural }],
      tree,
      new Set([1, 10]),
      1,
      undefined,
      {
        101: { name: 'Tattoo of the Ramako Sniper', stats: ['5% increased Projectile Speed'] },
      },
    );

    const uiEntry = res.addedStatLines.find((e) => e.source.includes('Unnatural Instinct'));
    // Node 101 grants its Tattoo stat instead of +10 to Dexterity; node 102 keeps +10 to Dexterity
    expect(uiEntry?.lines).toEqual(['5% increased Projectile Speed', '+10 to Dexterity']);
  });

  it('resolves PoE 1 off-tree Blight-only anoints (Force of Darkness, Tranquility) and hidden Forbidden Flame/Flesh notables (Indomitable Resolve)', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket 1', 'jewel', 200, 0),
        11: mkNode(11, 'Jewel Socket 2', 'jewel', 400, 0),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 },
    };
    const amulet = mkItem({
      id: 'amulet-1',
      name: 'Chaos Amulet',
      baseName: 'Onyx Amulet',
      slotType: 'Amulet',
      implicits: ['Allocates Force of Darkness', 'Allocates Tranquility'],
    });
    const ffFlame = mkItem({
      id: 'ff-flame',
      name: 'Forbidden Flame',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: ['Allocates Indomitable Resolve if you have the matching modifier on Forbidden Flesh'],
    });
    const ffFlesh = mkItem({
      id: 'ff-flesh',
      name: 'Forbidden Flesh',
      baseName: 'Cobalt Jewel',
      rarity: 'UNIQUE',
      explicits: ['Allocates Indomitable Resolve if you have the matching modifier on Forbidden Flame'],
    });
    const build = mkBuild({
      game: 'poe1',
      name: 'OffTreeNotablesTest',
      classId: 'marauder',
      ascendancyId: 'juggernaut',
      level: 95,
      activeWeaponSet: 1,
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: [1, 10, 11],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: { 10: 'ff-flame', 11: 'ff-flesh' },
      },
      items: { 'amulet-1': amulet, 'ff-flame': ffFlame, 'ff-flesh': ffFlesh },
      equipped: { Amulet: 'amulet-1' },
    });

    const granted = collectAllocatedAnointNodes(build, tree, new Set([1, 10, 11]));
    const byName = new Map(granted.map((n) => [n.name.en, n.stats]));
    expect(byName.get('Force of Darkness')).toEqual(['Damage Penetrates 15% Chaos Resistance']);
    expect(byName.get('Tranquility')).toEqual([
      '5% increased maximum Energy Shield',
      'Transfiguration of Soul',
    ]);
    expect(byName.get('Indomitable Resolve')).toEqual([
      'Deal 10% less Damage',
      'Take 25% less Damage',
    ]);
  });

  it('excludes allocated Keystones from PoE 1 The Light of Meaning radius count (ModParser.lua:6407)', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket', 'jewel', 0, 0),
        101: mkNode(101, 'Small Int', 'small', 400, 0, ['+10 to Intelligence']),
        102: mkNode(102, 'Notable ES', 'notable', 600, 0, ['10% increased maximum Energy Shield']),
        103: mkNode(103, 'Chaos Inoculation', 'keystone', 800, 0, ['Maximum Life becomes 1']),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000 },
    };
    const lom = mkItem({
      id: 'lom-1',
      name: 'The Light of Meaning',
      baseName: 'Prismatic Jewel',
      rarity: 'UNIQUE',
      explicits: ['Radius: Large', 'Passive Skills in Radius also grant 3% increased Energy Shield'],
    });

    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 10, jewel: lom }],
      tree,
      new Set([1, 10, 101, 102, 103]),
      1,
    );
    const lomLines = res.addedStatLines.flatMap((e) => e.lines);
    // Only small (101) + notable (102) count; keystone (103) is excluded per ModParser.lua:6407
    expect(lomLines).toEqual([
      '3% increased Energy Shield',
      '3% increased Energy Shield',
    ]);
  });

  it('resolves PoE 2 off-tree Distilled Emotion anoint notables (Paragon, Grace of the Ancestors, Dominion)', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 },
    };
    const amulet = mkItem({
      id: 'amulet-poe2',
      name: 'Gemling Amulet',
      baseName: 'Solar Amulet',
      slotType: 'Amulet',
      implicits: ['Allocates Paragon', 'Allocates Grace of the Ancestors'],
    });
    const build = mkBuild({
      game: 'poe2',
      name: 'Poe2OffTreeAnointTest',
      classId: 'mercenary',
      ascendancyId: 'gemling_legionnaire',
      level: 95,
      activeWeaponSet: 1,
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [1],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
      items: { 'amulet-poe2': amulet },
      equipped: { Amulet: 'amulet-poe2' },
    });

    const granted = collectAllocatedAnointNodes(build, tree, new Set([1]));
    const byName = new Map(granted.map((n) => [n.name.en, n.stats]));
    expect(byName.get('Paragon')).toEqual(['+5% to Quality of all Skills', '+5 to all Attributes']);
    expect(byName.get('Grace of the Ancestors')).toEqual([
      '10% increased Attack Speed',
      'Every Rage also grants 1% increased Evasion Rating',
    ]);
  });

  it('handles PoE 2 "effect of Suffix/Prefix Modifiers" wording and normalizes Chinese inner clauses on Time-Lost radius jewels', () => {
    const jewel = mkItem({
      id: 'j-suffix-mod',
      name: 'WeGame Jewel',
      baseName: 'Emerald',
      rarity: 'RARE',
      explicits: ['50% increased effect of Suffix Modifiers', '10% increased Attack Speed'],
    });
    const scale = computeJewelEffectScale(jewel, [jewel], 'poe2');
    expect(scale.suffixScale).toBeCloseTo(1.5, 4);

    const tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 },
      nodes: {
        1: mkNode(1, 'Jewel Socket', 'jewel', 0, 0, []),
        2: mkNode(2, 'Notable A', 'notable', 300, 0, ['10% increased Damage']),
        3: mkNode(3, 'Small A', 'small', 400, 0, ['5% increased Damage']),
      },
      groups: {},
      classStartNodeIds: {},
    };
    const tlJewel = mkItem({
      id: 'j-timelost-cn',
      name: 'Time-Lost Emerald',
      baseName: 'Time-Lost Emerald',
      rarity: 'RARE',
      explicits: [
        'Notable Passive Skills in Radius also grant 投射物速度提高 3%',
        'Small Passive Skills in Radius also grant 能量护盾上限提高 3%',
      ],
    });
    const res = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 1, jewel: tlJewel }],
      tree,
      new Set([1, 2, 3]),
      1,
    );
    const lines = res.addedStatLines.flatMap((e) => e.lines);
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/increased Projectile Speed/i),
        expect.stringMatching(/increased maximum Energy Shield/i),
      ]),
    );

    // Chinese "将范围升级为极大型" upgrades PoE 2 Time-Lost radius from Medium (1150px) to Very Large (1800px)
    const farTree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      bounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000 },
      nodes: {
        1: mkNode(1, 'Jewel Socket', 'jewel', 0, 0, []),
        2: mkNode(2, 'Far Notable', 'notable', 1500, 0, ['10% increased Damage']),
      },
      groups: {},
      classStartNodeIds: {},
    };
    const zhVeryLargeJewel = mkItem({
      id: 'j-timelost-zh-vl',
      name: '精魂光芒',
      baseName: '失落的翡翠',
      rarity: 'RARE',
      explicits: [
        '将范围升级为极大型',
        'Notable Passive Skills in Radius also grant 8% increased Critical Strike Chance',
      ],
    });
    const farRes = evaluateRadiusAndDistanceJewels(
      [{ nodeId: 1, jewel: zhVeryLargeJewel }],
      farTree,
      new Set([1, 2]),
      1,
    );
    expect(farRes.details[0]?.radiusLabel).toBe('Very Large');
    expect(farRes.addedStatLines.flatMap((e) => e.lines)).toContain('8% increased Critical Strike Chance');
  });

  it('counts Lethal Pride LUT +20 Strength on overlapping unallocated Notables for Transcendent Flesh Crit Multi', () => {
    const prevDataset = getTimelessJewelData('poe1');
    const lutFile = 'timeless/test-lp-transcendent.bin';
    try {
      registerTimelessJewelData('poe1', {
        game: 'poe1',
        reachableNodeIds: [37078],
        jewels: {
          lethal_pride: {
            name: 'Lethal Pride',
            file: lutFile,
            numNodes: 1,
            numSeeds: 1,
            minSeed: 12315,
            maxSeed: 12315,
            seedStep: 1,
          },
        },
        legionPassives: {
          '1': { dn: 'Add Strength', kind: 'addition', sd: ['+20 to Strength'] },
        },
      } as any);
      registerTimelessLutBuffer(lutFile, new Uint8Array([1]));

      const tree: PassiveTreeData = {
        game: 'poe1',
        version: '3_28',
        bounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000 },
        nodes: {
          6230: mkNode(6230, 'Jewel Socket', 'jewel', -770, -437),
          48768: mkNode(48768, 'Jewel Socket', 'jewel', 776, -439),
          37078: mkNode(37078, 'Path of the Savant', 'notable', 0, -437, ['+20 to Intelligence']),
          16775: mkNode(16775, 'Strength', 'small', -770, 0, ['+10 to Strength']),
        },
        groups: {},
        classStartNodeIds: {},
      };
      const tf = mkItem({
        id: 'tf-1',
        name: 'Transcendent Flesh',
        baseName: 'Crimson Jewel',
        rarity: 'UNIQUE',
        explicits: ['+7% to Critical Strike Multiplier per 10 Strength on Unallocated Passives in Radius'],
        rawText: 'Rarity: UNIQUE\nTranscendent Flesh\nCrimson Jewel\nRadius: Medium',
      });
      const lp = mkItem({
        id: 'lp-1',
        name: 'Lethal Pride',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        explicits: [
          'Commanded leadership over 12315 warriors under Kaom',
          'Passives in radius are Conquered by the Karui',
        ],
        rawText: 'Rarity: UNIQUE\nLethal Pride\nTimeless Jewel\nRadius: Large',
      });

      const res = evaluateRadiusAndDistanceJewels(
        [
          { nodeId: 6230, jewel: tf },
          { nodeId: 48768, jewel: lp },
        ],
        tree,
        new Set([6230, 48768]),
        1,
      );
      const tfLines = res.addedStatLines.find((s) => s.source.includes('Transcendent Flesh'))?.lines ?? [];
      // 10 Str (small 16775) + 2 Str (LP on small 16775? outside LP 1800px: dist=1607 <= 1800 -> +2) + 20 Str (LP LUT on notable 37078) = 32 Str -> floor(7 * 32 / 10) = +22% Crit Multi!
      expect(tfLines).toContain('+22% to Critical Strike Multiplier');
    } finally {
      if (prevDataset) registerTimelessJewelData('poe1', prevDataset);
    }
  });

  it('retains a Small expansion sub-socket (e.g. 41876) when a Medium Cluster Jewel is socketed directly into an outer Large socket (21984)', () => {
    const nodes: Record<number, PassiveNode> = {};
    for (let i = 1; i <= 60; i++) {
      nodes[i] = mkNode(i, `Node ${i}`, 'small', i * 10, 0);
    }
    nodes[21984] = mkNode(21984, 'Outer Jewel Socket', 'jewel', 0, 0);
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_26',
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 },
      nodes,
      groups: {},
      classStartNodeIds: { Templar: 1 },
    };
    const medCluster = mkItem({
      id: 'med-cluster',
      name: 'Ghoul Spark',
      baseName: 'Medium Cluster Jewel',
      rarity: 'RARE',
      explicits: ['Adds 4 Passive Skills', '1 Added Passive Skill is a Jewel Socket'],
    });
    const splitPers = mkItem({
      id: 'sp-41876',
      name: 'Split Personality',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: ['+5 to Intelligence', '+5 to maximum Mana'],
    });
    const build = {
      id: 'b-med-sub',
      name: 'Test',
      game: 'poe1',
      level: 95,
      classId: 'Templar',
      ascendancyId: 'Hierophant',
      activeWeaponSet: 1,
      tree: {
        title: 'Main',
        treeVersion: '3_26',
        allocatedNodeIds: [1, 21984],
        socketedJewels: { 21984: 'med-cluster', 41876: 'sp-41876' },
      },
      items: { 'med-cluster': medCluster, 'sp-41876': splitPers },
      equipped: {},
      skills: [],
      config: {} as Build['config'],
    } as unknown as Build;
    const resolved = resolveActiveSocketedJewels(build, tree, new Set([1, 21984]));
    expect(resolved.some((r) => r.nodeId === 41876 && r.jewel.id === 'sp-41876')).toBe(true);
  });

  it("evaluates Chieftain Ngamahu, Flame's Advance (+4 Str & damage-to-Fire transform) on Non-Unique Jewels in Basic/Large sockets while excluding Unique jewels and Medium/Small cluster sub-sockets", () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_29',
      bounds: { minX: -3000, maxX: 3000, minY: -3000, maxY: 3000 },
      classStartNodeIds: { Marauder: 1 },
      groups: {},
      nodes: {
        1: { ...mkNode(1, 'Marauder', 'start', 0, 0), classStartId: 'Marauder' },
        50692: {
          ...mkNode(50692, "Ngamahu, Flame's Advance", 'notable', -2500, -2500, [
            'Non-Unique Jewels cause Increases and Reductions to other Damage Types in a Large Radius to be Transformed to apply to Fire Damage',
            'Non-Unique Jewels cause Small and Notable Passive Skills in a Large Radius to\nalso grant +4 to Strength',
          ]),
          ascendancyId: 'Chieftain',
        },
        // Main-tree Basic Jewel Socket with a Magic Eye Jewel
        100: mkNode(100, 'Basic Jewel Socket', 'jewel', 0, 0),
        // Cluster sub-socket (Medium Jewel Socket) with a Magic Eye Jewel — MUST NOT have a radius!
        101: mkNode(101, 'Medium Jewel Socket', 'jewel', 100, 0),
        // Main-tree Basic Jewel Socket with a Unique Jewel — MUST NOT trigger Ngamahu!
        102: mkNode(102, 'Basic Jewel Socket', 'jewel', 200, 0),
        // Passives inside Large radius (1800px) of socket 100
        10: mkNode(10, 'Cold Node', 'small', 400, 0, ['12% increased Cold Damage']),
        11: mkNode(11, 'Phys Notable', 'notable', 800, 0, ['25% increased Physical Damage']),
        12: mkNode(12, 'Keystone', 'keystone', 500, 0, ['Resolute Technique']),
        // Passive outside Large radius (> 1800px)
        13: mkNode(13, 'Far Node', 'small', 2500, 0, ['10% increased Lightning Damage']),
      },
    };
    const magicJewel = mkItem({
      id: 'j-magic',
      name: 'Sapphire Ghastly Eye Jewel',
      baseName: 'Ghastly Eye Jewel',
      rarity: 'MAGIC',
      explicits: ['+10 to Intelligence'],
    });
    const clusterMagicJewel = mkItem({
      id: 'j-cluster-magic',
      name: 'Murderous Eye Jewel',
      baseName: 'Murderous Eye Jewel',
      rarity: 'MAGIC',
      explicits: ['+10 to Dexterity'],
    });
    const uniqueJewel = mkItem({
      id: 'j-unique',
      name: 'The Adorned',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: ['100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels'],
    });
    const alloc = new Set([1, 50692, 100, 101, 102, 10, 11, 12, 13]);
    const res = evaluateRadiusAndDistanceJewels(
      [
        { nodeId: 100, jewel: magicJewel },
        { nodeId: 101, jewel: clusterMagicJewel },
        { nodeId: 102, jewel: uniqueJewel },
      ],
      tree,
      alloc,
      1,
    );
    // Only socket 100 (Basic Jewel Socket, Magic) grants +4 Str to nodes 10 (small) & 11 (notable) = +8 Str!
    // Node 12 (keystone), node 13 (out of radius), socket 101 (Medium Jewel Socket), socket 102 (Unique) excluded.
    const strMods = res.addedMods.filter((m) => m.name === 'Str' && m.type === 'BASE');
    expect(strMods.reduce((s, m) => s + Number(m.value), 0)).toBe(8);
    // Damage transform converts 12% Cold + 25% Physical -> +37% FireDamage (and subtracts -12% Cold, -25% Phys)
    const fireInc = res.addedMods
      .filter((m) => m.name === 'FireDamage' && m.type === 'INC')
      .reduce((s, m) => s + Number(m.value), 0);
    const coldInc = res.addedMods
      .filter((m) => m.name === 'ColdDamage' && m.type === 'INC')
      .reduce((s, m) => s + Number(m.value), 0);
    const physInc = res.addedMods
      .filter((m) => m.name === 'PhysicalDamage' && m.type === 'INC')
      .reduce((s, m) => s + Number(m.value), 0);
    expect(fireInc).toBe(37);
    expect(coldInc).toBe(-12);
    expect(physInc).toBe(-25);
  });

  it('activates Scion Ascendant choice notables, CN/TW Forbidden pairs, special ascendancy lines, and hidden Forbidden notables in calculateBuild', () => {
    const scionBerserker: PassiveNode = {
      id: 4194,
      name: { en: 'Berserker', zh: '暴徒', zhTw: '暴徒' },
      kind: 'small',
      x: -7000,
      y: 7000,
      stats: ['10% more Damage', '10% increased Attack Speed'],
      adjacent: [],
      ascendancyId: 'Ascendant',
    };
    const mastermind: PassiveNode = {
      id: 48807,
      name: { en: 'Mastermind of Discord', zh: '纷争主宰', zhTw: '紛爭主宰' },
      kind: 'notable',
      x: 500,
      y: -9000,
      stats: ['Exposure you inflict applies an extra -25% to the affected Resistance'],
      adjacent: [],
      ascendancyId: 'Elementalist',
    };
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket 1', 'jewel', 200, 0),
        11: mkNode(11, 'Jewel Socket 2', 'jewel', 400, 0),
        12: mkNode(12, 'Jewel Socket 3', 'jewel', 600, 0),
        13: mkNode(13, 'Jewel Socket 4', 'jewel', 800, 0),
        4194: scionBerserker,
        48807: mastermind,
      },
      groups: {},
      classStartNodeIds: { Witch: 1, Scion: 1 },
      bounds: { minX: -10000, maxX: 10000, minY: -10000, maxY: 10000 },
    };

    const flameScion = mkItem({
      id: 'ff-scion-flame',
      name: 'Forbidden Flame',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: ['若禁断之肉上有匹配的词缀，则配置 暴徒'],
    });
    const fleshScion = mkItem({
      id: 'ff-scion-flesh',
      name: 'Forbidden Flesh',
      baseName: 'Cobalt Jewel',
      rarity: 'UNIQUE',
      explicits: ['Allocates Berserker if you have the matching modifier on Forbidden Flame.'],
    });
    const flameHarness = mkItem({
      id: 'ff-htv-flame',
      name: 'Forbidden Flame',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      explicits: ['Allocates Harness the Void if you have the matching modifier on Forbidden Flesh'],
    });
    const fleshHarness = mkItem({
      id: 'ff-htv-flesh',
      name: 'Forbidden Flesh',
      baseName: 'Cobalt Jewel',
      rarity: 'UNIQUE',
      explicits: ['Allocates Harness the Void if you have the matching modifier on Forbidden Flame'],
    });

    const build = mkBuild({
      game: 'poe1',
      classId: 'Scion',
      ascendancyId: 'Ascendant',
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: [1, 10, 11, 12, 13],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: {
          10: 'ff-scion-flame',
          11: 'ff-scion-flesh',
          12: 'ff-htv-flame',
          13: 'ff-htv-flesh',
        },
      },
      items: {
        'ff-scion-flame': flameScion,
        'ff-scion-flesh': fleshScion,
        'ff-htv-flame': flameHarness,
        'ff-htv-flesh': fleshHarness,
      },
    });

    const granted = collectAllocatedAnointNodes(build, tree, new Set([1, 10, 11, 12, 13]));
    expect(granted.map((n) => n.name.en)).toEqual(['Berserker', 'Harness the Void']);

    // Verify all hidden Forbidden notable stat lines parse into canonical Mods
    const harnessMods = parseModLines(granted[1]!.stats, 'Anoint: Harness the Void', { game: 'poe1' });
    const totalExtraChaos = harnessMods
      .filter((m) => m.name === 'NonChaosDamageGainAsChaos')
      .reduce((sum, m) => sum + Number(m.value), 0);
    expect(totalExtraChaos).toBeCloseTo(20.25, 4);

    expect(
      parseModLines(
        ['45% of Chaos Damage taken as Fire Damage', '45% of Chaos Damage taken as Lightning Damage'],
        'Anoint: Searing Purity',
        { game: 'poe1' },
      ),
    ).toEqual([
      expect.objectContaining({ name: 'ChaosDamageTakenAsFire', type: 'BASE', value: 45 }),
      expect.objectContaining({ name: 'ChaosDamageTakenAsLightning', type: 'BASE', value: 45 }),
    ]);

    expect(
      parseModLines(
        ['25% of Damage taken Recouped as Life, Mana and Energy Shield'],
        'Anoint: Nine Lives',
        { game: 'poe1' },
      ),
    ).toEqual([
      expect.objectContaining({ name: 'LifeRecoup', type: 'BASE', value: 25 }),
      expect.objectContaining({ name: 'ManaRecoup', type: 'BASE', value: 25 }),
      expect.objectContaining({ name: 'EnergyShieldRecoup', type: 'BASE', value: 25 }),
    ]);

    expect(
      parseModLines(
        [
          'Final Repeat of Attack Skills deals 60% more Damage',
          'Non-Travel Attack Skills Repeat an additional Time',
        ],
        'Anoint: Fatal Flourish',
        { game: 'poe1' },
      ),
    ).toEqual([
      expect.objectContaining({ name: 'RepeatFinalDamage', type: 'MORE', value: 60 }),
      expect.objectContaining({ name: 'RepeatCount', type: 'BASE', value: 1 }),
    ]);

    expect(
      parseModLines(
        ['Non-Damaging Elemental Ailments you inflict have 100% more Effect'],
        'Anoint: Fury of Nature',
        { game: 'poe1' },
      ),
    ).toEqual([
      expect.objectContaining({ name: 'NonDamagingAilmentEffect', type: 'MORE', value: 100 }),
    ]);

    // End-to-end calculateBuild check on official 3.30 tree: Forbidden Flame + Flesh for Mastermind of Discord increases Fire Exposure DPS!
    const prevTree = getTreeForGame('poe1', '3_30');
    const rawOfficial = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, '../../../apps/web/public/data/poe1-tree-3_30.json'),
        'utf8',
      ),
    );
    registerTreeData(hydrateCompactTree(rawOfficial));
    try {
      const baseSpellBuild = mkBuild({
        game: 'poe1',
        classId: 'Witch',
        ascendancyId: 'Occultist',
        skills: [
          {
            id: 'sg1',
            label: 'Main',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg1',
        config: {
          ...build.config,
          enemyFireExposure: true,
          enemyFireResist: 50,
        },
        tree: {
          title: 'Default',
          treeVersion: '3_30',
          allocatedNodeIds: [26725, 61834],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          masteryEffects: {},
          socketedJewels: {},
        },
        items: {},
      });
      const baseOut = calculateBuild(baseSpellBuild);
      const withMastermindPair = calculateBuild({
        ...baseSpellBuild,
        items: {
          f1: mkItem({
            id: 'f1',
            name: 'Forbidden Flame',
            baseName: 'Crimson Jewel',
            rarity: 'UNIQUE',
            explicits: ['Allocates Mastermind of Discord if you have the matching modifier on Forbidden Flesh'],
          }),
          f2: mkItem({
            id: 'f2',
            name: 'Forbidden Flesh',
            baseName: 'Cobalt Jewel',
            rarity: 'UNIQUE',
            explicits: ['Allocates Mastermind of Discord if you have the matching modifier on Forbidden Flame'],
          }),
        },
        tree: {
          ...baseSpellBuild.tree,
          socketedJewels: { 26725: 'f1', 61834: 'f2' },
        },
      });
      expect(withMastermindPair.offence.totalDps).toBeGreaterThan(baseOut.offence.totalDps);
    } finally {
      registerTreeData(prevTree);
    }
  });
});
