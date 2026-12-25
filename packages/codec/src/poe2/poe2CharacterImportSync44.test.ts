import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as data from '@webpob/data';
import type { Build } from '@webpob/core';
import {
  parseCharacterJsonToBuildWithDiagnostics, reconcileCharacterImportSkills, type GggRawItem,
} from '../characterImporter.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  data.registerBaseItems(read('bases'));
  data.registerGemsData('poe2', read('gems'));
  data.registerClassesData('poe2', read('classes'));
  data.registerTreeData(data.hydrateCompactTree(read('tree-1_0')));
  data.setLatestTreeVersion('poe2', '1_0');
});

const profile = (skills: GggRawItem[], equipment: GggRawItem[], jewels: GggRawItem[] = [], hashes: number[] = []) =>
  parseCharacterJsonToBuildWithDiagnostics({ game: 'poe2', itemsJson: {
    character: { class: 'Warrior', level: 90, skills, equipment, jewels, passives: { hashes } },
  } });
const hammer = (name: string, inventoryId = 'Weapon2', level = 18): GggRawItem => ({
  baseType: 'Fortified Hammer', inventoryId, id: inventoryId,
  grantedSkills: [{ name: 'Grants Skill', values: [[`Level ${level} ${name}`]] }],
});
const active = (typeLine: string): GggRawItem => ({
  baseType: 'Uncut Skill Gem', typeLine,
  socketedItems: ['Execute III', 'Cooldown Recovery II'].map(baseType => ({ baseType, support: true })),
});
const leap = (name: string): GggRawItem => ({
  typeLine: 'Leap Slam', socketedItems: [{ typeLine: name, support: true }],
});
const roundTrip = (build: Build) => xmlToBuild(buildToPobXml(build));

describe('item effects sharing a support name (#3039)', () => {
  const collisions = [
    ['Crater', 'TriggeredCraterFromEnduranceChargePlayer', 'poe2_cratersupport', 'SupportCraterPlayer'],
    ['Bone Shrapnel', 'TriggeredBoneShrapnelOnPinPlayer', 'poe2_boneshrapnelsupport', 'SupportBoneShrapnelPlayer'],
    ['Accelerated Growth', 'TriggeredAcceleratedGrowthOnDrenchPlayer', 'poe2_explosivegrowthsupport', 'SupportExplosiveGrowthPlayer'],
    ['Elemental Discharge', 'TriggeredElementalDischargeOnConsumeIgnitePlayer', 'poe2_elementaldischarge', 'SupportElementalDischargePlayer'],
  ] as const;

  it.each(collisions)('keeps the swap grant distinct from linked %s through XML and reimport', (name, skillId, support, supportId) => {
    const itemName = name === 'Bone Shrapnel' ? 'Bone Shrapnel Explosion' : name;
    const gear = [hammer(itemName)];
    const { build, skippedGems } = profile([active(name), leap(name)], gear);
    expect(skippedGems).toEqual([]);
    const xml = buildToPobXml(build);
    expect(xml).toContain(`<Gem skillId="${skillId}" fromItem="true" nameSpec="${itemName}" level="18"`);
    const restored = xmlToBuild(xml);
    restored.skills[0]!.gems[1]!.enabled = false;
    const incoming = profile([leap(name), { skillId, typeLine: name }], gear).build;
    const merged = reconcileCharacterImportSkills(incoming, restored);
    expect(merged.skills[1]!.gems[1]!.enabled).toBe(false);
    for (const current of [build, restored, merged]) {
      expect(current.skills).toHaveLength(2);
      const grant = current.skills.find(g => g.slot === 'Weapon 1 Swap')!;
      expect(grant).toMatchObject({
        weaponSets: [2], source: 'Item:Weapon 1 Swap:Fortified Hammer',
        gems: [
          { skillIdAttr: skillId, nameSpec: itemName, fromItem: true, level: 18 },
          { gemId: 'poe2_executesupportthree' }, { gemId: 'poe2_cooldownrecoverysupporttwo' },
        ],
      });
      expect(grant.gems[0]!.gemId).not.toBe(support);
      expect(current.items[current.equipped['Weapon 1 Swap']!]!.grantedSkills)
        .toMatchObject([{ skillId, level: 18, name: itemName }]);
      const linked = current.skills.find(g => g.id === current.mainSkillGroupId)!;
      expect(linked.gems).toMatchObject([{ gemId: 'poe2_leapslam' }, { gemId: support, skillIdAttr: supportId }]);
      expect(linked.gems[1]!.fromItem).toBeUndefined();
    }
  });

  it.each(collisions)('drops orphaned %s links without losing the independent support', (name, _, support) => {
    const { build, skippedGems } = profile([active(name), leap(name)], []);
    expect(build.skills).toMatchObject([{ gems: [{ gemId: 'poe2_leapslam' }, { gemId: support }] }]);
    expect(skippedGems).toEqual([{ name, kind: 'active', skippedSupportCount: 2, itemGrantIssue: 'missing' }]);
  });

  it.each(collisions)('links the first %s source once and retains the bare swap skill (#3074)', (name, skillId) => {
    const gear = [hammer(name, 'Weapon', 16), hammer(name)];
    const { build, skippedGems } = profile([active(name)], gear);
    expect(skippedGems).toEqual([]);
    for (const current of [build, roundTrip(build), reconcileCharacterImportSkills(profile([active(name)], gear.reverse()).build, build)]) {
      expect(current.skills).toHaveLength(2);
      for (const [index, slot] of ['Weapon 1', 'Weapon 1 Swap'].entries()) {
        expect(current.skills.find(g => g.slot === slot)).toMatchObject({
          weaponSets: [index + 1], gems: [
            { skillIdAttr: skillId, fromItem: true, level: index ? 18 : 16 },
            ...(index ? [] : [{ gemId: 'poe2_executesupportthree' }, { gemId: 'poe2_cooldownrecoverysupporttwo' }]),
          ],
        });
      }
    }
  });

  it.each(['Level', '等级', '等級'])('matches Crater by %s before slot and consumes each hammer once', name => {
    const gear = [hammer('Crater', 'Weapon', 16), hammer('Crater')];
    const linked: GggRawItem = { ...active('Crater'), properties: [{ name, values: [['18']] }] };
    for (const skills of [[linked], [linked, { typeLine: 'Crater' }, linked]]) {
      const { build, skippedGems } = profile(skills, gear);
      expect(skippedGems).toEqual([]);
      build.activeWeaponSet = 2;
      for (const current of [build, roundTrip(build)]) {
        expect(current.activeWeaponSet).toBe(2);
        expect(current.skills).toHaveLength(2);
        expect(current.skills.find(g => g.slot === 'Weapon 1 Swap')).toMatchObject({
          weaponSets: [2], gems: [{ level: 18, skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer' },
            { gemId: 'poe2_executesupportthree' }, { gemId: 'poe2_cooldownrecoverysupporttwo' }],
        });
        expect(current.skills.find(g => g.slot === 'Weapon 1')).toMatchObject({
          weaponSets: [1], gems: [{ level: 16, skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer' }],
        });
      }
    }
  });

  it('does not attach supports across different effect IDs sharing the same grant line', () => {
    const ids = ['TriggeredCraterFromEnduranceChargePlayer', 'OtherCraterPlayer'];
    const gear = ids.map((skillId, index) => ({
      ...hammer('Crater', index ? 'Weapon2' : 'Weapon'),
      implicitMods: ['Grants Skill: Level 18 Crater'],
      grantedSkills: [{ name: 'Crater', level: 18, skillId }],
    }));
    const { build, skippedGems } = profile([active('Crater')], gear);
    expect(skippedGems).toMatchObject([{ name: 'Crater', skippedSupportCount: 2, itemGrantIssue: 'ambiguous' }]);
    expect(build.skills.map(group => group.gems.map(gem => gem.skillIdAttr))).toEqual(ids.map(id => [id]));
  });

  it('accepts a grant with only an effect ID and uses explicit identities for name collisions', () => {
    const skillId = 'TriggeredCraterFromEnduranceChargePlayer';
    const gear = [{ ...hammer('Crater'), grantedSkills: [{ skillId, level: 18 }] }];
    const { build } = profile([
      { ...active('Crater'), skillId },
      { typeLine: 'Leap Slam', socketedItems: [{ gemId: 'poe2_cratersupport', typeLine: 'Crater' }] },
    ], gear);
    const xml = buildToPobXml(build);
    const restored = xmlToBuild(xml.replace(` skillId="${skillId}"`, ''));
    expect(restored.skills[0]!.gems[0]).toMatchObject({ skillIdAttr: skillId, level: 18 });
    expect(restored.skills[1]!.gems[1]).toMatchObject({ gemId: 'poe2_cratersupport', skillIdAttr: 'SupportCraterPlayer' });
  });

  it('accepts localized mod grants and explicit support IDs', () => {
    const { build } = profile([{ typeLine: '陨坑' }, {
      typeLine: 'Leap Slam', socketedItems: [{ skillId: 'SupportCraterPlayer' }],
    }], [{ baseType: 'Fortified Hammer', inventoryId: 'Weapon2', explicitMods: ['获得技能：等级 18 陨坑'] }]);
    expect(build.skills[0]!.gems[0]).toMatchObject({ skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer', level: 18 });
    expect(build.skills[1]!.gems[1]).toMatchObject({ gemId: 'poe2_cratersupport' });
  });

  it.each([
    ['钙质碎片爆破', '钙质碎片', 'Level 18 Bone Shrapnel Explosion'],
    ['骨片爆炸', '骨片', 'Level 18 Bone Shrapnel Explosion'],
    ['钙质碎片爆破', '钙质碎片', '等级 18 钙质碎片爆破'],
    ['骨片爆炸', '骨片', '等級 18 骨片爆炸'],
  ] as const)('preserves Chinese active %s and both supports through XML and reimport (%s)', (activeZh, supportZh, grantLine) => {
    const gear: GggRawItem[] = [{
      baseType: 'Fortified Hammer',
      inventoryId: 'Weapon2',
      id: 'Weapon2',
      grantedSkills: [{ name: 'Grants Skill', values: [[grantLine]] }],
    }];
    const { build, skippedGems } = profile([
      active(activeZh),
      { typeLine: 'Leap Slam', socketedItems: [{ typeLine: supportZh, support: true }] },
    ], gear);
    expect(skippedGems).toEqual([]);
    const restored = roundTrip(build);
    const merged = reconcileCharacterImportSkills(
      profile([active(activeZh), { typeLine: 'Leap Slam', socketedItems: [{ typeLine: supportZh, support: true }] }], gear).build,
      restored,
    );
    for (const current of [build, restored, merged]) {
      expect(current.skills).toHaveLength(2);
      const grant = current.skills.find(g => g.slot === 'Weapon 1 Swap')!;
      expect(grant.gems).toMatchObject([
        {
          gemId: 'TriggeredBoneShrapnelOnPinPlayer',
          skillIdAttr: 'TriggeredBoneShrapnelOnPinPlayer',
          nameSpec: 'Bone Shrapnel Explosion',
          fromItem: true,
          level: 18,
        },
        { gemId: 'poe2_executesupportthree' },
        { gemId: 'poe2_cooldownrecoverysupporttwo' },
      ]);
      const linked = current.skills.find(g => g.id === current.mainSkillGroupId)!;
      expect(linked.gems).toMatchObject([
        { gemId: 'poe2_leapslam' },
        { gemId: 'poe2_boneshrapnelsupport', skillIdAttr: 'SupportBoneShrapnelPlayer' },
      ]);
    }
  });
});

describe('passive socket indices (#3008)', () => {
  const jewel = (id: string, x: number): GggRawItem => ({ id, x, baseType: 'Ruby', inventoryId: 'PassiveJewels' });
  const gear = [{ baseType: 'Fortified Hammer', inventoryId: 'Weapon', id: 'hammer' }];
  it.each([true, false])('ignores invalid and occupied indices with spare socket = %s', spare => {
    const hashes = spare ? [344] : [];
    const { build } = profile([{ typeLine: 'Spark' }], gear,
      [jewel('unknown', 999), jewel('valid', 0), jewel('duplicate', 0)], hashes);
    expect(build.tree.socketedJewels).toEqual({ 26725: 'ggg_valid' });
    expect(build.tree.allocatedNodeIds).toEqual([data.getTreeForGame('poe2').classStartNodeIds.Warrior, ...hashes, 26725]);
    expect(Object.keys(build.items)).toEqual(['ggg_hammer', 'ggg_valid']);
    expect(build.equipped).toEqual({ 'Weapon 1': 'ggg_hammer' });
    expect(build.skills[0]!.gems[0]!.gemId).toBe('poe2_spark');
  });

  it.each([true, false])('skips index zero when the corresponding node is absent, spare socket = %s', spare => {
    const tree = data.getTreeForGame('poe2');
    const nodes = { ...tree.nodes };
    delete nodes[26725];
    const mock = vi.spyOn(data, 'getTreeForGame').mockReturnValue({ ...tree, nodes });
    try {
      const { build } = profile([{ typeLine: 'Spark' }], gear,
        [jewel('unknown', 999), jewel('missing', 0), jewel('known', 1)], spare ? [344] : []);
      expect(build.tree.socketedJewels).toEqual({ 36634: 'ggg_known' });
      expect(build.tree.allocatedNodeIds).not.toContain(26725);
      expect(Object.keys(build.items)).toEqual(['ggg_hammer', 'ggg_known']);
    } finally {
      mock.mockRestore();
    }
  });
});
