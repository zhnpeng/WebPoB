/// <reference lib="webworker" />
import type {
  Build,
  CalcOutput,
  EquipmentSlotId,
  GameId,
  Locale,
  NodePowerDelta,
} from '@webpob/core';
import {
  findShortestPathToNode,
  getTreeForGame,
  loadDataManifest,
  loadLocaleOverlay,
  loadOfficialBaseItems,
  loadOfficialClasses,
  loadOfficialClusterNotables,
  loadOfficialGems,
  loadOfficialPassiveMods,
  loadOfficialStatMatcher,
  loadOfficialTree,
  loadOfficialUniques,
  loadOfficialTimelessJewels,
  loadTimelessLutBuffer,
  loadOfficialPoe2Runes,
} from '@webpob/data';
import {
  calculateBuild,
  computeNodePower,
  parseModLine,
  rankSupportGemsForGroup,
  rankUniqueUpgradesForSlot,
  type RankedSupportRecommendation,
  type RankedUniqueUpgrade,
  listTimelessFinderJewels,
  searchTimelessJewelSeeds,
  buildTimelessJewelItemText,
  type TimelessSeedSearchParams,
  type TimelessSeedMatch,
} from '@webpob/calc';
import { parseItemText } from '@webpob/codec';

export type TimelessSearchOptions = Omit<TimelessSeedSearchParams, 'tree' | 'allocatedNodeIds' | 'locale'>;
export interface TimelessLiveMatch extends TimelessSeedMatch {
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
  | { type: 'SEARCH_TIMELESS_JEWEL'; requestId: number; build: Build; options: TimelessSearchOptions; locale?: Locale }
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
    };

export type CalcWorkerResponse =
  | { type: 'SEARCH_TIMELESS_JEWEL_RESULT'; requestId: number; items: TimelessLiveMatch[] }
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
      type: 'ERROR';
      requestId: number;
      message: string;
    };

const gameDataPromises = new Map<GameId, Promise<void>>();
const treePromises = new Map<string, Promise<unknown>>();
const overlayPromises = new Map<string, Promise<unknown>>();

async function ensureWorkerData(game: GameId, treeVersion?: string, locale?: Locale): Promise<void> {
  let gameTask = gameDataPromises.get(game);
  if (!gameTask) {
    gameTask = Promise.all([
      loadOfficialClasses(game, '/data'),
      loadOfficialGems(game),
      loadOfficialBaseItems(game),
      loadOfficialUniques(game),
      loadOfficialStatMatcher(game, '/data'),
      loadOfficialPassiveMods(game, '/data'),
      game === 'poe1' ? loadOfficialClusterNotables() : Promise.resolve(0),
      game === 'poe2' ? loadOfficialPoe2Runes('/data') : Promise.resolve(null),
    ])
      .then(() => undefined)
      .catch((err) => {
        gameDataPromises.delete(game);
        throw err;
      });
    gameDataPromises.set(game, gameTask);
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

  const tasks: Array<Promise<unknown>> = [gameTask, treeTask];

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
}

const timelessTasks = new Map<string, Promise<unknown>>();
async function timelessAsset(key: string, loader: () => Promise<unknown>): Promise<void> {
  let task = timelessTasks.get(key);
  if (!task) {
    task = loader().then(value => {
      if (!value) throw new Error(`Unable to load Timeless Jewel asset: ${key}`);
      return value;
    }).catch(error => { timelessTasks.delete(key); throw error; });
    timelessTasks.set(key, task);
  }
  await task;
}

export async function ensureBuildTimelessAssets(build: Build): Promise<void> {
  const trees = [build.tree, ...(build.treeSpecs ?? [])];
  const jewels = trees.flatMap(tree => Object.values(tree.socketedJewels ?? {}).flatMap(id => build.items[id] ?? []))
    .filter(item => item.baseName === 'Timeless Jewel' || /Lethal Pride|Brutal Restraint|Militant Faith|Elegant Hubris|Heroic Tragedy|Glorious Vanity|Undying Hate/i.test(`${item.name} ${item.rawText ?? ''}`));
  if (!jewels.length) return;
  await timelessAsset(build.game, () => loadOfficialTimelessJewels(build.game, '/data'));
  if (build.game !== 'poe1') return;
  const files = [
    ['Lethal Pride', 'lethal-pride'], ['Brutal Restraint', 'brutal-restraint'], ['Militant Faith', 'militant-faith'],
    ['Elegant Hubris', 'elegant-hubris'], ['Heroic Tragedy', 'heroic-tragedy'],
  ];
  await Promise.all(files.filter(([name]) => jewels.some(item => `${item.name} ${item.rawText ?? ''}`.includes(name!)))
    .map(([, file]) => { const path = `timeless/poe1-${file}.bin`; return timelessAsset(path, () => loadTimelessLutBuffer(path, '/data')); }));
}

self.onmessage = async (ev: MessageEvent<CalcWorkerRequest>) => {
  const msg = ev.data;
  try {
    if ('build' in msg) await ensureBuildTimelessAssets(msg.build);
    if (msg.type === 'SEARCH_TIMELESS_JEWEL') {
      if (msg.build.game !== 'poe1') throw new Error('Timeless Jewel search requires PoE 1');
      await ensureWorkerData('poe1', msg.build.tree.treeVersion, msg.locale);
      await timelessAsset('poe1', () => loadOfficialTimelessJewels('poe1', '/data'));
      const jewel = listTimelessFinderJewels(msg.locale ?? 'en').find(jewel => jewel.id === msg.options.jewelKey);
      if (!jewel?.lutFile) throw new Error('This jewel does not have a seed table');
      await timelessAsset(jewel.lutFile, () => loadTimelessLutBuffer(jewel.lutFile!, '/data'));
      const items: TimelessLiveMatch[] = searchTimelessJewelSeeds({ ...msg.options,
        tree: getTreeForGame('poe1', msg.build.tree.treeVersion), allocatedNodeIds: msg.build.tree.allocatedNodeIds, locale: msg.locale });
      const baseline = calculateBuild(msg.build);
      for (const match of items.slice(0, 5)) {
        const item = parseItemText(buildTimelessJewelItemText({ jewelKey: msg.options.jewelKey, seed: match.seed,
          conqueror: msg.options.conqueror ?? jewel.conquerors[0]!.id }), `timeless-preview-${match.seed}`, 'poe1');
        if (!item) throw new Error('Unable to create Timeless Jewel preview');
        const tree = { ...msg.build.tree, allocatedNodeIds: [...new Set([...msg.build.tree.allocatedNodeIds, msg.options.socketNodeId])],
          socketedJewels: { ...msg.build.tree.socketedJewels, [msg.options.socketNodeId]: item.id } };
        const output = calculateBuild({ ...msg.build, tree, items: { ...msg.build.items, [item.id]: item } });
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
    if (msg.type === 'CALC_BUILD') {
      await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale);
      const output = calculateBuild(msg.build);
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
        await ensureWorkerData(entry.build.game, entry.build.tree.treeVersion, msg.locale);
        await ensureBuildTimelessAssets(entry.build);
        outputs[entry.key] = calculateBuild(entry.build);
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
          ? msg.build.activeWeaponSet === 2
            ? msg.build.tree.weaponSet2NodeIds
            : msg.build.tree.weaponSet1NodeIds
          : []),
      ]);
      const items: NodePowerHeatItem[] = [];

      for (const nodeId of msg.candidateNodeIds) {
        const delta = computeNodePower(msg.build, nodeId, baseline);
        if (delta.isAllocated) continue;
        const ehpDeltaPct = Math.round((delta.ehpDelta / baseEhp) * 1000) / 10;
        if (delta.dpsDeltaPct > 0.3 || ehpDeltaPct > 0.3) {
          const pathLen = Math.max(1, findShortestPathToNode(tree, allAllocated, nodeId).length);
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
      const items = rankSupportGemsForGroup(msg.build, msg.groupId, msg.limit);
      const res: CalcWorkerResponse = {
        type: 'RANK_SUPPORTS_RESULT',
        requestId: msg.requestId,
        items,
      };
      self.postMessage(res);
      return;
    }

    if (msg.type === 'RANK_UNIQUES') {
      await ensureWorkerData(msg.build.game, msg.build.tree.treeVersion, msg.locale);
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
    }
  } catch (err) {
    const res: CalcWorkerResponse = {
      type: 'ERROR',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(res);
  }
};
