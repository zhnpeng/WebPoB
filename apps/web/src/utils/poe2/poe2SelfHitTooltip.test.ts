import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { analyzeConfigRelevance } from '../configRelevance';
import { formatPoe2SelfHitTooltip } from './poe2SelfHitTooltip';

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
});
