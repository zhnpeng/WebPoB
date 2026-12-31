import { expect, it } from 'vitest';
import { StrictPhaseRun, phaseContract, phases } from './phaseContract.js';

const scope = { game: 'poe1', actor: 'player', set: 1, epoch: 0 } as const;

it('declares each production phase exactly once and rejects a seed read of derived pools', () => {
  expect(phaseContract.map(c => c.phase)).toEqual(phases);
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  expect(() => run.stage('seed', 'equipment', () => db.getEvalContext().stats.ManaUnreserved))
    .toThrow(/Undeclared read .*stats.ManaUnreserved in seed sourceId=equipment/);
});

it('reports the first stale direct or cached tag consumer with actor, action and writer identity', () => {
  const run = new StrictPhaseRun();
  const db = run.wrap({ ...scope, actionKey: 'cast' });
  db.addMod({ name: 'Armour', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Gear',
    tags: [{ type: 'Condition', var: 'LowMana' }] });
  db.setCondition('LowMana', false);
  db.sum('BASE', 'Armour');
  const calculate = () => run.stage('effects', 'amulet', () => db.sum('BASE', 'Armour'));
  expect(calculate()).toBe(0);
  const settle = () => run.stage('pools_conditions', 'reservation', () => db.setCondition('LowMana', true));
  settle();
  expect(() => run.publish()).toThrow(/actor=player.*cast.*conditions.LowMana false -> true read=effects sourceId=amulet write=pools_conditions sourceId=reservation/);
  expect(() => run.replay('effects', calculate)).toThrow(/Incomplete replay/);
  expect(() => run.publish()).toThrow(/Late write/);
  run.replay('effects', () => { expect(calculate()).toBe(100); settle(); });
  expect(() => run.publish()).not.toThrow();
});

it('checks both charge operands and treats same values as stable across aliases', () => {
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  db.addMod({ name: 'EnemyCurseLimit', type: 'BASE', value: 1, source: 'Item', flags: 0, keywordFlags: 0,
    tags: [{ type: 'Condition', var: 'AtMaxPowerCharges' }] });
  db.setMultiplier('PowerCharge', 3);
  db.setMultiplier('PowerChargesMax', 3);
  run.stage('effects', 'curse', () => expect(db.sum('BASE', 'EnemyCurseLimit')).toBe(1));
  run.stage('pools_conditions', 'charges', () => db.setMultiplier('PowerChargesMax', 3));
  run.publish();
  run.stage('pools_conditions', 'cap', () => db.setMultiplier('PowerChargesMax', 4));
  expect(() => run.publish()).toThrow(/multipliers.PowerChargesMax 3 -> 4/);
});

it('captures setEvalContext replacement, missing versus zero, actors and inherited versus cloned reads', () => {
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  const enemy = run.wrap({ ...scope, actor: 'enemy' });
  const clone = db.clone();
  run.stage('preCurse', 'source', () => {
    expect('Life' in clone.getEvalContext().stats).toBe(false);
    expect(db.getEvalContext().stats.Life).toBeUndefined();
  });
  run.stage('effects', 'aura', () => enemy.setStat('Life', 100));
  run.publish();
  run.stage('pools_conditions', 'life', () => db.setEvalContext({
    conditions: {}, multipliers: {}, stats: { Life: 0 },
  }));
  expect(() => run.publish()).toThrow(/actor=player.*stats.Life <missing> -> 0/);
  const childRun = new StrictPhaseRun();
  const parent = childRun.wrap(scope);
  const child = parent.createChild();
  childRun.stage('effects', 'child', () => child.getEvalContext().stats.Mana);
  childRun.stage('pools_conditions', 'parent', () => parent.setStat('Mana', 1));
  expect(() => childRun.publish()).toThrow(/stats.Mana/);
});

it('tracks nested actor records independently and restores temporary conditions on throw', () => {
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  db.setEvalContext({ conditions: {}, stats: {}, multipliers: {}, actorStats: { parent: { Life: 12 } } });
  const ctx = db.getEvalContext();
  run.stage('effects', 'preview', () => {
    expect(() => run.withCondition(db, 'CriticalStrike', true, () => {
      run.withCondition(db, 'CriticalStrike', false, () => expect(ctx.conditions.CriticalStrike).toBe(false));
      expect(ctx.conditions.CriticalStrike).toBe(true);
      throw new Error('unwind');
    })).toThrow('unwind');
    expect('CriticalStrike' in ctx.conditions).toBe(false);
    expect(ctx.actorStats!.parent!.Life).toBe(12);
  });
  run.publish();
  run.stage('pools_conditions', 'actor', () => { ctx.actorStats!.parent!.Life = 13; });
  expect(() => run.publish()).toThrow(/actor=parent.*stats.Life 12 -> 13/);
});

it.each(['add', 'remove', 'edit'])('tracks modifier bucket %s after a real query', operation => {
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  const mod = { name: 'Life', type: 'BASE' as const, value: 1, flags: 0, keywordFlags: 0, source: 'Tree' };
  db.addMod(mod);
  run.stage('effects', 'derived', () => db.calcStat('Life').total);
  run.stage('pools_conditions', 'late', () => {
    if (operation === 'add') db.addMod({ ...mod });
    else if (operation === 'edit') db.rawMods('Life')[0]!.value = 2;
    else db.entriesByPrefix('Life')[0]![1].pop();
  });
  expect(() => run.publish()).toThrow(/mods.Life.*sourceId=late/);
});

it('rejects writes outside the charge snapshot and follows synthetic mod replacement', () => {
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  expect(() => run.stage('preCurse', 'pre', () => db.setStat('Life', 1)))
    .toThrow(/Undeclared write stats.Life/);
  const mod = { name: 'Life', type: 'BASE' as const, value: 1, flags: 0, keywordFlags: 0,
    sourceId: 'synthetic', source: 'Test' };
  db.addMod(mod);
  run.stage('effects', 'use', () => db.sum('BASE', 'Life'));
  run.stage('pools_conditions', 'replace', () => db.setDerivedBase({ ...mod, value: 2 }, 'Test'));
  expect(() => run.publish()).toThrow(/mods.Life.*synthetic.*sourceId=replace/);
});

it.each(['Absorption', 'Affliction', 'Brutal'])('invalidates consumers when %s conversion changes', name => {
  const run = new StrictPhaseRun();
  const db = run.wrap(scope);
  run.stage('preCurse', 'conversion', () => db.setStat(name + 'Charges', 1));
  const read = () => run.stage('effects', 'bonus', () => db.getEvalContext().stats[name + 'Charges']);
  const settle = () => run.stage('pools_conditions', 'charges', () => db.setStat(name + 'Charges', 0));
  expect(read()).toBe(1);
  settle();
  expect(() => run.publish()).toThrow(/Charges 1 -> 0/);
  run.replay('effects', () => { expect(read()).toBe(0); settle(); });
  run.publish();
});
