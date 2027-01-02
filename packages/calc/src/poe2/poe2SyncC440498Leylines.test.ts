import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { getGemById } from '@webpob/data';
import { resolveAuraLevelCompiledMods } from '../auraAndBuffRuntime.js';
import { synthesizeUnmountedTreeSkillGroups } from '../grantedSkills.js';
import { calculateBuild, runCalcSetup } from '../index.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function warrior(attack = false) {
  const xml = snapshots.find(s => s.id === 'poe2_1_0_leylines_spark_on_q0')!.xml;
  // Use a catalogued two-handed mace for the weapon damage of Mace Strike.
  const build = xmlToBuild(attack ? xml.replace('Rusted Greathammer', 'Forge Maul') : xml);
  if (attack) {
    build.skills[0]!.gems = [{ instanceId: 'strike', gemId: 'poe2_playerdefault1hmace',
      nameSpec: 'Mace Strike', skillIdAttr: 'Melee2HMacePlayer', level: 20, quality: 0, enabled: true }];
  }
  return build;
}

describe('PoE 2 Leylines (c4404986)', () => {
  it.each(['Attack', 'Spell'])('scales player %s damage once and drains Runic Ward', skillType => {
    const build = warrior(skillType === 'Attack');
    build.config.customMods = '+500 to maximum Runic Ward';
    const ley = build.skills[1]!.gems[0]!;
    build.config.rawInputs = {};
    const baseline = calculateBuild(build);
    expect(baseline.offence.skillType).toBe(skillType);
    expect(baseline.offence.totalDps).toBeGreaterThan(0);
    expect(baseline.defence).toMatchObject({ spiritReserved: 30, ward: 500, wardDegen: 0 });
    expect(baseline.offence.offenceSummary?.dominantMoreDamageMult).toBe(1);

    build.config.rawInputs.onLeyline = true;
    for (const [quality, multiplier] of [[0, 1.29], [20, 1.39]] as const) {
      ley.quality = quality;
      const { offence, defence } = calculateBuild(build);
      // The final damage range rounds each endpoint after the multiplier.
      expect(offence.offenceSummary?.dominantMoreDamageMult).toBeCloseTo(multiplier, 8);
      expect(offence.totalDps / baseline.offence.totalDps).toBeCloseTo(multiplier, 1);
      expect(defence).toMatchObject({ spiritReserved: 30, wardDegen: 93 });
      expect(runCalcSetup(build).db.sum('BASE', 'WardDegen')).toBeCloseTo(93.0333, 4);
      if (skillType === 'Spell' && quality === 20) {
        expect(offence.averageBurstDamage).toBeCloseTo(85.8375, 6);
        expect(offence.totalDps).toBe(122.63);
      }
    }
  });

  it.each(['condition', 'gem', 'group'])('removes both effects when the %s is disabled', disabled => {
    const build = warrior();
    build.config.customMods = '+500 to maximum Runic Ward';
    const group = build.skills[1]!;
    if (disabled === 'condition') build.config.rawInputs!.onLeyline = false;
    if (disabled === 'gem') group.gems[0]!.enabled = false;
    if (disabled === 'group') group.enabled = false;
    const { offence, defence } = calculateBuild(build);
    expect(offence.averageBurstDamage).toBeCloseTo(61.8575, 6);
    expect(offence.offenceSummary?.dominantMoreDamageMult).toBe(1);
    expect(defence).toMatchObject({ wardDegen: 0, spiritReserved: disabled === 'condition' ? 30 : 0 });
  });

  it('retains the native IDs and resolves both conditional stats at every level', () => {
    const def = getGemById('poe2', 'poe2_leylines')!;
    expect(def.altIds).toEqual(['LeylinesPlayer', 'SkillGemLeylines']);
    for (let level = 1; level <= 40; level++) {
      const mods = resolveAuraLevelCompiledMods(def, level)!;
      expect(mods).toHaveLength(2);
      expect(mods[0]).toMatchObject({ name: 'WardDegen', type: 'BASE', target: 'player' });
      expect(mods[1]).toMatchObject({ name: 'Damage', type: 'MORE', target: 'player',
        flags: 0, keywordFlags: 0, value: level + 9, tags: [{ type: 'Condition', var: 'OnLeyline' }] });
    }
  });

  it.each([[1, 0, 1.10], [20, 1, 1.29], [20, 2, 1.30], [20, 20, 1.39], [40, 0, 1.49]] as const)(
    'uses level %i with truncated Q%i', (level, quality, expected) => {
      const build = warrior();
      Object.assign(build.skills[1]!.gems[0]!, { level, quality });
      expect(runCalcSetup(build).db.more('Damage')).toBeCloseTo(expected, 8);
    });

  it("applies the synthesized Cadigan's Forge grant without a saved Leylines group", () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_v101_infiltrator_forge_and_spirit_reservation')!.xml);
    build.skills = [warrior().skills[0]!];
    build.mainSkillGroupId = build.skills[0]!.id;
    build.tree.allocatedNodeIds.push(15622);
    build.tree.masteryEffects[15622] = '53147';
    expect(synthesizeUnmountedTreeSkillGroups(build)).toMatchObject([
      { gems: [{ gemId: 'poe2_leylines', level: 20, quality: 0 }] },
    ]);
    build.config.rawInputs = { onLeyline: true };
    expect(calculateBuild(build).offence.offenceSummary?.dominantMoreDamageMult).toBeCloseTo(1.29, 8);
    expect(build.skills).toHaveLength(1);
  });

  it.each([true, false])('preserves explicit onLeyline=%s through PoB XML', onLeyline => {
    const build = warrior();
    build.config.rawInputs = { onLeyline };
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored.config.rawInputs?.onLeyline).toBe(onLeyline);
    expect(restored.skills[1]!.gems[0]!.gemId).toBe('poe2_leylines');
    expect(calculateBuild(restored).offence.totalDps).toBe(onLeyline ? 114.06 : 88.37);
  });
});
