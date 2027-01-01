import {
  calculateBuild,
  countAllocatedPoe2SocketTribute,
  estimatePoe2SocketTribute,
  filterActiveHistoricJewels,
  getJewelRadiusPx,
  listPoe2TimelessFinderJewels,
  listPoe2TimelessModRawStats,
  parseTimelessJewel,
  resolveActiveTreeReachability,
  searchPoe2TimelessJewelSeeds,
  type Poe2TimelessDesiredMod,
  type Poe2TimelessFinderJewelId,
  type Poe2TimelessSeedMatch,
  type Poe2TimelessSeedSearchParams,
} from '@webpob/calc';
import type { Build, CalcOutput, Locale, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import { findShortestPathToNode } from '@webpob/data';
import { localizeText } from '@webpob/i18n';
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
  /** Set when `conqueror === 'any'` had to resolve a concrete conqueror because an allocated keystone sits in radius. */
  simulatedConqueror?: string;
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

function findActiveEquippedUndyingHateSockets(build: Build, allocated: ReadonlySet<number>): number[] {
  const socketed = build.tree.socketedJewels;
  if (!socketed) return [];
  const entries = Object.entries(socketed)
    .map(([id, itemId]) => ({ nodeId: Number(id), jewel: build.items[itemId] }))
    .filter((entry): entry is { nodeId: number; jewel: NonNullable<typeof entry.jewel> } =>
      Number.isFinite(entry.nodeId) && allocated.has(entry.nodeId) && Boolean(entry.jewel));
  const active = filterActiveHistoricJewels(
    entries,
    'poe2',
    Boolean(build.config?.rawInputs?.ignoreJewelLimits),
  );
  return active
    .filter(({ jewel }) => parseTimelessJewel(jewel, 'poe2')?.jewelType === 'Undying Hate')
    .map(({ nodeId }) => nodeId);
}

function getAllocatedKeystonesInRadius(
  tree: PassiveTreeData,
  socketNodeId: number,
  allocated: ReadonlySet<number>,
) {
  const socket = tree.nodes[socketNodeId];
  if (!socket) return [];
  const radiusSq = getJewelRadiusPx('Very Large', 'poe2', tree.version) ** 2;
  return Object.values(tree.nodes).filter(node =>
    node.kind === 'keystone' &&
    !node.ascendancyId &&
    !node.isQuestReward &&
    allocated.has(node.id) &&
    ((node.x - socket.x) ** 2 + (node.y - socket.y) ** 2) <= radiusSq,
  );
}

/** Structured-cloned Build records are plain data. Preserve key order, holes and signed zero. */
export function sameTimelessInput(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
  } else if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) {
    return false;
  }
  const keys = Object.keys(a);
  const other = Object.keys(b);
  if (keys.length !== other.length) return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (key !== other[i] || !sameTimelessInput(
      (a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key],
    )) return false;
  }
  return true;
}

interface ImpactKey {
  jewelKey: Poe2TimelessFinderJewelId;
  version: string;
  locale?: Locale;
  stats: ReturnType<typeof listPoe2TimelessModRawStats>;
  baseBuild: Build;
}

type ModImpacts = Record<string, Poe2TimelessModImpact>;

/** Owned by one worker. Cache only completed probe batches, never seed previews. */
export class Poe2TimelessImpactCache {
  private build?: Build;
  private entries: Array<{ key: ImpactKey; impacts: ModImpacts }> = [];

  clear() {
    this.entries.length = 0;
    this.build = undefined;
  }

  get(key: ImpactKey): ModImpacts | undefined {
    const index = this.entries.findIndex(entry => sameTimelessInput(entry.key, key));
    if (index < 0) return;
    const entry = this.entries.splice(index, 1)[0]!;
    this.entries.unshift(entry);
    return structuredClone(entry.impacts);
  }

  set(build: Build, key: ImpactKey, impacts: ModImpacts) {
    if (!sameTimelessInput(this.build, build)) {
      this.clear();
      this.build = structuredClone(build);
    }
    this.entries.unshift(structuredClone({ key, impacts }));
    if (this.entries.length > 4) this.entries.pop();
  }
}

export function scorePoe2TimelessModImpacts(params: {
  cache?: Poe2TimelessImpactCache;
  locale?: Locale;
  build: Build;
  jewelKey: Poe2TimelessFinderJewelId;
  socketNodeId: number;
  tree: PassiveTreeData;
  dataset?: TimelessJewelDataset | null;
}): Record<string, Poe2TimelessModImpact> {
  const { build, jewelKey, socketNodeId, tree, dataset } = params;
  const allocated = getPoe2ActiveAllocatedNodeSet(build);
  let tributeToInject = 0;
  if (jewelKey === 'undyingHate') {
    const activeUndyingSockets = findActiveEquippedUndyingHateSockets(build, allocated);
    if (!activeUndyingSockets.includes(socketNodeId)) {
      const targetTribute = estimatePoe2SocketTribute(tree, socketNodeId, allocated);
      const existingTribute = activeUndyingSockets.reduce(
        (sum, id) => sum + countAllocatedPoe2SocketTribute(tree, id, allocated),
        0,
      );
      tributeToInject = Math.max(0, targetTribute - existingTribute);
    }
  }
  const baseBuild = tributeToInject > 0 ? withCustomMods(build, `+${tributeToInject} to Tribute`) : build;
  // Socket dependence is fully reflected in the injected Tribute above.
  const stats = listPoe2TimelessModRawStats(jewelKey, tree.version, dataset);
  const key = { jewelKey, version: tree.version, locale: params.locale, stats, baseBuild };
  const hit = params.cache?.get(key);
  if (hit) return hit;
  const baseline = calculateBuild(baseBuild);
  const impacts = Object.fromEntries(stats.map(entry => {
    const output = calculateBuild(withCustomMods(baseBuild, entry.rawStatsEn.join('\n')));
    return [entry.id, measureImpact(output, baseline, 0)];
  }));
  params.cache?.set(build, key, impacts);
  return impacts;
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
  cache?: Poe2TimelessImpactCache;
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
      build, tree, dataset, locale, cache: params.cache, jewelKey: options.jewelKey, socketNodeId: options.socketNodeId,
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
  const evalBaseBuild = targets.some(id => !allocated.has(id))
    ? planNotableAllocations(build, tree, options.socketNodeId, targets)
    : build;
  const evalAllocated = getPoe2ActiveAllocatedNodeSet(evalBaseBuild);
  const baseline = calculateBuild(evalBaseBuild);
  const jewel = listPoe2TimelessFinderJewels('en', dataset).find(entry => entry.id === options.jewelKey);
  if (!jewel?.conquerors.length) throw new Error('Unknown PoE 2 Timeless Jewel');

  const isAnyConqueror = !options.conqueror || options.conqueror === 'any';
  const allocatedKeystones = getAllocatedKeystonesInRadius(tree, options.socketNodeId, evalAllocated);
  const resolveConquerorImpact = (seed: number, conqId: string): Poe2TimelessLiveImpact => {
    const item = createPoe2TimelessJewelItem({
      jewelKey: options.jewelKey,
      seed,
      conqueror: conqId,
      desecratedOverrideNames: options.desecratedOverrideNames,
      id: `poe2-timeless-preview-${seed}`,
      dataset,
    });
    const preview = equipPoe2TimelessFinderItem(evalBaseBuild, options.socketNodeId, item, dataset, tree);
    const output = calculateBuild(preview);
    return {
      ...measureImpact(output, baseline, 1),
      strDexIntDelta: {
        str: finiteOrZero(output.defence.str - baseline.defence.str),
        dex: finiteOrZero(output.defence.dex - baseline.defence.dex),
        int: finiteOrZero(output.defence.int - baseline.defence.int),
      },
    };
  };

  let conqueror = isAnyConqueror ? jewel.conquerors[0]!.id : options.conqueror!;
  let resolvedAnyConqueror: string | undefined;
  let firstSeedCachedImpact: Poe2TimelessLiveImpact | undefined;

  if (isAnyConqueror && allocatedKeystones.length > 0) {
    const probeSeed = items[0]!.seed;
    let best: { id: string; impact: Poe2TimelessLiveImpact } | null = null;
    for (const candidate of jewel.conquerors) {
      const impact = resolveConquerorImpact(probeSeed, candidate.id);
      const isBetter = !best || (
        rankBy === 'dps'
          ? impact.dpsDeltaPct > best.impact.dpsDeltaPct || (impact.dpsDeltaPct === best.impact.dpsDeltaPct && impact.ehpDeltaPct > best.impact.ehpDeltaPct)
          : rankBy === 'ehp'
            ? impact.ehpDeltaPct > best.impact.ehpDeltaPct || (impact.ehpDeltaPct === best.impact.ehpDeltaPct && impact.dpsDeltaPct > best.impact.dpsDeltaPct)
            : (impact.dpsDeltaPct + impact.ehpDeltaPct) > (best.impact.dpsDeltaPct + best.impact.ehpDeltaPct)
      );
      if (isBetter) best = { id: candidate.id, impact };
    }
    if (best) {
      conqueror = best.id;
      resolvedAnyConqueror = best.id;
      firstSeedCachedImpact = best.impact;
    }
  }

  let resolvedKeystoneReplaces: Poe2TimelessSeedMatch['keystoneReplaces'];
  if (resolvedAnyConqueror && allocatedKeystones.length > 0) {
    const localizedJewel = listPoe2TimelessFinderJewels(locale ?? 'en', dataset).find(entry => entry.id === options.jewelKey);
    const localizedConq = localizedJewel?.conquerors.find(c => c.id === resolvedAnyConqueror);
    if (localizedConq) {
      resolvedKeystoneReplaces = allocatedKeystones.map(ks => ({
        targetKeystoneNodeId: ks.id,
        targetKeystoneName: localizeText(ks.name, locale ?? 'en'),
        newKeystoneName: localizedConq.keystoneName,
        stats: localizedConq.stats,
      }));
    }
  }

  if (resolvedAnyConqueror) {
    for (const match of items) {
      match.simulatedConqueror = resolvedAnyConqueror;
      if (resolvedKeystoneReplaces?.length) {
        match.keystoneReplace = resolvedKeystoneReplaces[0];
        match.keystoneReplaces = resolvedKeystoneReplaces;
      }
    }
  }

  const startMs = performance.now();
  const maxLive = rankBy === 'score' ? 20 : 30;
  for (const [index, match] of items.slice(0, maxLive).entries()) {
    if (index >= 5 && performance.now() - startMs >= (params.budgetMs ?? 3500)) break;
    match.impact = index === 0 && firstSeedCachedImpact
      ? firstSeedCachedImpact
      : resolveConquerorImpact(match.seed, conqueror);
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
