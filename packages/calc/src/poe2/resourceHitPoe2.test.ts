import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { applyHit, initialHitState } from '../resourceHitKernel.js';
import { compilePoe2HitRules } from './resourceHitPoe2.js';

beforeAll(registerOracleData);
describe('PoE 2 resource pipeline', () => {
  it('applies Soulless Form #33570 once to a 100 fire hit at -50 resistance', () => {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [33570];
    build.skills = [];
    build.config = { ...build.config, enemyIsBoss: 'None', rawInputs: {
      enemyCritChance: 0, enemyPhysicalDamage: 0, enemyLightningDamage: 0, enemyColdDamage: 0,
      enemyFireDamage: 100, enemyChaosDamage: 0,
    } };
    const setup = runCalcSetup(build);
    for (const [name, value] of [['Life', 2084], ['EnergyShield', 138], ['FireResist', -50]] as const) {
      setup.db.addMod({ name, value, type: 'OVERRIDE', source: 'Synthetic', flags: 0, keywordFlags: 0 });
    }
    const { defence } = runCalcDefence(build, setup);
    expect(defence.mitigationBreakdown).toMatchObject({ totalMitigatedDamage: 150,
      pools: { lifeBefore: 2084, esBefore: 138, lifeRemaining: 2069, esRemaining: 3 } });
  });

  it('uses eight seconds by default and four seconds only for flagged pools', () => {
    const build = createEmptyBuild('poe2');
    build.skills = [];
    build.config = { ...build.config, enemyIsBoss: 'None', rawInputs: {
      enemyCritChance: 0, enemyPhysicalDamage: 400, enemyLightningDamage: 0, enemyColdDamage: 0,
      enemyFireDamage: 0, enemyChaosDamage: 0, enemyHitCount: 2, enemyHitIntervalSec: 2, enemyHitIncludeRecovery: true,
    } };
    const setup = runCalcSetup(build);
    const common = { flags: 0, keywordFlags: 0, source: 'Synthetic' };
    setup.db.addMods([
      { ...common, name: 'Life', value: 1000, type: 'OVERRIDE' },
      { ...common, name: 'LifeRecoup', value: 40, type: 'BASE' },
      { ...common, name: '4SecondLifeRecoup', value: true, type: 'FLAG' },
      { ...common, name: 'ManaRecoup', value: 40, type: 'BASE' },
      { ...common, name: 'NoLifeRegen', value: true, type: 'FLAG' },
    ]);
    const { defence } = runCalcDefence(build, setup);
    expect(defence).toMatchObject({ lifeRecoupDurationSec: 4, manaRecoupDurationSec: 8,
      esRecoupDurationSec: 8, mitigationBreakdown: { pools: { lifeRemaining: 280 } } });
    expect(setup.db.getEvalContext().stats).toMatchObject({ LifeRecoupRecoveryMax: 120, ManaRecoupRecoveryMax: 60 });
  });

  it('spends chaos ES first, never applies EB twice and preserves fractional MoM', () => {
    const r = compilePoe2HitRules({ life: 1000, mana: 500, es: 100, eldritchBattery: true, mom: [0.4] });
    const { state, ledger } = applyHit(r, initialHitState(r), [101, 0, 0, 0, 50]);
    expect(ledger.byType[4]).toMatchObject({ es: 50, esSpent: 100 });
    expect(state).toMatchObject({ esRemaining: 0, lifeRemaining: 939.4, manaRemaining: 459.6 });
  });

  it('covers bypass only until Eternal Life exhausts ES', () => {
    const r = compilePoe2HitRules({ life: 500, es: 90, eternalLife: true, esBypass: [0.1, 1] });
    const hit = applyHit(r, initialHitState(r), [125, 70]);
    expect(hit.ledger.byType[1]!.eternal).toBe(70);
    expect(hit.state.lifeRemaining).toBe(475);
    expect(hit.state.esRemaining).toBe(0);
    expect(applyHit(r, hit.state, [0, 10]).state.lifeRemaining).toBe(465);
  });

  it('spends Runic Ward between the penultimate and final life point', () => {
    const r = compilePoe2HitRules({ life: 50, ward: 100 });
    const hit = applyHit(r, initialHitState(r), [149]);
    expect(hit.state).toMatchObject({ lifeRemaining: 1, wardRemaining: 0, alive: true });
    expect(applyHit(r, hit.state, [2]).ledger).toMatchObject({ overkill: 1, survived: false });
  });
});
