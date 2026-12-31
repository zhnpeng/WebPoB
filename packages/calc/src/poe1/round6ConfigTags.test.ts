import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

it.each([
  ['cinderflameStacks', 'CinderflameStacks', 'resentmentuniqueskill', 10, 0],
  ['weepingBlackStacks', 'WeepingBlackStacks', 'animosityuniqueskill', 5, 0],
  ['aspectOfLunarisLunarProtection', 'LunarProtection', 'aspectoflunaris', 8, 8],
  ['aspectOfLunarisLunarResistance', 'LunarResistance', 'aspectoflunaris', 8, 8],
  ['aspectOfSolarisSunscaldStacks', 'SunscaldStack', 'aspectofsolaris', 5, 5],
  ['OverloadedIntensity', 'OverloadedIntensity', 'supportoverloadedintensity', 3, 0],
  ['nearbyBleedingEnemies', 'NearbyBleedingEnemies', 'thirstforblood', 99, 0],
] as const)('resolves %s and scales the catalog consumer', (key, name, id, cap, fallback) => {
  const build = createEmptyBuild('poe1');
  build.skills = [];
  const gem = getGemById('poe1', 'poe1_' + id)!;
  const mod = gem.compiledMods!.find(m => m.tags?.some(t => t.type === 'Multiplier' && t.var === name))!;
  for (const [input, expected] of [[undefined, fallback], [0, 0], [-1, 0], [2, 2], [99, cap]] as const) {
    build.config.rawInputs = input === undefined ? {} : { [key]: input };
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext().multipliers[name]).toBe(expected);
    db.setMultiplier('ThirstForBloodMaxTargets', 100);
    db.addMod({ ...mod, source: gem.name.en, name: 'Scaled' });
    if (mod.type === 'MORE') expect(db.more('Scaled')).toBeCloseTo(1 + expected * Number(mod.value) / 100);
    else expect(db.sum(mod.type as 'BASE' | 'INC', 'Scaled')).toBeCloseTo(expected * Number(mod.value));
  }
});

it.each([true, false])('shares enemy-only conditions and gates Sunscald in Effective mode = %s', effective => {
  const build = createEmptyBuild('poe1');
  build.config.rawInputs = { conditionEnemyStunned: true, conditionEnemySapped: true,
    conditionEffective: effective, aspectOfSolarisSunscaldStacks: 3 };
  const { db, auraEnemyDb } = runCalcSetup(build);
  expect(db.getEvalContext().conditions).toMatchObject({ EnemyStunned: effective, EnemySapped: effective });
  expect(auraEnemyDb.getEvalContext().conditions).toMatchObject({ Stunned: effective, Sapped: effective });
  expect(db.getEvalContext().conditions.Stunned).toBeFalsy();
  expect(db.getEvalContext().conditions.Sapped).toBeFalsy();
  expect(db.getEvalContext().multipliers.SunscaldStack).toBe(effective ? 3 : 0);
});

it('counts distinct allocated keystones and resolves Crab Barriers after reservation', () => {
  const build = createEmptyBuild('poe1');
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [10661, 10808, 10661];
  build.skills = [{ id: 'crab', label: '', enabled: true, gems: [
    { gemId: 'poe1_aspectofthecrab', instanceId: 'aspect', level: 20, quality: 0, enabled: true },
  ] }];
  build.mainSkillGroupId = 'crab';
  for (const [override, combat, barriers] of [[12, true, 10], [3, true, 3], [0, true, 0], [0, false, 10]] as const) {
    build.config.rawInputs = { overrideCrabBarriers: override, conditionCombat: combat };
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext().multipliers).toMatchObject({ AllocatedKeystone: 2, CrabBarrier: barriers });
    expect(db.sum('BASE', 'PhysicalDamageReduction')).toBe(2 * barriers);
  }
  build.skills = [];
  build.tree.allocatedNodeIds = [];
  expect(runCalcSetup(build).db.getEvalContext().multipliers).toMatchObject({ AllocatedKeystone: 0, CrabBarrier: 0 });
});
