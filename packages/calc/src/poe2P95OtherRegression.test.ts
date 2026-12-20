import { xmlToBuild } from '@webpob/codec';
import { beforeAll, describe, expect, it } from 'vitest';
import { calculateBuild, runCalcSetup } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

describe('PoE 2 curse priority and added spell damage', () => {
  beforeAll(registerOracleData);

  it('uses the curse aura when a self-cast hex competes for its slot', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_blasphemy_curse_priority')!.xml);
    const curseAura = build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_blasphemy'))!;
    const withAura = calculateBuild(build).offence.hitDps;
    curseAura.enabled = false;
    const withDespair = calculateBuild(build).offence.hitDps;
    const despair = build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_despair'))!;
    despair.enabled = false;
    const withoutCurses = calculateBuild(build).offence.hitDps;
    expect(withAura).toBe(withoutCurses);
    expect(withDespair).toBeGreaterThan(withAura);
  });

  it('adds Flame Wall damage at the default spell base multiplier', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_spell_added_damage')!.xml);
    build.config.enemyFireResist = 0;
    const withFlameWall = calculateBuild(build).offence.damageByType.Fire;
    build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_flamewall'))!.enabled = false;
    const withoutFlameWall = calculateBuild(build).offence.damageByType.Fire;
    expect(withFlameWall).toMatchObject({ min: 27, max: 41 });
    expect(withoutFlameWall).toMatchObject({ min: 0, max: 0 });
  });

  it('counts an ignited enemy from the Whirlwind fire buff', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_twister_whirlwind_and_recent_hits')!.xml);
    const withWhirlwind = calculateBuild(build).offence.averageHit;
    build.config.rawInputs!.whirlwindBuffFire = false;
    const withoutWhirlwind = calculateBuild(build).offence.averageHit;
    build.config.rawInputs!.conditionEnemyIgnited = true;
    expect(withWhirlwind).toBeGreaterThan(withoutWhirlwind);
    expect(withWhirlwind).toBe(calculateBuild(build).offence.averageHit);
  });

  it('applies recent-melee-hit projectile damage while the condition is enabled', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_twister_whirlwind_and_recent_hits')!.xml);
    const afterMeleeHit = calculateBuild(build).offence.averageHit;
    build.config.rawInputs!.conditionHitMeleeRecently = false;
    expect(afterMeleeHit).toBeGreaterThan(calculateBuild(build).offence.averageHit);
  });

  it('retains Blazing Critical from the alternate set while its independent buff is enabled', () => {
    const snapshot = snapshots.find(s => s.id === 'poe2_p95_other_twister_whirlwind_and_recent_hits')!;
    const build = xmlToBuild(snapshot.xml);
    const offence = calculateBuild(build).offence;
    // Check the legacy tree's current DPS even under the Oracle transition gate.
    expect(Math.abs(offence.totalDps / snapshot.oracle.CombinedDPS! - 1)).toBeLessThan(0.005);
    const withBuff = offence.damageByType.Fire.average;
    build.config.conditionBlazingCritical = false;
    build.config.rawInputs!.conditionBlazingCritical = false;
    expect(withBuff).toBeGreaterThan(0);
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBe(0);
  });

  it('scales Mystical Rage by effective Rage', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_mystical_rage')!.xml);
    const withExtraRageEffect = calculateBuild(build).offence.hitDps;
    build.config.customMods = build.config.customMods.replace('50% increased Rage Effect', '');
    const withBaseRageEffect = calculateBuild(build).offence.hitDps;
    expect(withExtraRageEffect / withBaseRageEffect).toBeCloseTo(1.6 / 1.4, 2);
  });

  it('suppresses Blazing Critical when its linked skill requires an unavailable weapon', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_blazing_critical_weapon_requirement')!.xml);
    build.config.conditionBlazingCritical = true;
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBe(0);
  });

  it('gates inactive-set persistent Blazing Critical on the source weapon set requirement', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_twister_whirlwind_and_recent_hits')!.xml);
    const inactiveGroup = build.skills.find(group => group.gems.some(g => g.gemId === 'poe2_blazingcriticalsupport'))!;
    expect(inactiveGroup.weaponSets).toEqual([2]);
    // With a compatible weapon in Weapon Set 2, persistent Blazing Critical applies after swap to Set 1.
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBeGreaterThan(0);
    // Remove Weapon Set 2's weapon so the inactive-set attack cannot meet its weapon requirement.
    delete build.equipped['Weapon 1 Swap'];
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBe(0);
  });

  it('adds Wind Serpent chaos damage and applies the alternate Sniper Mark penalty to the enemy', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_gemling_wind_serpent_and_snipers_mark')!.xml);
    const withMark = calculateBuild(build).offence;
    expect(withMark.damageByType.Chaos.average).toBeGreaterThan(0);
    expect(runCalcSetup(build).auraEnemyDb.more('Damage')).toBeCloseTo(0.88);
    build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_snipersmark'))!.enabled = false;
    expect(calculateBuild(build).offence.hitDps).toBe(withMark.hitDps);
  });
});
