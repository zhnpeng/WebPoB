import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TimelessJewelDataset } from '@webpob/core';
import type { CompactTreePayload } from './treeLoader.js';

function readData<T>(file: string): T {
  return JSON.parse(readFileSync(new URL('../../../apps/web/public/data/' + file, import.meta.url), 'utf8')) as T;
}

const dataset = readData<TimelessJewelDataset & {
  legionPassives: Record<string, { id: string }>;
}>('poe2-timeless-jewels.json');
const tree = readData<CompactTreePayload>('poe2-tree-1_0.json');
const solver = dataset.poe2SolverByTree?.['1_0'];

describe('PoE 2 Timeless Jewel solver data for tree 1_0', () => {
  it('includes solver metadata for 1_0', () => {
    expect(solver).toBeDefined();
  });

  it.each([
    ['6', 37, 21250, 'kalguur_notable'],
    ['7', 29, 2900, 'abyss_notable_'],
  ] as const)('has the complete weighted pool %s', (jewel, size, totalWeight, prefix) => {
    const pool = solver!.pools[jewel];
    const legionIds = new Set(Object.values(dataset.legionPassives).map(passive => passive.id));
    const ids = new Set(pool.map(entry => entry.id));
    expect(pool).toHaveLength(size);
    expect(ids.size).toBe(size);
    expect(pool.reduce((sum, entry) => sum + entry.weight, 0)).toBe(totalWeight);
    for (const { id, weight } of pool) {
      expect(id.startsWith(prefix), id).toBe(true);
      expect(legionIds.has(id), id).toBe(true);
      expect(Number.isInteger(weight) && weight > 0, id).toBe(true);
    }
    if (jewel === '7') expect(ids.has('abyss_notable_22')).toBe(false);
  });

  it('has 25 unique desecrated overrides with clean trilingual names and stats', () => {
    const overrides = solver!.desecratedOverrides;
    expect(overrides).toHaveLength(25);
    expect(new Set(overrides.map(entry => entry.id)).size).toBe(overrides.length);
    expect(new Set(overrides.map(entry => entry.hash)).size).toBe(overrides.length);
    for (const { id, hash, dn, dnZh, dnZhTw, sd, sdZh, sdZhTw } of overrides) {
      expect(id).toMatch(/^AbyssJewelHistoricOverrideNotable_T_T_\d+$/);
      expect(Number.isInteger(hash) && hash >= 1 && hash <= 65535, id).toBe(true);
      expect(dnZh, id).toMatch(/\p{Script=Han}/u);
      expect(dnZhTw, id).toMatch(/\p{Script=Han}/u);
      expect(sd.length, id).toBeGreaterThan(0);
      expect(sdZh, id).toHaveLength(sd.length);
      expect(sdZhTw, id).toHaveLength(sd.length);
      for (const text of [dn, dnZh, dnZhTw, ...sd, ...sdZh, ...sdZhTw]) {
        expect(text.trim(), id).not.toBe('');
        expect(text, id).not.toMatch(/[\[\]|{}]/);
      }
    }
  });

  it('references only jewel sockets and conquerable notables in the passive tree', () => {
    const nodes = new Map(tree.nodes.map(node => [node.id, node]));
    const sockets = Object.entries(solver!.sockets);
    expect(sockets).toHaveLength(60);
    expect(new Set(sockets.map(([, { slot }]) => slot)).size).toBe(sockets.length);
    for (const [id, { slot, hashBase, candidates }] of sockets) {
      expect(String(Number(id)), id).toBe(id);
      expect(nodes.get(Number(id))?.k, id).toBe('J');
      expect(Number.isInteger(slot) && slot >= 0 && slot <= 67, id).toBe(true);
      expect(Number.isInteger(hashBase) && hashBase >= 0 && hashBase <= 0xffff_ffff, id).toBe(true);
      expect(candidates.length, id).toBeGreaterThan(0);
      for (const candidate of candidates) {
        const node = nodes.get(candidate);
        const label = id + ' candidate ' + candidate;
        expect(node?.k, label).toBe('n');
        expect(node?.asc, label).toBeUndefined();
        expect(node?.st ?? [], label).not.toContain('Sinister Jewel Socket');
        expect(candidate, label).not.toBe(11184);
      }
    }
  });
});
