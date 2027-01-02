import type {
  Build,
  CalcOutput,
  EquipmentSlotId,
  Locale,
  NodePowerDelta,
} from '@webpob/core';
import type {
  BestDpsSkillSelection,
  RankSupportGemsOptions,
  RankedSupportRecommendation,
  RankedUniqueUpgrade,
} from '@webpob/calc';
import { isDataCdnDisabledBySearch, TimelessTimeoutError } from '@webpob/data';
import type {
  CalcWorkerRequest,
  CalcWorkerResponse,
  NodePowerHeatItem,
  TimelessSearchOptions,
  TimelessLiveMatch,
  Poe2TimelessSearchOptions,
  Poe2TimelessLiveMatch,
} from './calc.worker';
import { sameTimelessInput, type Poe2TimelessModImpact } from '../utils/poe2/poe2TimelessLiveScoring';

type TimelessRequest = Extract<CalcWorkerRequest, {
  type: 'SEARCH_TIMELESS_JEWEL' | 'SEARCH_POE2_TIMELESS_JEWEL' | 'SCORE_POE2_TIMELESS_MODS' | 'WARM_TIMELESS';
}>;
type TimelessBody = DistributiveOmit<TimelessRequest, 'requestId'>;
type TimelessResponse<T extends TimelessBody = TimelessBody> =
  Extract<CalcWorkerResponse, { type: `${T['type']}_RESULT` }>;

interface TimelessSubscriber {
  expiresAt: number;
  resolve: (response: TimelessResponse) => void;
  reject: (reason: unknown) => void;
  cleanup: () => void;
}

interface TimelessJob {
  body: TimelessBody;
  subscribers: Set<TimelessSubscriber>;
}

// Hard cancellation must never interrupt the primary calculation worker.
let timelessWorker: Worker | undefined;
let timelessGeneration = 0;
let running: { job: TimelessJob; requestId: number } | undefined;
const timelessQueue: TimelessJob[] = [];
const warmKeys = new Set<string>();

function warmKey(body: TimelessBody): string {
  const { game, treeVersion } = 'build' in body
    ? { game: body.build.game, treeVersion: body.build.tree.treeVersion }
    : body;
  return `${game}:${treeVersion ?? ''}:${body.locale ?? ''}`;
}

function discardTimelessWorker() {
  timelessGeneration++;
  warmKeys.clear();
  const worker = timelessWorker;
  timelessWorker = undefined;
  if (worker) {
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
  }
}

function finishTimeless(result: { response: TimelessResponse } | { error: unknown }) {
  const job = running?.job;
  running = undefined;
  if (!job) return;
  const now = Date.now();
  if ('response' in result) warmKeys.add(warmKey(job.body));
  for (const subscriber of job.subscribers) {
    subscriber.cleanup();
    if (now >= subscriber.expiresAt) subscriber.reject(new TimelessTimeoutError());
    else if ('error' in result) subscriber.reject(result.error);
    else if (result.response.type === 'SCORE_POE2_TIMELESS_MODS_RESULT') {
      subscriber.resolve({ ...result.response, modImpacts: structuredClone(result.response.modImpacts) });
    } else subscriber.resolve(result.response);
  }
  job.subscribers.clear();
  dispatchTimeless();
}

function getTimelessWorker(): Worker {
  if (timelessWorker) return timelessWorker;
  const worker = new Worker(new URL('./calc.worker.ts', import.meta.url), { type: 'module' });
  timelessWorker = worker;
  const generation = timelessGeneration;
  const fail = (error: Error) => {
    if (generation !== timelessGeneration) return;
    discardTimelessWorker();
    finishTimeless({ error });
  };
  worker.onerror = event => fail(new Error(event.message || 'Calc worker error'));
  worker.onmessageerror = () => fail(new Error('Timeless worker response could not be decoded'));
  worker.onmessage = ({ data }: MessageEvent<CalcWorkerResponse>) => {
    if (generation !== timelessGeneration || !running || running.requestId !== data.requestId) return;
    if (data.type === 'ERROR') {
      if (data.name === 'TimelessTimeoutError') fail(new TimelessTimeoutError());
      else finishTimeless({ error: new Error(data.message) });
    } else if (data.type === `${running.job.body.type}_RESULT`) {
      finishTimeless({ response: data as TimelessResponse });
    }
  };
  try {
    if (isDataCdnDisabledBySearch()) {
      worker.postMessage({ type: 'CONFIG_DATA_CDN', requestId: 0, forceDisable: true } satisfies CalcWorkerRequest);
    }
  } catch (error) {
    discardTimelessWorker();
    throw error;
  }
  return worker;
}

function dispatchTimeless() {
  while (!running && timelessQueue.length) {
    const job = timelessQueue.shift()!;
    // The previous reply can arrive before an already-due timer gets a turn.
    const now = Date.now();
    for (const subscriber of job.subscribers) {
      if (subscriber.expiresAt > now) continue;
      job.subscribers.delete(subscriber);
      subscriber.cleanup();
      subscriber.reject(new TimelessTimeoutError());
    }
    if (!job.subscribers.size) continue;
    const requestId = ++seq;
    running = { job, requestId };
    try {
      getTimelessWorker().postMessage({ ...job.body, requestId } satisfies CalcWorkerRequest);
    } catch (error) {
      // A single uncloneable message does not invalidate a healthy worker.
      finishTimeless({ error });
    }
  }
}

function requestTimeless<T extends TimelessBody>(
  request: T,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<TimelessResponse<T>> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    if (typeof Worker === 'undefined') throw new Error('Web Worker is unavailable in this environment');
    const expiresAt = Date.now() + timeoutMs;
    // Preserve postMessage's submission-time snapshot even when waiting in the queue.
    const scoring = request.type === 'SCORE_POE2_TIMELESS_MODS';
    const shared = scoring
      ? [running?.job, ...timelessQueue].find(job => job?.body.type === request.type && sameTimelessInput(job.body, request))
      : undefined;
    const job: TimelessJob = shared ?? {
      body: running || scoring ? structuredClone(request) : request,
      subscribers: new Set(),
    };
    const cancel = (reason: unknown) => {
      if (!job.subscribers.delete(subscriber)) return;
      subscriber.cleanup();
      reject(reason);
      if (job.subscribers.size) return;
      if (running?.job === job) {
        discardTimelessWorker();
        running = undefined;
        dispatchTimeless();
      } else {
        timelessQueue.splice(timelessQueue.indexOf(job), 1);
      }
    };
    const abort = () => cancel(signal?.reason);
    const timer = setTimeout(() => cancel(new TimelessTimeoutError()), Math.max(0, expiresAt - Date.now()));
    const subscriber: TimelessSubscriber = {
      expiresAt,
      resolve: response => resolve(response as TimelessResponse<T>),
      reject,
      cleanup: () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      },
    };
    signal?.addEventListener('abort', abort, { once: true });
    job.subscribers.add(subscriber);
    if (shared) return;
    const background = timelessQueue.findIndex(entry => entry.body.type === 'SCORE_POE2_TIMELESS_MODS');
    if (request.type.startsWith('SEARCH_') && background !== -1) timelessQueue.splice(background, 0, job);
    else timelessQueue.push(job);
    // Preempt speculative hydration only after the search has secured its queue position.
    if (request.type.startsWith('SEARCH_') && running?.job.body.type === 'WARM_TIMELESS') {
      discardTimelessWorker();
      finishTimeless({ error: new Error('Prewarm superseded by search') });
    } else dispatchTimeless();
  });
}

/** Schedule only speculative work. A real search or score hydrates the same assets. */
export function prewarmTimelessSearchWorker(game: Build['game'], treeVersion?: string, locale?: Locale) {
  if (typeof Worker === 'undefined') return;
  const warm = () => {
    if (game === 'poe2') {
      prewarmPoe2TimelessWorker(treeVersion, locale);
      return;
    }
    const body = { type: 'WARM_TIMELESS', game, treeVersion, locale } as const;
    if (running || timelessQueue.length || warmKeys.has(warmKey(body))) return;
    void requestTimeless(body, undefined, 90_000).catch(() => { /* Retry on demand. */ });
  };
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(warm);
    return () => cancelIdleCallback(id);
  }
  const timer = setTimeout(warm, 0);
  return () => clearTimeout(timer);
}

export function searchTimelessJewelsInWorker(
  build: Build,
  options: TimelessSearchOptions,
  locale?: Locale,
  signal?: AbortSignal,
  timeoutMs = 30_000,
): Promise<TimelessLiveMatch[]> {
  return requestTimeless({ type: 'SEARCH_TIMELESS_JEWEL', build, options, locale }, signal, timeoutMs)
    .then(response => response.items);
}

export function searchPoe2TimelessJewelsInWorker(
  build: Build,
  options: Poe2TimelessSearchOptions,
  locale?: Locale,
  signal?: AbortSignal,
  timeoutMs = 120_000,
): Promise<Poe2TimelessLiveMatch[]> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    // Explicit Search immediately drops any waiting background score that has not entered the worker yet.
    dropQueuedPoe2Score(new Error('Background PoE 2 Timeless scoring superseded by search'));
    // Preempt a stalled speculative WARM_TIMELESS if no real score or search is active on the worker.
    if (
      poe2WorkerState &&
      poe2ActiveWarm?.state === poe2WorkerState &&
      !poe2WorkerState.activeScore &&
      poe2WorkerState.activeSearches.size === 0
    ) {
      resetPoe2TimelessWorker(poe2WorkerState, new Error('Prewarm superseded by search'));
    }

    const needsImpacts = (options.rankBy === 'dps' || options.rankBy === 'ehp') && !options.modImpacts;
    const key = needsImpacts
      ? poe2ScoreCacheKey(build, {
          jewelKey: options.jewelKey,
          socketNodeId: options.socketNodeId,
          desecratedPassiveGrants: options.jewelKey === 'undyingHate' ? options.desecratedPassiveGrants : undefined,
        }, locale)
      : null;

    if (key) {
      const cached = getCachedPoe2Score(key);
      if (cached) {
        dispatchPoe2Search(
          { type: 'SEARCH_POE2_TIMELESS_JEWEL', build, options: { ...options, modImpacts: cached }, locale },
          signal,
          timeoutMs,
          resolve,
          reject,
        );
        return;
      }
      const active = poe2WorkerState?.activeScore;
      if (active && sameTimelessInput(active.key, key)) {
        // Reuse the identical in-flight score on the warm worker instead of recomputing all notables.
        const state = active.state;
        const startMs = Date.now();
        let settled = false;
        const waitToken = Symbol('poe2SearchWait');
        state.activeSearches.add(waitToken);
        const releaseSearchWait = () => {
          state.activeSearches.delete(waitToken);
        };
        const onAbort = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          active.waiters.delete(waiter);
          releaseSearchWait();
          resetPoe2TimelessWorker(state, signal?.reason);
          reject(signal?.reason);
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          active.waiters.delete(waiter);
          releaseSearchWait();
          resetPoe2TimelessWorker(state, new TimelessTimeoutError());
          reject(new TimelessTimeoutError());
        }, timeoutMs);
        const waiter = {
          onResult(modImpacts: Record<string, Poe2TimelessModImpact>) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            active.waiters.delete(waiter);
            const elapsed = Date.now() - startMs;
            if (elapsed >= timeoutMs) {
              releaseSearchWait();
              resetPoe2TimelessWorker(state, new TimelessTimeoutError());
              reject(new TimelessTimeoutError());
              return;
            }
            const remaining = Math.max(1, timeoutMs - elapsed);
            // Dispatch first so same-worker activeSearches stays non-empty across the handoff into SEARCH,
            // while releasing waitToken only from this waiter's original worker state.
            dispatchPoe2Search(
              { type: 'SEARCH_POE2_TIMELESS_JEWEL', build, options: { ...options, modImpacts }, locale },
              signal,
              remaining,
              resolve,
              reject,
            );
            releaseSearchWait();
          },
          onError(error: unknown) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            active.waiters.delete(waiter);
            releaseSearchWait();
            reject(error);
          },
        };
        active.waiters.add(waiter);
        signal?.addEventListener('abort', onAbort, { once: true });
        return;
      }
    }

    dispatchPoe2Search(
      { type: 'SEARCH_POE2_TIMELESS_JEWEL', build, options, locale },
      signal,
      timeoutMs,
      resolve,
      reject,
    );
  });
}

export function scorePoe2TimelessModsInWorker(
  build: Build,
  options: Pick<Poe2TimelessSearchOptions, 'jewelKey' | 'socketNodeId' | 'desecratedPassiveGrants'>,
  locale?: Locale,
  signal?: AbortSignal,
  timeoutMs = 60_000,
): Promise<Record<string, Poe2TimelessModImpact>> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const key = poe2ScoreCacheKey(build, options, locale);
    const cached = getCachedPoe2Score(key);
    if (cached) {
      resolve(cached);
      return;
    }

    // Reuse an identical in-flight score already running on the warm worker.
    const activeScore = poe2WorkerState?.activeScore;
    if (activeScore && sameTimelessInput(activeScore.key, key)) {
      subscribeToActivePoe2Score(activeScore, signal, timeoutMs, resolve, reject);
      return;
    }

    // At most one background SCORE runs on the worker at a time; newer changes coalesce in JS
    // so obsolete score requests never stack ahead of explicit Search.
    if (hasActivePoe2Work()) {
      dropQueuedPoe2Score(new Error('Superseded by newer PoE 2 Timeless scoring request'));
      const deadline = Date.now() + timeoutMs;
      const snapshotRequest = structuredClone({ type: 'SCORE_POE2_TIMELESS_MODS', build, options, locale } as const);
      const queued: QueuedPoe2Score = {
        key,
        request: snapshotRequest,
        signal,
        deadline,
        timer: setTimeout(() => {
          if (poe2QueuedScore !== queued) return;
          const state = poe2WorkerState;
          if (state && state.activeSearches.size === 0 && (state.activeScore?.waiters.size ?? 0) === 0 && !poe2ActiveWarm) {
            resetPoe2TimelessWorker(state, new TimelessTimeoutError());
          } else {
            dropQueuedPoe2Score(new TimelessTimeoutError());
          }
        }, timeoutMs),
        resolve,
        reject,
        cancel() {
          if (poe2QueuedScore === queued) {
            poe2QueuedScore = null;
            clearTimeout(queued.timer);
          }
          signal?.removeEventListener('abort', queued.cancel);
          reject(signal?.reason);
        },
      };
      poe2QueuedScore = queued;
      signal?.addEventListener('abort', queued.cancel, { once: true });
      return;
    }

    startActivePoe2Score(key, { type: 'SCORE_POE2_TIMELESS_MODS', build, options, locale }, signal, timeoutMs, resolve, reject);
  });
}

interface Poe2ScoreCacheInput {
  jewelKey: Poe2TimelessSearchOptions['jewelKey'];
  socketNodeId: number;
  grants: string[] | undefined;
  locale: string;
  build: Build;
}

const POE2_SCORE_CACHE_LIMIT = 8;
const poe2ScoreCache: Array<{ key: Poe2ScoreCacheInput; value: Record<string, Poe2TimelessModImpact> }> = [];

function poe2ScoreCacheKey(
  build: Build,
  options: Pick<Poe2TimelessSearchOptions, 'jewelKey' | 'socketNodeId' | 'desecratedPassiveGrants'>,
  locale?: Locale,
): Poe2ScoreCacheInput {
  const grants =
    options.jewelKey === 'undyingHate' && options.desecratedPassiveGrants !== undefined
      ? [...options.desecratedPassiveGrants]
      : undefined;
  return {
    jewelKey: options.jewelKey,
    socketNodeId: options.socketNodeId,
    grants,
    locale: locale ?? '',
    build: structuredClone(build),
  };
}

function getCachedPoe2Score(key: Poe2ScoreCacheInput): Record<string, Poe2TimelessModImpact> | undefined {
  const idx = poe2ScoreCache.findIndex(entry => sameTimelessInput(entry.key, key));
  if (idx < 0) return undefined;
  const hit = poe2ScoreCache.splice(idx, 1)[0]!;
  poe2ScoreCache.push(hit);
  return structuredClone(hit.value);
}

function putCachedPoe2Score(key: Poe2ScoreCacheInput, value: Record<string, Poe2TimelessModImpact>): void {
  const idx = poe2ScoreCache.findIndex(entry => sameTimelessInput(entry.key, key));
  if (idx >= 0) poe2ScoreCache.splice(idx, 1);
  poe2ScoreCache.push({ key: structuredClone(key), value: structuredClone(value) });
  while (poe2ScoreCache.length > POE2_SCORE_CACHE_LIMIT) {
    poe2ScoreCache.shift();
  }
}

interface ActivePoe2ScoreWaiter {
  onResult: (result: Record<string, Poe2TimelessModImpact>) => void;
  onError: (error: unknown) => void;
}

interface ActivePoe2Score {
  requestId: number;
  state: Poe2TimelessWorkerState;
  key: Poe2ScoreCacheInput;
  waiters: Set<ActivePoe2ScoreWaiter>;
}

interface Poe2TimelessWorkerState {
  worker: Worker;
  activeScore: ActivePoe2Score | null;
  activeSearches: Set<symbol>;
  pending: Map<number, {
    receive: (msg: AnySuccessResponse) => void;
    fail: (error: unknown) => void;
  }>;
}

interface QueuedPoe2Score {
  key: Poe2ScoreCacheInput;
  request: DistributiveOmit<Extract<CalcWorkerRequest, { type: 'SCORE_POE2_TIMELESS_MODS' }>, 'requestId'>;
  signal?: AbortSignal;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (value: Record<string, Poe2TimelessModImpact>) => void;
  reject: (error: unknown) => void;
  cancel: () => void;
}

let poe2WorkerState: Poe2TimelessWorkerState | null = null;
let poe2QueuedScore: QueuedPoe2Score | null = null;
let poe2ActiveWarm: { requestId: number; state: Poe2TimelessWorkerState; key: string } | null = null;
const poe2WarmKeys = new Set<string>();

function poe2WarmKey(treeVersion?: string, locale?: Locale): string {
  return `poe2:${treeVersion ?? ''}:${locale ?? ''}`;
}

function prewarmPoe2TimelessWorker(treeVersion?: string, locale?: Locale): void {
  const key = poe2WarmKey(treeVersion, locale);
  if (hasActivePoe2Work() || poe2QueuedScore || poe2ActiveWarm || poe2WarmKeys.has(key)) return;
  let state: Poe2TimelessWorkerState;
  try {
    state = getPoe2TimelessWorkerState();
  } catch {
    return;
  }
  const requestId = ++seq;
  poe2ActiveWarm = { requestId, state, key };
  state.pending.set(requestId, {
    fail() {
      state.pending.delete(requestId);
      if (poe2ActiveWarm?.requestId === requestId) poe2ActiveWarm = null;
      flushQueuedPoe2Score();
    },
    receive(msg) {
      if (msg.type !== 'WARM_TIMELESS_RESULT') return;
      state.pending.delete(requestId);
      if (poe2ActiveWarm?.requestId === requestId) poe2ActiveWarm = null;
      poe2WarmKeys.add(key);
      flushQueuedPoe2Score();
    },
  });
  try {
    state.worker.postMessage({ type: 'WARM_TIMELESS', requestId, game: 'poe2', treeVersion, locale } satisfies CalcWorkerRequest);
  } catch (error) {
    resetPoe2TimelessWorker(state, error);
  }
}

function hasActivePoe2Work(): boolean {
  return Boolean(poe2WorkerState && (poe2WorkerState.activeScore || poe2WorkerState.activeSearches.size > 0 || poe2ActiveWarm?.state === poe2WorkerState));
}

function dropQueuedPoe2Score(reason: unknown): void {
  if (!poe2QueuedScore) return;
  const queued = poe2QueuedScore;
  poe2QueuedScore = null;
  clearTimeout(queued.timer);
  queued.signal?.removeEventListener('abort', queued.cancel);
  queued.reject(reason);
}

function flushQueuedPoe2Score(): void {
  if (hasActivePoe2Work() || !poe2QueuedScore) return;
  const next = poe2QueuedScore;
  poe2QueuedScore = null;
  clearTimeout(next.timer);
  next.signal?.removeEventListener('abort', next.cancel);
  if (next.signal?.aborted) {
    next.reject(next.signal.reason);
    return;
  }
  const cached = getCachedPoe2Score(next.key);
  if (cached) {
    next.resolve(cached);
    return;
  }
  const now = Date.now();
  if (now >= next.deadline) {
    next.reject(new TimelessTimeoutError());
    return;
  }
  startActivePoe2Score(next.key, next.request, next.signal, next.deadline - now, next.resolve, next.reject);
}

function subscribeToActivePoe2Score(
  active: ActivePoe2Score,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  resolve: (value: Record<string, Poe2TimelessModImpact>) => void,
  reject: (error: unknown) => void,
): void {
  let settled = false;
  const expiresAt = Date.now() + timeoutMs;
  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    active.waiters.delete(waiter);
  };
  const cancel = () => {
    if (settled) return;
    settled = true;
    cleanup();
    reject(signal?.reason);
  };
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    cleanup();
    const timeoutErr = new TimelessTimeoutError();
    reject(timeoutErr);
    // Only reset the worker if no other caller (such as an explicit Search with a longer deadline)
    // is still waiting on this in-flight score.
    if (active.waiters.size === 0 && active.state.activeSearches.size === 0) {
      resetPoe2TimelessWorker(active.state, timeoutErr);
    }
  }, Math.max(0, expiresAt - Date.now()));
  const waiter: ActivePoe2ScoreWaiter = {
    onResult(result) {
      if (settled) return;
      settled = true;
      cleanup();
      if (Date.now() >= expiresAt) {
        reject(new TimelessTimeoutError());
        return;
      }
      resolve(structuredClone(result));
    },
    onError(error) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    },
  };
  active.waiters.add(waiter);
  signal?.addEventListener('abort', cancel, { once: true });
}

function startActivePoe2Score(
  key: Poe2ScoreCacheInput,
  request: DistributiveOmit<Extract<CalcWorkerRequest, { type: 'SCORE_POE2_TIMELESS_MODS' }>, 'requestId'>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  resolve: (value: Record<string, Poe2TimelessModImpact>) => void,
  reject: (error: unknown) => void,
): void {
  let state: Poe2TimelessWorkerState;
  try {
    state = getPoe2TimelessWorkerState();
  } catch (error) {
    reject(error);
    return;
  }
  const requestId = ++seq;
  const active: ActivePoe2Score = { requestId, state, key, waiters: new Set() };
  state.activeScore = active;
  subscribeToActivePoe2Score(active, signal, timeoutMs, resolve, reject);

  const settleAll = (fn: (waiter: ActivePoe2ScoreWaiter) => void) => {
    state.pending.delete(requestId);
    if (state.activeScore === active) state.activeScore = null;
    const waiters = [...active.waiters];
    active.waiters.clear();
    for (const waiter of waiters) fn(waiter);
    flushQueuedPoe2Score();
  };

  state.pending.set(requestId, {
    fail(error) {
      settleAll(waiter => waiter.onError(error));
    },
    receive(msg) {
      if (msg.type !== 'SCORE_POE2_TIMELESS_MODS_RESULT') return;
      poe2WarmKeys.add(poe2WarmKey(request.build.tree.treeVersion, request.locale));
      putCachedPoe2Score(key, msg.modImpacts);
      settleAll(waiter => waiter.onResult(msg.modImpacts));
    },
  });

  try {
    state.worker.postMessage({ ...request, requestId } satisfies CalcWorkerRequest);
  } catch (error) {
    resetPoe2TimelessWorker(state, error);
  }
}

function dispatchPoe2Search(
  request: DistributiveOmit<Extract<CalcWorkerRequest, { type: 'SEARCH_POE2_TIMELESS_JEWEL' }>, 'requestId'>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  resolve: (items: Poe2TimelessLiveMatch[]) => void,
  reject: (error: unknown) => void,
): void {
  if (signal?.aborted) {
    reject(signal.reason);
    return;
  }
  let state: Poe2TimelessWorkerState;
  try {
    state = getPoe2TimelessWorkerState();
  } catch (error) {
    reject(error);
    return;
  }
  const requestId = ++seq;
  const searchToken = Symbol('poe2Search');
  state.activeSearches.add(searchToken);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    state.activeSearches.delete(searchToken);
    state.pending.delete(requestId);
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  };
  const fail = (error: unknown) => {
    cleanup();
    reject(error);
    flushQueuedPoe2Score();
  };
  const cancel = () => {
    resetPoe2TimelessWorker(state, signal?.reason);
  };
  const timer = setTimeout(() => resetPoe2TimelessWorker(state, new TimelessTimeoutError()), timeoutMs);
  state.pending.set(requestId, {
    fail,
    receive(msg) {
      if (msg.type !== 'SEARCH_POE2_TIMELESS_JEWEL_RESULT') return;
      poe2WarmKeys.add(poe2WarmKey(request.build.tree.treeVersion, request.locale));
      cleanup();
      resolve(msg.items);
      flushQueuedPoe2Score();
    },
  });
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    state.worker.postMessage({ ...request, requestId } satisfies CalcWorkerRequest);
  } catch (error) {
    resetPoe2TimelessWorker(state, error);
  }
}

function resetPoe2TimelessWorker(state: Poe2TimelessWorkerState, error: unknown): void {
  if (poe2WorkerState !== state) return;
  poe2WorkerState = null;
  poe2WarmKeys.clear();
  if (poe2ActiveWarm?.state === state) poe2ActiveWarm = null;
  state.activeScore = null;
  state.activeSearches.clear();
  state.worker.onmessage = state.worker.onerror = state.worker.onmessageerror = null;
  state.worker.terminate();
  dropQueuedPoe2Score(error);
  const pendingEntries = [...state.pending.values()];
  state.pending.clear();
  for (const pending of pendingEntries) pending.fail(error);
}

function getPoe2TimelessWorkerState(): Poe2TimelessWorkerState {
  if (poe2WorkerState) return poe2WorkerState;
  if (typeof Worker === 'undefined') throw new Error('Web Worker is unavailable in this environment');

  const worker = new Worker(new URL('./calc.worker.ts', import.meta.url), { type: 'module' });
  const state: Poe2TimelessWorkerState = {
    worker,
    activeScore: null,
    activeSearches: new Set(),
    pending: new Map(),
  };
  poe2WorkerState = state;
  worker.onmessage = (event: MessageEvent<CalcWorkerResponse>) => {
    if (poe2WorkerState !== state) return;
    const msg = event.data;
    const pending = state.pending.get(msg.requestId);
    if (!pending) return;
    if (msg.type === 'ERROR') {
      if (msg.name === 'TimelessTimeoutError') resetPoe2TimelessWorker(state, new TimelessTimeoutError());
      else pending.fail(new Error(msg.message));
    } else {
      pending.receive(msg);
    }
  };
  worker.onerror = event => resetPoe2TimelessWorker(state, new Error(event.message || 'Calc worker error'));
  worker.onmessageerror = () => resetPoe2TimelessWorker(state, new Error('Calculation worker response could not be decoded'));
  try {
    if (isDataCdnDisabledBySearch()) {
      worker.postMessage({ type: 'CONFIG_DATA_CDN', requestId: 0, forceDisable: true } satisfies CalcWorkerRequest);
    }
  } catch (error) {
    resetPoe2TimelessWorker(state, error);
    throw error;
  }
  return state;
}

let workerInstance: Worker | null = null;
let seq = 0;

type AnySuccessResponse = Exclude<CalcWorkerResponse, { type: 'ERROR' }>;
type BackgroundLane = 'NODE_POWER' | 'HEATMAP';

function isBackgroundLane(type: CalcWorkerRequest['type']): type is BackgroundLane {
  return type === 'NODE_POWER' || type === 'HEATMAP';
}

interface PendingEntry {
  requestType: CalcWorkerRequest['type'];
  resolve: (res: AnySuccessResponse) => void;
  reject: (err: Error) => void;
  timeoutMs: number;
  expiresAt: number;
}

interface DeferredBackgroundEntry {
  reqBody: DistributiveOmit<CalcWorkerRequest, 'requestId'>;
  resolve: (res: AnySuccessResponse) => void;
  reject: (err: Error) => void;
}

const pending = new Map<number, PendingEntry>();
const deferredBackground = new Map<BackgroundLane, DeferredBackgroundEntry>();
let activePrimaryCount = 0;
const activeBackgroundTypes = new Set<BackgroundLane>();

// A shared worker can queue ordinary requests behind expensive rankings/batches.
// Bound time without a response, using the largest outstanding operation's budget;
// submissions alone never reset the clock. No retry or main-thread fallback occurs.
const ORDINARY_TIMEOUT_MS = 120_000;
const EXPENSIVE_TIMEOUT_MS = 600_000;
// Responses from other requests cannot keep a stuck request alive indefinitely.
// This generous absolute cap includes time queued behind expensive operations.
const MAX_REQUEST_LIFETIME_MS = 1_800_000;
let lastResponseAt = 0;
let watchdog: ReturnType<typeof setTimeout> | undefined;

function failWorker(worker: Worker, error: Error): void {
  if (workerInstance !== worker) return;
  workerInstance = null;
  clearTimeout(watchdog);
  watchdog = undefined;
  worker.onmessage = worker.onerror = worker.onmessageerror = null;
  worker.terminate();
  const affected = [...pending.values()];
  const deferred = [...deferredBackground.values()];
  pending.clear();
  deferredBackground.clear();
  activePrimaryCount = 0;
  activeBackgroundTypes.clear();
  warmedWorkerKeys.clear();
  inFlightSupportRanks.clear();
  for (const entry of affected) entry.reject(error);
  for (const entry of deferred) entry.reject(error);
}

function armWatchdog(worker: Worker): void {
  clearTimeout(watchdog);
  watchdog = undefined;
  if (!pending.size) return;
  const budget = Math.max(...Array.from(pending.values(), entry => entry.timeoutMs));
  const deadline = Math.min(lastResponseAt + budget,
    ...Array.from(pending.values(), entry => entry.expiresAt));
  watchdog = setTimeout(() => failWorker(worker, new Error('Calculation worker response timed out')),
    Math.max(0, deadline - Date.now()));
}

function dispatchToWorker(
  worker: Worker,
  reqBody: DistributiveOmit<CalcWorkerRequest, 'requestId'>,
  resolve: (res: AnySuccessResponse) => void,
  reject: (err: Error) => void,
): void {
  const requestId = ++seq;
  if (!pending.size) lastResponseAt = Date.now();
  if (isBackgroundLane(reqBody.type)) {
    activeBackgroundTypes.add(reqBody.type);
  } else {
    activePrimaryCount += 1;
  }
  pending.set(requestId, {
    requestType: reqBody.type,
    resolve,
    reject,
    timeoutMs: ['CALC_BATCH', 'HEATMAP', 'RANK_SUPPORTS', 'RANK_UNIQUES', 'PICK_BEST_SKILL'].includes(reqBody.type)
      ? EXPENSIVE_TIMEOUT_MS : ORDINARY_TIMEOUT_MS,
    expiresAt: Date.now() + MAX_REQUEST_LIFETIME_MS,
  });
  armWatchdog(worker);
  try {
    worker.postMessage({ ...reqBody, requestId } as CalcWorkerRequest);
  } catch (error) {
    failWorker(worker, error instanceof Error ? error : new Error(String(error)));
  }
}

function drainDeferredBackground(worker: Worker): void {
  if (workerInstance !== worker || activePrimaryCount > 0) return;
  // Prioritize lightweight hover NODE_POWER ahead of heavier batch HEATMAP.
  for (const lane of ['NODE_POWER', 'HEATMAP'] as const) {
    if (workerInstance !== worker || activePrimaryCount > 0) return;
    if (activeBackgroundTypes.has(lane)) continue;
    const queued = deferredBackground.get(lane);
    if (!queued) continue;
    deferredBackground.delete(lane);
    dispatchToWorker(worker, queued.reqBody, queued.resolve, queued.reject);
  }
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    const worker = new Worker(new URL('./calc.worker.ts', import.meta.url), {
      type: 'module',
    });
    // Cache only after configuration succeeds, so a failed boot cannot poison retries.
    try {
      if (isDataCdnDisabledBySearch()) worker.postMessage({
        type: 'CONFIG_DATA_CDN',
        requestId: 0,
        forceDisable: true,
      } satisfies CalcWorkerRequest);
    } catch (error) {
      worker.terminate();
      throw error;
    }
    workerInstance = worker;
    worker.onmessage = (ev: MessageEvent<CalcWorkerResponse>) => {
      if (workerInstance !== worker) return;
      const msg = ev.data;
      const entry = pending.get(msg.requestId);
      if (!entry) return;
      pending.delete(msg.requestId);
      if (isBackgroundLane(entry.requestType)) {
        activeBackgroundTypes.delete(entry.requestType);
      } else {
        activePrimaryCount = Math.max(0, activePrimaryCount - 1);
      }
      lastResponseAt = Date.now();
      armWatchdog(worker);
      if (msg.type === 'ERROR') {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg);
      }
      drainDeferredBackground(worker);
    };
    worker.onerror = err => failWorker(worker, new Error(err.message || 'Calc worker error'));
    worker.onmessageerror = () => failWorker(worker, new Error('Calculation worker response could not be decoded'));
  }
  return workerInstance;
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

async function sendRequest<TRes extends AnySuccessResponse>(
  reqBody: DistributiveOmit<CalcWorkerRequest, 'requestId'>,
): Promise<TRes> {
  const worker = getWorker();
  if (!worker) {
    return Promise.reject(new Error('Web Worker is unavailable in this environment'));
  }
  return new Promise<TRes>((resolve, reject) => {
    const typedResolve = (res: AnySuccessResponse) => resolve(res as TRes);
    if (isBackgroundLane(reqBody.type)) {
      if (activePrimaryCount > 0 || activeBackgroundTypes.has(reqBody.type)) {
        const previous = deferredBackground.get(reqBody.type);
        if (previous) {
          previous.reject(new Error('Calculation request superseded by a newer update'));
        }
        deferredBackground.set(reqBody.type, {
          reqBody,
          resolve: typedResolve,
          reject,
        });
        return;
      }
    }
    dispatchToWorker(worker, reqBody, typedResolve, reject);
  });
}

const warmedWorkerKeys = new Map<string, Promise<unknown>>();

/**
 * Spawns the calc Web Worker immediately at app boot so the browser downloads
 * and parses the worker bundle off the main thread in parallel with initial render.
 */
export function bootCalcWorkerEarly(): void {
  // Boot is speculative: request consumers handle/report failures when needed.
  try { getWorker(); } catch { /* A later request can start a fresh worker. */ }
}

/**
 * Boots the calc Web Worker early and warms non-racing metadata datasets in parallel
 * with main-thread Stage 1 loading (tree + gems), eliminating the cold-load serial waterfall.
 */
export function warmCalcWorker(game: Build['game'], treeVersion?: string, locale?: Locale): void {
  if (typeof Worker === 'undefined') return;
  const key = `${game}:${treeVersion ?? ''}:${locale ?? ''}`;
  if (warmedWorkerKeys.has(key)) return;
  const task = sendRequest<Extract<CalcWorkerResponse, { type: 'WARM_RESULT' }>>({
    type: 'WARM',
    game,
    treeVersion,
    locale,
  });
  warmedWorkerKeys.set(key, task);
  void task.catch(() => {
    if (warmedWorkerKeys.get(key) === task) warmedWorkerKeys.delete(key);
  });
}

/**
 * Computes full build offence/defence/breakdowns inside the background Web Worker
 * so the main UI bundle never downloads a duplicate ~1 MB copy of `@webpob/calc`.
 */
export async function calculateBuildInWorker(
  build: Build,
  locale?: Locale,
): Promise<CalcOutput> {
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      return mod.calculateBuild(build);
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'CALC_BUILD_RESULT' }>>({
    type: 'CALC_BUILD',
    build,
    locale,
  });
  return res.output;
}

export async function calculateBatchInWorker(
  builds: Array<{ key: string; build: Build }>,
  locale?: Locale,
): Promise<Record<string, CalcOutput>> {
  if (builds.length === 0) return {};
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      const out: Record<string, CalcOutput> = {};
      for (const b of builds) out[b.key] = mod.calculateBuild(b.build);
      return out;
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'CALC_BATCH_RESULT' }>>({
    type: 'CALC_BATCH',
    builds,
    locale,
  });
  return res.outputs;
}

export async function computeNodePowerInWorker(
  build: Build,
  nodeId: number,
  locale?: Locale,
): Promise<NodePowerDelta> {
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      return mod.computeNodePower(build, nodeId);
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'NODE_POWER_RESULT' }>>({
    type: 'NODE_POWER',
    build,
    nodeId,
    locale,
  });
  return res.delta;
}

/**
 * Offloads batch NodePower heatmap scoring across candidate Notables/Keystones
 * into a dedicated background Web Worker so the passive tree canvas stays 60fps.
 */
export async function computeHeatmapInWorker(
  build: Build,
  candidateNodeIds: number[],
  locale?: Locale,
): Promise<{ items: NodePowerHeatItem[]; durationMs: number }> {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'HEATMAP_RESULT' }>>({
    type: 'HEATMAP',
    build,
    candidateNodeIds,
    locale,
  });
  return { items: res.items, durationMs: res.durationMs };
}

// Coalesce only in-flight requests here. The worker owns completed rankings and
// can invalidate them when its data registries change.
type SupportRequest = Extract<CalcWorkerRequest, { type: 'RANK_SUPPORTS' }>;
const inFlightSupportRanks = new Map<Omit<SupportRequest, 'requestId'>, Promise<RankedSupportRecommendation[]>>();

export async function rankSupportGemsInWorker(
  build: Build,
  groupId: string,
  limit = 8,
  locale?: Locale,
  options?: RankSupportGemsOptions,
): Promise<RankedSupportRecommendation[]> {
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      return mod.rankSupportGemsForGroup(build, groupId, limit, options);
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const request = { type: 'RANK_SUPPORTS', build, groupId, limit, options, locale } as const;
  for (const [snapshot, pending] of inFlightSupportRanks) {
    if (sameTimelessInput(snapshot, request)) return structuredClone(await pending);
  }
  const snapshot = structuredClone(request);
  const task = sendRequest<Extract<CalcWorkerResponse, { type: 'RANK_SUPPORTS_RESULT' }>>(snapshot)
    .then(res => res.items)
    .finally(() => inFlightSupportRanks.delete(snapshot));
  // Bound retained snapshots even if many distinct rankings queue behind one long calculation.
  if (inFlightSupportRanks.size >= 24) inFlightSupportRanks.delete(inFlightSupportRanks.keys().next().value!);
  inFlightSupportRanks.set(snapshot, task);
  return structuredClone(await task);
}

export async function rankUniqueUpgradesInWorker(
  build: Build,
  slot: EquipmentSlotId,
  sortBy: 'dps' | 'ehp' = 'dps',
  limit = 8,
  locale?: Locale,
): Promise<RankedUniqueUpgrade[]> {
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      return mod.rankUniqueUpgradesForSlot(build, slot, sortBy, limit);
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'RANK_UNIQUES_RESULT' }>>({
    type: 'RANK_UNIQUES',
    build,
    slot,
    sortBy,
    limit,
    locale,
  });
  return res.items;
}

export async function checkItemPasteInWorker(
  build: Build,
  globalLines: string[],
  locale?: Locale,
): Promise<{ parsedGlobalCount: number; output: CalcOutput }> {
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      const parsedGlobalCount = globalLines.filter(
        (line) => mod.parseModLine(line, 'Check', { game: build.game }).length > 0,
      ).length;
      return { parsedGlobalCount, output: mod.calculateBuild(build) };
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'CHECK_ITEM_PASTE_RESULT' }>>({
    type: 'CHECK_ITEM_PASTE',
    build,
    globalLines,
    locale,
  });
  return { parsedGlobalCount: res.parsedGlobalCount, output: res.output };
}

export async function pickBestSkillInWorker(
  build: Build,
  locale?: Locale,
): Promise<BestDpsSkillSelection> {
  if (typeof Worker === 'undefined') {
    if (import.meta.env.MODE === 'test') {
      const mod = await import('@webpob/calc');
      return mod.pickBestDpsSkillAndWeaponSet(build);
    }
    throw new Error('Web Worker is unavailable in this environment');
  }
  const res = await sendRequest<Extract<CalcWorkerResponse, { type: 'PICK_BEST_SKILL_RESULT' }>>({
    type: 'PICK_BEST_SKILL',
    build,
    locale,
  });
  return res.selection;
}
