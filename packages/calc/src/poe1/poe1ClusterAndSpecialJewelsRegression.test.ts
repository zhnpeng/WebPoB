import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { encodeClusterNodeId, evaluateAllocatedClusterJewels } from './clusterJewelGraph.js';
import { collectAllocatedAnointNodes, evaluateRadiusAndDistanceJewels, resolveActiveSocketedJewels, scaleJewelModLines } from '../jewelAndTreeSetup.js';

const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../../../../apps/web/public/data/poe1-tree-3_30.json'), 'utf8',
)));
registerTreeData(tree);

function jewel(id: string, name: string, baseName: string, explicits: string[], implicits: string[] = []): Item {
  return { id, name, baseName, rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits, explicits };
}

const large = jewel('large', 'Large', 'Large Cluster Jewel', [
  'Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets',
  'Added Small Passive Skills grant: 12% increased Attack Damage',
  'Added Small Passive Skills have 35% increased Effect', '1 Added Passive Skill is Feed the Fury',
]);
const clusterNode = (nodeIndex: number, sizeIndex: 0 | 1 | 2 = 2, mediumSocketIndex = 0) =>
  encodeClusterNodeId({ nodeIndex, sizeIndex, largeSocketIndex: 3, mediumSocketIndex });

describe('PoE 1 cluster and special jewel regressions', () => {
  it('grants only allocated cluster nodes connected to their own socket', () => {
    const evaluate = (ids: number[]) => evaluateAllocatedClusterJewels([{ nodeId: 2491, jewel: large }], ids);
    expect(evaluate([2491]).mods).toEqual([]);
    expect(evaluate([2491, clusterNode(6)]).mods).toEqual([]);
    expect(evaluate([2491, clusterNode(0)]).entries[0]?.grantedSmallCount).toBe(1);
    expect(evaluate([2491, encodeClusterNodeId({ nodeIndex: 0, sizeIndex: 2, largeSocketIndex: 0 })]).mods).toEqual([]);
  });

  it('requires a reachable synthetic child socket and recursively validates its parent', () => {
    const medium = jewel('medium', 'Medium', 'Medium Cluster Jewel', [
      'Adds 4 Passive Skills', '1 Added Passive Skill is a Jewel Socket',
      'Added Small Passive Skills grant: +2 to Strength', '1 Added Passive Skill is Flow of Life',
    ]);
    const ordinary = jewel('ordinary', 'Ordinary', 'Crimson Jewel', ['+7 to maximum Life']);
    const build = createEmptyBuild('poe1');
    const child = clusterNode(4);
    const grandchild = clusterNode(6, 1);
    build.items = { large, medium, ordinary };
    build.tree.socketedJewels = { 2491: 'large', [child]: 'medium', [grandchild]: 'ordinary' };
    const active = (...ids: number[]) => resolveActiveSocketedJewels(build, tree, new Set(ids)).map(x => x.nodeId);
    expect(active(2491, child, grandchild)).toEqual([2491]);
    const allocated = [2491, clusterNode(0), clusterNode(2), child, clusterNode(0, 1), clusterNode(3, 1), grandchild];
    expect(active(...allocated)).toEqual([2491, child, grandchild]);
    delete build.tree.socketedJewels[2491];
    expect(active(...allocated)).toEqual([]);
  });

  it('requires both Forbidden jewels to match the character class and identity', () => {
    const build = createEmptyBuild('poe1');
    build.classId = 'Marauder';
    build.items = {
      flame: jewel('flame', 'Forbidden Flame', 'Crimson Jewel', [
        'Requires Class Witch', 'Allocates Shaper of Flames if you have the matching modifier on Forbidden Flesh',
      ]),
      flesh: jewel('flesh', 'Forbidden Flesh', 'Cobalt Jewel', [
        '需求职业：女巫', 'Allocates Shaper of Flames if you have the matching modifier on Forbidden Flame',
      ]),
    };
    build.tree.socketedJewels = { 26725: 'flame', 61834: 'flesh' };
    const active = new Set([26725, 61834]);
    const grants = () => collectAllocatedAnointNodes(build, tree, active).map(node => node.name.en);
    expect(grants()).not.toContain('Shaper of Flames');
    build.classId = 'Witch';
    expect(grants()).toContain('Shaper of Flames');
    build.items.flesh!.explicits[0] = 'Requires Class Marauder';
    expect(grants()).not.toContain('Shaper of Flames');
    build.items.flesh!.explicits[0] = 'Requires Class Witch';
    build.items.flesh!.name = 'Ordinary Jewel';
    expect(grants()).not.toContain('Shaper of Flames');
  });

  it('grants Forbidden Flame/Flesh pairs with PoB variant rawText lines and hidden Forbidden-exclusive notables on real 3.30 tree', () => {
    const build = createEmptyBuild('poe1');
    build.classId = 'Ranger';
    const variantRaw = [
      'Rarity: UNIQUE',
      'Forbidden Flame',
      'Crimson Jewel',
      'Limited to: 1',
      '{variant:1}Requires Class Duelist',
      '{variant:46}Requires Class Marauder',
      '{variant:68}Requires Class Ranger',
      '{variant:93}Requires Class Witch',
      'Requires Class Ranger',
      'Allocates Focal Point if you have the matching modifier on Forbidden Flesh',
    ].join('\n');
    build.items = {
      flame: {
        ...jewel('flame', 'Forbidden Flame', 'Crimson Jewel', [
          'Requires Class Ranger',
          'Allocates Focal Point if you have the matching modifier on Forbidden Flesh',
        ]),
        rawText: variantRaw,
      },
      flesh: {
        ...jewel('flesh', 'Forbidden Flesh', 'Cobalt Jewel', [
          'Requires Class Ranger',
          'Allocates Focal Point if you have the matching modifier on Forbidden Flame',
        ]),
        rawText: variantRaw.replace('Forbidden Flame', 'Forbidden Flesh').replace('Forbidden Flesh', 'Forbidden Flame'),
      },
    };
    build.tree.socketedJewels = { 26725: 'flame', 61834: 'flesh' };
    const active = new Set([26725, 61834]);
    expect(collectAllocatedAnointNodes(build, tree, active).map(n => n.name.en)).toContain('Focal Point');
    build.classId = 'Marauder';
    expect(collectAllocatedAnointNodes(build, tree, active).map(n => n.name.en)).not.toContain('Focal Point');

    // Hidden Forbidden-exclusive notables (e.g. Fatal Flourish exists in 3.30 tree.nodes with ascendancyId=undefined)
    build.classId = 'Duelist';
    build.items.flame = jewel('flame', 'Forbidden Flame', 'Crimson Jewel', [
      'Requires Class Duelist',
      'Allocates Fatal Flourish if you have the matching modifier on Forbidden Flesh',
    ]);
    build.items.flesh = jewel('flesh', 'Forbidden Flesh', 'Cobalt Jewel', [
      'Requires Class Duelist',
      'Allocates Fatal Flourish if you have the matching modifier on Forbidden Flame',
    ]);
    expect(collectAllocatedAnointNodes(build, tree, active).map(n => n.name.en)).toContain('Fatal Flourish');
    build.classId = 'Witch';
    expect(collectAllocatedAnointNodes(build, tree, active).map(n => n.name.en)).not.toContain('Fatal Flourish');
  });

  it('scales Split Personality corrupted implicits and socket effect exactly once', () => {
    const split = jewel('split', 'Split Personality', 'Crimson Jewel', [
      "This Jewel's Socket has 25% increased effect per Allocated Passive Skill between",
      "it and your Class' starting location", '+5 to Strength',
    ], ['1% increased Damage', 'Corrupted Blood cannot be inflicted on you']);
    const socket = 26725;
    const start = tree.classStartNodeIds.Witch!;
    const intermediates = Array.from({ length: 20 }, (_, i) => 100000 + i);
    const route = [start, ...intermediates, socket];
    const adjacency = new Map(route.map((id, i) => [id, route.slice(Math.max(0, i - 1), i).concat(route.slice(i + 1, i + 2))]));
    const withEffect = { ...tree, nodes: { ...tree.nodes, [socket]: {
      ...tree.nodes[socket]!, stats: ['20% increased Effect of Socketed Jewel'],
    } } };
    const result = evaluateRadiusAndDistanceJewels([{ nodeId: socket, jewel: split }], withEffect, new Set(route), start, adjacency);
    expect(result.details[0]?.bfsDistance).toBe(20);
    expect(result.addedStatLines[0]?.lines).toEqual(['5% increased Damage', '+26 to Strength']);
    expect(scaleJewelModLines(split, [split], 'poe1', 20).scale.globalScale).toBe(1);
  });
});
