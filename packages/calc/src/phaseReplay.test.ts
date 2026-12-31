import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { prepareCalcSetup, runCalcSetup } from './calcSetup.js';
import { evaluateDefencePhase } from './engine.js';
import { ModDB } from './modDb.js';
import { registerOracleData } from './oracleTestFixtures.js';

beforeAll(registerOracleData);

function witch(skills: string[], level: number) {
  const build = createEmptyBuild('poe1');
  build.level = 90;
  build.classId = 'Witch';
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [];
  build.skills = skills.map(id => ({ id, enabled: true, label: '',
    gems: [{ gemId: 'poe1_' + id, instanceId: id, level, enabled: true, quality: 0 }] }));
  build.mainSkillGroupId = build.skills[0]!.id;
  return build;
}

it('replays 0 → 2 → 0 allies from independent player, enemy and minion seeds', () => {
  const build = witch(['fireball', 'conductivity', 'flammability', 'wrath'], 20);
  build.config.customMods = 'You can apply an additional Curse while at maximum Power Charges';
  build.config.usePowerCharges = true;
  const original = structuredClone(build.skills);
  const evaluate = prepareCalcSetup(build);
  for (const autoDetectedAllyCount of [0, 2, 0]) {
    const allies = { autoDetectedAllyCount, autoSources: [], hasCompanionActive: false };
    const replay = evaluate(allies);
    const fresh = runCalcSetup(build, { reconciledAllies: allies });
    expect(replay.allyPresence.effectiveNearbyAllies).toBe(autoDetectedAllyCount);
    expect(replay.auraEnemyDb.sum('BASE', 'LightningResist')).toBe(-36);
    for (const name of ['db', 'auraEnemyDb', 'auraMinionDb'] as const) {
      expect(replay[name].entriesByPrefix('')).toEqual(fresh[name].entriesByPrefix(''));
      expect(replay[name].getEvalContext().stats).toEqual(fresh[name].getEvalContext().stats);
      replay[name].setStat('Life', -123);
      replay[name].addMod({ name: 'Life', type: 'BASE', value: 999, flags: 0, keywordFlags: 0, source: 'Replay' });
    }
  }
  expect(build.skills).toEqual(original);
});

it('isolates mutable mod tags, actor dictionaries, item lines and clone overrides', () => {
  const seed = new ModDB();
  seed.addMod({ name: 'Life', type: 'OVERRIDE', value: 200, flags: 0, keywordFlags: 0, source: 'Seed',
    tags: [{ type: 'Condition', var: 'Near', varList: ['Near'] }] });
  seed.setEvalContext({ ...seed.getEvalContext(), actorStats: { parent: { Life: 100 } },
    actorConditions: { enemy: { Frozen: true } }, items: { Belt: { explicitLines: ['One'] } } });
  const clone = seed.createChild().clone();
  const row = clone.rawMods('Life')[0]!;
  row.value = 500;
  const tag = row.tags![0]!;
  if (tag.type === 'Condition') tag.varList![0] = 'Far';
  clone.getEvalContext().actorStats!.parent!.Life = 1;
  clone.getEvalContext().actorConditions!.enemy!.Frozen = false;
  clone.getEvalContext().items!.Belt!.explicitLines = [];
  expect(seed.rawMods('Life')[0]).toMatchObject({ value: 200, tags: [{ varList: ['Near'] }] });
  expect(seed.getEvalContext()).toMatchObject({ actorStats: { parent: { Life: 100 } },
    actorConditions: { enemy: { Frozen: true } }, items: { Belt: { explicitLines: ['One'] } } });
});

it.each(['LowMana', 'LowLife', 'FullLife'])('publishes %s before its conditional armour is consumed', name => {
  const build = witch(['wrath', 'clarity'], 10);
  if (name === 'FullLife') build.config.conditionFullLife = true;
  const evaluate = prepareCalcSetup(build);
  const { setup, def } = evaluateDefencePhase(build, () => {
    const result = evaluate();
    if (name === 'LowLife') {
      result.auraEval.lifeReservations.push({ ...result.auraEval.manaReservations[0]!, pool: 'Life', basePct: 60 });
    }
    result.db.addMod({ name: 'Armour', type: 'BASE', value: 100, source: 'Test', flags: 0, keywordFlags: 0,
      tags: [{ type: 'Condition', var: name }] });
    return result;
  });
  if (name === 'LowMana') expect(def.defence.manaUnreserved).toBeLessThan(def.defence.mana / 2);
  expect(setup.db.getEvalContext().conditions[name]).toBe(true);
  expect(def.defence.armour).toBe(100);
  expect(def.defence.armour).toBe(setup.db.calcStat('Armour').total);
});
