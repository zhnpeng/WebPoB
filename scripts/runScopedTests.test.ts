import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  classifyChangedFiles,
  classifyTestFile,
  constrainPositionalFilters,
  MANDATORY_GUARD_TESTS,
  parseScopedTestArgs,
  selectScopedTestFiles,
  splitVitestArgs,
} from './run-scoped-tests.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const runner = 'scripts/run-scoped-tests.mjs';
const testFiles = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard',
  '--', 'packages', 'apps', 'scripts'], { cwd: repoRoot, encoding: 'utf8' })
  .split('\0').filter(file => /\.test\.tsx?$/.test(file));
const games = ['poe1', 'poe2'] as const;
const dualGameTests = [
  'apps/web/src/utils/poe2FullyBrokenArmourUi.test.tsx',
  'packages/calc/src/poe1AuditHardeningRegression.test.ts',
  'packages/data/src/poe1TreeAndLocaleParity.test.ts',
  'packages/data/src/poe2BaseAndUniqueReverse.test.ts',
  'packages/data/src/poe2ClassOptions.test.ts',
  'packages/data/src/poe2V1ContentContract.test.ts',
  'packages/i18n/src/poe2ItemNormalizer.test.ts',
  'packages/i18n/src/poe2Patch101UniquesI18n.test.ts',
];

function readScope(args: string[], cwd = repoRoot) {
  return JSON.parse(execFileSync(process.execPath, [runner, ...args], { cwd, encoding: 'utf8' }));
}

describe('classifyTestFile', () => {
  it.each([
    ['apps/web/src/utils/poe1/clusterSubgraphLayout.test.ts', 'poe1'],
    ['packages/calc/src/poe1/timelessJewelFinder.test.ts', 'poe1'],
    ['packages/calc/src/poe1P95MeleeRegression.test.ts', 'poe1'],
    ['packages/data/src/poe1MultipleChoiceNodes.test.ts', 'poe1'],
    ['apps/web/src/utils/endgameJewelBuilder.test.ts', 'poe1'],
    ['apps/web/src/utils/issue10SpectreAndDamageSources.test.ts', 'poe1'],
    ['apps/web/src/utils/treeCameraFocus.test.ts', 'poe1'],
    ['packages/data/src/bloodlineLayout.test.ts', 'poe1'],
    ['packages/data/src/timelessLutTimeout.test.ts', 'poe1'],
    ['packages/craft/src/solver.test.ts', 'poe2'],
    ['packages/codec/src/poe2/wegameImporter.test.ts', 'poe2'],
    ['scripts/poe2/v1-e2e.test.ts', 'poe2'],
    ['apps/web/src/store/poe2AttributeAndWarband.test.ts', 'poe2'],
    ['packages/codec/src/poe2dbShareLinks.test.ts', 'poe2'],
    ['scripts/sync-data/src/exportPoe2Spectres.test.ts', 'poe2'],
    ['packages/calc/src/oracle.test.ts', 'shared'],
    ['packages/calc/src/mechanicsRegression.test.ts', 'shared'],
    ['packages/calc/src/clusterAndReservation.test.ts', 'shared'],
    ['packages/calc/src/timelessAndTattooRuntime.test.ts', 'shared'],
    ['apps/web/src/components/PassiveTreeCanvas.edges.test.ts', 'shared'],
    ['apps/web/src/utils/poe2/poe2TreeInteractions.test.ts', 'shared'],
    ['apps/web/src/utils/poe2/itemVariantSwitch.test.ts', 'shared'],
    ...dualGameTests.map(file => [file, 'shared']),
    ...MANDATORY_GUARD_TESTS.map((file: string) => [file, 'shared']),
  ])('classifies %s as %s', (file, scope) => {
    expect(testFiles).toContain(file);
    expect(classifyTestFile(file)).toBe(scope);
  });

  it('normalizes path separators and keeps ambiguous game markers shared', () => {
    expect(classifyTestFile('.\\packages\\calc\\src\\PoE1Example.test.ts')).toBe('poe1');
    expect(classifyTestFile('./packages/calc/src/PoE1AndPoE2.test.ts')).toBe('shared');
    expect(classifyTestFile('./packages/calc/src/PoE20Example.test.ts')).toBe('shared');
  });
});

describe('selectScopedTestFiles', () => {
  it('returns a sorted copy of the entire inventory for all', () => {
    const reversed = [...testFiles].sort().reverse();
    expect(selectScopedTestFiles(reversed, { game: 'all' })).toEqual([...testFiles].sort());
    expect(reversed[0]).toBe([...testFiles].sort().at(-1));
    expect(testFiles.some(file => classifyTestFile(file) === 'shared')).toBe(true);
  });

  it.each(games)('includes every %s suite and mandatory guard with no opposite-game files', game => {
    const otherGame = game === 'poe1' ? 'poe2' : 'poe1';
    const gameFiles = testFiles.filter(file => classifyTestFile(file) === game);
    expect(gameFiles.length).toBeGreaterThan(0);
    const scoped = selectScopedTestFiles(testFiles, { game });
    const full = selectScopedTestFiles(testFiles, { game, includeShared: true });
    expect(scoped).toEqual([...gameFiles, ...MANDATORY_GUARD_TESTS].sort());
    expect(full).toEqual(testFiles.filter(file => classifyTestFile(file) !== otherGame).sort());
    expect(full.length).toBeGreaterThan(scoped.length);
    for (const file of scoped) {
      expect(file).not.toContain(`/${otherGame}/`);
      if (game === 'poe1') expect(file).not.toMatch(/^packages\/craft\//);
    }
    for (const file of full) {
      expect(classifyTestFile(file)).not.toBe(otherGame);
    }
    for (const guard of MANDATORY_GUARD_TESTS) {
      expect(scoped).toContain(guard);
      expect(full).toContain(guard);
    }
  });

  it('retains dual-game poe2TreeInteractions and itemVariantSwitch coverage in test:poe1:full', () => {
    const poe1Full = selectScopedTestFiles(testFiles, { game: 'poe1', includeShared: true });
    expect(poe1Full).toContain('apps/web/src/utils/poe2/poe2TreeInteractions.test.ts');
    expect(poe1Full).toContain('apps/web/src/utils/poe2/itemVariantSwitch.test.ts');
    expect(poe1Full).not.toContain('packages/codec/src/poe2/wegameImporter.test.ts');
    expect(poe1Full).not.toContain('packages/craft/src/solver.test.ts');
  });

  it.each(games)('retains dual-game root suites in the %s full scope', game => {
    expect(selectScopedTestFiles(testFiles, { game, includeShared: true })).toEqual(
      expect.arrayContaining(dualGameTests),
    );
    const scoped = selectScopedTestFiles(testFiles, { game });
    for (const file of dualGameTests) expect(scoped).not.toContain(file);
  });

  it('uses only the mandatory guards available in the inventory', () => {
    const [firstGuard] = MANDATORY_GUARD_TESTS;
    expect(selectScopedTestFiles([firstGuard], { game: 'poe2' })).toEqual([firstGuard]);
  });
});

describe('classifyChangedFiles', () => {
  it.each([
    ['docs', ['AGENTS.md', 'apps/web/changelog.json', 'releases.json', 'docs/deploys/example.md']],
    ['poe2', ['apps/web/src/utils/poe2/helpers.ts', 'packages/craft/src/solver.ts',
      'scripts/poe2/check.mjs', 'apps/web/public/data/poe2-gems.json', 'fixtures/oracle/poe2Test.xml',
      'packages/data/src/loadPoe2Classes.ts', 'README.md']],
    ['poe1', ['packages/calc/src/poe1/engine.ts', 'apps/web/public/data/poe1-gems.json',
      'fixtures/oracle/poe1Test.xml', 'apps/web/src/components/PoE1Test.tsx', 'apps/web/changelog.json']],
    ['all', ['apps/web/src/utils/poe2/poe2TreeInteractions.ts']],
    ['all', ['apps/web/src/utils/poe2/poe2TreeInteractions.test.ts']],
    ['all', ['packages/calc/src/domainBoundary.test.ts']],
    ['poe1', ['apps/web/src/utils/endgameJewelBuilder.test.ts']],
    ['poe1', ['packages/data/src/poe1MultipleChoiceNodes.test.ts']],
    ['poe2', ['scripts/sync-data/src/exportPoe2Spectres.test.ts']],
    ...dualGameTests.map(file => ['all', [file]]),
    ['all', ['packages/craft/src/itemBridge.ts']],
    ['all', ['packages/craft/src/index.ts']],
    ['all', ['packages/craft/src/types.ts']],
    ['all', ['apps/web/src/utils/poe2/helpers.ts', 'fixtures/oracle/poe1Test.xml']],
    ['all', ['packages/core/src/types.ts', 'packages/calc/src/poe1/mechanics.ts']],
    ['all', ['packages/calc/src/PoE1AndPoE2.ts']],
    ['all', ['packages/craft/src/poe1Fixture.ts']],
    ['all', ['apps/web/public/data/manifest.json']],
    ['all', []],
  ])('selects %s from %j', (scope, files) => {
    expect(classifyChangedFiles(files)).toBe(scope);
  });

  it('handles Windows separators and docs mixed with a game change', () => {
    expect(classifyChangedFiles(['.\\docs\\README.md', 'packages\\data\\src\\poe2\\gem.ts'])).toBe('poe2');
  });
});

describe('parseScopedTestArgs and positional filter confinement', () => {
  it('defaults to the full test suite and main base', () => {
    expect(parseScopedTestArgs([])).toEqual({
      game: 'all', includeShared: false, auto: false, base: 'main', dryRun: false, json: false, extraArgs: [],
    });
  });

  it('accepts direct Vitest options without requiring -- and preserves args after --', () => {
    expect(parseScopedTestArgs(['--game=poe2', '--reporter=dot', '-t', 'Timeless'])).toEqual({
      game: 'poe2', includeShared: false, auto: false, base: 'main', dryRun: false, json: false,
      extraArgs: ['--reporter=dot', '-t', 'Timeless'],
    });
    expect(parseScopedTestArgs(['--game=poe1', '--include-shared', '--dry-run', '--json', '--',
      '--reporter=dot', '--testNamePattern', 'radius', '--game', 'invalid'])).toEqual({
      game: 'poe1', includeShared: true, auto: false, base: 'main', dryRun: true, json: true,
      extraArgs: ['--reporter=dot', '--testNamePattern', 'radius', '--game', 'invalid'],
    });
    expect(parseScopedTestArgs(['--game', 'poe2']).game).toBe('poe2');
  });

  it('accepts automatic scope with a custom base and an explicit all', () => {
    expect(parseScopedTestArgs(['--auto', '--base', 'origin/main', '--game', 'all'])).toMatchObject({
      auto: true, base: 'origin/main', game: 'all',
    });
  });

  it.each([
    [['--game=invalid'], /Invalid --game value/],
    [['--game='], /--game requires a value/],
    [['--game', '--json'], /--game requires a value/],
    [['--base'], /--base requires a value/],
    [['--base', '--auto'], /--base requires a value/],
    [['--game', 'poe2', '--auto'], /--auto cannot be combined/],
    [['--auto', '--game=poe1'], /--auto cannot be combined/],
  ] as const)('rejects %j', (args, error) => {
    expect(() => parseScopedTestArgs(args)).toThrow(error);
  });

  it('splits Vitest flags from positional filters and constrains positional filters to the selected scope', () => {
    expect(splitVitestArgs(['--reporter=dot', '-t', 'Timeless', '--globals', 'clusterSubgraphLayout'])).toEqual({
      vitestFlags: ['--reporter=dot', '-t', 'Timeless', '--globals'],
      positionalFilters: ['clusterSubgraphLayout'],
    });
    const poe1Selected = selectScopedTestFiles(testFiles, { game: 'poe1' });
    expect(constrainPositionalFilters(poe1Selected, ['clusterSubgraphLayout'], 'poe1')).toEqual([
      'apps/web/src/utils/poe1/clusterSubgraphLayout.test.ts',
    ]);
    expect(() =>
      constrainPositionalFilters(poe1Selected, ['packages/codec/src/poe2/wegameImporter.test.ts'], 'poe1'),
    ).toThrow(/matched 0 files within scope "poe1"/);
  });
});

describe('scoped test CLI', () => {
  it.each(games)('reports the %s files and guards as JSON without running Vitest', game => {
    const gameCount = testFiles.filter(file => classifyTestFile(file) === game).length;
    expect(readScope(['--game', game, '--dry-run', '--json'])).toEqual({
      scope: game,
      total: gameCount + MANDATORY_GUARD_TESTS.length,
      counts: { poe1: 0, poe2: 0, [game]: gameCount, shared: MANDATORY_GUARD_TESTS.length },
    });
  });

  it('uses committed, staged, unstaged, and untracked paths for automatic scope', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'webpob-scoped-tests-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    const write = (file: string) => {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), 'fixture\n');
    };
    const poe1 = 'packages/calc/src/poe1/fixture.test.ts';
    const poe2 = 'packages/calc/src/poe2/fixture.test.ts';
    const shared = 'packages/calc/src/shared.test.ts';
    const changelog = 'apps/web/changelog.json';
    const auto = ['--auto', '--base', 'HEAD', '--json'];
    try {
      git('init', '-q');
      mkdirSync(path.join(cwd, 'scripts'));
      copyFileSync(path.join(repoRoot, runner), path.join(cwd, runner));
      const fixtures = [poe1, poe2, shared, changelog, ...MANDATORY_GUARD_TESTS];
      for (const file of fixtures) write(file);
      git('add', '--', runner, ...fixtures);
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Base', '--no-gpg-sign');
      expect(readScope(auto, cwd)).toMatchObject({ scope: 'all' });

      write(process.platform === 'win32' ? 'docs/with spaces.md' : 'docs/with newlines\nand spaces.md');
      expect(readScope(auto, cwd)).toMatchObject({ scope: 'docs', total: 0 });
      writeFileSync(path.join(cwd, changelog), 'updated\n');
      expect(readScope(auto, cwd)).toMatchObject({ scope: 'docs', total: 1 });

      writeFileSync(path.join(cwd, poe2), 'updated\n');
      git('add', '--', poe2);
      expect(readScope(auto, cwd)).toMatchObject({ scope: 'poe2', counts: { poe1: 0, poe2: 1, shared: MANDATORY_GUARD_TESTS.length } });
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Update', '--no-gpg-sign');
      expect(readScope(['--auto', '--base', 'HEAD^', '--json'], cwd)).toMatchObject({ scope: 'poe2' });

      // The source and destination domains both count for a staged rename.
      git('mv', poe1, 'packages/calc/src/poe2/renamed.test.ts');
      expect(readScope(auto, cwd)).toMatchObject({ scope: 'all' });
      for (const directory of ['node_modules', 'dist', '.git']) {
        write(`packages/calc/${directory}/ignored.test.ts`);
      }
      expect(readScope(['--game', 'all', '--json'], cwd)).toMatchObject({
        counts: { poe1: 0, poe2: 2, shared: MANDATORY_GUARD_TESTS.length + 1 },
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('launches local Vitest directly via Node (cross-platform), forwards flags, and blocks cross-game positional leaks', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'webpob-vitest-stub-'));
    try {
      const stubEntry = path.join(dir, 'vitest-stub.mjs');
      writeFileSync(stubEntry, 'console.log(JSON.stringify(process.argv.slice(2)));\nprocess.exitCode = 17;\n');

      // Direct Vitest flag without `--` works cleanly
      const directFlag = spawnSync(process.execPath, [runner, '--game', 'poe1', '--reporter=dot'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, WEBPOB_VITEST_ENTRY: stubEntry },
      });
      expect(directFlag.status).toBe(17);
      expect(JSON.parse(directFlag.stdout.trim().split('\n').at(-1)!)).toEqual([
        'run', ...selectScopedTestFiles(testFiles, { game: 'poe1' }), '--reporter=dot',
      ]);

      // In-scope positional filter narrows the selected PoE 1 files cleanly
      const narrowed = spawnSync(process.execPath, [runner, '--game', 'poe1', '--', 'clusterSubgraphLayout', '--reporter=dot'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, WEBPOB_VITEST_ENTRY: stubEntry },
      });
      expect(narrowed.status).toBe(17);
      expect(JSON.parse(narrowed.stdout.trim().split('\n').at(-1)!)).toEqual([
        'run', 'apps/web/src/utils/poe1/clusterSubgraphLayout.test.ts', '--reporter=dot',
      ]);

      // Opposite-game positional filter is rejected instead of widening PoE 1 scope
      const blocked = spawnSync(process.execPath, [runner, '--game', 'poe1', '--', 'packages/codec/src/poe2/wegameImporter.test.ts'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, WEBPOB_VITEST_ENTRY: stubEntry },
      });
      expect(blocked.status).toBe(1);
      expect(blocked.stderr).toContain('matched 0 files within scope "poe1"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
