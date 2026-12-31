import { beforeAll, describe, expect, it } from 'vitest';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { localizedCase, locales, pasteBuild, registerLocalizedItems } from '../localizedOracleFixtures.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

describe.each(locales)('PoE 1 3.30 clipboard / %s', lang => {
  const buildFor = (name: string) => pasteBuild(localizedCase('poe1_loc_' + name), lang);

  it.each([
    ['max_power_charge_dual_curse', 3, 2, -36, 5369.62],
    ['zero_power_charge_curse_limit', 0, 0, 0, 2848.60],
  ] as const)('%s settles charge counts before curse application', (id, charges, limit, resist, dps) => {
    const build = buildFor(id);
    const { db, auraEnemyDb } = runCalcSetup(build);
    expect(db.getEvalContext().stats).toMatchObject({
      PowerCharges: charges, PowerChargesMax: charges, EnemyCurseLimit: limit,
    });
    for (const element of ['FireResist', 'LightningResist']) expect(auraEnemyDb.sum('BASE', element)).toBe(resist);
    expect(calculateBuild(build).offence.totalDps).toBe(dps);
    if (charges) {
      build.config.rawInputs = { ...build.config.rawInputs, overridePowerCharges: 1 };
      expect(runCalcSetup(build).db.getEvalContext().stats.EnemyCurseLimit).toBe(1);
    }
  });

  it('spends Steelskin, then Ward, then 40% Mana before Life on two 400 hits', () => {
    const { defence } = calculateBuild(buildFor('steelskin_ward_mom_mitigation'));
    expect(defence).toMatchObject({ life: 1325, mana: 790, ward: 100 });
    expect(defence.mitigationBreakdown!.multiHitSteps).toMatchObject([
      { damageTaken: 400, guardRemaining: 1929, wardRemaining: 0, manaRemaining: 782, lifeRemaining: 1313 },
      { damageTaken: 400, guardRemaining: 1649, wardRemaining: 0, manaRemaining: 734, lifeRemaining: 1241 },
    ]);
  });

  it('preserves the tier-four enchant and displays a single Inferno hit', () => {
    const build = buildFor('inferno_glove_enchant');
    expect(build.items[build.equipped.Gloves!]!.modLines).toEqual([
      { bucket: 'enchant', line: 'Trigger Commandment of Inferno on Kill' },
    ]);
    expect(build.skills[0]!.gems[0]!.gemId).toBe('poe1_enchantmentofinfernoonkill4');
    expect(calculateBuild(build).offence).toMatchObject({
      averageHit: 2200.42, totalDps: 2200.42, hitDps: 219.34, igniteDps: 57.78, showAverage: true,
    });
  });

  it('counts Devotion in the allocated Dominus radius', () => {
    const build = buildFor('militant_faith_dominus');
    expect(build.tree.socketedJewels![26196]).toBe('imp_item_1');
    expect(runCalcSetup(build).db.sum('BASE', 'Devotion')).toBe(155);
  });
});
