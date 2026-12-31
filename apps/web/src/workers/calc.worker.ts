/// <reference lib="webworker" />
import { getWeaponSetNodeIds } from '@webpob/core';
import type {
  Build,
  CalcOutput,
  EquipmentSlotId,
  GameId,
  Locale,
  NodePowerDelta,
} from '@webpob/core';
import {
  configureDataCdnBase,
  fetchVersionedDataJson,
  findShortestPathToNode,
  getTreeForGame,
  hasRegisteredClasses,
  POE1_GEMS,
  POE2_GEMS,
  POE2_V1_PASSIVE_MODS_FILE,
  normalizeTreeVersion,
  loadDataManifest,
  loadLocaleOverlay,
  loadOfficialBaseItems,
  loadOfficialClasses,
  loadOfficialClusterNotables,
  loadOfficialGems,
  loadOfficialGameConstants,
  loadOfficialPassiveMods,
  loadOfficialStatMatcher,
  loadOfficialTree,
  loadOfficialUniques,
  loadOfficialTimelessJewels,
  loadTimelessLutBuffer,
  loadOfficialPoe2Runes,
  loadOfficialPoe2Spectres,
  hasOfficialPoe2SpectresLoaded,
  getTimelessLutBuffer,
  pinTimelessLutKeys,
  TimelessTimeoutError,
} from '@webpob/data';
import {
  calculateBuild,
  computeNodePower,
  computeNodePowerBatch,
  parseModLine,
  pickBestDpsSkillAndWeaponSet,
  rankSupportGemsForGroup,
  rankUniqueUpgradesForSlot,
  type BestDpsSkillSelection,
  type RankSupportGemsOptions,
  type RankedSupportRecommendation,
  type RankedUniqueUpgrade,
  listTimelessFinderJewels,
  searchTimelessJewelSeeds,
  buildTimelessJewelItemText,
  listPoe2TimelessFinderJewels,
  searchPoe2TimelessJewelSeeds,
  parseTimelessJewel,
  filterActiveHistoricJewels,
  resolveActiveTreeNodes,
  resolveActiveAlternateClassStartIds,
  resolveActiveSocketedJewels,
  resolveTimelessJewelLutFiles,
  type TimelessFinderJewelId,
  type TimelessSeedSearchParams,
  type TimelessSeedMatch,
  type Poe2TimelessSeedSearchParams,
  type Poe2TimelessSeedMatch,
} from '@webpob/calc';
import { equipTimelessFinderItem } from '../utils/poe1/timelessFinderGuards';
import {
  createPoe2TimelessJewelItem,
  equipPoe2TimelessFinderItem,
  getPoe2ActiveAllocatedNodeSet,
} from '../utils/poe2/poe2TimelessFinderHelpers';
import { parseItemText } from '@webpob/codec';
import { loadOfficialItemTemplates, type OfficialItemTemplateTuple } from '@webpob/i18n';
import { resolveWorkerContext, type WorkerCoreEvidence, type WorkerDataEvidence } from './calcContext';

if (import.meta.env.VITE_DATA_CDN_BASE && import.meta.env.MODE !== 'test') {
  configureDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE);
}

export type TimelessSearchOptions = Omit<TimelessSeedSearchParams, 'tree' | 'allocatedNodeIds' | 'locale'> & {
  devotionVariant1?: number; devotionVariant2?: number;
};
export interface TimelessLiveMatch extends TimelessSeedMatch {
  impact?: { dpsDeltaPct: number; ehpDeltaPct: number; lifeDelta: number; strDexIntDelta: { str: number; dex: number; int: number } };
}
export type Poe2TimelessSearchOptions = Omit<
  Poe2TimelessSeedSearchParams,
  'tree' | 'allocatedNodeIds' | 'locale' | 'dataset'
>;
export interface Poe2TimelessLiveMatch extends Poe2TimelessSeedMatch {
  impact?: { dpsDeltaPct: number; ehpDeltaPct: number; lifeDelta: number; strDexIntDelta: { str: number; dex: number; int: number } };
}

export interface NodePowerHeatItem {
  nodeId: number;
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  pathCost: number;
  dpsPerPoint: number;
  ehpPerPoint: number;
}

export type CalcWorkerRequest =
  | { type: 'CONFIG_DATA_CDN'; requestId: number; cdnBase?: string | null; forceDisable?: boolean }
  | { type: 'WARM'; requestId: number; game: GameId; treeVersion?: string; locale?: Locale }
  | { type: 'SEARCH_TIMELESS_JEWEL'; requestId: number; build: Build; options: TimelessSearchOptions; locale?: Locale }
  | { type: 'SEARCH_POE2_TIMELESS_JEWEL'; requestId: number; build: Build; options: Poe2TimelessSearchOptions; locale?: Locale }
  | {
      type: 'CALC_BUILD';
      requestId: number;
      build: Build;
      locale?: Locale;
    }
  | {
      type: 'CALC_BATCH';
      requestId: number;
      builds: Array<{ key: string; build: Build }>;
      locale?: Locale;
    }
  | {
      type: 'NODE_POWER';
      requestId: number;
      build: Build;
      nodeId: number;
      locale?: Locale;
    }
  | {
      type: 'HEATMAP';
      requestId: number;
      build: Build;
      candidateNodeIds: number[];
      locale?: Locale;
    }
  | {
      type: 'RANK_SUPPORTS';
      requestId: number;
      build: Build;
      groupId: string;
      limit: number;
      options?: RankSupportGemsOptions;
      locale?: Locale;
    }
  | {
      type: 'RANK_UNIQUES';
      requestId: number;
      build: Build;
      slot: EquipmentSlotId;
      sortBy: 'dps' | 'ehp';
      limit: number;
      locale?: Locale;
    }
  | {
      type: 'CHECK_ITEM_PASTE';
      requestId: number;
      build: Build;
      globalLines: string[];
      locale?: Locale;
    }
  | {
      type: 'PICK_BEST_SKILL';
      requestId: number;
      build: Build;
      locale?: Locale;
    };

export type CalcWorkerResponse =
  | { type: 'WARM_RESULT'; requestId: number }
  | { type: 'SEARCH_TIMELESS_JEWEL_RESULT'; requestId: number; items: TimelessLiveMatch[] }
  | { type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT'; requestId: number; items: Poe2TimelessLiveMatch[] }
  | {
      type: 'CALC_BUILD_RESULT';
      requestId: number;
      output: CalcOutput;
    }
  | {
      type: 'CALC_BATCH_RESULT';
      requestId: number;
      outputs: Record<string, CalcOutput>;
    }
  | {
      type: 'NODE_POWER_RESULT';
      requestId: number;
      delta: NodePowerDelta;
    }
  | {
      type: 'HEATMAP_RESULT';
      requestId: number;
      items: NodePowerHeatItem[];
      durationMs: number;
    }
  | {
      type: 'RANK_SUPPORTS_RESULT';
      requestId: number;
      items: RankedSupportRecommendation[];
    }
  | {
      type: 'RANK_UNIQUES_RESULT';
      requestId: number;
      items: RankedUniqueUpgrade[];
    }
  | {
      type: 'CHECK_ITEM_PASTE_RESULT';
      requestId: number;
      parsedGlobalCount: number;
      output: CalcOutput;
    }
  | {
      type: 'PICK_BEST_SKILL_RESULT';
      requestId: number;
      selection: BestDpsSkillSelection;
    }
  | {
      type: 'ERROR';
      requestId: number;
      message: string;
      name?: string;
    };

const gameCoreDataPromises = new Map<GameId, Promise<WorkerCoreEvidence>>();
const gameGemsPromises = new Map<GameId, Promise<boolean>>();
const gameUniquesPromises = new Map<GameId, Promise<void>>();
const treePromises = new Map<string, Promise<unknown>>();
const overlayPromises = new Map<string, Promise<unknown>>();

async function ensureWorkerCoreMetadata(game: GameId, locale?: Locale): Promise<WorkerCoreEvidence> {
  let coreTask = gameCoreDataPromises.get(game);
  if (!coreTask) {
    coreTask = loadDataManifest('/data')
      .then(async (manifest) => {
        const [templates, classes, bases, matcher, passives, clusters, runes, spectres] = await Promise.all([
          loadOfficialItemTemplates(
            '/data',
            manifest?.hashes?.['i18n-item-templates.json'],
            () =>
              fetchVersionedDataJson<OfficialItemTemplateTuple[]>(
                '/data',
                'i18n-item-templates.json',
                manifest,
              ),
          ),
          loadOfficialClasses(game, '/data'),
          loadOfficialBaseItems(game, '/data'),
          loadOfficialStatMatcher(game, '/data'),
          loadOfficialPassiveMods(game, '/data'),
          game === 'poe1' ? loadOfficialClusterNotables('/data') : Promise.resolve(0),
          game === 'poe2' ? loadOfficialPoe2Runes('/data') : Promise.resolve(null),
          game === 'poe2' ? loadOfficialPoe2Spectres('/data').catch(() => 0) : Promise.resolve(0),
          loadOfficialGameConstants(game, '/data').catch(() => null),
        ]);
        const evidence: WorkerCoreEvidence = { manifest,
          templates: templates > 0, classes: classes.length > 0 && hasRegisteredClasses(game), bases: bases > 0,
          matcher: Boolean(matcher?.rules?.length), passives: Boolean(passives?.defs?.length && passives.nodes && Object.keys(passives.nodes).length),
          clusters: clusters > 0, runes: Boolean(runes?.runes && Object.keys(runes.runes).length),
          spectresReady: game === 'poe2' && spectres > 0 && hasOfficialPoe2SpectresLoaded(),
        };
        // A null-success loader must be retriable rather than cached as fully hydrated.
        if (!evidence.classes || !evidence.bases || !evidence.matcher || !evidence.passives || !evidence.templates ||
          (game === 'poe1' ? !evidence.clusters : !evidence.runes || !evidence.spectresReady) || !manifest) gameCoreDataPromises.delete(game);
        return evidence;
      })
      .catch((err) => {
        gameCoreDataPromises.delete(game);
        throw err;
      });
    gameCoreDataPromises.set(game, coreTask);
  }
  // Item-granted allies need unique names on the first calculation. Keep retries
  // independent of the cached core metadata if the optional catalog is offline.
  const tasks: Array<Promise<unknown>> = [coreTask, ensureWorkerUniques(game).catch(() => undefined)];
  if (locale === 'zh-TW') {
    const overlayKey = `${game}:zh-TW`;
    let overlayTask = overlayPromises.get(overlayKey);
    if (!overlayTask) {
      overlayTask = loadDataManifest('/data')
        .then((manifest) =>
          loadLocaleOverlay(game, 'zh-TW', '/data', manifest?.games?.[game]?.i18n?.['zh-TW']),
        )
        .catch((err) => {
          overlayPromises.delete(overlayKey);
          throw err;
        });
      overlayPromises.set(overlayKey, overlayTask);
    }
    tasks.push(overlayTask);
  }
  await Promise.all(tasks);
  return coreTask;
}

function ensureWorkerUniques(game: GameId): Promise<void> {
  let task = gameUniquesPromises.get(game);
  if (!task) {
    task = loadOfficialUniques(game)
      .then(count => {
        if (!count) gameUniquesPromises.delete(game);
      })
      .catch((err) => {
        gameUniquesPromises.delete(game);
        throw err;
      });
    gameUniquesPromises.set(game, task);
  }
  return task;
}

async function ensureWorkerData(game: GameId, treeVersion?: string, locale?: Locale): Promise<WorkerDataEvidence> {
  let gemsTask = gameGemsPromises.get(game);
  if (!gemsTask) {
    gemsTask = loadOfficialGems(game)
      .then(gems => {
        const ready = gems.length > 0 && gems !== (game === 'poe1' ? POE1_GEMS : POE2_GEMS);
        if (!ready) gameGemsPromises.delete(game);
        return ready;
      })
      .catch((err) => {
        gameGemsPromises.delete(game);
        throw err;
      });
    gameGemsPromises.set(game, gemsTask);
  }

  const treeKey = `${game}:${treeVersion ?? ''}`;
  let treeTask = treePromises.get(treeKey);
  if (!treeTask) {
    treeTask = loadOfficialTree(game, '/data', treeVersion).catch((err) => {
      treePromises.delete(treeKey);
      throw err;
    });
    treePromises.set(treeKey, treeTask);
  }

  const [core, gems, , current] = await Promise.all([
    ensureWorkerCoreMetadata(game, locale), gemsTask, treeTask,
    game === 'poe2' ? loadOfficialPassiveMods(game, '/data', '1_0') : null,
  ]);
  const tree = getTreeForGame(game, treeVersion);
  if (treeVersion && tree.version.replace(/[.-]/g, '_') !== treeVersion.replace(/[.-]/g, '_')) treePromises.delete(treeKey);
  // Report only the resolved tree's dependency. A missing 1.0 table must not
  // invalidate historical builds, or a missing legacy table invalidate 1.0.
  if (game === 'poe2' && /^1_0(?:_|$)/.test(normalizeTreeVersion(tree.version))) {
    const manifest = core.manifest;
    const games = manifest?.games;
    const passives = Boolean(current?.defs?.length && current.nodes && Object.keys(current.nodes).length);
    const resolved = manifest && games?.poe2 ? {
      ...manifest, games: { ...games, poe2: { ...games.poe2, passiveMods: POE2_V1_PASSIVE_MODS_FILE } },
    } : manifest;
    return { core: { ...core, manifest: resolved, passives }, gems, tree };
  }
  return { core, gems, tree };
}

const timelessTasks = new Map<string, Promise<void>>();
const resolvedTimelessTasks = new Set<string>();
function applicableTimelessJewels(build: Build, tree: WorkerDataEvidence['tree']) {
  const activeNodes = resolveActiveTreeNodes(build, tree);
  return filterActiveHistoricJewels(resolveActiveSocketedJewels(build, tree, activeNodes), build.game)
    .flatMap(({ nodeId, jewel }) => {
      const parsed = parseTimelessJewel(jewel, build.game);
      return parsed ? [{ nodeId, parsed }] : [];
    });
}
async function timelessAsset(key: string, loader: () => Promise<unknown>): Promise<void> {
  // R2 buffers can leave the data package's LRU after their fetch promise settles.
  if (key.startsWith('r2:') && resolvedTimelessTasks.has(key) && !getTimelessLutBuffer(key)) {
    timelessTasks.delete(key);
    resolvedTimelessTasks.delete(key);
  }
  let task = timelessTasks.get(key);
  if (!task) {
    task = loader().then(value => {
      if (!value) throw new Error(`Unable to load Timeless Jewel asset: ${key}`);
      resolvedTimelessTasks.add(key);
    }).catch(error => { timelessTasks.delete(key); resolvedTimelessTasks.delete(key); throw error; });
    timelessTasks.set(key, task);
  }
  await task;
}

export async function ensureBuildTimelessAssets(build: Build, leases?: Array<() => void>, loaded?: WorkerDataEvidence): Promise<void> {
  const resolved = loaded ?? await ensureWorkerData(build.game, build.tree.treeVersion);
  if (build.game === 'poe2') {
    const hasActivePoe2Timeless = applicableTimelessJewels(build, resolved.tree).length > 0;
    if (!hasActivePoe2Timeless) return;
    try {
      await timelessAsset('poe2', () => loadOfficialTimelessJewels('poe2', '/data'));
    } catch {
      // PoE 2 calculation has built-in keystone & small-node Tribute fallbacks; do not abort worker calc on optional metadata failure.
    }
    return;
  }

  const names: Record<string, TimelessFinderJewelId> = {
    'Lethal Pride': 'lethalPride', 'Brutal Restraint': 'brutalRestraint', 'Militant Faith': 'militantFaith',
    'Elegant Hubris': 'elegantHubris', 'Heroic Tragedy': 'heroicTragedy', 'Glorious Vanity': 'gloriousVanity',
    'Festering Vengeance': 'festeringVengeance', 'Extinguishing Grasp': 'extinguishingGrasp',
    'Baleful Dominion': 'balefulDominion', 'Destructive Aspiration': 'destructiveAspiration', 'Reclaimed Malevolence': 'reclaimedMalevolence',
  };
  // Inactive specs are separate calculation requests. Search resolves and pins
  // its requested files explicitly below; an inactive spec cannot add dependencies.
  const jewels = applicableTimelessJewels(build, resolved.tree).map(({ nodeId, parsed }) => ({ nodeId, key: names[parsed.jewelType] }));
  if (!jewels.length) return;
  await timelessAsset(build.game, () => loadOfficialTimelessJewels(build.game, '/data'));
  const activeFiles = new Set<string>();
  for (const jewel of jewels) {
    if (!jewel.key) continue;
    const files = resolveTimelessJewelLutFiles({ jewelKey: jewel.key, socketNodeId: jewel.nodeId,
      tree: resolved.tree, classId: build.classId, allocatedNodeIds: build.tree.allocatedNodeIds,
      requireAllocatedPath: true });
    files.forEach(file => activeFiles.add(file));
  }
  const release = pinTimelessLutKeys([...activeFiles]);
  try {
    await Promise.all(
      [...activeFiles].map(file =>
        timelessAsset(file, () => loadTimelessLutBuffer(file, '/data')).catch(err => {
          // Degrade gracefully to keystone/stat fallback when optional R2 socket shards return 404/null in self-hosted or offline dev.
          if (file.startsWith('r2:') && !(err instanceof TimelessTimeoutError)) return;
          throw err;
        }),
      ),
    );
    if (leases) leases.push(release);
  } finally {
    if (!leases || !leases.includes(release)) release();
  }
}

function buildContext(build: Build, loaded: WorkerDataEvidence): NonNullable<CalcOutput['context']> {
  const extras: NonNullable<CalcOutput['context']>['assets'] = [];
  for (const { nodeId, parsed } of applicableTimelessJewels(build, loaded.tree)) {
    const file = loaded.core.manifest?.games[build.game]?.timelessJewels ?? `${build.game}-timeless-jewels.json`;
    extras.push({ file, required: true, status: resolvedTimelessTasks.has(build.game) ? 'ready' : 'unavailable' });
    if (build.game !== 'poe1') continue;
    const key = listTimelessFinderJewels('en').find(jewel => jewel.name === parsed.jewelType)?.id;
    if (!key) continue;
    const files = resolveTimelessJewelLutFiles({ jewelKey: key, socketNodeId: Number(nodeId), tree: loaded.tree,
      classId: build.classId, allocatedNodeIds: build.tree.allocatedNodeIds, requireAllocatedPath: true });
    for (const asset of files) extras.push({ file: asset, required: true,
      status: resolvedTimelessTasks.has(asset) && (!asset.startsWith('r2:') || Boolean(getTimelessLutBuffer(asset))) ? 'ready' : 'unavailable' });
  }
  return resolveWorkerContext(build, loaded, extras);
}

/** Advisor operations can activate a currently inactive socket/weapon set.
 * Preload their possible real outer-socket assets without changing the input
 * evaluated by the engine or the dependency evidence of ordinary calculations. */
async function ensureAdvisorTimelessAssets(build: Build, loaded: WorkerDataEvidence, leases: Array<() => void>) {
  const active = resolveActiveTreeNodes(build, loaded.tree);
  for (const [socket, id] of Object.entries(build.tree.socketedJewels ?? {})) {
    const nodeId = Number(socket), jewel = build.items[id];
    if (!jewel || loaded.tree.nodes[nodeId]?.kind !== 'jewel' || !parseTimelessJewel(jewel, build.game)) continue;
    const path = active.has(nodeId) ? [] : findShortestPathToNode(loaded.tree, new Set([...active, ...resolveActiveAlternateClassStartIds(build, loaded.tree)]), nodeId);
    if (!active.has(nodeId) && !path.length) continue;
    await ensureBuildTimelessAssets({ ...build, tree: { ...build.tree,
      allocatedNodeIds: [...new Set([...build.tree.allocatedNodeIds, ...path])],
      socketedJewels: { [nodeId]: id } } }, leases, loaded);
  }
}

self.onmessage = async (ev: MessageEvent<CalcWorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'CONFIG_DATA_CDN') {
    configureDataCdnBase(
      msg.cdnBase !== undefined ? msg.cdnBase : import.meta.env.VITE_DATA_CDN_BASE,
      { forceDisable: Boolean(msg.forceDisable) },
    );
    return;
  }
  const leases: Array<() => void> = [];
  try {
    if (msg.type === 'WARM') {
      await ensureWorkerCoreMetadata(msg.game, msg.locale);
      const res: CalcWorkerResponse = {
        type: 'WARM_RESULT',
        requestId: msg.requestId,
      };
      self.postMessage(res);
      return;
    }
    const loadedBuild = 'build' in msg ? await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale) : undefined;
    if ('build' in msg) await ensureBuildTimelessAssets(msg.build, leases, loadedBuild);
    if (msg.type === 'NODE_POWER' || msg.type === 'HEATMAP') await ensureAdvisorTimelessAssets(msg.build, loadedBuild!, leases);
    if (msg.type === 'SEARCH_TIMELESS_JEWEL') {
      if (msg.build.game !== 'poe1') throw new Error('Timeless Jewel search requires PoE 1');
      await ensureWorkerData('poe1', msg.build.tree.treeVersion, msg.locale);
      await timelessAsset('poe1', () => loadOfficialTimelessJewels('poe1', '/data'));
      const jewel = listTimelessFinderJewels(msg.locale ?? 'en').find(jewel => jewel.id === msg.options.jewelKey);
      if (!jewel?.supportsSeedSearch) throw new Error('This jewel does not have a seed table');
      const treeData = getTreeForGame('poe1', msg.build.tree.treeVersion);
      const files = resolveTimelessJewelLutFiles({ ...msg.options, tree: treeData,
        classId: msg.build.classId, allocatedNodeIds: msg.build.tree.allocatedNodeIds,
        requireAllocatedPath: msg.options.scope === 'allocated' });
      leases.push(pinTimelessLutKeys(files));
      await Promise.all(files.map(file => timelessAsset(file, () => loadTimelessLutBuffer(file, '/data'))));
      const items: TimelessLiveMatch[] = searchTimelessJewelSeeds({ ...msg.options,
        tree: treeData, classId: msg.build.classId, ascendancyId: msg.build.ascendancyId,
        allocatedNodeIds: msg.build.tree.allocatedNodeIds, locale: msg.locale });
      const baseline = calculateBuild(msg.build);
      for (const match of items.slice(0, 5)) {
        const item = parseItemText(buildTimelessJewelItemText({ jewelKey: msg.options.jewelKey, seed: match.seed,
          conqueror: msg.options.conqueror === 'any' ? jewel.conquerors[0]!.id : msg.options.conqueror ?? jewel.conquerors[0]!.id,
          devotionVariant1: msg.options.devotionVariant1, devotionVariant2: msg.options.devotionVariant2 }), `timeless-preview-${match.seed}`, 'poe1');
        if (!item) throw new Error('Unable to create Timeless Jewel preview');
        const preview = equipTimelessFinderItem(msg.build, msg.options.socketNodeId, item);
        await ensureBuildTimelessAssets(preview, leases);
        const output = calculateBuild(preview);
        match.impact = {
          dpsDeltaPct: (output.offence.totalDps - baseline.offence.totalDps) / Math.max(1, baseline.offence.totalDps) * 100,
          ehpDeltaPct: (output.defence.effectiveHitPool - baseline.defence.effectiveHitPool) / Math.max(1, baseline.defence.effectiveHitPool) * 100,
          lifeDelta: output.defence.life - baseline.defence.life,
          strDexIntDelta: { str: output.defence.str - baseline.defence.str, dex: output.defence.dex - baseline.defence.dex, int: output.defence.int - baseline.defence.int },
        };
      }
      self.postMessage({ type: 'SEARCH_TIMELESS_JEWEL_RESULT', requestId: msg.requestId, items } satisfies CalcWorkerResponse);
      return;
    }
    if (msg.type === 'SEARCH_POE2_TIMELESS_JEWEL') {
      if (msg.build.game !== 'poe2') throw new Error('PoE 2 Timeless Jewel search requires PoE 2');
      await ensureWorkerData('poe2', msg.build.tree.treeVersion, msg.locale);
      await timelessAsset('poe2', () => loadOfficialTimelessJewels('poe2', '/data'));
      const jewel = listPoe2TimelessFinderJewels(msg.locale ?? 'en').find(entry => entry.id === msg.options.jewelKey);
      if (!jewel) throw new Error('Unknown PoE 2 Timeless Jewel');
      const treeData = getTreeForGame('poe2', msg.build.tree.treeVersion);
      const allocatedNodes = getPoe2ActiveAllocatedNodeSet(msg.build);
      const items: Poe2TimelessLiveMatch[] = searchPoe2TimelessJewelSeeds({
        ...msg.options,
        tree: treeData,
        allocatedNodeIds: allocatedNodes,
        locale: msg.locale,
      });
      const baseline = calculateBuild(msg.build);
      const previewConqueror =
        msg.options.conqueror && msg.options.conqueror !== 'any'
          ? msg.options.conqueror
          : jewel.conquerors[0]!.id;
      for (const match of items.slice(0, 5)) {
        const item = createPoe2TimelessJewelItem({
          jewelKey: msg.options.jewelKey,
          seed: match.seed,
          conqueror: previewConqueror,
          desecratedOverrideNames: msg.options.desecratedOverrideNames,
          id: `poe2-timeless-preview-${match.seed}`,
        });
        const preview = equipPoe2TimelessFinderItem(msg.build, msg.options.socketNodeId, item);
        const output = calculateBuild(preview);
        match.impact = {
          dpsDeltaPct: ((output.offence.totalDps - baseline.offence.totalDps) / Math.max(1, baseline.offence.totalDps)) * 100,
          ehpDeltaPct: ((output.defence.effectiveHitPool - baseline.defence.effectiveHitPool) / Math.max(1, baseline.defence.effectiveHitPool)) * 100,
          lifeDelta: output.defence.life - baseline.defence.life,
          strDexIntDelta: {
            str: output.defence.str - baseline.defence.str,
            dex: output.defence.dex - baseline.defence.dex,
            int: output.defence.int - baseline.defence.int,
          },
        };
      }
      self.postMessage({ type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId: msg.requestId, items } satisfies CalcWorkerResponse);
      return;
    }
    if (msg.type === 'CALC_BUILD') {
      const loaded = loadedBuild!;
      const output = calculateBuild(msg.build);
      output.context = buildContext(msg.build, loaded);
      const res: CalcWorkerResponse = {
        type: 'CALC_BUILD_RESULT',
        requestId: msg.requestId,
        output,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'CALC_BATCH') {
      const outputs: Record<string, CalcOutput> = {};
      for (const entry of msg.builds) {
        const loaded = await ensureWorkerData(entry.build.game, entry.build.tree.treeVersion, msg.locale);
        await ensureBuildTimelessAssets(entry.build, leases, loaded);
        outputs[entry.key] = calculateBuild(entry.build);
        outputs[entry.key]!.context = buildContext(entry.build, loaded);
      }
      const res: CalcWorkerResponse = {
        type: 'CALC_BATCH_RESULT',
        requestId: msg.requestId,
        outputs,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'NODE_POWER') {
      await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale);
      const baseline = calculateBuild(msg.build);
      const delta = computeNodePower(msg.build, msg.nodeId, baseline);
      const res: CalcWorkerResponse = {
        type: 'NODE_POWER_RESULT',
        requestId: msg.requestId,
        delta,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'HEATMAP') {
      const t0 = performance.now();
      await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale);
      const baseline = calculateBuild(msg.build);
      const baseEhp = Math.max(1, baseline.defence.effectiveHitPool);
      const tree = getTreeForGame(msg.build.game, msg.build.tree.treeVersion);
      const allAllocated = new Set<number>([
        ...msg.build.tree.allocatedNodeIds,
        ...(msg.build.game === 'poe2'
          ? getWeaponSetNodeIds(msg.build.tree, msg.build.activeWeaponSet)
          : []),
      ]);
      const items: NodePowerHeatItem[] = [];

      const deltas = computeNodePowerBatch(msg.build, msg.candidateNodeIds, baseline);
      for (const [nodeId, delta] of deltas) {
        if (delta.isAllocated) continue;
        const ehpDeltaPct = Math.round((delta.ehpDelta / baseEhp) * 1000) / 10;
        if (delta.dpsDeltaPct > 0.3 || ehpDeltaPct > 0.3) {
          const pathLen = Math.max(1, findShortestPathToNode(tree, new Set([...allAllocated, ...resolveActiveAlternateClassStartIds(msg.build, tree)]), nodeId).length);
          items.push({
            nodeId,
            dpsDeltaPct: delta.dpsDeltaPct,
            ehpDeltaPct,
            pathCost: pathLen,
            dpsPerPoint: Math.round((delta.dpsDeltaPct / pathLen) * 100) / 100,
            ehpPerPoint: Math.round((ehpDeltaPct / pathLen) * 100) / 100,
          });
        }
      }

      const res: CalcWorkerResponse = {
        type: 'HEATMAP_RESULT',
        requestId: msg.requestId,
        items,
        durationMs: Math.round(performance.now() - t0),
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'RANK_SUPPORTS') {
      await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale);
      const items = rankSupportGemsForGroup(msg.build, msg.groupId, msg.limit, msg.options);
      const res: CalcWorkerResponse = {
        type: 'RANK_SUPPORTS_RESULT',
        requestId: msg.requestId,
        items,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'RANK_UNIQUES') {
      await Promise.all([
        ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale),
        ensureWorkerUniques(msg.build.game),
      ]);
      const items = rankUniqueUpgradesForSlot(msg.build, msg.slot, msg.sortBy, msg.limit);
      const res: CalcWorkerResponse = {
        type: 'RANK_UNIQUES_RESULT',
        requestId: msg.requestId,
        items,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'CHECK_ITEM_PASTE') {
      await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale);
      const parsedGlobalCount = msg.globalLines.filter(
        (line) => parseModLine(line, 'Check', { game: msg.build.game }).length > 0,
      ).length;
      const output = calculateBuild(msg.build);
      const res: CalcWorkerResponse = {
        type: 'CHECK_ITEM_PASTE_RESULT',
        requestId: msg.requestId,
        parsedGlobalCount,
        output,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'PICK_BEST_SKILL') {
      if (msg.build.game === 'poe2') {
        for (const activeWeaponSet of [1, 2, 3] as const) {
          if (activeWeaponSet !== msg.build.activeWeaponSet) await ensureBuildTimelessAssets({ ...msg.build, activeWeaponSet }, leases, loadedBuild);
        }
      }
      const selection = pickBestDpsSkillAndWeaponSet(msg.build);
      const res: CalcWorkerResponse = {
        type: 'PICK_BEST_SKILL_RESULT',
        requestId: msg.requestId,
        selection,
      };
      self.postMessage(res);
    }
  } catch (err) {
    const res: CalcWorkerResponse = {
      type: 'ERROR',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
      name: err instanceof Error ? err.name : undefined,
    };
    self.postMessage(res);
  } finally {
    leases.forEach(release => release());
  }
};
