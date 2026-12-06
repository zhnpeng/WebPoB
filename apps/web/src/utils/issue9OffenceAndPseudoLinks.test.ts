import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, Item } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild, resolveSkillGroupPseudoLinks } from '@webpob/calc';
import { localizeStatLine } from '@webpob/i18n';
import { CalcsTab } from '../components/CalcsTab';
import { ConfigTab } from '../components/ConfigTab';
import { SidebarStats } from '../components/SidebarStats';
import { SkillsTab } from '../components/SkillsTab';
import { localizeBreakdownSource } from './breakdownSourceLabel';
import { localizeSkillPartLabel } from './combatControls';
import { getGemById } from '@webpob/data';
import type { CalcOutput, Locale } from '@webpob/core';

const mockStore = vi.hoisted(() => ({
  locale: 'zh-CN' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  treeRevision: 0,
  setMainSkillGroup: vi.fn(),
  setActiveTab: vi.fn(),
  toggleFlaskActive: vi.fn(),
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
  addSkillGroup: vi.fn(),
  removeSkillGroup: vi.fn(),
  toggleSkillGroup: vi.fn(),
  updateSkillGroup: vi.fn(),
  removeGemFromGroup: vi.fn(),
  updateGem: vi.fn(),
  switchSkillSet: vi.fn(),
  addSkillSet: vi.fn(),
  deleteSkillSet: vi.fn(),
  autoPickBestDpsSkill: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => mockStore }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

beforeAll(() => {
  const dataDir = fileURLToPath(new URL('../../public/data', import.meta.url));
  registerTreeData(
    hydrateCompactTree(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload,
    ),
  );
  registerGemsData(
    'poe1',
    JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
  );
  registerBaseItems(
    JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-bases.json'), 'utf8')) as CompactBaseItemsPayload,
  );
});

function createSyntheticTornadoShotGlovesBuild(): Build {
  const base = createEmptyBuild('poe1');
  const bow: Item = {
    id: 'item_bow',
    name: 'Gale Spine',
    baseName: 'Spine Bow',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 20,
    implicits: [],
    explicits: [
      '200% increased Physical Damage',
      'Adds 30 to 60 Physical Damage',
      '25% increased Critical Strike Chance',
      'Bow Attacks fire 2 additional Arrows',
      '+230 to Accuracy Rating',
    ],
  };
  const quiver: Item = {
    id: 'item_quiver',
    name: 'Arrow Feather',
    baseName: 'Sharktooth Arrow Quiver',
    rarity: 'RARE',
    slotType: 'Weapon 2',
    quality: 0,
    implicits: ['Bow Attacks fire an additional Arrow'],
    explicits: ['Bow Attacks fire an additional Arrow'],
  };
  const helmet: Item = {
    id: 'item_helm',
    name: 'Gale Crown',
    baseName: 'Hubris Circlet',
    rarity: 'RARE',
    slotType: 'Helmet',
    quality: 20,
    implicits: ['Tornado Shot fires 2 additional secondary Projectiles'],
    explicits: [],
  };
  const gloves: Item = {
    id: 'item_gloves',
    name: 'Tempest Grip',
    baseName: 'Gripped Gloves',
    rarity: 'RARE',
    slotType: 'Gloves',
    quality: 20,
    implicits: ['Tornado Shot fires an additional secondary Projectile'],
    explicits: [
      'Socketed Gems are Supported by Level 25 Faster Attacks Support',
      'Socketed Gems are Supported by Level 25 Slower Projectiles Support',
      'Socketed Gems are Supported by Level 25 Faster Projectiles Support',
      'Socketed Attacks have +90% to Critical Strike Multiplier',
      'Socketed Gems have 16% more Attack and Cast Speed',
    ],
  };

  return {
    ...base,
    level: 100,
    classId: 'Ranger',
    ascendancyId: 'Deadeye',
    items: {
      item_bow: bow,
      item_quiver: quiver,
      item_helm: helmet,
      item_gloves: gloves,
    },
    equipped: {
      'Weapon 1': 'item_bow',
      'Weapon 2': 'item_quiver',
      Helmet: 'item_helm',
      Gloves: 'item_gloves',
    },
    skills: [
      {
        id: 'sg_gloves',
        label: 'Gloves Tornado Shot',
        slot: 'Gloves',
        enabled: true,
        gems: [
          {
            instanceId: 'gem_ts',
            gemId: 'poe1_tornadoshot',
            level: 20,
            quality: 20,
            enabled: true,
          },
        ],
      },
    ],
    mainSkillGroupId: 'sg_gloves',
    config: {
      ...base.config,
      enemyIsBoss: 'None',
      enemyLevel: 84,
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 61989,
      enemyEvasion: 10143,
      customMods: [
        '+2% to Critical Strike Chance',
        '1200% increased Critical Strike Chance',
        '20% chance to deal Double Damage',
      ].join('\n'),
    },
  };
}

describe('Issue #9 Offence Telemetry, Gloves Pseudo-Links, Projectiles & Enemy Defences UI', () => {
  it('localizes Tornado Shot secondary projectile lines and breakdown provenance cleanly across zh-CN / zh-TW / en', () => {
    expect(
      localizeStatLine('Tornado Shot fires 2 additional secondary Projectiles', 'zh-CN'),
    ).toBe('龙卷射击额外发射 2 支次级投射物');
    expect(
      localizeStatLine('Tornado Shot fires an additional secondary Projectile', 'zh-CN'),
    ).toBe('龙卷射击额外发射 1 支次级投射物');
    expect(
      localizeStatLine('Tornado Shot fires 2 additional secondary Projectiles', 'zh-TW'),
    ).toBe('龍捲射擊額外發射 2 支次級投射物');
    expect(
      localizeStatLine('Tornado Shot fires an additional secondary Projectile', 'zh-TW'),
    ).toBe('龍捲射擊額外發射 1 支次級投射物');

    expect(
      localizeBreakdownSource('Support: Slower Projectiles (Gloves Lv.25)', 'zh-CN', 'poe1'),
    ).toBe('装备自带辅助 (手套 Lv.25): 投射物减速(辅)');
    expect(
      localizeBreakdownSource('Support: Faster Attacks', 'zh-CN', 'poe1'),
    ).toBe('辅助宝石: 快速攻击（辅）');
    expect(
      localizeBreakdownSource('Support: Faster Attacks (Lv.20)', 'zh-CN', 'poe1'),
    ).toBe('辅助宝石: 快速攻击（辅） (Lv.20)');
    expect(
      localizeBreakdownSource('Support: Slower Projectiles (Lv.25)', 'zh-TW', 'poe1'),
    ).toContain('Lv.25');
    expect(
      localizeBreakdownSource('Support: Slower Projectiles (Lv.25)', 'zh-TW', 'poe1'),
    ).not.toContain('Slower Projectiles');
    expect(
      localizeBreakdownSource('Skill: Tornado Shot (Quality)', 'zh-CN', 'poe1'),
    ).toBe('主动技能: 龙卷射击（品质）');
    expect(
      localizeBreakdownSource('Hit Confirmation (91% Hit Chance)', 'zh-CN'),
    ).toBe('命中检定（命中率 91%）');
    expect(
      localizeBreakdownSource('Hit Confirmation (91% Hit Chance)', 'zh-TW'),
    ).toBe('命中檢定（命中率 91%）');
    expect(
      localizeBreakdownSource('Skill Base Projectile', 'en'),
    ).toBe('Skill Base Projectile');

    // Damage type suffixes, Enemy suffixes, Socketed/Anoint/Ascendancy/Class/Config/Pantheon prefixes, debuffs & PoE 2 markup
    expect(localizeBreakdownSource('Item (Weapon 1): Gale Spine [Cold]', 'zh-CN')).toBe(
      '装备 (主手武器): Gale Spine [冰霜]',
    );
    expect(localizeBreakdownSource('Item (Weapon 1): Gale Spine [Cold]', 'zh-TW')).toBe(
      '裝備 (主手武器): Gale Spine [冰冷]',
    );
    expect(localizeBreakdownSource('Cold Exposure (Enemy Res)', 'zh-CN')).toBe('冰霜曝露（敌人抗性）');
    expect(localizeBreakdownSource('Intimidated (Enemy)', 'zh-CN')).toBe('威吓（敌人）');
    expect(localizeBreakdownSource('Shock (Enemy)', 'zh-TW')).toBe('感電（敵人）');
    expect(localizeBreakdownSource('Socketed (Gloves): Tempest Grip', 'zh-CN')).toBe(
      '插槽装备 (手套): Tempest Grip',
    );
    expect(localizeBreakdownSource('Anoint: Charisma', 'zh-CN')).toBe('涂油: Charisma');
    expect(localizeBreakdownSource('Ascendancy: Deadeye', 'zh-TW')).toBe('昇華: Deadeye');
    expect(localizeBreakdownSource('Class: Ranger', 'zh-CN')).toBe('职业: Ranger');
    expect(localizeBreakdownSource('Config: Shock', 'zh-CN')).toBe('配置: 感电');
    expect(localizeBreakdownSource('Pantheon: Soul of Solaris', 'zh-CN')).toBe('万神殿: Soul of Solaris');
    expect(localizeBreakdownSource('Tree: [Critical|暴击几率] Mastery [Physical]', 'zh-CN')).toBe(
      '天赋: 暴击几率 Mastery [物理]',
    );
    expect(localizeBreakdownSource('Tree: [Critical|Crit] Mastery', 'en')).toBe('Tree: Crit Mastery');

    // Tornado Shot skill part labels
    const tsDef = getGemById('poe1', 'poe1_tornadoshot')!;
    expect(localizeSkillPartLabel(tsDef, { index: 1, name: 'Single Projectile' }, 'zh-CN')).toBe('单支投射物');
    expect(localizeSkillPartLabel(tsDef, { index: 2, name: 'Combined Average Projectiles' }, 'zh-CN')).toBe('综合平均投射物');
    expect(localizeSkillPartLabel(tsDef, { index: 1, name: 'Single Projectile' }, 'zh-TW')).toBe('單支投射物');
    expect(localizeSkillPartLabel(tsDef, { index: 2, name: 'Combined Average Projectiles' }, 'en')).toBe('Combined Average Projectiles');
  });

  it('renders incompatible item-granted and Squire supports as inactive in SkillsTab', () => {
    const base = createSyntheticTornadoShotGlovesBuild();
    const buildWithBadSupport: Build = {
      ...base,
      items: {
        ...base.items,
        item_gloves: {
          ...base.items.item_gloves!,
          explicits: [
            'Socketed Gems are Supported by Level 20 Faster Casting Support',
            'Socketed Gems are Supported by Level 25 Slower Projectiles Support',
          ],
        },
      },
    };
    const calc = calculateBuild(buildWithBadSupport);
    mockStore.locale = 'zh-CN';
    mockStore.build = buildWithBadSupport;
    mockStore.calc = calc;
    mockStore.calcReady = true;

    const skillsHtml = renderToStaticMarkup(createElement(SkillsTab));
    expect(skillsHtml).toContain('data-applied="false"');
    expect(skillsHtml).toContain('不兼容当前技能');
    expect(skillsHtml).toContain('装备自带 +1 辅助');

    // Group with no active gem shows `无已启用主动技能` and does not display an active item-support count badge
    const buildNoActive: Build = {
      ...base,
      skills: [{ ...base.skills[0]!, gems: [] }],
    };
    mockStore.build = buildNoActive;
    mockStore.calc = calculateBuild(buildNoActive);
    const noActiveHtml = renderToStaticMarkup(createElement(SkillsTab));
    expect(noActiveHtml).toContain('data-applied="false"');
    expect(noActiveHtml).toContain('无已启用主动技能');
    expect(noActiveHtml).not.toContain('data-testid="skill-group-item-supports-badge"');
  });

  it('resolves all 3 Gloves built-in supports + 2 socketed bonuses via shared calc helper', () => {
    const build = createSyntheticTornadoShotGlovesBuild();
    const report = resolveSkillGroupPseudoLinks(build, build.skills[0]!);
    expect(report.supports).toHaveLength(3);
    expect(report.supports.every((s) => s.applied && s.level === 25)).toBe(true);
    expect(report.socketedBonusLines).toEqual([
      'Socketed Attacks have +90% to Critical Strike Multiplier',
      'Socketed Gems have 16% more Attack and Cast Speed',
    ]);
  });

  it('renders SidebarStats, SkillsTab, CalcsTab, and ConfigTab with trilingual parity and zero raw leaks', () => {
    const build = createSyntheticTornadoShotGlovesBuild();
    const calc = calculateBuild(build);

    for (const locale of ['zh-CN', 'zh-TW', 'en'] as const) {
      mockStore.locale = locale;
      mockStore.build = build;
      mockStore.calc = calc;
      mockStore.calcReady = true;

      const sidebarHtml = renderToStaticMarkup(createElement(SidebarStats));
      expect(sidebarHtml).toContain('data-testid="sidebar-crit-chance-row"');
      expect(sidebarHtml).toContain('data-testid="sidebar-hit-chance-row"');
      expect(sidebarHtml).toContain('data-testid="sidebar-projectiles-row"');
      expect(sidebarHtml).toContain('data-testid="sidebar-double-damage-row"');
      if (locale === 'zh-CN') {
        expect(sidebarHtml).toContain('面板 100%');
        expect(sidebarHtml).toContain('投射物数量');
        expect(sidebarHtml).toContain('+6 次级');
      } else if (locale === 'zh-TW') {
        expect(sidebarHtml).toContain('面板 100%');
        expect(sidebarHtml).toContain('投射物數量');
        expect(sidebarHtml).toContain('+6 次級');
      } else {
        expect(sidebarHtml).toContain('Sheet 100%');
        expect(sidebarHtml).toContain('Projectiles');
        expect(sidebarHtml).toContain('+6 sec');
      }

      const skillsHtml = renderToStaticMarkup(createElement(SkillsTab));
      expect(skillsHtml).toContain('data-testid="skill-group-item-supports-badge"');
      expect(skillsHtml).toContain('data-testid="skill-group-pseudo-links"');
      expect(skillsHtml).toContain('data-testid="item-granted-support-row"');
      expect(skillsHtml).toContain('data-testid="item-socketed-bonus-chip"');
      expect(skillsHtml).toContain('Lv.25');
      if (locale !== 'en') {
        expect(skillsHtml).not.toContain('Socketed Attacks have +90%');
        expect(skillsHtml).not.toContain('Socketed Gems have 16%');
        expect(skillsHtml).not.toContain('Gripped Gloves');
      }

      const calcsHtml = renderToStaticMarkup(createElement(CalcsTab));
      expect(calcsHtml).toContain('data-testid="calcs-offence-summary"');
      expect(calcsHtml).toContain('data-testid="calcs-projectile-card"');
      expect(calcsHtml).toContain('data-testid="calcs-item-supports-banner"');
      expect(calcsHtml).toContain('data-testid="breakdown-filter-offence"');
      expect(calcsHtml).toContain('data-testid="breakdown-row-offence"');
      expect(calcsHtml).not.toMatch(/NaN|undefined|\[[^\]|]+\|[^\]]+\]/);

      const configHtml = renderToStaticMarkup(createElement(ConfigTab));
      expect(configHtml).toContain('data-testid="config-enemy-evasion-input"');
      expect(configHtml).toContain('data-testid="enemy-defence-preset-mismatch"');
      expect(configHtml).toContain('data-testid="reset-enemy-defences-btn"');
    }
  });
});
