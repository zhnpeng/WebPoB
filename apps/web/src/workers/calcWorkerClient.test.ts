import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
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
  const build = createEmptyBuild('poe2');
  const options = { jewelKey: 'heroicTragedy', socketNodeId: 344 } as const;
  const searchOptions = { ...options, scope: 'allocated' as const, desiredMods: [] };

  it('rejects a pre-aborted submission without starting either worker', async () => {
    const client = await import('./calcWorkerClient');
    const abort = new AbortController();
    abort.abort();
    await expect(client.scorePoe2TimelessModsInWorker(build, options, 'en', abort.signal)).rejects.toBe(abort.signal.reason);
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

  it.each(['abort', 'timeout', 'error', 'messageerror'] as const)('isolates %s and fences stale events while preserving the queue budget', async failure => {
    const client = await import('./calcWorkerClient');
    const calc = client.calculateBuildInWorker(build);
    const primary = current();
    const abort = new AbortController();
    const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions, 'en', abort.signal, 100);
    const rejected = expect(search).rejects.toThrow();
    const old = current();
    const staleReply = old.onmessage!, staleError = old.onerror!;
    const queued = client.scorePoe2TimelessModsInWorker(build, options, 'en', undefined, 120);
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
    staleReply({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId, modImpacts: {} } });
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

  it('uses the full 90 second PoE 2 search deadline and respawns only for a subsequent request', async () => {
    const client = await import('./calcWorkerClient');
    const search = client.searchPoe2TimelessJewelsInWorker(build, searchOptions);
    const worker = current();
    vi.advanceTimersByTime(89_999);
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

  it('prioritizes foreground searches and removes queued aborts and timeouts without disrupting active work', async () => {
    const client = await import('./calcWorkerClient');
    client.prewarmTimelessSearchWorker('poe2', build.tree.treeVersion, 'en');
    const first = client.searchPoe2TimelessJewelsInWorker(build, searchOptions, 'en');
    const worker = current();
    const snapshot = structuredClone(build);
    const scores = client.scorePoe2TimelessModsInWorker(snapshot, options);
    snapshot.notes = 'edited while queued';
    const shared = client.scorePoe2TimelessModsInWorker(structuredClone(build), { ...options });
    const controller = new AbortController();
    const cancelled = client.searchPoe2TimelessJewelsInWorker(build, searchOptions, 'en', controller.signal);
    const expired = client.scorePoe2TimelessModsInWorker(build, { ...options, socketNodeId: 2 }, 'en', undefined, 1);
    const foreground = client.searchTimelessJewelsInWorker(createEmptyBuild('poe1'), {
      socketNodeId: 1, jewelKey: 'lethalPride', scope: 'allocated', desiredMods: [],
    });
    controller.abort();
    vi.advanceTimersByTime(1);
    await expect(cancelled).rejects.toBe(controller.signal.reason);
    await expect(expired).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    const requestId = worker.requests[0]!.requestId;
    worker.onmessage?.({ data: { type: 'WARM_TIMELESS_RESULT', requestId } });
    worker.onmessage?.({ data: { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId: requestId + 1, items: [] } });
    expect(worker.requests).toHaveLength(1);
    worker.onmessage?.({ data: { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId, items: [] } });
    await first;
    expect(worker.requests[1]?.type).toBe('SEARCH_TIMELESS_JEWEL');
    worker.onmessage?.({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId: worker.requests[1]!.requestId, items: [] } });
    await foreground;
    expect(worker.requests[2]).toMatchObject({ type: 'SCORE_POE2_TIMELESS_MODS', build });
    worker.onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: worker.requests[2]!.requestId, modImpacts: {} } });
    await expect(Promise.all([scores, shared])).resolves.toEqual([{}, {}]);
    expect(worker.requests).toHaveLength(3);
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

  it('coalesces exact scores with independent aborts and deadlines until the last subscriber cancels', async () => {
    const client = await import('./calcWorkerClient');
    const a = new AbortController(), b = new AbortController();
    const first = client.scorePoe2TimelessModsInWorker(build, options, 'en', a.signal);
    const second = client.scorePoe2TimelessModsInWorker(structuredClone(build), options, 'en', b.signal);
    const short = client.scorePoe2TimelessModsInWorker(build, options, 'en', undefined, 50);
    const distinct = client.scorePoe2TimelessModsInWorker({ ...build, notes: 'changed' }, options, 'en');
    const worker = current();
    a.abort();
    await expect(first).rejects.toBe(a.signal.reason);
    vi.advanceTimersByTime(89_999);
    await expect(short).rejects.toMatchObject({ name: 'TimelessTimeoutError' });
    expect(worker.requests).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();
    b.abort();
    await expect(second).rejects.toBe(b.signal.reason);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(current()).not.toBe(worker);
    current().onmessage?.({ data: { type: 'SCORE_POE2_TIMELESS_MODS_RESULT', requestId: current().requests[0]!.requestId, modImpacts: {} } });
    await expect(distinct).resolves.toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a healthy worker after business or post errors and retries idle prewarming after failure or replacement', async () => {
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
    worker.postError = true;
    await expect(client.scorePoe2TimelessModsInWorker(build, options)).rejects.toThrow('post failed');
    worker.postError = false;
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
