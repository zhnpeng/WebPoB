import { describe, expect, it } from 'vitest';
import { formatPoe2SelfHitTooltip } from './poe2SelfHitTooltip';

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
});
