import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type CharacterClassDef, type PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild, getClassDef, getTreeForGame, hydrateCompactTree,
  registerClassesData, registerGemsData, registerTreeData, setLatestTreeVersion,
  type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';

function loadJson<T>(filename: string): T {
  return JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${filename}`, import.meta.url), 'utf8')) as T;
}

const compactV1 = loadJson<CompactTreePayload>('poe2-tree-1_0.json');
const compactV05 = loadJson<CompactTreePayload>('poe2-tree-0_5.json');
const classes = loadJson<{ classes: CharacterClassDef[] }>('poe2-classes.json').classes;
let v1: PassiveTreeData;
let v05: PassiveTreeData;

beforeAll(() => {
  v05 = hydrateCompactTree(compactV05);
  v1 = hydrateCompactTree(compactV1);
  registerTreeData(v05);
  registerTreeData(v1);
  registerClassesData('poe2', classes);
  registerGemsData('poe2', loadJson<CompactGemsPayload>('poe2-gems.json'));
  const manifest = loadJson<{ games: { poe2: { latestTreeVersion: string } } }>('manifest.json');
  expect(manifest.games.poe2.latestTreeVersion).toBe('1_0');
  setLatestTreeVersion('poe2', manifest.games.poe2.latestTreeVersion);
});

function buildFor(classId = 'Mercenary', version = '1_0', allocated: number[] = []): Build {
  const build = createEmptyBuild('poe2');
  build.classId = classId;
  build.ascendancyId = '';
  build.level = 80;
  build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: allocated,
    weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.skills = [];
  build.items = {};
  build.equipped = {};
  build.config.customMods = '';
  return build;
}

function expectCleanCalculation(build: Build) {
  const result = calculateBuild(build);
  // Check all nested numeric results for NaN; key pools and DPS must also be finite.
  function noNaN(value: unknown, location = 'output'): void {
    if (typeof value === 'number') expect(Number.isNaN(value), location).toBe(false);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) noNaN(child, `${location}.${key}`);
    }
  }
  noNaN(result);
  for (const value of [result.defence.life, result.defence.mana, result.defence.energyShield,
    result.defence.armour, result.defence.evasion, result.offence.totalDps]) {
    expect(Number.isFinite(value)).toBe(true);
  }
  expect(result.defence.life).toBeGreaterThan(0);
  return result;
}

describe('official PoE 2 1.0 tree and classes calculation regressions', () => {
  it('hydrates and registers the complete official structure, including distilled notables', () => {
    expect(compactV1.version).toBe('1_0');
    expect(v1.isOfficialFull).toBe(true);
    expect(getTreeForGame('poe2', '1_0')).toBe(v1);
    const nodes = Object.values(v1.nodes);
    expect(nodes.length).toBeGreaterThanOrEqual(4950);
    expect(nodes.filter(n => n.kind === 'jewel').length).toBeGreaterThanOrEqual(60);
    expect(nodes.filter(n => n.kind === 'keystone').length).toBeGreaterThanOrEqual(38);
    expect(nodes.filter(n => n.kind === 'notable' && n.adjacent.length === 0).length).toBeGreaterThanOrEqual(17);
    expect(v1.nodes[11184]).toMatchObject({ name: { en: "Zarokh's Gift" }, kind: 'notable', adjacent: [] });
    expect(compactV1.nodes.filter(n => n.uc).length).toBeGreaterThanOrEqual(180);
    expect(nodes.filter(n => n.unlockConstraint).length).toBeGreaterThanOrEqual(180);
    expect(compactV1.nodes.filter(n => n.co).length).toBeGreaterThanOrEqual(80);
    expect(nodes.filter(n => n.classOptions).length).toBeGreaterThanOrEqual(80);
    for (const name of ['Embrace the Night', 'Arcane Archery', 'Trarthan Ingenuity']) {
      expect(nodes.find(n => n.name.en === name)?.kind, name).toBe('keystone');
    }
  });

  it('contains no raw PoE 2 display markup in either hydrated locale', () => {
    for (const node of Object.values(v1.nodes)) {
      for (const text of [node.name.en, node.name.zh, ...node.stats, ...(node.statsZh ?? [])]) {
        expect(text, `node ${node.id}`).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
      }
    }
  });

  it.each([
    ['Duelist', 'Knight', 50986], ['Duelist', 'Master at Arms', 50986],
    ['Shadow', 'Assassin', 44683], ['Shadow', 'Infiltrator', 44683],
  ] as const)('calculates registered %s / %s with its real start and ascendancy nodes', (classId, ascendancyId, start) => {
    expect(getClassDef('poe2', classId)?.ascendancies.map(a => a.id)).toContain(ascendancyId);
    expect(v1.classStartNodeIds[classId]).toBe(start);
    expect(v1.nodes[start]?.kind).toBe('start');
    const ascendancyNodes = Object.values(v1.nodes).filter(n => n.ascendancyId === ascendancyId);
    expect(ascendancyNodes.length).toBeGreaterThan(1);
    const build = buildFor(classId, '1_0', [start, ...ascendancyNodes.filter(n => !n.unlockConstraint).map(n => n.id)]);
    build.ascendancyId = ascendancyId;
    expectCleanCalculation(build);
    expect(runCalcSetup(build).allAllocatedNodeDefs.some(n => n.ascendancyId === ascendancyId)).toBe(true);
  });

  it.each(['Mercenary', 'Duelist'])('applies the real node 2455 class override for %s', classId => {
    const build = buildFor(classId, '1_0', [50986, 59915, 2455]);
    const baseline = buildFor(classId, '1_0', [50986, 59915]);
    const setup = runCalcSetup(build);
    const base = runCalcSetup(baseline);
    const attack = setup.db.sum('INC', 'Damage', ModFlag.Attack) - base.db.sum('INC', 'Damage', ModFlag.Attack);
    const projectile = setup.db.sum('INC', 'Damage', ModFlag.Projectile) - base.db.sum('INC', 'Damage', ModFlag.Projectile);
    expect(attack).toBe(classId === 'Duelist' ? 8 : 0);
    expect(projectile).toBe(classId === 'Mercenary' ? 8 : 0);
    expectCleanCalculation(build);
  });

  it('allocates real Embrace the Night and replaces Spirit with level-scaled Nightguard', () => {
    const night = Object.values(v1.nodes).find(n => n.name.en === 'Embrace the Night')!;
    // Modifier-only fixtures omit the class root so unrelated paths do not add noise.
    const build = buildFor('Shadow', '1_0', [night.id]);
    build.config.customMods = '+100 to Spirit';
    const baseline = expectCleanCalculation({ ...build, tree: { ...build.tree, allocatedNodeIds: [] } });
    expect(baseline.defence.spirit).toBeGreaterThan(0);
    const result = expectCleanCalculation(build);
    expect(result.defence.spirit).toBe(0);
    expect(result.defence.darkness).toBe(900);
  });

  it('allocates real Arcane Archery and includes Wand bonuses alongside a Bow', () => {
    const archery = Object.values(v1.nodes).find(n => n.name.en === 'Arcane Archery')!;
    const build = buildFor('Duelist', '1_0', [archery.id]);
    build.items = {
      bow: { id: 'bow', name: 'Synthetic Bow', baseName: 'Crude Bow', rarity: 'NORMAL', slotType: 'Weapon 1',
        quality: 0, implicits: [], explicits: [], weaponStats: { weaponType: 'Bow', twoHanded: true,
          physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5 } },
      wand: { id: 'wand', name: 'Synthetic Wand', baseName: 'Wand', rarity: 'NORMAL', slotType: 'Weapon 2',
        quality: 0, implicits: [], explicits: ['+80 to maximum Life'], weaponStats: { weaponType: 'Wand',
          twoHanded: false, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 } },
    };
    build.equipped = { 'Weapon 1': 'bow', 'Weapon 2': 'wand' };
    const baseline = expectCleanCalculation({ ...build, tree: { ...build.tree, allocatedNodeIds: [] } });
    const result = expectCleanCalculation(build);
    // +80 flat Life on Wand scaled by official 1.0 "50% less bonuses gained from Equipped Wand" = +40 base Life (* 1.05 PoE 2 campaign quest bonus = +42).
    expect(runCalcSetup(build).db.sum('BASE', 'Life') - runCalcSetup({ ...build, tree: { ...build.tree, allocatedNodeIds: [] } }).db.sum('BASE', 'Life')).toBe(40);
    expect(result.defence.life - baseline.defence.life).toBe(42);
    const conditions = runCalcSetup(build).db.getEvalContext().conditions;
    expect(conditions.UsingBow).toBe(true);
    expect(conditions.UsingWand).toBe(true);
  });

  it('keeps real 0_5 Witchhunter allocations independent of concurrent 1_0 registration', () => {
    const oldBuild = buildFor('Mercenary', '0_5', [50986, 59915, 2455]);
    oldBuild.ascendancyId = 'Witchhunter';
    const newBuild = buildFor('Duelist', '1_0', [50986, 59915, 2455]);
    for (const id of oldBuild.tree.allocatedNodeIds) expect(v05.nodes[id]).toBeDefined();
    const oldResult = expectCleanCalculation(oldBuild);
    const newResult = expectCleanCalculation(newBuild);
    // The same ID is Projectile Damage in 0_5 and Attack Damage for Duelist in 1_0.
    const oldMods = () => runCalcSetup(oldBuild).db.sum('INC', 'Damage', ModFlag.Projectile);
    const oldProjectile = oldMods();
    const oldBaseline = buildFor('Mercenary', '0_5', [50986, 59915]);
    oldBaseline.ascendancyId = 'Witchhunter';
    expect(oldProjectile - runCalcSetup(oldBaseline).db.sum('INC', 'Damage', ModFlag.Projectile)).toBe(8);
    const newBaseline = buildFor('Duelist', '1_0', [50986, 59915]);
    expect(runCalcSetup(newBuild).db.sum('INC', 'Damage', ModFlag.Projectile))
      .toBe(runCalcSetup(newBaseline).db.sum('INC', 'Damage', ModFlag.Projectile));
    expect(v05.nodes[14793]).toBeUndefined();
    expect(v1.nodes[14793]?.name.en).toBe('Embrace the Night');
    // Reverse registration order must preserve both exact trees and the manifest default.
    registerTreeData(v1);
    registerTreeData(v05);
    expect(getTreeForGame('poe2', oldBuild.tree.treeVersion)).toBe(v05);
    expect(getTreeForGame('poe2', newBuild.tree.treeVersion)).toBe(v1);
    expect(getTreeForGame('poe2')).toBe(v1);
    expect(expectCleanCalculation(oldBuild)).toEqual(oldResult);
    expect(expectCleanCalculation(newBuild)).toEqual(newResult);
    expect(oldMods()).toBe(oldProjectile);
  });
});
