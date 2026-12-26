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
    const scope = {
      onmessage: (_event: { data: SolverRequest }) => {},
      postMessage: (data: SolverReply) => instance.onmessage({ data: structuredClone(data) }),
    };
    class FakeWorker {
      constructor() { instance = this; }
      onmessage = (_event: { data: SolverReply }) => {};
      postMessage(data: SolverRequest) { requests.push(structuredClone(data)); }
    }
    let instance: FakeWorker;
    vi.stubGlobal('self', scope);
    vi.stubGlobal('Worker', FakeWorker);
    await import('./craftSolver.worker');
    const solve = () => solveCraftingRoutesInWorker(goal, prices, ctx);
    const first = solve();
    const levels = analyzeOptimalItemLevelsInWorker(goal.baseName, 82, goal.targets, ctx);
    const skipped = solve();
    const abort = new AbortController();
    const cancelled = solveCraftingRoutesInWorker(goal, prices, ctx, abort.signal);
    abort.abort();
    const last = solve();
    for (const job of [first, skipped, cancelled]) await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.ctx?.modById).toBeInstanceOf(Map);
    scope.onmessage({ data: requests[0]! });
    expect(requests[1]?.type).toBe('ANALYZE_ILVL');
    expect(requests[1]?.ctx).toBeUndefined();
    scope.onmessage({ data: requests[1]! });
    expect((await levels).breakpoints.length).toBeGreaterThan(0);
    expect(requests[2]?.type).toBe('SOLVE_ROUTES');
    expect(requests[2]?.ctx).toBeUndefined();
    scope.onmessage({ data: requests[2]! });
    expect((await last).routes[0]?.policy.stateActionByKey).toBeInstanceOf(Map);
    expect(requests).toHaveLength(3);
  });
});
