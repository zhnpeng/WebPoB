import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { ConfigTab } from '../../components/ConfigTab';
import { analyzeConfigRelevance } from '../configRelevance';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { formatPoe2SelfHitTooltip } from './poe2SelfHitTooltip';

const mockStore = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));

vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: () => mockStore,
}));

registerGemsData(
  'poe2',
  JSON.parse(readFileSync(new URL('../../../public/data/poe2-gems.json', import.meta.url), 'utf8')) as CompactGemsPayload,
);

describe('formatPoe2SelfHitTooltip', () => {
  const sample = [
    '400 Fire × 3 Sacrificial Flames = 1200 Fire',
    '1200 Fire × (1 − 75%) × (1 − 0%) × 1 = 300.00',
    'Total Sacrificial Flame damage taken per use = 300.00',
  ];

  it('keeps English breakdown intact for en locale', () => {
    expect(formatPoe2SelfHitTooltip(sample, 'en')).toBe(sample.join('\n'));
  });

  it('localizes all lines into zh-CN without English residue', () => {
    const out = formatPoe2SelfHitTooltip(sample, 'zh-CN')!;
    expect(out).toContain('400 火焰 × 3 层献祭之焰 = 1200 火焰伤害');
    expect(out).toContain('1200 火焰 × (1 − 75%) × (1 − 0%) × 1 = 300.00');
    expect(out).toContain('每次施放承受献祭之焰自伤总计 = 300.00');
    expect(out).not.toMatch(/[A-Za-z]/);
  });

  it('localizes all lines into zh-TW without English residue', () => {
    const out = formatPoe2SelfHitTooltip(sample, 'zh-TW')!;
    expect(out).toContain('400 火焰 × 3 層獻祭之焰 = 1200 火焰傷害');
    expect(out).toContain('每次施放承受獻祭之焰自傷總計 = 300.00');
    expect(out).not.toMatch(/[A-Za-z]/);
  });

  it('localizes fractional flame counts cleanly in Chinese locales', () => {
    const fractional = ['400 Fire × 1.5 Sacrificial Flames = 600 Fire'];
    expect(formatPoe2SelfHitTooltip(fractional, 'zh-CN')).toBe('400 火焰 × 1.5 层献祭之焰 = 600 火焰伤害');
    expect(formatPoe2SelfHitTooltip(fractional, 'zh-TW')).toBe('400 火焰 × 1.5 層獻祭之焰 = 600 火焰傷害');
  });
});

describe('PoE 2 1.0 config relevance tightening', () => {
  const buildWithGem = (gemId: string) => {
    const b = createEmptyBuild('poe2');
    b.skills = [{
      id: 'main',
      label: 'Test',
      enabled: true,
      gems: [
        { instanceId: 'a', gemId: 'poe2_seismiccry', level: 20, quality: 0, enabled: true },
        { instanceId: 's', gemId, level: 1, quality: 0, enabled: true },
      ],
    }];
    b.mainSkillGroupId = 'main';
    return b;
  };

  it('shows Current Life % for Sevira\'s Devotion and hides it for unrelated skills', () => {
    expect(analyzeConfigRelevance(buildWithGem('poe2_sevirasdevotionsupport')).byId.multiplierCurrentLifePercentage?.visible).toBe(true);
    const malice = createEmptyBuild('poe2');
    malice.config.customMods = "Sevira's Malice";
    expect(analyzeConfigRelevance(malice).byId.multiplierCurrentLifePercentage?.visible).toBe(false);
  });

  it('shows 8s flask history for Uhtred\'s Rite but hides it for Fresh Clip and Uhtred\'s Constellation', () => {
    const rite = analyzeConfigRelevance(buildWithGem('poe2_uhtredsritesupport')).byId;
    expect(rite.conditionUsedLifeFlaskInPast8Sec?.visible).toBe(true);
    expect(rite.conditionUsedManaFlaskInPast8Sec?.visible).toBe(true);

    const fresh = analyzeConfigRelevance(buildWithGem('poe2_freshclipsupport')).byId;
    expect(fresh.conditionUsedLifeFlaskInPast8Sec?.visible).toBe(false);
    expect(fresh.conditionUsedManaFlaskInPast8Sec?.visible).toBe(false);

    const constellation = analyzeConfigRelevance(buildWithGem('poe2_uhtredsconstellationsupport')).byId;
    expect(constellation.conditionUsedLifeFlaskInPast8Sec?.visible).toBe(false);
    expect(constellation.conditionUsedManaFlaskInPast8Sec?.visible).toBe(false);
  });

  it('aligns stack override visibility in ConfigTab with effective defaults when source items are absent', () => {
    const plainSpark = (rawInputs: Record<string, string | number | boolean>) => {
      const b = createEmptyBuild('poe2');
      b.skills = [{
        id: 'main',
        label: 'Spark',
        enabled: true,
        gems: [{ instanceId: 's', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
      }];
      b.mainSkillGroupId = 'main';
      b.config = { ...b.config, rawInputs };
      return b;
    };

    const renderConfig = (rawInputs: Record<string, string | number | boolean>) => {
      const build = plainSpark(rawInputs);
      mockStore.build = build;
      mockStore.locale = 'en';
      mockStore.calc = createEmptyCalcOutput(build);
      return renderToStaticMarkup(createElement(ConfigTab));
    };

    // Omitted values and effective-default values remain hidden on an unrelated build
    const omittedHtml = renderConfig({});
    expect(omittedHtml).not.toContain('config-monsterPower');
    expect(omittedHtml).not.toContain('config-multiplierSacrificialFlame');
    expect(omittedHtml).not.toContain('config-multiplierLeviathanScale');
    expect(omittedHtml).not.toContain('config-multiplierDarkWhisper');

    const defaultsHtml = renderConfig({
      monsterPower: 0,
      multiplierSacrificialFlame: 3,
      multiplierLeviathanScale: 10,
      multiplierDarkWhisper: 10,
    });
    expect(defaultsHtml).not.toContain('config-monsterPower');
    expect(defaultsHtml).not.toContain('config-multiplierSacrificialFlame');
    expect(defaultsHtml).not.toContain('config-multiplierLeviathanScale');
    expect(defaultsHtml).not.toContain('config-multiplierDarkWhisper');

    // Explicit 0 for countAllowZero controls (Scales / Whispers) overrides default 10 and stays visible
    // while explicit 0 for count controls (Monster Power / Flames) resolves to default and stays hidden
    const zeroHtml = renderConfig({
      monsterPower: 0,
      multiplierSacrificialFlame: 0,
      multiplierLeviathanScale: 0,
      multiplierDarkWhisper: 0,
    });
    expect(zeroHtml).not.toContain('config-monsterPower');
    expect(zeroHtml).not.toContain('config-multiplierSacrificialFlame');
    expect(zeroHtml).toContain('config-multiplierLeviathanScale');
    expect(zeroHtml).toContain('config-multiplierDarkWhisper');

    // Non-default numeric overrides remain visible even after the source item is removed
    const overrideHtml = renderConfig({
      monsterPower: 15,
      multiplierSacrificialFlame: 5,
      multiplierLeviathanScale: 4,
      multiplierDarkWhisper: 2,
    });
    expect(overrideHtml).toContain('config-monsterPower');
    expect(overrideHtml).toContain('config-multiplierSacrificialFlame');
    expect(overrideHtml).toContain('config-multiplierLeviathanScale');
    expect(overrideHtml).toContain('config-multiplierDarkWhisper');
  });
});
