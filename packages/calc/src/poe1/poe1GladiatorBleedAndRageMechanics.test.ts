// Originally wave12Worker3Poe1MeleeGladiator.test.ts.
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GemInstance, Item } from '@webpob/core';
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
import { KeywordFlag, ModFlag } from '@webpob/core';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { computeAuthenticAilmentAndSkillDots } from '../skillActorRuntime.js';
import { calculateBuild } from '../engine.js';

function gem(gemId: string, quality = 0): GemInstance {
  return { instanceId: gemId, gemId, level: 20, quality, enabled: true };
}

function fixture(skill = 'poe1_groundslam', quality = 0, mods = ''): Build {
  const sample = createSamplePoe1Build();
  const weapon: Item = {
    id: 'synthetic-axe', name: 'Synthetic Axe', baseName: 'Vaal Axe', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
  };
  return {
    ...sample, classId: 'Marauder', ascendancyId: 'None',
    items: { [weapon.id]: weapon }, equipped: { 'Weapon 1': weapon.id },
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    skills: [{ id: 'attack', label: 'Synthetic Attack', enabled: true, gems: [gem(skill, quality)] }],
    mainSkillGroupId: 'attack',
    config: { ...sample.config, enemyArmour: 0, enemyShocked: false,
      rawInputs: {}, customMods: `Your Hits can't be Evaded\n${mods}` },
  };
}

describe('Wave 12 Worker 3: PoE 1 melee and Gladiator regressions', () => {
  beforeAll(() => {
    const data = new URL('../../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', data), 'utf8'))));
  });
  it('scales Admonisher damage by the configured number of recent warcries', () => {
    const build = fixture('poe1_groundslam', 0, "15% increased Damage for each time you've Warcried Recently");
    const plain = calculateBuild(build);
    build.config.rawInputs = { multiplierWarcryUsedRecently: 5 };
    expect(calculateBuild(build).offence.averageHit)
      .toBe(calculateBuild(fixture('poe1_groundslam', 0, '75% increased Damage')).offence.averageHit);
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(plain.offence.averageHit);
  });

  it('uses the average Multistrike repeat for single-stack bleeding', () => {
    const db = new ModDB();
    db.addMods(parseModLine('100% chance to cause Bleeding', 'Synthetic', { game: 'poe1' }));
    db.addMod({ name: 'RepeatCount', type: 'BASE', value: 2, flags: ModFlag.Melee, keywordFlags: 0, source: 'Synthetic' });
    db.addMod({ name: 'RepeatOneDamage', type: 'MORE', value: 22, flags: ModFlag.Melee, keywordFlags: 0, source: 'Synthetic' });
    db.addMod({ name: 'RepeatTwoDamage', type: 'MORE', value: 44, flags: ModFlag.Melee, keywordFlags: 0, source: 'Synthetic' });
    const result = computeAuthenticAilmentAndSkillDots({ game: 'poe1', skillDb: db, enemyDb: new ModDB(),
      baseDamageByType: { Physical: 1000 }, flags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit, speed: 2 });
    expect(result.bleed.singleStackDps).toBeCloseTo(700 * 1.22, 5);
  });

  it('honors the imported bleed count for Crimson Dance instead of deriving it from attack speed', () => {
    const db = new ModDB();
    db.addMods(parseModLine('100% chance to cause Bleeding', 'Synthetic', { game: 'poe1' }));
    db.addMods(parseModLine('You can inflict Bleeding on an Enemy up to 8 times', 'Synthetic', { game: 'poe1' }));
    db.setMultiplier('BleedsOnEnemy', 2);
    const compute = (speed: number) => computeAuthenticAilmentAndSkillDots({ game: 'poe1', skillDb: db,
      enemyDb: new ModDB(), baseDamageByType: { Physical: 1000 }, flags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit, speed });
    expect(compute(2).bleed.effectiveStacks).toBe(2);
    expect(compute(10).bleed.totalDps).toBe(compute(2).bleed.totalDps);
    expect(compute(2).bleed.totalDps).toBeCloseTo(700, 5);
  });

  it('uses flask presence and excludes channelled and triggered skills for Master Distiller', () => {
    const db = new ModDB();
    db.addMods(parseModLine('If Bismuth Flask Charges are consumed, Penetrate 30% Elemental Resistances', 'Synthetic', { game: 'poe1' }));
    expect(db.sum('BASE', 'ElementalPenetration')).toBe(0);
    db.setCondition('HaveBismuthFlask', true);
    expect(db.sum('BASE', 'ElementalPenetration')).toBe(30);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Triggered: true } });
    expect(db.sum('BASE', 'ElementalPenetration')).toBe(0);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Channel: true } });
    expect(db.sum('BASE', 'ElementalPenetration')).toBe(0);
  });

  it('ignores configured Rage damage without a way to gain Rage', () => {
    const build = fixture();
    const plain = calculateBuild(build);
    build.config.rage = 30;
    expect(calculateBuild(build).offence.averageHit).toBe(plain.offence.averageHit);
    build.config.customMods += '\nGain 1 Rage on Melee Hit';
    expect(calculateBuild(build).offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.3, 3);
    build.config.customMods = "Your Hits can't be Evaded\nGain 1 Rage on Hit with Axes";
    expect(calculateBuild(build).offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.3, 3);
  });
});
