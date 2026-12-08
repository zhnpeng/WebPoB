import { describe, expect, it } from 'vitest';
import type { Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { parseModLines } from '../modParser.js';
import { evaluateTimelessJewels, filterActiveHistoricJewels, parseTimelessJewel } from '../timelessTreeRuntime.js';

function node(id: number, kind: PassiveNode['kind'], name: string, stats: string[] = []): PassiveNode {
  return { id, kind, name: { en: name, zh: name }, stats, x: id * 100, y: 0, adjacent: [] };
}

const tree: PassiveTreeData = {
  game: 'poe2',
  version: 'timeless-regression',
  classStartNodeIds: {},
  nodes: {
    1: node(1, 'jewel', 'Jewel Socket'),
    2: node(2, 'jewel', 'Jewel Socket'),
    3: node(3, 'keystone', 'Original Keystone'),
    4: node(4, 'small', 'Attribute', ['+5 to Dexterity']),
  },
};

function jewel(name: string, ...explicits: string[]): Item {
  return { id: name, name, baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits };
}

const amanamu = jewel('Undying Hate', 'Honouring 425 souls desecrated in the name of Amanamu');
const vorana = jewel('Heroic Tragedy', 'Remembrancing 421 songworthy deeds by the line of Vorana');

describe('PoE 2 Timeless Jewel runtime', () => {
  it('permits one allocated Historic jewel and ignores missing or unallocated sockets', () => {
    const sockets = [{ nodeId: 1, jewel: amanamu }, { nodeId: 2, jewel: vorana }];
    const both = evaluateTimelessJewels(sockets, tree, new Set([1, 2, 3]));
    expect(both.replacedKeystones.map(entry => entry.keystoneName)).toEqual(['Sacrifice of Flesh']);
    const second = evaluateTimelessJewels([{ nodeId: 99, jewel: amanamu }, ...sockets], tree, new Set([2, 3, 99]));
    expect(second.replacedKeystones.map(entry => entry.keystoneName)).toEqual(['Black Scythe Training']);
  });

  it.each(['Historic', '历史', '歷史', '仅限: 1 历史', '僅限：1 歷史'])('counts the unparsed Historic line %s', line => {
    const localized = { ...jewel('Localized Jewel'), baseName: 'Jewel', rawText: 'Header\n' + line };
    expect(filterActiveHistoricJewels([{ nodeId: 1, jewel: localized }, { nodeId: 2, jewel: vorana }], 'poe2'))
      .toEqual([{ nodeId: 1, jewel: localized }]);
  });

  it('respects variants, rejects zero seeds and excludes PoE 1 Uhtred', () => {
    const uhtred = 'Remembrancing 421 songworthy deeds by the line of Uhtred';
    const medved = 'Remembrancing 422 songworthy deeds by the line of Medved';
    const selected = { ...jewel('Heroic Tragedy'), variant: 1, variantAlt: 2,
      rawText: '{variant:2,3}' + medved + '\n{variant:3}' + vorana.explicits[0] };
    expect(parseTimelessJewel(selected, 'poe2')).toMatchObject({ conqueror: 'Medved', seed: 422 });
    expect(parseTimelessJewel(jewel('Heroic Tragedy', uhtred), 'poe2')).toBeNull();
    expect(parseTimelessJewel(jewel('Heroic Tragedy', medved.replace('422', '0')), 'poe2')).toBeNull();
  });

  it('increases a 179-Life Witch’s immediate physical max hit and tracks delayed loss', () => {
    registerTreeData(tree);
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.level = 1;
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [1, 3] };
    const controlSetup = runCalcSetup(build);
    controlSetup.db.addMod({ name: 'Life', type: 'OVERRIDE', value: 179, flags: 0, keywordFlags: 0, source: 'Test life pool' });
    const control = runCalcDefence(build, controlSetup);
    expect(control.defence.maxPhysHitTaken).toBe(179);

    build.items[amanamu.id] = amanamu;
    build.tree.socketedJewels = { 1: amanamu.id };
    const setup = runCalcSetup(build);
    setup.db.addMod({ name: 'Life', type: 'OVERRIDE', value: 179, flags: 0, keywordFlags: 0, source: 'Test life pool' });
    expect(runCalcDefence(build, setup).defence.maxPhysHitTaken).toBe(224);
    expect(setup.db.getEvalContext().stats.LifeLossLostPerSecondPct).toBeCloseTo(7.5);
  });

  it('adds desecrated Tribute without double-counting and feeds per-Tribute scaling in runCalcSetup', () => {
    registerTreeData({
      ...tree,
      nodes: {
        ...tree.nodes,
        5: node(5, 'small', 'Attribute', ['+5 to Strength']),
        6: node(6, 'notable', 'Abyss Notable', ['10% increased Damage per 10 Tribute']),
      },
    });
    const desecrated = jewel(amanamu.name, ...amanamu.explicits, 'Conquered Attribute Passive Skills also grant +5 to Tribute');
    const build = createEmptyBuild('poe2');
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [1, 4], socketedJewels: { 1: desecrated.id } };
    build.items[desecrated.id] = desecrated;
    const singleAttrSetup = runCalcSetup(build);
    expect(singleAttrSetup.db.calcStat('Tribute').total).toBe(8);
    expect(singleAttrSetup.db.getEvalContext().stats.Tribute).toBe(8);

    build.tree = { ...build.tree, allocatedNodeIds: [1, 4, 5, 6] };
    const twoAttrSetup = runCalcSetup(build);
    expect(twoAttrSetup.db.calcStat('Tribute').total).toBe(16);
    expect(twoAttrSetup.db.sum('INC', 'Damage')).toBe(10);
    expect(parseModLines(['+5 to Tribute'], 'Desecrated', { game: 'poe2' }))
      .toContainEqual(expect.objectContaining({ name: 'Tribute', type: 'BASE', value: 5 }));
  });
});
