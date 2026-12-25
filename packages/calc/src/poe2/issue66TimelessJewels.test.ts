import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getTreeForGame } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { localizeStatLine, matchPoe2TimelessNotable, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { parseModLines } from '../modParser.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { evaluateTimelessJewels, filterActivePoe2NodeOverrides } from '../timelessTreeRuntime.js';

const data = JSON.parse(readFileSync(new URL(
  '../../../../apps/web/public/data/poe2-timeless-jewels.json', import.meta.url,
), 'utf8')) as { legionPassives: Record<string, { id: string; dn: string; sd: string[] }> };
const passives = Object.values(data.legionPassives);
function override(id: string) {
  const row = passives.find(p => p.id === id)!;
  return { name: row.dn, stats: row.sd };
}

function buildAtSocket(conqueror: 'medved' | 'amanamu') {
  const snapshot = snapshots.find(s => s.id.endsWith(conqueror + '-38615'))!;
  return xmlToBuild(snapshot.xml);
}

beforeAll(registerOracleData);

describe('PoE 2 1.0 Timeless Jewels at socket 38615 (#66)', () => {
  it('parses every stat on all 67 conquered notables in all three languages', () => {
    const notables = passives.filter(row => /^(kalguur|abyss)_notable/.test(row.id));
    expect(notables).toHaveLength(67);
    for (const { id, sd } of notables) {
      for (const stat of sd) {
        const mods = parseModLines([stat], id, { game: 'poe2' });
        expect(mods, id + ' ' + stat).not.toHaveLength(0);
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const normalized = normalizeStatLineToPoe2En(localizeStatLine(stat, locale, 'poe2'), { target: 'import' });
          expect(parseModLines([normalized], id, { game: 'poe2' }), normalized).toEqual(mods);
        }
      }
    }
  });

  it('identifies every exclusive notable offline by name and complete stat signature', () => {
    for (const row of passives.filter(row => /^(kalguur|abyss)_notable/.test(row.id))) {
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
    expect(out.offence.critMultiplier).toBe(270);
  });

  it('replaces Heart of the Brave, scales Scorched Earth and applies Forceful Energies to Spark', () => {
    const build = buildAtSocket('medved');
    build.tree.allocatedNodeIds.push(16820);
    const base = calculateBuild(build);
    const original = () => runCalcSetup(build).db.entriesByPrefix('').flatMap(([, mods]) => mods)
      .filter(mod => mod.source === 'Tree: Heart of the Brave');
    expect(original().length).toBeGreaterThan(0);
    build.tree.nodeOverrides = { 16820: override('kalguur_notable1') };
    expect(original()).toEqual([]);
    expect(calculateBuild(build).defence.int).toBe(base.defence.int + 15);
    build.tree.nodeOverrides[16820] = override('kalguur_notable26');
    const faster = calculateBuild(build);
    expect(faster.defence.int).toBe(base.defence.int);
    expect(faster.offence.totalDps / base.offence.totalDps).toBeCloseTo(1.1, 2);

    build.tree.nodeOverrides[16820] = override('kalguur_notable1');
    build.tree.allocatedNodeIds.push(27980, 270, 56219, 52764, 17820);
    build.tree.socketedJewels![17820] = 'time-lost';
    build.items['time-lost'] = {
      id: 'time-lost', name: 'Test Sapphire', baseName: 'Time-Lost Sapphire', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: ['Upgrades Radius to Large', '20% increased Effect of Notable Passive Skills in Radius'],
    };
    expect(calculateBuild(build).defence.int).toBe(base.defence.int + 18);
    expect(runCalcSetup(build).db.sum('INC', 'FireDamage')).toBe(48);
    build.items['time-lost'].explicits[1] = '20% reduced Effect of Notable Passive Skills in Radius';
    expect(calculateBuild(build).defence.int).toBe(base.defence.int + 12);
    expect(runCalcSetup(build).db.sum('INC', 'FireDamage')).toBe(32);
  });

  it('scales Ancient Bastion and Tribute multipliers after Disciple of Darkness', () => {
    const build = buildAtSocket('amanamu');
    const tree = getTreeForGame('poe2', '1_0');
    const jewel = build.items[build.tree.socketedJewels![38615]!]!;
    const result = evaluateTimelessJewels([{ nodeId: 38615, jewel }], tree, new Set(build.tree.allocatedNodeIds));
    expect(result.suppressedNodeIds).toEqual(new Set([55048, 2672, 45569, 55596]));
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
