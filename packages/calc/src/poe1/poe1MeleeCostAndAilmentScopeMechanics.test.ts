// Originally wave11Worker3Poe1MeleeBleed.test.ts.
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GemInstance, Item } from '@webpob/core';
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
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

describe('Wave 11 Worker 3: PoE 1 melee, buff and damage scopes', () => {
  beforeAll(() => {
    const data = new URL('../../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', data), 'utf8'))));
  });
  it('keeps life overleech damage active at full unreserved life', () => {
    const build = fixture('poe1_groundslam', 0,
      'Life Leech effects are not removed when Unreserved Life is Filled\n68% increased Damage while Leeching');
    const reference = fixture('poe1_groundslam', 0, '68% increased Damage');
    expect(calculateBuild(build).offence.averageHit).toBe(calculateBuild(reference).offence.averageHit);
    expect(calculateBuild(fixture('poe1_groundslam', 0, '68% increased Damage while Leeching')).offence.averageHit)
      .toBeLessThan(calculateBuild(reference).offence.averageHit);
  });

  it('uses partial attack life-cost conversion for cost-life conditionals', () => {
    const build = fixture('poe1_groundslam', 0,
      'Attack Skills Cost Life instead of 10% of Mana Cost\n40% increased Damage with Skills that Cost Life');
    expect(calculateBuild(build).offence.averageHit)
      .toBe(calculateBuild(fixture('poe1_groundslam', 0, '40% increased Damage')).offence.averageHit);
    const spell = fixture('poe1_fireball', 0,
      'Attack Skills Cost Life instead of 10% of Mana Cost\n40% increased Damage with Skills that Cost Life');
    expect(calculateBuild(spell).offence.averageHit).toBe(calculateBuild(fixture('poe1_fireball')).offence.averageHit);
  });

  it('includes action speed when estimating sustainable Trauma and accepts upstream traumaStacks input', () => {
    const build = fixture('poe1_boneshatter', 0, '100% increased Action Speed');
    const automatic = calculateBuild(build);
    const explicit = calculateBuild({ ...build, config: { ...build.config, rawInputs: { traumaStacks: 20 } } });
    expect(automatic.offence.averageHit).toBe(explicit.offence.averageHit);
    expect(automatic.offence.averageHit).toBeGreaterThan(calculateBuild(fixture('poe1_boneshatter')).offence.averageHit);
  });

  it('adds Lightning Conduit quality to the base damage per five percent shock', () => {
    const atQuality = (quality: number) => {
      const build = fixture('poe1_lightningconduit', quality);
      build.config.enemyShocked = true;
      build.config.shockValue = 55;
      build.config.rawInputs = { conditionEnemyShocked: true, conditionShockEffect: 55 };
      return calculateBuild(build).offence.averageHit;
    };
    // The default shock cap is 50%, hence ten five-percent steps.
    expect(atQuality(20) / atQuality(0)).toBeCloseTo(3.4 / 3, 3);
    expect(atQuality(30) / atQuality(0)).toBeCloseTo(3.6 / 3, 3);
  });

  it('keeps bow hits and attack ailments separate from Caustic Arrow ground damage', () => {
    const withMods = (mods: string) => {
      const build = fixture('poe1_causticarrow', 0, mods);
      const weapon = build.items['synthetic-axe']!;
      weapon.baseName = 'Short Bow';
      weapon.weaponStats = { ...weapon.weaponStats!, weaponType: 'Bow' };
      const offence = calculateBuild(build).offence;
      return { ...offence, groundDps: offence.totalDps - offence.hitDps };
    };
    const base = withMods('');
    const attack = withMods('12% increased Damage with Bows\n12% increased Damage with Ailments from Attack Skills');
    expect(attack.groundDps).toBeCloseTo(base.groundDps, 1);
    expect(attack.hitDps).toBeGreaterThan(base.hitDps);
    expect(withMods('12% increased Damage Over Time with Bow Skills').groundDps).toBeGreaterThan(base.groundDps);
    // Upstream's generic "Bow Attacks deal" modifier also scales the ground effect.
    expect(withMods('Bow Attacks deal 20% increased Damage').groundDps / base.groundDps).toBeCloseTo(1.2, 3);
  });

  it('scopes generic Damage with Bows to hits while Bow Skills DoT scales poison', () => {
    const build = fixture('poe1_causticarrowaltx', 0, '100% chance to Poison on Hit');
    const weapon = build.items['synthetic-axe']!;
    weapon.baseName = 'Short Bow';
    weapon.weaponStats = { ...weapon.weaponStats!, weaponType: 'Bow' };
    const base = calculateBuild(build);
    const hitOnly = calculateBuild({ ...build, config: { ...build.config, customMods: `${build.config.customMods}\n20% increased Damage with Bows` } });
    expect(hitOnly.offence.hitDps).toBeGreaterThan(base.offence.hitDps);
    expect(hitOnly.offence.poisonDps).toBeCloseTo(base.offence.poisonDps, 2);
    const bowDot = calculateBuild({ ...build, config: { ...build.config, customMods: `${build.config.customMods}\n20% increased Damage Over Time with Bow Skills` } });
    expect(bowDot.offence.poisonDps).toBeGreaterThan(base.offence.poisonDps);
  });

  it('scales Shield Charge damage linearly with distance up to sixty units', () => {
    const atDistance = (distance: number) => {
      const build = fixture('poe1_shieldcharge');
      build.items['synthetic-axe']!.weaponStats!.twoHanded = false;
      const shield: Item = { id: 'shield', name: 'Synthetic Shield', baseName: 'Colossal Tower Shield', rarity: 'RARE',
        slotType: 'Weapon 2', quality: 0, implicits: [], explicits: [], armourStats: { armour: 500, evasion: 0, energyShield: 0 } };
      build.items[shield.id] = shield;
      build.equipped['Weapon 2'] = shield.id;
      build.config.rawInputs = { enemyDistance: distance };
      return calculateBuild(build).offence.averageHit;
    };
    expect(atDistance(15) / atDistance(0)).toBeCloseTo(1.25, 3);
    expect(atDistance(60) / atDistance(0)).toBeCloseTo(2, 3);
    expect(atDistance(90)).toBe(atDistance(60));
  });

  it('applies the Smite aura once when Smite is the active attack', () => {
    const build = fixture('poe1_smite');
    build.items['synthetic-axe']!.weaponStats!.physicalMin = 0;
    build.items['synthetic-axe']!.weaponStats!.physicalMax = 0;
    const plain = calculateBuild(build).offence.averageHit;
    build.config.customMods += '\n100% increased effect of Non-Curse Auras from your Skills';
    expect(calculateBuild(build).offence.averageHit / plain).toBeCloseTo(2, 2);
  });
});
