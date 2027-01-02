import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, TimelessTimeoutError } from '@webpob/data';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import type { CalcWorkerRequest, CalcWorkerResponse } from './calc.worker';

const config = vi.hoisted(() => ({ disabled: false }));
vi.mock('@webpob/data', async importOriginal => ({
  ...await importOriginal<typeof import('@webpob/data')>(),
  isDataCdnDisabledBySearch: () => config.disabled,
}));

class FakeWorker {
  static instances: FakeWorker[] = [];
  static constructorError = false;
  static configError = false;
  onmessage: ((event: { data: CalcWorkerResponse }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  requests: CalcWorkerRequest[] = [];
  postError = false;
  terminate = vi.fn();
  constructor() {
    if (FakeWorker.constructorError) throw new Error('constructor failed');
    FakeWorker.instances.push(this);
  }
  postMessage(request: CalcWorkerRequest) {
    if (this.postError || (FakeWorker.configError && request.type === 'CONFIG_DATA_CDN')) throw new Error('post failed');
    this.requests.push(request);
  }
  reply(index = this.requests.length - 1) {
    const request = this.requests[index]!;
    this.onmessage?.({ data: { type: 'CALC_BUILD_RESULT', requestId: request.requestId,
      output: createEmptyCalcOutput(createEmptyBuild('poe1')) } });
  }
  replyTimeless(index = this.requests.length - 1) {
    const request = this.requests[index]!;
    if (request.type === 'SCORE_POE2_TIMELESS_MODS') {
      this.onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: request.requestId, modImpacts: {} } });
    } else if (request.type === 'SEARCH_POE2_TIMELESS_JEWEL') {
      this.onmessage?.({ data: { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId: request.requestId, items: [] } });
    }
  }
}
const current = () => FakeWorker.instances.at(-1)!;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  config.disabled = false;
  FakeWorker.instances = [];
  FakeWorker.constructorError = FakeWorker.configError = false;
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('dedicated PoE 2 Timeless worker lifecycle', () => {
  const build = createEmptyBuild('poe2');
  const options = { jewelKey: 'undyingHate', socketNodeId: 344, desiredMods: [] } as const;
  const searchOptions = { ...options, conqueror: 'any', scope: 'allocated' } as const;

  it('configures the CDN once and keeps the same worker from scoring through repeated searches', async () => {
    const client = await import('./calcWorkerClient');
    config.disabled = true;
    const score = client.scorePoe2TimelessModsInWorker(build, options);
    const worker = current();
    worker.replyTimeless();
    await expect(score).resolves.toEqual({});
    for (let i = 0; i < 2; i++) {
      const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
      worker.replyTimeless();
      await expect(search).resolves.toEqual([]);
    }
    expect(worker.requests.map(request => request.type)).toEqual([
      'CONFIG_DATA_CDN', 'SCORE_POE2_TIMELESS_MODS', 'SEARCH_POE2_TIMELESS_JEWEL', 'SEARCH_POE2_TIMELESS_JEWEL',
    ]);
    expect(FakeWorker.instances).toEqual([worker]);
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores an aborted score response and keeps the worker available for searches', async () => {
    const client = await import('./calcWorkerClient');
    const controller = new AbortController();
    const score = client.scorePoe2TimelessModsInWorker(build, options, undefined, controller.signal);
    const reason = new Error('socket changed');
    controller.abort(reason);
    await expect(score).rejects.toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
    const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    current().replyTimeless(0);
    expect(vi.getTimerCount()).toBe(1);
    current().replyTimeless(1);
    await expect(search).resolves.toEqual([]);
    expect(FakeWorker.instances).toHaveLength(1);
    expect(current().terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('terminates immediately on search cancellation and cleans up other pending requests', async () => {
    const client = await import('./calcWorkerClient');
    const controller = new AbortController();
    const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions, undefined, controller.signal);
    const score = client.scorePoe2TimelessModsInWorker(build, options);
    const worker = current();
    const cancelled = Promise.allSettled([search, score]);
    controller.abort();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(await cancelled).toEqual(Array(2).fill({ status: 'rejected', reason: controller.signal.reason }));
    expect(vi.getTimerCount()).toBe(0);

    const retry = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    expect(current()).not.toBe(worker);
    current().replyTimeless();
    await expect(retry).resolves.toEqual([]);
    const finished = new AbortController();
    const completedSearch = client.searchPoe2TimelessJewelsInWorker(build, searchOptions, undefined, finished.signal);
    current().replyTimeless();
    await completedSearch;
    finished.abort();
    expect(current().terminate).not.toHaveBeenCalled();
  });

  it.each([['search', 120_000], ['score', 60_000]] as const)('allows %s to run for %i ms before timing out', async (operation, deadline) => {
    const client = await import('./calcWorkerClient');
    const request = operation === 'search'
      ? client.searchPoe2TimelessJewelsInWorker(build, searchOptions)
      : client.scorePoe2TimelessModsInWorker(build, options);
    const timedOut = expect(request).rejects.toBeInstanceOf(TimelessTimeoutError);
    const worker = current();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(deadline - 30_001);
    expect(worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await timedOut;
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['error', 'messageerror', 'post', 'worker timeout'] as const)('resets all pending requests after %s and fences late callbacks', async failure => {
    const client = await import('./calcWorkerClient');
    const score = client.scorePoe2TimelessModsInWorker(build, options);
    const worker = current();
    const lateMessage = worker.onmessage!, lateError = worker.onerror!, lateDecodeError = worker.onmessageerror!;
    if (failure === 'post') worker.postError = true;
    const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    const settlements = Promise.allSettled([score, search]);
    if (failure === 'error') worker.onerror?.({ message: 'runtime failed' });
    if (failure === 'messageerror') worker.onmessageerror?.();
    if (failure === 'worker timeout') worker.onmessage?.({ data: {
      requestId: worker.requests[0]!.requestId, type: 'ERROR', name: 'TimelessTimeoutError', message: 'timed out',
    } });
    expect((await settlements).map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);

    const retry = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    const replacement = current();
    expect(replacement).not.toBe(worker);
    lateError({ message: 'stale runtime error' });
    lateDecodeError();
    lateMessage({ data: { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId: replacement.requests[0]!.requestId, items: [] } });
    expect(replacement.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    replacement.replyTimeless();
    await expect(retry).resolves.toEqual([]);
  });

  it('coalesces superseded background scores, drops queued scores before Search, and reuses in-flight/cached impacts', async () => {
    const client = await import('./calcWorkerClient');
    const heroicOpts = { jewelKey: 'heroicTragedy', socketNodeId: 344 } as const;
    const undyingOpts = { jewelKey: 'undyingHate', socketNodeId: 344 } as const;

    // 1. Rapidly trigger 4 background score requests while the first is still running:
    // only the first hits worker.postMessage; intermediate queued scores are superseded in JS.
    const c1 = new AbortController();
    const c2 = new AbortController();
    const c3 = new AbortController();
    const c4 = new AbortController();
    const p1 = client.scorePoe2TimelessModsInWorker(build, heroicOpts, 'en', c1.signal);
    const p2 = client.scorePoe2TimelessModsInWorker(build, undyingOpts, 'en', c2.signal);
    const p3 = client.scorePoe2TimelessModsInWorker(build, { jewelKey: 'undyingHate', socketNodeId: 999 }, 'en', c3.signal);
    const p4 = client.scorePoe2TimelessModsInWorker(build, undyingOpts, 'en', c4.signal);
    const worker = current();
    expect(worker.requests.map(r => r.type)).toEqual(['SCORE_POE2_TIMELESS_MODS']);
    await expect(p2).rejects.toThrow(/superseded/i);
    await expect(p3).rejects.toThrow(/superseded/i);

    // Explicit Search immediately drops queued p4 so it never enters the worker queue.
    const search = client.searchPoe2TimelessJewelsInWorker(build, { ...searchOptions, rankBy: 'ehp' }, 'en');
    await expect(p4).rejects.toThrow(/superseded/i);
    expect(worker.requests.map(r => r.type)).toEqual(['SCORE_POE2_TIMELESS_MODS', 'SEARCH_POE2_TIMELESS_JEWEL']);
    c1.abort(new Error('toggled'));
    await expect(p1).rejects.toThrow('toggled');
    worker.replyTimeless(0);
    worker.replyTimeless(1);
    await expect(search).resolves.toEqual([]);

    // 2. Switching back to Heroic Tragedy hits the warm LRU cache (0 extra worker requests) and attaches modImpacts to Search.
    const cachedHeroic = await client.scorePoe2TimelessModsInWorker(build, heroicOpts, 'en');
    expect(cachedHeroic).toEqual({});
    expect(worker.requests).toHaveLength(2);
    const searchHeroic = client.searchPoe2TimelessJewelsInWorker(
      build,
      { jewelKey: 'heroicTragedy', socketNodeId: 344, conqueror: 'any', scope: 'allocated', desiredMods: [], rankBy: 'dps' },
      'en',
    );
    const lastSearch = worker.requests.at(-1)!;
    expect(lastSearch.type === 'SEARCH_POE2_TIMELESS_JEWEL' ? lastSearch.options.modImpacts : undefined).toEqual({});
    worker.replyTimeless();
    await expect(searchHeroic).resolves.toEqual([]);

    // 3. When an identical SCORE is already in flight on the worker, ranked Search waits and reuses its modImpacts directly.
    const inflightScore = client.scorePoe2TimelessModsInWorker(build, undyingOpts, 'en');
    const scoreReqIdx = worker.requests.length - 1;
    const reuseSearch = client.searchPoe2TimelessJewelsInWorker(build, { ...searchOptions, rankBy: 'ehp' }, 'en');
    // Search waits for the matching in-flight score instead of posting a duplicate search without modImpacts.
    expect(worker.requests).toHaveLength(scoreReqIdx + 1);
    const computedImpacts = {
      abyss_notable_25: { dpsDeltaPct: 0, ehpDeltaPct: 4.2, dpsDelta: 0, ehpDelta: 500, lifeDelta: 0 },
    };
    worker.onmessage?.({
      data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: worker.requests[scoreReqIdx]!.requestId, modImpacts: computedImpacts },
    });
    await expect(inflightScore).resolves.toEqual(computedImpacts);
    const dispatched = worker.requests.at(-1)!;
    expect(dispatched.type).toBe('SEARCH_POE2_TIMELESS_JEWEL');
    expect(dispatched.type === 'SEARCH_POE2_TIMELESS_JEWEL' ? dispatched.options.modImpacts : undefined).toEqual(computedImpacts);
    worker.replyTimeless();
    await expect(reuseSearch).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a queued score behind a stalled aborted score and never cuts short an overlapping 120s Search', async () => {
    const client = await import('./calcWorkerClient');
    const heroicOpts = { jewelKey: 'heroicTragedy', socketNodeId: 38615 } as const;
    const undyingOpts = { jewelKey: 'undyingHate', socketNodeId: 38615 } as const;

    // 1. Stalled aborted score followed by a queued score: queued score times out at 60s and resets the stalled worker.
    const c1 = new AbortController();
    const stalled = client.scorePoe2TimelessModsInWorker(build, heroicOpts, 'en', c1.signal);
    const worker1 = current();
    c1.abort(new Error('jewel changed'));
    await expect(stalled).rejects.toThrow('jewel changed');
    expect(vi.getTimerCount()).toBe(0);

    const queued = client.scorePoe2TimelessModsInWorker(build, undyingOpts, 'en');
    const queuedTimedOut = expect(queued).rejects.toBeInstanceOf(TimelessTimeoutError);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(worker1.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await queuedTimedOut;
    expect(worker1.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);

    // Next score recovers cleanly on a fresh worker.
    const recovered = client.scorePoe2TimelessModsInWorker(build, heroicOpts, 'en');
    expect(current()).not.toBe(worker1);
    current().replyTimeless();
    await expect(recovered).resolves.toEqual({});

    // 2. Active score started 59,900 ms earlier with its waiter still subscribed + overlapping 120s ranked Search:
    // background score times out at 60,000 ms WITHOUT killing the worker or aborting Search's 120s budget!
    const bgScore = client.scorePoe2TimelessModsInWorker(build, undyingOpts, 'en');
    const bgTimedOut = expect(bgScore).rejects.toBeInstanceOf(TimelessTimeoutError);
    const worker2 = current();
    await vi.advanceTimersByTimeAsync(59_900);
    const rankedSearch = client.searchPoe2TimelessJewelsInWorker(
      build,
      { jewelKey: 'undyingHate', socketNodeId: 38615, conqueror: 'any', scope: 'allocated', desiredMods: [], rankBy: 'ehp' },
      'en',
    );
    await vi.advanceTimersByTimeAsync(100);
    await bgTimedOut;
    expect(worker2.terminate).not.toHaveBeenCalled();

    // Score finishes 2s later -> ranked Search receives modImpacts, dispatches SEARCH, and resolves cleanly.
    await vi.advanceTimersByTimeAsync(2_000);
    const scoreReq = worker2.requests.at(-1)!;
    const impacts = { abyss_notable_25: { dpsDeltaPct: 0, ehpDeltaPct: 5, dpsDelta: 0, ehpDelta: 600, lifeDelta: 0 } };
    worker2.onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: scoreReq.requestId, modImpacts: impacts } });
    const searchReq = worker2.requests.at(-1)!;
    expect(searchReq.type).toBe('SEARCH_POE2_TIMELESS_JEWEL');
    expect(searchReq.type === 'SEARCH_POE2_TIMELESS_JEWEL' ? searchReq.options.modImpacts : undefined).toEqual(impacts);
    worker2.replyTimeless();
    await expect(rankedSearch).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);

    // 3. A queued background score timing out at 60s while an active Search is running MUST NOT kill the active Search.
    const activeSearch = client.searchPoe2TimelessJewelsInWorker(
      build,
      { jewelKey: 'heroicTragedy', socketNodeId: 38615, conqueror: 'any', scope: 'allocated', desiredMods: [] },
      'en',
    );
    const waitingScore = client.scorePoe2TimelessModsInWorker(build, { jewelKey: 'heroicTragedy', socketNodeId: 999 }, 'en');
    const waitingTimedOut = expect(waitingScore).rejects.toBeInstanceOf(TimelessTimeoutError);
    await vi.advanceTimersByTimeAsync(60_000);
    await waitingTimedOut;
    expect(worker2.terminate).not.toHaveBeenCalled();
    worker2.replyTimeless();
    await expect(activeSearch).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);

    // 4. A queued background score timing out at 60s while a ranked Search is STILL awaiting in-flight score impacts
    // MUST reject ONLY the queued score and leave the worker & ranked Search alive for its full 120s budget.
    const undyingSocket2 = { jewelKey: 'undyingHate', socketNodeId: 999 } as const;
    const heroicSocket2 = { jewelKey: 'heroicTragedy', socketNodeId: 999 } as const;
    const slowScore = client.scorePoe2TimelessModsInWorker(build, undyingSocket2, 'en');
    const slowScoreTimedOut = expect(slowScore).rejects.toBeInstanceOf(TimelessTimeoutError);
    await vi.advanceTimersByTimeAsync(59_900);
    const waitingRankedSearch = client.searchPoe2TimelessJewelsInWorker(
      build,
      { jewelKey: 'undyingHate', socketNodeId: 999, conqueror: 'any', scope: 'allocated', desiredMods: [], rankBy: 'ehp' },
      'en',
    );
    const queuedOtherScore = client.scorePoe2TimelessModsInWorker(build, heroicSocket2, 'en');
    const queuedOtherTimedOut = expect(queuedOtherScore).rejects.toBeInstanceOf(TimelessTimeoutError);
    await vi.advanceTimersByTimeAsync(100);
    await slowScoreTimedOut;
    await vi.advanceTimersByTimeAsync(59_899);
    expect(worker2.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await queuedOtherTimedOut;
    expect(worker2.terminate).not.toHaveBeenCalled();

    // Late score reply delivers modImpacts to the still-living ranked Search, which completes within its remaining budget.
    const lateScoreReq = worker2.requests.at(-1)!;
    const lateImpacts = { abyss_notable_25: { dpsDeltaPct: 0, ehpDeltaPct: 6, dpsDelta: 0, ehpDelta: 700, lifeDelta: 0 } };
    worker2.onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: lateScoreReq.requestId, modImpacts: lateImpacts } });
    const postedSearch = worker2.requests.at(-1)!;
    expect(postedSearch.type).toBe('SEARCH_POE2_TIMELESS_JEWEL');
    expect(postedSearch.type === 'SEARCH_POE2_TIMELESS_JEWEL' ? postedSearch.options.modImpacts : undefined).toEqual(lateImpacts);
    worker2.replyTimeless();
    await expect(waitingRankedSearch).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps replacement-worker Search accounting intact when the first of two score-waiting Searches fails to post', async () => {
    const client = await import('./calcWorkerClient');
    const undyingOpts = { jewelKey: 'undyingHate', socketNodeId: 38615 } as const;
    const heroicOpts = { jewelKey: 'heroicTragedy', socketNodeId: 38615 } as const;
    const rankedOpts = {
      jewelKey: 'undyingHate',
      socketNodeId: 38615,
      conqueror: 'any',
      scope: 'allocated',
      desiredMods: [],
      rankBy: 'ehp',
    } as const;

    const score = client.scorePoe2TimelessModsInWorker(build, undyingOpts, 'en');
    const firstSearch = client.searchPoe2TimelessJewelsInWorker(build, rankedOpts, 'en');
    const secondSearch = client.searchPoe2TimelessJewelsInWorker(build, rankedOpts, 'en');
    const originalWorker = current();
    expect(originalWorker.requests.map(r => r.type)).toEqual(['SCORE_POE2_TIMELESS_MODS']);

    const firstRejected = expect(firstSearch).rejects.toThrow('post failed');
    const impacts = { abyss_notable_25: { dpsDeltaPct: 0, ehpDeltaPct: 4.5, dpsDelta: 0, ehpDelta: 520, lifeDelta: 0 } };
    originalWorker.postError = true;
    originalWorker.onmessage?.({
      data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: originalWorker.requests[0]!.requestId, modImpacts: impacts },
    });

    await expect(score).resolves.toEqual(impacts);
    await firstRejected;
    expect(originalWorker.terminate).toHaveBeenCalledOnce();

    const replacement = current();
    expect(replacement).not.toBe(originalWorker);
    expect(replacement.requests.map(r => r.type)).toEqual(['SEARCH_POE2_TIMELESS_JEWEL']);
    expect(
      replacement.requests[0]!.type === 'SEARCH_POE2_TIMELESS_JEWEL'
        ? replacement.requests[0]!.options.modImpacts
        : undefined,
    ).toEqual(impacts);

    // A subsequent background score must stay queued in the client behind the replacement worker's active Search.
    const queuedHeroic = client.scorePoe2TimelessModsInWorker(build, heroicOpts, 'en');
    const queuedTimedOut = expect(queuedHeroic).rejects.toBeInstanceOf(TimelessTimeoutError);
    expect(replacement.requests.map(r => r.type)).toEqual(['SEARCH_POE2_TIMELESS_JEWEL']);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(replacement.terminate).not.toHaveBeenCalled();

    // At 60,000 ms only the queued Heroic Tragedy score times out; the replacement worker and second Search stay alive.
    await vi.advanceTimersByTimeAsync(1);
    await queuedTimedOut;
    expect(replacement.terminate).not.toHaveBeenCalled();

    replacement.replyTimeless();
    await expect(secondSearch).resolves.toEqual([]);
    expect(replacement.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    // A follow-up score reuses the healthy replacement worker cleanly.
    const followUp = client.scorePoe2TimelessModsInWorker(build, heroicOpts, 'en');
    expect(current()).toBe(replacement);
    replacement.replyTimeless();
    await expect(followUp).resolves.toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('shared calculation worker lifecycle', () => {
  it.each(['poe1', 'poe2'] as const)('rejects startup failures and retries cleanly for %s', async game => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild(game);
    FakeWorker.constructorError = true;
    expect(() => client.bootCalcWorkerEarly()).not.toThrow();
    await expect(client.calculateBuildInWorker(build)).rejects.toThrow('constructor failed');
    FakeWorker.constructorError = false;
    config.disabled = FakeWorker.configError = true;
    await expect(client.calculateBuildInWorker(build)).rejects.toThrow('post failed');
    expect(current().terminate).toHaveBeenCalledOnce();
    FakeWorker.configError = false;
    const retry = client.calculateBuildInWorker(build);
    expect(current().requests[0]?.type).toBe('CONFIG_DATA_CDN');
    current().reply();
    await expect(retry).resolves.toBeDefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['post', 'error', 'messageerror', 'timeout'] as const)('clears all pending work after %s and fences late callbacks', async failure => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe2');
    const first = client.calculateBuildInWorker(build);
    const old = current();
    const lateMessage = old.onmessage!, lateError = old.onerror!;
    if (failure === 'post') old.postError = true;
    const second = client.calculateBuildInWorker(build);
    const settlements = Promise.allSettled([first, second]);
    if (failure === 'error') old.onerror?.({ message: 'runtime failed' });
    if (failure === 'messageerror') old.onmessageerror?.();
    if (failure === 'timeout') await vi.advanceTimersByTimeAsync(120_000);
    expect((await settlements).map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(old.terminate).toHaveBeenCalledOnce();
    const retry = client.calculateBuildInWorker(build);
    const replacement = current();
    lateError({ message: 'late error' });
    lateMessage({ data: { type: 'CALC_BUILD_RESULT', requestId: replacement.requests[0]!.requestId,
      output: createEmptyCalcOutput(build) } });
    expect(replacement.terminate).not.toHaveBeenCalled();
    replacement.reply();
    await expect(retry).resolves.toBeDefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows expensive work and queued ordinary work ten minutes without response, with no submission-based extension', async () => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe1');
    const batch = client.calculateBatchInWorker([{ key: 'base', build }]);
    const ordinary = client.calculateBuildInWorker(build);
    const settled = Promise.allSettled([batch, ordinary]);
    await vi.advanceTimersByTimeAsync(599_999);
    expect(current().terminate).not.toHaveBeenCalled();
    const extra = client.computeNodePowerInWorker(build, 1);
    const extraSettled = Promise.allSettled([extra]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await settled).every(result => result.status === 'rejected')).toBe(true);
    expect((await extraSettled)[0]?.status).toBe('rejected');
  });

  it('resets the inactivity clock only on a matching response and settles worker ERROR without replacing a healthy worker', async () => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe1');
    const first = client.calculateBuildInWorker(build), second = client.calculateBuildInWorker(build);
    await vi.advanceTimersByTimeAsync(119_000);
    current().reply(0);
    await first;
    await vi.advanceTimersByTimeAsync(119_000);
    expect(current().terminate).not.toHaveBeenCalled();
    const rejected = expect(second).rejects.toThrow('request failed');
    current().onmessage?.({ data: { type: 'ERROR', requestId: current().requests[1]!.requestId, message: 'request failed' } });
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
    expect(current().terminate).not.toHaveBeenCalled();
  });

  it('bounds each request lifetime even when other requests keep responding', async () => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe1');
    const stuck = client.calculateBuildInWorker(build);
    const rejected = expect(stuck).rejects.toThrow('timed out');
    for (let minute = 0; minute < 29; minute++) {
      await vi.advanceTimersByTimeAsync(60_000);
      const progress = client.calculateBuildInWorker(build);
      current().reply();
      await progress;
    }
    expect(current().terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    await rejected;
    expect(current().terminate).toHaveBeenCalledOnce();
  });

  it('coalesces only identical in-flight support requests and clones each result', async () => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe1');
    const rank = (input: typeof build) => client.rankSupportGemsInWorker(input, 'main');
    const tasks = [rank(build), rank(structuredClone(build)), rank({ ...build, secondaryAscendancyId: undefined }),
      rank({ ...build, level: -0 }), rank({ ...build, level: 0 })];
    expect(current().requests).toHaveLength(4);
    for (const { requestId } of current().requests) {
      current().onmessage?.({ data: { type: 'RANK_SUPPORTS_RESULT', requestId, items: [] } });
    }
    const [a, b] = await Promise.all(tasks);
    expect(a).not.toBe(b);
    const retry = rank(build);
    expect(current().requests).toHaveLength(5);
    current().onmessage?.({ data: { type: 'RANK_SUPPORTS_RESULT', requestId: current().requests[4]!.requestId, items: [] } });
    await retry;
  });

  it('clears warm metadata and failed support caches when the shared worker dies', async () => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe1');
    client.warmCalcWorker('poe1');
    const ranking = client.rankSupportGemsInWorker(build, 'group');
    const rejected = expect(ranking).rejects.toThrow();
    current().onmessageerror?.();
    await rejected;
    await Promise.resolve();
    client.warmCalcWorker('poe1');
    expect(current().requests[0]?.type).toBe('WARM');
    const retry = client.rankSupportGemsInWorker(build, 'group');
    const request = current().requests.at(-1)!;
    current().onmessage?.({ data: { type: 'RANK_SUPPORTS_RESULT', requestId: request.requestId, items: [] } });
    await expect(retry).resolves.toEqual([]);
  });

  it.each(['poe1', 'poe2'] as const)('rejects all production calculation operations when Worker is unavailable for %s', async game => {
    vi.stubGlobal('Worker', undefined);
    vi.stubEnv('MODE', 'production');
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild(game);
    const operations = [client.calculateBuildInWorker(build), client.calculateBatchInWorker([{ key: 'base', build }]),
      client.computeNodePowerInWorker(build, 1), client.computeHeatmapInWorker(build, [1]),
      client.rankSupportGemsInWorker(build, 'group'), client.rankUniqueUpgradesInWorker(build, 'Helmet'),
      client.checkItemPasteInWorker(build, ['+10 to maximum Life']), client.pickBestSkillInWorker(build)];
    for (const result of await Promise.allSettled(operations)) {
      expect(result).toMatchObject({ status: 'rejected', reason: { message: 'Web Worker is unavailable in this environment' } });
    }
    await expect(client.calculateBatchInWorker([])).resolves.toEqual({});
  });

  it('retains the explicit test-mode direct calculation fallback', async () => {
    vi.stubGlobal('Worker', undefined);
    const client = await import('./calcWorkerClient');
    await expect(client.calculateBuildInWorker(createEmptyBuild('poe1'))).resolves.toHaveProperty('defence');
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('defers NODE_POWER and HEATMAP behind primary CALC_BUILD and supersedes stale background requests', async () => {
    const client = await import('./calcWorkerClient');
    const build = createEmptyBuild('poe2');
    const primary = client.calculateBuildInWorker(build);
    expect(current().requests.map(r => r.type)).toEqual(['CALC_BUILD']);

    const staleHover = client.computeNodePowerInWorker(build, 101);
    const staleHoverRejected = expect(staleHover).rejects.toThrow(/superseded/i);
    const latestHover = client.computeNodePowerInWorker(build, 202);
    const staleHeat = client.computeHeatmapInWorker(build, [10, 20]);
    const staleHeatRejected = expect(staleHeat).rejects.toThrow(/superseded/i);
    const latestHeat = client.computeHeatmapInWorker(build, [30, 40]);

    // While CALC_BUILD is in flight, neither NODE_POWER nor HEATMAP is posted to the worker.
    expect(current().requests.map(r => r.type)).toEqual(['CALC_BUILD']);
    await staleHoverRejected;
    await staleHeatRejected;

    // Completing CALC_BUILD dispatches the latest NODE_POWER and HEATMAP (NODE_POWER prioritized first).
    current().reply(0);
    await primary;
    expect(current().requests.map(r => r.type)).toEqual(['CALC_BUILD', 'NODE_POWER', 'HEATMAP']);
    const hoverReq = current().requests[1]!;
    const heatReq = current().requests[2]!;
    expect(hoverReq.type === 'NODE_POWER' ? hoverReq.nodeId : null).toBe(202);
    expect(heatReq.type === 'HEATMAP' ? heatReq.candidateNodeIds : null).toEqual([30, 40]);

    current().onmessage?.({
      data: {
        type: 'NODE_POWER_RESULT',
        requestId: hoverReq.requestId,
        delta: { nodeId: 202, isAllocated: false, dpsDelta: 10, dpsDeltaPct: 1, ehpDelta: 0, lifeDelta: 0, esDelta: 0 },
      },
    });
    current().onmessage?.({
      data: { type: 'HEATMAP_RESULT', requestId: heatReq.requestId, items: [], durationMs: 5 },
    });
    await expect(latestHover).resolves.toMatchObject({ nodeId: 202 });
    await expect(latestHeat).resolves.toMatchObject({ items: [], durationMs: 5 });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('dedicated Timeless worker', () => {
  const poe1Build = createEmptyBuild('poe1');
  const poe1SearchOptions = { socketNodeId: 1, jewelKey: 'lethalPride' as const, scope: 'allocated' as const, desiredMods: [] };
  const build = createEmptyBuild('poe2');
  const options = { jewelKey: 'heroicTragedy', socketNodeId: 344 } as const;
  const searchOptions = { ...options, scope: 'allocated' as const, desiredMods: [] };

  it('rejects a pre-aborted submission without starting either worker', async () => {
    const client = await import('./calcWorkerClient');
    const abort = new AbortController();
    abort.abort();
    await expect(client.scorePoe2TimelessModsInWorker(build, options, 'en', abort.signal)).rejects.toBe(abort.signal.reason);
    await expect(client.searchTimelessJewelsInWorker(poe1Build, poe1SearchOptions, 'en', abort.signal)).rejects.toBe(abort.signal.reason);
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('reuses a single worker for ten searches and detaches each completed listener before effect cleanup', async () => {
    const client = await import('./calcWorkerClient');
    let previous: AbortController | undefined;
    for (let i = 0; i < 10; i++) {
      const controller = new AbortController();
      const removed = vi.spyOn(controller.signal, 'removeEventListener');
      const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions, 'en', controller.signal);
      previous?.abort();
      const requestId = current().requests[i]!.requestId;
      current().onmessage?.({ data: { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId, items: [] } });
      expect(removed).toHaveBeenCalledOnce();
      await expect(search).resolves.toEqual([]);
      previous = controller;
    }
    expect(FakeWorker.instances).toHaveLength(1);
    expect(current().terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['abort', 'timeout', 'error', 'messageerror'] as const)('isolates PoE 1 %s and fences stale events while preserving the queue budget', async failure => {
    const client = await import('./calcWorkerClient');
    const calc = client.calculateBuildInWorker(poe1Build);
    const primary = current();
    const abort = new AbortController();
    const search = client.searchTimelessJewelsInWorker(poe1Build, poe1SearchOptions, 'en', abort.signal, 100);
    const rejected = expect(search).rejects.toThrow();
    const old = current();
    const staleReply = old.onmessage!, staleError = old.onerror!;
    const queued = client.searchTimelessJewelsInWorker(poe1Build, { ...poe1SearchOptions, socketNodeId: 2 }, 'en', undefined, 120);
    const expired = expect(queued).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    vi.advanceTimersByTime(99);
    if (failure === 'abort') abort.abort();
    if (failure === 'error') old.onerror?.({ message: 'failed' });
    if (failure === 'messageerror') old.onmessageerror?.();
    vi.advanceTimersByTime(1);
    await rejected;
    expect(old.terminate).toHaveBeenCalledOnce();
    const fresh = current();
    expect(fresh).not.toBe(old);
    const requestId = fresh.requests[0]!.requestId;
    expect(requestId).toBeGreaterThan(old.requests[0]!.requestId);
    staleReply({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId, items: [] } });
    staleError({ message: 'stale' });
    vi.advanceTimersByTime(19);
    expect(fresh.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await expired;
    expect(fresh.terminate).toHaveBeenCalledOnce();
    expect(FakeWorker.instances).toHaveLength(3);
    primary.reply();
    await expect(calc).resolves.toBeDefined();
    expect(primary.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the full 120 second PoE 2 search deadline and respawns only for a subsequent request', async () => {
    const client = await import('./calcWorkerClient');
    const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    const worker = current();
    vi.advanceTimersByTime(119_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await expect(search).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(FakeWorker.instances).toHaveLength(1);
    const retry = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    expect(current()).not.toBe(worker);
    current().onmessage?.({ data: { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId: current().requests[0]!.requestId, items: [] } });
    await expect(retry).resolves.toEqual([]);
  });

  it('removes queued PoE 1 aborts and timeouts without disrupting active PoE 1 work', async () => {
    const client = await import('./calcWorkerClient');
    client.prewarmTimelessSearchWorker('poe1', poe1Build.tree.treeVersion, 'en');
    const first = client.searchTimelessJewelsInWorker(poe1Build, poe1SearchOptions, 'en');
    const worker = current();
    const snapshot = structuredClone(poe1Build);
    const controller = new AbortController();
    const cancelled = client.searchTimelessJewelsInWorker(poe1Build, poe1SearchOptions, 'en', controller.signal);
    const expired = client.searchTimelessJewelsInWorker(poe1Build, { ...poe1SearchOptions, socketNodeId: 2 }, 'en', undefined, 1);
    const foreground = client.searchTimelessJewelsInWorker(snapshot, { ...poe1SearchOptions, socketNodeId: 3 }, 'en');
    snapshot.notes = 'edited while queued';
    controller.abort();
    vi.advanceTimersByTime(1);
    await expect(cancelled).rejects.toBe(controller.signal.reason);
    await expect(expired).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    const requestId = worker.requests[0]!.requestId;
    worker.onmessage?.({ data: { type: 'WARM_TIMELESS_RESULT', requestId } });
    worker.onmessage?.({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId: requestId + 1, items: [] } });
    expect(worker.requests).toHaveLength(1);
    worker.onmessage?.({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId, items: [] } });
    await first;
    expect(worker.requests[1]).toMatchObject({ type: 'SEARCH_TIMELESS_JEWEL', build: poe1Build });
    worker.onmessage?.({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId: worker.requests[1]!.requestId, items: [] } });
    await expect(foreground).resolves.toEqual([]);
    expect(worker.requests).toHaveLength(2);
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('checks individual deadlines before delayed timers run and isolates live score results', async () => {
    const client = await import('./calcWorkerClient');
    vi.setSystemTime(10_000);
    const score = (ms: number) => client.scorePoe2TimelessModsInWorker(build, options, 'en', undefined, ms);
    const short = score(20), long = score(200), boundary = score(50), other = score(200);
    const worker = current();
    expect(worker.requests).toHaveLength(1);
    vi.setSystemTime(10_050);
    const modImpacts = { mod: { dpsDeltaPct: 1, ehpDeltaPct: 2, dpsDelta: 3, ehpDelta: 4, lifeDelta: 5 } };
    worker.onmessage?.({ data: {
      type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: worker.requests[0]!.requestId, modImpacts,
    } });
    await expect(short).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    await expect(boundary).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    const [first, second] = await Promise.all([long, other]);
    expect(first).toEqual(modImpacts);
    first.mod!.lifeDelta = 123;
    expect(second.mod!.lifeDelta).toBe(5);
    expect(modImpacts.mod.lifeDelta).toBe(5);
    const cached = await score(200);
    expect(cached.mod!.lifeDelta).toBe(5);
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['poe1', 'poe2'] as const)('preempts a stalled idle prewarm for a foreground %s search', async game => {
    const client = await import('./calcWorkerClient');
    client.prewarmTimelessSearchWorker(game);
    vi.advanceTimersByTime(500);
    const idle = current(), stale = idle.onmessage!;
    expect(idle.requests[0]?.type).toBe('WARM_TIMELESS');
    const search = game === 'poe1'
      ? client.searchTimelessJewelsInWorker(createEmptyBuild(game), {
          socketNodeId: 1, jewelKey: 'lethalPride', scope: 'allocated', desiredMods: [],
        }, 'en', undefined, 20)
      : client.searchPoe2TimelessJewelsInWorker(build, searchOptions, 'en', undefined, 20);
    expect(idle.terminate).toHaveBeenCalledOnce();
    const foreground = current();
    const request = foreground.requests[0]!;
    expect(request.type).toBe(game === 'poe1' ? 'SEARCH_TIMELESS_JEWEL' : 'SEARCH_POE2_TIMELESS_JEWEL');
    stale({ data: { type: 'WARM_TIMELESS_RESULT', requestId: idle.requests[0]!.requestId } });
    vi.advanceTimersByTime(19);
    foreground.onmessage?.({ data: {
      type: game === 'poe1' ? 'SEARCH_TIMELESS_JEWEL_RESULT' : 'SEARCH_POE2_TIMELESS_JEWEL_RESULT',
      requestId: request.requestId, items: [],
    } });
    await expect(search).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('coalesces only exact scores (distinguishing -0) with independent aborts and deadlines while keeping the warm worker alive', async () => {
    const client = await import('./calcWorkerClient');
    const a = new AbortController(), b = new AbortController();
    const zeroBuild = { ...build, level: 0 };
    const negZeroBuild = { ...build, level: -0 };
    const first = client.scorePoe2TimelessModsInWorker(zeroBuild, options, 'en', a.signal);
    const second = client.scorePoe2TimelessModsInWorker(structuredClone(zeroBuild), options, 'en', b.signal);
    const short = client.scorePoe2TimelessModsInWorker(zeroBuild, options, 'en', undefined, 50);
    const distinct = client.scorePoe2TimelessModsInWorker(negZeroBuild, options, 'en');
    const worker = current();
    a.abort();
    await expect(first).rejects.toBe(a.signal.reason);
    vi.advanceTimersByTime(59_999);
    await expect(short).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    expect(worker.requests).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();
    b.abort();
    await expect(second).rejects.toBe(b.signal.reason);
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: worker.requests[0]!.requestId, modImpacts: {} } });
    expect(worker.requests).toHaveLength(2);
    worker.onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: worker.requests[1]!.requestId, modImpacts: {} } });
    await expect(distinct).resolves.toEqual({});
    // Omitted desecratedPassiveGrants (preserve equipped grants) must not hit the cache for explicit [] (clear grants).
    const keepEquipped = client.scorePoe2TimelessModsInWorker(zeroBuild, { jewelKey: 'undyingHate', socketNodeId: 344 }, 'en');
    worker.onmessage?.({ data: {
      type: 'SCORE_POE2_TIMELESS_MODS_RESULT',
      requestId: worker.requests.at(-1)!.requestId,
      modImpacts: { abyss_notable_25: { dpsDeltaPct: 0, ehpDeltaPct: 1, dpsDelta: 0, ehpDelta: 11, lifeDelta: 0 } },
    } });
    await expect(keepEquipped).resolves.toMatchObject({ abyss_notable_25: { ehpDelta: 11 } });
    const reqCountAfterKeep = worker.requests.length;
    const clearEquipped = client.scorePoe2TimelessModsInWorker(
      zeroBuild,
      { jewelKey: 'undyingHate', socketNodeId: 344, desecratedPassiveGrants: [] },
      'en',
    );
    expect(worker.requests).toHaveLength(reqCountAfterKeep + 1);
    worker.onmessage?.({ data: {
      type: 'SCORE_POE2_TIMELESS_MODS_RESULT',
      requestId: worker.requests.at(-1)!.requestId,
      modImpacts: { abyss_notable_25: { dpsDeltaPct: 0, ehpDeltaPct: 0.6, dpsDelta: 0, ehpDelta: 7, lifeDelta: 0 } },
    } });
    await expect(clearEquipped).resolves.toMatchObject({ abyss_notable_25: { ehpDelta: 7 } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a healthy worker after business errors and retries idle prewarming after failure or replacement', async () => {
    const client = await import('./calcWorkerClient');
    config.disabled = true;
    const warm = () => {
      client.prewarmTimelessSearchWorker('poe2', '1_0', 'en');
      vi.advanceTimersByTime(0);
    };
    warm();
    warm();
    const worker = current();
    expect(worker.requests.map(r => r.type)).toEqual(['CONFIG_DATA_CDN', 'WARM_TIMELESS']);
    worker.onmessage?.({ data: { type: 'ERROR', requestId: worker.requests[1]!.requestId, message: 'missing data' } });
    warm();
    worker.onmessage?.({ data: { type: 'WARM_TIMELESS_RESULT', requestId: worker.requests[2]!.requestId } });
    warm();
    expect(worker.requests).toHaveLength(3);
    const controller = new AbortController();
    const score = client.scorePoe2TimelessModsInWorker(build, options, 'en', controller.signal);
    const requestId = worker.requests.at(-1)!.requestId;
    worker.onmessage?.({ data: { type: 'ERROR', requestId, message: 'invalid input' } });
    await expect(score).rejects.toThrow('invalid input');
    controller.abort();
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessageerror?.();
    warm();
    expect(current()).not.toBe(worker);
    expect(current().requests.map(r => r.type)).toEqual(['CONFIG_DATA_CDN', 'WARM_TIMELESS']);
    current().onmessage?.({ data: { type: 'WARM_TIMELESS_RESULT', requestId: current().requests[1]!.requestId } });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('worker advisor assets', () => {
  it('invalidates on new metadata, locale and Timeless loads while reusing warm assets', async () => {
    vi.useRealTimers();
    const fs = await import('node:fs');
    const host = { onmessage: null as null | ((event: { data: CalcWorkerRequest }) => Promise<void>), postMessage: vi.fn() };
    vi.stubGlobal('self', host);
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(raw, 'http://example.test');
      const file = `apps/web/public${pathname}`;
      if (!pathname.startsWith('/data/') || !fs.existsSync(file)) return new Response(null, { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'Content-Type': 'application/json' } });
    });
    const calc = await import('@webpob/calc');
    const invalidate = vi.spyOn(calc, 'invalidateAdvisorAssets');
    try {
      await import('./calc.worker');
      const warm = async (type: 'WARM' | 'WARM_TIMELESS', locale: 'en' | 'zh-TW') => {
        invalidate.mockClear();
        const requestId = host.postMessage.mock.calls.length + 1;
        await host.onmessage!({ data: { type, requestId, game: 'poe1', treeVersion: '3_30', locale } });
        expect(host.postMessage).toHaveBeenLastCalledWith({ type: `${type}_RESULT`, requestId });
      };
      await warm('WARM', 'en');
      expect(invalidate).toHaveBeenCalledWith('poe1');
      await warm('WARM', 'zh-TW');
      expect(invalidate.mock.calls).toEqual([['poe1']]);
      await warm('WARM', 'zh-TW');
      expect(invalidate).not.toHaveBeenCalled();
      await warm('WARM_TIMELESS', 'zh-TW');
      expect(invalidate).toHaveBeenCalledWith('poe1');
      await warm('WARM_TIMELESS', 'zh-TW');
      expect(invalidate).not.toHaveBeenCalled();
    } finally {
      invalidate.mockRestore();
    }
  }, 30000);
});
