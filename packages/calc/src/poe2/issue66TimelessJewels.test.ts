import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PassiveNode } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, registerTreeData, setLatestTreeVersion } from '@webpob/data';
import { buildToPobXml, parseCharacterJsonToBuild, parseItemText, xmlToBuild } from '@webpob/codec';
import {
  localizeStatLine, matchPoe2TimelessNotable, normalizeStatLineToPoe2En, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS,
} from '@webpob/i18n';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { getJewelRadiusPx, resolveActiveSocketedJewels, scaleStatLineNumeric } from '../jewelAndTreeSetup.js';
import { parseModLines } from '../modParser.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { evaluateTimelessJewels, filterActiveHistoricJewels, filterActivePoe2NodeOverrides, isHistoricTimelessJewel } from '../timelessTreeRuntime.js';
import { buildPoe2TimelessJewelItemText } from './poe2TimelessJewelFinder.js';

const data = JSON.parse(readFileSync(new URL(
  '../../../../apps/web/public/data/poe2-timeless-jewels.json', import.meta.url,
), 'utf8')) as {
  legionPassives: Record<string, { id: string; dn: string; dnZh: string; dnZhTw: string; sd: string[] }>;
  conquerorKeystones: { keystoneId: string; conqueror: string; name: string; nameZh: string; nameZhTw: string; stats: string[] }[];
};
const passives = Object.values(data.legionPassives);
const notables = passives.filter(row => /^(kalguur|abyss)_notable/.test(row.id));
const keystones = passives.filter(row => /^(kalguur|abyss)_keystone/.test(row.id));
function override(id: string) {
  const row = passives.find(p => p.id === id)!;
  return { name: row.dn, stats: row.sd };
}

function buildAtSocket(conqueror: 'medved' | 'amanamu') {
  const snapshot = snapshots.find(s => s.id.endsWith(conqueror + '-38615'))!;
  return xmlToBuild(snapshot.xml);
}

beforeAll(() => {
  registerOracleData();
  setLatestTreeVersion('poe2', '1_0');
});

describe('PoE 2 1.0 Timeless Jewel catalog', () => {
  it('covers every Kalguur and Abyssal notable and conqueror keystone', () => {
    const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => prefix + (i + 1));
    expect(notables.map(row => row.id).sort()).toEqual([...ids('kalguur_notable', 37), ...ids('abyss_notable_', 30)].sort());
    expect(keystones.map(row => row.id).sort()).toEqual([...ids('kalguur_keystone_', 3), ...ids('abyss_keystone_', 5)].sort());
    expect(data.conquerorKeystones.map(row => row.keystoneId).sort()).toEqual(keystones.map(row => row.id).sort());
  });

  it('localizes every name and stat and detects lost parser coverage per line', () => {
    const unparsed: string[] = [];
    const markup = /\[[^\]]*\|[^\]]*\]|\{\d+\}/;
    for (const { id, dn, dnZh, dnZhTw, sd } of [...notables, ...keystones]) {
      expect(dn.trim(), id).not.toBe('');
      for (const name of [dnZh, dnZhTw]) expect(name, id).toMatch(/\p{Script=Han}/u);
      for (const name of [dn, dnZh, dnZhTw]) expect(name, id).not.toMatch(markup);
      expect(sd.length, id).toBeGreaterThan(0);
      expect(parseModLines(sd, id, { game: 'poe2' }), id).not.toHaveLength(0);
      for (const stat of sd) {
        expect(stat, id).not.toMatch(markup);
        const mods = parseModLines([stat], id, { game: 'poe2' });
        if (!mods.length) unparsed.push(id + ' ' + stat);
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const localized = localizeStatLine(stat, locale, 'poe2');
          expect(localized, id + ' ' + locale).toMatch(/\p{Script=Han}/u);
          expect(localized, id + ' ' + locale).not.toMatch(markup);
          const normalized = normalizeStatLineToPoe2En(localized, { target: 'import' });
          expect(parseModLines([normalized], id, { game: 'poe2' }), normalized).toEqual(mods);
        }
      }
    }
    // These conditional effects and random outcomes use the keystone flags checked below.
    expect(unparsed.sort()).toEqual([
      'abyss_keystone_2 You deal 1% more Damage per 2 total Power of your Undead Minions',
      'abyss_keystone_3 Mana Recovery from Regeneration Overflows maximum Mana',
      'abyss_keystone_5 Cannot collide with targets',
      'abyss_keystone_5 Chain from Terrain an additional time',
      'abyss_keystone_5 Projectiles do one of the following at random:',
    ]);
  });

  it.each(data.conquerorKeystones)('replaces Pain Attunement with $name for $conqueror', row => {
    const kalguur = row.keystoneId.startsWith('kalguur');
    expect(keystones.find(p => p.id === row.keystoneId)).toMatchObject({
      dn: row.name, dnZh: row.nameZh, dnZhTw: row.nameZhTw, sd: row.stats,
    });
    const build = buildAtSocket(kalguur ? 'medved' : 'amanamu');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    delete jewel.rawText;
    jewel.explicits = [(kalguur ? 'Remembrancing 100 songworthy deeds by the line of ' :
      'Glorifying the defilement of 100 souls in tribute to ') + row.conqueror];
    const { db, timelessEval } = runCalcSetup(build);
    expect(timelessEval.replacedKeystones).toMatchObject([{ replacedNodeId: 55048, keystoneName: row.name }]);
    expect(db.flag(row.name.replace(' of ', ' Of ').replaceAll(' ', ''))).toBe(true);
  });

  it.each(notables)('preserves $id ($dn) through character import, XML and calculation', async ({ id, dn, sd }) => {
    // Let Vitest process worker messages between CPU-intensive round trips.
    await new Promise<void>(resolve => setImmediate(resolve));
    const kalguur = id.startsWith('kalguur');
    const name = kalguur ? 'Heroic Tragedy' : 'Undying Hate';
    const seed = kalguur ? 'Remembrancing 100 songworthy deeds by the line of Medved' :
      'Glorifying the defilement of 100 souls in tribute to Amanamu';
    const owner = kalguur ? 'Heroic Tragedy:Medved:100:38615' : 'Undying Hate:Amanamu:100:38615';
    const hashes = [...buildAtSocket(kalguur ? 'medved' : 'amanamu').tree.allocatedNodeIds, 16820];
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
      class: 'Witch', level: 90, equipment: [], skills: [], passives: {
        hashes, jewel_data: { 38615: { name, frameType: 3, baseType: 'Timeless Jewel', explicitMods: [seed] } },
        skill_overrides: { 16820: { name: dn, stats: sd } },
      },
    } } });
    const expected = { 16820: { name: dn, stats: sd, conqueredBy: owner } };
    expect(build.tree.nodeOverrides).toEqual(expected);
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored.tree.nodeOverrides).toEqual(expected);
    const setup = runCalcSetup(restored);
    expect(setup.nodeOverrides[16820]).toEqual(expected[16820]);
    expect(setup.nodeOverrides[28267]?.name).toBe(kalguur ? 'Druidic Alliance' : 'Arcane Ascension');
    const source = 'Tree: ' + dn;
    const mods = setup.db.entriesByPrefix('').flatMap(([, group]) => group)
      .filter(mod => mod.source === source && mod.sourceNodeId === 16820);
    const parsed = parseModLines(sd, source, { game: 'poe2' });
    expect(parsed.length).toBeGreaterThan(0);
    expect(mods).toHaveLength(parsed.length);
    expect(mods).toEqual(expect.arrayContaining(parsed.map(mod => expect.objectContaining({ ...mod, sourceNodeId: 16820 }))));
    expect(calculateBuild(restored).defence).toEqual(calculateBuild(build).defence);
    expect(restored.tree.nodeOverrides).toEqual(expected);
  });

  it('identifies every exclusive notable offline by name and complete stat signature', () => {
    for (const row of notables) {
      const expected = { en: row.dn, jewelType: row.id.startsWith('kalguur') ? 'Heroic Tragedy' : 'Undying Hate' };
      expect(matchPoe2TimelessNotable({ name: row.dn, stats: [] }, null)).toEqual(expected);
      expect(matchPoe2TimelessNotable({ stats: [...row.sd].reverse() }, null)).toEqual(expected);
    }
  });

  it('parses the client Blind and Surpassing Pierce lines like the English catalog', () => {
    for (const [line, id, name, value] of [
      ['击中敌人时有 5% 的几率致盲敌人', 'kalguur_notable31', 'CombatUtilityChance', 5],
      ['有+10%滿溢機率穿透一個目標', 'kalguur_notable26', 'PierceChance', 10],
    ] as const) {
      const normalized = normalizeStatLineToPoe2En(line, { target: 'import' });
      const mods = parseModLines([normalized], 'test', { game: 'poe2' });
      expect(mods).toMatchObject([{ name, value }]);
      expect(mods).toEqual(parseModLines([override(id).stats[1]!], 'test', { game: 'poe2' }));
    }
  });
});

describe('PoE 2 1.0 Timeless Jewels at socket 38615 (#66)', () => {
  it.each([
    { jewelKey: 'heroicTragedy', conqueror: 'Medved', seed: 101, armour: 0, tribute: 0, int: 0, life: 0 },
    { jewelKey: 'undyingHate', conqueror: 'Amanamu', seed: 100, armour: 12, tribute: 5, int: 13, life: 10 },
  ] as const)('applies conquered passive grants based on the equipped jewel ($jewelKey)', ({
    jewelKey, conqueror, seed, armour, tribute, int, life,
  }) => {
    const build = buildAtSocket('amanamu');
    const id = build.tree.socketedJewels![38615]!;
    const plainText = buildPoe2TimelessJewelItemText({ jewelKey, conqueror, seed });
    const grants = [
      '{desecrated}Conquered Small Passive Skills also grant 4% increased Armour',
      '{desecrated}Conquered Attribute Passive Skills also grant +5 to Tribute',
      '{desecrated}Conquered Notable Passive Skills also grant +13 to Intelligence',
      '{desecrated}Conquered Passive Skills also grant +2 to maximum Life',
    ];
    build.items[id] = parseItemText(plainText, id, 'poe2')!;
    const base = runCalcSetup(build).db;
    const baseDefence = calculateBuild(build).defence;
    build.items[id] = parseItemText(plainText.replace('\nHistoric', `\n${grants.join('\n')}\nHistoric`), id, 'poe2')!;

    const { db, timelessEval } = runCalcSetup(build);
    const { defence } = calculateBuild(build);
    expect(timelessEval.poe2ConquestOwners.get(28267)).toBe(38615);
    expect(db.sum('INC', 'Armour') - base.sum('INC', 'Armour')).toBe(armour);
    expect((db.getEvalContext().stats.Tribute ?? 0) - (base.getEvalContext().stats.Tribute ?? 0)).toBe(tribute);
    expect(defence.int - baseDefence.int).toBe(int);
    expect(db.sum('BASE', 'Life') - base.sum('BASE', 'Life')).toBe(life);
  });

  it.each(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS)('applies $id in English and both official Chinese locales', grant => {
    const value = grant.id === 'HistoricAbyssJewelSmallGrantMinionDamageIncrease' ? 4 : grant.max;
    const roll = (template: string) => template.replace('{0}', String(value));
    const source = 'Radius Jewel (38615): Undying Hate';
    const describeMod = ({ name, type, value, flags, keywordFlags, target }: ReturnType<typeof parseModLines>[number]) =>
      ({ name, type, value, flags, keywordFlags, target });
    const expectedMods = parseModLines([roll(grant.grantEn)], source, { game: 'poe2' }).map(describeMod);
    expect(expectedMods.length).toBeGreaterThan(0);

    for (const language of ['en', 'zhCn', 'zhTw'] as const) {
      const build = buildAtSocket('amanamu');
      const id = build.tree.socketedJewels![38615]!;
      const line = roll(grant[language]);
      const text = buildPoe2TimelessJewelItemText({
        jewelKey: 'undyingHate', seed: 100, conqueror: 'Amanamu', desecratedPassiveGrants: [line],
      });
      build.items[id] = parseItemText(text, id, 'poe2')!;
      expect(build.items[id]!.modLines, line).toContainEqual({ line: roll(grant.en), bucket: 'explicit', desecrated: true });

      const { db, activeTreeNodes, timelessEval } = runCalcSetup(build);
      // 33722 is the sole allocated conquered Attribute. 4140 is unallocated in radius,
      // and 47931 is allocated outside it. The three conquered smalls supply 5 Tribute each.
      expect(activeTreeNodes.has(4140)).toBe(false);
      expect(activeTreeNodes.has(47931)).toBe(true);
      expect(timelessEval.poe2ConquestOwners.has(47931)).toBe(false);
      const mods = db.entriesByPrefix('').flatMap(([, group]) => group)
        .filter(mod => mod.source === source).map(describeMod);
      const eligibleCount = grant.scope === 'attribute' ? 1 : 3;
      expect(mods, line).toHaveLength(eligibleCount * expectedMods.length);
      for (const expected of expectedMods) {
        expect(mods.filter(mod => mod.name === expected.name), line)
          .toEqual(Array.from({ length: eligibleCount }, () => expected));
      }
      const extraTribute = expectedMods.some(mod => mod.name === 'Tribute') ? value : 0;
      expect(db.getEvalContext().stats.Tribute, line).toBe(18 + extraTribute);
    }
  });

  it('keeps Attribute and Small grants disjoint across all four Attribute travel node names', () => {
    const version = '99_1';
    const radius = getJewelRadiusPx('Very Large', 'poe2', version);
    const nodes: Record<number, PassiveNode> = {
      1: { id: 1, kind: 'start', x: 0, y: 0, name: { en: 'Witch', zh: '' }, stats: [], adjacent: [2] },
      2: { id: 2, kind: 'jewel', x: 0, y: 0, name: { en: 'Jewel Socket', zh: '' }, stats: [],
        adjacent: [1, 3, 4, 5, 6, 7, 8, 9, 10] },
    };
    for (const [id, name, stat, x] of [
      [3, 'Strength', '+5 to Strength', radius],
      [4, 'Dexterity', '+5 to Dexterity', 100],
      [5, 'Intelligence', '+5 to Intelligence', 200],
      [6, 'Attribute', '+5 to any Attribute', 300],
      [7, 'All Attributes', '+5 to all Attributes', 400],
      [8, 'Attribute', '+5 to any Attribute', radius + 1],
      [9, 'Attribute', '+5 to any Attribute', 500],
      [10, 'Armour', '10% increased Armour', radius + 1],
    ] as const) {
      nodes[id] = { id, kind: 'small', x, y: 0, name: { en: name, zh: '' }, stats: [stat], adjacent: [2] };
    }
    registerTreeData({ game: 'poe2', version, classStartNodeIds: { Witch: 1 }, nodes });
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.tree.treeVersion = version;
    build.tree.socketedJewels = { 2: 'jewel' };
    build.items.jewel = parseItemText(buildPoe2TimelessJewelItemText({
      jewelKey: 'undyingHate', seed: 100, conqueror: 'Amanamu', desecratedPassiveGrants: [
        'Conquered Attribute Passive Skills also grant +5 to Tribute',
        'Conquered Small Passive Skills also grant 4% increased Energy Shield',
      ],
    }), 'jewel', 'poe2')!;

    for (const [allocated, tribute, energyShield] of [
      [[3, 4, 5, 6], 32, 0],
      [[7], 5, 4],
      [[3, 4, 5, 6, 7], 37, 4],
    ] as const) {
      build.tree.allocatedNodeIds = [1, 2, 8, 10, ...allocated];
      const { db } = runCalcSetup(build);
      expect(db.getEvalContext().stats.Tribute).toBe(tribute);
      expect(db.sum('INC', 'EnergyShield')).toBe(energyShield);
    }
  });

  it('enforces Limited to: 1 Historic across overlapping sockets and restores the dormant owner', () => {
    const build = buildAtSocket('medved');
    const abyss = buildAtSocket('amanamu');
    build.tree.allocatedNodeIds.push(16820, 27980, 270, 56219, 52764, 17820);
    build.items.abyss = { ...abyss.items[abyss.tree.socketedJewels![38615]!]!, id: 'abyss' };
    build.tree.socketedJewels![17820] = 'abyss';
    build.tree.nodeOverrides = {
      16820: { ...override('kalguur_notable1'), conqueredBy: 'Heroic Tragedy:Medved:100:38615' },
    };
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
    const first = runCalcSetup(restored);
    expect(first.timelessEval.replacedKeystones).toMatchObject([{ keystoneName: 'Sacrifice of Flesh' }]);
    expect(first.db.flag('CircularTeachings')).toBe(false);
    expect(first.nodeOverrides[16820]?.name).toBe('Fast Rot');
    expect(first.nodeOverrides[28267]).toBeUndefined();
    expect(calculateBuild(restored).defence.int).toBe(15);
    delete restored.tree.socketedJewels![17820];
    const second = runCalcSetup(restored);
    expect(second.timelessEval.replacedKeystones).toMatchObject([{ keystoneName: 'Circular Teachings' }]);
    expect(second.db.flag('SacrificeOfFlesh')).toBe(false);
    expect(second.nodeOverrides[16820]).toEqual(build.tree.nodeOverrides[16820]);
    expect(second.nodeOverrides[28267]?.name).toBe('Druidic Alliance');
    expect(calculateBuild(restored).defence.int).toBe(30);
  });

  it.each([undefined, 'HEROIC TRAGEDY:medved:100:38615'])('suspends and restores assignments with owner %s', conqueredBy => {
    const build = buildAtSocket('medved');
    const socket = build.tree.socketedJewels!;
    const original = socket[38615]!;
    const replacement = buildAtSocket('amanamu');
    build.items.abyss = { ...replacement.items[replacement.tree.socketedJewels![38615]!]!, id: 'abyss' };
    build.tree.nodeOverrides = { 28267: { ...override('kalguur_notable1'), conqueredBy } };
    const int = () => calculateBuild(build).defence.int;
    expect(int()).toBe(30);
    delete socket[38615];
    expect(int()).toBe(15);
    socket[38615] = 'abyss';
    expect(int()).toBe(15);
    socket[38615] = original;
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 38615);
    build.tree.weaponSet1NodeIds = [38615];
    for (const set of [1, 2, 1] as const) {
      build.activeWeaponSet = set;
      expect(int()).toBe(set === 1 ? 30 : 15);
    }
  });

  it('checks the seed, socket, conqueror, node kind and radius without losing manual overrides', () => {
    const build = buildAtSocket('medved');
    const tree = getTreeForGame('poe2', '1_0');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    const active = [{ nodeId: 38615, jewel }];
    const assignment = override('kalguur_notable1');
    const manual = { name: 'Custom', stats: ['+17 to Intelligence'] };
    for (const conqueredBy of ['Heroic Tragedy:Medved:101:38615', 'Heroic Tragedy:Medved:100:38616',
      'Heroic Tragedy:Vorana:100:38615']) {
      expect(filterActivePoe2NodeOverrides({ 28267: { ...assignment, conqueredBy } }, active, tree)).toEqual({});
    }
    const far = { ...tree.nodes[28267]!, x: tree.nodes[38615]!.x + 1300, y: tree.nodes[38615]!.y };
    const moved = { ...tree, nodes: { ...tree.nodes, 28267: far } };
    const overrides = { 28267: { stats: assignment.stats }, 33722: assignment, 16820: manual };
    expect(filterActivePoe2NodeOverrides(overrides, active, moved)).toEqual({ 16820: manual });
    expect(filterActivePoe2NodeOverrides(overrides, active, { ...moved, version: '0_5' }))
      .toEqual({ 16820: manual, 28267: overrides[28267] });
  });

  it('replaces Pain Attunement with Circular Teachings and keeps small passive stats', () => {
    const build = buildAtSocket('medved');
    const tree = getTreeForGame('poe2', '1_0');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    const result = evaluateTimelessJewels([{ nodeId: 38615, jewel }], tree, new Set(build.tree.allocatedNodeIds));
    expect(result.replacedKeystones).toMatchObject([{
      replacedNodeId: 55048, originalKeystoneName: 'Pain Attunement', keystoneName: 'Circular Teachings',
    }]);
    expect(result.suppressedNodeIds).toEqual(new Set([55048]));
    expect(result.details[0]?.lutHits).toBe(1);
    expect(result.conqueredNodeIds.has(33722)).toBe(true);
    expect(result.conqueredNodeIds.has(47931)).toBe(false); // outside the 1.0 radius
    build.tree.attributeOverrides = { 33722: 'int', 47931: 'int' };
    build.tree.nodeOverrides = { 55048: { stats: ['+200 to Intelligence'] } };
    const { db } = runCalcSetup(build);
    expect(db.flag('NoDexAccuracyBonus')).toBe(true);
    expect(db.flag('CircularTeachings')).toBe(true);
    const out = calculateBuild(build);
    expect(out.defence.int).toBe(25);
    expect(out.defence.armour).toBe(1530); // 1000 armour, 107 Dexterity
    expect(out.offence.critMultiplier).toBe(245);
  });

  it('replaces Heart of the Brave with Natural Energies and honours explicit overrides', () => {
    const build = buildAtSocket('medved');
    build.tree.allocatedNodeIds.push(16820);
    build.config.customMods += '\n+100 to maximum Energy Shield';
    const base = calculateBuild(build);
    const original = () => runCalcSetup(build).db.entriesByPrefix('').flatMap(([, mods]) => mods)
      .filter(mod => mod.source === 'Tree: Heart of the Brave');
    expect(original()).toEqual([]);
    expect(runCalcSetup(build).nodeOverrides[16820]?.name).toBe('Natural Energies');
    expect(base.defence.energyShield).toBe(140);
    build.tree.nodeOverrides = { 16820: override('kalguur_notable1') };
    expect(original()).toEqual([]);
    expect(calculateBuild(build).defence.int).toBe(base.defence.int + 15);
    expect(calculateBuild(build).defence.energyShield).toBe(100);
    build.tree.nodeOverrides[16820] = override('kalguur_notable26');
    const faster = calculateBuild(build);
    expect(faster.defence.int).toBe(base.defence.int);
    expect(faster.offence.totalDps / base.offence.totalDps).toBeCloseTo(1.1, 2);
  });

  it.each([
    ['increased', 18, 48], ['reduced', 12, 32],
  ] as const)('applies 20%% %s Time-Lost effect to both Scorched Earth stats after XML import', (direction, int, fire) => {
    const build = buildAtSocket('medved');
    build.tree.allocatedNodeIds.push(16820, 27980, 270, 56219, 52764, 17820);
    build.tree.nodeOverrides = {
      16820: { ...override('kalguur_notable1'), conqueredBy: 'Heroic Tragedy:Medved:100:38615' },
    };
    build.tree.socketedJewels![17820] = 'time-lost';
    build.items['time-lost'] = {
      id: 'time-lost', name: 'Test Sapphire', baseName: 'Time-Lost Sapphire', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: ['Upgrades Radius to Large', '20% ' + direction + ' Effect of Notable Passive Skills in Radius'],
    };
    for (const current of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(calculateBuild(current).defence.int).toBe(15 + int);
      expect(runCalcSetup(current).db.sum('INC', 'FireDamage')).toBe(fire);
    }
  });

  it('scales Ancient Bastion and Tribute multipliers after Disciple of Darkness', () => {
    const build = buildAtSocket('amanamu');
    const tree = getTreeForGame('poe2', '1_0');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    const result = evaluateTimelessJewels([{ nodeId: 38615, jewel }], tree, new Set(build.tree.allocatedNodeIds));
    expect(result.suppressedNodeIds).toEqual(new Set([55048, 2672, 45569, 55596]));
    expect(result.details[0]?.lutHits).toBe(1);
    expect(result.poe2SolvedNotables.get(16820)?.nameEn).toBe('Cruel Strength');
    expect(result.conqueredNodeIds.has(33722)).toBe(true);
    build.tree.allocatedNodeIds.push(16820, 55450);
    build.tree.attributeOverrides = { 33722: 'int' };
    build.tree.nodeOverrides = { 16820: override('abyss_notable_25'), 55450: override('abyss_notable_21') };
    const before = runCalcSetup(build).db;
    expect(before.flag('SacrificeOfFlesh')).toBe(true);
    expect(before.getEvalContext().stats.Tribute).toBe(18); // 3 normal smalls + 1 attribute
    expect(before.sum('INC', 'EnergyShield')).toBe(4);
    expect(before.sum('INC', 'RemnantEffect')).toBe(2);
    build.tree.nodeOverrides[28267] = override('abyss_notable_1');
    const after = runCalcSetup(build).db;
    expect(after.getEvalContext().stats.Tribute).toBe(21);
    expect(after.getEvalContext().multipliers.Tribute).toBe(21);
    expect(after.sum('INC', 'EnergyShield')).toBe(8);
    expect(after.sum('INC', 'RemnantEffect')).toBe(4);
    for (const n of [5, 6, 18, 21, 29]) {
      const lines = override('abyss_notable_' + n).stats;
      const mods = parseModLines(lines, 'Test', { game: 'poe2' });
      expect(mods.some(mod => mod.tags?.some(tag => tag.type === 'Multiplier' &&
        tag.var === 'Tribute' && tag.div === 10)), lines.join(', ')).toBe(true);
    }
    const int = calculateBuild(build).defence.int;
    jewel.explicits.push('Conquered Notable Passive Skills also grant +2 to Intelligence',
      'Conquered Passive Skills also grant +1 to Intelligence');
    expect(calculateBuild(build).defence.int).toBe(int + 3 * 2 + 7);
  });

  it('uses Ulaman’s Sacrifice of Sight with the same Tribute rules', () => {
    const build = buildAtSocket('amanamu');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    jewel.explicits = ['Glorifying the defilement of 100 souls in tribute to Ulaman'];
    delete jewel.rawText;
    const { db } = runCalcSetup(build);
    expect(db.flag('SacrificeOfSight')).toBe(true);
    expect(db.flag('SacrificeOfFlesh')).toBe(false);
    expect(db.getEvalContext().stats.Tribute).toBe(18);
  });

  it.each([
    'Limited to: 1 Historic', '僅限：1 歷史', '仅限: 1 史实', '仅限：1 历史', '僅限：1 史實', 'Limited to: 1 史实',
  ])('applies the Historic policy to same-name native imports with %s', header => {
    const build = buildAtSocket('medved');
    const tree = getTreeForGame('poe2', '1_0');
    build.tree.allocatedNodeIds.push(16820, 27980, 270, 56219, 52764, 17820);
    const nativeItem = (id: string, intelligence: number) => {
      const parsed = parseItemText([
        '物品種類: 珠寶', '稀有度: 傳奇', '不朽恨意', '永恆珠寶', '--------', header,
        localizeStatLine('Glorifying the defilement of 100 souls in tribute to Amanamu', 'zh-TW', 'poe2'),
        localizeStatLine('Passives in radius are Conquered by the Abyssals', 'zh-TW', 'poe2'),
        `{desecrated}Conquered Notable Passive Skills also grant +${intelligence} to Intelligence`,
        '{corrupted}+4% to Fire Resistance', 'Corrupted',
      ].join('\n'), id, 'poe2')!;
      expect(parsed.name).toBe('Undying Hate');
      expect(parsed.nameZh).toBe('不朽恨意');
      // Keep the un-canonicalized native name to also exercise legacy saved/imported Historic items.
      return { ...parsed, name: '不朽恨意' };
    };
    const second = nativeItem('second', 17);
    build.items = { first: nativeItem('first', 13), second };
    build.tree.socketedJewels = { 17820: 'first', 38615: 'second' };
    expect(second.name).toBe('不朽恨意');
    expect(second.rawText).toContain(header);
    expect(isHistoricTimelessJewel({
      ...second, name: 'Imported Jewel', baseName: 'Jewel', implicits: [], explicits: [], rawText: header,
    }, 'poe2')).toBe(true);

    for (const ignoreJewelLimits of [true, false]) {
      build.config.rawInputs = { ignoreJewelLimits };
      const { activeTreeNodes, db, nodeOverrides, timelessEval } = runCalcSetup(build);
      const socketed = resolveActiveSocketedJewels(build, tree, activeTreeNodes);
      expect(socketed.map(({ nodeId }) => nodeId)).toEqual([17820, 38615]);
      const expectedSockets = ignoreJewelLimits ? [17820, 38615] : [17820];
      expect(filterActiveHistoricJewels(socketed, 'poe2', ignoreJewelLimits).map(({ nodeId }) => nodeId))
        .toEqual(expectedSockets);
      expect(timelessEval.details.map(detail => detail.nodeId)).toEqual(expectedSockets);
      expect(timelessEval.poe2ConquestOwners.get(28267)).toBe(ignoreJewelLimits ? 38615 : undefined);
      expect(nodeOverrides[28267]?.name).toBe(ignoreJewelLimits ? 'Arcane Ascension' : undefined);
      const grants = db.entriesByPrefix('Int').flatMap(([, mods]) => mods)
        .filter(mod => mod.name === 'Int' && mod.source === 'Radius Jewel (38615): 不朽恨意');
      expect(grants.map(mod => mod.value)).toEqual(ignoreJewelLimits ? [17] : []);
      expect(calculateBuild(build).defence.int).toBe(ignoreJewelLimits ? 58 : 41);
    }
  });

  it.each([
    ['standalone inactive', '{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence', 0],
    ['multiline inactive', '{variant:1}+1% to Fire Resistance\r\n{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence', 0],
    ['alternate active', '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence', 13],
  ] as const)('evaluates the %s conquered grant by its physical line', (_case, modifier, intelligence) => {
    const build = buildAtSocket('amanamu');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    const baseInt = calculateBuild(build).defence.int;
    jewel.selectedVariant = 1;
    jewel.variantAlts = [2];
    jewel.explicits.push(modifier);

    expect(runCalcSetup(build).timelessEval.poe2ConquestOwners.get(28267)).toBe(38615);
    expect(calculateBuild(build).defence.int).toBe(baseInt + intelligence);
  });

  it('preserves variant indices when scaling conquered grants', () => {
    const line = '{variant:2,3}Conquered Notable Passive Skills also grant +13 to Intelligence';
    expect(scaleStatLineNumeric(line, 2)).toBe(line.replace('+13', '+26'));
  });

  it('treats All Attributes as a normal small passive under Undying Hate', () => {
    const build = buildAtSocket('amanamu');
    const tree = getTreeForGame('poe2', '1_0');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    const node = tree.nodes[364]!;
    expect(node.name.en).toBe('All Attributes');
    const socket = { ...tree.nodes[38615]!, x: node.x, y: node.y };
    const result = evaluateTimelessJewels([{ nodeId: 38615, jewel }],
      { ...tree, nodes: { 364: node, 38615: socket } }, new Set([364, 38615]));
    expect(result.suppressedNodeIds.has(364)).toBe(true);
    expect(result.addedMods).toContainEqual(expect.objectContaining({ name: 'Tribute', value: 5 }));
  });
});
