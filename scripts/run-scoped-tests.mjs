import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANDATORY_GUARD_TESTS = [
  'packages/calc/src/domainBoundary.test.ts',
  'apps/web/src/utils/noAutoReloadGuard.test.ts',
];

// These legacy suites exercise PoE 1 mechanics outside the game directories.
// Keep path-specific exceptions so similarly named dual-game suites stay shared.
const POE1_TEST_FILES = new Set([
  'apps/web/src/utils/endgameJewelBuilder.test.ts',
  'apps/web/src/utils/issue10SpectreAndDamageSources.test.ts',
  'apps/web/src/utils/treeCameraFocus.test.ts',
  'packages/data/src/bloodlineLayout.test.ts',
  'packages/data/src/timelessLutTimeout.test.ts',
]);

const CHANGELOG = 'apps/web/changelog.json';
const CHANGELOG_TEST = 'apps/web/src/utils/changelogHygiene.test.ts';
const TEST_ROOTS = ['packages', 'apps', 'scripts'];
const IGNORED_DIRECTORIES = new Set(['node_modules', 'dist', '.git']);

function normalizePath(relPath) {
  return path.posix.normalize(relPath.replaceAll('\\', '/'));
}

function gameMarker(name) {
  const lowerName = name.toLowerCase();
  const poe1 = lowerName.includes('poe1');
  const poe2 = lowerName.includes('poe2');
  if (poe1 === poe2) return 'shared';
  return poe1 ? 'poe1' : 'poe2';
}

/** @param {string} relPath @returns {'poe1' | 'poe2' | 'shared'} */
export function classifyTestFile(relPath) {
  const file = normalizePath(relPath);
  if (MANDATORY_GUARD_TESTS.includes(file)) return 'shared';
  if (file.includes('/poe2/') || file.startsWith('packages/craft/')) return 'poe2';
  if (file.includes('/poe1/')) return 'poe1';
  if (POE1_TEST_FILES.has(file)) return 'poe1';
  return gameMarker(path.posix.basename(file));
}

/** @param {readonly string[]} changedPaths @returns {'docs' | 'poe1' | 'poe2' | 'all'} */
export function classifyChangedFiles(changedPaths) {
  if (!changedPaths.length) return 'all';
  const sourcePaths = changedPaths.map(normalizePath).filter(file =>
    !file.toLowerCase().endsWith('.md') && file !== CHANGELOG && file !== 'releases.json',
  );
  if (!sourcePaths.length) return 'docs';

  const games = new Set(sourcePaths.map(file => {
    if (file.startsWith('packages/craft/')) {
      return file.toLowerCase().includes('poe1') ? 'shared' : 'poe2';
    }
    return gameMarker(file);
  }));
  if (games.size === 1 && games.has('poe1')) return 'poe1';
  if (games.size === 1 && games.has('poe2')) return 'poe2';
  return 'all';
}

/**
 * @param {readonly string[]} allTestFiles
 * @param {{ game: 'poe1' | 'poe2' | 'all', includeShared?: boolean }} options
 * @returns {string[]}
 */
export function selectScopedTestFiles(allTestFiles, { game, includeShared = false }) {
  if (game === 'all') return [...allTestFiles].sort();
  return allTestFiles.filter(file => {
    const scope = classifyTestFile(file);
    return scope === game || MANDATORY_GUARD_TESTS.includes(normalizePath(file)) ||
      (includeShared && scope === 'shared');
  }).sort();
}

/** @param {readonly string[]} argv */
export function parseScopedTestArgs(argv) {
  const options = {
    /** @type {'poe1' | 'poe2' | 'all'} */
    game: 'all',
    includeShared: false,
    auto: false,
    base: 'main',
    dryRun: false,
    json: false,
    /** @type {string[]} */
    extraArgs: [],
  };
  let explicitSingleGame = false;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--') {
      options.extraArgs = argv.slice(index + 1);
      break;
    }

    const equals = arg.indexOf('=');
    const flag = equals < 0 ? arg : arg.slice(0, equals);
    if (flag === '--game' || flag === '--base') {
      const value = equals < 0 ? argv[++index] : arg.slice(equals + 1);
      if (!value || value.startsWith('-')) throw new Error(`${flag} requires a value`);
      if (flag === '--base') {
        options.base = value;
      } else {
        if (value !== 'poe1' && value !== 'poe2' && value !== 'all') {
          throw new Error(`Invalid --game value "${value}". Expected poe1, poe2, or all.`);
        }
        options.game = value;
        explicitSingleGame ||= value !== 'all';
      }
      continue;
    }

    switch (arg) {
      case '--auto': options.auto = true; break;
      case '--include-shared': options.includeShared = true; break;
      case '--dry-run': options.dryRun = true; break;
      case '--json': options.json = true; break;
      default: throw new Error(`Unknown option "${arg}". Pass Vitest arguments after --.`);
    }
  }

  if (options.auto && explicitSingleGame) {
    throw new Error('--auto cannot be combined with --game poe1 or --game poe2');
  }
  return options;
}

function discoverTestFiles(repoRoot) {
  const files = [];
  const directories = [...TEST_ROOTS];
  while (directories.length) {
    const directory = directories.pop();
    for (const entry of readdirSync(path.join(repoRoot, directory), { withFileTypes: true })) {
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) directories.push(file);
      if (entry.isFile() && /\.test\.tsx?$/.test(entry.name)) files.push(file);
    }
  }
  return files;
}

function readChangedFiles(repoRoot, base) {
  const git = args => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  const baseCommit = git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]).trim();
  // NUL-delimit paths and report both sides of renames as independent changes.
  const committed = git(['diff', '--name-only', '-z', '--no-renames', `${baseCommit}...HEAD`, '--']);
  const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  return new Set([
    ...committed.split('\0').filter(Boolean),
    ...status.split('\0').filter(Boolean).map(entry => entry.slice(3)),
  ].map(normalizePath));
}

function main(argv) {
  const options = parseScopedTestArgs(argv);
  const repoRoot = fileURLToPath(new URL('../', import.meta.url));
  const changedFiles = options.auto ? readChangedFiles(repoRoot, options.base) : new Set();
  const scope = options.auto ? classifyChangedFiles([...changedFiles]) : options.game;
  const files = scope === 'docs'
    ? (changedFiles.has(CHANGELOG) ? [CHANGELOG_TEST] : [])
    : selectScopedTestFiles(discoverTestFiles(repoRoot), {
      game: scope,
      includeShared: !options.auto && options.includeShared,
    });
  const counts = { poe1: 0, poe2: 0, shared: 0 };
  for (const file of files) counts[classifyTestFile(file)]++;

  if (options.json) {
    console.log(JSON.stringify({ scope, total: files.length, counts }));
  } else {
    const label = scope === 'docs' ? 'docs-only' : scope;
    console.log(`Vitest scope ${label}: ${files.length} files (${counts.poe1} PoE 1, ${counts.poe2} PoE 2, ${counts.shared} shared)`);
  }

  if (options.dryRun || options.json || (scope === 'docs' && !files.length)) return 0;
  if (scope !== 'all' && !files.length) throw new Error(`No tests found for scope ${scope}`);

  const filters = scope === 'all' ? [] : files;
  const child = spawnSync('pnpm', ['exec', 'vitest', 'run', ...filters, ...options.extraArgs], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  if (child.error) throw child.error;
  return child.status ?? 128 + constants.signals[child.signal];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
