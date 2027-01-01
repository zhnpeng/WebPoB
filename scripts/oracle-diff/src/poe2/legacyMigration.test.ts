import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ORACLE_BENCHMARKS } from '../benchmarks.js';
import { campaignNodes, migrateBenchmarkXml, pinnedPoe2Commit, promotions, replaceTargetRows, verifyTarget } from './legacyMigration.js';

const raw = readFileSync(new URL('../../../../fixtures/oracle/snapshots.json', import.meta.url), 'utf8');
const { snapshots } = JSON.parse(raw) as {
  snapshots: { id: string; xml: string; pobCommit: string; oracleVersion?: string }[];
};

describe('targeted PoE 2 migration', () => {
  it('reproduces each promoted XML and leaves historical cases on their original trees', () => {
    const byId = new Map(ORACLE_BENCHMARKS.map(bench => [bench.id, bench]));
    for (const snap of snapshots) {
      if (promotions.has(snap.id)) {
        expect(snap.xml).toEqual(byId.get(snap.id)?.xml);
        expect(snap.pobCommit).toBe(pinnedPoe2Commit);
        expect(snap.oracleVersion).toBe('1_0');
        expect(snap.xml).toContain('treeVersion="1_0"');
        const nodes = snap.xml.match(/<Spec\b[^>]*nodes="([^"]+)"/)![1]!.split(',');
        expect(nodes).toEqual(expect.arrayContaining(campaignNodes.split(',')));
        expect(new Set(nodes).size).toBe(nodes.length);
        if (snap.xml.includes('className="Huntress"')) expect(snap.xml).toContain('classInternalId="8"');
      } else if (snap.xml.includes('treeVersion="0_5"')) {
        expect(byId.get(snap.id)?.xml).toBe(snap.xml);
        expect(migrateBenchmarkXml(snap.id, snap.xml)).toBe(snap.xml);
      }
    }
    expect(() => migrateBenchmarkXml('poe2_naked_sorc_spark', '<Spec/>')).toThrow(/changed/);
  });

  it('rejects a fallback actor, effect, stat set, tree, lost allocation or inactive skill', () => {
    const id = 'poe2_v034_falling_thunder_projectile_5pc_q20';
    const xml = '<Spec treeVersion="1_0" nodes="44683,9654"/>';
    const probe = '__POE2_TARGET__\t1_0\tFallingThunderPlayer\t2\tplayer\t44683,9654\t59.28\t100';
    const out = { Life: 1187, CombinedDPS: 357.825, ManaCost: 76, Speed: 0.78 };
    expect(verifyTarget(id, xml, probe, out)).toEqual({});
    for (const line of ['', probe.replace('player', 'minion'), probe.replace('FallingThunder', 'MeleeUnarmed'),
      probe.replace('1_0', '0_5'), probe.replace('\t2\t', '\t1\t'), probe.replace(',9654', '')]) {
      expect(() => verifyTarget(id, xml, line, out)).toThrow();
    }
    expect(() => verifyTarget(id, xml, probe, { ...out, CombinedDPS: 0 })).toThrow();
  });

  it('requires the reviewed effect, exact retained allocations and the minion action', () => {
    const id = 'poe2_kernel_minion_global_conversion_single_pass';
    const snap = snapshots.find(s => s.id === id)!;
    const nodes = snap.xml.match(/ nodes="([^"]+)"/)![1]!;
    const line = ['__POE2_TARGET__', '1_0', 'SummonSkeletalWarriorsPlayer', 1, 'minion',
      nodes, 0, 100, 'MinionMeleeStep', 0].join('\t');
    const out = { Life: 1187, CombinedDPS: 56.30625, ManaCost: 0, Speed: 1 };
    expect(verifyTarget(id, snap.xml, line, out)).toEqual({});
    for (const invalid of [line.replace(nodes, nodes + ',999'), line.replace('MinionMeleeStep', 'MeleeUnarmedPlayer'),
      line.replace('minion', 'player')]) expect(() => verifyTarget(id, snap.xml, invalid, out)).toThrow();
  });

  it('changes only the requested bytes and rejects missing and duplicate IDs', () => {
    const id = 'poe2_naked_sorc_spark';
    const row = snapshots.find(s => s.id === id)!;
    const replacement = { ...row, pobCommit: 'test' };
    const format = (value: typeof row) => JSON.stringify(value, null, 2).replace(/^/gm, '    ');
    const updates = new Map([[id, replacement]]);
    expect(replaceTargetRows(raw, updates)).toBe(raw.replace(format(row), format(replacement)));
    expect(() => replaceTargetRows(raw, new Map([['unknown', { id: 'unknown' }]]))).toThrow();
    expect(() => replaceTargetRows(raw + '\n' + raw, updates)).toThrow();
  });
});
