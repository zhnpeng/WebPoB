import { beforeAll, describe, expect, it } from 'vitest';
import { getGemById } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { isSkillGroupValidForActiveWeaponSet } from '../skillGroupEligibility.js';
import { calculateBuild } from '../index.js';
import { resolvePoe2CommandCadence } from './commandCadencePoe2.js';

describe('PoE 2 commanded actions', () => {
  beforeAll(registerOracleData);

  it('separates command uses from Death From Above volleys and rounds recovery to the next tick', () => {
    const cadence = resolvePoe2CommandCadence('SupportingFirePlayer')!;
    expect(cadence.damaging).toBe(true);
    expect(cadence.speed).toBeCloseTo(0.099681020733652, 10);
    expect(cadence.hits).toBe(6);
    expect(cadence.speed * cadence.hits * 4842.55232263).toBeCloseTo(2896.26335, 4);
    expect(resolvePoe2CommandCadence('DeathFromAboveDaemonMinion', 2)?.speed).toBeCloseTo(1 / 5.016, 8);
    expect(resolvePoe2CommandCadence('SkeletalArsonistPlayer')).toBeUndefined();
  });

  it('does not produce attack events or hits for Heal Buff', () => {
    const heal = { speed: 0, hits: 0, damaging: false };
    expect(resolvePoe2CommandCadence('SummonSkeletalClericsPlayer')).toEqual(heal);
    expect(resolvePoe2CommandCadence('HealSkeletonClericMinion', 2)).toEqual(heal);
  });

  it('keeps the explosion separate from its reservation and uses its own stat set', () => {
    const grants = getGemById('poe2', 'poe2_blackpowderblitzreservation')!.grants!;
    expect(grants.map(g => g.effectId)).toEqual(['BlackPowderBlitzPlayer', 'BlackPowderBlitzReservationPlayer']);
    const explosion = grants[0]!.effect!;
    for (const [level, cooldown] of [[1, 4.5], [20, 3.5], [40, 2.5]] as const) {
      const stats = level === 20 ? explosion : explosion.levelScaling![level]!;
      expect(stats.skillData?.cooldown).toBe(cooldown);
      expect(stats.compiledMods).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'SkillPhysicalDamageConvertToFire', value: 60 }),
        expect.objectContaining({ name: 'BlindChance', value: 100 }),
        expect.objectContaining({ name: 'EnemyIgniteChance', value: 100 }),
      ]));
    }
  });

  it.each([1, 20, 40])('matches the level %i fixed animation and cooldown-limited ignite', level => {
    const snap = snapshots.find(s => s.id === 'poe2_r4_black_powder_blitz_' + level)!;
    const build = xmlToBuild(snap.xml);
    const result = calculateBuild(build).offence;
    expect(result.mainSkillLevel).toBe(level);
    expect(result.critChance).toBe(15);
    expect(result.speed).toBeCloseTo(1 / 0.7, 2);
    expect(Math.abs(result.igniteDps / snap.oracle.IgniteDPS! - 1)).toBeLessThanOrEqual(0.005);
    expect(result.totalDps / snap.oracle.CombinedDPS!).toBeCloseTo(1, 2);
    build.skills[0]!.weaponSets = [1];
    build.activeWeaponSet = 2;
    expect(isSkillGroupValidForActiveWeaponSet(build, build.skills[0]!)).toBe(false);
    // Selecting the skill for inspection resolves its own weapon set without changing the draft.
    expect(calculateBuild(build).offence.igniteDps).toBe(result.igniteDps);
    expect(build.activeWeaponSet).toBe(2);
  });
});
