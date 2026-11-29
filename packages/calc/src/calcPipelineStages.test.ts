import { describe, expect, it } from 'vitest';
import { createSamplePoe1Build, createSamplePoe2Build } from '@webpob/data';
import {
  assembleCalcOutput,
  calculateBuild,
  computeOffence,
  runCalcDefence,
  runCalcSetup,
} from './index.js';

describe('5-stage calculation pipeline contracts (PoE 1 & PoE 2)', () => {
  it('composes Setup -> Defence -> Offence -> Breakdown identically to calculateBuild for PoE 1', () => {
    const build = createSamplePoe1Build();
    const setup = runCalcSetup(build);
    expect(setup.db).toBeDefined();
    expect(setup.ruleset.game).toBe('poe1');

    const def = runCalcDefence(build, setup);
    expect(def.life).toBeGreaterThan(0);
    expect(def.str).toBeGreaterThan(0);

    const offence = computeOffence(
      build,
      setup.db,
      def.defence,
      setup.uniqueGearResult,
      setup.activePower,
      setup.auraMinionDb,
      setup.auraEnemyDb,
      setup.preUniqueRes,
      def.postUniqueRes,
      setup.expandPoe2LocalRunes,
    );
    const composed = assembleCalcOutput(build, setup, def, offence);
    const direct = calculateBuild(build);

    expect(composed.defence.life).toBe(direct.defence.life);
    expect(composed.defence.energyShield).toBe(direct.defence.energyShield);
    expect(composed.defence.mana).toBe(direct.defence.mana);
    expect(composed.offence.totalDps).toBe(direct.offence.totalDps);
    expect(composed.breakdowns.length).toBe(direct.breakdowns.length);
  });

  it('composes Setup -> Defence -> Offence -> Breakdown identically to calculateBuild for PoE 2', () => {
    const build = createSamplePoe2Build();
    const setup = runCalcSetup(build);
    expect(setup.ruleset.game).toBe('poe2');
    expect(setup.ruleset.supportsSpirit).toBe(true);

    const def = runCalcDefence(build, setup);
    expect(def.life).toBeGreaterThan(0);
    expect(def.spirit).toBeGreaterThanOrEqual(0);

    const offence = computeOffence(
      build,
      setup.db,
      def.defence,
      setup.uniqueGearResult,
      setup.activePower,
      setup.auraMinionDb,
      setup.auraEnemyDb,
      setup.preUniqueRes,
      def.postUniqueRes,
      setup.expandPoe2LocalRunes,
    );
    const composed = assembleCalcOutput(build, setup, def, offence);
    const direct = calculateBuild(build);

    expect(composed.defence.life).toBe(direct.defence.life);
    expect(composed.defence.energyShield).toBe(direct.defence.energyShield);
    expect(composed.defence.spirit).toBe(direct.defence.spirit);
    expect(composed.offence.totalDps).toBe(direct.offence.totalDps);
    expect(composed.breakdowns.length).toBe(direct.breakdowns.length);
  });
});
