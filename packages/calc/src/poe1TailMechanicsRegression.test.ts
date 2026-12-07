import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe1Build, registerGemsData, hydrateCompactTree, registerTreeData } from '@webpob/data';
import type { Build, Item } from '@webpob/core';
import { calculateBuild } from './engine.js';

describe('PoE 1 General’s Cry main-skill DPS', () => {
  beforeAll(() => {
    const data = new URL('../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', data), 'utf8'))));
  });

  it('includes the warrior quantity and cooldown in hit DPS and uses no player mana', () => {
    const sample = createSamplePoe1Build();
    const axe: Item = {
      id: 'axe', name: 'Synthetic Axe', baseName: 'Vaal Axe', rarity: 'RARE', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
    };
    const build: Build = {
      ...sample, classId: 'Marauder', ascendancyId: 'None', items: { axe }, equipped: { 'Weapon 1': 'axe' },
      tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      skills: [{ id: 'main', label: 'Attack', enabled: true, gems: [
        { instanceId: 'slam', gemId: 'poe1_groundslam', level: 20, quality: 0, enabled: true },
        { instanceId: 'cry', gemId: 'poe1_generalscry', level: 20, quality: 0, enabled: true },
      ] }], mainSkillGroupId: 'main',
      config: { ...sample.config, enemyArmour: 0, enemyShocked: false, rawInputs: {}, customMods: "Your Hits can't be Evaded" },
    };
    const result = calculateBuild(build).offence;
    expect(result.hitDps).toBeCloseTo(result.averageHit * 5 * 0.33, 1);
    expect(result.totalDps).toBeCloseTo(result.hitDps, 1);
    expect(result.manaCost).toBe(0);
  });

  it('does not apply General’s Cry warrior DPS or zero cost to cooldown-gated melee skills', () => {
    const sample = createSamplePoe1Build();
    const axe: Item = {
      id: 'axe', name: 'Synthetic Axe', baseName: 'Vaal Axe', rarity: 'RARE', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
    };
    const makeBuild = (withGeneralsCry: boolean): Build => ({
      ...sample, classId: 'Marauder', ascendancyId: 'None', items: { axe }, equipped: { 'Weapon 1': 'axe' },
      tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      skills: [{
        id: 'main', label: 'Vigilant Strike', enabled: true, gems: [
          { instanceId: 'vs', gemId: 'poe1_vigilantstrike', level: 20, quality: 0, enabled: true },
          ...(withGeneralsCry ? [{ instanceId: 'cry', gemId: 'poe1_generalscry', level: 20, quality: 0, enabled: true }] : []),
        ],
      }],
      mainSkillGroupId: 'main',
      config: { ...sample.config, enemyArmour: 0, enemyShocked: false, rawInputs: {}, customMods: "Your Hits can't be Evaded" },
    });
    const standalone = calculateBuild(makeBuild(false)).offence;
    const withCry = calculateBuild(makeBuild(true)).offence;
    expect(withCry.manaCost).toBe(standalone.manaCost);
    expect(withCry.manaCost).toBeGreaterThan(0);
    expect(withCry.hitDps).toBeCloseTo(standalone.hitDps, 2);
    expect(withCry.totalDps).toBeCloseTo(standalone.totalDps, 2);
  });

  it.each([1, 2])('separates Winter Orb cast speed from part %i projectile cadence', (part) => {
    const sample = createSamplePoe1Build();
    const build: Build = {
      ...sample, classId: 'Witch', ascendancyId: 'None', items: {}, equipped: {},
      tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      skills: [{ id: 'main', label: 'Winter Orb', enabled: true, gems: [
        { instanceId: 'orb', gemId: 'poe1_winterorb', level: 20, quality: 0, enabled: true, stageCount: 5, skillPart: part },
      ] }], mainSkillGroupId: 'main',
      config: { ...sample.config, rawInputs: {}, customMods: '20% more Cast Speed' },
    };
    const result = calculateBuild(build).offence;
    expect(result.speed).toBeCloseTo(4.8, 2);
    expect(result.hitDps / result.averageHit).toBeCloseTo(1.8 / 1.2 * (part === 1 ? 1.8 : 1), 2);
  });
});
