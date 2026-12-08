import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { calculateBuild, runCalcSetup } from '../index.js';
import type { Item } from '@webpob/core';

const hubris: Item = {
  id: 'hubris', name: 'Elegant Hubris', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
  slotType: 'Any', quality: 0, implicits: [],
  explicits: ['Commissioned 2000 coins to commemorate Caspiro', 'Passives in radius are Conquered by the Eternal Empire'],
};
const meek: Item = {
  id: 'meek', name: 'Might of the Meek', baseName: 'Crimson Jewel', rarity: 'UNIQUE',
  slotType: 'Any', quality: 0, implicits: [],
  rawText: 'Radius: Large',
  explicits: ['50% increased Effect of non-Keystone Passive Skills in Radius', 'Notable Passive Skills in Radius grant nothing'],
};
const warriorsTale: Item = {
  id: 'warrior', name: "Warrior's Tale", baseName: 'Crimson Jewel', rarity: 'UNIQUE',
  slotType: 'Any', quality: 0, implicits: [],
  explicits: ['100% increased Effect of Tattoos in Radius'],
};

function makeBuild(jewel: Item) {
  const build = createEmptyBuild('poe1');
  build.classId = 'Witch';
  build.ascendancyId = 'None';
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [6230, 31683, 48828];
  build.tree.socketedJewels = { 6230: hubris.id, 31683: jewel.id };
  build.items = { [hubris.id]: hubris, [jewel.id]: jewel };
  return build;
}

describe('PoE 1 Timeless conquest and overlapping passive effects', () => {
  beforeAll(() => {
    const file = path.resolve(__dirname, '../../../../apps/web/public/data/poe1-tree-3_30.json');
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(file, 'utf8')) as CompactTreePayload));
  });

  it('suppresses Might of the Meek deltas on an Elegant Hubris small passive', () => {
    const build = makeBuild(meek);
    expect(calculateBuild(build).defence.str).toBe(14);
    expect(runCalcSetup(build).db.sum('INC', 'PhysicalDamage')).toBe(0);
    delete build.tree.socketedJewels![6230];
    expect(calculateBuild(build).defence.str).toBeGreaterThan(14);
    expect(runCalcSetup(build).db.sum('INC', 'PhysicalDamage')).toBeGreaterThan(0);
  });

  it("suppresses Warrior's Tale amplification of an Elegant Hubris tattoo", () => {
    const build = makeBuild(warriorsTale);
    build.tree.nodeOverrides = { 48828: { name: 'Tattoo of the Ramako', stats: ['+10 to Strength'] } };
    expect(calculateBuild(build).defence.str).toBe(14);
    delete build.tree.socketedJewels![6230];
    expect(calculateBuild(build).defence.str).toBe(34);
  });
});
