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
