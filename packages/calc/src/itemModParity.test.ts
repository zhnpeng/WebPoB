import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { expect, it } from 'vitest';
import type { GameId } from '@webpob/core';

// Keep the Node-only CLI outside the calc package's declaration build.
const modulePath = '../../../scripts/oracle-diff/src/itemModAudit.ts';
const { audit, roll } = await import(modulePath);
const file = new URL('../../../fixtures/oracle/item-mod-parse-baseline.json', import.meta.url);
const update = process.env.UPDATE_ITEM_MOD_PARITY === '1';

interface Coverage {
  entries: number;
  parsedEn: number;
  parsedLocalOrGlobal: number;
}
interface Baseline {
  game: GameId;
  catalog: {
    inputs: string;
    counts: Coverage & { parsedLocal: number; parsedGlobal: number };
    exceptions: number[];
    localIds: number[];
  };
  locales: {
    locale: 'zh-CN' | 'zh-TW';
    inputs: string;
    counts: Coverage & { paired: number; enHas_locEmpty: number; structMismatch: number; locOnly: number; bothEmpty: number };
    exceptions: Record<string, string>;
    emptyIds: number[];
  }[];
  upstream?: unknown;
}

it('instantiates inclusive first rolls and leaves ordinary damage ranges intact', () => {
  expect(roll('{tags:physical}Adds (10-20) to (30-40) Physical Damage')).toBe('Adds 10 to 30 Physical Damage');
  expect(roll('(-1.8--1.2)% and (1.2-1.8)%')).toBe('-1.8% and 1.2%');
  expect(roll('Adds 1 to 25 Physical Damage')).toBe('Adds 1 to 25 Physical Damage');
});

function coverage(now: Coverage, old: Coverage) {
  expect(now.entries).toBe(old.entries);
  expect(now.parsedEn).toBeGreaterThanOrEqual(old.parsedEn);
  expect(now.parsedLocalOrGlobal).toBeGreaterThanOrEqual(old.parsedLocalOrGlobal);
}

it('ratchets both equipment catalogs, local scope and native template signatures', async () => {
  const baseline: Baseline[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  if (!update) expect(baseline.map(r => r.game)).toEqual(['poe1', 'poe2']);
  const current: Baseline[] = [];
  for (const game of ['poe1', 'poe2'] as const) {
    const row: Baseline = await audit(game, update);
    const old = baseline.find(r => r.game === game);
    current.push(row);
    const { counts, localIds, exceptions } = row.catalog;
    expect(counts.parsedLocal + counts.parsedGlobal + exceptions.length).toBe(counts.entries);
    expect(localIds).toHaveLength(counts.parsedLocal);
    expect(row.locales.map(r => r.locale)).toEqual(['zh-CN', 'zh-TW']);
    if (update && !row.upstream) row.upstream = old?.upstream;
    if (!old && update) continue;
    if (!old) throw new Error('Missing equipment baseline for ' + game);
    coverage(counts, old.catalog.counts);
    if (!update || row.catalog.inputs === old.catalog.inputs) {
      expect(row.catalog.inputs).toBe(old.catalog.inputs);
      const allowed = new Set(old.catalog.exceptions);
      expect(exceptions.filter(id => !allowed.has(id)), game + ' newly unparsed lines').toEqual([]);
      const local = new Set(localIds);
      expect(old.catalog.localIds.filter(id => !local.has(id)), game + ' lost local scope').toEqual([]);
      const previouslyGlobal = new Set([...old.catalog.localIds, ...old.catalog.exceptions]);
      expect(localIds.filter(id => !previouslyGlobal.has(id)), game + ' global became local').toEqual([]);
    }
    for (const scan of row.locales) {
      await setImmediate();
      const prior = old.locales.find(r => r.locale === scan.locale)!;
      if (!update) expect(scan.inputs).toBe(prior.inputs);
      coverage(scan.counts, prior.counts);
      expect(scan.counts.paired).toBeGreaterThanOrEqual(prior.counts.paired);
      for (const key of ['enHas_locEmpty', 'structMismatch', 'locOnly', 'bothEmpty'] as const) {
        expect(scan.counts[key], game + ' ' + scan.locale + ' ' + key).toBeLessThanOrEqual(prior.counts[key]);
      }
      if (update && scan.inputs !== prior.inputs) continue;
      const empty = new Set(prior.emptyIds);
      expect(scan.emptyIds.filter(id => !empty.has(id)), game + ' lost both parses').toEqual([]);
      expect(Object.keys(scan.exceptions).filter(id => !prior.exceptions[id]), game + ' ' + scan.locale).toEqual([]);
    }
  }
  // Write only after both full scans, keeping large ordinal lists compact.
  if (update) writeFileSync(file, JSON.stringify(current, null, 2)
    .replace(/\[\s*\d+(?:,\s*\d+)*\s*\]/g, ids => JSON.stringify(JSON.parse(ids))) + '\n');
}, 8_000);
