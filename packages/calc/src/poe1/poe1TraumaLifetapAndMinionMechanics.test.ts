// Originally wave9Worker3Poe1MeleeMinion.test.ts.
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GemInstance, Item } from '@webpob/core';
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
import { calculateBuild } from '../engine.js';

function gem(gemId: string, quality = 0): GemInstance {
  return { instanceId: gemId, gemId, level: 20, quality, enabled: true };
}

function fixture(skill = 'poe1_boneshatteraltx', quality = 0, mods = ''): Build {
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

describe('Wave 9 Worker 3: PoE 1 melee and minion mechanisms', () => {
  beforeAll(() => {
    const data = new URL('../../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', data), 'utf8'))));
  });

  it('includes the hit reaching ten Complex Trauma stacks in the default damage estimate', () => {
    const build = fixture();
    const automatic = calculateBuild(build);
    const ten = calculateBuild({ ...build, config: { ...build.config, rawInputs: { multiplierTraumaStacks: 10 } } });
    expect(automatic.offence.averageHit).toBe(ten.offence.averageHit);
    const aboveCap = calculateBuild({ ...build, config: { ...build.config, rawInputs: { multiplierTraumaStacks: 30 } } });
    expect(aboveCap.offence.averageHit).toBe(ten.offence.averageHit);
  });

  it('adds quality to per-Trauma MORE damage before scaling by the stack count', () => {
    const atTen = (quality: number) => {
      const build = fixture('poe1_boneshatteraltx', quality, '100% chance to cause Bleeding');
      build.config.rawInputs = { multiplierTraumaStacks: 10 };
      return calculateBuild(build);
    };
    const plain = atTen(0);
    const twenty = atTen(20);
    const thirty = atTen(30);
    expect(twenty.offence.averageHit / plain.offence.averageHit).toBeCloseTo(3 / 2.5, 3);
    expect(thirty.offence.averageHit / plain.offence.averageHit).toBeCloseTo(3.2 / 2.5, 3);
    expect(twenty.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(3 / 2.5, 3);
    expect(atTen(0).offence.averageHit).toBe(plain.offence.averageHit);
  });

  it('activates cost-life damage modifiers with Lifetap even when the Lifetap buff is off', () => {
    const build = fixture('poe1_groundslam', 0, '40% increased Damage with Skills that Cost Life');
    const free = calculateBuild(fixture('poe1_groundslam'));
    expect(calculateBuild(build).offence.averageHit).toBe(free.offence.averageHit);
    build.skills[0]!.gems.push(gem('poe1_supportlifetap'));
    const life = calculateBuild(build);
    const reference = calculateBuild({ ...build, config: { ...build.config,
      customMods: "Your Hits can't be Evaded\n40% increased Damage" } });
    expect(life.offence.averageHit).toBe(reference.offence.averageHit);
    expect(life.offence.averageHit).toBeGreaterThan(free.offence.averageHit);
  });

  it('does not confuse an item named Berserker with an existing Berserk buff', () => {
    const build = fixture('poe1_groundslam');
    build.config.rage = 8;
    const gloves: Item = { id: 'rage-gloves', name: 'Synthetic Gloves', baseName: 'Iron Gauntlets',
      rarity: 'RARE', slotType: 'Gloves', quality: 0, implicits: [], explicits: ['50% increased Rage Effect', 'Gain 1 Rage on Melee Hit'] };
    build.items[gloves.id] = gloves;
    build.equipped.Gloves = gloves.id;
    const unbuffed = calculateBuild(build);
    build.skills.push({ id: 'berserk', label: 'Berserk', enabled: true,
      gems: [{ ...gem('poe1_berserk'), level: 10 }] });
    const neutralName = calculateBuild(build);
    const berserkerName = calculateBuild({ ...build, items: { ...build.items,
      [gloves.id]: { ...gloves, name: 'Will of the Berserker' } } });
    expect(neutralName.offence.averageHit).toBeGreaterThan(unbuffed.offence.averageHit);
    expect(berserkerName.offence.averageHit).toBe(neutralName.offence.averageHit);
    expect(berserkerName.offence.speed).toBe(neutralName.offence.speed);
  });

  it('includes matching socket quality in warcry and Autoexertion cooldown recovery', () => {
    const build = fixture('poe1_groundslam');
    const plain = calculateBuild(build);
    const body: Item = { id: 'cry-armour', name: 'Synthetic Plate', baseName: 'Titan Plate',
      rarity: 'RARE', slotType: 'Body Armour', quality: 0, sockets: 'R-R', implicits: [], explicits: [] };
    build.items[body.id] = body;
    build.equipped['Body Armour'] = body.id;
    build.skills.push({ id: 'cries', label: 'Warcries', enabled: true, slot: 'Body Armour',
      gems: [gem('poe1_intimidatingcry'), gem('poe1_autoexertion')] });
    const matching = calculateBuild(build);
    const cooldown = Math.ceil(8 / 1.44 / .033) * .033; // Cry Q10:20%, Autoexertion L20:19% + Q10:5%.
    expect(matching.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1 + 2 / (plain.offence.speed * cooldown), 3);
    const white = calculateBuild({ ...build, items: { ...build.items, [body.id]: { ...body, sockets: 'W-W' } } });
    expect(matching.offence.averageHit).toBeGreaterThan(white.offence.averageHit);
  });

});
