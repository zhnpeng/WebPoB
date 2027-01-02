import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { constants } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANDATORY_GUARD_TESTS = [
  'packages/calc/src/domainBoundary.test.ts',
  'apps/web/src/utils/noAutoReloadGuard.test.ts',
  'packages/calc/src/noUnscopedParseModLineGuard.test.ts',
];

// Legacy suites outside game directories that exercise PoE 1 mechanics exclusively.
const POE1_TEST_FILES = new Set([
  'apps/web/src/utils/endgameJewelBuilder.test.ts',
  'apps/web/src/utils/issue10SpectreAndDamageSources.test.ts',
  'apps/web/src/utils/treeCameraFocus.test.ts',
  'packages/data/src/bloodlineLayout.test.ts',
  'packages/data/src/timelessLutTimeout.test.ts',
]);

// These suites exercise both games despite their directory or filename.
const SHARED_TEST_FILES = new Set([
  'apps/web/src/utils/poe2FullyBrokenArmourUi.test.tsx',
  'apps/web/src/utils/poe2/poe2TreeInteractions.test.ts',
  'apps/web/src/utils/poe2/itemVariantSwitch.test.ts',
  'packages/calc/src/poe1AuditHardeningRegression.test.ts',
  'packages/data/src/poe1TreeAndLocaleParity.test.ts',
  'packages/data/src/poe2BaseAndUniqueReverse.test.ts',
  'packages/data/src/poe2ClassOptions.test.ts',
  'packages/data/src/poe2V1ContentContract.test.ts',
  'packages/i18n/src/poe2ItemNormalizer.test.ts',
  'packages/i18n/src/poe2Patch101UniquesI18n.test.ts',
]);

// Source files stored under `poe2/` or `packages/craft/` that are consumed by shared/PoE 1 code.
const SHARED_SOURCE_FILES = new Set([
  'apps/web/src/utils/poe2/poe2TreeInteractions.ts',
  'packages/craft/src/itemBridge.ts',
  'packages/craft/src/index.ts',
  'packages/craft/src/types.ts',
]);

// Vitest CLI options that consume the next argv token as their value when written without `=`.
const VITEST_VALUE_FLAGS = new Set([
  '-c', '--config',
  '-r', '--root',
  '--dir',
  '-t', '--testNamePattern',
  '--reporter', '--reporters',
  '--outputFile',
  '--environment',
  '--pool',
  '--maxWorkers', '--minWorkers', '--maxConcurrency',
  '--testTimeout', '--hookTimeout', '--teardownTimeout',
  '--shard',
  '--bail',
  '--project',
  '--exclude',
  '--mode',
  '--retry',
]);

const CHANGELOG = 'apps/web/changelog.json';
const CHANGELOG_TEST = 'apps/web/src/utils/changelogHygiene.test.ts';
const TEST_ROOTS = ['packages', 'apps', 'scripts'];
const IGNORED_DIRECTORIES = new Set(['node_modules', 'dist', '.git']);
const TEST_FILE_SUFFIX = /\.test\.tsx?$/;

function normalizePath(relPath) {
  return path.posix.normalize(relPath.replaceAll('\\', '/'));
}

function gameMarker(name) {
  const poe1 = /poe1(?!\d)/i.test(name);
  const poe2 = /poe2(?!\d)/i.test(name);
  if (poe1 === poe2) return 'shared';
  return poe1 ? 'poe1' : 'poe2';
}

/** @param {string} relPath @returns {'poe1' | 'poe2' | 'shared'} */
export function classifyTestFile(relPath) {
  const file = normalizePath(relPath);
  if (MANDATORY_GUARD_TESTS.includes(file) || SHARED_TEST_FILES.has(file)) return 'shared';
  if (file.includes('/poe2/') || file.startsWith('packages/craft/')) return 'poe2';
  if (file.includes('/poe1/')) return 'poe1';
  if (POE1_TEST_FILES.has(file)) return 'poe1';
  return TEST_FILE_SUFFIX.test(file) ? gameMarker(path.posix.basename(file)) : 'shared';
}

/** @param {readonly string[]} changedPaths @returns {'docs' | 'poe1' | 'poe2' | 'all'} */
export function classifyChangedFiles(changedPaths) {
  if (!changedPaths.length) return 'all';
  const sourcePaths = changedPaths.map(normalizePath).filter(file =>
    !file.toLowerCase().endsWith('.md') && file !== CHANGELOG && file !== 'releases.json',
  );
  if (!sourcePaths.length) return 'docs';

  const games = new Set(sourcePaths.map(file => {
    if (TEST_FILE_SUFFIX.test(file)) return classifyTestFile(file);
    if (SHARED_SOURCE_FILES.has(file)) return 'shared';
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

/**
 * Splits forwarded Vitest arguments into option flags (preserving flag+value pairs)
 * and positional file filter arguments.
 * @param {readonly string[]} args
 * @returns {{ vitestFlags: string[], positionalFilters: string[] }}
 */
export function splitVitestArgs(args) {
  /** @type {string[]} */
  const vitestFlags = [];
  /** @type {string[]} */
  const positionalFilters = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('-')) {
      vitestFlags.push(token);
      if (!token.includes('=') && VITEST_VALUE_FLAGS.has(token) && i + 1 < args.length) {
        vitestFlags.push(args[++i]);
      }
    } else {
      positionalFilters.push(token);
    }
  }
  return { vitestFlags, positionalFilters };
}

/**
 * Constrains positional Vitest file filters strictly to `selectedFiles` so passing an
 * opposite-game test path after `--` can never widen a single-game scope.
 * @param {readonly string[]} selectedFiles
 * @param {readonly string[]} positionalFilters
 * @param {string} scopeLabel
 * @returns {string[]}
 */
export function constrainPositionalFilters(selectedFiles, positionalFilters, scopeLabel) {
  if (!positionalFilters.length) return [...selectedFiles];
  const normalizedNeedles = positionalFilters.map(filter =>
    normalizePath(filter).replace(/^\.\//, '').toLowerCase(),
  );
  const matched = selectedFiles.filter(file => {
    const lower = normalizePath(file).toLowerCase();
    return normalizedNeedles.some(needle => lower.includes(needle));
  });
  if (!matched.length) {
    throw new Error(
      `Positional filter(s) ${JSON.stringify(positionalFilters)} matched 0 files within scope "${scopeLabel}".`,
    );
  }
  return matched;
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
      options.extraArgs.push(...argv.slice(index + 1));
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

    if (arg === '--auto') { options.auto = true; continue; }
    if (arg === '--include-shared') { options.includeShared = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--json') { options.json = true; continue; }

    // Forward standard Vitest flags (e.g. `pnpm test:poe2 --reporter=dot`, `-t pattern`) and
    // positional filters cleanly instead of rejecting existing Vitest CLI invocations.
    options.extraArgs.push(arg);
    if (arg.startsWith('-') && !arg.includes('=') && VITEST_VALUE_FLAGS.has(arg) && index + 1 < argv.length) {
      options.extraArgs.push(argv[++index]);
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
      if (entry.isFile() && TEST_FILE_SUFFIX.test(entry.name)) files.push(file);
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

function resolveVitestEntry() {
  if (process.env.WEBPOB_VITEST_ENTRY) return process.env.WEBPOB_VITEST_ENTRY;
  const require = createRequire(import.meta.url);
  return require.resolve('vitest/vitest.mjs');
}

function main(argv) {
  const options = parseScopedTestArgs(argv);
  const repoRoot = fileURLToPath(new URL('../', import.meta.url));
  const changedFiles = options.auto ? readChangedFiles(repoRoot, options.base) : new Set();
  const scope = options.auto ? classifyChangedFiles([...changedFiles]) : options.game;
  const selected = scope === 'docs'
    ? (changedFiles.has(CHANGELOG) ? [CHANGELOG_TEST] : [])
    : selectScopedTestFiles(discoverTestFiles(repoRoot), {
      game: scope,
      includeShared: !options.auto && options.includeShared,
    });

  const { vitestFlags, positionalFilters } = splitVitestArgs(options.extraArgs);
  const files = scope === 'all'
    ? selected
    : (selected.length || positionalFilters.length)
      ? constrainPositionalFilters(selected, positionalFilters, scope)
      : selected;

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

  const vitestArgs = scope === 'all'
    ? ['run', ...positionalFilters, ...vitestFlags]
    : ['run', ...files, ...vitestFlags];

  // Invoke the local Vitest JS entrypoint directly via the current Node binary so
  // Windows installations exposing pnpm as a `.cmd` shim work reliably without a shell.
  const child = spawnSync(process.execPath, [resolveVitestEntry(), ...vitestArgs], {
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
