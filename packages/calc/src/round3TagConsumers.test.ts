import { beforeAll, describe, expect, it } from 'vitest';
import type { GameId } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { ModDB } from './modDb.js';
import { runCalcSetup } from './calcSetup.js';
import { mergeEnemyConditions } from './setupConfigAndCharges.js';
import { registerOracleData } from './oracleTestFixtures.js';

beforeAll(registerOracleData);

describe.each(['poe1', 'poe2'] as const)('%s actor conditions', (game: GameId) => {
  it.each(['Frozen', 'Electrocuted', 'Pinned', 'HeavyStunned'])('merges enemy-only %s before deriving immobilisation', state => {
    const db = new ModDB();
    const enemy = new ModDB();
    const cfg = createEmptyBuild(game).config;
    cfg.rawInputs = { conditionEnemyIgnited: false, conditionEnemyShocked: true };
    enemy.setCondition(state, true);
    enemy.setCondition('Ignited', true);
    db.setCondition('EnemyChilled', true);
    mergeEnemyConditions(cfg, db, enemy);
    for (const name of [state, 'Immobilised', 'Ignited', 'Burning', 'Chilled', 'Shocked', 'AffectedByElementalAilment']) {
      expect(db.getEvalContext().conditions['Enemy' + name]).toBe(true);
      expect(enemy.getEvalContext().conditions[name]).toBe(true);
    }
    db.setCondition('Effective', false);
    mergeEnemyConditions(cfg, db, enemy);
    for (const name of [state, 'Immobilised', 'Ignited', 'Burning', 'Chilled', 'Shocked', 'AffectedByElementalAilment']) {
      expect(db.getEvalContext().conditions['Enemy' + name]).toBe(false);
      expect(enemy.getEvalContext().conditions[name]).toBe(false);
    }
  });

  it.each([[true, false], [false, true], [true, true], [false, false]])(
    'separates player Bleeding (%s) from EnemyBleeding (%s)', (self, target) => {
      const build = createEmptyBuild(game);
      build.config.rawInputs = { conditionBleeding: self, conditionEnemyBleeding: target };
      build.config.importedPartyMods = [{ name: 'CannotCauseBleeding', value: true, type: 'FLAG',
        flags: 0, keywordFlags: 0, source: 'Test' }];
      const { db, auraEnemyDb } = runCalcSetup(build);
      expect(db.getEvalContext().conditions.Bleeding).toBe(self);
      expect(db.getEvalContext().conditions.EnemyBleeding).toBe(target);
      expect(auraEnemyDb.getEvalContext().conditions.Bleeding).toBe(target);
      build.config.rawInputs.conditionEffective = false;
      const off = runCalcSetup(build);
      expect(off.db.getEvalContext().conditions.Bleeding).toBe(self);
      expect(off.db.getEvalContext().conditions.EnemyBleeding).toBe(false);
      expect(off.auraEnemyDb.getEvalContext().conditions.Bleeding).toBe(false);
      build.config.rawInputs.conditionCombat = false;
      expect(runCalcSetup(build).db.getEvalContext().conditions.Bleeding).toBe(false);
    });
});
