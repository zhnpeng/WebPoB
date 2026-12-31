import { beforeAll, describe, expect, it } from 'vitest';
import { getGemById } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { isSkillGroupValidForActiveWeaponSet } from '../skillGroupEligibility.js';
import { calculateBuild } from '../index.js';
import { selectedPoe2MinionAction } from './poe2SpectreOffence.js';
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

function summon(gemId: string, skillMinionSkill: number, bonus: boolean) {
  const def = getGemById('poe2', gemId)!;
  const build = xmlToBuild(`<PathOfBuilding2>
    <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0"
      nodes="54447,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
    <Skills><Skill enabled="true" mainActiveSkill="1"><Gem skillId="${def.grants![0]!.effectId}"
      nameSpec="${def.name.en}" level="20" enabled="true" skillMinionSkill="${skillMinionSkill}"/></Skill></Skills>
    <Items><Item id="1">Rarity: NORMAL
Gothic Sword
Implicits: 0</Item><Item id="2">Rarity: RARE
Matrix Attributes
Azure Amulet
Implicits: 0
+400 to all Attributes
${bonus ? 'Minions deal 100% increased Damage with Command Skills' : ''}</Item>
    <Slot name="Weapon 1" itemId="1"/><Slot name="Amulet" itemId="2"/></Items>
  </PathOfBuilding2>`);
  expect(build.skills[0]!.gems[0]!.gemId).toBe(gemId);
  return calculateBuild(build).offence;
}

describe('PoE 2 minion action selection', () => {
  beforeAll(registerOracleData);
  it.each([1, 2, 99])('clamps Supporting Fire action %i to Death From Above', index => {
    const base = summon('poe2_supportingfire', index, false);
    const boosted = summon('poe2_supportingfire', index, true);
    expect(base.speed).toBeCloseTo(1 / 10.032, 9);
    expect(base.hitDps).toBe(2896.26);
    expect(boosted.hitDps).toBe(3541.18);
  });

  it.each([1, 2, 3, 99])('keeps Cleric action %i non-damaging', index => {
    expect(summon('poe2_skeletalcleric', index, true)).toMatchObject({ speed: 0, hitDps: 0, totalDps: 0 });
  });

  it('keeps ordinary attacks independent of Command bonuses, including a second ordinary action', () => {
    for (const index of [1, 2]) {
      const normal = summon('poe2_skeletalbrute', index, false);
      expect(normal.hitDps).toBeGreaterThan(0);
      expect(summon('poe2_skeletalbrute', index, true).hitDps).toBe(normal.hitDps);
    }
    expect(selectedPoe2MinionAction({ gemId: 'poe2_skeletalbrute', skillMinionSkill: 99 }))
      .toMatchObject({ id: 'ShatteringRoarSkeletalBruteMinion', commandable: true });
    const spectre = { gemId: 'poe2_summonspectre', skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre' };
    expect(selectedPoe2MinionAction(spectre)?.commandable).toBe(false);
    expect(selectedPoe2MinionAction({ ...spectre, skillMinionSkill: 2 })?.commandable).toBe(false);
  });
});
