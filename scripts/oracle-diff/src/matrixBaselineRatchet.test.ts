import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareBaseline, compareShardAgainstBaseline, runMatrix, upstreamPaths, type MatrixReport,
} from './matrixScan.js';

const raw = readFileSync(new URL('../../../fixtures/oracle/matrix-baseline.json', import.meta.url), 'utf8');
const baseline: MatrixReport = JSON.parse(raw);
const games = ['poe1', 'poe2'] as const;
const modes = ['skills', 'supports', 'uniques', 'mechanics'] as const;
const statuses = ['PASS', 'GAP', 'MINOR_GAP', 'ZERO_MISMATCH', 'SKIP', 'ERROR'] as const;
const gaps = new Set([null, 'MINOR_GAP', 'ZERO_VS_NONZERO', 'SPEED_GAP', 'DPS_GAP',
  'CRIT_HIT_GAP', 'COST_RESOURCE_GAP', 'DEFENCE_GAP']);
type Probe = MatrixReport['probes'][number];

describe('versioned Oracle matrix', () => {
  it('pins both checkouts, trees and worker data without private paths, tokens or diagnostics', () => {
    expect(Object.keys(baseline).sort()).toEqual(['capabilities', 'probes', 'revisions', 'treeVersions', 'version']);
    expect(baseline.version).toBe(2);
    expect(baseline.treeVersions).toEqual({ poe1: '3_30', poe2: '1_0' });
    expect(Object.keys(baseline.revisions).sort()).toEqual(games);
    for (const game of games) expect(baseline.revisions[game]).toMatch(/^[a-f0-9]{40}$/);
    const files = games.flatMap(game => ['bases', 'classes', 'gems', 'passive-mods', 'stat-matcher',
      `tree-${baseline.treeVersions[game]}`, 'uniques'].map(name => `${game}-${name}.json`));
    files.push('poe1-clusters.json', 'poe2-runes.json', 'poe2-spectres.json');
    for (const file of ['i18n-item-templates.json', 'poe2-passive-mods-1_0.json', 'poe2-constants.json', 'poe1-constants.json']) {
      if (existsSync(new URL(`../../../apps/web/public/data/${file}`, import.meta.url))) files.push(file);
    }
    expect(baseline.capabilities).toEqual(files.sort());
    // The compact schema permits no paths, URLs, email addresses or free-form error messages.
    const privateData = /[/\\@]|[.]local\b|\b[a-f\d]{32}\b|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|BEGIN\s+[^\n]*PRIVATE\s+KEY/i;
    expect(privateData.test(raw)).toBe(false);
  });

  it('checks every probe, including status consistency and per-metric error magnitudes', () => {
    const ids = new Set<string>();
    for (const probe of baseline.probes) {
      const { id, game, mode, status, metrics, maxRelErrPct } = probe;
      if (Object.keys(probe).sort().join() !== 'game,id,maxRelErrPct,metrics,mode,status' ||
          !games.includes(game) || !modes.includes(mode) || !statuses.includes(status) ||
          !id.startsWith(`${mode.slice(0, -1)}-${game}`) || ids.has(id) || !/^[\w%'.!~()*-]+$/.test(id)) {
        throw new Error(`Invalid or duplicate matrix probe ${id}`);
      }
      ids.add(id);
      const values = Object.values(metrics);
      const unavailable = status === 'SKIP' || status === 'ERROR';
      if (Array.isArray(metrics) || unavailable !== (values.length === 0) ||
          maxRelErrPct !== 100 * Math.max(0, ...values.map(metric => metric.relative ?? 0))) {
        throw new Error(`Invalid metric coverage or maxRelErrPct for ${id}`);
      }
      for (const [name, metric] of Object.entries(metrics)) {
        const { gap, relative, absolute, comparison } = metric;
        if (Object.keys(metric).sort().join() !== 'absolute,comparison,gap,relative' ||
            !/^[A-Za-z]+$/.test(name) || !gaps.has(gap) || !['direct', 'support-factor'].includes(comparison) ||
            !Number.isFinite(absolute) || absolute < 0 || (relative !== null && (!Number.isFinite(relative) || relative < 0))) {
          throw new Error(`Invalid ${name} in ${id}`);
        }
      }
      if (unavailable) continue;
      const expected = values.some(m => m.gap === 'ZERO_VS_NONZERO') ? 'ZERO_MISMATCH' :
        values.some(m => m.gap && m.gap !== 'MINOR_GAP') ? 'GAP' : values.some(m => m.gap) ? 'MINOR_GAP' : 'PASS';
      if (status !== expected) throw new Error(`${id}: expected ${expected}, got ${status}`);
    }
  });

  it('accounts for every status in each complete game cohort', () => {
    const counts = games.flatMap(game => modes.map(mode => {
      const rows = baseline.probes.filter(p => p.game === game && p.mode === mode);
      return [game, mode, ...statuses.map(status => rows.filter(p => p.status === status).length)];
    }));
    // PASS, GAP, MINOR_GAP, ZERO_MISMATCH, SKIP, ERROR
    expect(counts).toEqual([
      ['poe1', 'skills', 476, 130, 1, 39, 178, 2],
      ['poe1', 'supports', 241, 28, 0, 29, 1, 7],
      ['poe1', 'uniques', 1191, 82, 0, 26, 0, 5],
      ['poe1', 'mechanics', 14, 0, 0, 0, 0, 0],
      ['poe2', 'skills', 312, 19, 0, 103, 182, 2],
      ['poe2', 'supports', 584, 14, 4, 67, 51, 39],
      ['poe2', 'uniques', 476, 16, 1, 15, 0, 1],
      ['poe2', 'mechanics', 9, 0, 0, 2, 0, 0],
    ]);
  });
});

describe('shard regression gate', () => {
  const pass = baseline.probes.find(p => p.game === 'poe1' && p.status === 'PASS')!;
  const shard = (...probes: Probe[]) => ({ ...baseline, probes });
  const check = (...probes: Probe[]) => compareShardAgainstBaseline(shard(...probes), baseline);

  it('requires unique, nonempty, known IDs while allowing a strict subset', () => {
    expect(check(pass)).toEqual([]);
    expect(check()).not.toEqual([]);
    expect(check(pass, pass).join()).toMatch(/duplicate/);
    expect(check({ ...pass, game: 'poe2' }).join()).toMatch(/game or mode changed/);
    expect(check({ ...pass, id: 'unknown' }).join()).toMatch(/missing from full baseline/);
    expect(compareBaseline(shard(pass), baseline).join()).toMatch(/disappeared/);
  });

  it.each(statuses.slice(1))('rejects PASS becoming %s even with unchanged metrics', status => {
    expect(check({ ...pass, status }).join()).toContain(status);
  });

  it.each(['GAP', 'MINOR_GAP'] as const)('limits %s widening to 0.25 percentage points', status => {
    const gap = baseline.probes.find(p => p.status === status)!;
    expect(check({ ...gap, maxRelErrPct: gap.maxRelErrPct + 0.25 })).toEqual([]);
    expect(check({ ...gap, maxRelErrPct: gap.maxRelErrPct + 0.251 }).join()).toContain('maxRelErrPct');
    expect(check({ ...gap, status: 'ZERO_MISMATCH' }).join()).toContain('ZERO_MISMATCH');
    expect(check({ ...gap, status: 'ERROR' }).join()).toContain('ERROR');
  });

  it('keeps tree versions locked when upstream revision drift is allowed', () => {
    const changed = { ...shard(pass), treeVersions: { ...baseline.treeVersions } };
    Object.assign(changed.treeVersions, { poe1: '3_29' });
    expect(compareShardAgainstBaseline(changed, baseline, { allowRevisionDrift: true }).join()).toMatch(/tree version/);
  });

  it('locks only evaluated revisions and keeps the ratchet enabled during explicit drift', () => {
    const current = { ...shard(pass), revisions: { ...baseline.revisions, poe2: 'different' } };
    expect(compareShardAgainstBaseline(current, baseline)).toEqual([]);
    current.revisions.poe1 = 'different';
    expect(compareBaseline(current, shard(pass)).join()).toContain('poe1: revision mismatch');
    expect(compareShardAgainstBaseline(current, baseline).join()).toContain('poe1: revision mismatch');
    expect(compareShardAgainstBaseline(current, baseline, { allowRevisionDrift: true })).toEqual([]);
    current.probes = [{ ...pass, status: 'GAP' }];
    expect(compareShardAgainstBaseline(current, baseline, { allowRevisionDrift: true }).join()).toContain('GAP');
  });
});

const hasOracle = games.every(game => {
  const { cwd, executable } = upstreamPaths(game);
  return existsSync(cwd) && spawnSync(executable, ['-v']).status === 0;
});

it.runIf(hasOracle)('ratchets both live LuaJIT catalogs against the pinned baseline', async () => {
  const ids = [
    'skill-poe1_fireball', 'support-poe1-fasterattacks', 'unique-poe1-Astramentis-Onyx%20Amulet',
    'skill-poe2_fireball', 'support-poe2-rapidcastingi', 'unique-poe2-Goldrim-Felt%20Cap',
    'skill-poe1_absolution', 'skill-poe2_bonestorm',
    'mechanic-poe1-cyclone', 'mechanic-poe2_weapon_set2_passives_swap',
  ];
  const { baseline: shard } = await runMatrix({
    game: 'both', mode: 'all', concurrency: 2, filter: `/^(?:${ids.join('|')})$/`,
  });
  expect(shard.probes.map(p => p.id).sort()).toEqual(ids.sort());
  expect(shard.capabilities).toEqual(baseline.capabilities);
  expect(compareShardAgainstBaseline(shard, baseline)).toEqual([]);
}, 30_000);
