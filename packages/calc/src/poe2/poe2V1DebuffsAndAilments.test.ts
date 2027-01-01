import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GameId, type Mod } from '@webpob/core';
import { createEmptyBuild, getGemById, registerGemsData } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { computePoe2CritMultiplier } from '../offenceUpgrade.js';
import { applyEnemyDebuffsToEnemyDb, normalizeEnemyStat } from '../actorBusRuntime.js';
import { computeAuthenticAilmentAndSkillDots, type AuthenticDotInput } from '../ailmentAndDotEngine.js';
import { computeMinionGroupOffence } from '../minionOffenceEngine.js';
import { evaluatePersistentBuffAndStanceSkills } from '../multiPartAndMetaRuntime.js';

const mod = (name: string, type: Mod['type'], value: Mod['value']): Mod =>
  ({ name, type, value, flags: 0, keywordFlags: 0, source: 'Synthetic' });

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerGemsData(game, { game, count: 3, gems: [
      { id: 'v1_spell', en: 'Synthetic Spell', cat: 'active', color: 'blue',
        tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, cc: 7,
        bd: { Physical: [100, 100], Fire: [100, 100], Chaos: [100, 100] } },
      { id: 'v1_presence', en: 'Withering Presence', cat: 'active', color: 'blue', tags: ['buff'] },
      { id: 'v1_duration', en: 'Synthetic DoT', cat: 'active', color: 'blue',
        tags: ['spell', 'duration'], sdata: { FireDot: 100, noDirectHit: 1 } },
    ] });
  }
});

function buildFor(game: GameId = 'poe2', gemId = 'v1_spell'): Build {
  const build = createEmptyBuild(game);
  build.tree.allocatedNodeIds = [];
  build.skills = [{ id: 'main', label: 'Synthetic', enabled: true,
    gems: [{ instanceId: 'main', gemId, enabled: true, level: 1, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, customMods: '', enemyIsBoss: 'None', enemyArmour: 0,
    powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0,
    enemyEvasion: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0,
    enemyChaosResist: 0, enemyShocked: false, witheredStacks: 0, rawInputs: {} };
  return build;
}

function dots(game: GameId, enemyDb = new ModDB(), extra: Partial<AuthenticDotInput> = {}) {
  const skillDb = new ModDB();
  for (const name of ['PoisonChance', 'BleedChance', 'IgniteChance']) skillDb.addMod(mod(name, 'BASE', 100));
  return computeAuthenticAilmentAndSkillDots({ game, skillDb, enemyDb,
    baseDamageByType: { Physical: 100, Fire: 100, Chaos: 100 },
    preMitigationHitByType: { Physical: 100, Fire: 100, Chaos: 100 },
    flags: ModFlag.Attack | ModFlag.Hit, speed: 1,
    skillData: { FireDot: 100, ColdDot: 100, LightningDot: 100, ChaosDot: 100 }, ...extra });
}

describe('PoE 2 1.0 Critical Weakness', () => {
  it.each([[undefined, 10], [-1, 0], [0, 0], [1, 1], [10, 10], [20, 10]] as const)(
    'adds %s configured stacks after increased scaling (capped bonus %s)', (stacks, bonus) => {
      const build = buildFor();
      build.config.customMods = '200% increased Critical Hit Chance';
      const before = calculateBuild(build).offence.critChance;
      expect(before).toBe(21);
      build.config.rawInputs = { conditionEnemyCriticalWeakness: true,
        ...(stacks === undefined ? {} : { enemyCriticalWeaknessStacks: stacks }) };
      expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'SelfCritChance')).toBe(bonus);
      const result = calculateBuild(build);
      expect(result.offence.critChance).toBe(before + bonus);
      const row = result.breakdowns.find(r => r.label === 'Critical Strike Chance');
      expect(row?.base).toBe(7);
      if (bonus > 0) {
        expect(row?.note).toContain('after increased/more scaling');
        expect(row?.noteZh).toContain('缩放后');
        expect(row?.noteZhTw).toContain('縮放後');
      }
    });

  it('ignores stacks while disabled and caps total chance at 100%', () => {
    const build = buildFor();
    build.config.customMods = '1300% increased Critical Hit Chance';
    build.config.rawInputs = { conditionEnemyCriticalWeakness: false, enemyCriticalWeaknessStacks: 10 };
    expect(calculateBuild(build).offence.critChance).toBe(98);
    build.config.rawInputs.conditionEnemyCriticalWeakness = true;
    expect(calculateBuild(build).offence.critChance).toBe(100);
  });

  it('adds enemy chance after both increased and more scaling, then rounds and caps', () => {
    const opts = { baseCritChance: 7, flatAddedBaseCrit: 1, incCritChancePct: 200,
      moreCritChanceMult: 1.5, enemyCritChance: 10 };
    expect(computePoe2CritMultiplier(opts).effectiveCritChance).toBe(46);
    expect(computePoe2CritMultiplier({ ...opts, critChanceCap: 40 }).effectiveCritChance).toBe(40);
    expect(computePoe2CritMultiplier({ ...opts, baseCritChance: 7.123 }).effectiveCritChance).toBe(46.55);
    expect(computePoe2CritMultiplier({ ...opts, critChanceOverride: 25 }).effectiveCritChance).toBe(25);
    expect(computePoe2CritMultiplier({ ...opts, neverCrit: true }).effectiveCritChance).toBe(0);
  });

  it('keeps enemy chance out of the base override and applies it before accuracy and lucky rolls', () => {
    const result = computePoe2CritMultiplier({ baseCritChance: 7, baseCritOverride: 15,
      incCritChancePct: 100, enemyCritChance: 10, accuracyHitChancePct: 50, luckyCrit: true });
    expect(result.baseCritChance).toBe(15);
    expect(result.preLuckyCritChance).toBe(20);
    expect(result.effectiveCritChance).toBeCloseTo(36);
  });

  it.each(['poe1', 'poe2'] as const)('preserves %s minion crit ordering', game => {
    const minionDb = new ModDB();
    minionDb.addMod(mod('CritChance', 'INC', 200));
    minionDb.addMod(mod('CritChance', 'MORE', 50));
    const enemyDb = new ModDB();
    enemyDb.addMod(mod('SelfCritChance', 'BASE', 10));
    const input = { game, minionDb, enemyDb, effLevel: 1,
      minionBase: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1,
        critChance: 7, critMultiplier: 200, modFlags: ModFlag.Spell | ModFlag.Hit } };
    expect(computeMinionGroupOffence(input).perMinion.critChance).toBe(game === 'poe2' ? 41.5 : 76.5);
    if (game === 'poe2') {
      minionDb.addMod(mod('CritChanceCap', 'OVERRIDE', 40));
      expect(computeMinionGroupOffence(input).perMinion.critChance).toBe(40);
    }
    minionDb.addMod(mod('CritChance', 'OVERRIDE', 25));
    expect(computeMinionGroupOffence(input).perMinion.critChance).toBe(25);
    minionDb.addMod(mod('NeverCrit', 'FLAG', true));
    expect(computeMinionGroupOffence(input).perMinion.critChance).toBe(0);
  });

  it('preserves PoE 1 Brittle base chance and increased SelfCritChance scaling', () => {
    const build = buildFor('poe1');
    build.config.customMods = '200% increased Critical Strike Chance';
    build.config.rawInputs = { conditionEnemyBrittle: true, conditionBrittleEffect: 3 };
    const setup = runCalcSetup(build);
    expect(setup.auraEnemyDb.sum('BASE', 'SelfCritChance')).toBe(3);
    expect(calculateBuild(build).offence.critChance).toBe(30);
    build.config.rawInputs = { conditionEnemyOnProfaneGround: true };
    const ground = runCalcSetup(build).auraEnemyDb;
    expect(ground.sum('INC', 'SelfCritChance')).toBe(100);
    expect(calculateBuild(build).offence.critChance).toBe(28);
  });
});

describe('PoE 2 1.0 Withered', () => {
  it.each([[-1, 0], [0, 0], [1, 5], [10, 50], [15, 50]])(
    'routes %s stacks to %s%% damage taken over time in each debuff shorthand', (stacks, value) => {
      for (const name of ['Wither', 'Withered', 'WitheredStacks']) {
        expect(normalizeEnemyStat(mod(name, 'BASE', stacks), 'poe2')).toEqual([
          expect.objectContaining({ name: 'DamageTakenOverTime', type: 'INC', value }),
        ]);
      }
      const enemyDb = new ModDB();
      applyEnemyDebuffsToEnemyDb(enemyDb, { game: 'poe2', witheredStacks: stacks });
      expect(enemyDb.sum('INC', 'DamageTakenOverTime')).toBe(value);
      expect(enemyDb.sum('INC', 'ChaosDamageTaken')).toBe(0);
    });

  it.each([1, 10, 15])('increases every ailment and skill DoT at %s stacks without increasing chaos hits', stacks => {
    const build = buildFor();
    const before = calculateBuild(build).offence;
    build.config.witheredStacks = stacks;
    const result = calculateBuild(build).offence;
    expect(result.damageByType.Chaos.average).toBe(before.damageByType.Chaos.average);
    const enemyDb = runCalcSetup(build).auraEnemyDb;
    const base = dots('poe2');
    const withered = dots('poe2', enemyDb);
    const mult = 1 + Math.min(stacks, 10) * 0.05;
    for (const ailment of ['poison', 'bleed', 'ignite'] as const) {
      expect(base[ailment].singleStackDps).toBeGreaterThan(0);
      expect(withered[ailment].singleStackDps / base[ailment].singleStackDps).toBeCloseTo(mult);
    }
    for (const type of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      expect(base.skillDot.byType[type]).toBeGreaterThan(0);
      expect(withered.skillDot.byType[type] / base.skillDot.byType[type]).toBeCloseTo(mult);
    }
  });

  it('scales configured Withered by WitherEffect', () => {
    const build = buildFor();
    build.config.customMods = '60% increased Effect of Withered';
    build.config.witheredStacks = 15;
    const setup = runCalcSetup(build);
    expect(setup.db.sum('INC', 'WitherEffect')).toBe(60);
    expect(setup.auraEnemyDb.sum('INC', 'DamageTakenOverTime')).toBe(80);
    expect(setup.auraEnemyDb.sum('INC', 'ChaosDamageTaken')).toBe(0);
  });

  it.each([undefined, 1, 5, 15])('emits explicit Withering Presence count %s once without a legacy alias', count => {
    const build = buildFor('poe2', 'v1_presence');
    build.skills[0]!.gems[0]!.count = count;
    build.skills.push({ ...build.skills[0]!, id: 'duplicate' });
    const playerDb = new ModDB();
    const enemyDb = new ModDB();
    playerDb.addMod(mod('WitherEffect', 'INC', 60));
    const result = evaluatePersistentBuffAndStanceSkills(build.skills, 1, 'poe2', playerDb, enemyDb,
      id => getGemById('poe2', id));
    const expected = count && count > 1 ? Math.min(count, 10) * 8 : 0;
    expect(enemyDb.sum('INC', 'DamageTakenOverTime')).toBe(expected);
    expect(enemyDb.sum('INC', 'ChaosDamageTaken')).toBe(0);
    expect(enemyDb.sum('INC', 'EnemyChaosDamageTaken')).toBe(0);
    expect(result.enemyModsAdded).toHaveLength(expected ? 1 : 0);
  });

  it('does not double configured Withered when Presence has its default count or explicit multi-stack count', () => {
    const defaultCount = buildFor('poe2', 'v1_presence');
    defaultCount.config.witheredStacks = 10;
    expect(runCalcSetup(defaultCount).auraEnemyDb.sum('INC', 'DamageTakenOverTime')).toBe(50);

    const explicitMax = buildFor('poe2', 'v1_presence');
    explicitMax.skills[0]!.gems[0]!.count = 10;
    explicitMax.config.witheredStacks = 10;
    expect(runCalcSetup(explicitMax).auraEnemyDb.sum('INC', 'DamageTakenOverTime')).toBe(50);

    const explicitPartial = buildFor('poe2', 'v1_presence');
    explicitPartial.skills[0]!.gems[0]!.count = 4;
    explicitPartial.config.witheredStacks = 10;
    expect(runCalcSetup(explicitPartial).auraEnemyDb.sum('INC', 'DamageTakenOverTime')).toBe(50);
  });

  it('preserves PoE 1 6% chaos damage taken per stack, capped at 15', () => {
    const build = buildFor('poe1');
    const before = calculateBuild(build).offence.damageByType;
    build.config.witheredStacks = 20;
    build.config.rawInputs = { ...build.config.rawInputs, conditionEnemyWithered: true };
    const setup = runCalcSetup(build);
    expect(setup.auraEnemyDb.sum('INC', 'ChaosDamageTaken')).toBe(90);
    expect(setup.auraEnemyDb.sum('INC', 'DamageTakenOverTime')).toBe(0);
    const after = calculateBuild(build).offence.damageByType;
    expect(after.Chaos.average / before.Chaos.average).toBeCloseTo(1.9);
    expect(after.Fire.average).toBe(before.Fire.average);
    expect(normalizeEnemyStat(mod('Wither', 'BASE', 20), 'poe1')[0]?.value).toBe(90);
    const enemyDb = new ModDB();
    applyEnemyDebuffsToEnemyDb(enemyDb, { game: 'poe1', witheredStacks: 20 });
    const base = dots('poe1');
    const withered = dots('poe1', enemyDb);
    expect(withered.poison.singleStackDps / base.poison.singleStackDps).toBeCloseTo(1.9);
    expect(withered.ignite.singleStackDps).toBe(base.ignite.singleStackDps);
    expect(withered.bleed.singleStackDps).toBe(base.bleed.singleStackDps);
  });
});

describe('PoE 2 1.0 Fully Broken Armour', () => {
  it.each([0, 100])('applies 25%% physical hit damage taken scaled by %s%% effect', effect => {
    const build = buildFor();
    build.config.customMods = `${effect}% increased Effect of Fully Broken Armour`;
    const before = calculateBuild(build).offence.damageByType;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    const after = calculateBuild(build).offence.damageByType;
    expect(after.Physical.average / before.Physical.average).toBeCloseTo(1 + 0.25 * (1 + effect / 100));
    expect(after.Fire.average).toBe(before.Fire.average);
    expect(after.Chaos.average).toBe(before.Chaos.average);
  });

  it('honors the semantic flag for all damage from hits', () => {
    const build = buildFor();
    build.config.customMods = 'Fully Broken Armour you inflict increases all Damage taken from Hits instead';
    expect(runCalcSetup(build).db.flag('FullyBrokenArmourIncreasesAllDamageFromHits')).toBe(true);
    const before = calculateBuild(build).offence.damageByType;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    const after = calculateBuild(build).offence.damageByType;
    for (const type of ['Physical', 'Fire', 'Chaos'] as const) {
      expect(after[type].average / before[type].average).toBeCloseTo(1.25);
    }
  });
});

describe('PoE 2 1.0 poison duration', () => {
  it.each([['poe1', 2], ['poe2', 4]] as const)('uses the %s default of %ss', (game, duration) => {
    expect(dots(game).poison.effectiveDurationSec).toBe(duration);
    expect(dots(game, new ModDB(), { skillHasDurationTag: true }).poison.effectiveDurationSec).toBe(duration);
  });

  it.each(['poe1', 'poe2'] as const)('preserves explicit %s duration precedence', game => {
    const skillDb = new ModDB();
    skillDb.addMod(mod('PoisonChance', 'BASE', 100));
    const skillData = { poisonDuration: 4, duration: 5, poisonDurationIsSkillDuration: true };
    expect(dots(game, new ModDB(), { skillDb, skillData }).poison.effectiveDurationSec).toBe(4);
    expect(dots(game, new ModDB(), { skillDb,
      skillData: { duration: 5, poisonDurationIsSkillDuration: true } }).poison.effectiveDurationSec).toBe(5);
    skillDb.addMod(mod('PoisonDurationBase', 'OVERRIDE', 6));
    expect(dots(game, new ModDB(), { skillDb, skillData }).poison.effectiveDurationSec).toBe(6);
  });
});

describe('PoE 2 1.0 charm slots', () => {
  it.each([[0, 0], [3, 3], [6, 6], [9, 6]])('caps %s available slots at six (%s empty)', (slots, empty) => {
    const build = buildFor();
    build.config.rawInputs = { __questCharmSlots: slots };
    const db = runCalcSetup(build).db;
    expect(db.getEvalContext().stats.EmptyCharms).toBe(empty);
    expect(db.getEvalContext().multipliers.EmptyCharmSlot).toBe(empty);
  });

  it('counts active equipped charms in all six slots and honors CannotUseCharms', () => {
    const build = buildFor();
    build.config.rawInputs = { __questCharmSlots: 6 };
    const slots = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;
    build.activeFlaskSlots = {};
    for (const slot of slots) {
      build.items[slot] = { id: slot, name: 'Synthetic Charm', baseName: 'Synthetic Charm',
        rarity: 'NORMAL', slotType: slot, quality: 0, implicits: [], explicits: [] };
      build.equipped[slot] = slot;
      build.activeFlaskSlots[slot] = true;
    }
    expect(runCalcSetup(build).db.getEvalContext().stats.EmptyCharms).toBe(0);
    build.activeFlaskSlots['Charm 4'] = false;
    delete build.equipped['Charm 5'];
    // PoB2 #2958: inactive equipped charms still occupy their slot; only unequipped slots count as empty.
    expect(runCalcSetup(build).db.getEvalContext().stats.EmptyCharms).toBe(1);
    build.config.customMods = 'Cannot use Charms';
    expect(runCalcSetup(build).db.getEvalContext().stats.EmptyCharms).toBe(1);
  });
});
