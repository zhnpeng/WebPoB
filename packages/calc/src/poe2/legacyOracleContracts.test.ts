import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalDigest, verifyUseRate, verifyLockedMetrics, type Ledger } from './legacyOracleContracts.js';

const ledger: Ledger = JSON.parse(readFileSync(new URL('../../../../fixtures/oracle/poe2-0_5-contracts.json',
  import.meta.url), 'utf8'));

describe('PoE 2 historical contracts', () => {
  it('fails on a single changed field in every historical or outstanding 1.0 calculation', () => {
    for (const row of ledger.contracts) {
      for (const metrics of row.current ? [row.metrics, row.current.metrics] : [row.metrics]) {
        verifyLockedMetrics(row.id, metrics, metrics);
        for (const [key, value] of Object.entries(metrics)) {
          const changed = { ...metrics, [key]: value + 0.001 };
          expect(() => verifyLockedMetrics(row.id, metrics, changed)).toThrow(`${row.id}.${key}`);
        }
      }
    }
  });

  it('rejects missing, non-finite and unexpected fields, including removal of a zero bound', () => {
    const exact = { life: 1, manaCost: 0 };
    for (const damaged of [{ life: 1 }, { ...exact, life: NaN }, { ...exact, life: Infinity }]) {
      expect(() => verifyLockedMetrics('example', exact, damaged)).toThrow();
      expect(() => verifyLockedMetrics('example', damaged, exact)).toThrow();
    }
  });
});

it('rejects sub-percent cadence drift hidden by the same rounded speed', () => {
  verifyUseRate(0.435, 0.435, 0.44);
  verifyUseRate(0.125, 0.124704, 0.13);
  expect(() => verifyUseRate(0.44, 0.435, 0.44)).toThrow();
  expect(() => verifyUseRate(0.125, 0.124704, 0.12)).toThrow();
  expect(() => verifyUseRate(0.001, 0, 0)).toThrow();
});

it('binds historical metadata and original Lua values regardless of key order', () => {
  const archive = ledger.promotions[0]!.archive;
  expect(canonicalDigest(Object.fromEntries(Object.entries(archive).reverse()))).toBe(canonicalDigest(archive));
  expect(canonicalDigest({ ...archive, oracle: { ...archive.oracle, Life: -1 } })).not.toBe(canonicalDigest(archive));
});
