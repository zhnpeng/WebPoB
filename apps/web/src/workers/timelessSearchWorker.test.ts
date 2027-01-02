import { deepStrictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { calculateBuild, computeNodePower, evaluateCustomModLinesBatch } from '@webpob/calc';
import { createEmptyBuild, findShortestPathToNode, getTreeForGame, registerTreeData } from '@webpob/data';
import { Poe2TimelessImpactCache } from '../utils/poe2/poe2TimelessLiveScoring';
import type { CalcWorkerRequest, CalcWorkerResponse } from './calc.worker';

vi.mock('@webpob/calc', async original => {
  const calc = await original<typeof import('@webpob/calc')>();
  return {
    ...calc,
    calculateBuild: vi.fn(calc.calculateBuild),
    evaluateCustomModLinesBatch: vi.fn(calc.evaluateCustomModLinesBatch),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const worker = {
  postMessage: vi.fn<(result: CalcWorkerResponse) => void>(),
  onmessage: async (_event: { data: CalcWorkerRequest }) => {},
};

async function loadWorker() {
  worker.postMessage.mockClear();
  vi.mocked(calculateBuild).mockClear();
  vi.mocked(evaluateCustomModLinesBatch).mockClear();
  vi.stubGlobal('self', worker);
  vi.stubGlobal('fetch', async (url: string) => {
    const { pathname } = new URL(url, 'https://example.test');
    return new Response(readFileSync(new URL(`../../public${pathname}`, import.meta.url), 'utf8'), {
      headers: { 'Content-Type': 'application/json' },
    });
  });
  await import('./calc.worker');
}

it('shares all five impact fields across score, DPS and EHP requests until the tree reloads', async () => {
  await loadWorker();
  const lookup = vi.spyOn(Poe2TimelessImpactCache.prototype, 'get');
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  const options = { jewelKey: 'heroicTragedy', socketNodeId: 344 } as const;
  const score = { type: 'SCORE_POE2_TIMELESS_MODS', build, options, locale: 'en' } as const;
  await worker.onmessage({ data: { ...score, requestId: 1 } });
  const cold = worker.postMessage.mock.calls[0]![0];
  expect(cold.type).toBe('SCORE_POE2_TIMELESS_MODS_RESULT');
  if (cold.type !== 'SCORE_POE2_TIMELESS_MODS_RESULT') throw new Error('Missing scores');
  expect(Object.keys(cold.modImpacts)).toHaveLength(37);
  expect(evaluateCustomModLinesBatch).toHaveBeenCalledTimes(1);

  for (const rankBy of ['dps', 'ehp'] as const) {
    vi.mocked(calculateBuild).mockClear();
    vi.mocked(evaluateCustomModLinesBatch).mockClear();
    const requestId = rankBy === 'dps' ? 2 : 3;
    await worker.onmessage({ data: {
      type: 'SEARCH_POE2_TIMELESS_JEWEL', requestId, locale: 'en', build: structuredClone(build),
      options: { ...options, rankBy, desiredMods: [], scope: 'all_in_radius', exactSeed: 100,
        conqueror: rankBy === 'dps' ? 'Vorana' : 'Medved' },
    } });
    expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'SEARCH_POE2_TIMELESS_JEWEL_RESULT', requestId,
    }));
    expect(evaluateCustomModLinesBatch).not.toHaveBeenCalled();
    expect(calculateBuild).toHaveBeenCalledTimes(2); // Only the live baseline and one exact seed.
    const hit = lookup.mock.results.at(-1)!.value;
    expect(hit).not.toBe(cold.modImpacts);
    for (const [id, impact] of Object.entries(cold.modImpacts)) {
      expect(Object.keys(impact)).toHaveLength(5);
      for (const [key, value] of Object.entries(impact)) {
        expect(Object.is(hit[id][key], value)).toBe(true);
      }
    }
  }

  registerTreeData(structuredClone(getTreeForGame('poe2', '1_0')));
  vi.mocked(calculateBuild).mockClear();
  vi.mocked(evaluateCustomModLinesBatch).mockClear();
  await worker.onmessage({ data: { ...score, requestId: 4 } });
  expect(evaluateCustomModLinesBatch).toHaveBeenCalledTimes(1);
});

it.each(['poe1', 'poe2'] as const)('%s HEATMAP matches individual hover scores and display path costs', async game => {
  await loadWorker();
  const treeVersion = game === 'poe1' ? '3_30' : '1_0';
  await worker.onmessage({ data: { type: 'WARM_TIMELESS', requestId: 5, game, treeVersion } });
  const tree = getTreeForGame(game, treeVersion);
  const build = createEmptyBuild(game);
  build.level = 90;
  const root = tree.classStartNodeIds[build.classId]!;
  const nearby = tree.nodes[root]!.adjacent;
  const ids = [...new Set([root, ...nearby, ...nearby.flatMap(id => tree.nodes[id]!.adjacent)])];
  build.tree.treeVersion = treeVersion;
  build.tree.allocatedNodeIds = [root];
  for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
    const candidateNodeIds = [...ids, root, nearby[0]!];
    vi.mocked(calculateBuild).mockClear();
    await worker.onmessage({ data: { type: 'HEATMAP', requestId: 6, build, locale, candidateNodeIds } });
    const reply = worker.postMessage.mock.calls.at(-1)![0];
    if (reply.type !== 'HEATMAP_RESULT') throw new Error(JSON.stringify(reply));
    expect(calculateBuild).not.toHaveBeenCalled(); // Worker uses the batch's baseline.
    const baseline = calculateBuild(build);
    const expected = ids.flatMap(nodeId => {
      const delta = computeNodePower(build, nodeId, baseline);
      const dpsDeltaPct = delta.dpsDeltaPct;
      const ehpDeltaPct = Math.round(delta.ehpDelta / Math.max(1, baseline.defence.effectiveHitPool) * 1000) / 10;
      if (delta.isAllocated || !(dpsDeltaPct > 0.3 || ehpDeltaPct > 0.3)) return [];
      const pathCost = Math.max(1, findShortestPathToNode(tree, new Set([root]), nodeId).length);
      return [{ nodeId, dpsDeltaPct, ehpDeltaPct, pathCost,
        dpsPerPoint: Math.round(dpsDeltaPct / pathCost * 100) / 100,
        ehpPerPoint: Math.round(ehpDeltaPct / pathCost * 100) / 100 }];
    });
    expect(expected.length).toBeGreaterThan(0);
    deepStrictEqual(reply.items, expected);
    ids.reverse();
  }
});
