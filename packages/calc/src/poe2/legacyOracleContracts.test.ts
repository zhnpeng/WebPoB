import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { calculateBuild } from '../engine.js';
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

it('retains the imported Demon but reserves only for a Beast and active Dark Effigies', () => {
  registerOracleData();
  const historical = ledger.contracts.find(c => c.id === 'poe2_v034_spirit_companion_ancestral_bond')!;
  const positive = snapshots.find(s => s.id === 'poe2_1_0_spirit_companion_ancestral_bond')!;
  expect(positive.oracle).toMatchObject({ Spirit: 1100, SpiritReserved: 579 });
  for (const xml of [snapshots.find(s => s.id === historical.id)!.xml, historical.current!.xml, positive.xml]) {
    const beast = xml === positive.xml;
    const saved = buildToPobXml(xmlToBuild(xml));
    expect(saved).toContain(beast ? 'Metadata/Monsters/GoreCharger/GoreCharger'
      : 'Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre');
    const b = xmlToBuild(saved);
    for (const companion of [true, false]) for (const totems of [true, false]) {
      b.skills[1]!.enabled = companion;
      b.skills[2]!.enabled = totems;
      expect(calculateBuild(b).defence.spiritReserved).toBe((companion && beast ? 429 : 0) + (totems ? 150 : 0));
    }
  }
});
