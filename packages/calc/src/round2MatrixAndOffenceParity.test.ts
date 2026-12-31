import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import { applyEnemyChill, applyStoicism } from './calcOffence.js';
import { calculateBuild } from './engine.js';
import { ModDB } from './modDb.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

beforeAll(registerOracleData);

function fixture(id: string) {
  const snapshot = snapshots.find(s => s.id === 'poe2_v1_' + id)!;
  expect(snapshot.pobCommit).toMatch(/^1c42e596/);
  return xmlToBuild(snapshot.xml);
}

describe('Stoicism on an attack used by the player', () => {
  it.each([0, 1, 10, 15, 20, 21])('publishes elapsed time and the total cap at %i seconds', seconds => {
    const db = new ModDB();
    applyStoicism(db, seconds);
    expect(db.getEvalContext().multipliers).toMatchObject({ StoicismCap: 20, StoicismSeconds: Math.min(seconds, 20) });
    const base = calculateBuild(fixture('stoicism_unlinked_21')).offence;
    for (const [tier, rate] of [['i', 4], ['ii', 5]] as const) {
      const { offence } = calculateBuild(fixture(`stoicism_${tier}_${seconds}`));
      expect(offence.hitDps / base.hitDps).toBeCloseTo(1 + Math.min(rate * seconds, 20) / 100, 4);
      expect(offence.speed).toBe(base.speed);
    }
  });

  it('accepts a modified cap and sanitizes invalid times', () => {
    const db = new ModDB();
    db.addMod({ name: 'StoicismCap', type: 'BASE', value: 3, flags: 0, keywordFlags: 0, source: 'Test' });
    applyStoicism(db, 25);
    expect(db.getEvalContext().multipliers).toMatchObject({ StoicismCap: 23, StoicismSeconds: 23 });
    for (const seconds of [-1, Infinity, NaN]) {
      applyStoicism(db, seconds);
      expect(db.getEvalContext().multipliers.StoicismSeconds).toBe(0);
    }
  });
});

it('matches the granted hit and event rate for Hailstorm, leaving Apocalypse activation separate', () => {
  const build = fixture('matrix_hailstorm');
  expect(calculateBuild(build).offence).toMatchObject({ averageHit: 89.6, speed: 0, hitDps: 0, manaCost: 0 });
  build.skills[0]!.gems[0]!.skillIdAttr = 'ApocalypsePlayer';
  expect(calculateBuild(build).offence.averageHit).toBe(0);
});

it('preserves very slow Cast on Critical events and ignite without rounding them to zero', () => {
  const { offence, defence } = calculateBuild(fixture('matrix_cast_on_critical'));
  expect(offence.triggerSource).toBe('Mace Strike');
  expect(offence.triggerRate).toBeCloseTo(0.00014577259475219, 12);
  expect(offence.speed).toBe(offence.triggerRate);
  expect(offence.igniteDps).toBeCloseTo(0.000017503170573869, 12);
  expect(offence.averageHit).toBe(142.31);
  expect(offence.totalDps).toBeCloseTo(0.020762401129758, 10);
  expect(defence.spiritReserved).toBe(100);
});

it('leaves the historical Giant’s Blood route intact while equipping the shield on 1.0', () => {
  const old = snapshots.find(s => s.id === 'poe2_keystone_giants_blood_2h_shield')!;
  expect(old.xml).toContain('57703,26725,63114');
  const build = fixture('keystone_giants_blood_2h_shield');
  expect(build.tree.allocatedNodeIds).toContain(16845);
  expect(calculateBuild(build).defence).toMatchObject({ armour: 192, blockChance: 26 });
});

it('separates ballista deployment from the attack of its granted bolt', () => {
  const build = fixture('matrix_artillery_placement');
  expect(calculateBuild(build).offence).toMatchObject({ speed: 1, critChance: 0, hitDps: 0, manaCost: 95 });
  build.skills[0]!.mainActiveSkillIndex = 2;
  const bolt = calculateBuild(build).offence;
  expect(bolt.mainSkillName.en).toBe('Ballista Bolt');
  expect(bolt.hitDps).toBeGreaterThan(0);
});

it('keeps a trap explosion at weapon speed independently of throwing cooldown', () => {
  const build = fixture('matrix_shrapnel_trap');
  expect(calculateBuild(build).offence).toMatchObject({ speed: 1.7, critChance: 10 });
  build.skills[0]!.mainActiveSkillIndex = 2;
  expect(calculateBuild(build).offence.hitDps).toBe(0);
});

it('applies Ravenous Swarm poison with the unrounded spread of physical hits', () => {
  const { offence } = calculateBuild(fixture('matrix_swarm'));
  expect(offence.poisonDps).toBeCloseTo(51.832529, 1);
  expect(offence.totalDps).toBeCloseTo(offence.hitDps + offence.poisonDps, 1);
});

it('retains the Payload cooldown penalty and separates Forge placement from the flare', () => {
  expect(calculateBuild(fixture('matrix_payload')).offence.speed).toBeCloseTo(0.06, 10);
  expect(calculateBuild(fixture('matrix_forge_placement')).offence).toMatchObject({ hitDps: 0, igniteDps: 0 });
});

it('distinguishes unrelated Unique and Chill labels and applies the boss penalty exactly once', () => {
  const build = createEmptyBuild('poe2');
  build.config.enemyIsBoss = 'Pinnacle';
  build.config.enemyChilled = true;
  const player = new ModDB(), enemy = new ModDB();
  enemy.addMods([
    { name: 'SlowEffectOnSelf', type: 'MORE', value: -50, source: 'Unique', sourceId: 'other', flags: 0, keywordFlags: 0 },
    { name: 'ActionSpeed', type: 'INC', value: -4, source: 'Chill', sourceId: 'other', flags: 0, keywordFlags: 0 },
    { name: 'ActionSpeed', type: 'INC', value: -3, source: '冰缓', sourceId: 'mech:poe2.chill', flags: 0, keywordFlags: 0 },
  ]);
  for (let i = 0; i < 2; i++) {
    applyEnemyChill(build, player, enemy);
    expect(enemy.more('SlowEffectOnSelf')).toBe(0.25);
    expect(enemy.sum('INC', 'ActionSpeed')).toBe(-11.5);
  }
});
