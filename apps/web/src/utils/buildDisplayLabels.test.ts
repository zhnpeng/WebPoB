import { describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import {
  formatDefaultBuildName,
  formatItemSetTitle,
  formatSkillGroupLabel,
  formatSkillSetTitle,
  formatTreeSpecPoints,
  formatTreeSpecTitle,
} from './buildDisplayLabels';

describe('buildDisplayLabels — display-only default name formatters', () => {
  it.each([
    ['en', 'Default'], ['zh-CN', '默认'], ['zh-TW', '預設'],
  ] as const)('cleans game markup and handles malformed set and tree titles in %s', (locale, fallback) => {
    for (const format of [formatTreeSpecTitle, formatItemSetTitle, formatSkillSetTitle]) {
      expect(format(' [Key|效果] / [Other|Life] [Boss] ', locale)).toBe('效果 / Life [Boss]');
      expect(format('[Key|Default]', locale)).toBe(fallback);
      for (const invalid of [null, 7, {}, ['text']]) {
        expect(format(invalid as unknown as string, locale)).toBe(fallback);
      }
    }
  });

  it('formats tree spec titles across en / zh-CN / zh-TW and preserves custom titles', () => {
    expect(formatTreeSpecTitle('Default', 'en')).toBe('Default');
    expect(formatTreeSpecTitle('Default', 'zh-CN')).toBe('默认');
    expect(formatTreeSpecTitle('Default', 'zh-TW')).toBe('預設');
    expect(formatTreeSpecTitle('default', 'zh-CN')).toBe('默认');
    expect(formatTreeSpecTitle('', 'zh-CN')).toBe('默认');
    expect(formatTreeSpecTitle(undefined, 'zh-TW')).toBe('預設');

    expect(formatTreeSpecTitle('Spec 2', 'en')).toBe('Spec 2');
    expect(formatTreeSpecTitle('Spec 2', 'zh-CN')).toBe('方案 2');
    expect(formatTreeSpecTitle('Spec 2', 'zh-TW')).toBe('方案 2');
    expect(formatTreeSpecTitle('spec 12', 'zh-CN')).toBe('方案 12');

    expect(formatTreeSpecTitle('Endgame Crit', 'zh-CN')).toBe('Endgame Crit');
    expect(formatTreeSpecTitle('终局暴击盘', 'en')).toBe('终局暴击盘');
  });

  it('formats tree spec point suffixes cleanly per locale', () => {
    expect(formatTreeSpecPoints(112, 'en')).toBe('112p');
    expect(formatTreeSpecPoints(112, 'zh-CN')).toBe('112点');
    expect(formatTreeSpecPoints(112, 'zh-TW')).toBe('112點');
    expect(formatTreeSpecPoints(0, 'zh-CN')).toBe('0点');
  });

  it('formats item set titles across en / zh-CN / zh-TW and preserves custom titles', () => {
    for (const raw of ['', undefined, 'Default', 'Default Set', 'default set']) {
      expect(formatItemSetTitle(raw, 'en')).toBe('Default');
      expect(formatItemSetTitle(raw, 'zh-CN')).toBe('默认');
      expect(formatItemSetTitle(raw, 'zh-TW')).toBe('預設');
    }

    expect(formatItemSetTitle('Set 2', 'en')).toBe('Item Set 2');
    expect(formatItemSetTitle('Set 2', 'zh-CN')).toBe('配装方案 2');
    expect(formatItemSetTitle('Set 2', 'zh-TW')).toBe('配裝方案 2');
    expect(formatItemSetTitle('Item Set 3', 'en')).toBe('Item Set 3');
    expect(formatItemSetTitle('Item Set 3', 'zh-CN')).toBe('配装方案 3');
    expect(formatItemSetTitle('Item Set 3', 'zh-TW')).toBe('配裝方案 3');

    expect(formatItemSetTitle('Uber Boss Gear', 'zh-CN')).toBe('Uber Boss Gear');
    expect(formatItemSetTitle('开荒过渡装', 'en')).toBe('开荒过渡装');
  });

  it('formats skill set titles across en / zh-CN / zh-TW and preserves custom titles', () => {
    for (const raw of ['', undefined, 'Default', 'default']) {
      expect(formatSkillSetTitle(raw, 'en')).toBe('Default');
      expect(formatSkillSetTitle(raw, 'zh-CN')).toBe('默认');
      expect(formatSkillSetTitle(raw, 'zh-TW')).toBe('預設');
    }

    expect(formatSkillSetTitle('Set 2', 'en')).toBe('Skill Set 2');
    expect(formatSkillSetTitle('Set 2', 'zh-CN')).toBe('技能方案 2');
    expect(formatSkillSetTitle('Set 2', 'zh-TW')).toBe('技能方案 2');
    expect(formatSkillSetTitle('Skill Set 4', 'en')).toBe('Skill Set 4');
    expect(formatSkillSetTitle('Skill Set 4', 'zh-CN')).toBe('技能方案 4');
    expect(formatSkillSetTitle('Skill Set 4', 'zh-TW')).toBe('技能方案 4');

    expect(formatSkillSetTitle('Mapping Setup', 'zh-CN')).toBe('Mapping Setup');
  });

  it('formats default skill group labels across en / zh-CN / zh-TW and preserves custom labels', () => {
    expect(formatSkillGroupLabel('', 1, 'en')).toBe('Skill Group 1');
    expect(formatSkillGroupLabel('', 1, 'zh-CN')).toBe('技能组 1');
    expect(formatSkillGroupLabel('', 1, 'zh-TW')).toBe('技能組 1');
    expect(formatSkillGroupLabel(undefined, 3, 'zh-CN')).toBe('技能组 3');

    expect(formatSkillGroupLabel('Skill Group 2', 1, 'en')).toBe('Skill Group 2');
    expect(formatSkillGroupLabel('Skill Group 2', 1, 'zh-CN')).toBe('技能组 2');
    expect(formatSkillGroupLabel('Skill Group 2', 1, 'zh-TW')).toBe('技能組 2');

    expect(formatSkillGroupLabel('Main Skill', 1, 'en')).toBe('Main Skill');
    expect(formatSkillGroupLabel('Main Skill', 1, 'zh-CN')).toBe('主技能');
    expect(formatSkillGroupLabel('Main Skill', 1, 'zh-TW')).toBe('主技能');

    expect(formatSkillGroupLabel('Auras', 2, 'en')).toBe('Auras');
    expect(formatSkillGroupLabel('Auras', 2, 'zh-CN')).toBe('光环');
    expect(formatSkillGroupLabel('Auras', 2, 'zh-TW')).toBe('光環');

    expect(formatSkillGroupLabel('Spirit Buffs', 3, 'en')).toBe('Spirit Buffs');
    expect(formatSkillGroupLabel('Spirit Buffs', 3, 'zh-CN')).toBe('精魂增益');
    expect(formatSkillGroupLabel('Spirit Buffs', 3, 'zh-TW')).toBe('精魂增益');

    expect(formatSkillGroupLabel('电球主技能', 1, 'en')).toBe('电球主技能');
    expect(formatSkillGroupLabel('Boss Burst', 1, 'zh-CN')).toBe('Boss Burst');
    const craterGroup = {
      slot: 'Weapon 1 Swap' as const,
      gems: [{ instanceId: 'g1', gemId: 'TriggeredCraterFromEnduranceChargePlayer', skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer', level: 18, quality: 0, enabled: true }],
    };
    const boneGroup = {
      slot: 'Weapon 1 Swap' as const,
      gems: [{ instanceId: 'g1', gemId: 'TriggeredBoneShrapnelOnPinPlayer', skillIdAttr: 'TriggeredBoneShrapnelOnPinPlayer', level: 18, quality: 0, enabled: true }],
    };
    expect(formatSkillGroupLabel('Weapon 1 Swap (Crater)', 1, 'en', { game: 'poe2', group: craterGroup })).toBe('Weapon 1 Swap (Crater)');
    expect(formatSkillGroupLabel('Weapon 1 Swap (Crater)', 1, 'zh-CN', { game: 'poe2', group: craterGroup })).toContain('(陨坑)');
    expect(formatSkillGroupLabel('Weapon 1 Swap (Crater)', 1, 'zh-CN', { game: 'poe2', group: craterGroup })).not.toContain('Weapon 1 Swap');
    expect(formatSkillGroupLabel('Weapon 1 Swap (Bone Shrapnel Explosion)', 1, 'zh-TW', { game: 'poe2', group: boneGroup })).toContain('(骨片爆炸)');
    expect(formatSkillGroupLabel('Spark', 1, 'zh-CN', { game: 'poe2', group: craterGroup })).toBe('Spark');
    expect(formatSkillGroupLabel('Weapon 1 Swap (Spark)', 1, 'zh-CN', { game: 'poe2', group: craterGroup })).toBe('Weapon 1 Swap (Spark)');
    expect(formatSkillGroupLabel('Weapon 1 Swap (Custom User Label)', 1, 'zh-CN', { game: 'poe2', group: craterGroup })).toBe('Weapon 1 Swap (Custom User Label)');
  });

  it('formats default English build names for PoE 1 & PoE 2 while preserving custom player names', () => {
    // English locale preserves name or falls back to classId / 'Build'
    expect(formatDefaultBuildName('Shadow', 'Shadow', 'poe2', 'en')).toBe('Shadow');
    expect(formatDefaultBuildName('', 'Witch', 'poe1', 'en')).toBe('Witch');
    expect(formatDefaultBuildName('', '', 'poe1', 'en')).toBe('Build');
    expect(formatDefaultBuildName('', '', 'poe1', 'zh-CN')).toBe('构筑');
    expect(formatDefaultBuildName('', '', 'poe1', 'zh-TW')).toBe('流派');
    expect(formatDefaultBuildName('', 'MissingClass', 'poe1', 'en')).toBe('Unknown Class');
    expect(formatDefaultBuildName('', 'MissingClass', 'poe1', 'zh-CN')).toBe('未知职业');
    expect(formatDefaultBuildName('', 'MissingClass', 'poe1', 'zh-TW')).toBe('未知職業');

    // Exact class names differ between PoE 1 and PoE 2
    expect(formatDefaultBuildName('Shadow', 'Shadow', 'poe2', 'zh-CN')).toBe('暗影');
    expect(formatDefaultBuildName('Shadow', 'Shadow', 'poe1', 'zh-CN')).toBe('暗影刺客');
    expect(formatDefaultBuildName('Sorceress', 'Sorceress', 'poe2', 'zh-CN')).toBe('魔巫');

    // Ascendancy names
    expect(formatDefaultBuildName('Stormweaver', 'Sorceress', 'poe2', 'zh-CN')).toBe('风暴编织者');
    expect(formatDefaultBuildName('Stormweaver', 'Sorceress', 'poe2', 'zh-TW')).toBe('風暴編織者');
    expect(formatDefaultBuildName('Elementalist', 'Witch', 'poe1', 'zh-CN')).toBe('元素使');

    // Class / ascendancy with (Lv.N)
    expect(formatDefaultBuildName('Shadow (Lv.95)', 'Shadow', 'poe2', 'zh-CN')).toBe('暗影 (Lv.95)');
    expect(formatDefaultBuildName('Shadow (Lv.95)', 'Shadow', 'poe1', 'zh-CN')).toBe('暗影刺客 (Lv.95)');
    expect(formatDefaultBuildName('Stormweaver (Lv.92)', 'Sorceress', 'poe2', 'zh-CN')).toBe('风暴编织者 (Lv.92)');

    // New build defaults
    expect(formatDefaultBuildName('New PoE 1 Build', 'Witch', 'poe1', 'zh-CN')).toBe('新建 PoE 1 构筑');
    expect(formatDefaultBuildName('New PoE 1 Build', 'Witch', 'poe1', 'zh-TW')).toBe('新建 PoE 1 流派');
    expect(formatDefaultBuildName('New PoE 2 Build', 'Sorceress', 'poe2', 'zh-CN')).toBe('新建 PoE 2 构筑');
    expect(formatDefaultBuildName('New PoE 2 Build', 'Sorceress', 'poe2', 'zh-TW')).toBe('新建 PoE 2 流派');

    // Custom player names MUST remain untouched
    expect(formatDefaultBuildName('云吞机S6', 'Shadow', 'poe2', 'zh-CN')).toBe('云吞机S6');
    expect(formatDefaultBuildName('xXSlayerXx', 'Duelist', 'poe1', 'zh-CN')).toBe('xXSlayerXx');
    expect(formatDefaultBuildName('xXSlayerXx (Lv.100)', 'Duelist', 'poe1', 'zh-TW')).toBe('xXSlayerXx (Lv.100)');
  });

  it('keeps canonical English PoB XML attributes intact on round-trip export', () => {
    const base = createEmptyBuild('poe2');
    const build: Build = {
      ...base,
      name: 'Shadow',
      classId: 'Shadow',
      tree: {
        ...base.tree,
        title: 'Default',
      },
      treeSpecs: [
        {
          ...base.tree,
          title: 'Default',
        },
      ],
      itemSets: [
        {
          id: '1',
          title: 'Default',
          equipped: { ...base.equipped },
        },
      ],
      activeItemSetIndex: 0,
      skills: [
        {
          id: 'sg-1',
          label: 'Skill Group 1',
          enabled: true,
          gems: [
            {
              instanceId: 'g-1',
              gemId: 'poe2_spark',
              nameSpec: 'Spark',
              level: 20,
              quality: 0,
              enabled: true,
            },
          ],
        },
      ],
      mainSkillGroupId: 'sg-1',
    };

    // Display-only formatting renders localized strings in zh-CN / zh-TW...
    expect(formatDefaultBuildName(build.name, build.classId, build.game, 'zh-CN')).toBe('暗影');
    expect(formatTreeSpecTitle(build.tree.title, 'zh-CN')).toBe('默认');
    expect(formatTreeSpecTitle(build.tree.title, 'zh-TW')).toBe('預設');
    expect(formatItemSetTitle(build.itemSets![0]!.title, 'zh-CN')).toBe('默认');
    expect(formatSkillGroupLabel(build.skills[0]!.label, 1, 'zh-CN')).toBe('技能组 1');

    // ...without mutating the Build or its exported PoB XML!
    const xml = buildToPobXml(build);
    expect(xml).toContain('title="Default"');
    expect(xml).toMatch(/<Spec\b[^>]*title="Default"/);
    expect(xml).toMatch(/<ItemSet\b[^>]*title="Default"/);
    expect(xml).toMatch(/<Skill\b[^>]*label="Skill Group 1"/);
    expect(xml).not.toContain('title="默认"');
    expect(xml).not.toContain('title="預設"');
    expect(xml).not.toContain('label="技能组 1"');

    // Round-trip back from XML retains canonical English titles
    const roundTripped = xmlToBuild(xml);
    expect(roundTripped.tree.title).toBe('Default');
    expect(roundTripped.itemSets?.[0]?.title).toBe('Default');
    expect(roundTripped.skills[0]?.label).toBe('Skill Group 1');
  });
});
