import {
  calculateBuild,
  estimatePoe2SocketTribute,
  listPoe2TimelessFinderJewels,
  listPoe2TimelessModRawStats,
  resolveActiveTreeReachability,
  searchPoe2TimelessJewelSeeds,
  type Poe2TimelessDesiredMod,
  type Poe2TimelessFinderJewelId,
  type Poe2TimelessSeedMatch,
  type Poe2TimelessSeedSearchParams,
} from '@webpob/calc';
import type { Build, CalcOutput, Locale, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import { findShortestPathToNode } from '@webpob/data';
import { allocateJewelSocketInBuild, normalizeActiveBuildSets } from '../itemBuildTransition';
import {
  createPoe2TimelessJewelItem,
  equipPoe2TimelessFinderItem,
  getPoe2ActiveAllocatedNodeSet,
} from './poe2TimelessFinderHelpers';

export interface Poe2TimelessModImpact {
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  dpsDelta: number;
  ehpDelta: number;
  lifeDelta: number;
}

export interface Poe2TimelessLiveImpact {
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  dpsDelta?: number;
  ehpDelta?: number;
  lifeDelta: number;
  strDexIntDelta: { str: number; dex: number; int: number };
}

export type Poe2TimelessRankBy = 'score' | 'dps' | 'ehp';

export type Poe2TimelessSearchOptions = Omit<
  Poe2TimelessSeedSearchParams,
  'tree' | 'allocatedNodeIds' | 'locale' | 'dataset'
> & {
  rankBy?: Poe2TimelessRankBy;
  modImpacts?: Record<string, Poe2TimelessModImpact>;
};

export interface Poe2TimelessLiveMatch extends Poe2TimelessSeedMatch {
  impact?: Poe2TimelessLiveImpact;
}

function withCustomMods(build: Build, lines: string): Build {
  const customMods = [build.config.customMods, lines].filter(Boolean).join('\n');
  return { ...build, config: { ...build.config, customMods } };
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function measureImpact(output: CalcOutput, baseline: CalcOutput, minDenominator: number): Poe2TimelessModImpact {
  const dpsDelta = output.offence.totalDps - baseline.offence.totalDps;
  const ehpDelta = output.defence.effectiveHitPool - baseline.defence.effectiveHitPool;
  return {
    dpsDeltaPct: finiteOrZero(dpsDelta / Math.max(minDenominator, baseline.offence.totalDps) * 100),
    ehpDeltaPct: finiteOrZero(ehpDelta / Math.max(minDenominator, baseline.defence.effectiveHitPool) * 100),
    dpsDelta: finiteOrZero(dpsDelta),
    ehpDelta: finiteOrZero(ehpDelta),
    lifeDelta: finiteOrZero(output.defence.life - baseline.defence.life),
  };
}

export function scorePoe2TimelessModImpacts(params: {
  build: Build;
  jewelKey: Poe2TimelessFinderJewelId;
  socketNodeId: number;
  tree: PassiveTreeData;
  dataset?: TimelessJewelDataset | null;
}): Record<string, Poe2TimelessModImpact> {
  const { build, jewelKey, socketNodeId, tree, dataset } = params;
  const tribute = jewelKey === 'undyingHate'
    ? estimatePoe2SocketTribute(tree, socketNodeId, getPoe2ActiveAllocatedNodeSet(build))
    : 0;
  const baseBuild = tribute > 0 ? withCustomMods(build, `+${tribute} to Tribute`) : build;
  const baseline = calculateBuild(baseBuild);
  return Object.fromEntries(listPoe2TimelessModRawStats(jewelKey, tree.version, dataset).map(entry => {
    const output = calculateBuild(withCustomMods(baseBuild, entry.rawStatsEn.join('\n')));
    return [entry.id, measureImpact(output, baseline, 0)];
  }));
}

function getDesiredMods(
  poolIds: readonly string[],
  impacts: Record<string, Poe2TimelessModImpact>,
  metric: 'dpsDeltaPct' | 'ehpDeltaPct',
): Poe2TimelessDesiredMod[] {
  return poolIds.flatMap(passiveId => {
    const weight = impacts[passiveId]?.[metric] ?? 0;
    return Number.isFinite(weight) && weight > 0.001 ? [{ passiveId, weight, minCount: 0 }] : [];
  });
}

function planNotableAllocations(build: Build, tree: PassiveTreeData, socketNodeId: number, targetIds: number[]): Build {
  const withSocket = allocateJewelSocketInBuild(build, socketNodeId, tree);
  const shared = new Set(withSocket.tree.allocatedNodeIds);
  // The full tree prunes disconnected allocations, so both comparison builds need the same paths.
  const { reachable } = resolveActiveTreeReachability(withSocket, tree, { mode: 0 });
  const classStart = tree.classStartNodeIds[build.classId];
  if (classStart !== undefined) reachable.add(classStart);
  for (const id of targetIds) {
    for (const pathId of findShortestPathToNode(tree, reachable, id)) {
      shared.add(pathId);
      reachable.add(pathId);
    }
    shared.add(id);
  }
  shared.add(socketNodeId);
  const removeShared = (ids: number[]) => ids.filter(id => !shared.has(id));
  return normalizeActiveBuildSets({
    ...withSocket,
    tree: {
      ...withSocket.tree,
      allocatedNodeIds: [...shared],
      weaponSet1NodeIds: removeShared(withSocket.tree.weaponSet1NodeIds),
      weaponSet2NodeIds: removeShared(withSocket.tree.weaponSet2NodeIds),
      ...(withSocket.tree.weaponSet3NodeIds ? { weaponSet3NodeIds: removeShared(withSocket.tree.weaponSet3NodeIds) } : {}),
    },
  });
}

export function runPoe2TimelessLiveSearch(params: {
  build: Build;
  options: Poe2TimelessSearchOptions;
  tree: PassiveTreeData;
  locale?: Locale;
  dataset?: TimelessJewelDataset | null;
  modImpacts?: Record<string, Poe2TimelessModImpact>;
  budgetMs?: number;
}): Poe2TimelessLiveMatch[] {
  const { build, options, tree, locale, dataset } = params;
  const rankBy = options.rankBy ?? 'score';
  const allocated = getPoe2ActiveAllocatedNodeSet(build);
  const searchParams = { ...options, tree, allocatedNodeIds: allocated, locale, dataset };
  const primaryMetric = rankBy === 'ehp' ? 'ehpDeltaPct' : 'dpsDeltaPct';
  const secondaryMetric = rankBy === 'ehp' ? 'dpsDeltaPct' : 'ehpDeltaPct';

  let items: Poe2TimelessLiveMatch[];
  if (rankBy === 'score') {
    items = searchPoe2TimelessJewelSeeds(searchParams);
  } else {
    const impacts = params.modImpacts ?? options.modImpacts ?? scorePoe2TimelessModImpacts({
      build, tree, dataset, jewelKey: options.jewelKey, socketNodeId: options.socketNodeId,
    });
    const poolIds = listPoe2TimelessModRawStats(options.jewelKey, tree.version, dataset).map(entry => entry.id);
    const desiredMods = getDesiredMods(poolIds, impacts, primaryMetric);
    const weightedParams = { ...searchParams, minTotalWeight: -Infinity };
    items = searchPoe2TimelessJewelSeeds({ ...weightedParams, desiredMods, limit: desiredMods.length ? 24 : 20 });

    const secondaryMods = getDesiredMods(poolIds, impacts, secondaryMetric);
    if (secondaryMods.length) {
      const secondary = searchPoe2TimelessJewelSeeds({ ...weightedParams, desiredMods: secondaryMods, limit: 10 });
      const primarySeeds = new Set(items.map(item => item.seed));
      const alternates = secondary.filter(item => !primarySeeds.has(item.seed)).slice(0, 30 - items.length);
      // Give the other metric a live preview even when the budget ends after five candidates.
      const firstAlternate = alternates.shift();
      if (firstAlternate) items.splice(4, 0, firstAlternate);
      items.push(...alternates);
    }
  }
  if (!items.length) return items;

  const targetIds = [...new Set(items[0]!.notableChanges.map(change => change.nodeId))];
  const targets = targetIds.length ? targetIds : [...(options.selectedNodeIds ?? [])];
  const evalBaseBuild = options.scope === 'all_in_radius' && targets.length && !targets.some(id => allocated.has(id))
    ? planNotableAllocations(build, tree, options.socketNodeId, targets)
    : build;
  const baseline = calculateBuild(evalBaseBuild);
  const jewel = listPoe2TimelessFinderJewels('en', dataset).find(entry => entry.id === options.jewelKey);
  const conqueror = options.conqueror && options.conqueror !== 'any' ? options.conqueror : jewel?.conquerors[0]?.id;
  if (!conqueror) throw new Error('Unknown PoE 2 Timeless Jewel');

  const startMs = performance.now();
  const maxLive = rankBy === 'score' ? 20 : 30;
  for (const [index, match] of items.slice(0, maxLive).entries()) {
    if (index >= 5 && performance.now() - startMs >= (params.budgetMs ?? 3500)) break;
    const item = createPoe2TimelessJewelItem({
      jewelKey: options.jewelKey,
      seed: match.seed,
      conqueror,
      desecratedOverrideNames: options.desecratedOverrideNames,
      id: `poe2-timeless-preview-${match.seed}`,
      dataset,
    });
    const preview = equipPoe2TimelessFinderItem(evalBaseBuild, options.socketNodeId, item, dataset, tree);
    const output = calculateBuild(preview);
    match.impact = {
      ...measureImpact(output, baseline, 1),
      strDexIntDelta: {
        str: finiteOrZero(output.defence.str - baseline.defence.str),
        dex: finiteOrZero(output.defence.dex - baseline.defence.dex),
        int: finiteOrZero(output.defence.int - baseline.defence.int),
      },
    };
  }

  if (rankBy !== 'score') {
    items.sort((a, b) =>
      (b.impact?.[primaryMetric] ?? -Infinity) - (a.impact?.[primaryMetric] ?? -Infinity) ||
      (b.impact?.[secondaryMetric] ?? -Infinity) - (a.impact?.[secondaryMetric] ?? -Infinity) ||
      a.seed - b.seed,
    );
  }
  return items;
}
