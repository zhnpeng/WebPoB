import { describe, expect, it } from 'vitest';
import { getPassiveMods, registerPassiveMods, type PassiveStructuredModsPayload } from './statMatcher.js';

describe('structured passive payload version compatibility', () => {
  const payload: PassiveStructuredModsPayload = { game: 'poe2', source: 'ggg-cdn-0.5.5.10',
    generatedAt: '', defs: [[{ n: 'Life', t: 'BASE' }]], nodes: { '1': [[0, 5]] } };

  it('recognizes the shipped legacy source and rejects reused IDs on other trees', () => {
    registerPassiveMods(payload);
    expect(getPassiveMods('poe2', '0_5')).toBe(payload);
    expect(getPassiveMods('poe2', '0.5.5')).toBe(payload);
    expect(getPassiveMods('poe2', '1_0')).toBeNull();
    expect(getPassiveMods('poe2', '0_4')).toBeNull();
    expect(getPassiveMods('poe2')).toBe(payload);
  });

  it('accepts explicit future provenance without trusting an unknown source', () => {
    registerPassiveMods({ ...payload, source: 'unversioned' });
    expect(getPassiveMods('poe2', '1_0')).toBeNull();
    const v1 = { ...payload, source: 'official', treeVersion: '1_0' };
    registerPassiveMods(v1);
    expect(getPassiveMods('poe2', '1.0')).toBe(v1);
    expect(getPassiveMods('poe2', '0_5')).toBeNull();
  });

  it('does not change PoE 1 recovery', () => {
    const poe1 = { ...payload, game: 'poe1' as const };
    registerPassiveMods(poe1);
    expect(getPassiveMods('poe1', '3_30')).toBe(poe1);
  });
});
