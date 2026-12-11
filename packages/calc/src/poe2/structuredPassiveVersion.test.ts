import fs from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createEmptyBuild, getPassiveMods, hydrateCompactTree, registerPassiveMods,
  registerTreeData, type CompactTreePayload, type PassiveStructuredModsPayload,
} from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { collectBuildModCoverage } from '../calcCoverage.js';

const json = <T>(file: string): T => JSON.parse(fs.readFileSync(
  new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8')) as T;
const table = json<PassiveStructuredModsPayload>('poe2-passive-mods.json');
const trees = ['0_5', '1_0'].map(version => hydrateCompactTree(json<CompactTreePayload>(`poe2-tree-${version}.json`)));

beforeAll(() => trees.forEach(registerTreeData));
afterEach(() => registerPassiveMods(table));

function setup(version: string, nodeId: number, anoint = false) {
  const build = createEmptyBuild('poe2');
  build.classId = 'Monk';
  build.ascendancyId = '';
  build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: anoint ? [] : [nodeId],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.skills = [];
  build.items = {};
  build.equipped = {};
  if (anoint) {
    const node = trees.find(t => t.version === version)!.nodes[nodeId]!;
    build.items.amulet = { id: 'amulet', name: 'Synthetic Amulet', baseName: 'Amulet',
      rarity: 'RARE', slotType: 'Amulet', quality: 0, implicits: [], explicits: [`Allocates ${node.name.en}`] };
    build.equipped.Amulet = 'amulet';
  }
  return runCalcSetup(build);
}

describe('structured passive recovery follows the resolved tree version', () => {
  it.each([false, true])('never adds 0.5 stats to reused 1.0 node 20677 (anoint=%s)', anoint => {
    expect(trees[1]!.nodes[20677]!.name.en).toBe('Oath of the Brotherhood');
    registerPassiveMods({ ...table, nodes: {} });
    const baseline = setup('1_0', 20677, anoint);
    registerPassiveMods(table);
    const actual = setup('1_0', 20677, anoint);
    expect(actual.db.sum('BASE', 'Int')).toBe(baseline.db.sum('BASE', 'Int'));
    expect(actual.db.sum('BASE', 'CritMultiplier')).toBe(baseline.db.sum('BASE', 'CritMultiplier'));
    expect(actual.db.sum('BASE', 'Int')).toBe(11);
    expect(actual.db.sum('BASE', 'CritMultiplier')).toBe(200);
    expect(getPassiveMods('poe2', '1_0')).toBeNull();
  });

  it.each([false, true])('retains historical node 20677 real attributes and damage bonus (anoint=%s)', anoint => {
    registerPassiveMods(table);
    expect(getPassiveMods('poe2', '0_5')).toBe(table);
    expect(trees[0]!.nodes[20677]!.name.en).toBe('For the Jugular');
    const base = setup('0_5', -1);
    const actual = setup('0_5', 20677, anoint);
    expect(actual.db.sum('BASE', 'Int') - base.db.sum('BASE', 'Int')).toBe(10);
    expect(actual.db.sum('INC', 'CritDamageBonusInc') - base.db.sum('INC', 'CritDamageBonusInc')).toBe(25);
  });

  it('keeps text parsing active for supported 1.0 stats with the old table registered', () => {
    registerPassiveMods(table);
    const node = Object.values(trees[1]!.nodes).find(n => n.stats.length === 1 && /^\+\d+ to Intelligence$/.test(n.stats[0]!))!;
    const base = setup('1_0', -1);
    expect(setup('1_0', node.id).db.sum('BASE', 'Int') - base.db.sum('BASE', 'Int')).toBe(Number(node.stats[0]!.match(/\d+/)![0]));
  });

  it('does not claim stale structured recovery proves support for 1.0 Remnant effects', () => {
    registerPassiveMods(table);
    const build = createEmptyBuild('poe2');
    build.classId = 'Monk';
    build.ascendancyId = '';
    build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [20677], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
    build.items = {};
    build.equipped = {};
    build.skills = [];
    const entries = collectBuildModCoverage(build, runCalcSetup(build)).details!.entries.filter(e => e.sourceId === 'tree:20677');
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some(e => e.status === 'structured')).toBe(false);
    expect(entries.some(e => e.status === 'unknown')).toBe(true);
  });
});
