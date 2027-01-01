import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyLockedMetrics, type Ledger } from './legacyOracleContracts.js';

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
