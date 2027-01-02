import {
  calculateBuild,
  countAllocatedPoe2SocketTribute,
  estimatePoe2SocketTribute,
  evaluateCustomModLinesBatch,
  filterActiveHistoricJewels,
  getJewelRadiusPx,
  listPoe2TimelessFinderJewels,
  listPoe2TimelessModRawStats,
  parseTimelessJewel,
  resolveActiveTreeReachability,
  resolveRawItemVariantSelection,
  searchPoe2TimelessJewelSeeds,
  stripItemSelectorTags,
  type Poe2TimelessDesiredMod,
  type Poe2TimelessFinderJewelId,
  type Poe2TimelessSeedMatch,
  type Poe2TimelessSeedSearchParams,
} from '@webpob/calc';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import type { Build, CalcOutput, Item, Locale, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import { findShortestPathToNode } from '@webpob/data';
import { localizeText, matchClientKeyValueHeader } from '@webpob/i18n';
import { allocateJewelSocketInBuild, normalizeActiveBuildSets, resolveReusableSocketJewelId } from '../itemBuildTransition';
import {
  createPoe2TimelessJewelItem,
  equipPoe2TimelessFinderItem,
  getPoe2ActiveAllocatedNodeSet,
  normalizePoe2TimelessGrantLine,
  POE2_TIMELESS_CONQUERED_GRANT,
  POE2_TIMELESS_SELECTOR_TAGS,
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
  desecratedPassiveGrants?: readonly string[];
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
  desecratedPassiveGrants?: readonly string[];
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

function estimateExtraTribute(
  lines: readonly string[],
  tree: PassiveTreeData,
  socketNodeId: number,
  allocated: ReadonlySet<number>,
): number {
  const amounts = { attribute: 0, small: 0, notable: 0, passive: 0 };
  for (const entry of lines) {
    for (const part of normalizePoe2TimelessGrantLine(entry).split(/\r?\n/)) {
      const grant = POE2_TIMELESS_CONQUERED_GRANT.exec(part.trim());
      const amount = grant?.[2]?.match(/^\+(\d+) to Tribute$/i)?.[1];
      if (amount) {
        const scope = (grant?.[1]?.toLowerCase() ?? 'passive') as keyof typeof amounts;
        amounts[scope] += Number(amount);
      }
    }
  }
  const socket = tree.nodes[socketNodeId];
  if (!socket || !Object.values(amounts).some(Boolean)) return 0;
  const radiusSquared = getJewelRadiusPx('Very Large', 'poe2', tree.version) ** 2;
  let tribute = 0;
  for (const id of allocated) {
    const node = tree.nodes[id];
    if (!node || node.ascendancyId || node.isQuestReward ||
      (node.x - socket.x) ** 2 + (node.y - socket.y) ** 2 > radiusSquared) continue;
    if (node.kind === 'notable') tribute += amounts.notable + amounts.passive;
    if (node.kind === 'small') {
      const base = countAllocatedPoe2SocketTribute(tree, socketNodeId, [id]);
      tribute += amounts[base === 3 ? 'attribute' : 'small'] + amounts.passive;
    }
  }
  return tribute;
}

function withoutConqueredPassiveGrants(entry: string): string[] {
  return entry.split(/\r?\n/).flatMap(line => {
    const normalized = normalizePoe2TimelessGrantLine(line).split(/\r?\n/);
    if (!normalized.some(part => POE2_TIMELESS_CONQUERED_GRANT.test(part.trim()))) return [line];
    const tags = line.match(/^\s*((?:\{[^}]+\})+)/)?.[1] ?? '';
    return normalized.filter(part => part.trim() && !POE2_TIMELESS_CONQUERED_GRANT.test(part.trim()))
      .map(part => tags + part);
  });
}

export function replacePoe2TimelessPassiveGrants(item: Item, grants: readonly string[]): Item {
  const grantLines = grants.flatMap(entry => entry.split(/\r?\n/)).map(stripItemSelectorTags).filter(Boolean)
    .map(line => /\{desecrated\}/i.test(line) ? line : '{desecrated}' + line);
  // Use the codec to resolve the replacement's rolls and provenance just as it would on paste.
  const parsedGrants = parseItemText([
    'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Implicits: 0', ...grantLines,
  ].join('\n'), item.id, 'poe2')!;

  const rawLines = item.rawText?.split(/\r?\n/) ?? [];
  const keepRawRow = (line: string) => {
    const kept = withoutConqueredPassiveGrants(line);
    if (kept.length || !/\{group:[\d,\s]+\}/i.test(line)) return kept;
    // A removed grant may have been the only declaration of a selected group option.
    return [(line.match(POE2_TIMELESS_SELECTOR_TAGS) ?? []).filter(tag => tag.toLowerCase() !== '{disabled}').join('') + '{disabled}'];
  };
  const implicitIndex = rawLines.findIndex(line => matchClientKeyValueHeader(line)?.key === 'implicits');
  const implicitCount = implicitIndex >= 0 ? Number(matchClientKeyValueHeader(rawLines[implicitIndex]!)?.value) || 0 : 0;
  const bodyStart = implicitIndex + 1 + implicitCount;
  const rawImplicits = rawLines.slice(implicitIndex + 1, bodyStart).flatMap(keepRawRow);
  const rawText = [
    ...rawLines.slice(0, Math.max(0, implicitIndex)).flatMap(keepRawRow),
    ...(implicitIndex >= 0 ? [`Implicits: ${rawImplicits.length}`, ...rawImplicits] : []),
    ...rawLines.slice(bodyStart).flatMap(keepRawRow),
    ...grantLines,
  ].join('\n');
  let source = item;
  if (item.rawText && !item.implicits.length && !item.explicits.length) {
    const selection = resolveRawItemVariantSelection(item);
    source = parseItemText(item.rawText, item.id, 'poe2', {
      variant: selection.resolvedPrimary, variantAlts: selection.resolvedAlts,
    }) ?? item;
  }
  const updated: Item = {
    ...item,
    implicits: source.implicits.flatMap(withoutConqueredPassiveGrants),
    explicits: [...source.explicits.flatMap(withoutConqueredPassiveGrants), ...parsedGrants.explicits],
    modLines: [
      ...(item.modLines ?? source.modLines ?? []).flatMap(mod => withoutConqueredPassiveGrants(mod.line)
        .map(line => line === mod.line ? mod : { ...mod, line })),
      ...(parsedGrants.modLines ?? []),
    ],
    rawText: item.rawText ? rawText : undefined,
  };
  updated.rawText ??= formatItemToPobText(updated, 'poe2');
  return updated;
}

export function scorePoe2TimelessModImpacts(params: {
  cache?: Poe2TimelessImpactCache;
  locale?: Locale;
  build: Build;
  jewelKey: Poe2TimelessFinderJewelId;
  socketNodeId: number;
  tree: PassiveTreeData;
  dataset?: TimelessJewelDataset | null;
  desecratedPassiveGrants?: readonly string[];
}): Record<string, Poe2TimelessModImpact> {
  const { build, jewelKey, socketNodeId, tree, dataset } = params;
  const allocated = getPoe2ActiveAllocatedNodeSet(build);
  let baseBuild = build;
  if (jewelKey === 'undyingHate') {
    const activeUndyingSockets = findActiveEquippedUndyingHateSockets(build, allocated);
    if (activeUndyingSockets.includes(socketNodeId)) {
      const activeId = build.tree.socketedJewels![socketNodeId]!;
      if (params.desecratedPassiveGrants !== undefined) {
        const item = replacePoe2TimelessPassiveGrants(build.items[activeId]!, params.desecratedPassiveGrants);
        const id = resolveReusableSocketJewelId(build, socketNodeId, 'poe2-timeless');
        baseBuild = {
          ...build,
          items: { ...build.items, [id]: { ...item, id } },
          tree: { ...build.tree, socketedJewels: { ...build.tree.socketedJewels, [socketNodeId]: id } },
        };
      }
    } else {
      const ignoreLimits = Boolean(build.config?.rawInputs?.ignoreJewelLimits);
      if (!ignoreLimits && activeUndyingSockets.length > 0) {
        const socketedJewels = { ...build.tree.socketedJewels };
        for (const socket of activeUndyingSockets) delete socketedJewels[socket];
        baseBuild = { ...build, tree: { ...build.tree, socketedJewels } };
      }
      const targetTribute = estimatePoe2SocketTribute(tree, socketNodeId, allocated) +
        estimateExtraTribute(params.desecratedPassiveGrants ?? [], tree, socketNodeId, allocated);
      if (targetTribute > 0) baseBuild = withCustomMods(baseBuild, `+${targetTribute} to Tribute`);
    }
  }
  const poolEntries = listPoe2TimelessModRawStats(jewelKey, tree.version, dataset);
  const key: ImpactKey = {
    jewelKey,
    version: tree.version,
    locale: params.locale,
    desecratedPassiveGrants: jewelKey === 'undyingHate' ? params.desecratedPassiveGrants : undefined,
    stats: poolEntries,
    baseBuild,
  };
  const hit = params.cache?.get(key);
  if (hit) return hit;
  const { baseline, outputs } = evaluateCustomModLinesBatch(
    baseBuild,
    poolEntries.map(entry => ({ id: entry.id, lines: entry.rawStatsEn })),
  );
  const impacts = Object.fromEntries(poolEntries.map(entry => [entry.id, measureImpact(outputs[entry.id]!, baseline, 0)]));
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
  const desecratedPassiveGrants = options.jewelKey === 'undyingHate' ? options.desecratedPassiveGrants : undefined;
  const allocated = getPoe2ActiveAllocatedNodeSet(build);
  const searchParams = { ...options, tree, allocatedNodeIds: allocated, locale, dataset };
  const primaryMetric = rankBy === 'ehp' ? 'ehpDeltaPct' : 'dpsDeltaPct';
  const secondaryMetric = rankBy === 'ehp' ? 'dpsDeltaPct' : 'ehpDeltaPct';

  let items: Poe2TimelessLiveMatch[];
  if (rankBy === 'score') {
    items = searchPoe2TimelessJewelSeeds(searchParams);
  } else {
    const impacts = params.modImpacts ?? options.modImpacts ?? scorePoe2TimelessModImpacts({
      build, tree, dataset, locale, cache: params.cache, jewelKey: options.jewelKey, socketNodeId: options.socketNodeId, desecratedPassiveGrants,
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
  const baseline = calculateBuild(evalBaseBuild, { skipBreakdowns: true });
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
      desecratedPassiveGrants,
      id: `poe2-timeless-preview-${seed}`,
      dataset,
    });
    const preview = equipPoe2TimelessFinderItem(evalBaseBuild, options.socketNodeId, item, dataset, tree);
    const output = calculateBuild(preview, { skipBreakdowns: true });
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
    if (index >= 5 && performance.now() - startMs >= (params.budgetMs ?? 6000)) break;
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
