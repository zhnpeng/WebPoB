import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, Locale } from '@webpob/core';
import { createSamplePoe2Build } from '@webpob/data';
import { ConfigTab } from '../components/ConfigTab';
import { GitHubStarButton } from '../components/GitHubStarButton';
import { SkillsTab } from '../components/SkillsTab';

const state = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: { offence: { fullDps: 0 } },
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));

describe('combat and GitHub copy in all supported locales', () => {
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
