import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { poe2V1Definitions } from './v1-e2e.mjs';

const ids = poe2V1Definitions({}).map(row => row[1]);
if (!ids.length || ids.some(id => !id.startsWith('fn-poe2-1_0-'))) throw new Error('Empty or invalid PoE 2 1.0 check selection');
const result = spawnSync(process.execPath, [fileURLToPath(new URL('../verify-ninja-e2e.mjs', import.meta.url)),
  '--game', 'poe2', '--fn-only', '--only', ids.join(','), ...process.argv.slice(2).filter(arg => arg !== '--')], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
