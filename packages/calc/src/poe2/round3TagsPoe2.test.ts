import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type BuildConfig } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { parseModLine } from '../modParser.js';

beforeAll(registerOracleData);

function fixture(ids: string[], rawInputs: BuildConfig['rawInputs'] = {}) {
  const build = createEmptyBuild('poe2');
  build.tree.allocatedNodeIds = [];
  build.mainSkillGroupId = '0';
  build.config.rawInputs = rawInputs;
  build.skills = ids.map((id, i) => ({ id: String(i), enabled: true, label: '', gems: [
    { instanceId: String(i), gemId: 'poe2_' + id, quality: 0, level: 20, enabled: true },
  ] }));
  return build;
}

describe('Tactician #4086, act_str.lua and act_int.lua at 1c42e596', () => {
  it.each([
    ['ancestralwarriortotem', 'GloryGeneration', 40],
    ['artilleryballista', 'Speed', 20],
    ['darkeffigy', 'Damage', 40],
    ['mortarcannon', 'DamageGainAsFire', 25],
    ['shockwavetotem', 'AreaOfEffect', 30],
    ['siegeballista', 'Damage', 25],
    ['metaspelltotem', 'CritChance', 50],
  ] as const)('grants one %s aura for active placements only', (id, name, magnitude) => {
    const build = fixture(['spark', id, id], { totemsSummoned: 1, conditionEnemyPinned: true });
    const value = () => {
      const { db } = runCalcSetup(build);
      if (id === 'siegeballista') return (db.more(name) - 1) * 100;
      return db.sum(id === 'mortarcannon' ? 'BASE' : 'INC', name, id === 'darkeffigy' ? ModFlag.Dot : 0);
    };
    const initial = value();
    build.tree.allocatedNodeIds.push(4086);
    expect(value() - initial).toBe(magnitude);
    build.skills[1]!.enabled = false;
    build.skills[2]!.weaponSets = [2];
    expect(value()).toBe(initial);
    build.activeWeaponSet = 2;
    expect(value() - initial).toBe(magnitude);
    if (id === 'siegeballista') {
      build.config.rawInputs!.conditionEnemyPinned = false;
      expect(value()).toBe(initial);
      build.config.rawInputs!.conditionEnemyPinned = true;
    }
    build.config.rawInputs!.totemsSummoned = 0;
    expect(value()).toBe(initial);
  });

  it('does not apply the source totem aura twice', () => {
    const build = fixture(['shockwavetotem']);
    build.tree.allocatedNodeIds.push(4086);
    expect(calculateBuild(build).offence.areaOfEffectMod).toBe(1.3);
  });

  it('keeps PoE 1 Ancestral Bond out of PoE 2', () => {
    const line = "You can't deal Damage with Skills yourself";
    expect(parseModLine(line, 'Test', { game: 'poe2' })?.some(mod => mod.name === 'DealNoDamageYourself')).toBeFalsy();
    const build = fixture(['spark']);
    build.config.customMods = line;
    expect(calculateBuild(build).offence.hitDps).toBeGreaterThan(0);
  });
});

describe('target and player bleeding consumers', () => {
  it.each([
    ['admixturesupport', 'AilmentMagnitude', KeywordFlag.Poison, 1.2],
    ['poisonsupportthree', 'AilmentMagnitude', KeywordFlag.Poison, 1.2],
    ['bleedsupportfour', 'PhysicalDamage', KeywordFlag.Bleed, 1.3],
    ['commiseratesupport', 'AilmentMagnitude', KeywordFlag.Bleed, 1.4],
  ] as const)('uses the right actor for %s', (id, stat, keyword, multiplier) => {
    const read = (self: boolean, target: boolean, effective = true) => {
      const { db } = runCalcSetup(fixture(['spark'], { conditionBleeding: self, conditionEnemyBleeding: target,
        conditionEffective: effective }));
      for (const mod of getGemById('poe2', 'poe2_' + id)!.compiledMods!) db.addMod({ ...mod, source: id });
      return db.more(stat, ModFlag.Melee, keyword);
    };
    const player = id === 'commiseratesupport';
    expect(read(false, false)).toBe(1);
    expect(read(player, !player)).toBe(multiplier);
    expect(read(!player, player)).toBe(1);
    expect(read(false, true, false)).toBe(1);
  });
});

describe('spell roll endpoints and buff effects', () => {
  it('bounds Spark drift by the independent endpoint rounding error (#2335 and #18684)', () => {
    const build = fixture(['spark']);
    Object.assign(build.config, { customMods: '16% increased Spell Damage', enemyIsBoss: 'None',
      enemyLightningResist: 50, enemyFireResist: 50, enemyShocked: false, enemyChilled: false });
    // 1c42e596 CalcOffence.lua:241 rounds the two rolls separately. The engine
    // uses continuous scaling, so the mean differs by at most half a point
    // before 50% mitigation, crit expectation and rounding for display.
    const [min, max] = getGemById('poe2', 'poe2_spark')!.baseDamage!.Lightning!;
    const upstream = (mult: number) => (Math.round(min * mult) + Math.round(max * mult)) * 1.09 / 4;
    expect(upstream(1.16)).toBeCloseTo(71.94, 3);
    expect(upstream(1.36)).toBeCloseTo(84.2025, 4);
    expect((upstream(1.36) - upstream(1.16)) / 0.7).toBeCloseTo(17.52, 2);
    for (const [nodes, mult] of [[[], 1.16], [[2335], 1.36], [[18684], 0.75 * 1.16]] as const) {
      build.tree.allocatedNodeIds = [...nodes];
      const hit = calculateBuild(build).offence;
      expect(Math.abs(hit.averageHit - upstream(mult))).toBeLessThanOrEqual(0.5 * 1.09 / 2 + 0.005);
      expect(hit.damageByType[nodes[0] === 18684 ? 'Lightning' : 'Fire'].average).toBe(0);
    }
  });

  it('keeps Galvanic Field buff and orb stat sets separate', () => {
    const build = fixture(['galvanicfield']);
    expect(calculateBuild(build).offence).toMatchObject({ hitDps: 0, critChance: 0, speed: 1.54 });
    build.skills[0]!.gems[0]!.statSetIndex = 2;
    expect(calculateBuild(build).offence.hitDps).toBeGreaterThan(0);
  });
});
