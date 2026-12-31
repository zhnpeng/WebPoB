import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

it.each([
  // enabled, Combat, Effective
  [true, undefined, undefined],
  [false, true, true],
  [true, false, undefined],
  [true, true, false],
] as const)('resolves poe1 options after raw import (enabled=%s, combat=%s, effective=%s)', (enabled, combat, effective) => {
  const build = createEmptyBuild('poe1');
  build.config.rawInputs = {
    closeCombatCombatRush: enabled,
    channellingCycloneCheck: enabled,
    meatShieldEnemyNearYou: enabled,
    changedStance: enabled,
    conditionWardBrokenPast2Seconds: enabled,
    conditionRavenousCorpseConsumed: enabled,
    ...(combat === undefined ? {} : { conditionCombat: combat }),
    ...(effective === undefined ? {} : { conditionEffective: effective }),
  };
  const { db, auraEnemyDb } = runCalcSetup(build);
  const player = db.getEvalContext().conditions;
  const enemy = auraEnemyDb.getEvalContext().conditions;
  const inCombat = enabled && combat !== false;
  const effectiveMode = combat !== false && effective !== false;
  expect(player).toMatchObject({
    Effective: effectiveMode,
    CombatRushActive: enabled,
    ChannellingCyclone: enabled,
    MeatShieldEnemyNearYou: enabled,
    ChangedStanceRecently: enabled,
    WardBrokenPast2Seconds: inCombat,
    RavenousCorpseConsumed: inCombat,
  });
  expect(enemy.MeatShieldEnemyNearYou).toBeFalsy();
  expect(enemy.CombatRushActive).toBeFalsy();
  expect(enemy.RavenousCorpseConsumed).toBeFalsy();
});
