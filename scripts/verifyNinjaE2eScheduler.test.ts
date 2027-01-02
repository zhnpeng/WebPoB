import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildE2eRows,
  buildViewportSchedule,
  createAsyncMutex,
  createBrowserClientTracker,
  createBrowserLeasePool,
  createStaticAssetCache,
  parseE2eCliOptions,
  resolveBrowserSelection,
  runPoolWithConcurrency,
  runScheduledPool,
  SMOKE_BUILD_IDS,
  SMOKE_FN_IDS,
} from './verify-ninja-e2e.mjs';
import poe1Fixtures from '../fixtures/ninja/poe1-builds.json';
import poe2Fixtures from '../fixtures/ninja/poe2-builds.json';
import poe2V1Fixtures from '../fixtures/ninja/poe2-1_0-builds.json';
import cnFixtures from '../fixtures/ninja/cn-share-links.json';

const parse = (
  args: string[],
  env: Record<string, string> = {},
  cpus = 10,
  totalMemBytes = 64 * 1024 ** 3,
) => parseE2eCliOptions(args, env, cpus, totalMemBytes);
const buildId = 'poe2-stormweaver-spark';
const fnId = 'fn-passive-tree-dealloc-undo';
const row = (id: string, desktopOnly = false) => ({
  id, desktopOnly, game: 'poe2', title: id, className: 'Test', ascendancyName: 'Test',
});
const passed = () => ({ passed: true, issues: [], pageErrors: [], consoleErrors: [] });
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};

afterEach(() => vi.useRealTimers());

describe('parseE2eCliOptions (importing the runner never starts Chrome)', () => {
  it('defaults to all checks and half the CPUs, capped at five workers and host RAM budget', () => {
    expect(parse([])).toEqual({
      gameFilter: 'all', tier: 'full', only: [], include: [],
      buildsOnly: false, fnOnly: false, concurrency: 5, jsonOutPath: '',
    });
    for (const [cpus, expected] of [[1, 1], [2, 1], [3, 1], [4, 2], [9, 4], [10, 5], [32, 5]]) {
      expect(parse([], {}, cpus).concurrency).toBe(expected);
    }
    const GiB = 1024 ** 3;
    for (const [memGiB, expected] of [[4, 1], [8, 2], [12, 3], [16, 4], [24, 5], [48, 5]]) {
      expect(parse([], {}, 10, memGiB * GiB).concurrency).toBe(expected);
    }
    expect(parse(['--concurrency=4'], {}, 10, 16 * GiB).concurrency).toBe(4);
    expect(parse([], { E2E_CONCURRENCY: '3' }, 10, 16 * GiB).concurrency).toBe(3);
  });

  it.each(['all', 'poe1', 'poe2'])('accepts both --game syntaxes for %s', game => {
    expect(parse(['--game', game]).gameFilter).toBe(game);
    expect(parse([`--game=${game}`]).gameFilter).toBe(game);
  });

  it('preserves exact existing game validation and last-value behavior', () => {
    expect(parse(['--game', 'poe1', '--game=poe2']).gameFilter).toBe('poe2');
    expect(() => parse(['--game'])).toThrow('Missing value for --game. Expected all|poe1|poe2.');
    expect(() => parse(['--game', '--only', fnId])).toThrow('Missing value for --game. Expected all|poe1|poe2.');
    expect(() => parse(['--game='])).toThrow('Invalid --game "". Expected all|poe1|poe2.');
    expect(() => parse(['--game', 'POE2'])).toThrow('Invalid --game "POE2". Expected all|poe1|poe2.');
  });

  it('accepts build IDs, functional IDs, mixed comma lists, whitespace and duplicates', () => {
    expect(parse(['--only', buildId]).only).toEqual([buildId]);
    expect(parse([`--only=${fnId}`]).only).toEqual([fnId]);
    expect(parse(['--only', `${fnId}, ${buildId},${fnId}`]).only).toEqual([fnId, buildId]);
    expect(parse(['--game=poe1', '--only=fn-trilingual-ui-and-calc-parity']).only).toHaveLength(1);
  });

  it.each([{ args: [] }, { args: ['--builds-only'] }, { args: ['--fn-only'] }])('allows valid convenience filter $args', ({ args }) => {
    expect(parse(args).buildsOnly).toBe(args.includes('--builds-only'));
    expect(parse(args).fnOnly).toBe(args.includes('--fn-only'));
  });

  it('rejects mutually exclusive and conflicting only filters', () => {
    expect(() => parse(['--builds-only', '--fn-only'])).toThrow('mutually exclusive');
    expect(() => parse(['--builds-only', '--only', fnId])).toThrow('Conflicting flags');
    expect(() => parse(['--fn-only', '--only', buildId])).toThrow('Conflicting flags');
    expect(parse(['--builds-only', '--only', buildId]).only).toEqual([buildId]);
    expect(parse(['--fn-only', '--only', fnId]).only).toEqual([fnId]);
  });

  it('rejects unknown, missing, empty and game-conflicting IDs before browser startup', () => {
    expect(() => parse(['--only'])).toThrow('--only requires a functional check ID');
    expect(() => parse(['--only', '--game=poe2'])).toThrow('--only requires a functional check ID');
    expect(() => parse(['--only='])).toThrow('--only requires a functional check ID');
    expect(() => parse([`--only=${fnId},`])).toThrow('non-empty check IDs');
    expect(() => parse(['--only=fn-does-not-exist'])).toThrow('Unknown functional check: fn-does-not-exist');
    expect(() => parse([`--only=${fnId},poe2-does-not-exist`])).toThrow('Unknown build or functional check: poe2-does-not-exist');
    for (const id of [fnId, buildId]) {
      expect(() => parse(['--game=poe1', `--only=${id}`])).toThrow(`Conflicting flags: --only ${id} targets "poe2", which does not match --game poe1`);
    }
    expect(() => parse(['--game=poe2', '--only=fn-passive-tree-dealloc-undo,poe1-hierophant-spark-nova'])).toThrow('does not match --game poe2');
  });

  it.each(['full', 'smoke'])('accepts both --tier syntaxes for %s', tier => {
    expect(parse(['--tier', tier]).tier).toBe(tier);
    expect(parse([`--tier=${tier}`]).tier).toBe(tier);
  });

  it('rejects invalid and missing tiers and conflicts with --only or --include', () => {
    expect(() => parse(['--tier', 'quick'])).toThrow('Invalid --tier "quick". Expected full|smoke.');
    for (const args of [['--tier'], ['--tier='], ['--tier', '--game=poe2']]) {
      expect(() => parse(args)).toThrow('Missing value for --tier. Expected full|smoke.');
    }
    expect(() => parse(['--tier=smoke', `--only=${fnId}`]))
      .toThrow('Conflicting flags: --tier smoke cannot be combined with --only');
    expect(() => parse(['--include', fnId])).toThrow('--include can only be used with --tier smoke');
    expect(() => parse(['--tier=full', `--include=${fnId}`])).toThrow('--include can only be used with --tier smoke');
  });

  it('trims and deduplicates included IDs across both syntaxes', () => {
    expect(parse(['--tier=smoke', '--include', `${fnId}, ${buildId},${fnId}`, `--include=${buildId}`]).include)
      .toEqual([fnId, buildId]);
  });

  it('validates include IDs against the fixture catalog and other filters', () => {
    const smoke = (...args: string[]) => parse(['--tier=smoke', ...args]);
    expect(() => smoke('--include')).toThrow('--include requires a functional check ID');
    expect(() => smoke('--include=')).toThrow('--include requires a functional check ID');
    expect(() => smoke(`--include=${fnId}, ,${buildId}`)).toThrow('--include requires non-empty check IDs');
    expect(() => smoke('--include=fn-missing')).toThrow('Unknown functional check: fn-missing');
    expect(() => smoke('--include=poe2-missing')).toThrow('Unknown build or functional check: poe2-missing');
    for (const id of [fnId, buildId]) {
      expect(() => smoke('--game=poe1', `--include=${id}`))
        .toThrow(`Conflicting flags: --include ${id} targets "poe2", which does not match --game poe1`);
    }
    expect(() => smoke('--fn-only', `--include=${buildId}`)).toThrow('does not match --fn-only');
  });

  it('uses CLI concurrency over env, and explicit env over CPU defaults', () => {
    expect(parse(['--concurrency', '3']).concurrency).toBe(3);
    expect(parse(['--concurrency=8'], { E2E_CONCURRENCY: '2' }).concurrency).toBe(8);
    expect(parse([], { E2E_CONCURRENCY: '7' }).concurrency).toBe(7);
    expect(parse(['--concurrency=1'], { E2E_CONCURRENCY: 'invalid' }).concurrency).toBe(1);
  });

  it.each(['0', '-1', '1.5', 'abc', 'NaN', 'Infinity', '9007199254740992', ' '])('rejects invalid explicit concurrency %j', value => {
    expect(() => parse([`--concurrency=${value}`])).toThrow('positive integer');
    expect(() => parse([], { E2E_CONCURRENCY: value })).toThrow('positive integer');
  });

  it('rejects missing or empty concurrency instead of silently falling back', () => {
    expect(() => parse(['--concurrency'])).toThrow('Missing value for --concurrency');
    expect(() => parse(['--concurrency', '--fn-only'])).toThrow('Missing value for --concurrency');
    expect(() => parse(['--concurrency='])).toThrow('Missing value for --concurrency');
    expect(() => parse([], { E2E_CONCURRENCY: '' })).toThrow('positive integer');
  });

  it('supports JSON_OUT fallback and explicit JSON output overrides', () => {
    expect(parse([], { JSON_OUT: 'reports/env.json' }).jsonOutPath).toBe('reports/env.json');
    expect(parse(['--json-out', 'reports/cli.json'], { JSON_OUT: 'env.json' }).jsonOutPath).toBe('reports/cli.json');
    expect(parse(['--json-out=reports/cli.json']).jsonOutPath).toBe('reports/cli.json');
    expect(() => parse(['--json-out'])).toThrow('Missing value for --json-out');
  });
});

describe('viewport LPT scheduling and deterministic report assembly', () => {
  const builds = [
    ...poe1Fixtures.builds.map(entry => ({ ...entry, game: 'poe1' })),
    ...poe2Fixtures.builds.map(entry => ({ ...entry, game: 'poe2' })),
    ...poe2V1Fixtures.builds.map(entry => ({ ...entry, game: 'poe2' })),
    ...cnFixtures.builds,
  ];

  it.each([
    { game: 'all', gameBuilds: 9, functionalChecks: 11 },
    { game: 'poe1', gameBuilds: 4, functionalChecks: 6 },
    { game: 'poe2', gameBuilds: 5, functionalChecks: 8 },
  ])('selects $game smoke builds and functional checks from the real catalog', ({ game, gameBuilds, functionalChecks }) => {
    const rows = buildE2eRows(builds, parse(['--tier=smoke', `--game=${game}`]));
    const fullRows = buildE2eRows(builds, parse([`--game=${game}`]));
    const games = game === 'all' ? ['poe1', 'poe2'] as const : [game as 'poe1' | 'poe2'];
    const buildIds = new Set(games.flatMap(game => SMOKE_BUILD_IDS[game]));
    const functionalIds = new Set(games.flatMap(game => SMOKE_FN_IDS[game]));
    expect(rows).toHaveLength(gameBuilds + functionalChecks);
    expect(buildViewportSchedule(rows)).toHaveLength((gameBuilds + functionalChecks) * 2);
    expect(new Set(rows.filter(entry => !entry.id.startsWith('fn-')).map(entry => entry.id))).toEqual(buildIds);
    expect(new Set(rows.filter(entry => entry.id.startsWith('fn-')).map(entry => entry.id))).toEqual(functionalIds);
    expect(rows.map(entry => entry.id)).toEqual(
      fullRows.filter(entry => buildIds.has(entry.id) || functionalIds.has(entry.id)).map(entry => entry.id),
    );
    if (game !== 'all') expect(rows.every(entry => [game, 'both'].includes(entry.game))).toBe(true);
  });

  it('includes an extra check in canonical order without repeating curated IDs', () => {
    const extraId = 'fn-poe2-dirty-import-tree-parity';
    const curatedId = 'fn-trilingual-ui-and-calc-parity';
    const rows = buildE2eRows(builds, parse(['--game=poe2', '--tier=smoke', `--include=${extraId},${curatedId}`]));
    const ids = rows.map(entry => entry.id);
    expect(ids).toHaveLength(14);
    expect(ids.filter(id => id === curatedId)).toHaveLength(1);
    expect(ids).toEqual(buildE2eRows(builds, parse(['--game=poe2'])).map(entry => entry.id).filter(id => ids.includes(id)));
    expect(ids.indexOf(extraId)).toBeGreaterThan(ids.indexOf('fn-poe2-crafting-simulator'));
    expect(ids.indexOf(extraId)).toBeLessThan(ids.indexOf('fn-issue67-68-jewel-socket-discovery-and-hydration'));
  });

  it('honors builds-only and fn-only within the smoke tier', () => {
    const scoped = ['--tier=smoke', '--game=poe2'];
    const buildRows = buildE2eRows(builds, parse([...scoped, '--builds-only']));
    expect(buildRows).toHaveLength(5);
    expect(buildRows.every(entry => !entry.id.startsWith('fn-'))).toBe(true);
    const functionalRows = buildE2eRows(builds, parse([...scoped, '--fn-only']));
    expect(functionalRows).toHaveLength(8);
    expect(functionalRows.every(entry => entry.id.startsWith('fn-'))).toBe(true);
  });

  it('omits unavailable live CN smoke fixtures when SKIP_LIVE_CN_E2E is set', () => {
    const cnIds = new Set(cnFixtures.builds.map(entry => entry.id));
    const offlineBuilds = builds.filter(entry => !cnIds.has(entry.id));
    const options = parse(['--tier=smoke'], { SKIP_LIVE_CN_E2E: '1' });
    const rows = buildE2eRows(offlineBuilds, options);
    expect(rows).toHaveLength(18);
    expect(rows.every(entry => !cnIds.has(entry.id))).toBe(true);
  });

  it('retains all real build fixtures and appends PoE 2 Timeless Jewel Finder check at the tail: 197 viewport tasks', () => {
    const rows = buildE2eRows(builds, parse([]));
    const buildCount = builds.length;
    expect(buildCount).toBe(46);
    expect(rows).toHaveLength(buildCount + 53);
    expect(rows.slice(0, buildCount).map(entry => entry.id)).toEqual(builds.map(entry => entry.id));
    expect(rows.slice(buildCount, buildCount + 27).map(entry => entry.id)).toEqual([
      'fn-poe1-nested-cluster-walkthrough',
      'fn-poe1-bloodline-ascendancy',
      'fn-config-filter-and-endgame-jewels',
      'fn-exp-tree-compare',
      'fn-trade-weighted-sum',
      'fn-jewel-radius-poe2-workshop',
      'fn-anoint-and-tattoo',
      'fn-poe-ninja-char-url-reject',
      'fn-item-paste-stat-effect-zh',
      'fn-item-paste-stat-effect-zh-tw',
      'fn-trilingual-ui-and-calc-parity',
      'fn-edge-win-canvas-clipboard',
      'fn-passive-tree-dealloc-undo',
      'fn-poe1-timeless-jewel-finder',
      'fn-poe1-timeless-trade-e2e',
      'fn-items-runes-abyss-workbench',
      'fn-skills-dps-sort-and-spectre',
      'fn-rare-trade-and-timeless-tooltip',
      'fn-native-feedback-modal',
      'fn-update-notification',
      'fn-quality-badges-and-self-chill',
      'fn-topbar-search-rwd-polish',
      'fn-items-grouping-and-structured-workbench',
      'fn-issue9-offence-projectiles-gloves',
      'fn-issue10-spectre-buffs-and-damage-sources',
      'fn-issue13-poe2-char-import-guidance',
      'fn-issue15-equipment-paperdoll-icons',
    ]);
    expect(rows.slice(buildCount + 27, buildCount + 45).map(entry => entry.id)).toEqual(
      ['restore', 'classes', 'warband', 'skills', 'namespaces', 'buildplanner'].flatMap(scenario =>
        ['en', 'zh-cn', 'zh-tw'].map(locale => `fn-poe2-1_0-${scenario}-${locale}`)),
    );
    expect(rows.slice(buildCount + 27, buildCount + 45)).toHaveLength(18);
    expect(rows.slice(buildCount + 27, buildCount + 45).every(entry => entry.game === 'poe2' && entry.id.startsWith('fn-poe2-1_0-'))).toBe(true);
    expect(rows[buildCount + 45].id).toBe('fn-issue21-tree-canvas-layout');
    expect(rows[buildCount + 45].game).toBe('both');
    expect(rows[buildCount + 46].id).toBe('fn-poe2-weapon-set-3');
    expect(rows[buildCount + 46].game).toBe('poe2');
    expect(rows[buildCount + 47].id).toBe('fn-poe2-crafting-simulator');
    expect(rows[buildCount + 47].game).toBe('poe2');
    expect(rows[buildCount + 48].id).toBe('fn-poe2-dirty-import-tree-parity');
    expect(rows[buildCount + 48].game).toBe('poe2');
    expect(rows[buildCount + 49].id).toBe('fn-dual-game-craft-workbench-audit');
    expect(rows[buildCount + 49].game).toBe('both');
    expect(rows[buildCount + 50].id).toBe('fn-issue67-68-jewel-socket-discovery-and-hydration');
    expect(rows[buildCount + 50].game).toBe('both');
    expect(rows[buildCount + 51].id).toBe('fn-issue69-70-71-eternal-damnation-and-penetration-ui');
    expect(rows[buildCount + 51].game).toBe('poe1');
    expect(rows[buildCount + 52].id).toBe('fn-poe2-timeless-jewel-finder');
    expect(rows[buildCount + 52].game).toBe('poe2');
    expect(rows.filter(entry => entry.id.startsWith('fn-'))).toHaveLength(53);
    const schedule = buildViewportSchedule(rows);
    expect(schedule).toHaveLength(rows.length * 2 - 1);
    expect(new Set(schedule.map(task => `${task.row.id}:${task.viewport.name}`)).size).toBe(rows.length * 2 - 1);
    expect(rows.filter(entry => entry.desktopOnly).map(entry => entry.id)).toEqual(['fn-edge-win-canvas-clipboard']);
    expect(schedule.filter(task => task.viewport.mobile)).toHaveLength(rows.length - 1);
  });

  it('filters both row kinds without changing report order or the fixture inputs', () => {
    expect(buildE2eRows(builds, parse(['--builds-only'])).map(entry => entry.id)).toEqual(builds.map(entry => entry.id));
    expect(buildE2eRows(builds, parse(['--fn-only']))).toHaveLength(53);
    expect(buildE2eRows(builds, parse([`--only=${fnId},${buildId}`])).map(entry => entry.id)).toEqual([buildId, fnId]);
    expect(buildE2eRows(builds, parse(['--game=poe2', '--builds-only', '--only=poe2-1_0-master-at-arms'])).map(entry => entry.id))
      .toEqual(['poe2-1_0-master-at-arms']);
    for (const game of ['poe1', 'poe2']) {
      const rows = buildE2eRows(builds, parse([`--game=${game}`]));
      expect(rows.every(entry => entry.game === game || entry.game === 'both')).toBe(true);
      expect(rows.some(entry => entry.id === 'fn-trilingual-ui-and-calc-parity')).toBe(true);
    }
    expect(builds).toHaveLength(46);
    expect(builds.every(entry => !('verify' in entry))).toBe(true);
  });

  it.each(['poe1', 'poe2'])('selects the Issue #21 layout check for %s on both viewports', game => {
    const rows = buildE2eRows(builds, parse([`--game=${game}`, '--only=fn-issue21-tree-canvas-layout']));
    expect(rows.map(entry => entry.id)).toEqual(['fn-issue21-tree-canvas-layout']);
    expect(buildViewportSchedule(rows).map(task => task.viewport.name)).toEqual(['desktop', 'mobile']);
  });

  it('schedules Weapon Set III for PoE 2 on both viewports only', () => {
    const rows = buildE2eRows(builds, parse(['--game=poe2', '--only=fn-poe2-weapon-set-3']));
    expect(rows.map(entry => entry.id)).toEqual(['fn-poe2-weapon-set-3']);
    expect(buildViewportSchedule(rows).map(task => task.viewport.name)).toEqual(['desktop', 'mobile']);
    expect(() => parse(['--game=poe1', '--only=fn-poe2-weapon-set-3'])).toThrow('does not match --game poe1');
  });

  it('schedules PoE 2 1.0 dirty import tree parity for PoE 2 on both viewports only', () => {
    const rows = buildE2eRows(builds, parse(['--game=poe2', '--only=fn-poe2-dirty-import-tree-parity']));
    expect(rows.map(entry => entry.id)).toEqual(['fn-poe2-dirty-import-tree-parity']);
    expect(buildViewportSchedule(rows).map(task => task.viewport.name)).toEqual(['desktop', 'mobile']);
    expect(() => parse(['--game=poe1', '--only=fn-poe2-dirty-import-tree-parity'])).toThrow('does not match --game poe1');
  });

  it('recognizes live CN build IDs and rejects them when live checks are explicitly disabled', () => {
    const id = cnFixtures.builds[0].id;
    expect(parse([`--only=${id}`]).only).toEqual([id]);
    expect(() => parse([`--only=${id}`], { SKIP_LIVE_CN_E2E: '1' })).toThrow('Unknown build or functional check');
  });

  it('starts the longest checks first and breaks equal weights by original row then viewport', () => {
    const rows = [row(buildId), row('fn-normal'), row('fn-skills-dps-sort-and-spectre'), row('fn-trilingual-ui-and-calc-parity'), row('fn-normal-2')];
    const tasks = buildViewportSchedule(rows);
    expect(tasks.map(task => [task.rowIndex, task.viewport.name, task.weight])).toEqual([
      [3, 'desktop', 95], [3, 'mobile', 95], [2, 'desktop', 85], [2, 'mobile', 85],
      [1, 'desktop', 14], [1, 'mobile', 14], [4, 'desktop', 14], [4, 'mobile', 14],
      [0, 'desktop', 6], [0, 'mobile', 6],
    ]);
    expect(rows.map(entry => entry.id)).toEqual([buildId, 'fn-normal', 'fn-skills-dps-sort-and-spectre', 'fn-trilingual-ui-and-calc-parity', 'fn-normal-2']);
  });

  it('keeps all measured priority weights, including stable ties', () => {
    const expected = [
      ['fn-trade-weighted-sum', 105],
      ['fn-trilingual-ui-and-calc-parity', 95],
      ['fn-skills-dps-sort-and-spectre', 85],
      ['fn-issue69-70-71-eternal-damnation-and-penetration-ui', 60],
      ['fn-config-filter-and-endgame-jewels', 40],
      ['fn-jewel-radius-poe2-workshop', 32],
      ['fn-poe1-timeless-trade-e2e', 25],
      ['fn-poe1-timeless-jewel-finder', 24],
      ['fn-poe2-timeless-jewel-finder', 22],
      ['fn-issue9-offence-projectiles-gloves', 19],
      [fnId, 18],
      ['fn-rare-trade-and-timeless-tooltip', 18],
      ['fn-anoint-and-tattoo', 17],
    ] as const;
    const tasks = buildViewportSchedule(expected.map(([id]) => row(id, true)));
    expect(tasks.map(task => [task.row.id, task.weight])).toEqual(expected);
  });

  it.each(['all', 'poe1', 'poe2'])('starts both weighted trade viewports ahead of the rest of the %s catalog', game => {
    const tasks = buildViewportSchedule(buildE2eRows(builds, parse([`--game=${game}`])));
    expect(tasks.slice(0, 2).map(task => [task.row.id, task.viewport.name])).toEqual([
      ['fn-trade-weighted-sum', 'desktop'],
      ['fn-trade-weighted-sum', 'mobile'],
    ]);
  });

  it('emits only desktop for desktopOnly and retains the exact skipped mobile report', async () => {
    const rows = [row('fn-edge-win-canvas-clipboard', true)];
    expect(buildViewportSchedule(rows).map(task => task.viewport.name)).toEqual(['desktop']);
    const runTask = vi.fn(async () => passed());
    const results = await runScheduledPool(rows, 5, runTask);
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual({
      game: 'poe2', id: rows[0].id, title: rows[0].title, className: 'Test', ascendancyName: 'Test',
      durationMs: expect.any(Number), desktop: passed(),
      mobile: { passed: true, skipped: true, desktopOnly: true, issues: [], pageErrors: [], consoleErrors: [] },
    });
  });

  it('restores original row order with correct viewport results and durations after out-of-order completion', async () => {
    vi.useFakeTimers();
    const rows = [row(buildId), row('fn-trilingual-ui-and-calc-parity')];
    const completed: string[] = [];
    const pending = runScheduledPool(rows, 4, async task => {
      const delay = task.rowIndex === 0 ? (task.viewport.mobile ? 10 : 20) : (task.viewport.mobile ? 30 : 40);
      await new Promise(resolve => setTimeout(resolve, delay));
      return { ...passed(), evidence: `${task.row.id}:${task.viewport.name}` };
    }, (task, _result, _duration, done, total) => {
      completed.push(`${task.rowIndex}:${task.viewport.name}:${done}/${total}`);
    });
    await vi.runAllTimersAsync();
    const results = await pending;
    expect(completed).toEqual(['0:mobile:1/4', '0:desktop:2/4', '1:mobile:3/4', '1:desktop:4/4']);
    expect(results.map(result => result.id)).toEqual(rows.map(entry => entry.id));
    expect(results.map(result => result.durationMs)).toEqual([30, 70]);
    for (const result of results) {
      expect(result.desktop.evidence).toBe(`${result.id}:desktop`);
      expect(result.mobile.evidence).toBe(`${result.id}:mobile`);
      expect(Object.keys(result).sort()).toEqual(['game', 'id', 'title', 'className', 'ascendancyName', 'durationMs', 'desktop', 'mobile'].sort());
    }
  });

  it('records a task startup failure without losing other tasks or report rows', async () => {
    const results = await runScheduledPool([row(buildId)], 2, async task => {
      if (task.viewport.mobile) throw new Error('context creation failed');
      return passed();
    });
    expect(results[0].desktop).toEqual(passed());
    expect(results[0].mobile).toEqual({ ...passed(), passed: false, issues: ['context creation failed'] });
  });

  it('supports empty schedules', async () => {
    expect(buildViewportSchedule([])).toEqual([]);
    const runTask = vi.fn();
    expect(await runScheduledPool([], 5, runTask)).toEqual([]);
    expect(runTask).not.toHaveBeenCalled();
  });
});

describe('bounded worker pool', () => {
  it('bounds parallelism, processes every task once and returns input order', async () => {
    vi.useFakeTimers();
    let active = 0;
    let peak = 0;
    const completed: number[] = [];
    const busyWorkers = new Set<number>();
    const pending = runPoolWithConcurrency([0, 1, 2, 3, 4, 5], 3, async (task, workerIndex) => {
      expect(busyWorkers.has(workerIndex)).toBe(false);
      busyWorkers.add(workerIndex);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, task === 0 ? 50 : 5));
      completed.push(task);
      active--;
      busyWorkers.delete(workerIndex);
      return task * 2;
    });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual([0, 2, 4, 6, 8, 10]);
    expect(peak).toBe(3);
    expect(active).toBe(0);
    expect(completed).not.toEqual([0, 1, 2, 3, 4, 5]);
    expect([...completed].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('awaits still-active workers before propagating a callback rejection', async () => {
    const gate = deferred();
    const finished = vi.fn();
    const pending = runPoolWithConcurrency([0, 1], 2, async task => {
      if (task === 0) throw new Error('failed');
      await gate.promise;
    }).catch(error => { finished(); throw error; });
    const assertion = expect(pending).rejects.toThrow('failed');
    await Promise.resolve();
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();
    gate.resolve();
    await assertion;
    expect(finished).toHaveBeenCalledOnce();
  });

  it.each([0, -1, 1.5, Infinity])('rejects invalid concurrency %s', async concurrency => {
    await expect(runPoolWithConcurrency([], concurrency, vi.fn())).rejects.toThrow('positive integer');
  });

  it('runs serially at one and limits workers to available tasks', async () => {
    const calls: number[] = [];
    await runPoolWithConcurrency([0, 1, 2], 1, async (task, worker) => { expect(worker).toBe(0); calls.push(task); });
    expect(calls).toEqual([0, 1, 2]);
    expect(await runPoolWithConcurrency([0], 5, async (_task, worker) => worker)).toEqual([0]);
  });
});

describe('OS clipboard mutex', () => {
  it('serializes concurrent callers in strict FIFO order with no overlap', async () => {
    const mutex = createAsyncMutex();
    const firstRelease = await mutex.acquire();
    const entered: number[] = [];
    let active = 0;
    let peak = 0;
    const pending = Array.from({ length: 20 }, async (_, index) => {
      const release = await mutex.acquire();
      try {
        entered.push(index);
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        await Promise.resolve();
        active--;
      } finally {
        release();
      }
    });
    await Promise.resolve();
    expect(entered).toEqual([]);
    firstRelease();
    firstRelease(); // Releasing twice cannot unlock a later caller's critical section.
    await Promise.all(pending);
    expect(entered).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(peak).toBe(1);
    expect(active).toBe(0);
  });

  it('can release in finally after a failure without poisoning queued callers', async () => {
    const mutex = createAsyncMutex();
    const failed = (async () => {
      const release = await mutex.acquire();
      try { throw new Error('copy failed'); } finally { release(); }
    })();
    const next = (async () => {
      const release = await mutex.acquire();
      try { return 'next clipboard read'; } finally { release(); }
    })();
    await expect(failed).rejects.toThrow('copy failed');
    await expect(next).resolves.toBe('next clipboard read');
  });
});

describe('browser client tracker cancellation & teardown safety', () => {
  it('aborts a stalled /json/version fetch immediately, kills all Chrome workers, and removes every profile dir', async () => {
    let observedAbort = false;
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        observedAbort = true;
        reject(new Error('fetch aborted'));
      }, { once: true });
    }));
    const rmSyncImpl = vi.fn();
    const tracker = createBrowserClientTracker({ fetchImpl: fetchImpl as any, rmSyncImpl, exitWaitMs: 50, externalClients: new Set() });

    const pendingClient = tracker.getBrowserClient(9222);
    const killA = vi.fn(() => { procA.exitCode = null; procA.signalCode = 'SIGKILL'; queueMicrotask(() => exitCbA?.()); return true; });
    const killB = vi.fn(() => true); // Even if exit event never arrives, bounded exitWaitMs prevents hanging
    let exitCbA: (() => void) | undefined;
    const procA: any = {
      exitCode: null,
      signalCode: null,
      stderr: { removeAllListeners: vi.fn(), destroy: vi.fn() },
      once: vi.fn((event: string, cb: () => void) => { if (event === 'exit') exitCbA = cb; }),
      kill: killA,
      unref: vi.fn(),
    };
    const procB: any = {
      exitCode: null,
      signalCode: null,
      stderr: { removeAllListeners: vi.fn(), destroy: vi.fn() },
      once: vi.fn(),
      kill: killB,
      unref: vi.fn(),
    };

    await tracker.cleanup([
      { port: 9222, proc: procA, userDataDir: '/tmp/fake-e2e-profile-a' },
      { port: 9223, proc: procB, userDataDir: '/tmp/fake-e2e-profile-b' },
    ]);

    expect(observedAbort).toBe(true);
    await expect(pendingClient).rejects.toThrow('fetch aborted');
    expect(killA).toHaveBeenCalledWith('SIGKILL');
    expect(killB).toHaveBeenCalledWith('SIGKILL');
    expect(procA.stderr.destroy).toHaveBeenCalledOnce();
    expect(procB.stderr.destroy).toHaveBeenCalledOnce();
    expect(rmSyncImpl).toHaveBeenCalledWith('/tmp/fake-e2e-profile-a', expect.objectContaining({ recursive: true, force: true }));
    expect(rmSyncImpl).toHaveBeenCalledWith('/tmp/fake-e2e-profile-b', expect.objectContaining({ recursive: true, force: true }));
  });

  it('aborts and closes a stalled WebSocket handshake without blocking worker teardown or profile deletion', async () => {
    let closedDuringConnect = false;
    class StalledClient {
      wsUrl: string;
      constructor(wsUrl: string) {
        this.wsUrl = wsUrl;
      }
      connect(signal?: AbortSignal) {
        return new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('ws handshake aborted')), { once: true });
        });
      }
      close() {
        closedDuringConnect = true;
      }
    }
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9333/devtools/browser/test' }),
    }));
    const rmSyncImpl = vi.fn();
    const tracker = createBrowserClientTracker({
      fetchImpl: fetchImpl as any,
      ClientClass: StalledClient as any,
      rmSyncImpl,
      exitWaitMs: 20,
      externalClients: new Set(),
    });

    const pendingHandshake = tracker.getBrowserClient(9333);
    // Let fetch resolve so client.connect() is actively stalled in handshake
    await Promise.resolve();
    await Promise.resolve();

    const kill = vi.fn(() => true);
    const proc: any = {
      exitCode: null,
      signalCode: null,
      stderr: { removeAllListeners: vi.fn(), destroy: vi.fn() },
      once: vi.fn((event: string, cb: () => void) => { if (event === 'exit') queueMicrotask(cb); }),
      kill,
      unref: vi.fn(),
    };

    await tracker.cleanup([{ port: 9333, proc, userDataDir: '/tmp/fake-e2e-profile-ws' }]);

    expect(closedDuringConnect).toBe(true);
    await expect(pendingHandshake).rejects.toThrow('ws handshake aborted');
    expect(kill).toHaveBeenCalledWith('SIGKILL');
    expect(rmSyncImpl).toHaveBeenCalledWith('/tmp/fake-e2e-profile-ws', expect.objectContaining({ recursive: true, force: true }));
  });
});

describe('single-Chrome multi-context lease pool & automatic generation rotation', () => {
  it('shares a single launched Chrome across concurrent contexts and rotates zero-downtime when maxTasksPerBrowser is reached', async () => {
    const launched: number[] = [];
    const retired: number[] = [];
    const pool = createBrowserLeasePool({
      maxTasksPerBrowser: 3,
      launchBrowser: async (gen: number) => {
        launched.push(gen);
        return { port: 9500 + gen, gen };
      },
      retireBrowser: async (worker: { port: number; gen: number }) => {
        retired.push(worker.gen);
      },
    });

    // Three concurrent contexts acquire the exact same generation-1 Chrome process
    const [l1, l2, l3] = await Promise.all([pool.acquire(), pool.acquire(), pool.acquire()]);
    expect(launched).toEqual([1]);
    expect([l1.port, l2.port, l3.port]).toEqual([9501, 9501, 9501]);
    expect(retired).toEqual([]);

    // Fourth task triggers generation 2 immediately while generation 1 is still draining
    const l4 = await pool.acquire();
    expect(launched).toEqual([1, 2]);
    expect(l4.port).toBe(9502);
    expect(retired).toEqual([]);

    // Generation 1 is retired only after all three of its active leases finish
    await l1.release();
    await l2.release();
    expect(retired).toEqual([]);
    await l3.release();
    expect(retired).toEqual([1]);
    expect(pool.workers).toEqual([{ port: 9502, gen: 2 }]);

    await l4.release();
    await pool.closeAll();
  });
});

describe('remote static asset cache (deduplication, LRU bound, and non-200 pass-through)', () => {
  it('deduplicates concurrent fetches for /assets/* and /data/*, evicts LRU entries above maxBytes, and never caches 404s', async () => {
    let calls = 0;
    const gate = deferred();
    const fetchImpl = vi.fn(async (url: string) => {
      calls++;
      if (url.endsWith('/assets/app.js')) await gate.promise;
      if (url.endsWith('/data/missing.json')) {
        return {
          status: 404,
          headers: new Headers({ 'content-type': 'text/plain' }),
          arrayBuffer: async () => Buffer.from('not found'),
        };
      }
      const payload = Buffer.alloc(60, url.length);
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'application/json', 'content-encoding': 'br' }),
        arrayBuffer: async () => payload,
      };
    });

    const cache = createStaticAssetCache({
      baseUrl: 'https://example.test',
      fetchImpl: fetchImpl as any,
      maxBytes: 150,
    });

    const p1 = cache.fetchAsset('https://example.test/assets/app.js');
    const p2 = cache.fetchAsset('https://example.test/assets/app.js');
    gate.resolve();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(calls).toBe(1);
    expect(r1.entry.status).toBe(200);
    expect(r2.entry.bodyBase64).toBe(r1.entry.bodyBase64);
    expect(r1.entry.headers.some((h: { name: string }) => h.name.toLowerCase() === 'content-encoding')).toBe(false);
    expect(cache.stats.hits).toBe(1);
    expect(cache.stats.misses).toBe(1);

    // 404 responses are never cached
    await cache.fetchAsset('https://example.test/data/missing.json');
    await cache.fetchAsset('https://example.test/data/missing.json');
    expect(calls).toBe(3);

    // LRU cap: 3 x 60B = 180B > 150B evicts the oldest entry
    await cache.fetchAsset('https://example.test/data/a.json');
    await cache.fetchAsset('https://example.test/data/b.json');
    expect(cache.stats.cachedBytes).toBeLessThanOrEqual(150);
    expect(cache.stats.cachedCount).toBe(2);
  });
});

describe('browser binary selection and override path redaction', () => {
  it('never leaks raw override directories in diagnostic labels or missing-binary errors', () => {
    const privateDir = '/opt/private-account-dir/custom-browsers';
    const privateBin = `${privateDir}/msedge-canary`;
    const ok = resolveBrowserSelection({ CHROME_PATH: privateBin }, (p: string) => p === privateBin);
    expect(ok.binary).toBe(privateBin);
    expect(ok.label).toBe('custom (via CHROME_PATH, binary: msedge-canary)');
    expect(ok.label).not.toContain(privateDir);

    let thrownMessage = '';
    try {
      resolveBrowserSelection({ CHROME_BIN: `${privateDir}/missing-edge` }, () => false);
    } catch (err) {
      thrownMessage = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMessage).toContain('CHROME_BIN');
    expect(thrownMessage).not.toContain(privateDir);
    expect(thrownMessage).not.toContain('missing-edge');

    const inheritedPathBrowser = resolveBrowserSelection(
      { BROWSER: `${privateDir}/chromium-launcher` },
      (p: string) => p === '/usr/bin/google-chrome',
    );
    expect(inheritedPathBrowser.binary).toBe('/usr/bin/google-chrome');
    expect(inheritedPathBrowser.source).toBe('auto');
    expect(inheritedPathBrowser.label).toBe('chrome (via auto, binary: google-chrome)');
    expect(inheritedPathBrowser.label).not.toContain(privateDir);
  });

  it('enforces strict BROWSER=edge without falling back to Chrome and supports Windows Chrome paths', () => {
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const winChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    expect(() =>
      resolveBrowserSelection({ BROWSER: 'edge' }, (p: string) => p === macChrome),
    ).toThrow(/BROWSER=edge was requested/);

    const winSel = resolveBrowserSelection({ BROWSER: 'chrome' }, (p: string) => p === winChrome);
    expect(winSel.binary).toBe(winChrome);
    expect(winSel.family).toBe('chrome');
    expect(winSel.label).toBe('chrome (via BROWSER=chrome, binary: chrome.exe)');
  });
});
