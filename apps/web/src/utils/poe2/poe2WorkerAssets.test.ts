import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, type DataManifest } from '@webpob/data';
import fs from 'node:fs';
import { buildNeedsPoe2SpectreData, verifiedOutputContext } from '../../workers/calcContext';

const worker = vi.hoisted(() => ({
  postMessage: vi.fn(),
  onmessage: undefined as unknown,
  manifest: null as DataManifest | null,
  runes: vi.fn(async () => ({ runes: { 'Glacial Rune': {} } })),
  spectresLoaded: false,
  spectres: vi.fn(async () => 0),
  hasSpectresLoaded: vi.fn(() => worker.spectresLoaded),
  timelessJewels: vi.fn(async () => ({})),
}));

vi.mock('@webpob/data', async (importOriginal) => {
  const original = await importOriginal<typeof import('@webpob/data')>();
  return {
    ...original,
    loadDataManifest: vi.fn(async () => worker.manifest),
    hasRegisteredClasses: () => true,
    loadOfficialClasses: vi.fn(async () => original.getClassesForGame('poe2')),
    loadOfficialGems: vi.fn(async () => [...original.POE2_GEMS]),
    loadOfficialBaseItems: vi.fn(async () => 1),
    loadOfficialUniques: vi.fn(async () => 1),
    loadOfficialStatMatcher: vi.fn(async () => ({ rules: [{}] })),
    loadOfficialPassiveMods: vi.fn(async () => ({ defs: [[]], nodes: { 1: [] } })),
    loadOfficialClusterNotables: vi.fn(async () => 1),
    loadOfficialTree: vi.fn(async () => original.getTreeForGame('poe2')),
    loadTimelessLutBuffer: vi.fn(async () => ({})),
    loadOfficialPoe2Runes: worker.runes,
    loadOfficialPoe2Spectres: worker.spectres,
    hasOfficialPoe2SpectresLoaded: worker.hasSpectresLoaded,
    loadOfficialTimelessJewels: worker.timelessJewels,
  };
});

vi.mock('@webpob/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@webpob/i18n')>()),
  loadOfficialItemTemplates: vi.fn(async () => 1),
}));

function makePoe2SpectreManifest(): DataManifest {
  const files = {
    classes: 'poe2-classes.json',
    gems: 'poe2-gems.json',
    bases: 'poe2-bases.json',
    uniques: 'poe2-uniques.json',
    statMatcher: 'poe2-stat-matcher.json',
    passiveMods: 'poe2-passive-mods.json',
    runes: 'poe2-runes.json',
    spectres: 'poe2-spectres.json',
    timelessJewels: 'poe2-timeless-jewels.json',
  };
  return {
    schemaVersion: 1,
    generatedAt: 'synthetic',
    source: 'synthetic',
    games: {
      poe1: {
        latestTreeVersion: '3_30',
        trees: { '3_30': 'poe1-tree-3_30.json' },
        classes: 'poe1-classes.json',
        gems: 'poe1-gems.json',
        bases: 'poe1-bases.json',
        uniques: 'poe1-uniques.json',
      },
      poe2: {
        ...files,
        latestTreeVersion: '0_5',
        trees: { '0_5': 'poe2-tree-0_5.json' },
      },
    },
    hashes: Object.fromEntries(
      [...Object.values(files), 'poe2-tree-0_5.json', 'i18n-item-templates.json'].map(
        (file) => [file, 'synthetic-hash'],
      ),
    ),
  };
}

describe('PoE 2 worker asset hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    worker.manifest = null;
    worker.spectresLoaded = false;
    worker.runes.mockResolvedValue({ runes: { 'Glacial Rune': {} } });
    worker.spectres.mockImplementation(async () => {
      worker.spectresLoaded = true;
      return 611;
    });
    worker.hasSpectresLoaded.mockImplementation(() => worker.spectresLoaded);
    worker.timelessJewels.mockResolvedValue({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['poe1', 'poe2'] as const)('warms %s tree, gems and Timeless metadata without loading LUTs', async game => {
    vi.resetModules();
    vi.stubGlobal('self', worker);
    const data = await import('@webpob/data');
    await import('../../workers/calc.worker');
    const handle = worker.onmessage as (event: { data: unknown }) => Promise<void>;
    const treeVersion = game === 'poe1' ? '3_30' : '1_0';
    const request = { type: 'WARM_TIMELESS', game, treeVersion, locale: 'en' };
    worker.timelessJewels.mockRejectedValueOnce(new Error('unavailable'));
    await handle({ data: { ...request, requestId: 1 } });
    expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'ERROR', requestId: 1 }));
    await handle({ data: { ...request, requestId: 2 } });
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'WARM_TIMELESS_RESULT', requestId: 2 });
    expect(data.loadOfficialTree).toHaveBeenCalledWith(game, '/data', treeVersion);
    expect(data.loadOfficialGems).toHaveBeenCalledWith(game);
    expect(worker.timelessJewels).toHaveBeenCalledWith(game, '/data');
    expect(worker.timelessJewels).toHaveBeenCalledTimes(2);
    expect(data.loadTimelessLutBuffer).not.toHaveBeenCalled();
  });

  it('loads PoE 2 rune and spectre metadata before browser worker calculation', async () => {
    vi.resetModules();
    vi.stubGlobal('self', worker);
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
    expect(worker.spectres).toHaveBeenCalledWith('/data');
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'CALC_BUILD_RESULT', requestId: 99 }),
    );
  });

  it('requires & retries loadOfficialPoe2Spectres for Spectre/Companion builds while non-spectre builds stay ready', async () => {
    vi.resetModules();
    vi.stubGlobal('self', worker);
    worker.manifest = makePoe2SpectreManifest();

    const { hydrateCompactTree, registerTreeData } = await import('@webpob/data');
    const tree = hydrateCompactTree(
      JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')),
    );
    registerTreeData(tree);
    await import('../../workers/calc.worker');

    const nonSpectreBuild = createEmptyBuild('poe2');
    nonSpectreBuild.tree.treeVersion = '0_5';
    nonSpectreBuild.skills = [
      {
        id: 'sg-spark',
        label: 'Spark',
        enabled: true,
        gems: [{ instanceId: 'g-spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
      },
    ];
    expect(buildNeedsPoe2SpectreData(nonSpectreBuild)).toBe(false);

    // Detection covers all PoE 2 Spectre/Companion gem IDs and Metadata/Monsters/* skillMinion
    for (const gemPatch of [
      { gemId: 'poe2_summonspectre' },
      { gemId: 'poe2_bindspectre' },
      { gemId: 'poe2_summonbeast' },
      { gemId: 'poe2_tamebeast' },
      { gemId: 'poe2_custom_minion', skillMinion: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving' },
    ]) {
      const probe = createEmptyBuild('poe2');
      probe.skills = [
        {
          id: 'sg-probe',
          label: 'Probe',
          enabled: true,
          gems: [{ instanceId: 'g-probe', gemId: gemPatch.gemId, skillMinion: gemPatch.skillMinion, level: 20, quality: 0, enabled: true }],
        },
      ];
      expect(buildNeedsPoe2SpectreData(probe), JSON.stringify(gemPatch)).toBe(true);
    }

    const spectreBuild = createEmptyBuild('poe2');
    spectreBuild.tree.treeVersion = '0_5';
    spectreBuild.skills = [
      {
        id: 'sg-spectre',
        label: 'Bind Spectre',
        enabled: true,
        gems: [
          {
            instanceId: 'g-spectre',
            gemId: 'poe2_bindspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
          },
        ],
      },
    ];

    // 1. First load fails (returns 0): non-spectre build stays ready, core cache is NOT poisoned
    worker.spectres.mockImplementationOnce(async () => {
      worker.spectresLoaded = false;
      return 0;
    });
    await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
      data: { type: 'CALC_BUILD', requestId: 101, build: nonSpectreBuild, locale: 'en' },
    });
    const nonSpectreOutput = worker.postMessage.mock.calls.at(-1)![0].output;
    expect(nonSpectreOutput.context.status).toBe('ready');
    expect(nonSpectreOutput.context.assets.find((a: { file: string }) => a.file === 'poe2-spectres.json')).toMatchObject({
      file: 'poe2-spectres.json',
      required: false,
      status: 'not-applicable',
    });
    expect(verifiedOutputContext(nonSpectreOutput, nonSpectreBuild)).toBe(true);
    expect(worker.spectres).toHaveBeenCalledTimes(1);

    // 2. Second load throws for Spectre build: worker degrades to partial (not ERROR) and keeps retrying
    worker.spectres.mockImplementationOnce(async () => {
      worker.spectresLoaded = false;
      throw new Error('503 spectres unavailable');
    });
    await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
      data: { type: 'CALC_BUILD', requestId: 102, build: spectreBuild, locale: 'en' },
    });
    const failedSpectreMsg = worker.postMessage.mock.calls.at(-1)![0];
    expect(failedSpectreMsg.type).toBe('CALC_BUILD_RESULT');
    expect(failedSpectreMsg.output.context.status).toBe('partial');
    expect(failedSpectreMsg.output.context.reasons).toContain('REQUIRED_DATA_UNAVAILABLE');
    expect(
      failedSpectreMsg.output.context.assets.find((a: { file: string }) => a.file === 'poe2-spectres.json'),
    ).toMatchObject({
      file: 'poe2-spectres.json',
      required: true,
      status: 'unavailable',
    });
    expect(verifiedOutputContext(failedSpectreMsg.output, spectreBuild)).toBe(false);
    expect(worker.spectres).toHaveBeenCalledTimes(2);

    // 3. Third load succeeds: Spectre build transitions cleanly to ready & verified
    worker.spectres.mockImplementationOnce(async () => {
      worker.spectresLoaded = true;
      return 611;
    });
    await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
      data: { type: 'CALC_BUILD', requestId: 103, build: spectreBuild, locale: 'en' },
    });
    const readySpectreOutput = worker.postMessage.mock.calls.at(-1)![0].output;
    expect(readySpectreOutput.context.status).toBe('ready');
    expect(readySpectreOutput.context.reasons).toEqual([]);
    expect(
      readySpectreOutput.context.assets.find((a: { file: string }) => a.file === 'poe2-spectres.json'),
    ).toMatchObject({
      file: 'poe2-spectres.json',
      required: true,
      status: 'ready',
      hash: 'synthetic-hash',
    });
    expect(verifiedOutputContext(readySpectreOutput, spectreBuild)).toBe(true);
    expect(worker.spectres).toHaveBeenCalledTimes(3);
  });

  it('marks Spectre/Companion builds partial when an older manifest omits games.poe2.spectres and still retries loading (M1)', async () => {
    vi.resetModules();
    vi.stubGlobal('self', worker);
    const staleManifest = makePoe2SpectreManifest();
    delete staleManifest.games.poe2.spectres;
    delete staleManifest.hashes!['poe2-spectres.json'];
    worker.manifest = staleManifest;

    const { hydrateCompactTree, registerTreeData } = await import('@webpob/data');
    const tree = hydrateCompactTree(
      JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')),
    );
    registerTreeData(tree);
    await import('../../workers/calc.worker');

    const spectreBuild = createEmptyBuild('poe2');
    spectreBuild.tree.treeVersion = '0_5';
    spectreBuild.skills = [
      {
        id: 'sg-spectre',
        label: 'Bind Spectre',
        enabled: true,
        gems: [
          {
            instanceId: 'g-spectre',
            gemId: 'poe2_bindspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
          },
        ],
      },
    ];

    // Even when manifest.games.poe2.spectres is missing, worker still attempts loadOfficialPoe2Spectres
    worker.spectres.mockImplementationOnce(async () => {
      worker.spectresLoaded = false;
      return 0;
    });
    await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
      data: { type: 'CALC_BUILD', requestId: 201, build: spectreBuild, locale: 'en' },
    });
    const staleOutput = worker.postMessage.mock.calls.at(-1)![0].output;
    expect(staleOutput.context.status).toBe('partial');
    expect(staleOutput.context.reasons).toContain('REQUIRED_DATA_UNAVAILABLE');
    expect(
      staleOutput.context.assets.find((a: { file: string }) => a.file === 'poe2-spectres.json'),
    ).toMatchObject({
      file: 'poe2-spectres.json',
      required: true,
      status: 'unavailable',
    });
    expect(verifiedOutputContext(staleOutput, spectreBuild)).toBe(false);
    expect(worker.spectres).toHaveBeenCalledTimes(1);

    // Core promise was NOT cached as hydrated when spectresReady was false -> retries on next call
    worker.spectres.mockImplementationOnce(async () => {
      worker.spectresLoaded = true;
      return 609;
    });
    await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({
      data: { type: 'CALC_BUILD', requestId: 202, build: spectreBuild, locale: 'en' },
    });
    expect(worker.spectres).toHaveBeenCalledTimes(2);
    // Still partial because the stale manifest has no spectres declaration/hash
    const staleRetryOutput = worker.postMessage.mock.calls.at(-1)![0].output;
    expect(staleRetryOutput.context.status).toBe('partial');
    expect(verifiedOutputContext(staleRetryOutput, spectreBuild)).toBe(false);
  });

  it('retries PoE 2 spectres in store ensureBuildCodecDataLoaded and importPob.worker after transient 0 failure (M1)', async () => {
    vi.resetModules();
    worker.manifest = makePoe2SpectreManifest();
    worker.spectresLoaded = false;

    const { useWebPobStore } = await import('../../store/useWebPobStore');
    const { hydrateWorkerCodecData } = await import('../../workers/importPob.worker');

    // 1. Store ensureBuildCodecDataLoaded('poe2'): fails once (returns 0), then succeeds on retry
    worker.spectres
      .mockImplementationOnce(async () => {
        worker.spectresLoaded = false;
        return 0;
      })
      .mockImplementationOnce(async () => {
        worker.spectresLoaded = true;
        return 609;
      });

    await useWebPobStore.getState().ensureBuildCodecDataLoaded('poe2');
    expect(worker.spectres).toHaveBeenCalledTimes(1);

    await useWebPobStore.getState().ensureBuildCodecDataLoaded('poe2');
    expect(worker.spectres).toHaveBeenCalledTimes(2);
    expect(worker.spectresLoaded).toBe(true);

    // Subsequent call after success uses cached promise without re-fetching
    await useWebPobStore.getState().ensureBuildCodecDataLoaded('poe2');
    expect(worker.spectres).toHaveBeenCalledTimes(2);

    // 2. importPob.worker hydrateWorkerCodecData('poe2'): retries after transient 0 failure
    worker.spectresLoaded = false;
    worker.spectres
      .mockImplementationOnce(async () => {
        worker.spectresLoaded = false;
        return 0;
      })
      .mockImplementationOnce(async () => {
        worker.spectresLoaded = true;
        return 609;
      });

    await hydrateWorkerCodecData('poe2', '', '/data');
    expect(worker.spectres).toHaveBeenCalledTimes(3);
    expect(worker.spectresLoaded).toBe(false);

    await hydrateWorkerCodecData('poe2', '', '/data');
    expect(worker.spectres).toHaveBeenCalledTimes(4);
    expect(worker.spectresLoaded).toBe(true);
  });

  it('ignores inactive treeSpecs for PoE 2 Timeless metadata and degrades gracefully when optional PoE 2 metadata returns null/404', async () => {
    vi.stubGlobal('self', worker);
    const { ensureBuildTimelessAssets } = await import('../../workers/calc.worker');
    const { hydrateCompactTree, registerTreeData, findShortestPathToNode } = await import('@webpob/data');
    const tree = hydrateCompactTree(
      JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')),
    );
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
  });
});
