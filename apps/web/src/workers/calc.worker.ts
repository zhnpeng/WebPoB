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
  loadOfficialPoe2Runes,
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
  resolveActiveAlternateClassStartIds,
} from '@webpob/calc';
import { loadOfficialItemTemplates, type OfficialItemTemplateTuple } from '@webpob/i18n';
import { resolveWorkerContext, type WorkerCoreEvidence, type WorkerDataEvidence } from './calcContext';

if (import.meta.env.VITE_DATA_CDN_BASE && import.meta.env.MODE !== 'test') {
  configureDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE);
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
        const [templates, classes, bases, matcher, passives, clusters, runes] = await Promise.all([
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
          loadOfficialGameConstants(game, '/data').catch(() => null),
        ]);
        const evidence: WorkerCoreEvidence = { manifest,
          templates: templates > 0, classes: classes.length > 0 && hasRegisteredClasses(game), bases: bases > 0,
          matcher: Boolean(matcher?.rules?.length), passives: Boolean(passives?.defs?.length && passives.nodes && Object.keys(passives.nodes).length),
          clusters: clusters > 0, runes: Boolean(runes?.runes && Object.keys(runes.runes).length),
        };
        // A null-success loader must be retriable rather than cached as fully hydrated.
        if (!evidence.classes || !evidence.bases || !evidence.matcher || !evidence.passives || !evidence.templates ||
          (game === 'poe1' ? !evidence.clusters : !evidence.runes) || !manifest) gameCoreDataPromises.delete(game);
        return evidence;
      })
      .catch((err) => {
        gameCoreDataPromises.delete(game);
        throw err;
      });
    gameCoreDataPromises.set(game, coreTask);
  }
  const tasks: Array<Promise<unknown>> = [coreTask];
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
      .then(() => undefined)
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

  const [core, gems] = await Promise.all([ensureWorkerCoreMetadata(game, locale), gemsTask, treeTask]);
  const tree = getTreeForGame(game, treeVersion);
  if (treeVersion && tree.version.replace(/[.-]/g, '_') !== treeVersion.replace(/[.-]/g, '_')) treePromises.delete(treeKey);
  return { core, gems, tree };
}

function buildContext(build: Build, loaded: WorkerDataEvidence): NonNullable<CalcOutput['context']> {
  return resolveWorkerContext(build, loaded);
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
        (line) => parseModLine(line, 'Check').length > 0,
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
  }
};
