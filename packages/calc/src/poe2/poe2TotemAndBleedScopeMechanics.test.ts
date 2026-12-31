// Originally wave10Worker1Poe2Margin.test.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Item } from '@webpob/core';
import { createSamplePoe2Build, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { computeAuthenticAilmentAndSkillDots } from '../skillActorRuntime.js';

beforeAll(() => registerGemsData('poe2', { game: 'poe2', count: 3, gems: [
  { id: 'w10_attack', en: 'Synthetic Attack', cat: 'active', color: 'red', tags: ['attack', 'melee'],
    stypes: ['Attack', 'Melee'], am: 100 },
  { id: 'w10_grenade', en: 'Synthetic Grenade', cat: 'active', color: 'red', tags: ['attack', 'grenade', 'projectile'],
    stypes: ['Attack', 'Grenade', 'Projectile', 'RangedAttack'], am: 100 },
  { id: 'poe2_mortarcannon', en: 'Mortar Cannon', cat: 'active', color: 'red', tags: ['totem', 'meta', 'grenade'],
    stypes: ['Meta', 'Grenade', 'SummonsTotem', 'SummonsAttackTotem', 'TotemsAreBallistae'] },
] }));

function buildFor(gemId: string) {
  const build = createSamplePoe2Build();
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.activeWeaponSet = 1;
  const weapon: Item = { id: 'weapon', rarity: 'RARE', name: 'Synthetic Weapon', baseName: 'Test Weapon',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: gemId === 'w10_grenade' ? 'Crossbow' : 'Mace', twoHanded: true,
      physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } };
  build.items = { weapon };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.skills = [{ id: 'main', label: 'Synthetic Main', enabled: true,
    gems: [{ instanceId: 'attack', gemId, enabled: true, level: 20, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, shockValue: 0, customMods: '', rawInputs: {} };
  return build;
}

describe('PoE 2 safety margin mechanism regressions', () => {
  it('keeps Impale extraction separate from legacy automatic reflected DPS', () => {
    const build = buildFor('w10_attack');
    const baseline = calculateBuild(build).offence;
    build.config.customMods = '100% chance to Impale Enemies on Hit with Attacks';
    const result = calculateBuild(build).offence;
    expect(result.impaleDps ?? 0).toBe(0);
    expect(result.totalDps).toBe(baseline.totalDps);
  });

  it('routes Ballista damage only to Ballista totem skills', () => {
    const db = new ModDB();
    db.addMods(parseModLine('45% increased Ballista damage', 'Synthetic passive', { game: 'poe2' }));
    expect(db.sum('INC', 'Damage', ModFlag.Attack, KeywordFlag.Totem)).toBe(0);
    db.setCondition('BallistaSkill', true);
    expect(db.sum('INC', 'Damage', ModFlag.Attack, KeywordFlag.Totem)).toBe(45);
    expect(db.sum('INC', 'Damage', ModFlag.Attack, 0)).toBe(0);
    const build = buildFor('w10_grenade');
    build.skills[0]!.gems.unshift({ instanceId: 'meta', gemId: 'poe2_mortarcannon', enabled: true, level: 20, quality: 0 });
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = '45% increased Ballista damage';
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.45, 2);
  });

  it('gives totem payloads ally accuracy without applying it to player attacks', () => {
    const build = buildFor('w10_grenade');
    build.config.enemyEvasion = 1000;
    const player = calculateBuild(build).offence.hitChance;
    build.config.customMods = 'Allies in your Presence have +1000 to Accuracy Rating';
    expect(calculateBuild(build).offence.hitChance).toBe(player);
    build.skills[0]!.gems.unshift({ instanceId: 'meta', gemId: 'poe2_mortarcannon', enabled: true, level: 20, quality: 0 });
    const withAlly = calculateBuild(build).offence.hitChance;
    build.config.customMods = '';
    expect(withAlly).toBeGreaterThan(calculateBuild(build).offence.hitChance);
  });

  it('uses Incision stack threshold for bleeding magnitude', () => {
    const db = new ModDB();
    db.addMods(parseModLine('15% increased Magnitude of Bleeding you inflict against Enemies affected by Incision', 'Synthetic passive', { game: 'poe2' }));
    expect(db.sum('INC', 'BleedingMagnitude')).toBe(0);
    db.setMultiplier('IncisionStack', 1);
    expect(db.sum('INC', 'BleedingMagnitude')).toBe(15);
  });

  it('applies the parser BleedingFaster spelling to PoE 2 bleed rate and duration', () => {
    const db = new ModDB();
    db.addMods(parseModLine('100% chance to inflict Bleeding on Hit', 'Synthetic weapon', { game: 'poe2' }));
    const input = { game: 'poe2' as const, skillDb: db, enemyDb: new ModDB(),
      flags: ModFlag.Attack | ModFlag.Hit, baseDamageByType: { Physical: 100 }, speed: .01 };
    const baseline = computeAuthenticAilmentAndSkillDots(input).bleed;
    db.addMods(parseModLine('Bleeding you inflict deals Damage 10% faster', 'Synthetic passive', { game: 'poe2' }));
    const result = computeAuthenticAilmentAndSkillDots(input).bleed;
    expect(result.singleStackDps).toBeCloseTo(baseline.singleStackDps * 1.1, 2);
    expect(result.effectiveDurationSec).toBeCloseTo(baseline.effectiveDurationSec / 1.1, 2);
  });

  it.each(['ignite', 'poison', 'bleeding', 'shock', 'flammability'])(
    'canonicalizes lowercase %s magnitude and keeps distinct mechanics', (name) => {
      const [mod] = parseModLine(`620% more ${name} magnitude`, 'Synthetic custom modifier', { game: 'poe2' });
      expect(mod?.name).toBe(name === 'flammability' ? 'IgniteChance' : `${name[0]!.toUpperCase()}${name.slice(1)}Magnitude`);
      expect(mod?.value).toBe(620);
    });
});
