import { readFileSync } from 'node:fs';
import { registerGemsData } from '@webpob/data';
import { describe, expect, it } from 'vitest';
import type { Build, CalcOutput } from '@webpob/core';
import {
  buildCardViewModel,
  buildSummaryToMarkdown,
  fmtCompactMetric,
  formatTreeVersionLabel,
} from './exportBuildCard';

function makeMinimalBuild(overrides?: Partial<Build>): Build {
  return {
    id: 'test-card-build',
    name: 'Shadow Blade Tester',
    game: 'poe2',
    classId: 'Shadow',
    ascendancyId: 'Assassin',
    level: 92,
    activeWeaponSet: 1,
    tree: {
      title: 'Default',
      treeVersion: '1_0',
      allocatedNodeIds: [44683],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
      socketedJewels: {},
    },
    skills: [
      {
        id: 'sg1',
        label: 'Main',
        enabled: true,
        gems: [
          {
            instanceId: 'g1',
            gemId: 'poe2_lightningarrow',
            level: 20,
            quality: 20,
            enabled: true,
          },
          {
            instanceId: 'g2',
            gemId: 'poe2_martialtempo',
            level: 20,
            quality: 0,
            enabled: true,
          },
          {
            instanceId: 'g3',
            gemId: 'poe2_disabled_gem',
            level: 1,
            quality: 0,
            enabled: false,
          },
        ],
      },
    ],
    mainSkillGroupId: 'sg1',
    items: {
      u1: {
        id: 'u1',
        name: 'Temporalis',
        nameZh: '时流之物',
        nameZhTw: '時空之物',
        baseName: 'Silk Robe',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 20,
        implicits: [],
        explicits: [],
      },
      r1: {
        id: 'r1',
        name: 'Viper Fang',
        baseName: 'Glass Shank',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: [],
      },
    },
    equipped: {
      'Body Armour': 'u1',
      'Weapon 1': 'r1',
    },
    config: {
      enemyLevel: 82,
      enemyIsBoss: 'Pinnacle',
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 0,
      enemyEvasion: 0,
      usePowerCharges: false,
      powerCharges: 3,
      useFrenzyCharges: false,
      frenzyCharges: 3,
      useEnduranceCharges: false,
      enduranceCharges: 3,
      onslaught: false,
      enemyShocked: false,
      shockValue: 0,
      enemyChilled: false,
      customMods: '',
    },
    notes: '',
    ...overrides,
  };
}

function makeMinimalCalc(game: 'poe1' | 'poe2' = 'poe2'): CalcOutput {
  return {
    game,
    offence: {
      mainSkillName: { en: 'Lightning Arrow', zh: '闪电箭矢', zhTw: '閃電箭矢' },
      mainSkillGemInstanceId: 'g1',
      mainSkillLevel: 20,
      mainSkillQuality: 20,
      skillType: 'Attack',
      damageByType: {
        Physical: { min: 100, max: 200, average: 150 },
        Fire: { min: 0, max: 0, average: 0 },
        Cold: { min: 200, max: 300, average: 250 },
        Lightning: { min: 500, max: 700, average: 600 },
        Chaos: { min: 0, max: 0, average: 0 },
      },
      averageHit: 1000,
      speed: 4.5,
      critChance: 45.2,
      critMultiplier: 320,
      hitChance: 100,
      effectiveCritMultiplier: 2.0,
      hitDps: 450000,
      igniteDps: 0,
      bleedDps: 0,
      poisonDps: 35000,
      totalDps: 485000,
      manaCost: 24,
      manaPerSecond: 108,
    },
    defence: {
      str: 80,
      dex: 260,
      int: 120,
      life: 2400,
      lifeUnreserved: 2400,
      lifeRegen: 65,
      energyShield: 1850,
      esRegen: 0,
      mana: 720,
      manaUnreserved: 720,
      manaRegen: 42,
      spirit: 160,
      spiritReserved: 120,
      spiritUnreserved: 40,
      armour: 1200,
      physDamageReduction: 12,
      evasion: 18400,
      evadeChance: 74,
      blockChance: 0,
      spellBlockChance: 0,
      spellSuppressionChance: 0,
      fireResist: 75,
      fireResistOvercap: 15,
      fireMaxResist: 75,
      coldResist: 75,
      coldResistOvercap: 12,
      coldMaxResist: 75,
      lightningResist: 72,
      lightningResistOvercap: 0,
      lightningMaxResist: 75,
      chaosResist: 42,
      chaosResistOvercap: 0,
      chaosMaxResist: 75,
      movementSpeedPct: 35,
      effectiveHitPool: 46200,
      maxPhysHitTaken: 11200,
      maxEleHitTaken: 28400,
    },
    breakdowns: [],
    allocatedPoints: 98,
    weaponSet1Points: 12,
    weaponSet2Points: 12,
    warnings: [],
  };
}

describe('exportBuildCard', () => {
  it('formats dynamic tree versions without hardcoding PoE 2 0.5', () => {
    expect(formatTreeVersionLabel('1_0', 'poe2')).toBe('1.0');
    expect(formatTreeVersionLabel('0_5', 'poe2')).toBe('0.5');
    expect(formatTreeVersionLabel('3_30', 'poe1')).toBe('3.30');
    expect(formatTreeVersionLabel('3_28_alternate', 'poe1')).toBe('3.28 Alt');
  });

  it('formats compact numeric metrics cleanly', () => {
    expect(fmtCompactMetric(485000)).toBe('485.0K');
    expect(fmtCompactMetric(2_450_000)).toBe('2.45M');
    expect(fmtCompactMetric(12_400)).toBe('12,400');
  });

  it('builds a trilingual PoE 2 1.0 view model with damage shares, unique highlights, and enabled skill links', () => {
    const build = makeMinimalBuild();
    const calc = makeMinimalCalc('poe2');

    const vmZh = buildCardViewModel(build, calc, 'zh-CN');
    expect(vmZh.gameShortLabel).toBe('PoE 2 (v1.0)');
    expect(vmZh.gameFullLabel).toBe('流放之路 2 · v1.0');
    expect(vmZh.gameShortLabel).not.toContain('0.5');
    expect(vmZh.damageSegments.map((s) => [s.type, Math.round(s.share * 100)])).toEqual([
      ['Physical', 15],
      ['Cold', 25],
      ['Lightning', 60],
    ]);
    expect(vmZh.ailmentBadges).toEqual([{ label: '中毒', value: 35000, color: '#a3e635' }]);
    expect(vmZh.mainSkillGems).toHaveLength(2);
    expect(vmZh.highlightedItemsAreUniques).toBe(true);
    expect(vmZh.highlightedItems[0]?.name).toBe('时流之物');

    const vmTw = buildCardViewModel(build, calc, 'zh-TW');
    expect(vmTw.highlightedItems[0]?.name).toBe('時空之物');
    expect(vmTw.headlineLabel).toBe('主技能總 DPS');

    const vmEn = buildCardViewModel(build, calc, 'en');
    expect(vmEn.highlightedItems[0]?.name).toBe('Temporalis');
    expect(vmEn.headlineLabel).toBe('TOTAL DPS');
  });

  it('preserves historical 0.5 version in Markdown and supports PoE 1 3.30 cleanly', () => {
    const poe2V1Md = buildSummaryToMarkdown(
      makeMinimalBuild(),
      makeMinimalCalc('poe2'),
      'zh-CN',
      'https://webpob.pages.dev/#pob=abc',
    );
    expect(poe2V1Md).toContain('PoE 2 (v1.0)');
    expect(poe2V1Md).not.toContain('0.5');
    expect(poe2V1Md).toContain('主技能连法');
    expect(poe2V1Md).toContain('WebPoB 分享链接');
    expect(poe2V1Md).toContain('https://webpob.pages.dev/#pob=abc');

    const poe2LegacyMd = buildSummaryToMarkdown(
      makeMinimalBuild({
        tree: {
          title: 'Legacy',
          treeVersion: '0_5',
          allocatedNodeIds: [],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          masteryEffects: {},
        },
      }),
      makeMinimalCalc('poe2'),
      'en',
    );
    expect(poe2LegacyMd).toContain('PoE 2 (v0.5)');

    const poe1Md = buildSummaryToMarkdown(
      makeMinimalBuild({
        game: 'poe1',
        classId: 'Shadow',
        ascendancyId: 'Trickster',
        tree: {
          title: 'PoE1',
          treeVersion: '3_30',
          allocatedNodeIds: [],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          masteryEffects: {},
        },
      }),
      makeMinimalCalc('poe1'),
      'zh-TW',
    );
    expect(poe1Md).toContain('PoE 1 (v3.30)');
    expect(poe1Md).toContain('進攻指標');
    expect(poe1Md).toContain('防禦指標');
    expect(poe1Md).toContain('| 有效血池 |');
    expect(poe1Md).not.toContain('有效血池 (EHP)');
  });

  it('localizes Full DPS headline and Markdown labels cleanly across en / zh-CN / zh-TW', () => {
    const build = makeMinimalBuild();
    const calc = makeMinimalCalc('poe2');
    calc.offence.fullDps = 620_000;

    expect(buildCardViewModel(build, calc, 'en').headlineLabel).toBe('FULL DPS');
    expect(buildCardViewModel(build, calc, 'zh-CN').headlineLabel).toBe('全技能总 DPS');
    expect(buildCardViewModel(build, calc, 'zh-TW').headlineLabel).toBe('全技能總 DPS');

    const mdEn = buildSummaryToMarkdown(build, calc, 'en');
    const mdZh = buildSummaryToMarkdown(build, calc, 'zh-CN');
    const mdTw = buildSummaryToMarkdown(build, calc, 'zh-TW');

    expect(mdEn).toContain('| Full DPS |');
    expect(mdEn).toContain('| Effective HP |');
    expect(mdZh).toContain('| 全技能总 DPS |');
    expect(mdZh).toContain('| 有效血池 |');
    expect(mdZh).not.toContain('| Full DPS |');
    expect(mdZh).not.toContain('有效血池 (EHP)');
    expect(mdTw).toContain('| 全技能總 DPS |');
    expect(mdTw).toContain('| 有效血池 |');
    expect(mdTw).not.toContain('有效血池 (EHP)');
  });
});

it.each([
  ['en', 'Unknown Class', 'Unknown Support', 'PATH OF EXILE', 'Lightning'],
  ['zh-CN', '未知职业', '未知辅助宝石', '流放之路', '闪电'],
  ['zh-TW', '未知職業', '未知輔助寶石', '流亡黯道', '閃電'],
] as const)('keeps unknown class and gem identifiers out of %s card and Markdown', (locale, label, gem, title, lightning) => {
  const build = makeMinimalBuild({ classId: 'MissingClass', ascendancyId: 'MissingAsc' });
  const secondary = build.skills[0]!.gems[1]!;
  secondary.gemId = 'poe2_test_missing';
  secondary.nameSpec = secondary.skillIdAttr = 'SkillGemUnavailable';
  const calc = makeMinimalCalc();
  const vm = buildCardViewModel(build, calc, locale);
  expect(vm.classLabel).toBe(label);
  expect(vm.ascendancyLabel).toBe('');
  expect(vm.gameFullLabel).toContain(title);
  expect(vm.damageSegments.map(s => s.label)).toContain(lightning);
  if (locale === 'zh-TW') expect(vm.damageSegments.map(s => s.label)).toContain('冰冷');
  expect(vm.mainSkillGems[1]).toMatchObject({ name: gem, gemId: secondary.gemId });
  const md = buildSummaryToMarkdown(build, calc, locale);
  expect(md).toContain(gem);
  expect(md).not.toMatch(/MissingClass|MissingAsc|SkillGem|poe2_/);
  secondary.nameSpec = 'Imported Support';
  expect(buildCardViewModel(build, calc, locale).mainSkillGems[1]?.name).toBe('Imported');
});

describe('Technical gem names in build cards', () => {
  it.each([
    ['en', 'Unknown Support', 'Unknown Skill'],
    ['zh-CN', '未知辅助宝石', '未知技能'],
    ['zh-TW', '未知輔助寶石', '未知技能'],
  ] as const)('filters catalog, calculated and imported IDs while keeping icon keys in %s', (locale, support, skill) => {
    registerGemsData('poe1', JSON.parse(readFileSync(new URL('../../public/data/poe1-gems.json', import.meta.url), 'utf8')));
    const calc = makeMinimalCalc();
    const build = makeMinimalBuild({ game: 'poe1' });
    build.tree.treeVersion = '3_30';
    const [active, linked] = build.skills[0]!.gems;
    active!.gemId = 'poe1_fireball';
    linked!.gemId = 'poe1_supporttriggerfirespellonhit';
    const expectedTriggerSupport = locale === 'en' ? support : locale === 'zh-CN' ? '击中时触发火焰法术' : '擊中時觸發火焰法術';
    expect(buildCardViewModel(build, calc, locale).mainSkillGems[1]).toMatchObject({ name: expectedTriggerSupport, gemId: linked!.gemId });
    expect(buildSummaryToMarkdown(build, calc, locale)).toContain(' + ' + expectedTriggerSupport);
    expect(buildSummaryToMarkdown(build, calc, locale)).not.toContain('SupportTriggerFireSpellOnHit');
    linked!.nameSpec = 'Imported Support';
    expect(buildCardViewModel(build, calc, locale).mainSkillGems[1]?.name).toBe(
      locale === 'en' ? 'Imported' : expectedTriggerSupport,
    );

    const missing = makeMinimalBuild();
    const gem = missing.skills[0]!.gems[1]!;
    gem.gemId = 'poe2_missing';
    for (const id of ['SupportExampleUnavailable', 'SupportGemExample', 'Metadata/Example', 'Example_Unavailable']) {
      gem.nameSpec = gem.skillIdAttr = id;
      expect(buildCardViewModel(missing, calc, locale).mainSkillGems[1]).toMatchObject({ name: support, gemId: gem.gemId });
      expect(buildSummaryToMarkdown(missing, calc, locale)).toContain(' + ' + support);
      expect(buildSummaryToMarkdown(missing, calc, locale)).not.toContain(id);
    }
    missing.skills[0]!.gems[0]!.gemId = 'poe2_missing_active';
    calc.offence.mainSkillName = { en: 'SkillGemExample', zh: 'SkillGemExample' };
    expect(buildCardViewModel(missing, calc, locale).mainSkillName).toBe(skill);
    expect(buildSummaryToMarkdown(missing, calc, locale)).not.toContain('SkillGemExample');
  });
});
