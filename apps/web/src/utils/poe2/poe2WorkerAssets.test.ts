import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';

const worker = vi.hoisted(() => ({
  postMessage: vi.fn(),
  onmessage: undefined as unknown,
  runes: vi.fn(async () => ({})),
}));

vi.mock('@webpob/data', async (importOriginal) => {
  const original = await importOriginal<typeof import('@webpob/data')>();
  return {
    ...original,
    loadOfficialPoe2Runes: worker.runes,
    ...Object.fromEntries(
      [
        'loadOfficialClasses',
        'loadOfficialGems',
        'loadOfficialBaseItems',
        'loadOfficialUniques',
        'loadOfficialStatMatcher',
        'loadOfficialPassiveMods',
        'loadOfficialClusterNotables',
        'loadOfficialTree',
        'loadOfficialTimelessJewels',
        'loadTimelessLutBuffer',
      ].map((key) => [key, vi.fn(async () => ({}))]),
    ),
  };
});

describe('PoE 2 worker asset hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads PoE 2 rune metadata before browser worker calculation', async () => {
    vi.stubGlobal('self', worker);
    try {
      await import('../../workers/calc.worker');
      await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
        data: {
          type: 'CALC_BUILD',
          requestId: 99,
          build: createEmptyBuild('poe2'),
          locale: 'en',
        },
      });
      expect(worker.runes).toHaveBeenCalledWith('/data');
      expect(worker.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'CALC_BUILD_RESULT', requestId: 99 }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
