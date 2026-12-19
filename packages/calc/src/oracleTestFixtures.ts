import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClusterNotables,
  registerGemsData,
  registerPoe2RunesData,
  registerPoe2SpectresData,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
  type CompactBaseItemsPayload,
  type CompactClusterNotablesPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
  type Poe2SpectresPayload,
} from '@webpob/data';

interface OracleSnapshot {
  id: string;
  title: string;
  game: 'poe1' | 'poe2';
  xml: string;
  pobCommit: string;
  oracle: Record<string, number>;
}

export const rootDir = fileURLToPath(new URL('../../../', import.meta.url));
const snapFile = path.join(rootDir, 'fixtures/oracle/snapshots.json');
export const snapshots = (JSON.parse(fs.readFileSync(snapFile, 'utf8')) as { snapshots: OracleSnapshot[] }).snapshots;

export function registerOracleData() {
  const dataDir = path.join(rootDir, 'apps/web/public/data');
  const poe1Tree = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf-8')) as CompactTreePayload;
  const poe2Tree = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf-8')) as CompactTreePayload;
  const poe2TreeV1 = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-1_0.json'), 'utf-8')) as CompactTreePayload;
  const poe1Gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf-8')) as CompactGemsPayload;
  const poe2Gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf-8')) as CompactGemsPayload;
  const poe1Bases = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-bases.json'), 'utf-8')) as CompactBaseItemsPayload;
  const poe2Bases = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf-8')) as CompactBaseItemsPayload;
  const poe1Clusters = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-clusters.json'), 'utf-8')) as CompactClusterNotablesPayload;
  const poe2Runes = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-runes.json'), 'utf-8')) as unknown;
  const poe2SpectresPath = path.join(dataDir, 'poe2-spectres.json');
  registerTreeData(hydrateCompactTree(poe1Tree));
  registerTreeData(hydrateCompactTree(poe2Tree));
  registerTreeData(hydrateCompactTree(poe2TreeV1));
  registerGemsData('poe1', poe1Gems);
  registerGemsData('poe2', poe2Gems);
  registerBaseItems(poe1Bases);
  registerBaseItems(poe2Bases);
  registerClusterNotables(poe1Clusters);
  registerPoe2RunesData(poe2Runes);
  if (fs.existsSync(poe2SpectresPath)) {
    registerPoe2SpectresData(JSON.parse(fs.readFileSync(poe2SpectresPath, 'utf-8')) as Poe2SpectresPayload);
  }
  for (const game of ['poe1', 'poe2'] as const) {
    const file = path.join(dataDir, `${game}-timeless-jewels.json`);
    if (fs.existsSync(file)) registerTimelessJewelData(game, JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  for (const file of fs.readdirSync(path.join(dataDir, 'timeless')).filter(name => /^poe1-.*\.bin$/.test(name))) {
    registerTimelessLutBuffer(`timeless/${file}`, inflateRawSync(fs.readFileSync(path.join(dataDir, 'timeless', file))));
  }
  const shardFile = path.join(rootDir, 'fixtures/oracle/timeless-r2-golden-shards.json');
  // Deflate-raw cells retain the original seed columns; unrelated cells are empty.
  const shards = JSON.parse(fs.readFileSync(shardFile, 'utf8')) as Record<string, string>;
  for (const [key, encoded] of Object.entries(shards)) registerTimelessLutBuffer(key, inflateRawSync(Buffer.from(encoded, 'base64')));
}
