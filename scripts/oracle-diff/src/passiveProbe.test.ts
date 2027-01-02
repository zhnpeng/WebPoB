import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { getGemById, registerBaseItems, registerGemsData } from '@webpob/data';
import { spiritSkillAvailability } from '../../../packages/calc/src/poe2/spiritReservation.js';
import { available, inputDigests, pair, baselineFile, compare, isolated, plan, runGame, versions } from './passiveProbe.js';

const text = readFileSync(baselineFile, 'utf8');
const reports: Awaited<ReturnType<typeof runGame>>[] = JSON.parse(text);
const expected = { poe1: [48, 667], poe2: [38, 1332] };

describe('primary passive differential probes', () => {
  it('compares multiplier controls and deltas in percentage points, preserving raw readings', () => {
    const metric = (CritMultiplier: number) => ({ CritMultiplier });
    for (const end of [1.5, 150]) {
      const score = compare([metric(2), metric(end)], [metric(200), metric(150)]);
      expect(score).toMatchObject({ status: 'PASS', controlGaps: 0,
        changes: { CritMultiplier: [-50, -50] }, rawChanges: { CritMultiplier: [2, end, 200, 150] } });
    }
  });

  it('keeps the weaponless Herald counterexample and equips the reservation carrier', () => {
    registerBaseItems(JSON.parse(readFileSync(
      new URL('../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8')));
    registerGemsData('poe2', JSON.parse(readFileSync(
      new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8')));
    const target = plan('poe2').find(n => n.id === 3921)!;
    const build = xmlToBuild(pair('poe2', target)[0]);
    const group = build.skills[1]!, gem = group.gems[0]!, def = getGemById('poe2', gem.gemId)!;
    expect(build.items[build.equipped['Weapon 1']!]).toMatchObject({ rarity: 'NORMAL', baseName: 'Flanged Mace' });
    expect(spiritSkillAvailability(build, group, gem, def)).toBeUndefined();
    delete build.equipped['Weapon 1'];
    expect(spiritSkillAvailability(build, group, gem, def)).toBe('weapon_requirement');
  });

  it('locks both input digests and the Lua probe signals for corrected mechanics', () => {
    for (const report of reports) {
      expect(report.digests).toEqual(inputDigests(Object.keys(report.digests)));
      for (const row of report.rows) {
        if ('fieldSet' in row) expect(report.fieldSets[row.fieldSet]).toHaveLength(row.compared);
      }
    }
    const row = (game: number, id: number) => reports[game]!.rows.find(n => n.id === id)!;
    for (const id of [570, 22702, 39761, 56094, 40510, 15616]) expect(row(0, id).status).toBe('NO_SIGNAL');
    for (const id of [39728, 11455, 1945, 42686, 48480, 63903]) expect(row(0, id).status, String(id)).toBe('PASS');
    for (const id of [4086, 2745, 3921, 41753, 14793, 15044, 41861, 52971, 61942,
      49340, 60913, 8525, 61039, 22908, 33570, 55375]) expect(row(1, id).status, String(id)).toBe('PASS');
    for (const [id, effect, delta] of [[18158, 60556, 13.235714], [42416, 41875, 17.517857], [60287, 37397, 22.578571]] as const) {
      expect(row(1, id)).toMatchObject({ variant: { n: id, e: effect }, changes: { TotalDPS: [delta, expect.any(Number)] } });
      expect(row(1, id).status).toBe('PASS');
    }
    expect(row(1, 52068)).toMatchObject({ status: 'PASS', rawChanges: { BlockEffect: [100, 85, 100, 85] } });
    const target = plan('poe2').find(n => n.id === 46444)!;
    const [control, experiment] = pair('poe2', target);
    expect(control).not.toContain('46444');
    expect(experiment).toContain('<WeaponSet1 nodes="46444"');
    const { tree } = xmlToBuild(experiment);
    expect(tree.allocatedNodeIds).not.toContain(46444);
    expect(tree.weaponSet1NodeIds).toEqual([46444]);
    expect(row(1, 57785).status).toBe('NO_SIGNAL');
    expect(row(1, 33570)).toMatchObject({ changes: { ManaRegen: [74.8, 74.8] } });
  });

  it('distinguishes missing data, double zero, one-sided zero, rounding and actual gaps', () => {
    const score = (a: number, b: number) =>
      compare([{ Life: 100 }, { Life: 100 + a }], [{ Life: 130 }, { Life: 130 + b }]).status;
    expect(compare([{}, {}], [{}, {}]).status).toBe('MISSING');
    expect(score(0, 0)).toBe('NO_SIGNAL');
    expect(score(0.01, 0)).toBe('ZERO_MISMATCH');
    expect(score(0, 1)).toBe('ZERO_MISMATCH');
    expect(score(20, 20.09)).toBe('PASS');
    expect(score(-20, -19)).toBe('DELTA_GAP');
  });

  it('preserves all original IDs, exact paths, carrier selection and special classifications', async () => {
    expect(reports.map(r => r.game)).toEqual(['poe1', 'poe2']);
    expect(text).not.toMatch(/\.cache[\\/]|[\\/]Users[\\/]|[\\/]home[\\/]|[A-Z]:\\\\/);
    for (const { game, version, revision, rows, counts } of reports) {
      const targets = plan(game);
      expect(version).toBe(versions[game]);
      expect(revision).toMatch(/^[0-9a-f]{40}$/);
      expect(['K', 'n'].map(k => targets.filter(n => n.type === k).length)).toEqual(expected[game]);
      expect(new Set(rows.map(n => n.id)).size).toBe(targets.length);
      expect(rows.map(n => n.id)).toEqual(targets.map(n => n.id));
      const actual: Record<string, number> = {};
      for (const [index, target] of targets.entries()) {
        if (index % 100 === 0) await new Promise<void>(resolve => setImmediate(resolve));
        const row = rows[index]!;
        actual[row.status] = (actual[row.status] ?? 0) + 1;
        expect(row).toMatchObject(JSON.parse(JSON.stringify(target)));
        expect(target.control).not.toContain(target.id);
        expect(new Set(target.control).size).toBe(target.control.length);
        if (!target.control.length) {
          expect(row.status).toBe('UPSTREAM_UNSUPPORTED');
          expect(target.asc).toBe('Abyssal Lich');
          continue;
        }
        expect(new Set(row.xmlSha256).size).toBe(2);
        if (game === 'poe2') expect(target.control).toEqual(expect.arrayContaining(
          [9654, 14354, 17386, 34570, 46213, 48343, 49123, 49308, 55625]));
      }
      expect(actual).toEqual(counts);
      expect(actual.INVALID ?? 0).toBe(0);
      expect(actual.MISSING ?? 0).toBe(0);
    }
    const poe2 = reports[1]!.rows;
    expect(poe2.find(r => r.id === 20686)).toMatchObject({ kind: 'anoint', status: 'PASS' });
    expect(poe2.find(r => r.id === 46742)).toMatchObject({ kind: 'event_cycle' });
  });

  it('rejects dropped controls, pre-existing targets and extra allocations', () => {
    const node = plan('poe1').find(n => n.id === 41970)!;
    const control = node.control, experiment = [...control, node.id];
    expect(isolated(node, control, experiment)).toBe(true);
    expect(isolated(node, control, experiment.slice(1))).toBe(false);
    expect(isolated(node, experiment, experiment)).toBe(false);
    expect(isolated(node, control, [...experiment, 0])).toBe(false);
  });

  it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !available('poe2'))('does not apply the selected Spark bonus to alternate choices', async () => {
    const tree = plan('poe2');
    const alternatives = [[18158, 14424], [18158, 10155], [42416, 59542], [60287, 32952], [60287, 63259]] as const;
    const targets = alternatives.map(([n, e]) => ({ ...tree.find(t => t.id === n)!, variant: { n, e } }));
    const { rows } = await runGame('poe2', targets, 1);
    expect(rows.map(row => row.status)).toEqual(targets.map(() => 'NO_SIGNAL'));
  }, 30_000);

  // Local upstream checkouts are optional in public CI. Cycle through all
  // notables with PASSIVE_PROBE_SHARD=0..36, retaining every keystone each time.
  for (const baseline of reports) {
    const game = baseline.game;
    it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !available(game))(`${game} live keystones and notable shard`, async () => {
      const shard = Number(process.env.PASSIVE_PROBE_SHARD ?? 0);
      expect(Number.isInteger(shard) && shard >= 0 && shard < 37).toBe(true);
      const targets = plan(game).filter((n, i) => n.type === 'K' || i % 37 === shard || n.id === 20686);
      const live = await runGame(game, targets, 2);
      expect(live.digests).toEqual(baseline.digests);
      expect(live.revision).toBe(baseline.revision);
      expect(live.rows).toHaveLength(targets.length);
      const old = new Map(baseline.rows.map(r => [r.id, r]));
      for (const row of live.rows) {
        const prior = old.get(row.id)!;
        const label = game + ' #' + row.id + ' ' + row.name;
        expect(row.xmlSha256, label).toEqual(prior.xmlSha256);
        if (prior.status === 'PASS') expect(row.status, label).toBe('PASS');
        if (prior.status === 'NO_SIGNAL') expect(['NO_SIGNAL', 'PASS'], label).toContain(row.status);
        if (prior.status === 'DELTA_GAP') expect(['DELTA_GAP', 'PASS'], label).toContain(row.status);
        if (prior.status === 'ZERO_MISMATCH') expect(['ZERO_MISMATCH', 'DELTA_GAP', 'PASS'], label).toContain(row.status);
        expect(['MISSING', 'INVALID'], label).not.toContain(row.status);
      }
    }, 180_000);
  }
});
