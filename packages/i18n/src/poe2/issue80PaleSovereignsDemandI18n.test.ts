import { describe, expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from '../normalizer.js';
import { POE2_AFFINITIES } from './poe2Affinities.js';

describe("Pale Sovereign's Demand Affinity stats", () => {
  it.each(POE2_AFFINITIES)('round-trips $en through both Chinese locales', ({ en, zhCn, zhTw }) => {
    const canonical = `Grants ${en}`;
    for (const [locale, localized] of [['zh-CN', `赋予${zhCn}`], ['zh-TW', `賦予${zhTw}`]] as const) {
      expect(localizeStatLine(canonical, locale, 'poe2')).toBe(localized);
      expect(localizeStatLine(canonical, locale)).toBe(localized);
      expect(normalizeStatLineToEn(localized)).toBe(canonical);
      expect(normalizeStatLineToPoe2En(localized)).toBe(canonical);
    }
  });

  it.each([
    'Grants Lesser Molten Affinity',
    '赋予低阶熔火亲和', '赋予 低阶熔火亲和', '获得低阶熔火亲和', '获得 低阶熔火亲和',
    '賦予低階熔火親和', '賦予 低階熔火親和', '獲得低階熔火親和', '獲得 低階熔火親和',
  ])('normalizes %s and retains PoB 2 modifier metadata', line => {
    const canonical = 'Grants Lesser Molten Affinity';
    const tags = '{tags:fire}{variant:1}';
    expect(normalizeStatLineToEn(line, 'poe2')).toBe(canonical);
    expect(normalizeStatLineToEn(tags + line, 'poe2')).toBe(canonical);
    expect(normalizeStatLineToPoe2En(tags + line, { target: 'import' })).toBe(tags + canonical);
    expect(normalizeStatLineToPoe2En(tags + line, { target: 'export' })).toBe(tags + canonical);
    expect(localizeStatLine(tags + canonical, 'zh-TW', 'poe2')).toBe('賦予低階熔火親和');
  });

  it.each([
    ['获得 [AffinityLesser::4|Lesser Entropy Affinity]', 'Lesser Entropy Affinity', '低阶熵增亲和'],
    ['赋予 [AffinityMedium::36|中阶翻滚亲和]', 'Moderate Tumble Affinity', '中阶翻滚亲和'],
  ])('handles the WeGame inline grant %s', (line, en, zh) => {
    expect(normalizeStatLineToPoe2En(line, { target: 'import' })).toBe(`Grants ${en}`);
    expect(normalizeStatLineToEn(line)).toBe(`Grants ${en}`);
    expect(localizeStatLine(line, 'zh-CN', 'poe2')).toBe(`赋予${zh}`);
  });

  it('normalizes adjacent WeGame Affinity grants as separate lines', () => {
    const line = '获得 [AffinityLesser::4|Lesser Entropy Affinity]赋予 [AffinityMedium::36|中阶翻滚亲和]';
    expect(normalizeStatLineToPoe2En(line, { target: 'import' })).toBe(
      'Grants Lesser Entropy Affinity\nGrants Moderate Tumble Affinity',
    );
  });

  it('leaves Affinity grants outside PoE 1 stat normalization and localization', () => {
    const canonical = 'Grants Lesser Molten Affinity';
    expect(normalizeStatLineToEn('賦予低階熔火親和', 'poe1')).toBe('賦予低階熔火親和');
    expect(localizeStatLine(canonical, 'zh-CN', 'poe1')).toBe(canonical);
  });
});
