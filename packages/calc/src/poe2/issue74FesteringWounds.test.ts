import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, EquipmentSlotId, GameId, Item } from '@webpob/core';
import { createEmptyBuild, getBaseItemStats } from '@webpob/data';
import { applyEnemyDebuffsToEnemyDb } from '../actorBusRuntime.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { registerOracleData } from '../oracleTestFixtures.js';

type FesteringConfig = Build['config'] & { festeringWoundsStacks?: number };

beforeAll(registerOracleData);

function poisonBuild(game: GameId, gemId: string, config: Partial<FesteringConfig> = {}): Build {
  const build = createEmptyBuild(game);
  build.id = `issue74-${game}-${gemId}`;
  build.level = 90;
  if (game === 'poe2') build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyChaosResist: 0,
    enemyShocked: false, usePowerCharges: false,
  }, config);
  const group = build.skills[0]!;
  group.includeInFullDps = true;
  group.gems = [{ instanceId: 'active', gemId, enabled: true, level: 20, quality: 0 }];
  return build;
}

function equip(build: Build, item: Item & { slotType: EquipmentSlotId }): void {
  build.items[item.id] = item;
  build.equipped[item.slotType] = item.id;
}

function gasGrenade(config: Partial<FesteringConfig> = {}): Build {
  const build = poisonBuild('poe2', 'poe2_toxicgrenade', {
    rage: 48, witheredStacks: 10, customMods: '+18 to Maximum Rage', ...config,
  });
  const group = build.skills[0]!;
  group.gems[0]!.skillPart = 2;
  group.gems.push(
    { instanceId: 'deadly-poison', gemId: 'poe2_deadlypoisonsupporttwo', enabled: true, level: 1, quality: 0 },
    { instanceId: 'tacatis-ire', gemId: 'poe2_tacatisiresupport', enabled: true, level: 1, quality: 0 },
  );
  equip(build, {
    id: 'crossbow', name: 'Test Crossbow', baseName: 'Trarthan Cannon', rarity: 'RARE', slotType: 'Weapon 1',
    quality: 0, implicits: [], explicits: [],
    weaponStats: {
      ...getBaseItemStats('Trarthan Cannon', 0, 'poe2')!.weapon!, physicalMin: 350, physicalMax: 730,
      elementalDamage: { Lightning: [20, 350], Cold: [120, 210] },
    },
  });
  equip(build, {
    id: 'ring', name: 'Original Sin', baseName: 'Amethyst Ring', rarity: 'UNIQUE', slotType: 'Ring 1',
    quality: 0, implicits: [], explicits: ['100% of Elemental Damage Converted to Chaos Damage'],
  });
  return build;
}

describe('PoE 2 1.0 Festering Wounds (#74)', () => {
  it.each([[0, 1], [1, 1.02], [10, 1.2], [20, 1.4], [25, 1.4], [4.9, 1.08], [-3, 1], [NaN, 1]])(
    'scales Gas Grenade Poison Cloud and Full DPS at %s stacks by %s', (stacks, expected) => {
      const baseline = calculateBuild(gasGrenade({ festeringWoundsStacks: 0 })).offence;
      const result = calculateBuild(gasGrenade({ festeringWoundsStacks: stacks })).offence;
      expect(baseline.poisonDps).toBeGreaterThan(0);
      expect(baseline.hitDps).toBe(0);
      expect(result.poisonDps / baseline.poisonDps).toBeCloseTo(expected, 4);
      expect(result.fullDps).toBe(result.poisonDps);
    },
  );

  it('stacks multiplicatively with Withered and Deadly Poison II on the Poison Cloud', () => {
    const noDebuffsBuild = gasGrenade({ witheredStacks: 0, festeringWoundsStacks: 0 });
    const noDebuffs = calculateBuild(noDebuffsBuild).offence.poisonDps;
    const [gas, deadlyPoison, tacatisIre] = noDebuffsBuild.skills[0]!.gems;
    noDebuffsBuild.skills[0]!.gems = [gas!, tacatisIre!];
    const noMagnitude = calculateBuild(noDebuffsBuild).offence.poisonDps;
    noDebuffsBuild.skills[0]!.gems = [gas!, deadlyPoison!];
    const noFaster = calculateBuild(noDebuffsBuild).offence.poisonDps;
    const withered = calculateBuild(gasGrenade({ festeringWoundsStacks: 0 })).offence.poisonDps;
    const both = calculateBuild(gasGrenade({ festeringWoundsStacks: 10 })).offence.poisonDps;
    // The Damage bucket rounds 1.48 × 0.70 to 1.04; Poison Magnitude doubles the result.
    expect(noDebuffs / noMagnitude).toBeCloseTo(2 * 1.04 / 1.48, 4);
    expect(noDebuffs / noFaster).toBeCloseTo(1.96, 4);
    expect(withered / noDebuffs).toBeCloseTo(1.5, 4);
    expect(both / noDebuffs).toBeCloseTo(1.8, 4);
  });

  it('accepts raw aliases and takes the explicit setting first, including zero', () => {
    const expected = calculateBuild(gasGrenade({ festeringWoundsStacks: 10 })).offence;
    for (const key of ['multiplierFesteringWounds', 'multiplierFesteringWoundStackCount', 'multiplierFesteringWoundStack']) {
      const output = calculateBuild(gasGrenade({ rawInputs: { [key]: 10 } })).offence;
      expect(output.poisonDps).toBe(expected.poisonDps);
      expect(output.fullDps).toBe(expected.fullDps);
    }
    const explicitZero = gasGrenade({ festeringWoundsStacks: 0, rawInputs: { multiplierFesteringWounds: 20 } });
    expect(calculateBuild(explicitZero).offence.poisonDps).toBe(calculateBuild(gasGrenade()).offence.poisonDps);
    expect(runCalcSetup(explicitZero).db.getEvalContext().multipliers.FesteringWounds).toBe(0);
    const rawZero = gasGrenade({ rawInputs: { multiplierFesteringWounds: 0, multiplierFesteringWoundStackCount: 20 } });
    expect(runCalcSetup(rawZero).db.getEvalContext().multipliers.FesteringWounds).toBe(0);
  });

  it('adds one Poison-only MORE modifier and marks the shared enemy and player contexts', () => {
    const { db, auraEnemyDb } = runCalcSetup(gasGrenade({ festeringWoundsStacks: 25 }));
    expect(db.getEvalContext().multipliers.FesteringWounds).toBe(20);
    expect(auraEnemyDb.getEvalContext().multipliers.FesteringWounds).toBe(20);
    expect(auraEnemyDb.getEvalContext().conditions.EnemyHasFesteringWounds).toBe(true);
    applyEnemyDebuffsToEnemyDb(auraEnemyDb, { game: 'poe2', festeringWoundsStacks: 20 });
    expect(auraEnemyDb.calcStat('PoisonDamageTaken')).toMatchObject({
      incPct: 0, moreMultiplier: 1.4, sources: [{ source: 'Festering Wounds (20)', type: 'MORE', value: 40 }],
    });
    const enemyDb = new ModDB();
    applyEnemyDebuffsToEnemyDb(enemyDb, { game: 'poe2', festeringWoundsStacks: 12.9 });
    expect(enemyDb.more('PoisonDamageTaken')).toBe(1.24);
    expect(enemyDb.more(['DamageTaken', 'DamageTakenOverTime', 'ChaosDamageTaken'])).toBe(1);
  });

  it('installs a modifier for preseeded stacks, replaces it, and removes it at zero', () => {
    const enemyDb = new ModDB();
    enemyDb.setMultiplier('FesteringWounds', 15);
    const debuff = { game: 'poe2', festeringWoundsStacks: 20 } as const;
    for (let attempt = 0; attempt < 2; attempt++) {
      applyEnemyDebuffsToEnemyDb(enemyDb, debuff);
      expect(enemyDb.calcStat('PoisonDamageTaken')).toMatchObject({
        moreMultiplier: 1.4, sources: [{ source: 'Festering Wounds (20)', type: 'MORE', value: 40 }],
      });
    }
    applyEnemyDebuffsToEnemyDb(enemyDb, { ...debuff, festeringWoundsStacks: 15 });
    expect(enemyDb.more('PoisonDamageTaken')).toBe(1.3);
    applyEnemyDebuffsToEnemyDb(enemyDb, { ...debuff, festeringWoundsStacks: 0 });
    expect(enemyDb.calcStat('PoisonDamageTaken')).toMatchObject({ moreMultiplier: 1, sources: [] });
    expect(enemyDb.getEvalContext().multipliers.FesteringWounds).toBe(0);
    expect(enemyDb.getEvalContext().conditions.EnemyHasFesteringWounds).toBe(false);
    enemyDb.setMultiplier('FesteringWounds', 15);
    applyEnemyDebuffsToEnemyDb(enemyDb, { game: 'poe2' });
    expect(enemyDb.more('PoisonDamageTaken')).toBe(1.3);
  });

  it('keeps damage, magnitude, and enemy debuff sources distinct in the player Poison DPS breakdown', () => {
    const output = calculateBuild(gasGrenade({
      customMods: '20% increased Chaos Damage\n20% increased Magnitude of Poison you inflict',
      festeringWoundsStacks: 20,
    }));
    const row = output.breakdowns.find(entry => entry.section === 'offence_ailment' && entry.label === 'Poison DPS');
    expect(row).toMatchObject({ total: output.offence.poisonDps, incPct: 0, moreMultiplier: 1 });
    expect(row?.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'Custom Modifiers', type: 'FLAG', value: '+20%' }),
      expect.objectContaining({ source: 'Custom Modifiers [Poison Magnitude]', type: 'FLAG', value: '+20%' }),
      expect.objectContaining({ source: 'Festering Wounds (20)', type: 'FLAG', value: '+40%' }),
      expect.objectContaining({ source: 'Withered (10)', type: 'FLAG', value: '+50%' }),
    ]));
  });

  it('scales minion Poison DPS and the ally summary from the same enemy debuff', () => {
    const build = poisonBuild('poe2', 'poe2_skeletalwarrior', {
      customMods: 'Minions have 100% chance to Poison on Hit',
    });
    const baseline = calculateBuild(build);
    Object.assign(build.config, { festeringWoundsStacks: 20 });
    const wounded = calculateBuild(build);
    expect(baseline.offence.poisonDps).toBeGreaterThan(0);
    expect(wounded.offence.hitDps).toBe(baseline.offence.hitDps);
    expect(wounded.offence.poisonDps - baseline.offence.poisonDps * 1.4).toBeCloseTo(0, 1);
    expect(wounded.allies?.[0]?.poisonDps).toBe(wounded.offence.poisonDps);
  });

  it('ignores Festering Wounds on PoE 1 builds and actor buses', () => {
    const build = poisonBuild('poe1', 'poe1_viperstrike');
    equip(build, {
      id: 'dagger', name: 'Test Dagger', baseName: 'Platinum Kris', rarity: 'NORMAL', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [], weaponStats: getBaseItemStats('Platinum Kris', 0, 'poe1')!.weapon!,
    });
    const baseline = calculateBuild(build).offence;
    Object.assign(build.config, {
      festeringWoundsStacks: 20,
      rawInputs: { multiplierFesteringWounds: 15, multiplierFesteringWoundStackCount: 15, multiplierFesteringWoundStack: 15 },
    });
    expect(baseline.poisonDps).toBeGreaterThan(0);
    expect(calculateBuild(build).offence.poisonDps).toBe(baseline.poisonDps);
    const { multipliers, stats } = runCalcSetup(build).db.getEvalContext();
    for (const name of ['FesteringWounds', 'FesteringWoundStackCount', 'FesteringWoundStack']) {
      expect(multipliers[name]).toBeUndefined();
      expect(stats[name]).toBeUndefined();
    }
    const enemyDb = new ModDB();
    applyEnemyDebuffsToEnemyDb(enemyDb, { game: 'poe1', festeringWoundsStacks: 20 });
    expect(enemyDb.more('PoisonDamageTaken')).toBe(1);
  });

  it('ignores explicit and raw Festering Wounds inputs on PoE 2 legacy trees', () => {
    const build = gasGrenade();
    build.tree.treeVersion = '0_5';
    const baseline = calculateBuild(build).offence.poisonDps;
    expect(baseline).toBeGreaterThan(0);
    Object.assign(build.config, {
      festeringWoundsStacks: 20,
      rawInputs: { multiplierFesteringWounds: 20, multiplierFesteringWoundStackCount: 20, multiplierFesteringWoundStack: 20 },
    });
    expect(calculateBuild(build).offence.poisonDps).toBe(baseline);
    const { db, auraEnemyDb } = runCalcSetup(build);
    const { multipliers, stats } = db.getEvalContext();
    for (const name of ['FesteringWounds', 'FesteringWoundStackCount', 'FesteringWoundStack']) {
      expect(multipliers[name]).toBeUndefined();
      expect(stats[name]).toBeUndefined();
    }
    applyEnemyDebuffsToEnemyDb(auraEnemyDb, { game: 'poe2', treeVersion: '0_5', festeringWoundsStacks: 20 });
    expect(auraEnemyDb.getEvalContext().multipliers.FesteringWounds).toBeUndefined();
    expect(auraEnemyDb.more('PoisonDamageTaken')).toBe(1);
  });
});
