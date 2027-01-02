import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import type { CharacterClassDef, GameId } from '@webpob/core';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerClusterNotables,
  registerGameConstants,
  registerGemsData,
  registerPassiveMods,
  registerPoe2RunesData,
  registerPoe2SpectresData,
  registerStatMatcher,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
  type CompactClusterNotablesPayload,
  type CompactTreePayload,
  type GameConstantsOverride,
} from '@webpob/data';
import { registerOfficialItemTemplates } from '@webpob/i18n';

interface OracleSnapshot {
  id: string;
  title: string;
  game: 'poe1' | 'poe2';
  xml: string;
  pobCommit: string;
  oracle: Record<string, number>;
}

interface OracleFixtureCache {
  json: Map<string, unknown>;
  timelessLuts?: Map<string, Buffer>;
}

// Keep compact JSON and LUT fixture data across module reloads in a reused worker.
// Hydrate trees fresh from the cached compact JSON to avoid holding duplicate
// hydrated node graphs or running structuredClone over 15,000+ nodes.
const worker = globalThis as typeof globalThis & { __webpobOracleFixtureCache?: OracleFixtureCache };
const cache: OracleFixtureCache = worker.__webpobOracleFixtureCache ??= { json: new Map() };

function readJson<T>(filename: string): T {
  if (!cache.json.has(filename)) {
    cache.json.set(filename, JSON.parse(fs.readFileSync(filename, 'utf8')));
  }
  return cache.json.get(filename) as T;
}

export const rootDir = fileURLToPath(new URL('../../../', import.meta.url));
export const { snapshots } = readJson<{ snapshots: OracleSnapshot[] }>(path.join(rootDir, 'fixtures/oracle/snapshots.json'));
const dataDir = path.join(rootDir, 'apps/web/public/data');

function registerOracleTree(file: string) {
  const filename = path.join(dataDir, file);
  registerTreeData(hydrateCompactTree(readJson<CompactTreePayload>(filename)));
}

// Keep the worker's parsing data identical in snapshot and matrix calculations.
// Return only public data filenames so a baseline can record what actually loaded.
export function registerOracleWorkerData(game: GameId): string[] {
  const loaded: string[] = [];
  function register<T>(file: string, load: (payload: T) => void, optional = false) {
    const filename = path.join(dataDir, file);
    if (optional && !fs.existsSync(filename)) return;
    load(readJson<T>(filename));
    loaded.push(file);
  }
  register(`${game}-classes.json`, ({ classes }: { classes: CharacterClassDef[] }) => {
    registerClassesData(game, structuredClone(classes));
  });
  register(`${game}-constants.json`, (data: GameConstantsOverride) => registerGameConstants(game, data), true);
  register(`${game}-stat-matcher.json`, registerStatMatcher);
  register(`${game}-passive-mods.json`, registerPassiveMods);
  if (game === 'poe2') register('poe2-passive-mods-1_0.json', registerPassiveMods);
  register('i18n-item-templates.json', registerOfficialItemTemplates, true);
  return loaded;
}

export function registerOracleData() {
  registerOracleTree('poe1-tree-3_30.json');
  registerOracleTree('poe2-tree-0_5.json');
  registerOracleTree('poe2-tree-1_0.json');
  registerGemsData('poe1', readJson(path.join(dataDir, 'poe1-gems.json')));
  registerGemsData('poe2', readJson(path.join(dataDir, 'poe2-gems.json')));
  registerBaseItems(readJson(path.join(dataDir, 'poe1-bases.json')));
  registerBaseItems(readJson(path.join(dataDir, 'poe2-bases.json')));
  const clusters = readJson<CompactClusterNotablesPayload>(path.join(dataDir, 'poe1-clusters.json'));
  registerClusterNotables({
    ...clusters,
    notables: Object.fromEntries(Object.entries(clusters.notables).map(([id, def]) => [id, { ...def }])),
  });
  registerPoe2RunesData(readJson(path.join(dataDir, 'poe2-runes.json')));
  const poe2SpectresPath = path.join(dataDir, 'poe2-spectres.json');
  if (fs.existsSync(poe2SpectresPath)) {
    registerPoe2SpectresData(readJson(poe2SpectresPath));
  }
  for (const game of ['poe1', 'poe2'] as const) {
    registerOracleWorkerData(game);
  }
  registerOracleTimelessData();
}

function readTimelessLuts(): Map<string, Buffer> {
  const luts = new Map<string, Buffer>();
  for (const file of fs.readdirSync(path.join(dataDir, 'timeless')).filter(name => /^poe1-.*\.bin$/.test(name))) {
    luts.set(`timeless/${file}`, inflateRawSync(fs.readFileSync(path.join(dataDir, 'timeless', file))));
  }
  const shardFile = path.join(rootDir, 'fixtures/oracle/timeless-r2-golden-shards.json');
  // Deflate-raw cells retain the original seed columns; unrelated cells are empty.
  const shards = readJson<Record<string, string>>(shardFile);
  for (const [key, encoded] of Object.entries(shards)) {
    luts.set(key, inflateRawSync(Buffer.from(encoded, 'base64')));
  }
  return luts;
}

export function registerOracleTimelessData() {
  for (const game of ['poe1', 'poe2'] as const) {
    const file = path.join(dataDir, `${game}-timeless-jewels.json`);
    if (fs.existsSync(file)) registerTimelessJewelData(game, readJson(file));
  }
  for (const [key, bytes] of cache.timelessLuts ??= readTimelessLuts()) {
    registerTimelessLutBuffer(key, bytes);
  }
}
