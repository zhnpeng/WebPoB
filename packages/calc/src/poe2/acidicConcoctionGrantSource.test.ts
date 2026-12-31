import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function imported(source: string) {
  const fixture = snapshots.find(s => s.id === 'poe2_v1_acidic_concoction_explosion_1')!;
  const xml = fixture.xml.replace('Tree:57141', source).replace('</Skill>',
    '<Gem nameSpec="Rapid Casting" level="1" quality="0" enabled="true"/></Skill>');
  const build = xmlToBuild(xml);
  expect(build.skills[0]!.source).toBe(source);
  expect(build.skills[0]!.gems).toHaveLength(2);
  expect(build.skills[0]!.gems[1]).toMatchObject({ gemId: 'poe2_rapidcastingsupport', enabled: true });
  return build;
}

describe.each(['Tree:57141', 'Ascendancy:Brew Concoction'])('Acidic Concoction from %s', source => {
  it('preserves imported links on the historical tree without 1.0 variants', () => {
    const build = imported(source);
    build.tree = { ...build.tree, treeVersion: '0_5', masteryEffects: {} };
    const before = calculateBuild(build).offence.totalDps;
    expect(reconcileGrantedSkillGroups(build)).toBe(build);
    expect(calculateBuild(build).offence.totalDps).toBe(before);
  });
  it.each(['switch', 'clear', 'unallocate'])('suspends and restores the original explosion on %s', action => {
    const build = imported(source);
    const group = build.skills[0]!;
    const originalDps = calculateBuild(build).offence.totalDps;
    expect(originalDps).toBeGreaterThan(0);
    expect(discoverGrantedSkills(build)).toContainEqual(expect.objectContaining({
      sourceNodeId: 57141, skillNameRaw: 'Acidic Concoction', alreadyLinkedGroupId: group.id,
    }));
    const tree = { ...build.tree, masteryEffects: { ...build.tree.masteryEffects } };
    if (action === 'switch') tree.masteryEffects[57141] = '38004';
    if (action === 'clear') delete tree.masteryEffects[57141];
    if (action === 'unallocate') tree.allocatedNodeIds = tree.allocatedNodeIds.filter(id => id !== 57141);
    const inactive = reconcileGrantedSkillGroups({ ...build, tree });
    expect(inactive.skills).toHaveLength(1);
    expect(inactive.skills[0]).toMatchObject({ id: group.id, enabled: false, source });
    expect(inactive.skills[0]!.gems[1]).toEqual(group.gems[1]);
    expect(discoverGrantedSkills(inactive).some(g => g.alreadyLinkedGroupId === group.id)).toBe(false);
    expect(calculateBuild(inactive).offence.totalDps).toBe(0);
    expect(reconcileGrantedSkillGroups(inactive)).toBe(inactive);
    const restored = reconcileGrantedSkillGroups({ ...inactive, tree: build.tree });
    expect(restored.skills).toEqual([group]);
    expect(restored.mainSkillGroupId).toBe(group.id);
    expect(calculateBuild(restored).offence.totalDps).toBe(originalDps);
  });

  it.each([true, false])('suspends a set-specific grant and restores it (manual alias = %s)', manual => {
    const build = imported(source);
    if (manual) delete build.skills[0]!.source;
    const saved = structuredClone(build.skills);
    const original = calculateBuild(build).offence.totalDps;
    expect(original).toBeGreaterThan(0);
    build.tree.weaponSet2NodeIds = [57141];
    expect(calculateBuild(build).offence.totalDps).toBe(0);
    build.activeWeaponSet = 2;
    expect(calculateBuild(build).offence.totalDps).toBe(original);
    build.tree.weaponSet2NodeIds = [];
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 57141);
    expect(calculateBuild(build).offence.totalDps).toBe(0);
    expect(build.skills).toEqual(saved);
  });

  it('leaves manual groups, other grants and user-disabled gems alone', () => {
    const build = imported(source);
    const group = build.skills[0]!;
    const manual = { ...group, id: 'manual', source: undefined };
    const other = { ...group, id: 'other', source: 'Tree:49503' };
    const differentSkill = { ...group, id: 'spark', gems: [{ ...group.gems[0]!, gemId: 'poe2_spark' }] };
    const unrelated = [manual, other, differentSkill];
    expect(discoverGrantedSkills({ ...build, skills: unrelated })[0]!.alreadyLinkedGroupId).toBeUndefined();
    group.gems[0]!.enabled = false;
    const inactive = reconcileGrantedSkillGroups({
      ...build, skills: [group, ...unrelated], tree: { ...build.tree, masteryEffects: {} },
    });
    expect(inactive.skills.slice(1)).toEqual(unrelated);
    expect(reconcileGrantedSkillGroups({ ...inactive, tree: build.tree }).skills).toEqual([group, ...unrelated]);
  });
});
