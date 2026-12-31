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
