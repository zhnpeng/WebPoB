import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  analyzeOptimalItemLevels, buildCraftDataContext, DEFAULT_CRAFT_PRICES, solveCraftingRoutes,
  type CraftDataContext, type CraftRouteGoal,
} from '@webpob/craft';
import type { SolverReply, SolverRequest } from './craftSolver.worker';
import { analyzeOptimalItemLevelsInWorker, solveCraftingRoutesInWorker } from './craftSolverWorkerClient';

const goal: CraftRouteGoal = {
  baseName: 'Gold Ring', itemLevel: 82,
  targets: [{ side: 'S', group: 'FireResistance', maxTierRank: 2 }],
};
const prices = { ...DEFAULT_CRAFT_PRICES, whiteBaseCost: 17 };
let ctx: CraftDataContext;

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL('../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

afterEach(() => vi.unstubAllGlobals());

describe('craft solver client', () => {
  it('matches both synchronous results in the asynchronous workerless fallback', async () => {
    vi.stubGlobal('Worker', undefined);
    const [report, levels] = await Promise.all([
      solveCraftingRoutesInWorker(goal, prices, ctx),
      analyzeOptimalItemLevelsInWorker(goal.baseName, goal.itemLevel, goal.targets, ctx),
    ]);
    const direct = solveCraftingRoutes(goal, ctx, prices);
    expect(report.routes.length).toBeGreaterThan(0);
    expect(report.routes).toEqual(direct.routes);
    expect(levels).toEqual(analyzeOptimalItemLevels(goal.baseName, goal.itemLevel, goal.targets, ctx));
  });

  it('cancels before fallback calculation or dispatch', async () => {
    vi.stubGlobal('Worker', undefined);
    const abort = new AbortController();
    const pending = solveCraftingRoutesInWorker(goal, prices, ctx, abort.signal);
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(analyzeOptimalItemLevelsInWorker(goal.baseName, 82, [], ctx, {}, abort.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('coalesces rapid edits, preserves the other operation, and reuses the worker context and policy Maps', async () => {
    const requests: SolverRequest[] = [];
    let terminated = 0;
    const scope = {
      onmessage: (_event: { data: SolverRequest }) => {},
      postMessage: (data: SolverReply) => instance.onmessage({ data: structuredClone(data) }),
    };
    class FakeWorker {
      constructor() { instance = this; }
      onmessage = (_event: { data: SolverReply }) => {};
      postMessage(data: SolverRequest) { requests.push(structuredClone(data)); }
      terminate() { terminated++; }
    }
    let instance: FakeWorker;
    vi.stubGlobal('self', scope);
    vi.stubGlobal('Worker', FakeWorker);
    await import('./craftSolver.worker');
    const solve = () => solveCraftingRoutesInWorker(goal, prices, ctx);
    const levels = analyzeOptimalItemLevelsInWorker(goal.baseName, 82, goal.targets, ctx);
    const skipped = solve();
    const abort = new AbortController();
    const cancelled = solveCraftingRoutesInWorker(goal, prices, ctx, abort.signal);
    abort.abort();
    const last = solve();
    for (const job of [skipped, cancelled]) await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(terminated).toBe(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.type).toBe('ANALYZE_ILVL');
    expect(requests[0]?.ctx?.modById).toBeInstanceOf(Map);
    scope.onmessage({ data: requests[0]! });
    expect((await levels).breakpoints.length).toBeGreaterThan(0);
    expect(requests[1]?.type).toBe('SOLVE_ROUTES');
    expect(requests[1]?.ctx).toBeUndefined();
    scope.onmessage({ data: requests[1]! });
    expect((await last).routes[0]?.policy.stateActionByKey).toBeInstanceOf(Map);
    expect(requests).toHaveLength(2);
  });

  it('terminates a cancelled running trial worker so the next solve starts immediately without waiting for the old reply', async () => {
    vi.resetModules();
    const workers: Array<{ requests: SolverRequest[]; terminated: boolean; onmessage: (event: { data: SolverReply }) => void }> = [];
    const scope = {
      onmessage: (_event: { data: SolverRequest }) => {},
      postMessage: (data: SolverReply) => {
        const current = workers.at(-1);
        if (current && !current.terminated) current.onmessage({ data: structuredClone(data) });
      },
    };
    class FakeWorker {
      requests: SolverRequest[] = [];
      terminated = false;
      onmessage = (_event: { data: SolverReply }) => {};
      constructor() { workers.push(this); }
      postMessage(data: SolverRequest) { this.requests.push(structuredClone(data)); }
      terminate() { this.terminated = true; }
    }
    vi.stubGlobal('self', scope);
    vi.stubGlobal('Worker', FakeWorker);
    await import('./craftSolver.worker');
    const client = await import('./craftSolverWorkerClient');
    const route = solveCraftingRoutes(goal, ctx, prices).routes[0]!;
    const abort = new AbortController();
    const trialPromise = client.simulateCraftRouteTrialsInWorker(route, goal, prices, ctx, { mode: 'compressed', trials: 1000 }, abort.signal);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.requests[0]?.type).toBe('SIMULATE_TRIALS');
    const nextSolve = client.solveCraftingRoutesInWorker(goal, prices, ctx);
    // Cancel the in-flight trial without ever replying on worker 0.
    abort.abort();
    await expect(trialPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.requests[0]?.type).toBe('SOLVE_ROUTES');
    expect(workers[1]!.requests[0]?.ctx?.modById).toBeInstanceOf(Map);
    scope.onmessage({ data: workers[1]!.requests[0]! });
    const solved = await nextSolve;
    expect(solved.routes.length).toBeGreaterThan(0);
  });
});
