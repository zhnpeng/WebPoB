import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { waitForExperienceBuild } from './verify-build-experience.mjs';

afterEach(() => vi.useRealTimers());

const expectedBuild = {
  game: 'poe2', locale: 'en', classId: 'Sorceress',
  ascendancyId: 'Stormweaver', level: 100,
};
const imported = {
  locale: 'en', calcReady: true, dataLoading: false,
  build: {
    id: 'imported-current', game: 'poe2', classId: 'Sorceress',
    ascendancyId: 'Stormweaver', level: 100, itemSetCount: 1,
  },
};

describe('experience scenario URL import readiness', () => {
  it('waits through a calculated persisted PoE 1 build before capturing the PoE 2 clone baseline', async () => {
    vi.useFakeTimers();
    const restored = {
      ...imported,
      build: { ...imported.build, id: 'imported-previous', game: 'poe1', itemSetCount: 11 },
    };
    const states = [undefined, restored, { ...imported, calcReady: false },
      { ...imported, dataLoading: true }, imported];
    const evaluate = vi.fn(async (expression: string) => {
      const state = states.shift();
      return runInNewContext(expression, { window: { __WEBPOB_STATE__: () => state } });
    });
    const pending = waitForExperienceBuild({ cdp: { evaluate }, expectedBuild, previousBuildId: restored.build.id });
    await vi.runAllTimersAsync();
    const before = await pending;
    expect(evaluate).toHaveBeenCalledTimes(5);
    expect(before).toEqual(imported.build);
  });

  it.each([
    ['same fixture persisted from the preceding tab', { ...imported, build: { ...imported.build, id: 'imported-previous' } }],
    ['sample build', { ...imported, build: { ...imported.build, id: 'sample-poe2-spark' } }],
    ['wrong game', { ...imported, build: { ...imported.build, game: 'poe1' } }],
    ['wrong class', { ...imported, build: { ...imported.build, classId: 'Monk' } }],
    ['wrong ascendancy', { ...imported, build: { ...imported.build, ascendancyId: 'Invoker' } }],
    ['previous edited level', { ...imported, build: { ...imported.build, level: 99 } }],
    ['wrong locale', { ...imported, locale: 'zh-TW' }],
  ])('rejects %s even when its calculation is ready', async (_label, stale) => {
    vi.useFakeTimers();
    const states = [stale, imported];
    const evaluate = vi.fn(async (expression: string) =>
      runInNewContext(expression, { window: { __WEBPOB_STATE__: () => states.shift() } }));
    const pending = waitForExperienceBuild({ cdp: { evaluate }, expectedBuild, previousBuildId: 'imported-previous' });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual(imported.build);
    expect(evaluate).toHaveBeenCalledTimes(2);
  });

  it.each(['en', 'zh-CN', 'zh-TW'])('accepts a completed initial import in %s without a preceding tab', async locale => {
    const evaluate = vi.fn(async (expression: string) => runInNewContext(expression, {
      window: { __WEBPOB_STATE__: () => ({ ...imported, locale }) },
    }));
    expect(await waitForExperienceBuild({ cdp: { evaluate }, expectedBuild: { ...expectedBuild, locale } })).toEqual(imported.build);
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it('fails at the original deadline when the requested import never replaces the restored build', async () => {
    vi.useFakeTimers();
    const started = Date.now();
    const polledAt: number[] = [];
    const evaluate = vi.fn(async (expression: string) => {
      polledAt.push(Date.now() - started);
      return runInNewContext(expression, {
        window: { __WEBPOB_STATE__: () => imported },
      });
    });
    const pending = waitForExperienceBuild({ cdp: { evaluate }, expectedBuild, previousBuildId: imported.build.id });
    const rejected = expect(pending).rejects.toThrow('Timed out: imported scenario build poe2 en');
    await vi.runAllTimersAsync();
    await rejected;
    expect(polledAt.slice(0, 5)).toEqual([0, 20, 60, 140, 220]);
    expect(polledAt.slice(3).every((time, index) => time - polledAt[index + 2] === 80)).toBe(true);
    expect(polledAt.at(-1)).toBeLessThan(30000);
    expect(Date.now() - started).toBe(30000);
  });
});
