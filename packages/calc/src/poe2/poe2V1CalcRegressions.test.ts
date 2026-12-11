import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Item, type Poe2RunesDataset } from '@webpob/core';
import { createSamplePoe2Build, getBaseItemStats, getTreeForGame, registerBaseItems, registerGemsData, registerPoe2RunesData, registerTreeData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { weaponTypeToModFlags } from '../calcSharedHelpers.js';
import { parseModLine } from '../modParser.js';
import { evaluatePoe2UnbakedSocketedRunes } from './poe2RuneRuntime.js';

const readData = (name: string) => JSON.parse(fs.readFileSync(
  new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'));
const dataset = readData('poe2-runes') as Poe2RunesDataset;
const newRunes = [
  'Ancient Rune of Extraction', 'Ancient Rune of Blades', 'Ancient Rune of Mechanism', 'Rune of Liberation',
  'Legacy of Horns of Brynden', 'Legacy of Mjölner', 'Legacy of Eyes of the Runefather',
  "Legacy of Winter's Bite", 'Legacy of Shiversting', 'Legacy of Greentusk', 'Legacy of Bluetongue',
  'Legacy of Redbeak', 'Legacy of Aegis Aurora', 'Legacy of The Fallen Formation',
  "Legacy of Seske's Spoon", "Legacy of Ervig's Cane", 'Legacy of Gatecrasher',
];
const allLines = newRunes.flatMap(name => Object.values(dataset.runes![name]!)
  .flatMap(entry => [...(entry.lines ?? []), ...(entry.bonded ?? [])]));
const uniqueLines = [...new Set(allLines)];

beforeAll(() => {
  registerBaseItems(readData('poe2-bases'));
  registerGemsData('poe2', readData('poe2-gems'));
  registerPoe2RunesData(dataset);
  const tree = getTreeForGame('poe2');
  registerTreeData({ ...tree, version: 'rune-regression', nodes: { ...tree.nodes,
    999999: { id: 999999, name: { en: 'Wisdom of the Maji', zh: '测试羁绊' }, kind: 'notable',
      x: 0, y: 0, adjacent: [], stats: [] },
  } });
});

function weapon(baseName: string, runes: string[], withStats: boolean): Item {
  return { id: 'weapon', name: baseName, baseName, rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0,
    implicits: [], explicits: [], runes,
    ...(withStats ? { weaponStats: getBaseItemStats(baseName, 0, 'poe2')!.weapon } : {}) };
}

function attackBuild(baseName: string, withStats = false) {
  const build = createSamplePoe2Build();
  build.ascendancyId = '';
  build.tree = { ...build.tree, treeVersion: 'rune-regression', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.items = { weapon: weapon(baseName, [], withStats) };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.skills = [{ id: 'main', label: 'Rune regression', enabled: true, gems: [{
    instanceId: 'main', gemId: baseName === 'Basket Trap' ? 'poe2_shrapneltrap' : 'poe2_swordslash',
    level: 20, quality: 0, enabled: true,
  }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, customMods: '', enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
    enemyShocked: false, shockValue: 0, rawInputs: {} };
  return build;
}

describe('1.0 rune parser coverage', () => {
  it('covers all 41 entries and 39 unique normal and bonded lines', () => {
    expect(allLines).toHaveLength(41);
    expect(uniqueLines).toHaveLength(39);
  });
  it.each(uniqueLines)('parses %s', line => {
    expect(parseModLine(line, 'probe', { game: 'poe2' }), line).not.toHaveLength(0);
  });
  it.each(['30% increased Damage with Traps', '20% more Damage against Heavy Stunned Enemies with Traps'])(
    'keeps the trap keyword on %s', line => {
      expect(parseModLine(line, 'probe', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Damage', flags: 0, keywordFlags: KeywordFlag.Trap }),
      ]);
    },
  );
});

describe.each([false, true])('1.0 weapon runes with weaponStats=%s', withStats => {
  it.each([
    ['Kopis', 'Legacy of Redbeak'], ['Kopis', 'Legacy of Bluetongue'], ['Kopis', 'Legacy of Greentusk'],
    ['Claymore', 'Legacy of Shiversting'], ['Claymore', 'Ancient Rune of Blades'],
    ['Phantom Kris', 'Ancient Rune of Extraction'], ['Phantom Kris', "Legacy of Winter's Bite"],
    ['Phantom Kris', "Legacy of Seske's Spoon"], ['Basket Trap', 'Ancient Rune of Mechanism'],
  ])('applies normal and bonded effects of %s / %s', (base, rune) => {
    const item = weapon(base!, [rune!], withStats);
    const entry = Object.values(dataset.runes![rune!]!)[0]!;
    for (const allowBonded of [false, true]) {
      const result = evaluatePoe2UnbakedSocketedRunes([{ slot: 'Weapon 1', item }], 'poe2', { datasetRunes: dataset, allowBonded });
      expect(result.details[0]!.skippedRunes).toEqual([]);
      expect(result.details[0]!.appliedRunes).toContain(rune);
      const lines = result.addedStatLines.flatMap(group => group.lines);
      expect(lines).toEqual(expect.arrayContaining(entry.lines!));
      if (allowBonded) expect(lines).toEqual(expect.arrayContaining(entry.bonded!));
      else for (const line of entry.bonded ?? []) expect(lines).not.toContain(line);
      for (const line of lines) expect(parseModLine(line, 'probe', { game: 'poe2' })).not.toHaveLength(0);
      const build = attackBuild(base!, withStats);
      build.items.weapon = item;
      if (allowBonded) build.tree.allocatedNodeIds = [999999];
      const setup = runCalcSetup(build);
      const appliedMods = setup.db.entriesByPrefix('').flatMap(([, mods]) => mods)
        .filter(mod => mod.source.startsWith('PoE 2 Rune'));
      const expectedMods = lines.flatMap(line => parseModLine(line, 'probe', { game: 'poe2' }));
      for (const { source: _source, ...expected } of expectedMods) {
        expect(appliedMods, `${base} / ${rune} / bonded=${allowBonded}`).toEqual(
          expect.arrayContaining([expect.objectContaining(expected)]),
        );
      }
    }
  });

  it.each([
    ['Legacy of Redbeak', 'conditionLowLife'], ['Legacy of Bluetongue', 'conditionLowMana'],
  ])('applies %s only in its low-pool condition', (rune, condition) => {
    const build = attackBuild('Kopis', withStats);
    const baseline = calculateBuild(build).offence.totalDps;
    expect(baseline).toBeGreaterThan(0);
    build.items.weapon!.runes = [rune!];
    expect(calculateBuild(build).offence.totalDps).toBe(baseline);
    build.config.rawInputs = { [condition!]: true };
    if (condition === 'conditionLowLife') build.config.conditionLowLife = true;
    expect(calculateBuild(build).offence.totalDps / baseline).toBeCloseTo(1.75, 2);
  });

  it.each(['100% increased Critical Hit Chance with Traps', '50% increased Critical Damage Bonus with Traps'])(
    'isolates %s to Shrapnel Trap', line => {
      const mods = parseModLine(line, 'probe', { game: 'poe2' });
      expect(mods[0]!.keywordFlags).toBe(KeywordFlag.Trap);
      for (const base of ['Kopis', 'Basket Trap']) {
        const build = attackBuild(base, withStats);
        const baseline = calculateBuild(build).offence;
        expect(baseline.totalDps).toBeGreaterThan(0);
        build.config.customMods = line;
        const buffed = calculateBuild(build).offence;
        if (base === 'Kopis') expect(buffed).toEqual(baseline);
        else expect(buffed.totalDps).toBeGreaterThan(baseline.totalDps);
      }
    },
  );

  it('sets Trap and Martial Weapon conditions and applies martial damage', () => {
    const build = attackBuild('Basket Trap', withStats);
    const setup = runCalcSetup(build);
    expect(setup.db.getEvalContext().conditions.UsingTrap).toBe(true);
    expect(setup.db.getEvalContext().conditions.UsingMartialWeapon).toBe(true);
    const baseline = calculateBuild(build).offence.totalDps;
    build.config.customMods = '100% increased Damage while wielding a Martial Weapon';
    expect(calculateBuild(build).offence.totalDps / baseline).toBeCloseTo(2, 2);
    const flags = weaponTypeToModFlags('Trap', false);
    expect(flags & ModFlag.Weapon1H).not.toBe(0);
    expect(flags & ModFlag.WeaponRanged).not.toBe(0);
    expect(flags & (ModFlag.Sword | ModFlag.WeaponMelee)).toBe(0);
  });

  it('scales socketed sword/dagger/trap runes with increased effect of Socketed Runes in localItem', () => {
    const build = attackBuild('Kopis', withStats);
    build.items.weapon!.runes = ['Legacy of Redbeak'];
    build.items.weapon!.implicits = ['{rune}75% increased Damage while on Low Life'];
    build.items.weapon!.explicits = ['100% increased effect of Socketed Runes'];
    build.config.conditionLowLife = true;
    build.config.rawInputs = { conditionLowLife: true };
    const baseline = calculateBuild(attackBuild('Kopis', withStats)).offence.totalDps;
    const scaled = calculateBuild(build).offence.totalDps;
    expect(scaled / baseline).toBeCloseTo(2.5, 2);
  });
});
