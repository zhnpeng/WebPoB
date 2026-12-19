import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SkillGroup } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import {
  createEmptyBuild, hydrateCompactTree, registerGemsData, registerTreeData,
  type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { discoverGrantedSkills } from '../grantedSkills.js';

const data = <T>(file: string): T => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/${file}.json`, import.meta.url), 'utf8')) as T;
const tree = hydrateCompactTree(data<CompactTreePayload>('poe2-tree-1_0'));

beforeAll(() => {
  registerTreeData(tree);
  registerGemsData('poe2', data<CompactGemsPayload>('poe2-gems'));
});

function pitFighter() {
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.ascendancyId = 'Master at Arms';
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [50986, 62386, 45394, 30726],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: { 30726: '49529' } };
  return build;
}

function group(source?: string, gemId = 'poe2_bloodofthearena'): SkillGroup {
  const id = source ?? 'manual';
  return { id, source, label: '', enabled: true,
    gems: [{ instanceId: `gem-${id}`, gemId, level: 20, quality: 0, enabled: true }] };
}

describe('passive and ascendancy grants in imported PoE 2 groups (#42)', () => {
  it.each(['Tree:30726', 'nOdE:30726', 'Ascendancy:Formative Years'])(
    'links Pit Fighter to the exact %s group even with a manual copy of the gem', source => {
      const build = pitFighter();
      build.skills = [group(), group(source)];
      const imported = xmlToBuild(buildToPobXml(build));
      expect(imported.skills[1]?.source).toBe(source);
      expect(discoverGrantedSkills(imported)).toMatchObject([{
        sourceNodeId: 30726, sourceKind: 'ascendancy', skillNameRaw: 'Blood of the Arena',
        gem: { id: 'poe2_bloodofthearena' }, alreadyLinkedGroupId: imported.skills[1]!.id,
      }]);
    },
  );

  it('leaves Pit Fighter available when the matching source is absent', () => {
    const build = pitFighter();
    build.skills = [group(), group('Tree:49529'), group('Item:Weapon 1:Example')];
    const grants = discoverGrantedSkills(build);
    expect(grants).toMatchObject([{ sourceNodeId: 30726, skillNameRaw: 'Blood of the Arena' }]);
    expect(grants[0]!.alreadyLinkedGroupId).toBeUndefined();
  });

  it('matches an Abyssal Lich shadow node to its canonical Steward of Kulemak grant', () => {
    const build = pitFighter();
    build.classId = 'Witch';
    build.ascendancyId = 'Abyssal Lich';
    build.tree.allocatedNodeIds = [tree.classStartNodeIds.Witch!, 23710, 2995, 2516];
    build.tree.masteryEffects = {};
    build.skills = [group('tree:11705', 'poe2_triggeredabyssalapparition')];
    expect(discoverGrantedSkills(build)).toMatchObject([{
      sourceNodeId: 2516, skillNameRaw: 'Abyssal Apparition', alreadyLinkedGroupId: 'tree:11705',
    }]);
  });

  it('leaves a second skill from the same passive available to link', () => {
    const version = 'multi-grant-test';
    registerTreeData({ game: 'poe2', version, classStartNodeIds: {}, nodes: {
      42: { id: 42, name: { en: 'Twin Grants', zh: '双重赋予' }, kind: 'notable', x: 0, y: 0,
        adjacent: [], stats: ['Grants Skill: Spark', 'Grants Skill: Eviscerate'] },
    } });
    const build = pitFighter();
    build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [42], masteryEffects: {} };
    build.skills = [group('Tree:42', 'poe2_spark')];
    const grants = discoverGrantedSkills(build);
    expect(grants).toMatchObject([
      { skillNameRaw: 'Spark', alreadyLinkedGroupId: 'Tree:42' },
      { skillNameRaw: 'Eviscerate' },
    ]);
    expect(grants[1]!.alreadyLinkedGroupId).toBeUndefined();
  });
});
