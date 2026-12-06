import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import {
  createEmptyBuild,
  createSamplePoe2Build,
  getSampleBuild,
  getTreeForGame,
} from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { ConfigTab } from '../components/ConfigTab';
import { analyzeConfigRelevance, matchesConfigSearchQuery } from './configRelevance';
import { getJewelTransparencyHint } from './jewelHints';
import { getGemDefaultMaxStages } from './combatControls';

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

  it('surfaces Sigil of Power 0-4 stage control in ConfigTab when Sigil of Power is socketed and hides when absent', () => {
    const basePoe2 = getSampleBuild('poe2');
    const withoutSigil = analyzeConfigRelevance(basePoe2, calculateBuild(basePoe2), { relevantOnly: true });
    expect(withoutSigil.byId.sigilOfPowerStages?.relevant).toBe(false);
    expect(withoutSigil.byId.sigilOfPowerStages?.visible).toBe(false);

    const withSigil: Build = {
      ...basePoe2,
      skills: [
        ...basePoe2.skills,
        {
          id: 'sg_sigil',
          label: 'Sigil of Power',
          enabled: true,
          weaponSets: [2],
          gems: [{ instanceId: 'g_sigil', gemId: 'poe2_sigilofpower', level: 18, quality: 0, enabled: true }],
        },
      ],
    };
    const calcWithSigil = calculateBuild(withSigil);
    const rel = analyzeConfigRelevance(withSigil, calcWithSigil, { relevantOnly: true });
    expect(rel.byId.sigilOfPowerStages?.relevant).toBe(true);
    expect(rel.byId.sigilOfPowerStages?.visible).toBe(true);

    mockStore.locale = 'zh-CN';
    mockStore.build = withSigil;
    mockStore.calc = calcWithSigil;
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain('data-testid="config-sigil-of-power-stages"');
    expect(html).toContain('威能法印层数');
    expect(html).toContain('data-testid="sigil-stage-btn-0"');
    expect(html).toContain('data-testid="sigil-stage-btn-4"');
  });

  it('produces trilingual jewel transparency hints for empty Megalomaniac and PoE 2 Heroic Tragedy, plus Flameblast default max stages', () => {
    const poe2Build = getSampleBuild('poe2');
    const tree = getTreeForGame('poe2');

    const emptyMegaHint = getJewelTransparencyHint(
      {
        id: 'j_mega',
        name: 'Megalomaniac',
        nameZh: '妄想症',
        baseName: 'Diamond',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [],
      },
      46882,
      poe2Build,
      tree,
      'zh-CN',
    );
    expect(emptyMegaHint?.tone).toBe('amber');
    expect(emptyMegaHint?.detailText).toContain('WeGame');

    const heroicHint = getJewelTransparencyHint(
      {
        id: 'j_heroic',
        name: 'Heroic Tragedy',
        nameZh: '英雄的悲歌',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['Remembrancing 5839 songworthy deeds by the line of Vorana'],
      },
      26196,
      poe2Build,
      tree,
      'zh-CN',
    );
    expect(heroicHint?.tone).toBe('sky');
    expect(heroicHint?.detailText).toContain('循环教义');
    expect(heroicHint?.detailText).toContain('服务端');
    expect(heroicHint?.detailText).not.toContain('手动覆写');

    expect(
      getGemDefaultMaxStages({
        id: 'poe2_flameblast',
        name: { en: 'Flameblast', zh: '烈焰爆破' },
        category: 'active',
        game: 'poe2',
        color: 'blue',
        tags: ['Spell', 'Fire', 'Channelling'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
        compiledMods: [
          {
            name: 'Multiplier:FlameblastMaxStages',
            type: 'BASE',
            value: 10,
            flags: 0,
            keywordFlags: 0,
          },
        ],
      }),
    ).toBe(10);

    // Self-Chill relevance: automatically visible under Relevant Only when Winterweave is equipped
    const poe1WithWw = getSampleBuild('poe1');
    const wwId = 'ring_winterweave';
    poe1WithWw.items[wwId] = {
      id: wwId,
      name: 'Winterweave',
      baseName: 'Coral Ring',
      rarity: 'UNIQUE',
      slotType: 'Ring 1',
      quality: 0,
      implicits: [],
      explicits: ['The Effect of Chill on you is reversed'],
    };
    poe1WithWw.equipped['Ring 1'] = wwId;
    const relWw = analyzeConfigRelevance(poe1WithWw, calculateBuild(poe1WithWw), {
      relevantOnly: true,
      searchQuery: '',
      spiritRows: [],
    });
    expect(relWw.byId.playerChilled?.visible).toBe(true);
    expect(relWw.byId.playerChilled?.relevant).toBe(true);

    // Generic `increased effect of chill on you` also triggers Self-Chill relevance
    const poe1IncChill = getSampleBuild('poe1');
    poe1IncChill.config = {
      ...poe1IncChill.config,
      customMods: '25% increased effect of Chill on you',
    };
    const relIncChill = analyzeConfigRelevance(poe1IncChill, calculateBuild(poe1IncChill), {
      relevantOnly: true,
      searchQuery: '',
      spiritRows: [],
    });
    expect(relIncChill.byId.playerChilled?.visible).toBe(true);
    expect(relIncChill.byId.playerChilled?.relevant).toBe(true);
  });
});
