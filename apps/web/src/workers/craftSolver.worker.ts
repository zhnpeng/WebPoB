/// <reference lib="webworker" />
import {
  analyzeOptimalItemLevels, solveCraftingRoutes,
  type CraftDataContext, type CraftPriceTable, type CraftRouteGoal, type CraftTargetAffix,
  type CraftSolverReport, type IlvlOptimizationReport,
} from '@webpob/craft';

export type SolverTask =
  | { type: 'SOLVE_ROUTES'; goal: CraftRouteGoal; prices: CraftPriceTable }
  | { type: 'ANALYZE_ILVL'; baseName: string; currentIlvl: number; targets: readonly CraftTargetAffix[];
      opts?: Parameters<typeof analyzeOptimalItemLevels>[4] };

export type SolverRequest = SolverTask & { id: number; ctx?: CraftDataContext };
export type SolverReply = { id: number } & (
  | { result: CraftSolverReport | IlvlOptimizationReport }
  | { error: string }
);

const worker = self as DedicatedWorkerGlobalScope;
let context: CraftDataContext | undefined;

worker.onmessage = ({ data }: MessageEvent<SolverRequest>) => {
  const { id } = data;
  try {
    // Structured clone preserves the catalogue indexes and the solver's policy Maps.
    context = data.ctx ?? context;
    if (!context) throw new Error('Missing crafting data');
    const result = data.type === 'SOLVE_ROUTES'
      ? solveCraftingRoutes(data.goal, context, data.prices)
      : analyzeOptimalItemLevels(data.baseName, data.currentIlvl, data.targets, context, data.opts);
    worker.postMessage({ id, result } satisfies SolverReply);
  } catch (error) {
    worker.postMessage({ id, error: String(error) } satisfies SolverReply);
  }
};
