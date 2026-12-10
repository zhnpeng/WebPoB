import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GameId, Item, Mod } from '@webpob/core';
import { createEmptyBuild, registerGemsData } from '@webpob/data';
import { applyPoe2SelfChillSlowPotency, computeRecharge, runCalcDefence } from '../calcDefence.js';
import { applyEnemyChill, computeOffence } from '../calcOffence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calcActionSpeedMod } from '../calcSharedHelpers.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { applyPoolZeroingAndKeystoneRules } from '../reservationAndPoolKeystones.js';

const mod = (name: string, type: Mod['type'], value: Mod['value'], source = 'Synthetic'): Mod =>
  ({ name, type, value, flags: 0, keywordFlags: 0, source });

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerGemsData(game, { game, count: 1, gems: [
      { id: 'recharge_chill_spell', en: 'Synthetic Chill Spell', cat: 'active', color: 'blue',
        tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, cc: 0, bd: { Cold: [100, 100] } },
    ] });
  }
});

function buildFor(game: GameId = 'poe2'): Build {
  const build = createEmptyBuild(game);
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.skills = [{ id: 'main', label: 'Synthetic', enabled: true,
    gems: [{ instanceId: 'main', gemId: 'recharge_chill_spell', enabled: true, level: 1, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, customMods: '', rawInputs: {},
    enemyChilled: false, enemyShocked: false, enemyIsBoss: 'None',
    powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0 };
  return build;
}

function itemWith(line: string, name = 'Synthetic Armour'): Item {
  return { id: 'armour', name, baseName: 'Synthetic Armour', rarity: 'UNIQUE',
    slotType: 'Body Armour', quality: 0, implicits: [], explicits: [line] };
}

function defenceFor(flags: string[] = [], game: GameId = 'poe2') {
  const build = buildFor(game);
  const setup = runCalcSetup(build);
  for (const name of flags) setup.db.addMod(mod(name, 'FLAG', true));
  setup.db.addMod(mod('Life', 'OVERRIDE', 1000));
  setup.db.addMod(mod('EnergyShield', 'OVERRIDE', 500));
  setup.db.addMod(mod('LifeRegen', 'BASE', 20));
  setup.db.addMod(mod('EnergyShieldRegen', 'BASE', 10));
  return { build, setup, result: runCalcDefence(build, setup) };
}

describe('PoE 2 #2681 independent Life and Energy Shield recharge', () => {
  it.each([
    [[], 0, 62.5, false, true],
    [['EnergyShieldRechargeAppliesToLife'], 125, 62.5, true, true],
    [['EnergyShieldRechargeAppliesToLife', 'NoEnergyShieldRecharge'], 125, 0, true, false],
    [['EternalYouth'], 125, 0, true, false],
    [['NoEnergyShieldRecharge'], 0, 0, false, false],
    [['EnergyShieldRechargeAppliesToLife', 'NoEsRecharge'], 125, 0, true, false],
    [['EnergyShieldRechargeAppliesToLife', 'CannotRecoverLifeOutsideLeech'], 0, 62.5, false, true],
    [['EnergyShieldRechargeAppliesToLife', 'CannotGainLife'], 0, 62.5, false, true],
    [['EnergyShieldRechargeAppliesToLife', 'CannotGainEnergyShield'], 125, 0, true, false],
    [['EnergyShieldRechargeAppliesToLife', 'CannotRecoverLifeOutsideLeech', 'CannotGainEnergyShield'], 0, 0, false, false],
    [['EnergyShieldRechargeAppliesToLife', 'NoEnergyShieldRecharge', 'CannotRecoverLifeOutsideLeech'], 0, 0, false, false],
  ] as const)('routes flags %j to Life %s and ES %s per second', (flags, life, es, toLife, toEs) => {
    const flagNames: readonly string[] = flags;
    const { setup, result } = defenceFor([...flags]);
    expect(result.defence).toMatchObject({ lifeRecharge: life, esRecharge: es,
      energyShieldRechargeAppliesToLife: toLife, energyShieldRechargeAppliesToEnergyShield: toEs });
    expect(setup.db.getEvalContext().stats.LifeRecharge).toBe(life);
    expect(setup.db.getEvalContext().stats.EnergyShieldRecharge).toBe(es);
    expect(result.defence.lifeRegen).toBe(flagNames.includes('CannotRecoverLifeOutsideLeech') ||
      flagNames.includes('CannotGainLife') ? 0 : 20);
    expect(result.defence.esRegen).toBe(flagNames.includes('CannotGainEnergyShield') ? 0 : 10);
  });

  it.each([
    ['Life Recharges', false],
    ['Life Recharges instead of Energy Shield', true],
    ['Energy Shield Recharge instead applies to Life', true],
  ] as const)('normalizes the equipped modifier %s into independent semantic flags', (line, replaces) => {
    const db = new ModDB();
    applyPoolZeroingAndKeystoneRules({ game: 'poe2', db,
      equippedItems: [{ slot: 'Body Armour', item: itemWith(line) }] });
    expect(db.flag('EnergyShieldRechargeAppliesToLife')).toBe(true);
    expect(db.flag('NoEnergyShieldRecharge')).toBe(replaces);
    expect(computeRecharge('poe2', db, 1000, 500)).toMatchObject({ lifeRecharge: 125,
      esRecharge: replaces ? 0 : 62.5 });
  });

  it('does not depend on the unique name, and EternalYouth aliases Life-only recharge', () => {
    const build = buildFor();
    build.items.armour = itemWith('Life Recharges', "Tetzlapokal's Desire");
    build.equipped['Body Armour'] = 'armour';
    const setup = runCalcSetup(build);
    expect(setup.db.flag('EnergyShieldRechargeAppliesToLife')).toBe(true);
    expect(setup.db.flag('NoEnergyShieldRecharge')).toBe(false);
    const alias = new ModDB();
    alias.addMod(mod('EternalYouth', 'FLAG', true));
    applyPoolZeroingAndKeystoneRules({ game: 'poe2', db: alias });
    expect(alias.flag('EnergyShieldRechargeAppliesToLife')).toBe(true);
    expect(alias.flag('NoEnergyShieldRecharge')).toBe(true);
  });

  it('uses recharge modifiers and each resource recovery multiplier, without adding to regeneration', () => {
    const { build, setup } = defenceFor(['EnergyShieldRechargeAppliesToLife']);
    setup.db.addMod(mod('EnergyShieldRecharge', 'INC', 100));
    setup.db.addMod(mod('EnergyShieldRecharge', 'MORE', 50));
    setup.db.addMod(mod('LifeRecoveryRate', 'INC', 20));
    setup.db.addMod(mod('EnergyShieldRecoveryRate', 'INC', 40));
    const result = runCalcDefence(build, setup);
    expect(result.defence.lifeRecharge).toBe(450);
    expect(result.defence.esRecharge).toBe(262.5);
    expect(result.defence.lifeRegen).toBe(24);
    expect(result.defence.esRegen).toBe(14);
  });

  it('supports the legacy recharge-rate alias and clamps negative rates and empty pools', () => {
    const db = new ModDB();
    db.addMod(mod('EnergyShieldRechargeAppliesToLife', 'FLAG', true));
    db.addMod(mod('EnergyShieldRechargeRate', 'INC', 100));
    expect(computeRecharge('poe2', db, 1000, 500)).toMatchObject({ lifeRecharge: 250, esRecharge: 125 });
    expect(computeRecharge('poe2', db, 0, 0)).toMatchObject({ lifeRecharge: 0, esRecharge: 0 });
    db.addMod(mod('EnergyShieldRecharge', 'INC', -300));
    expect(computeRecharge('poe2', db, 1000, 500)).toMatchObject({ lifeRecharge: 0, esRecharge: 0 });
  });
});

describe('PoE 2 #2621 Chill slow and boss slowing potency', () => {
  it.each(['None', 'Guardian', 'Pinnacle'] as const)(
    'applies default Chill once against %s without reducing its magnitude', boss => {
      const build = buildFor();
      build.config.enemyChilled = true;
      build.config.enemyIsBoss = boss;
      const player = new ModDB(), enemy = new ModDB();
      const expected = boss === 'None' ? 0.7 : 0.85;
      expect(applyEnemyChill(build, player, enemy)).toEqual({ enemyChillEffect: 30,
        enemyActionSpeedMod: expected });
      expect(calcActionSpeedMod(enemy, 'poe2')).toBeCloseTo(expected);
      expect(player.getEvalContext().multipliers.EnemyChillEffect).toBe(30);
      expect(applyEnemyChill(build, player, enemy)?.enemyActionSpeedMod).toBeCloseTo(expected);
      expect(enemy.sum('INC', 'ActionSpeed')).toBe(boss === 'None' ? -30 : -15);
    });

  it.each(['None', 'Pinnacle'] as const)('applies outgoing SlowMagnitude to %s', boss => {
    const build = buildFor();
    build.config.enemyChilled = true;
    build.config.enemyIsBoss = boss;
    const player = new ModDB(), enemy = new ModDB();
    player.addMod(mod('SlowMagnitude', 'INC', 100));
    player.addMod(mod('SlowMagnitude', 'MORE', 50));
    const result = applyEnemyChill(build, player, enemy);
    expect(result?.enemyChillEffect).toBe(30);
    expect(result?.enemyActionSpeedMod).toBeCloseTo(boss === 'None' ? 0.1 : 0.55);
  });

  it('replaces duplicate Chill slows with one slow and preserves unrelated action speed', () => {
    const build = buildFor();
    build.config.enemyChilled = true;
    const player = new ModDB(), enemy = new ModDB();
    enemy.addMod(mod('ActionSpeed', 'INC', -30, 'Chill'));
    enemy.addMod(mod('ActionSpeed', 'INC', -30, 'Chill'));
    enemy.addMod(mod('ActionSpeed', 'INC', 10, 'Synthetic Haste'));
    expect(applyEnemyChill(build, player, enemy)?.enemyActionSpeedMod).toBeCloseTo(0.8);
    expect(applyEnemyChill(build, player, enemy)?.enemyActionSpeedMod).toBeCloseTo(0.8);
  });

  it('activates conditional Chill before reconciling existing ailment and misc slows', () => {
    const build = buildFor();
    build.config.enemyChilled = true;
    const enemy = new ModDB();
    const conditional: Mod = { ...mod('ActionSpeed', 'INC', -30, 'Chill'),
      tags: [{ type: 'Condition', var: 'Chilled' }] };
    enemy.addMod(conditional);
    enemy.addMod(conditional);
    expect(applyEnemyChill(build, new ModDB(), enemy)?.enemyActionSpeedMod).toBeCloseTo(0.7);
  });

  it('scales Chill magnitude once, caps it, and keeps explicit configured magnitude', () => {
    const build = buildFor();
    build.config.rawInputs = { conditionEnemyChilled: true };
    const player = new ModDB(), enemy = new ModDB();
    player.addMod(mod('ChillMagnitude', 'INC', 100));
    expect(applyEnemyChill(build, player, enemy)?.enemyChillEffect).toBe(50);
    build.config.rawInputs.conditionEnemyChilledEffect = 40;
    expect(applyEnemyChill(build, player, enemy)?.enemyChillEffect).toBe(40);
    enemy.addMod(mod('SlowEffectOnSelf', 'MORE', -50));
    expect(applyEnemyChill(build, player, enemy)).toEqual({ enemyChillEffect: 40, enemyActionSpeedMod: 0.8 });
  });

  it('applies configured Chill and SlowMagnitude through the active skill calculation', () => {
    const build = buildFor();
    build.config.enemyChilled = true;
    build.config.enemyIsBoss = 'Pinnacle';
    build.config.customMods = 'Debuffs you inflict have 100% increased Slow Magnitude';
    const setup = runCalcSetup(build);
    const { defence } = runCalcDefence(build, setup);
    const result = computeOffence(build, setup.db, defence, setup.uniqueGearResult, 0,
      setup.auraMinionDb, setup.auraEnemyDb);
    expect(result.enemyChillEffect).toBe(30);
    expect(result.enemyActionSpeedMod).toBeCloseTo(0.7);
  });

  it('scales capped Chill stacks once on bosses, including repeated evaluation', () => {
    const build = buildFor();
    build.config.enemyChilled = true;
    build.config.enemyIsBoss = 'Pinnacle';
    build.config.rawInputs = { conditionEnemyChilledEffect: 20 };
    const player = new ModDB(), enemy = new ModDB();
    player.addMod(mod('ChillCanStack', 'FLAG', true));
    player.addMod(mod('ChillStacksMax', 'BASE', 2));
    enemy.setMultiplier('ChillStacks', 3);
    for (let i = 0; i < 2; i++) {
      expect(applyEnemyChill(build, player, enemy)).toEqual({ enemyChillEffect: 40,
        enemyActionSpeedMod: 0.8 });
    }
  });

  it('does not slow an enemy solely because the player is Chilled', () => {
    const build = buildFor();
    build.config.rawInputs = { conditionChilled: true };
    expect(applyEnemyChill(build, new ModDB(), new ModDB())).toEqual({
      enemyChillEffect: 0, enemyActionSpeedMod: 1 });
  });

  it.each(['SlowEffectOnSelf', 'SlowPotencyOnSelf'])('reduces player Chill slow with %s once', stat => {
    const db = new ModDB();
    db.addMod(mod('ActionSpeed', 'INC', -30, 'Chill'));
    db.addMod(mod(stat, 'INC', -50));
    applyPoe2SelfChillSlowPotency(db);
    expect(calcActionSpeedMod(db, 'poe2')).toBe(0.85);
    applyPoe2SelfChillSlowPotency(db);
    expect(calcActionSpeedMod(db, 'poe2')).toBe(0.85);
  });

  it('retains reversed Chill buffs and clamps excessive reduced slowing potency', () => {
    const reversed = new ModDB();
    reversed.addMod(mod('ActionSpeed', 'INC', 30, 'Chill'));
    reversed.addMod(mod('SlowEffectOnSelf', 'INC', -50));
    applyPoe2SelfChillSlowPotency(reversed);
    expect(calcActionSpeedMod(reversed, 'poe2')).toBe(1.3);
    const normal = new ModDB();
    normal.addMod(mod('ActionSpeed', 'INC', -30, 'Chill'));
    normal.addMod(mod('SlowEffectOnSelf', 'INC', -200));
    applyPoe2SelfChillSlowPotency(normal);
    expect(calcActionSpeedMod(normal, 'poe2')).toBe(1);
  });

  it('scales the configured player Chill for both movement and cast speed in the full pipeline', () => {
    const build = buildFor();
    const baseline = calculateBuild(build);
    build.config.rawInputs = { conditionChilled: true };
    const chilled = calculateBuild(build);
    build.config.customMods = '50% reduced Slowing Potency of Debuffs on You';
    const resistant = calculateBuild(build);
    expect(chilled.offence.speed / baseline.offence.speed).toBeCloseTo(0.7);
    expect(resistant.offence.speed / baseline.offence.speed).toBeCloseTo(0.85);
    expect(chilled.defence.movementSpeedPct).toBe(70);
    expect(resistant.defence.movementSpeedPct).toBe(85);
  });
});

describe('PoE 1 non-regression', () => {
  it('retains EternalYouth without adding PoE 2 replacement flags or changing regeneration', () => {
    const db = new ModDB();
    db.addMod(mod('EternalYouth', 'FLAG', true));
    applyPoolZeroingAndKeystoneRules({ game: 'poe1', db });
    expect(db.flag('EternalYouth')).toBe(true);
    expect(db.flag('EnergyShieldRechargeAppliesToLife')).toBe(false);
    expect(db.flag('NoEnergyShieldRecharge')).toBe(false);
    const { result } = defenceFor(['EternalYouth'], 'poe1');
    expect(result.defence.lifeRegen).toBe(20);
    expect(result.defence.esRegen).toBe(10);
    expect(result.defence.lifeRecharge).toBe(333);
    expect(result.defence.esRecharge).toBe(0);
  });

  it('uses the PoE 1 recharge constant and retains Life-only Eternal Youth semantics', () => {
    const db = new ModDB();
    expect(computeRecharge('poe1', db, 1000, 500).esRecharge).toBe(166.5);
    db.addMod(mod('EternalYouth', 'FLAG', true));
    expect(computeRecharge('poe1', db, 1000, 500)).toMatchObject({ lifeRecharge: 333, esRecharge: 0 });
  });

  it('does not inject PoE 2 enemy Chill or boss slowing potency into a PoE 1 enemy bus', () => {
    const build = buildFor('poe1');
    build.config.enemyChilled = true;
    build.config.enemyIsBoss = 'Pinnacle';
    const enemy = new ModDB();
    expect(applyEnemyChill(build, new ModDB(), enemy)).toBeUndefined();
    expect(enemy.sum('INC', 'ActionSpeed')).toBe(0);
    expect(enemy.more('SlowEffectOnSelf')).toBe(1);
  });

  it('preserves PoE 1 self-Chill speed when given a PoE 2 slowing-potency modifier', () => {
    const { build, setup } = defenceFor([], 'poe1');
    setup.db.addMod(mod('ActionSpeed', 'INC', -10, 'Chill'));
    setup.db.addMod(mod('SlowEffectOnSelf', 'INC', -50));
    expect(runCalcDefence(build, setup).defence.movementSpeedPct).toBe(90);
    expect(calcActionSpeedMod(setup.db, 'poe1')).toBe(0.9);
  });
});
