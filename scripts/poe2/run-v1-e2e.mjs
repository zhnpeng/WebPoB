import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import poe2V1Fixtures from '../../fixtures/ninja/poe2-1_0-builds.json' with { type: 'json' };
import { poe2V1Definitions } from './v1-e2e.mjs';

const extraArgs = process.argv.slice(2).filter(arg => arg !== '--');
const fnOnly = extraArgs.includes('--fn-only');
const buildsOnly = extraArgs.includes('--builds-only');
const fnIds = poe2V1Definitions({}).map(row => row[1]);
const buildIds = poe2V1Fixtures.builds.map(entry => entry.id);
if (!fnIds.length || fnIds.some(id => !id.startsWith('fn-poe2-1_0-'))) throw new Error('Empty or invalid PoE 2 1.0 check selection');
if (!buildIds.length || buildIds.some(id => !id.startsWith('poe2-1_0-'))) throw new Error('Empty or invalid PoE 2 1.0 build selection');

const selectedIds = fnOnly ? fnIds : buildsOnly ? buildIds : [...buildIds, ...fnIds];
const result = spawnSync(process.execPath, [fileURLToPath(new URL('../verify-ninja-e2e.mjs', import.meta.url)),
  '--game', 'poe2', '--only', selectedIds.join(','), ...extraArgs], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
