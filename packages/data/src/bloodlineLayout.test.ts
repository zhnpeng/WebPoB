import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  getAvailableBloodlinesForTree,
  hydrateCompactTree,
  POE1_BLOODLINE_ASCENDANCIES,
  type CompactTreePayload,
} from './index.js';

const DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/web/public/data',
);

function loadJson<T>(filename: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8')) as T;
}

describe('PoE 1 Bloodline Secondary Ascendancy orbit layout unfolding', () => {
  it('unfolds all 16 PoE 1 3_30 Bloodline panels with zero duplicate coordinates and clear spacing', () => {
    const rawPayload = loadJson<CompactTreePayload>('poe1-tree-3_30.json');
    const tree = hydrateCompactTree(rawPayload);

    const available = getAvailableBloodlinesForTree(tree);
    expect(available).toHaveLength(POE1_BLOODLINE_ASCENDANCIES.length);
    expect(available).toHaveLength(16);

    const allNodes = Object.values(tree.nodes);
    const mainNodes = allNodes.filter((n) => !n.ascendancyId && n.x > -90000 && n.y > -90000);

    for (const def of POE1_BLOODLINE_ASCENDANCIES) {
      const blNodes = allNodes.filter(
        (n) => n.ascendancyId?.toLowerCase() === def.id && n.x > -90000 && n.y > -90000,
      );
      expect(blNodes.length, `${def.id} node count`).toBeGreaterThanOrEqual(7);

      // Zero duplicate coordinates among main tree + this Bloodline panel
      const seen = new Set<string>();
      let duplicateCount = 0;
      for (const n of [...mainNodes, ...blNodes]) {
        const key = `${Math.round(n.x * 10)}:${Math.round(n.y * 10)}`;
        if (seen.has(key)) duplicateCount++;
        else seen.add(key);
      }
      expect(duplicateCount, `${def.id} duplicate visible coords`).toBe(0);

      // Every pair of nodes within the Bloodline panel must have clear non-overlapping spacing
      let minDist = Infinity;
      for (let i = 0; i < blNodes.length; i++) {
        for (let j = i + 1; j < blNodes.length; j++) {
          const d = Math.hypot(blNodes[i]!.x - blNodes[j]!.x, blNodes[i]!.y - blNodes[j]!.y);
          if (d < minDist) minDist = d;
        }
      }
      expect(minDist, `${def.id} minimum pairwise node distance`).toBeGreaterThanOrEqual(95);
    }

    // Spot-check Aul Bloodline (bloodline_aul): previously 5 nodes stacked at (-6750, 12000)
    const aulIds = [542, 16350, 41464, 9437, 10696];
    const aulCoords = new Set(aulIds.map((id) => `${tree.nodes[id]!.x},${tree.nodes[id]!.y}`));
    expect(aulCoords.size).toBe(5);
    expect(tree.nodes[542]!.x).toBe(-6750);
    expect(tree.nodes[542]!.y).toBe(12000);
    expect(tree.nodes[16350]!.orbitRadius).toBe(162);
    expect(tree.nodes[10696]!.orbitRadius).toBe(335);
    expect(tree.groups?.[11]).toEqual({ x: -6750, y: 12000 });
    // Legacy of the King (10696) sits close to its 3 satellite choices (52349, 43376, 21785)
    for (const satId of [52349, 43376, 21785]) {
      const dist = Math.hypot(
        tree.nodes[10696]!.x - tree.nodes[satId]!.x,
        tree.nodes[10696]!.y - tree.nodes[satId]!.y,
      );
      expect(dist).toBeGreaterThan(95);
      expect(dist).toBeLessThan(160);
    }
  });

  it('unfolds historical PoE 1 3_27–3_29 Bloodline panels with zero duplicate coordinates', () => {
    for (const file of ['poe1-tree-3_27.json', 'poe1-tree-3_28.json', 'poe1-tree-3_29.json']) {
      const tree = hydrateCompactTree(loadJson<CompactTreePayload>(file));
      const blNodes = Object.values(tree.nodes).filter(
        (n) => n.ascendancyId?.toLowerCase().startsWith('bloodline_') && n.x > -90000 && n.y > -90000,
      );
      expect(blNodes.length, `${file} bloodline nodes`).toBeGreaterThan(100);
      const seen = new Set<string>();
      let dups = 0;
      for (const n of blNodes) {
        const key = `${Math.round(n.x * 10)}:${Math.round(n.y * 10)}`;
        if (seen.has(key)) dups++;
        else seen.add(key);
      }
      expect(dups, `${file} duplicate bloodline coords`).toBe(0);
    }
  });

  it('falls back to deterministic radial layout preserving multi-hop BFS topology for unknown/future collapsed bloodline panels', () => {
    const syntheticPayload: CompactTreePayload = {
      game: 'poe1',
      version: '3_31',
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 2000 },
      classStartNodeIds: { Ranger: 1 },
      groups: {},
      nodes: [
        { id: 1, en: 'Ranger', k: 'S', x: 0, y: 0, adj: [], cs: 'Ranger' },
        { id: 900001, en: 'Future Bloodline', k: 's', x: 500, y: 1500, g: 99, o: 0, r: 0, a: 0, asc: 'bloodline_future', adj: [900002, 900003] },
        { id: 900002, en: 'Branch A Small', k: 's', x: 500, y: 1500, g: 99, o: 2, r: 0, a: 0, asc: 'bloodline_future', adj: [900001, 900004] },
        { id: 900003, en: 'Branch B Small', k: 's', x: 500, y: 1500, g: 99, o: 2, r: 0, a: 0, asc: 'bloodline_future', adj: [900001, 900005] },
        { id: 900004, en: 'Branch A Notable', k: 'n', x: 500, y: 1500, g: 99, o: 3, r: 0, a: 0, asc: 'bloodline_future', adj: [900002, 900006, 900007, 900008] },
        { id: 900005, en: 'Branch B Notable', k: 'n', x: 500, y: 1500, g: 99, o: 3, r: 0, a: 0, asc: 'bloodline_future', adj: [900003] },
        { id: 900006, en: 'Satellite Option', k: 's', x: 920, y: 1500, g: 100, o: 0, r: 0, a: 0, asc: 'bloodline_future', adj: [900004] },
        { id: 900007, en: 'Branch A Leaf 1', k: 'n', x: 500, y: 1500, g: 99, o: 4, r: 0, a: 0, asc: 'bloodline_future', adj: [900004] },
        { id: 900008, en: 'Branch A Leaf 2', k: 'n', x: 500, y: 1500, g: 99, o: 4, r: 0, a: 0, asc: 'bloodline_future', adj: [900004] },
        // Disconnected 2-hop component in the same group (not adjacent to hub)
        { id: 900020, en: 'Detached Small', k: 's', x: 500, y: 1500, g: 99, o: 2, r: 0, a: 0, asc: 'bloodline_future', adj: [900021] },
        { id: 900021, en: 'Detached Notable', k: 'n', x: 500, y: 1500, g: 99, o: 3, r: 0, a: 0, asc: 'bloodline_future', adj: [900020] },
      ],
    };
    const tree = hydrateCompactTree(syntheticPayload);
    const blIds = [900001, 900002, 900003, 900004, 900005, 900006, 900007, 900008, 900020, 900021];
    const coords = new Set(blIds.map((id) => `${tree.nodes[id]!.x},${tree.nodes[id]!.y}`));
    expect(coords.size).toBe(blIds.length);
    expect(tree.groups?.[99]).toEqual({ x: 500, y: 1500 });

    // Multi-hop topological continuity: Branch A Small (o=2) -> Branch A Notable (o=3) share the
    // exact same radial ray pointing toward Satellite Option (+X, angle = pi/2, y = 1500).
    expect(tree.nodes[900002]!.angle).toBeCloseTo(Math.PI / 2, 4);
    expect(tree.nodes[900004]!.angle).toBeCloseTo(tree.nodes[900002]!.angle!, 4);
    expect(tree.nodes[900002]!.x).toBe(662);
    expect(tree.nodes[900004]!.x).toBe(835);
    expect(tree.nodes[900004]!.y).toBe(1500);

    // 3rd-hop children (Leaf 1 & Leaf 2 on orbit 4) fan symmetrically on opposite sides of Notable A
    expect(tree.nodes[900007]!.x).toBeGreaterThan(900);
    expect(tree.nodes[900008]!.x).toBeGreaterThan(900);
    expect(tree.nodes[900007]!.y).toBeLessThan(1500);
    expect(tree.nodes[900008]!.y).toBeGreaterThan(1500);

    // Branch B (2-hop) and Detached component (2-hop) each preserve parent->child radial alignment
    expect(tree.nodes[900005]!.angle).toBeCloseTo(tree.nodes[900003]!.angle!, 4);
    expect(tree.nodes[900021]!.angle).toBeCloseTo(tree.nodes[900020]!.angle!, 4);
  });
});
