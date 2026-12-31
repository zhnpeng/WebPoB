import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import { createSamplePoe2Build, getGemsForGame, setRegisteredGems } from '@webpob/data';
import { ConfigTab } from '../components/ConfigTab';
import { GitHubStarButton } from '../components/GitHubStarButton';
import { SkillsTab } from '../components/SkillsTab';
import { SidebarStats } from '../components/SidebarStats';
import { calculateBuild } from '@webpob/calc';

const state = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: { offence: { fullDps: 0 } } as unknown as CalcOutput,
  calcReady: false,
  dataLoading: false,
  updateConfig: vi.fn(),
  transformBuild: vi.fn(),
  setBuildMeta: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/calc/diagnostics', async () => {
  const { analyzeBuildDiagnostics } = await import('@webpob/calc');
  return { analyzeBuildDiagnostics };
});

describe('combat and GitHub copy in all supported locales', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('shows the Spirit budget, overflow guidance and localized generic skill costs in %s', locale => {
    const original = getGemsForGame('poe2');
    const previousCalc = state.calc;
    const previousReady = state.calcReady;
    const previousLoading = state.dataLoading;
    setRegisteredGems('poe2', [...original, { ...original[0]!, id: 'poe2_ghostdance', category: 'active',
      name: { en: 'Ghost Dance', zh: '鬼魂之舞', zhTw: '鬼魂之舞' }, tags: ['Persistent'], spiritReservation: 30 }]);
    try {
      state.locale = locale;
      state.build = createSamplePoe2Build();
      state.build.ascendancyId = '';
      state.build.skills = [{ id: 'spirit', label: '', enabled: true, gems: [
        { instanceId: 'ghost', gemId: 'poe2_ghostdance', level: 20, quality: 0, enabled: true },
      ] }];
      state.calc = { offence: { fullDps: 0 }, defence: { spirit: 165, spiritReserved: 165, spiritUnreserved: -93,
        spiritReservations: [{ groupId: 'spirit', instanceId: 'ghost', gemId: 'poe2_ghostdance', skillName: { en: 'Ghost Dance', zh: '鬼魂之舞' },
          enabled: true, activeInWeaponSet: true, baseFlat: 30, count: 1, reserved: 93 }] } } as unknown as CalcOutput;
      const config = renderToStaticMarkup(createElement(ConfigTab));
      expect(config).toContain('258 / 165');
      expect(config).toContain(locale === 'en' ? 'Free -93' : '可用 -93');
      expect(config).toContain(locale === 'en' ? 'exceeds maximum Spirit' : locale === 'zh-CN' ? '超过上限' : '超過上限');
      if (locale === 'en') expect(config).toContain('Reserved Spirit (258) exceeds maximum Spirit (165) by 93');
      expect(config).toContain(locale === 'en' ? 'uncheck unused Spirit buffs below' : locale === 'zh-CN' ? '取消勾选实际未使用' : '取消勾選實際未使用');
      expect(config).toContain('style="width:100%"');
      expect(config).not.toContain('width:156');
      expect(config).toContain(locale === 'en' ? 'Ghost Dance' : '鬼魂之舞');
      if (locale !== 'en') expect(config).not.toContain('Ghost Dance');
      expect(config).toContain(locale === 'en' ? '93 Spirit' : '93 精魂');
      expect(renderToStaticMarkup(createElement(SkillsTab))).toContain(locale === 'en' ? '93 Spirit' : '93 精魂');
      const sidebarCalc = calculateBuild(state.build);
      state.calc = { ...sidebarCalc, defence: { ...sidebarCalc.defence, spirit: 165, spiritReserved: 165, spiritUnreserved: -93 } };
      state.calcReady = true;
      state.dataLoading = false;
      const sidebar = renderToStaticMarkup(createElement(SidebarStats));
      expect(sidebar).toContain(locale === 'en' ? 'Reserved 258 (156%)' : '保留 258 (156%)');
      expect(sidebar).not.toContain('width:156%');
      expect(sidebar).toContain('width:100%');
      state.build.skills[0]!.gems[0]!.enabled = false;
      expect(renderToStaticMarkup(createElement(ConfigTab))).toContain(locale === 'en' ? 'Off (30 Spirit)' : locale === 'zh-CN' ? '未开启 (30 精魂)' : '未開啟 (30 精魂)');
    } finally { setRegisteredGems('poe2', original); state.calc = previousCalc; state.calcReady = previousReady; state.dataLoading = previousLoading; }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('withholds stale sidebar values while pending or loading and restores settled values in %s', locale => {
    const previous = { ...state };
    try {
      state.locale = locale;
      state.build = createSamplePoe2Build();
      state.calc = calculateBuild(state.build);
      state.calc.defence.life = 987654321;
      for (const [calcReady, dataLoading] of [[false, false], [true, true], [false, true]]) {
        state.calcReady = calcReady!; state.dataLoading = dataLoading!;
        const pending = renderToStaticMarkup(createElement(SidebarStats));
        expect(pending).toContain('role="status"');
        expect(pending).not.toContain('987');
        expect(pending).not.toContain('Copy Stats');
      }
      state.calcReady = true; state.dataLoading = false;
      expect(renderToStaticMarkup(createElement(SidebarStats))).toContain('987,654,321');
      // On worker failure, sidebar still withholds stale stats inside role="status" and offers a trilingual retry action
      state.calcReady = false; state.dataLoading = false; (state as { calcError?: string | null }).calcError = 'Worker crashed';
      const failed = renderToStaticMarkup(createElement(SidebarStats));
      expect(failed).toContain('role="status"');
      expect(failed).toContain('data-testid="sidebar-retry-calc-btn"');
      expect(failed).not.toContain('987');
      expect(failed).toContain(locale === 'en' ? 'Retry Calculation' : locale === 'zh-CN' ? '重试计算' : '重試計算');
    } finally { Object.assign(state, previous); }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders real over-reserved Spirit diagnostics matching sidebar demanded Spirit in %s', locale => {
    const previousCalc = state.calc;
    const previousCalcReady = state.calcReady;
    try {
      state.locale = locale;
      state.build = createSamplePoe2Build();
      const baseCalc = calculateBuild(state.build);
      state.calcReady = true;
      state.calc = {
        ...baseCalc,
        defence: {
          ...baseCalc.defence,
          spirit: 220,
          spiritReserved: 220,
          spiritUnreserved: -96,
        },
      };
      const sidebar = renderToStaticMarkup(createElement(SidebarStats));
      expect(sidebar).toContain(locale === 'en' ? 'Reserved 316 (144%)' : '保留 316 (144%)');
      if (locale === 'en') {
        expect(sidebar).toContain('Reserved 316 Spirit out of 220 available');
        expect(sidebar).not.toContain('Reserved 220 Spirit out of 220 available');
        const m = sidebar.match(/Reserved\s+(\d+)\s+Spirit\s+out\s+of\s+(\d+)/i);
        expect(m).not.toBeNull();
        expect(Number(m![1])).toBe(316);
        expect(Number(m![2])).toBe(220);
        expect(Number(m![1])).toBeGreaterThan(Number(m![2]));
      } else {
        expect(sidebar).toContain('已保留精魂 316 超出上限 220');
        expect(sidebar).not.toContain('已保留精魂 220 超出上限 220');
        const m = sidebar.match(/已保留精魂\s+(\d+)\s+超[出過]上限\s+(\d+)/);
        expect(m).not.toBeNull();
        expect(Number(m![1])).toBe(316);
        expect(Number(m![2])).toBe(220);
        expect(Number(m![1])).toBeGreaterThan(Number(m![2]));
      }
    } finally {
      state.calc = previousCalc;
      state.calcReady = previousCalcReady;
    }
  });
  it.each([
    ['en', 'Spirit &amp; Charge Skill Mechanics', 'Trinity Active', 'Projectiles (Power Charges)', 'Skill Part'],
    ['zh-CN', '精魂与充能技能配置', '三位一体 / 三相生效', '闪电投射物 (吃暴击球)', '技能阶段'],
    ['zh-TW', '精魂與充能技能設定', '三相生效', '閃電投射物 (吃暴擊球)', '技能階段'],
  ] as const)('renders spirit skills and part selector in %s even for disabled imports', (locale, heading, trinity, projectiles, label) => {
    state.locale = locale;
    state.build = createSamplePoe2Build();
    state.build.skills = [{ id: 'spirit', label: '', enabled: false, gems:
      ['trinity', 'elementalconflux', 'fallingthunder', 'chargedstaff', 'chargeregulation', 'winddancer', 'scavengedplating', 'demonform']
        .map(key => ({ instanceId: key, gemId: `poe2_${key}`, level: 20, quality: 0, enabled: false, skillPart: 2 })) }];
    state.build.mainSkillGroupId = 'spirit';
    const config = renderToStaticMarkup(createElement(ConfigTab));
    expect(config).toContain(heading);
    expect(config).toContain(trinity);
    const terms = locale === 'en'
      ? ['Elemental Conflux Active', 'Charged Staff Active', 'Charge Regulation Active', 'Wind Dancer Active', 'Scavenged Plating Active', 'Demon Form Active', 'Resonance', 'Lightning Conflux', 'Cold Conflux', 'Fire Conflux']
      : locale === 'zh-CN'
        ? ['元素汇流生效', '充能杖生效', '能量球调节生效', '风舞者生效', '装甲回收生效', '走火入魔生效', '共鸣总值', '满额雷伤', '满额冰伤', '满额火伤']
        : ['元素匯流生效', '充能長杖生效', '能量球調節生效', '風舞者生效', '裝甲回收生效', '走火入魔生效', '共鳴總值', '滿額電傷', '滿額冰傷', '滿額火傷'];
    for (const term of terms) expect(config).toContain(term);
    expect(config).toContain('max="300"');
    expect(config).toContain('max="6"');
    expect(config).toContain('max="12"');
    expect(config).toContain('id="config-demonFormStacks"');
    expect(config).not.toContain('id="config-demonFormStacks" max="99"');
    const original = getGemsForGame('poe2');
    setRegisteredGems('poe2', [...original, { ...original[0]!, id: 'poe2_fallingthunder', category: 'active',
      name: { en: 'Falling Thunder', zh: '霹雳闪' }, parts: [{ index: 1, name: 'Melee' }, { index: 2, name: 'Projectiles' }] }]);
    const skills = renderToStaticMarkup(createElement(SkillsTab));
    setRegisteredGems('poe2', original);
    expect(skills).toContain(projectiles);
    expect(skills).toContain(`aria-label="${label}"`);
    expect(skills).toContain('value="2" selected=""');
    state.build.game = 'poe1';
    expect(renderToStaticMarkup(createElement(ConfigTab))).not.toContain(heading);
    const poe1Gems = getGemsForGame('poe1');
    setRegisteredGems('poe1', [...poe1Gems, { ...poe1Gems[0]!, id: 'test_parts', category: 'active',
      parts: [{ index: 1, name: 'Blood Stance' }, { index: 2, name: 'Sand Stance' }] }]);
    state.build.skills[0]!.gems = [{ instanceId: 'parts', gemId: 'test_parts', level: 20, quality: 0, enabled: true }];
    const poe1Skills = renderToStaticMarkup(createElement(SkillsTab));
    setRegisteredGems('poe1', poe1Gems);
    expect(poe1Skills).toContain(locale === 'en' ? 'Blood Stance' : locale === 'zh-CN' ? '血姿态' : '血姿態');
    expect(poe1Skills).toContain(locale === 'en' ? 'Sand Stance' : locale === 'zh-CN' ? '沙姿态' : '沙姿態');
  });
  it.each([
    ['en', ['Martial Artist Combat Mechanics', 'Hollow Form:', 'Hollow Focus &amp; Resonance:', 'Stun Threshold'], 'Star WebPoB on GitHub'],
    ['zh-CN', ['武圣实战机制', '虚空魅影', '虚空钟灵 / 虚空和鸣', '山之教诲', '眩晕门槛'], '在 GitHub 上 Star 支持开源'],
    ['zh-TW', ['武聖實戰機制', '空無型態', '空無專注 / 空無共鳴', '山之教誨', '暴擊球', '暈眩門檻', '迴旋擊'], '在 GitHub 上 Star 支持開源'],
  ] as const)('renders official %s terminology and localized Star text', (locale, terms, starText) => {
    state.locale = locale;
    state.build = createSamplePoe2Build();
    state.build.ascendancyId = 'Martial Artist';
    const html = renderToStaticMarkup(createElement(ConfigTab));
    for (const term of terms) expect(html).toContain(term);
    const star = renderToStaticMarkup(createElement(GitHubStarButton, { locale, variant: 'mobile' }));
    expect(star).toContain(starText);
    state.build.skills[0]!.gems[0]!.stageCount = 5;
    const skills = renderToStaticMarkup(createElement(SkillsTab));
    expect(skills).toContain(locale === 'en' ? 'Hits' : locale === 'zh-CN' ? '段数' : '段數');
    expect(skills).toContain(locale === 'en' ? 'Hits per attack / channel stages' :
      locale === 'zh-CN' ? '单次施放命中段数' : '單次施放命中段數');
    if (locale === 'zh-TW') expect(skills).toContain('迴旋擊');
    if (locale === 'zh-TW') {
      expect(html).not.toContain('虛空魅影');
      expect(html).not.toContain('虛空鐘靈');
      expect(star).toContain('前往 GitHub 為 WebPoB 點亮 Star');
    }
  });

  it.each([
    ['en', ['Requires Way of the Mountain', 'Requires Hollow Form skill', 'Requires Hollow Focus / Resonance']],
    ['zh-CN', ['需先点出升华【高山之道】', '需启用技能【虚空魅影】', '需启用【虚空钟灵 / 虚空和鸣】']],
    ['zh-TW', ['需先點出昇華【高山之道】', '需啟用技能【空無型態】', '需啟用【空無專注 / 空無共鳴】']],
  ] as const)('gates all three checkboxes and explains prerequisites in %s', (locale, badges) => {
    state.locale = locale;
    state.build = createSamplePoe2Build();
    state.build.ascendancyId = 'Martial Artist';
    state.build.tree.allocatedNodeIds = [];
    state.build.tree.weaponSet1NodeIds = [];
    state.build.tree.weaponSet2NodeIds = [];
    state.build.items = {};
    state.build.equipped = {};
    state.build.config.customMods = '';
    state.build.skills = [];
    state.build.config.haveMountainsTeachings = true;
    state.build.config.hollowFormChannelDps = true;
    state.build.config.hollowBellsTriggerDps = true;
    const section = () => renderToStaticMarkup(createElement(ConfigTab)).match(/<section\b[\s\S]*?<\/section>/)![0];
    const disabled = section();
    for (const badge of badges) expect(disabled).toContain(badge);
    const inputs = disabled.match(/<input\b[^>]*>/g)!;
    expect(inputs).toHaveLength(3);
    for (const input of inputs) {
      expect(input).toContain('disabled=""');
      expect(input).not.toContain('checked=""');
    }
    expect(disabled.match(/opacity-60 cursor-not-allowed/g)).toHaveLength(3);
    expect(disabled.match(/flex-wrap/g)).toHaveLength(3);
    state.build.tree.allocatedNodeIds = [51546];
    state.build.skills = [{ id: 'test', label: '', slot: 'Body Armour', enabled: true, gems:
      ['poe2_hollowform', 'poe2_hollowfocus'].map(gemId => ({ instanceId: gemId, gemId, level: 1, quality: 0, enabled: true })) }];
    const ready = section();
    for (const badge of badges) expect(ready).not.toContain(badge);
    for (const input of ready.match(/<input\b[^>]*>/g)!) {
      expect(input).not.toContain('disabled=""');
      expect(input).toContain('checked=""');
    }
    state.build.config.haveMountainsTeachings = false;
    state.build.config.hollowFormChannelDps = false;
    state.build.config.hollowBellsTriggerDps = false;
    expect(section()).not.toContain('checked=""');
  });
});
