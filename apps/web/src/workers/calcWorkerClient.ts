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
import type { Poe2TimelessModImpact } from '../utils/poe2/poe2TimelessLiveScoring';

/** A dedicated worker lets cancellation discard all pending asset loads and CPU work. */
export function searchTimelessJewelsInWorker(
  build: Build,
  options: TimelessSearchOptions,
  locale?: Locale,
  signal?: AbortSignal,
  timeoutMs = 30_000,
): Promise<TimelessLiveMatch[]> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL("./calc.worker.ts", import.meta.url), { type: "module" });
    const requestId = ++seq;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      worker.terminate();
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const cancel = () => fail(signal?.reason);
    const timer = setTimeout(() => fail(new TimelessTimeoutError()), timeoutMs);
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<CalcWorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== requestId) return;
      if (msg.type === "ERROR") {
        fail(msg.name === "TimelessTimeoutError" ? new TimelessTimeoutError() : new Error(msg.message));
      } else if (msg.type === "SEARCH_TIMELESS_JEWEL_RESULT") {
        cleanup();
        resolve(msg.items);
      }
    };
    worker.onerror = event => fail(new Error(event.message || "Calc worker error"));
    try {
      if (isDataCdnDisabledBySearch()) {
        worker.postMessage({ type: "CONFIG_DATA_CDN", requestId: 0, forceDisable: true } satisfies CalcWorkerRequest);
      }
      worker.postMessage({ type: "SEARCH_TIMELESS_JEWEL", requestId, build, options, locale } satisfies CalcWorkerRequest);
    } catch (error) {
      fail(error);
    }
  });
}

/** Dedicated cancellable worker search with live DPS/EHP previews. */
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
      if (active && active.key === key) {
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
            const remaining = Math.max(1, timeoutMs - (Date.now() - startMs));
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
    if (activeScore && activeScore.key === key) {
      subscribeToActivePoe2Score(activeScore, signal, timeoutMs, resolve, reject);
      return;
    }

    // At most one background SCORE runs on the worker at a time; newer changes coalesce in JS
    // so obsolete score requests never stack ahead of explicit Search.
    if (hasActivePoe2Work()) {
      dropQueuedPoe2Score(new Error('Superseded by newer PoE 2 Timeless scoring request'));
      const deadline = Date.now() + timeoutMs;
      const queued: QueuedPoe2Score = {
        key,
        request: { type: 'SCORE_POE2_TIMELESS_MODS', build, options, locale },
        signal,
        deadline,
        timer: setTimeout(() => {
          if (poe2QueuedScore !== queued) return;
          const state = poe2WorkerState;
          if (state && state.activeSearches.size === 0 && (state.activeScore?.waiters.size ?? 0) === 0) {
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

const POE2_SCORE_CACHE_LIMIT = 8;
const poe2ScoreCache = new Map<string, Record<string, Poe2TimelessModImpact>>();

function poe2ScoreCacheKey(
  build: Build,
  options: Pick<Poe2TimelessSearchOptions, 'jewelKey' | 'socketNodeId' | 'desecratedPassiveGrants'>,
  locale?: Locale,
): string {
  const grants = options.jewelKey === 'undyingHate' ? (options.desecratedPassiveGrants ?? []) : [];
  return JSON.stringify([options.jewelKey, options.socketNodeId, grants, locale ?? '', build]);
}

function getCachedPoe2Score(key: string): Record<string, Poe2TimelessModImpact> | undefined {
  const hit = poe2ScoreCache.get(key);
  if (!hit) return undefined;
  poe2ScoreCache.delete(key);
  poe2ScoreCache.set(key, hit);
  return hit;
}

function putCachedPoe2Score(key: string, value: Record<string, Poe2TimelessModImpact>): void {
  poe2ScoreCache.delete(key);
  poe2ScoreCache.set(key, value);
  while (poe2ScoreCache.size > POE2_SCORE_CACHE_LIMIT) {
    const oldest = poe2ScoreCache.keys().next().value;
    if (oldest !== undefined) poe2ScoreCache.delete(oldest);
  }
}

interface ActivePoe2ScoreWaiter {
  onResult: (result: Record<string, Poe2TimelessModImpact>) => void;
  onError: (error: unknown) => void;
}

interface ActivePoe2Score {
  requestId: number;
  state: Poe2TimelessWorkerState;
  key: string;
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
  key: string;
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

function hasActivePoe2Work(): boolean {
  return Boolean(poe2WorkerState && (poe2WorkerState.activeScore || poe2WorkerState.activeSearches.size > 0));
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
  const remaining = Math.max(1, next.deadline - Date.now());
  startActivePoe2Score(next.key, next.request, next.signal, remaining, next.resolve, next.reject);
}

function subscribeToActivePoe2Score(
  active: ActivePoe2Score,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  resolve: (value: Record<string, Poe2TimelessModImpact>) => void,
  reject: (error: unknown) => void,
): void {
  let settled = false;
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
  }, timeoutMs);
  const waiter: ActivePoe2ScoreWaiter = {
    onResult(result) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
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
  key: string,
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
  supportRankCache.clear();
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

const supportRankCache = new Map<string, Promise<RankedSupportRecommendation[]>>();
const MAX_SUPPORT_RANK_CACHE = 24;

function buildSupportRankCacheKey(
  build: Build,
  groupId: string,
  limit: number,
  locale?: Locale,
  options?: RankSupportGemsOptions,
): string {
  return JSON.stringify({
    game: build.game,
    level: build.level,
    classId: build.classId,
    ascendancyId: build.ascendancyId,
    activeWeaponSet: build.activeWeaponSet,
    mainSkillGroupId: build.mainSkillGroupId,
    bandit: build.bandit,
    tree: build.tree,
    skills: build.skills,
    equipped: build.equipped,
    activeFlaskSlots: build.activeFlaskSlots,
    items: build.items,
    config: build.config,
    groupId,
    limit,
    locale: locale ?? 'zh-CN',
    replaceInstanceId: options?.replaceInstanceId ?? '',
    includeNonPositive: Boolean(options?.includeNonPositive),
  });
}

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
  const cacheKey = buildSupportRankCacheKey(build, groupId, limit, locale, options);
  const hit = supportRankCache.get(cacheKey);
  if (hit) return hit;

  const task = sendRequest<Extract<CalcWorkerResponse, { type: 'RANK_SUPPORTS_RESULT' }>>({
    type: 'RANK_SUPPORTS',
    build,
    groupId,
    limit,
    options,
    locale,
  })
    .then((res) => res.items)
    .catch((err) => {
      if (supportRankCache.get(cacheKey) === task) supportRankCache.delete(cacheKey);
      throw err;
    });

  if (supportRankCache.size >= MAX_SUPPORT_RANK_CACHE) {
    const oldest = supportRankCache.keys().next().value;
    if (oldest !== undefined) supportRankCache.delete(oldest);
  }
  supportRankCache.set(cacheKey, task);
  return task;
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
