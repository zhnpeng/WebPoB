import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import {
  createEmptyBuild,
  createSamplePoe2Build,
  getSampleBuild,
} from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { ConfigTab } from '../components/ConfigTab';
import { analyzeConfigRelevance, matchesConfigSearchQuery } from './configRelevance';

const mockStore = vi.hoisted(() => ({
  locale: 'zh-CN' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));

vi.mock('../store/useWebPobStore', () => ({
  useWebPobStore: () => mockStore,
}));

describe('configRelevance smart filter & trilingual search', () => {
  it('filters PoE 1 controls to relevant mechanics while hiding unrelated melee/ailment toggles', () => {
    const base = createEmptyBuild('poe1');
    const build: Build = {
      ...base,
      classId: 'Witch',
      ascendancyId: 'Elementalist',
      skills: [
        {
          id: 'main',
          label: 'Main',
          enabled: true,
          gems: [{ instanceId: 'arc1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      config: {
        ...base.config,
        usePowerCharges: false,
        powerCharges: 3,
        useFrenzyCharges: false,
        useEnduranceCharges: false,
        onslaught: false,
        enemyShocked: true,
        shockValue: 20,
        enemyIsBoss: 'Pinnacle',
        enemyFireResist: 50,
        enemyColdResist: 50,
        enemyLightningResist: 50,
        enemyChaosResist: 30,
        customMods: '',
        rawInputs: {},
      },
    };
    const calc = calculateBuild(build);
    const rel = analyzeConfigRelevance(build, calc, { relevantOnly: true });

    expect(rel.totalCount).toBeGreaterThan(35);
    expect(rel.relevantCount).toBeLessThan(rel.totalCount);
    expect(rel.visibleCount).toBe(rel.relevantCount);

    // Pure Lightning spell build -> Lightning resist, Lightning exposure, Shock, Enemy boss/level are relevant
    expect(rel.byId.enemyShocked?.relevant).toBe(true);
    expect(rel.byId.enemyLightningResist?.relevant).toBe(true);
    expect(rel.byId.enemyLightningExposure?.relevant).toBe(true);
    expect(rel.byId.enemyIsBoss?.relevant).toBe(true);
    expect(rel.byId.enemyLevel?.relevant).toBe(true);

    // Unrelated mechanics (Rage, Fortify, Withered, Fire/Cold/Chaos resist, Bleeding, Banner) stay hidden
    expect(rel.byId.rage?.relevant).toBe(false);
    expect(rel.byId.rage?.visible).toBe(false);
    expect(rel.byId.witheredStacks?.relevant).toBe(false);
    expect(rel.byId.enemyFireResist?.relevant).toBe(false);
    expect(rel.byId.enemyColdResist?.relevant).toBe(false);
    expect(rel.byId.enemyChaosResist?.relevant).toBe(false);
    expect(rel.byId.enemyBleeding?.relevant).toBe(false);
    expect(rel.byId.bannerPlanted?.relevant).toBe(false);

    // Show All reveals every PoE 1 control
    const all = analyzeConfigRelevance(build, calc, { relevantOnly: false });
    expect(all.visibleCount).toBe(all.totalCount);
    expect(all.byId.rage?.visible).toBe(true);
    expect(all.byId.witheredStacks?.visible).toBe(true);
  });

  it('always keeps non-default customized controls visible even on builds without that mechanic', () => {
    const base = createEmptyBuild('poe1');
    const build: Build = {
      ...base,
      bandit: 'Alira',
      config: {
        ...base.config,
        usePowerCharges: false,
        enemyShocked: false,
        shockValue: 0,
        enemyIsBoss: 'Guardian',
        enemyFireResist: 68, // manually customized away from 40% Guardian preset!
        enemyColdResist: 40,
        enemyLightningResist: 40,
        enemyChaosResist: 25,
        witheredStacks: 12,
        conditionLowLife: true,
        pantheonMajor: 'Solaris',
        rage: 25,
        rawInputs: {
          conditionEnemyFrozen: true,
          buffAdrenaline: true,
          enemyDistance: 45,
        },
      },
    };

    const rel = analyzeConfigRelevance(build, null, { relevantOnly: true });
    for (const id of [
      'bandit',
      'enemyFireResist',
      'witheredStacks',
      'conditionLowLife',
      'pantheonMajor',
      'rage',
      'enemyFrozen',
      'buffAdrenaline',
      'enemyDistance',
    ]) {
      expect(rel.byId[id]?.isCustomized, `${id} should be marked customized`).toBe(true);
      expect(rel.byId[id]?.relevant, `${id} should remain relevant`).toBe(true);
      expect(rel.byId[id]?.visible, `${id} should remain visible in Relevant Only`).toBe(true);
    }
    expect(rel.byId.enemyColdResist?.isCustomized).toBe(false);
  });

  it('classifies PoE 2 Spirit skill rows, Stormweaver mechanics, and Martial Artist controls cleanly', () => {
    const poe2Build = createSamplePoe2Build();
    const calc = calculateBuild(poe2Build);
    const rel = analyzeConfigRelevance(poe2Build, calc, { relevantOnly: true });

    expect(rel.sections.spirit.totalCount).toBeGreaterThan(0);
    expect(rel.sections.spirit.visible).toBe(true);
    expect(rel.byId.enemyShocked?.relevant).toBe(true);
    expect(rel.byId.enemyLightningResist?.relevant).toBe(true);
    // PoE 1-only controls must never appear on PoE 2
    expect(rel.byId.bandit).toBeUndefined();
    expect(rel.byId.pantheonMajor).toBeUndefined();
    expect(rel.byId.activeGuardSkill).toBeUndefined();
  });

  it('matches instant trilingual search queries across EN, zh-CN, and zh-TW', () => {
    const poe1Sample = getSampleBuild('poe1');
    const calc = calculateBuild(poe1Sample);

    for (const query of ['wither', '凋零', '枯萎']) {
      const res = analyzeConfigRelevance(poe1Sample, calc, {
        relevantOnly: false,
        searchQuery: query,
      });
      expect(res.byId.witheredStacks?.visible, `query "${query}" should match witheredStacks`).toBe(
        true,
      );
      expect(res.visibleCount).toBeLessThan(5);
    }

    for (const query of ['Power Charge', '暴击球', '暴擊球']) {
      const res = analyzeConfigRelevance(poe1Sample, calc, {
        relevantOnly: false,
        searchQuery: query,
      });
      expect(res.byId.powerCharges?.visible, `query "${query}" should match powerCharges`).toBe(true);
    }

    expect(matchesConfigSearchQuery(['Tailwind (+8% Action Speed)', '顺风', '順風'], '順風')).toBe(
      true,
    );
    expect(matchesConfigSearchQuery(['Tailwind (+8% Action Speed)', '顺风', '順風'], '顺风')).toBe(
      true,
    );
  });

  it.each([
    ['en', 'Relevant Only', 'Show All', 'Search config'],
    ['zh-CN', '仅显示相关', '显示全部', '搜索配置项'],
    ['zh-TW', '僅顯示相關', '顯示全部', '搜尋設定項'],
  ] as const)('renders sticky toolbar and localized badge in %s with zero Simplified leaks in zh-TW', (locale, relBtn, allBtn, placeholder) => {
    mockStore.locale = locale;
    mockStore.build = getSampleBuild('poe1');
    mockStore.calc = calculateBuild(mockStore.build);

    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain('data-testid="config-filter-toolbar"');
    expect(html).toContain('data-testid="config-relevant-toggle"');
    expect(html).toContain('data-testid="config-relevant-count"');
    expect(html).toContain('data-testid="config-search-input"');
    expect(html).toContain(relBtn);
    expect(html).toContain(allBtn);
    expect(html).toContain(placeholder);
    if (locale === 'zh-TW') {
      expect(html).not.toContain('仅显示');
      expect(html).not.toContain('搜索配置项');
    }
  });
});
