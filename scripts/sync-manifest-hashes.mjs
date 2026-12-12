#!/usr/bin/env node
/**
 * Computes deterministic 10-char SHA-256 content hashes for every static asset
 * under `apps/web/public/data/` (excluding `manifest.json` itself and local-only `timeless-r2/`)
 * and writes/verifies `manifest.hashes` in `apps/web/public/data/manifest.json`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '../apps/web/public/data');

export function computeDataDirHashes(dataDir = DEFAULT_DATA_DIR) {
  const hashes = {};

  function walk(currentDir, prefix = '') {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (relPath === 'manifest.json' || relPath === 'timeless-r2' || relPath.startsWith('timeless-r2/')) {
        continue;
      }
      const absPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath, relPath);
      } else if (entry.isFile()) {
        const buf = fs.readFileSync(absPath);
        hashes[relPath] = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
      }
    }
  }

  walk(dataDir);
  return hashes;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const checkOnly = process.argv.includes('--check');
  const dirIdx = process.argv.indexOf('--dir');
  const dataDir = dirIdx >= 0 && process.argv[dirIdx + 1] ? path.resolve(process.argv[dirIdx + 1]) : DEFAULT_DATA_DIR;
  const manifestFile = path.join(dataDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const computed = computeDataDirHashes(dataDir);

  if (checkOnly) {
    const existing = manifest.hashes || {};
    const diffs = [];
    for (const [k, v] of Object.entries(computed)) {
      if (existing[k] !== v) diffs.push(`${k}: expected ${v}, got ${existing[k] ?? '(missing)'}`);
    }
    for (const k of Object.keys(existing)) {
      if (!(k in computed)) diffs.push(`${k}: stale hash entry for removed file`);
    }
    if (diffs.length > 0) {
      console.error('manifest.json hashes out of sync:\n  ' + diffs.join('\n  '));
      process.exit(1);
    }
    console.log(`manifest.json hashes verified (${Object.keys(computed).length} files).`);
  } else {
    manifest.hashes = computed;
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`Updated ${manifestFile} with ${Object.keys(computed).length} content hashes.`);
  }
}
