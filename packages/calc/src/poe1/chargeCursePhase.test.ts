import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function witch(...explicits: string[]) {
  const build = createEmptyBuild('poe1');
  build.classId = 'Witch';
  build.level = 90;
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [];
  build.config.usePowerCharges = true;
  build.skills = ['fireball', 'conductivity', 'flammability'].map(id => ({
    id, label: '', enabled: true,
    gems: [{ gemId: 'poe1_' + id, instanceId: id, enabled: true, quality: 0, level: 20 }],
  }));
  build.mainSkillGroupId = 'fireball';
  build.items.amulet = { id: 'amulet', rarity: 'RARE', name: 'Test', baseName: 'Paua Amulet',
    slotType: 'Amulet', quality: 0, implicits: [], explicits };
  build.equipped.Amulet = 'amulet';
  return build;
}

const additional = 'You can apply an additional Curse while at maximum Power Charges';
const equal = 'Your Curse Limit is equal to your maximum Power Charges';

it.each([
  [[additional], 3, 2, -36],
  [[additional, '-3 to Maximum Power Charges'], 0, 2, -36],
  [[additional, '-5 to Maximum Power Charges'], 0, 2, -36],
  [[equal, '-3 to Maximum Power Charges'], 0, 0, 0],
  [[equal, 'Maximum Endurance, Frenzy and Power Charges is 0'], 0, 0, 0],
] as const)('settles %j before clipping curses', (mods, max, limit, resist) => {
  const { db, auraEnemyDb } = runCalcSetup(witch(...mods));
  const { stats, multipliers } = db.getEvalContext();
  expect(stats).toMatchObject({ PowerCharges: max, PowerChargesMax: max, EnemyCurseLimit: limit });
  expect(multipliers).toMatchObject({ PowerCharge: max, PowerChargesMax: max, PowerChargeMax: max, MaxPowerCharge: max });
  expect(auraEnemyDb.sum('BASE', 'FireResist')).toBe(resist);
  expect(auraEnemyDb.sum('BASE', 'LightningResist')).toBe(resist);
});

it('applies minimum and transferred caps without rewriting stored counts', () => {
  const build = witch(additional, '+1 to Maximum Power Charges', '+1 to Minimum Power Charges',
    'Your Maximum Frenzy Charges is equal to your Maximum Power Charges');
  build.config.rawInputs = { overridePowerCharges: 0 };
  const { db } = runCalcSetup(build);
  expect(db.getEvalContext().stats).toMatchObject({ PowerCharges: 1, PowerChargesMin: 1,
    PowerChargesMax: 4, FrenzyChargesMax: 4, EnemyCurseLimit: 1 });
  expect(db.getEvalContext().multipliers.RemovablePowerCharge).toBe(0);
  expect(build.config.rawInputs.overridePowerCharges).toBe(0);
});

it.each(['Power', 'Frenzy', 'Endurance'] as const)('settles stationary minimum and counted %s independently', name => {
  const build = witch(additional, `Count as having maximum number of ${name} Charges`,
    `Minimum ${name} Charges equal to Maximum while stationary`);
  build.config.useFrenzyCharges = build.config.useEnduranceCharges = true;
  for (const stationary of [false, true, false]) {
    build.config.rawInputs = { [`override${name}Charges`]: 1, conditionStationary: stationary };
    const { stats, multipliers } = runCalcSetup(build).db.getEvalContext();
    expect(stats).toMatchObject({ [name + 'ChargesMin']: stationary ? 3 : 0, [name + 'ChargesCurrent']: stationary ? 3 : 1,
      [name + 'Charges']: 3, EnemyCurseLimit: 2 });
    expect(multipliers['Removable' + name + 'Charge']).toBe(stationary ? 0 : 1);
  }
});

it.each([['Power', 'Absorption'], ['Frenzy', 'Affliction'], ['Endurance', 'Brutal']])(
  'converts only actual %s charges to %s before counting maximum', (name, alt) => {
    const build = witch(additional, `Gain ${alt} Charges instead of ${name} Charges`);
    build.config.useFrenzyCharges = build.config.useEnduranceCharges = true;
    for (const count of [1, 0]) {
      build.config.rawInputs = { [`override${name}Charges`]: count };
      for (const counted of [false, true]) {
        build.items.amulet!.explicits.length = 2;
        if (counted) build.items.amulet!.explicits.push(`Count as having maximum ${name} Charges`);
        const { stats, multipliers } = runCalcSetup(build).db.getEvalContext();
        expect(stats).toMatchObject({ [name + 'Charges']: counted ? 3 : 0, [name + 'ChargesCurrent']: 0,
          [alt + 'Charges']: count, EnemyCurseLimit: name === 'Power' && !counted ? 1 : 2 });
        expect(multipliers[alt + 'Charge']).toBe(count);
        expect(multipliers['Removable' + name + 'Charge']).toBe(0);
      }
    }
  });

it.each([['Power', 'Absorption'], ['Frenzy', 'Affliction'], ['Endurance', 'Brutal']])(
  'transfers the stationary %s minimum only with the corresponding %s cap', (name, alt) => {
    const build = witch(`Minimum ${name} Charges equal to Maximum while stationary`,
      `Gain ${alt} Charges instead of ${name} Charges`,
      `Modifiers to Minimum ${name} Charges instead apply to Minimum ${alt} Charges`);
    build.config.useFrenzyCharges = build.config.useEnduranceCharges = true;
    build.config.rawInputs = { [`override${name}Charges`]: 1, conditionStationary: true };
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      [alt + 'ChargesMin']: 3, [alt + 'ChargesMax']: 0, [alt + 'Charges']: 1 });
    build.items.amulet!.explicits.push(`Maximum ${alt} Charges is equal to Maximum ${name} Charges`);
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      [alt + 'ChargesMin']: 3, [alt + 'ChargesMax']: 3, [alt + 'Charges']: 3, [name + 'Charges']: 0 });
  });
