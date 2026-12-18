import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CharacterClassDef, GameId, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  clearRegisteredClasses,
  getClassesForGame,
  getClassDef,
  hasRegisteredClasses,
  POE1_CLASSES,
  POE2_CLASSES,
  registerClassesData,
} from './classes.js';
import {
  getLatestTreeVersion,
  getLoadedTreeVersions,
  getTreeForGame,
  hasOfficialTreeLoaded,
  normalizeTreeVersion,
  registerTreeData,
  setLatestTreeVersion,
} from './trees.js';
import {
  getAvailableTreeVersions,
  getDataManifest,
  hydrateCompactTree,
  loadDataManifest,
  loadOfficialClasses,
  loadOfficialTree,
  registerDataManifest,
  resolveTreeFileFromManifest,
  resolveVersionedDataUrl,
  type DataManifest,
  type CompactTreePayload,
} from './treeLoader.js';
import {
  DEFAULT_DATA_CDN_TIMEOUT_MS,
  buildServiceWorkerUrl,
  configureDataCdnBase,
  fetchVersionedDataJson,
  getDataCdnState,
  resetDataCdnState,
} from './manifestResolver.js';
import { registerLocaleOverlay, type LocaleOverlayPack } from './localeOverlay.js';
import { POE1_GEMS, POE2_GEMS } from './gems.js';
import { POE2_RUNE_ZH_CN_NAMES } from './poe2RunesZh.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DATA_DIR = path.resolve(currentDir, '../../../apps/web/public/data');
const manifestPath = path.join(PUBLIC_DATA_DIR, 'manifest.json');

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;

/* ----------------------------- manifest.json ----------------------------- */

describe('manifest.json data contract', () => {
  it('exists and has the expected schema', () => {
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = readJson<DataManifest>(manifestPath);
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.source).toBe('ggg-official');
    expect(Number.isNaN(Date.parse(manifest.generatedAt))).toBe(false);
    expect(Object.keys(manifest.games).sort()).toEqual(['poe1', 'poe2']);
  });

  it('declares latest tree versions and matching tree entries', () => {
    const manifest = readJson<DataManifest>(manifestPath);
    const poe1 = manifest.games.poe1;
    const poe2 = manifest.games.poe2;
    expect(poe1.latestTreeVersion).toBe('3_30');
    expect(poe1.trees[poe1.latestTreeVersion]).toBe('poe1-tree-3_30.json');
    expect(poe2.latestTreeVersion).toBe('1_0');
    expect(poe2.trees['1_0']).toBe('poe2-tree-1_0.json');
    expect(poe2.trees['0_5']).toBe('poe2-tree-0_5.json');
    const historical = readJson<CompactTreePayload>(path.join(PUBLIC_DATA_DIR, poe2.trees['0_5']!));
    expect(historical.game).toBe('poe2');
    expect(historical.version).toBe('0_5');
    expect(Object.keys(hydrateCompactTree(historical).nodes).length).toBeGreaterThan(4000);
  });

  it('hydrates the PoE 2 1.0 tree and provides matching offline classes', () => {
    const payload = readJson<CompactTreePayload>(path.join(PUBLIC_DATA_DIR, 'poe2-tree-1_0.json'));
    const tree = hydrateCompactTree(payload);
    const nodes = Object.values(tree.nodes);
    expect(tree.game).toBe('poe2');
    expect(tree.version).toBe('1_0');
    expect(nodes.length).toBeGreaterThanOrEqual(4900);
    expect(nodes.filter((node) => node.kind === 'jewel').length).toBeGreaterThanOrEqual(60);
    expect(nodes.filter((node) => node.kind === 'keystone').length).toBeGreaterThanOrEqual(38);
    for (const classId of ['Duelist', 'Shadow']) {
      expect(tree.nodes[tree.classStartNodeIds[classId]!]).toBeDefined();
    }
    const { classes } = readJson<{ classes: CharacterClassDef[] }>(path.join(PUBLIC_DATA_DIR, 'poe2-classes.json'));
    expect(classes).toHaveLength(10);
    expect(classes.flatMap((entry) => entry.ascendancies)).toHaveLength(27);
    for (const entry of classes) {
      expect(entry.name.zh).toMatch(/[\u3400-\u9fff]/u);
      const fallback = POE2_CLASSES.find((candidate) => candidate.id === entry.id)!;
      // Ascendancy order can differ; names, summaries and base attributes must agree.
      // Offline fallback classes also supply explicit zhTw names before the TW overlay loads.
      const stripOptionalZhTw = <T extends { name: { en: string; zh: string; zhTw?: string } }>(obj: T) => ({
        ...obj,
        name: { en: obj.name.en, zh: obj.name.zh },
      });
      expect(stripOptionalZhTw({ ...fallback, ascendancies: undefined }))
        .toEqual(stripOptionalZhTw({ ...entry, ascendancies: undefined }));
      expect([...fallback.ascendancies].sort((a, b) => a.id.localeCompare(b.id)).map(stripOptionalZhTw))
        .toEqual([...entry.ascendancies].sort((a, b) => a.id.localeCompare(b.id)).map(stripOptionalZhTw));
      expect(fallback.name.zhTw).toMatch(/[\u3400-\u9fff]/u);
      for (const ascendancy of fallback.ascendancies) expect(ascendancy.name.zhTw).toMatch(/[\u3400-\u9fff]/u);
      for (const ascendancy of entry.ascendancies) expect(ascendancy.name.zh).toMatch(/[\u3400-\u9fff]/u);
    }
  });

  it('every referenced data file exists under apps/web/public/data', () => {
    const manifest = readJson<DataManifest>(manifestPath);
    const missing: string[] = [];
    for (const [game, entry] of Object.entries(manifest.games)) {
      for (const [version, file] of Object.entries(entry.trees)) {
        if (!fs.existsSync(path.join(PUBLIC_DATA_DIR, file))) missing.push(`${game} tree ${version}: ${file}`);
      }
      for (const field of ['classes', 'gems', 'bases', 'uniques'] as const) {
        const file = entry[field];
        if (!fs.existsSync(path.join(PUBLIC_DATA_DIR, file))) missing.push(`${game} ${field}: ${file}`);
      }
      expect(entry.craftMods).toBe(`${game}-craft-mods.json`);
      if (!entry.craftMods || !fs.existsSync(path.join(PUBLIC_DATA_DIR, entry.craftMods))) {
        missing.push(`${game} craftMods: ${entry.craftMods}`);
      }
      if (entry.ascendancyArt && !fs.existsSync(path.join(PUBLIC_DATA_DIR, entry.ascendancyArt))) {
        missing.push(`${game} ascendancyArt: ${entry.ascendancyArt}`);
      }
      if (entry.clusters && !fs.existsSync(path.join(PUBLIC_DATA_DIR, entry.clusters))) {
        missing.push(`${game} clusters: ${entry.clusters}`);
      }
      for (const [loc, file] of Object.entries(entry.i18n ?? {})) {
        if (file && !fs.existsSync(path.join(PUBLIC_DATA_DIR, file))) {
          missing.push(`${game} i18n.${loc}: ${file}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('ships official GGG Traditional Chinese (zh-TW) overlay packs for both PoE 1 and PoE 2', () => {
    const manifest = readJson<DataManifest>(manifestPath);
    const poe1File = manifest.games.poe1.i18n?.['zh-TW'];
    const poe2File = manifest.games.poe2.i18n?.['zh-TW'];
    expect(poe1File).toBe('poe1-i18n-zh-TW.json');
    expect(poe2File).toBe('poe2-i18n-zh-TW.json');

    const poe1Pack = readJson<LocaleOverlayPack>(path.join(PUBLIC_DATA_DIR, poe1File!));
    const poe2Pack = readJson<LocaleOverlayPack>(path.join(PUBLIC_DATA_DIR, poe2File!));
    expect(poe1Pack.ascendancies.Warden).toBe('守林人');
    expect(poe1Pack.ascendancies.Trickster).toBe('詐欺師');
    expect(Object.keys(poe1Pack.nodes).length).toBeGreaterThan(2500);
    expect(Object.keys(poe1Pack.gems).length).toBeGreaterThan(800);

    expect(poe2Pack.classes.Sorceress).toBe('女術者');
    expect(poe2Pack.classes.Monk).toBe('僧侶');
    expect(poe2Pack.classes.Duelist).toBe('決鬥者');
    expect(poe2Pack.classes.Shadow).toBe('暗影刺客');
    expect(poe2Pack.ascendancies.Knight).toBe('騎士');
    expect(poe2Pack.ascendancies['Master at Arms']).toBe('武器大師');
    expect(poe2Pack.ascendancies.Assassin).toBe('刺客');
    expect(poe2Pack.ascendancies.Infiltrator).toBe('潛入者');
    expect(poe2Pack.ascendancies.Infernalist).toBe('獄火師');
    expect(poe2Pack.ascendancies.Chronomancer).toBe('時空幻術師');
    expect(poe2Pack.ascendancies['Gemling Legionnaire']).toBe('古靈軍團');
    expect(Object.keys(poe2Pack.nodes).length).toBeGreaterThan(4000);
    expect(Object.keys(poe2Pack.gems).length).toBeGreaterThan(900);

    registerLocaleOverlay('poe2', 'zh-TW', poe2Pack);
    const sorceress = getClassDef('poe2', 'Sorceress');
    expect(sorceress.name.zhTw).toBe('女術者');
  });

  it('references tree payloads whose game/version match the manifest keys', () => {
    const manifest = readJson<DataManifest>(manifestPath);
    for (const [game, entry] of Object.entries(manifest.games) as Array<[GameId, DataManifest['games'][GameId]]>) {
      for (const [version, file] of Object.entries(entry.trees)) {
        const payload = readJson<{ game?: string; version?: string; nodes?: unknown[] }>(
          path.join(PUBLIC_DATA_DIR, file),
        );
        expect(payload.game).toBe(game);
        expect(normalizeTreeVersion(payload.version)).toBe(normalizeTreeVersion(version));
        expect(Array.isArray(payload.nodes)).toBe(true);
      }
    }
  });

  it('maintains 100% SHA-256 content hash parity across every static file in apps/web/public/data', () => {
    const manifest = readJson<DataManifest>(manifestPath);
    expect(manifest.hashes).toBeDefined();
    const hashes = manifest.hashes ?? {};

    const expected: Record<string, string> = {};
    const walk = (dir: string, prefix = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (rel === 'manifest.json' || rel === 'timeless-r2' || rel.startsWith('timeless-r2/')) continue;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(abs, rel);
        else if (entry.isFile()) {
          expected[rel] = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex').slice(0, 10);
        }
      }
    };
    walk(PUBLIC_DATA_DIR);

    const mismatches: string[] = [];
    for (const [rel, sha] of Object.entries(expected)) {
      if (hashes[rel] !== sha) {
        mismatches.push(`${rel}: expected ${sha}, got ${hashes[rel] ?? '(missing)'} (run node scripts/sync-manifest-hashes.mjs)`);
      }
    }
    for (const rel of Object.keys(hashes)) {
      if (!(rel in expected)) {
        mismatches.push(`${rel}: stale hash entry for deleted file`);
      }
    }
    expect(mismatches).toEqual([]);
  });
});

describe('resolveVersionedDataUrl', () => {
  it('appends ?v=<hash> for hashed data files, keeps manifest.json unversioned, and falls back cleanly when hash is absent', () => {
    const withHashes: DataManifest = {
      ...sampleManifest(),
      hashes: {
        'poe1-tree-3_30.json': 'a1b2c3d4e5',
        'timeless/poe1-lethal-pride.bin': '9988776655',
      },
    };
    expect(resolveVersionedDataUrl('/data', 'manifest.json', withHashes)).toBe('/data/manifest.json');
    expect(resolveVersionedDataUrl('/data/', 'poe1-tree-3_30.json', withHashes)).toBe(
      '/data/poe1-tree-3_30.json?v=a1b2c3d4e5',
    );
    expect(resolveVersionedDataUrl('/data', '/data/timeless/poe1-lethal-pride.bin', withHashes)).toBe(
      '/data/timeless/poe1-lethal-pride.bin?v=9988776655',
    );
    // Missing hash entry or null manifest stays backward-compatible without ?v=
    expect(resolveVersionedDataUrl('/data', 'poe1-tree-3_25.json', withHashes)).toBe(
      '/data/poe1-tree-3_25.json',
    );
    expect(resolveVersionedDataUrl('/data', 'poe1-tree-3_30.json', null)).toBe(
      '/data/poe1-tree-3_30.json',
    );
  });
});

/* ------------------------------ classes json ----------------------------- */

const assertClassesPayload = (
  file: string,
  expectedGame: GameId,
  fallback: CharacterClassDef[],
) => {
  const payload = readJson<{ game?: string; version?: string; classes?: CharacterClassDef[] }>(
    path.join(PUBLIC_DATA_DIR, file),
  );
  expect(payload.game).toBe(expectedGame);
  expect(typeof payload.version).toBe('string');
  expect(Array.isArray(payload.classes)).toBe(true);
  const classes = payload.classes!;
  expect(classes.length).toBeGreaterThan(0);
  expect(classes.map((c) => c.id)).toEqual(fallback.map((c) => c.id));

  for (const cls of classes) {
    expect(cls.id.length).toBeGreaterThan(0);
    expect(cls.name.en.length).toBeGreaterThan(0);
    // Chinese names must be present, non-empty, and actually CJK text.
    expect(cls.name.zh.trim().length).toBeGreaterThan(0);
    expect(/[\u4e00-\u9fff]/.test(cls.name.zh)).toBe(true);
    expect(cls.ascendancies.length).toBeGreaterThan(0);
    for (const asc of cls.ascendancies) {
      expect(asc.id.length).toBeGreaterThan(0);
      expect(/[\u4e00-\u9fff]/.test(asc.name.zh)).toBe(true);
    }
  }
};

describe('poe1-classes.json / poe2-classes.json', () => {
  it('poe1 classes payload is valid with Chinese names', () => {
    assertClassesPayload('poe1-classes.json', 'poe1', POE1_CLASSES);
  });

  it('poe2 classes payload is valid with Chinese names', () => {
    assertClassesPayload('poe2-classes.json', 'poe2', POE2_CLASSES);
  });
});

/* --------------------------- dynamic classes ---------------------------- */

describe('registerClassesData', () => {
  afterEach(() => clearRegisteredClasses());

  it('overrides the offline fallback when registered', () => {
    expect(getClassesForGame('poe1')).toEqual(POE1_CLASSES);
    const custom: CharacterClassDef[] = [
      {
        id: 'Warden2',
        name: { en: 'Warden II', zh: '守望者二' },
        baseStr: 10,
        baseDex: 30,
        baseInt: 10,
        ascendancies: [
          { id: 'Bark', name: { en: 'Bark', zh: '树皮' }, summary: { en: 'x', zh: 'x' } },
        ],
      },
    ];
    registerClassesData('poe1', custom);
    expect(hasRegisteredClasses('poe1')).toBe(true);
    expect(getClassesForGame('poe1')).toEqual(custom);
    expect(getClassDef('poe1', 'Warden2').name.zh).toBe('守望者二');
    expect(getClassDef('poe1', 'DoesNotExist').id).toBe('Warden2');
  });

  it('clears back to the fallback on empty registration', () => {
    registerClassesData('poe2', [{ ...POE2_CLASSES[0]!, id: 'Temp' }]);
    expect(getClassesForGame('poe2')[0]!.id).toBe('Temp');
    registerClassesData('poe2', []);
    expect(getClassesForGame('poe2')).toEqual(POE2_CLASSES);
    expect(hasRegisteredClasses('poe2')).toBe(false);
  });

  it('is scoped per game', () => {
    registerClassesData('poe1', [{ ...POE1_CLASSES[0]!, id: 'ScopedOne' }]);
    expect(getClassesForGame('poe2')).toEqual(POE2_CLASSES);
    expect(getClassesForGame('poe1')[0]!.id).toBe('ScopedOne');
  });
});

/* ---------------------------- multi-version trees ----------------------- */

const makeTree = (game: GameId, version: string): PassiveTreeData => {
  const node: PassiveNode = {
    id: 1,
    name: { en: `Node ${version}`, zh: `节点${version}` },
    kind: 'small',
    x: 1,
    y: 2,
    stats: [],
    adjacent: [],
  };
  return {
    game,
    version,
    isOfficialFull: true,
    nodes: { 1: node },
    classStartNodeIds: { Witch: 1 },
  };
};

describe('multi-version tree registry', () => {
  const freshGame = (): GameId => 'poe2';

  beforeEach(() => {
    // Clear any prior registrations so each test starts from the sample fallback.
    const game = freshGame();
    for (const version of getLoadedTreeVersions(game)) {
      registerTreeData({ ...makeTree(game, version), isOfficialFull: false });
    }
    registerDataManifest(null);
  });

  it('normalizes version keys consistently', () => {
    expect(normalizeTreeVersion('3.30')).toBe('3_30');
    expect(normalizeTreeVersion('3-30')).toBe('3_30');
    expect(normalizeTreeVersion('v3_30')).toBe('3_30');
    expect(normalizeTreeVersion('  0_5 ')).toBe('0_5');
    expect(normalizeTreeVersion(undefined)).toBe('');
  });

  it('stores multiple versions and returns each exactly', () => {
    const game = freshGame();
    const v05 = makeTree(game, '0_5');
    const v10 = makeTree(game, '1_0');
    registerTreeData(v10);
    registerTreeData(v05);
    setLatestTreeVersion(game, '1_0');

    expect(hasOfficialTreeLoaded(game)).toBe(true);
    expect(hasOfficialTreeLoaded(game, '0_5')).toBe(true);
    expect(hasOfficialTreeLoaded(game, '1.0')).toBe(true);
    expect(getLoadedTreeVersions(game).sort()).toEqual(['0_5', '1_0']);

    expect(getTreeForGame(game, '0_5').version).toBe('0_5');
    expect(getTreeForGame(game, '1.0').version).toBe('1_0');
    expect(getLatestTreeVersion(game)).toBe('1_0');
  });

  it('falls back to the latest official tree when a version is missing', () => {
    const game = freshGame();
    registerTreeData(makeTree(game, '0_5'));
    const v10 = makeTree(game, '1_0');
    registerTreeData(v10);
    setLatestTreeVersion(game, '1_0');
    expect(getTreeForGame(game, '9_9').version).toBe('1_0');
  });

  it('does not treat a loaded historical tree as latest when manifest latest is unloaded', () => {
    const game = freshGame();
    registerTreeData(makeTree(game, '0_5'));
    setLatestTreeVersion(game, '1_0');
    expect(hasOfficialTreeLoaded(game, '0_5')).toBe(true);
    expect(hasOfficialTreeLoaded(game, '1_0')).toBe(false);
    expect(hasOfficialTreeLoaded(game, 'latest')).toBe(false);
    expect(hasOfficialTreeLoaded(game)).toBe(false);

    registerTreeData(makeTree(game, '1_0'));
    expect(hasOfficialTreeLoaded(game, 'latest')).toBe(true);
    expect(hasOfficialTreeLoaded(game)).toBe(true);
    expect(getTreeForGame(game).version).toBe('1_0');
  });

  it('returns the sample tree when no official tree is loaded', () => {
    const game = freshGame();
    for (const version of getLoadedTreeVersions(game)) {
      registerTreeData({ ...makeTree(game, version), isOfficialFull: false });
    }
    expect(hasOfficialTreeLoaded(game)).toBe(false);
    expect(getTreeForGame(game).nodes[1]).toBeUndefined();
  });
});

/* ------------------------------ manifest utils -------------------------- */

const sampleManifest = (): DataManifest => ({
  schemaVersion: 1,
  generatedAt: '2026-11-27T00:00:00.000Z',
  source: 'ggg-official',
  games: {
    poe1: {
      latestTreeVersion: '3_30',
      trees: { '3_30': 'poe1-tree-3_30.json', '3_25': 'poe1-tree-3_25.json' },
      classes: 'poe1-classes.json',
      gems: 'poe1-gems.json',
      bases: 'poe1-bases.json',
      uniques: 'poe1-uniques.json',
      clusters: 'poe1-clusters.json',
      ascendancyArt: 'ascendancy-art.json',
    },
    poe2: {
      latestTreeVersion: '1_0',
      trees: { '0_5': 'poe2-tree-0_5.json', '1_0': 'poe2-tree-1_0.json' },
      classes: 'poe2-classes.json',
      gems: 'poe2-gems.json',
      bases: 'poe2-bases.json',
      uniques: 'poe2-uniques.json',
      ascendancyArt: 'ascendancy-art.json',
    },
  },
});

describe('manifest loading helpers', () => {
  beforeEach(() => registerDataManifest(null));
  afterEach(() => registerDataManifest(null));

  it('lists both games newest-first using numeric semantic version components', () => {
    const manifest = sampleManifest();
    manifest.games.poe2.trees = Object.fromEntries(
      ['0_1', '0_3', '1_0', '0_5', '0_2', '0_4'].map((version) => [version, `poe2-tree-${version}.json`]),
    );
    expect(getAvailableTreeVersions('poe2', manifest)).toEqual(['1_0', '0_5', '0_4', '0_3', '0_2', '0_1']);
    manifest.games.poe1.trees = { '3_9': 'old.json', '3_30': 'latest.json', '3_29': 'previous.json' };
    expect(getAvailableTreeVersions('poe1', manifest)).toEqual(['3_30', '3_29', '3_9']);
    expect(Object.keys(manifest.games.poe1.trees)).toEqual(['3_9', '3_30', '3_29']);
  });

  it('uses the registered manifest when omitted or null and tolerates missing data', () => {
    expect(getAvailableTreeVersions('poe2')).toEqual([]);
    registerDataManifest(sampleManifest());
    expect(getAvailableTreeVersions('poe2')).toEqual(['1_0', '0_5']);
    expect(getAvailableTreeVersions('poe2', null)).toEqual(['1_0', '0_5']);
    const explicit = sampleManifest();
    explicit.games.poe2.trees = {};
    expect(getAvailableTreeVersions('poe2', explicit)).toEqual([]);
    delete (explicit.games as Partial<DataManifest['games']>).poe2;
    expect(getAvailableTreeVersions('poe2', explicit)).toEqual([]);
  });

  it('registerDataManifest / getDataManifest round-trip', () => {
    expect(getDataManifest()).toBeNull();
    const manifest = sampleManifest();
    registerDataManifest(manifest);
    expect(getDataManifest()).toBe(manifest);
  });

  it('loadDataManifest returns null without throwing when fetch is unavailable', async () => {
    const original = globalThis.fetch;
    // @ts-expect-error intentionally remove fetch to simulate offline/unit-test env
    delete globalThis.fetch;
    try {
      const manifest = await loadDataManifest('/does-not-matter');
      expect(manifest).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('loadDataManifest fetches and caches manifest.json', async () => {
    const manifest = sampleManifest();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    try {
      const loaded = await loadDataManifest('/data');
      expect(loaded?.games.poe1.latestTreeVersion).toBe('3_30');
      expect(getDataManifest()).toBe(loaded);
      // Cached: a second call must not re-fetch.
      await loadDataManifest('/data');
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('resolveTreeFileFromManifest', () => {
  it('resolves an exact historical version', () => {
    expect(resolveTreeFileFromManifest(sampleManifest(), 'poe1', '3_25')).toBe('poe1-tree-3_25.json');
    expect(resolveTreeFileFromManifest(sampleManifest(), 'poe1', '3.25')).toBe('poe1-tree-3_25.json');
  });

  it('falls back to latestTreeVersion for a missing/omitted version', () => {
    expect(resolveTreeFileFromManifest(sampleManifest(), 'poe1')).toBe('poe1-tree-3_30.json');
    expect(resolveTreeFileFromManifest(sampleManifest(), 'poe2', '9_9')).toBe('poe2-tree-1_0.json');
  });

  it('returns undefined when the manifest or game entry is missing', () => {
    expect(resolveTreeFileFromManifest(null, 'poe1')).toBeUndefined();
    const manifest = sampleManifest();
    delete (manifest.games as Partial<DataManifest['games']>).poe2;
    expect(resolveTreeFileFromManifest(manifest, 'poe2')).toBeUndefined();
  });
});

/* ------------------------ end-to-end loaders (fetch) --------------------- */

const makeCompactPayload = (game: GameId, version: string) => ({
  game,
  version,
  bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  classStartNodeIds: { Witch: 7 },
  groups: {},
  nodes: [
    {
      id: 7,
      en: `Start ${version}`,
      zh: `起点${version}`,
      k: 's' as const,
      x: 0,
      y: 0,
      adj: [] as number[],
    },
  ],
});

describe('loadOfficialTree / loadOfficialClasses manifest resolution', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    registerDataManifest(sampleManifest());
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    registerDataManifest(null);
    clearRegisteredClasses();
  });

  it('loads and caches historical PoE 2 0.5 and latest 1.0 trees independently', async () => {
    for (const version of ['0_5', '1_0']) {
      registerTreeData({ ...makeTree('poe2', version), isOfficialFull: false });
    }
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (!url.includes('poe2-tree-')) return new Response('missing', { status: 404 });
      requestedUrls.push(url);
      const version = url.includes('0_5') ? '0_5' : '1_0';
      return new Response(JSON.stringify(makeCompactPayload('poe2', version)), { status: 200 });
    }) as typeof fetch;
    const historical = await loadOfficialTree('poe2', '/data', '0_5');
    const latest = await loadOfficialTree('poe2', '/data', '1_0');
    expect(historical.version).toBe('0_5');
    expect(latest.version).toBe('1_0');
    expect(await loadOfficialTree('poe2', '/data', '0_5')).toBe(historical);
    expect(await loadOfficialTree('poe2', '/data', '1_0')).toBe(latest);
    expect(requestedUrls).toEqual(['/data/poe2-tree-0_5.json', '/data/poe2-tree-1_0.json']);
    expect(getLatestTreeVersion('poe2')).toBe('1_0');
  });

  it('loadOfficialTree resolves the filename from the manifest for a historical version', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      // Historical 3_25 tree from the sample manifest.
      return new Response(JSON.stringify(makeCompactPayload('poe1', '3_25')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const tree = await loadOfficialTree('poe1', '/data', '3_25');
    expect(requestedUrls).toContain('/data/poe1-tree-3_25.json');
    expect(tree.version).toBe('3_25');
    expect(hasOfficialTreeLoaded('poe1', '3_25')).toBe(true);
    expect(getTreeForGame('poe1', '3_25').nodes[7]?.name.en).toBe('Start 3_25');
  });

  it('loadOfficialTree honours the requested version even if the payload version differs', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(makeCompactPayload('poe1', '3_24')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const tree = await loadOfficialTree('poe1', '/data', '3_25');
    expect(tree.version).toBe('3_25');
    expect(getTreeForGame('poe1', '3_25').nodes[7]).toBeDefined();
  });

  it('loadOfficialClasses registers manifest-provided classes', async () => {
    const classes: CharacterClassDef[] = [
      {
        id: 'ManifestWitch',
        name: { en: 'Manifest Witch', zh: '清单女巫' },
        baseStr: 14,
        baseDex: 14,
        baseInt: 32,
        ascendancies: [{ id: 'Asc', name: { en: 'Asc', zh: '升华' }, summary: { en: 'x', zh: 'x' } }],
      },
    ];
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ game: 'poe1', version: '3_25', classes }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const loaded = await loadOfficialClasses('poe1', '/data');
    expect(loaded.map((c) => c.id)).toEqual(['ManifestWitch']);
    expect(getClassesForGame('poe1')[0]!.name.zh).toBe('清单女巫');
  });

  it('loadOfficialClasses falls back to offline defaults on a failed fetch', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 404 })) as typeof fetch;
    const loaded = await loadOfficialClasses('poe1', '/data');
    expect(loaded).toEqual(POE1_CLASSES);
  });

  it('appends ?v=<hash> automatically in loadOfficialTree and loadOfficialClasses when manifest.hashes is populated', async () => {
    registerDataManifest({
      ...sampleManifest(),
      hashes: {
        'poe1-tree-3_25.json': 'deadbeef01',
        'poe1-classes.json': 'cafebabe02',
      },
    });
    // Reset any cached 3_25 tree so loadOfficialTree issues fetch
    for (const ver of getLoadedTreeVersions('poe1')) {
      registerTreeData({ ...makeTree('poe1', ver), isOfficialFull: false });
    }
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('poe1-classes.json')) {
        return new Response(JSON.stringify({ game: 'poe1', version: '3_30', classes: POE1_CLASSES }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(makeCompactPayload('poe1', '3_25')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await loadOfficialTree('poe1', '/data', '3_25');
    await loadOfficialClasses('poe1', '/data');
    expect(requestedUrls).toContain('/data/poe1-tree-3_25.json?v=deadbeef01');
    expect(requestedUrls).toContain('/data/poe1-classes.json?v=cafebabe02');
  });
});

/* ---------------- VITE_DATA_CDN_BASE routing, fallback & breaker ---------------- */

describe('VITE_DATA_CDN_BASE static data CDN, auto-fallback, and session circuit breaker', () => {
  const originalFetch = globalThis.fetch;

  const manifestWithHashes = (): DataManifest => ({
    ...sampleManifest(),
    hashes: {
      'poe1-tree-3_30.json': '1111aaaa22',
      'poe1-classes.json': '3333bbbb44',
      'poe1-bases.json': '5555cccc66',
      'poe1-uniques.json': '7777dddd88',
      'timeless/poe1-lethal-pride.bin': '9999eeee00',
    },
  });

  beforeEach(() => {
    resetDataCdnState();
    registerDataManifest(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetDataCdnState();
    registerDataManifest(null);
    clearRegisteredClasses();
  });

  it('1) routes 100% same-origin when VITE_DATA_CDN_BASE is unset or empty', async () => {
    configureDataCdnBase('');
    const manifest = manifestWithHashes();
    registerDataManifest(manifest);

    expect(buildServiceWorkerUrl('')).toBe('/sw.js');
    expect(DEFAULT_DATA_CDN_TIMEOUT_MS).toBeGreaterThanOrEqual(4500);
    expect(DEFAULT_DATA_CDN_TIMEOUT_MS).toBeLessThanOrEqual(5000);
    expect(getDataCdnState().timeoutMs).toBe(4800);
    expect(resolveVersionedDataUrl('/data', 'manifest.json', manifest)).toBe('/data/manifest.json');
    expect(resolveVersionedDataUrl('/data', 'poe1-tree-3_30.json', manifest)).toBe(
      '/data/poe1-tree-3_30.json?v=1111aaaa22',
    );

    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const payload = await fetchVersionedDataJson<{ ok: boolean }>('/data', 'poe1-classes.json', manifest);
    expect(payload).toEqual({ ok: true });
    expect(calls).toEqual(['/data/poe1-classes.json?v=3333bbbb44']);
  });

  it('2) keeps /data/manifest.json and unhashed files same-origin while routing ?v=<hash> files to CDN (unless ?nocdn=1)', async () => {
    configureDataCdnBase('https://cdn.example.test/');
    expect(buildServiceWorkerUrl('https://cdn.example.test/data/')).toBe(
      '/sw.js?cdnOrigin=https%3A%2F%2Fcdn.example.test',
    );

    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url === '/data/manifest.json') {
        return new Response(JSON.stringify(manifestWithHashes()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ source: 'cdn', url }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const manifest = await loadDataManifest('/data');
    expect(calls).toEqual(['/data/manifest.json']);
    expect(resolveVersionedDataUrl('/data', 'manifest.json', manifest)).toBe('/data/manifest.json');
    // Unhashed historical file stays same-origin
    expect(resolveVersionedDataUrl('/data', 'poe1-tree-3_25.json', manifest)).toBe(
      '/data/poe1-tree-3_25.json',
    );
    // Hashed files route to CDN
    expect(resolveVersionedDataUrl('/data', 'poe1-tree-3_30.json', manifest)).toBe(
      'https://cdn.example.test/data/poe1-tree-3_30.json?v=1111aaaa22',
    );

    const res = await fetchVersionedDataJson<{ source: string; url: string }>(
      '/data',
      'poe1-classes.json',
      manifest,
    );
    expect(res.source).toBe('cdn');
    expect(calls).toEqual([
      '/data/manifest.json',
      'https://cdn.example.test/data/poe1-classes.json?v=3333bbbb44',
    ]);

    // Debug query switch ?nocdn=1 forces same-origin cleanly
    configureDataCdnBase('https://cdn.example.test', { search: '?lang=zh-CN&nocdn=1' });
    expect(resolveVersionedDataUrl('/data', 'poe1-tree-3_30.json', manifest)).toBe(
      '/data/poe1-tree-3_30.json?v=1111aaaa22',
    );
  });

  it('3) transparently falls back to same-origin on CDN network/CORS error, non-2xx, invalid JSON, or timeout', async () => {
    const manifest = manifestWithHashes();
    registerDataManifest(manifest);

    // Case A: Network / CORS error
    configureDataCdnBase('https://cdn.example.test', { maxConsecutiveFailures: 5 });
    let calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://cdn.example.test')) {
        throw new TypeError('Failed to fetch (CORS/network)');
      }
      return new Response(JSON.stringify({ recovered: 'network' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    expect(
      await fetchVersionedDataJson<{ recovered: string }>('/data', 'poe1-classes.json', manifest),
    ).toEqual({ recovered: 'network' });
    expect(calls).toEqual([
      'https://cdn.example.test/data/poe1-classes.json?v=3333bbbb44',
      '/data/poe1-classes.json?v=3333bbbb44',
    ]);

    // Case B: Non-2xx (502 Bad Gateway)
    calls = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://cdn.example.test')) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return new Response(JSON.stringify({ recovered: 'http-502' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    expect(
      await fetchVersionedDataJson<{ recovered: string }>('/data', 'poe1-bases.json', manifest),
    ).toEqual({ recovered: 'http-502' });
    expect(calls).toEqual([
      'https://cdn.example.test/data/poe1-bases.json?v=5555cccc66',
      '/data/poe1-bases.json?v=5555cccc66',
    ]);

    // Case C: Corrupt / truncated JSON body despite HTTP 200
    calls = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://cdn.example.test')) {
        return new Response('{corrupt-json', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ recovered: 'bad-json' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    expect(
      await fetchVersionedDataJson<{ recovered: string }>('/data', 'poe1-uniques.json', manifest),
    ).toEqual({ recovered: 'bad-json' });
    expect(calls).toEqual([
      'https://cdn.example.test/data/poe1-uniques.json?v=7777dddd88',
      '/data/poe1-uniques.json?v=7777dddd88',
    ]);

    // Case D: AbortController timeout on slow/stalled CDN
    configureDataCdnBase('https://cdn.example.test', { timeoutMs: 30, maxConsecutiveFailures: 5 });
    calls = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://cdn.example.test')) {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        });
      }
      return new Response(JSON.stringify({ recovered: 'timeout' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    expect(
      await fetchVersionedDataJson<{ recovered: string }>('/data', 'poe1-tree-3_30.json', manifest),
    ).toEqual({ recovered: 'timeout' });
    expect(calls).toEqual([
      'https://cdn.example.test/data/poe1-tree-3_30.json?v=1111aaaa22',
      '/data/poe1-tree-3_30.json?v=1111aaaa22',
    ]);
  });

  it('4) trips session circuit breaker after 2 consecutive CDN failures so subsequent requests go directly to same-origin', async () => {
    const manifest = manifestWithHashes();
    registerDataManifest(manifest);
    configureDataCdnBase('https://cdn.example.test');

    let cdnShouldFail = true;
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://cdn.example.test')) {
        if (cdnShouldFail) return new Response('Gateway Timeout', { status: 504 });
        return new Response(JSON.stringify({ from: 'cdn' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ from: 'origin' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    // 1st failure -> falls back to origin; breaker NOT tripped yet (consecutiveFailures = 1)
    expect(await fetchVersionedDataJson<{ from: string }>('/data', 'poe1-classes.json', manifest)).toEqual({
      from: 'origin',
    });
    expect(getDataCdnState().consecutiveFailures).toBe(1);
    expect(getDataCdnState().tripped).toBe(false);

    // Transient recovery resets consecutiveFailures back to 0!
    cdnShouldFail = false;
    expect(await fetchVersionedDataJson<{ from: string }>('/data', 'poe1-bases.json', manifest)).toEqual({
      from: 'cdn',
    });
    expect(getDataCdnState().consecutiveFailures).toBe(0);
    expect(getDataCdnState().tripped).toBe(false);

    // Now 2 consecutive failures trip the session circuit breaker permanently for this session
    cdnShouldFail = true;
    await fetchVersionedDataJson('/data', 'poe1-classes.json', manifest);
    await fetchVersionedDataJson('/data', 'poe1-bases.json', manifest);
    expect(getDataCdnState().consecutiveFailures).toBe(2);
    expect(getDataCdnState().tripped).toBe(true);

    // 3rd & 4th requests go DIRECTLY to same-origin with ZERO CDN attempts!
    calls.length = 0;
    expect(resolveVersionedDataUrl('/data', 'poe1-uniques.json', manifest)).toBe(
      '/data/poe1-uniques.json?v=7777dddd88',
    );
    expect(await fetchVersionedDataJson<{ from: string }>('/data', 'poe1-uniques.json', manifest)).toEqual({
      from: 'origin',
    });
    expect(
      await fetchVersionedDataJson<{ from: string }>('/data', 'poe1-tree-3_30.json', manifest),
    ).toEqual({ from: 'origin' });
    expect(calls).toEqual([
      '/data/poe1-uniques.json?v=7777dddd88',
      '/data/poe1-tree-3_30.json?v=1111aaaa22',
    ]);
  });
});

describe('Official Tencent CN unpacked skill names regression', () => {
  interface CompactGemRecord {
    id: string;
    en: string;
    zh?: string;
    cat?: string;
  }

  it('locks official Tencent CN unpacked gem names for PoE 1 with full-width support suffix', () => {
    const { gems } = readJson<{ gems: CompactGemRecord[] }>(path.join(PUBLIC_DATA_DIR, 'poe1-gems.json'));
    const byEn = new Map(gems.map((g) => [g.en, g.zh]));
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['Divine Ire', '圣怨'],
      ['Sunder', '大地震击'],
      ['Blight', '枯萎'],
      ["Assassin's Mark", '刺客印记'],
      ['Blasphemy', '诅咒光环（辅）'],
      ['Spell Echo', '施法回响（辅）'],
      ['Essence Drain', '精华吸取'],
      ['Shock Nova', '闪电新星'],
      ['Advanced Traps', '陷阱冷却（辅）'],
      ['Barrage', '弹幕'],
      ['Impale', '穿刺（辅）'],
      ['Slower Projectiles', '投射物减速（辅）'],
      ['Ice Nova of Frostbolts', '寒冰弹之冰霜新星'],
    ];
    for (const [en, zh] of expected) {
      expect(byEn.get(en), `poe1 ${en}`).toBe(zh);
    }
    expect(gems.filter((g) => g.zh?.includes('(辅)'))).toEqual([]);
    expect(gems.filter((g) => g.zh && /\[[^\]]*\|[^\]]*\]/.test(g.zh))).toEqual([]);

    const curatedById = new Map(POE1_GEMS.map((g) => [g.id, g.name.zh]));
    expect(curatedById.get('poe1_ice_nova')).toBe('寒冰弹之冰霜新星');
    expect(curatedById.get('poe1_sup_spell_echo')).toBe('施法回响（辅）');
  });

  it('locks official Tencent CN unpacked gem names for PoE 2 and aligns curated fallbacks', () => {
    const { gems } = readJson<{ gems: CompactGemRecord[] }>(path.join(PUBLIC_DATA_DIR, 'poe2-gems.json'));
    const byEn = new Map(gems.map((g) => [g.en, g.zh]));
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['Cast on Dodge', '翻滚时施放'],
      ['Bind Spectre', '束缚灵体'],
      ['Summon Companion', '召唤同伴'],
      ['Raise Husk', '躯壳复苏'],
      ['Comet', '彗星落'],
      ['Ice Strike', '幽寒打'],
      ['Hammer of the Gods', '诸天之锤'],
      ['Grim Feast', '饕餮飨宴'],
      ['Rapid Casting I', '快速施法 I'],
      ['Rapid Attacks I', '快速攻击 I'],
      ['Elemental Armament I', '元素军械 I'],
      ['Lightning Attunement', '闪电协调'],
      ['Supercritical', '特化暴击'],
      ['Armour Break II', '护甲粉碎 II'],
      ['Exploit Weakness', '弱点击破'],
      ['Immolate', '焚祭'],
      ['Measured Ammo Conservation', '从容节省弹药'],
      ["Ruzhan's Gambit", '鲁詹之布局'],
      ['Wasting Hex', '衰败魔蛊'],
    ];
    for (const [en, zh] of expected) {
      expect(byEn.get(en), `poe2 ${en}`).toBe(zh);
    }
    expect(gems.filter((g) => g.zh && /\[[^\]]*\|[^\]]*\]/.test(g.zh))).toEqual([]);

    const curatedById = new Map(POE2_GEMS.map((g) => [g.id, g.name.zh]));
    expect(curatedById.get('poe2_comet')).toBe('彗星落');
    expect(curatedById.get('poe2_ice_strike')).toBe('幽寒打');
    expect(curatedById.get('poe2_hammer_of_the_gods')).toBe('诸天之锤');
    expect(curatedById.get('poe2_grim_feast')).toBe('饕餮飨宴');
    expect(curatedById.get('poe2_rapidcastingsupport')).toBe('快速施法 I');
    expect(curatedById.get('poe2_addedlightningdamagesupport')).toBe('闪电协调');
    expect(curatedById.get('poe2_rapidattackssupport')).toBe('快速攻击 I');
    expect(curatedById.get('poe2_elementalarmamentsupport')).toBe('元素军械 I');
    expect(curatedById.get('poe2_sup_supercritical')).toBe('特化暴击');
  });

  it('locks official Tencent CN unpacked PoE 2 passives, classes, bases, runes, and uniques', () => {
    const classesPayload = readJson<{
      classes: Array<{ id: string; name: { en: string; zh: string }; ascendancies: Array<{ id: string; name: { en: string; zh: string } }> }>;
    }>(path.join(PUBLIC_DATA_DIR, 'poe2-classes.json'));
    const classByEn = new Map(classesPayload.classes.map((c) => [c.name.en, c.name.zh]));
    const ascByEn = new Map(classesPayload.classes.flatMap((c) => c.ascendancies.map((a) => [a.name.en, a.name.zh])));
    expect(classByEn.get('Monk')).toBe('行者');
    expect(classByEn.get('Shadow')).toBe('暗影');
    for (const [en, zh] of [
      ['Chronomancer', '塑时术师'],
      ['Disciple of Varashta', '瓦拉煞的门徒'],
      ['Martial Artist', '武圣'],
      ['Acolyte of Chayula', '夏乌拉追随者'],
      ['Smith of Kitava', '奇塔弗匠师'],
      ['Gemling Legionnaire', '古灵使徒斗士'],
      ['Infernalist', '驱炎使'],
      ['Blood Mage', '命源法师'],
      ['Ritualist', '仪祭师'],
      ['Infiltrator', '潜行者'],
    ] as const) {
      expect(ascByEn.get(en), `poe2 asc ${en}`).toBe(zh);
    }

    const tree10 = readJson<CompactTreePayload>(path.join(PUBLIC_DATA_DIR, 'poe2-tree-1_0.json'));
    const nodeById = new Map(tree10.nodes.map((n) => [n.id, n]));
    for (const [id, en, zh] of [
      [52, "Zealot's Oath", '狂热誓言'],
      [33369, 'Vaal Pact', '瓦尔冥约'],
      [33420, 'Trarthan Ingenuity', '特拉特斯匠心'],
      [55208, 'Arcane Archery', '奥法箭术'],
      [59451, 'Withering Disintegration', '枯萎崩解'],
      [52121, 'Lead the Crusade', '统御圣战'],
      [39210, 'Honourbound', '荣誉誓约'],
      [635, 'Lessons in War', '战争之课'],
      [37, 'Maraketh Artefacts', '马拉克斯神器'],
    ] as const) {
      expect(nodeById.get(id)?.en, `node ${id} en`).toBe(en);
      expect(nodeById.get(id)?.zh, `node ${id} zh`).toBe(zh);
    }
    expect(tree10.nodes.filter((n) => n.zh && /\[[^\]]*\|[^\]]*\]/.test(n.zh))).toEqual([]);

    const basesPayload = readJson<{ bases: Record<string, { zh?: string }> }>(path.join(PUBLIC_DATA_DIR, 'poe2-bases.json'));
    for (const [en, zh] of [
      ['Aegis Buckler', '神佑轻盾'],
      ['Attuned Focus', '协调法器'],
      ['Brigand Mace', '强盗之锤'],
      ['Cursed Blade', '诅咒之刃'],
      ['Hexed Blade', '巫蛊之刃'],
      ['Adorned Coat', '华丽外套'],
      ["Scholar's Raiment", '学者法衣'],
      ['Plumed Cap', '羽饰便帽'],
      ['Plumed Focus', '彩羽法器'],
      ['Garment', '华服装束'],
    ] as const) {
      expect(basesPayload.bases[en]?.zh, `poe2 base ${en}`).toBe(zh);
    }
    expect(Object.values(basesPayload.bases).filter((b) => b.zh && /\[[^\]]*\|[^\]]*\]/.test(b.zh))).toEqual([]);

    for (const [en, zh] of [
      ['Adept Rune', '行家符文'],
      ["Atziri's Soul Core of Alacrity", '阿兹里的敏捷灵核'],
      ['Ancient Rune of Animosity', '憎恨之远古符文'],
      ['Legacy of Ashrend', '拂烬之遗产'],
      ['Legacy of Mjolner', '沉默之雷之遗产'],
    ] as const) {
      expect(POE2_RUNE_ZH_CN_NAMES[en], `poe2 rune ${en}`).toBe(zh);
    }

    const uniquesPayload = readJson<{ uniques: Array<{ en: string; zh?: string; b: string; bz?: string }> }>(
      path.join(PUBLIC_DATA_DIR, 'poe2-uniques.json'),
    );
    const uniqueByEn = new Map(uniquesPayload.uniques.map((u) => [u.en, u]));
    for (const [en, zh, bz] of [
      ['Forbidden Gaze', '荆棘凝视', undefined],
      ['Sandstorm Visage', '禁域面容', undefined],
      ['Guiding Palm', '指引之掌', undefined],
      ['Flesh Crucible', '血肉玄炉', undefined],
      ['Heart of the Well', '泉井之心', undefined],
      ['Skin of the Loyal', undefined, '华服装束'],
      ['Nebuloch', undefined, '强盗之锤'],
      ['The Wailing Wall', undefined, '塑像塔盾'],
      ['Prism Guardian', undefined, '宗室纹章盾'],
    ] as const) {
      const entry = uniqueByEn.get(en);
      expect(entry, `poe2 unique ${en}`).toBeDefined();
      if (zh) expect(entry?.zh, `poe2 unique zh ${en}`).toBe(zh);
      if (bz) expect(entry?.bz, `poe2 unique bz ${en}`).toBe(bz);
    }
    expect(
      uniquesPayload.uniques.find((u) => u.en === 'Grand Spectrum' && u.b === 'Emerald')?.bz,
      'poe2 unique bz Grand Spectrum (Emerald)',
    ).toBe('翡翠');
    expect(uniquesPayload.uniques.filter((u) => u.zh && /\[[^\]]*\|[^\]]*\]/.test(u.zh))).toEqual([]);
  });
});
