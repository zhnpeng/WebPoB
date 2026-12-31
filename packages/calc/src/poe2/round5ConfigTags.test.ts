import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

it.each([
  // enabled, Combat, Effective
  [true, undefined, undefined],
  [false, true, true],
  [true, false, false],
  [true, false, true],
  [true, false, undefined],
  [true, true, false],
] as const)('resolves poe2 options after raw import (enabled=%s, combat=%s, effective=%s)', (enabled, combat, effective) => {
  const build = createEmptyBuild('poe2');
  build.config.rawInputs = {
    clashCondition: enabled,
    conditionUsedLifeFlaskInPast8Sec: enabled,
    conditionUsedManaFlaskInPast8Sec: enabled,
    conditionKilledShockedLast3Seconds: enabled,
    conditionFrozenEnemyRecently: enabled,
    conditionAilmentConsumed: enabled,
    conditionEnemyIsolated: enabled,
    conditionEnemyCrushed: enabled,
    whirlwindBuffCold: enabled,
    multiplierNearbyEnemies: enabled ? 1 : 0,
    ...(combat === undefined ? {} : { conditionCombat: combat }),
    ...(effective === undefined ? {} : { conditionEffective: effective }),
  };
  const { db, auraEnemyDb } = runCalcSetup(build);
  const player = db.getEvalContext().conditions;
  const enemy = auraEnemyDb.getEvalContext().conditions;
  const inCombat = enabled && combat !== false;
  // CalcSetup's BUFFED mode disables both flags. A raw Combat override
  // alone leaves the Effective gate used by ConfigOptions.lua unchanged.
  const effectiveMode = effective !== false;
  expect(player).toMatchObject({
    Effective: effectiveMode,
    EnemyHigherLifePercent: enabled,
    UsedLifeFlaskInPast8Sec: inCombat,
    UsedManaFlaskInPast8Sec: inCombat,
    KilledShockedLast3Seconds: inCombat,
    FrozenEnemyRecently: inCombat,
    WhirlwindBuffCold: inCombat,
    OnlyOneNearbyEnemy: inCombat,
    AilmentConsumed: enabled && effectiveMode,
    EnemyIsolated: enabled && effectiveMode,
    EnemyCrushed: enabled && effectiveMode,
  });
  expect(db.getEvalContext().multipliers.NearbyEnemies).toBe(Number(inCombat));
  expect(enemy.WhirlwindBuffCold).toBeFalsy();
  expect(enemy).toMatchObject({
    Effective: effectiveMode,
    Isolated: enabled && effectiveMode,
    Crushed: enabled && effectiveMode,
    Chilled: enabled && effectiveMode,
  });
  expect(player.Isolated).toBeFalsy();
  expect(player.Crushed).toBeFalsy();
  expect(enemy.EnemyIsolated).toBeFalsy();
  expect(enemy.EnemyCrushed).toBeFalsy();
  expect(enemy.AilmentConsumed).toBeFalsy();
});
