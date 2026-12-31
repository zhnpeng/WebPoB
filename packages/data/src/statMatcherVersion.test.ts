import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PassiveStructuredModsPayload } from './statMatcher.js';

describe('structured passive payload version compatibility', () => {
  const payload: PassiveStructuredModsPayload = { game: 'poe2', source: 'ggg-cdn-0.5.5.10',
    generatedAt: '', defs: [[{ n: 'Life', t: 'BASE' }]], nodes: { '1': [[0, 5]] } };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('recognizes the shipped legacy source and rejects reused IDs on other trees', async () => {
    const { registerPassiveMods, getPassiveMods } = await import('./statMatcher.js');
    registerPassiveMods(payload);
    expect(getPassiveMods('poe2', '0_5')).toBe(payload);
    expect(getPassiveMods('poe2', '0.5.5')).toBe(payload);
    expect(getPassiveMods('poe2', '1_0')).toBeNull();
    expect(getPassiveMods('poe2', '0_4')).toBeNull();
    expect(getPassiveMods('poe2')).toBe(payload);
  });

  it('keeps both versions independently addressable in either registration order', async () => {
    const { registerPassiveMods, getPassiveMods } = await import('./statMatcher.js');
    registerPassiveMods({ ...payload, source: 'unversioned' });
    expect(getPassiveMods('poe2', '1_0')).toBeNull();
    registerPassiveMods(payload);
    const v1 = { ...payload, source: 'official', treeVersion: '1_0' };
    registerPassiveMods(v1);
    expect(getPassiveMods('poe2', '1.0')).toBe(v1);
    expect(getPassiveMods('poe2', '0_5')).toBe(payload);
    expect(getPassiveMods('poe2')).toBe(v1);
    registerPassiveMods(payload);
    expect(getPassiveMods('poe2')).toBe(payload);
    expect(getPassiveMods('poe2', '1.0.1')).toBe(v1);
  });

  it('deduplicates concurrent loads by version and rejects a mislabelled asset without caching it', async () => {
    const { loadOfficialPassiveMods, getPassiveMods } = await import('./statMatcher.js');
    const v1 = { ...payload, treeVersion: '1_0', source: 'poe2-tree-1_0-compiled' };
    const files: string[] = [];
    let current = payload;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('manifest.json')) return Response.json({ games: {} });
      files.push(url);
      return Response.json(url.includes('1_0') ? current : payload);
    });
    expect(await loadOfficialPassiveMods('poe2', '/data', '1_0')).toBeNull();
    expect(getPassiveMods('poe2')).toBeNull();
    current = v1;
    files.length = 0;
    expect(await Promise.all([
      loadOfficialPassiveMods('poe2'),
      loadOfficialPassiveMods('poe2', '/data', '1.0'),
      loadOfficialPassiveMods('poe2', '/data', '1_0'),
    ])).toEqual([payload, v1, v1]);
    expect(await loadOfficialPassiveMods('poe2', '/data')).toEqual(payload);
    expect(await loadOfficialPassiveMods('poe2', '/data', '0_4')).toBeNull();
    expect(files.sort()).toEqual(['/data/poe2-passive-mods-1_0.json', '/data/poe2-passive-mods.json']);
  });

  it('does not change PoE 1 recovery', async () => {
    const { registerPassiveMods, getPassiveMods } = await import('./statMatcher.js');
    const poe1 = { ...payload, game: 'poe1' as const };
    registerPassiveMods(poe1);
    expect(getPassiveMods('poe1', '3_30')).toBe(poe1);
  });
});
