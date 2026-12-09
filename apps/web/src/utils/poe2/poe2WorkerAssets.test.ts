import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import fs from 'node:fs';

const worker = vi.hoisted(() => ({
  postMessage: vi.fn(),
  onmessage: undefined as unknown,
  runes: vi.fn(async () => ({})),
  timelessJewels: vi.fn(async () => ({})),
}));

vi.mock('@webpob/data', async (importOriginal) => {
  const original = await importOriginal<typeof import('@webpob/data')>();
  return {
    ...original,
    loadOfficialPoe2Runes: worker.runes,
    loadOfficialTimelessJewels: worker.timelessJewels,
    ...Object.fromEntries(
      [
        'loadOfficialClasses',
        'loadOfficialGems',
        'loadOfficialBaseItems',
        'loadOfficialUniques',
        'loadOfficialStatMatcher',
        'loadOfficialPassiveMods',
        'loadOfficialClusterNotables',
        'loadOfficialTree',
        'loadTimelessLutBuffer',
      ].map((key) => [key, vi.fn(async () => ({}))]),
    ),
  };
});

describe('PoE 2 worker asset hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    worker.timelessJewels.mockResolvedValue({});
  });

  it('loads PoE 2 rune metadata before browser worker calculation', async () => {
    vi.stubGlobal('self', worker);
    try {
      await import('../../workers/calc.worker');
      await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
        data: {
          type: 'CALC_BUILD',
          requestId: 99,
          build: createEmptyBuild('poe2'),
          locale: 'en',
        },
      });
      expect(worker.runes).toHaveBeenCalledWith('/data');
      expect(worker.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'CALC_BUILD_RESULT', requestId: 99 }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores inactive treeSpecs for PoE 2 Timeless metadata and degrades gracefully when optional PoE 2 metadata returns null/404', async () => {
    vi.stubGlobal('self', worker);
    try {
      const { ensureBuildTimelessAssets } = await import('../../workers/calc.worker');
      const { hydrateCompactTree, registerTreeData, findShortestPathToNode } = await import('@webpob/data');
      const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')));
      registerTreeData(tree);
      const build = createEmptyBuild('poe2');
      build.tree.treeVersion = '0_5';
      build.items['uh-712'] = {
        id: 'uh-712',
        name: 'Undying Hate',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['Glorifying the defilement of 712 souls in tribute to Amanamu'],
      };

      // 1. Only an inactive historical 0_4 treeSpec has Undying Hate -> 0 metadata fetches
      build.treeSpecs = [
        {
          title: 'Old 0.4 Spec',
          treeVersion: '0_4',
          allocatedNodeIds: [7960],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          masteryEffects: {},
          socketedJewels: { 7960: 'uh-712' },
        },
      ];
      await ensureBuildTimelessAssets(build);
      expect(worker.timelessJewels).not.toHaveBeenCalled();

      // 2. Active tree sockets Undying Hate, but loadOfficialTimelessJewels returns null (404) -> must NOT throw, and retry must not stay poisoned
      worker.timelessJewels.mockResolvedValueOnce(null as unknown as Record<string, never>);
      build.tree.socketedJewels = { 7960: 'uh-712' };
      const start = tree.classStartNodeIds[build.classId]!;
      build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree, new Set([start]), 7960), 7960];
      await expect(ensureBuildTimelessAssets(build)).resolves.toBeUndefined();
      expect(worker.timelessJewels).toHaveBeenCalledTimes(1);

      // 3. Subsequent retry attempts loadOfficialTimelessJewels again when previous load failed
      worker.timelessJewels.mockResolvedValueOnce({ game: 'poe2', conquerorKeystones: [] } as unknown as Record<string, never>);
      await expect(ensureBuildTimelessAssets(build)).resolves.toBeUndefined();
      expect(worker.timelessJewels).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
