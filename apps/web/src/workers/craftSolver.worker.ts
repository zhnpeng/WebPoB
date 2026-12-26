/// <reference lib="webworker" />
import {
  analyzeOptimalItemLevels, simulateCraftRouteTrials, solveCraftingRoutes,
  type CraftDataContext, type CraftMonteCarloOptions, type CraftMonteCarloReport,
  type CraftPriceTable, type CraftRouteGoal, type CraftRouteSolution, type CraftTargetAffix,
  type CraftSolverReport, type IlvlOptimizationReport,
} from '@webpob/craft';

export type SolverTask =
  | { type: 'SOLVE_ROUTES'; goal: CraftRouteGoal; prices: CraftPriceTable }
  | { type: 'ANALYZE_ILVL'; baseName: string; currentIlvl: number; targets: readonly CraftTargetAffix[];
      opts?: Parameters<typeof analyzeOptimalItemLevels>[4] }
  | { type: 'SIMULATE_TRIALS'; route: CraftRouteSolution; goal: CraftRouteGoal; prices: CraftPriceTable;
      opts?: CraftMonteCarloOptions };

export type SolverRequest = SolverTask & { id: number; ctx?: CraftDataContext };
export type SolverReply = { id: number } & (
  | { result: CraftSolverReport | IlvlOptimizationReport | CraftMonteCarloReport }
  | { error: string }
);

const worker = self as DedicatedWorkerGlobalScope;
let context: CraftDataContext | undefined;

worker.onmessage = ({ data }: MessageEvent<SolverRequest>) => {
  const { id } = data;
  try {
    // Structured clone preserves the catalogue indexes and the solver's policy Maps.
    if (data.ctx) {
      if (!Object.isFrozen(data.ctx.mods)) Object.freeze(data.ctx.mods);
      context = data.ctx;
    }
    if (!context) throw new Error('Missing crafting data');
    const result = data.type === 'SOLVE_ROUTES'
      ? solveCraftingRoutes(data.goal, context, data.prices)
      : data.type === 'ANALYZE_ILVL'
        ? analyzeOptimalItemLevels(data.baseName, data.currentIlvl, data.targets, context, data.opts)
        : simulateCraftRouteTrials(data.route, data.goal, data.prices, context, data.opts);
    worker.postMessage({ id, result } satisfies SolverReply);
  } catch (error) {
    worker.postMessage({ id, error: String(error) } satisfies SolverReply);
  }
};
