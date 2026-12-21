import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { matchPassiveVariantEffect, normalizeQuestStat, parseBrokenBossFaces, questOverrideStats } from './exportMetadata.js';
import { buildToPobXml, decodePobCodeToXml, encodeBuildToPobCode, xmlToBuild } from '../pobCode.js';

beforeAll(() => {
  for (const version of ['0_5', '1_0']) {
    const payload = JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/poe2-tree-${version}.json`, import.meta.url), 'utf8')) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(payload));
  }
});

describe('1.0 campaign choice metadata', () => {
  const choices = (node: number) => getTreeForGame('poe2', '1_0').nodes[node]!.variantEffects!;

  it.each([
    [22820, 53229, 'MedallionHyenaActive'],
    [52660, 51539, 'SnakeLadyPotionUsed1'],
    [52660, 1322, 'SnakeLadyPotionUsed2'],
    [7855, 28411, 'Tattoo3Used'],
    [61559, 29191, 'Tattoo2Used'],
    [30762, 27836, 'Tattoo1Used'],
    [61963, 53541, 'Act4KaomTotemUsed'],
    [64768, 37114, 'JusticeScaleActive1_'],
  ] as const)('resolves quest flag for %i / %i without text', (node, effect, flag) => {
    const id = 'QuestFlagRewardPassive' + flag;
    expect(matchPassiveVariantEffect(choices(node), { id })?.id).toBe(effect);
  });

  it.each([
    [22820, 53229, ['烈日部族遗物', '烈日部族遺物']],
    [22820, 59392, ['卡巴拉部族遗物', '卡巴拉部族遺物']],
    [52660, 51539, ['岩石之蛇毒饮剂']],
    [61963, 53541, ['岗姆的训诫', '冈姆的训诫']],
    [61963, 28333, ['拉奇亚塔的训诫', '拉奇塔的训诫', '拉奇塔的教诲']],
  ] as const)('resolves localized names for %i / %i without stats', (node, effect, names) => {
    for (const name of names) expect(matchPassiveVariantEffect(choices(node), { name })?.id).toBe(effect);
  });

  it('keeps numeric IDs authoritative, lets explicit stats override a contradictory name, and keeps ambiguous or unrelated choices unresolved', () => {
    expect(matchPassiveVariantEffect(choices(22820), { id: 59392, name: '烈日部族遗物' })?.id).toBe(59392);
    expect(
      matchPassiveVariantEffect(choices(7855), {
        name: '努葛玛呼的力量文身',
        statLists: [['+5% to Fire Resistance']],
      })?.id,
    ).toBe(47471);
    expect(
      matchPassiveVariantEffect(choices(7855), {
        name: 'Fire Tattoo of Ngamahu',
        fallbackStatLists: [['+5 to Strength']],
      })?.id,
    ).toBe(47471);
    expect(
      matchPassiveVariantEffect(choices(7855), {
        fallbackStatLists: [['+5 to Strength']],
      })?.id,
    ).toBe(28411);
    expect(
      matchPassiveVariantEffect(choices(7855), {
        statLists: [[null]],
      }),
    ).toBeUndefined();
    expect(questOverrideStats({ stats: [null] })).toEqual([]);
    expect(matchPassiveVariantEffect(choices(64768), { name: '正义女神' })).toBeUndefined();
    expect(matchPassiveVariantEffect(choices(22820), { statLists: [['+1 Charm Slot']] })).toBeUndefined();
    expect(matchPassiveVariantEffect(choices(52660), { id: 'QuestFlagRewardPassiveMedallionHyenaActive' })).toBeUndefined();
    expect(parseBrokenBossFaces(null)).toBeUndefined();
    expect(parseBrokenBossFaces(undefined)).toBeUndefined();
    expect(parseBrokenBossFaces(60)).toBeUndefined();
  });

  it('normalizes every CN and TW reward description to its English tree stats', () => {
    for (const node of [22820, 52660, 7855, 61559, 30762, 61963, 64768]) {
      for (const effect of choices(node)) {
        expect(effect.statsZh?.map(normalizeQuestStat)).toEqual(effect.stats);
        expect(effect.statsZhTw?.map(normalizeQuestStat)).toEqual(effect.stats);
      }
    }
  });
});

describe('official 1.0 Spec metadata consumed by the desktop loader', () => {
  it.each([
    ['Duelist', 'Master at Arms', 3, 1, 'Duelist1'],
    ['Duelist', 'Knight', 3, 2, 'Duelist2'],
    ['Shadow', 'Assassin', 4, 1, 'Shadow1'],
    ['Shadow', 'Infiltrator', 4, 2, 'Shadow2'],
  ] as const)('exports %s / %s numeric and stable internal identifiers', (classId, ascendancyId, integerId, ascendClassId, internalId) => {
    const build = createEmptyBuild('poe2');
    build.classId = classId;
    build.ascendancyId = ascendancyId;
    build.tree.treeVersion = '1_0';
    const xml = decodePobCodeToXml(encodeBuildToPobCode(build));
    const spec = xml.match(/<Spec\s[^>]+/)![0];
    expect(spec).toContain(`classId="${integerId}"`);
    expect(spec).toContain(`classInternalId="${integerId}"`);
    expect(spec).toContain(`ascendClassId="${ascendClassId}"`);
    expect(spec).toContain(`ascendancyInternalId="${internalId}"`);
    expect(xmlToBuild(xml)).toMatchObject({ classId, ascendancyId });
  });

  it('resolves each Spec version independently and preserves historical metadata', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.ascendancyId = 'Pathfinder';
    build.tree.treeVersion = '0_5';
    build.treeSpecs = [build.tree, { ...build.tree, title: '1.0', treeVersion: '1_0' }];
    const specs = [...buildToPobXml(build).matchAll(/<Spec\s[^>]+/g)].map(m => m[0]);
    expect(specs[0]).toContain('classId="1"');
    expect(specs[0]).toContain('classInternalId="2"');
    expect(specs[1]).toContain('classId="2"');
    for (const spec of specs) {
      expect(spec).toContain('ascendClassId="2"');
      expect(spec).toContain('ascendancyInternalId="Ranger3"');
    }
  });
});
