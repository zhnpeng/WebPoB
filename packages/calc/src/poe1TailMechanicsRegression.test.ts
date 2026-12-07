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
});
