import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { t } from '@webpob/i18n';
import type { CalcWorkerRequest, CalcWorkerResponse, TimelessSearchOptions } from '../../workers/calc.worker';

const workers: MockWorker[] = [];
class MockWorker {
  onmessage?: (event: { data: CalcWorkerResponse }) => void;
  request?: CalcWorkerRequest;
  terminate = vi.fn();
  constructor() { workers.push(this); }
  postMessage(request: CalcWorkerRequest) { this.request = request; }
}
const build = createEmptyBuild('poe1');
const options: TimelessSearchOptions = { socketNodeId: 1, jewelKey: 'lethalPride', scope: 'allocated', desiredMods: [] };

afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); workers.length = 0; });

it('terminates a hung worker and accepts a fresh retry', async () => {
  const { searchTimelessJewelsInWorker } = await import('../../workers/calcWorkerClient');
  const { TimelessTimeoutError } = await import('@webpob/data');
  vi.stubGlobal('Worker', MockWorker);
  await expect(searchTimelessJewelsInWorker(build, options, 'en', undefined, 10)).rejects.toBeInstanceOf(TimelessTimeoutError);
  expect(workers[0]?.terminate).toHaveBeenCalledOnce();
  const retry = searchTimelessJewelsInWorker(build, options);
  const worker = workers[1]!;
  worker.onmessage?.({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId: worker.request!.requestId, items: [] } });
  await expect(retry).resolves.toEqual([]);
  const next = searchTimelessJewelsInWorker(build, options);
  expect(workers).toHaveLength(2);
  worker.onmessage?.({ data: { type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId: worker.request!.requestId, items: [] } });
  await expect(next).resolves.toEqual([]);
  expect(worker.terminate).not.toHaveBeenCalled();
});

it('cancels via AbortSignal and propagates worker LUT timeout type', async () => {
  const { searchTimelessJewelsInWorker } = await import('../../workers/calcWorkerClient');
  const { TimelessTimeoutError } = await import('@webpob/data');
  vi.stubGlobal('Worker', MockWorker);
  const abort = new AbortController();
  const search = searchTimelessJewelsInWorker(build, options, 'en', abort.signal);
  abort.abort();
  await expect(search).rejects.toMatchObject({ name: 'AbortError' });
  expect(workers[0]?.terminate).toHaveBeenCalledOnce();
  const retry = searchTimelessJewelsInWorker(build, options);
  const worker = workers[1]!;
  worker.onmessage?.({ data: { type: 'ERROR', requestId: worker.request!.requestId, message: 'timeout', name: 'TimelessTimeoutError' } });
  await expect(retry).rejects.toBeInstanceOf(TimelessTimeoutError);
});

it.each([
  ['en', 'Cancel', 'timed out'],
  ['zh-CN', '取消', '超时'],
  ['zh-TW', '取消', '逾時'],
] as const)('localizes cancel and timeout in %s', (locale, cancel, timeout) => {
  expect(t(locale, 'timeless.cancel')).toBe(cancel);
  expect(t(locale, 'timeless.timeout')).toContain(timeout);
});
