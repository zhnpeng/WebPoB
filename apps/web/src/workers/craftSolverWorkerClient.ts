import {
  analyzeOptimalItemLevels, simulateCraftRouteTrials, solveCraftingRoutes,
  type CraftDataContext, type CraftMonteCarloOptions, type CraftMonteCarloReport,
  type CraftPriceTable, type CraftRouteGoal, type CraftRouteSolution, type CraftTargetAffix,
  type CraftSolverReport, type IlvlOptimizationReport,
} from '@webpob/craft';
import type { SolverReply, SolverRequest, SolverTask } from './craftSolver.worker';

interface Job {
  id: number;
  task: SolverTask;
  ctx: CraftDataContext;
  finish: (reply: SolverReply) => void;
  cancel: () => void;
}

let worker: Worker | undefined;
let cachedContext: CraftDataContext | undefined;
let nextId = 0;
let running: Job | undefined;
// Never queue more than the latest solve and latest level analysis behind a synchronous solve.
const pending = new Map<SolverTask['type'], Job>();

function finish(reply: SolverReply) {
  if (running?.id !== reply.id) return;
  running.finish(reply);
  running = undefined;
  dispatch();
}

function dispatch() {
  if (running) return;
  const job = pending.values().next().value;
  if (!job) return;
  running = job;
  const { id, task, ctx } = job;
  pending.delete(task.type);
  function fail(error: unknown) {
    if (running?.id !== id) return;
    worker?.terminate();
    worker = cachedContext = undefined;
    finish({ id, error: String(error) });
  }
  try {
    if (!worker) {
      worker = new Worker(new URL('./craftSolver.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<SolverReply>) => finish(data);
    }
    worker.onerror = event => fail(event.message);
    worker.onmessageerror = () => fail('Invalid solver response');
    worker.postMessage({ id, ...task, ctx: cachedContext === ctx ? undefined : ctx } satisfies SolverRequest);
    cachedContext = ctx;
  } catch (error) {
    fail(error);
  }
}

function request<T extends CraftSolverReport | IlvlOptimizationReport | CraftMonteCarloReport>(
  task: SolverTask, ctx: CraftDataContext, fallback: () => T, signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    let settled = false;
    const cancel = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      if (pending.get(task.type)?.id === id) pending.delete(task.type);
      if (running?.id === id) {
        // Terminate the active worker so a cancelled long-running trial cannot stall queued solves.
        running = undefined;
        worker?.terminate?.();
        worker = cachedContext = undefined;
        dispatch();
      }
      reject(new DOMException('Craft calculation cancelled', 'AbortError'));
    };
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    pending.get(task.type)?.cancel();
    if (running?.task.type === task.type) running.cancel();
    const job: Job = {
      id, task, ctx, cancel,
      finish(reply) {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', cancel);
        if ('error' in reply) reject(new Error(reply.error));
        else resolve(reply.result as T);
      },
    };
    pending.set(task.type, job);
    if (typeof Worker === 'undefined') {
      queueMicrotask(() => {
        if (settled || pending.get(task.type) !== job) return;
        settled = true;
        pending.delete(task.type);
        signal?.removeEventListener('abort', cancel);
        try { resolve(fallback()); } catch (error) { reject(error); }
      });
    } else {
      dispatch();
    }
  });
}

export function solveCraftingRoutesInWorker(
  goal: CraftRouteGoal, prices: CraftPriceTable, ctx: CraftDataContext, signal?: AbortSignal,
) {
  return request({ type: 'SOLVE_ROUTES', goal, prices }, ctx, () => solveCraftingRoutes(goal, ctx, prices), signal);
}

export function analyzeOptimalItemLevelsInWorker(
  baseName: string, currentIlvl: number, targets: readonly CraftTargetAffix[], ctx: CraftDataContext,
  opts?: Parameters<typeof analyzeOptimalItemLevels>[4], signal?: AbortSignal,
) {
  return request({ type: 'ANALYZE_ILVL', baseName, currentIlvl, targets, opts }, ctx,
    () => analyzeOptimalItemLevels(baseName, currentIlvl, targets, ctx, opts), signal);
}

export function simulateCraftRouteTrialsInWorker(
  route: CraftRouteSolution, goal: CraftRouteGoal, prices: CraftPriceTable, ctx: CraftDataContext,
  opts?: CraftMonteCarloOptions, signal?: AbortSignal,
) {
  return request({ type: 'SIMULATE_TRIALS', route, goal, prices, opts }, ctx,
    () => simulateCraftRouteTrials(route, goal, prices, ctx, opts), signal);
}
