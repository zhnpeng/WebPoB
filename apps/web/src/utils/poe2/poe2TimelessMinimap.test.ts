import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getJewelRadiusPx, listPoe2TimelessFinderJewels, searchPoe2TimelessJewelSeeds } from '@webpob/calc';
import type { Locale, TimelessJewelDataset } from '@webpob/core';
import { hydrateCompactTree, type CompactTreePayload } from '@webpob/data';
import { buildPoe2TimelessMinimapModel, type Poe2TimelessMinimapParams } from './poe2TimelessMinimap';

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`../../../public/data/${name}`, import.meta.url), 'utf8')) as T;
}

const tree = hydrateCompactTree(fixture<CompactTreePayload>('poe2-tree-1_0.json'));
const dataset = fixture<TimelessJewelDataset>('poe2-timeless-jewels.json');
const socketNodeId = 344;
const socket = tree.nodes[socketNodeId]!;
const candidates = dataset.poe2SolverByTree!['1_0']!.sockets[socketNodeId]!.candidates;
const selected = candidates[0]!;
const keystoneNodeId = 49363;
const allocated = new Set([socketNodeId, selected, keystoneNodeId]);
const params = {
  tree, dataset, socketNodeId, allocatedNodeIds: allocated, selectedNodeIds: new Set([selected]),
  jewelKey: 'heroicTragedy', locale: 'en',
} satisfies Poe2TimelessMinimapParams;
const search = { tree, dataset, socketNodeId, allocatedNodeIds: allocated, desiredMods: [] };

describe('PoE 2 Timeless radius model', () => {
  it('projects the real socket and both jewel constellations with stable layers and exact allocation flags', () => {
    for (const jewelKey of ['heroicTragedy', 'undyingHate'] as const) {
      const model = buildPoe2TimelessMinimapModel({ ...params, jewelKey })!;
      expect(model).toMatchObject({
        size: 320, centerX: 160, centerY: 160, radiusPx: 142, socketNodeId,
        notableCount: candidates.length, selectedNotableCount: 1, allocatedNotableCount: 1,
      });
      expect(model.nodes.find(node => node.kind === 'socket')).toMatchObject({
        nodeId: socketNodeId, x: 160, y: 160, xPct: 50, yPct: 50, allocated: true, selected: false,
      });
      expect(model.nodes.filter(node => node.kind === 'notable').map(node => node.nodeId))
        .toEqual([...candidates].sort((a, b) => a - b));
      expect([...new Set(model.nodes.map(node => node.kind))]).toEqual(['small', 'socket', 'notable', 'keystone']);
      const byId = new Map(model.nodes.map(node => [node.nodeId, node]));
      for (const { nodeId, x, y, xPct, yPct } of model.nodes) {
        const { x: worldX, y: worldY } = tree.nodes[nodeId]!;
        const scale = 142 / getJewelRadiusPx('Very Large', 'poe2', tree.version);
        expect(x).toBeCloseTo(160 + (worldX - socket.x) * scale);
        expect(y).toBeCloseTo(160 + (worldY - socket.y) * scale);
        expect(xPct).toBeCloseTo(x / 3.2);
        expect(yPct).toBeCloseTo(y / 3.2);
        expect(tree.nodes[nodeId]!.ascendancyId).toBeUndefined();
        expect(tree.nodes[nodeId]!.isQuestReward).toBeFalsy();
      }
      expect(model.edges.some(edge => edge.allocated)).toBe(true);
      expect(model.edges.some(edge => !edge.allocated)).toBe(true);
      expect(new Set(model.edges.map(edge => `${edge.fromId}:${edge.toId}`)).size).toBe(model.edges.length);
      for (const edge of model.edges) {
        expect(edge.fromId).toBeLessThan(edge.toId);
        expect(edge).toMatchObject({
          x1: byId.get(edge.fromId)!.x, x2: byId.get(edge.toId)!.x,
          y1: byId.get(edge.fromId)!.y, y2: byId.get(edge.toId)!.y,
          allocated: allocated.has(edge.fromId) && allocated.has(edge.toId),
        });
      }
    }
  });

  it('includes a solver notable even when its coordinates drift just outside the radius', () => {
    const x = socket.x + getJewelRadiusPx('Very Large', 'poe2', tree.version) + 0.000001;
    const adjusted = { ...tree, nodes: { ...tree.nodes, [selected]: { ...tree.nodes[selected]!, x, y: socket.y } } };
    expect(buildPoe2TimelessMinimapModel({ ...params, tree: adjusted })!.nodes.some(node => node.nodeId === selected)).toBe(true);
    expect(buildPoe2TimelessMinimapModel({ ...params, tree: adjusted, dataset: null })!.nodes.some(node => node.nodeId === selected)).toBe(false);
    expect(buildPoe2TimelessMinimapModel({ ...params, socketNodeId: selected })).toBeNull();
    expect(buildPoe2TimelessMinimapModel({ ...params, socketNodeId: -1 })).toBeNull();
  });

  it('shows actual Heroic Tragedy replacements, matched effects, and the selected conqueror keystone', () => {
    const conquerorInfo = listPoe2TimelessFinderJewels('en', dataset)[0]!.conquerors[0]!;
    const request = { ...search, jewelKey: 'heroicTragedy', conqueror: conquerorInfo.id, scope: 'all_in_radius', exactSeed: 1234 } as const;
    const [initial] = searchPoe2TimelessJewelSeeds(request);
    const desired = initial!.notableChanges.find(change => change.nodeId === selected)!.passiveId;
    const [match] = searchPoe2TimelessJewelSeeds({ ...request, desiredMods: [{ passiveId: desired, weight: 1 }] });
    const preview = buildPoe2TimelessMinimapModel({ ...params, conquerorInfo, match })!;
    const change = match!.notableChanges.find(row => row.nodeId === selected)!;
    expect(preview.nodes.find(node => node.nodeId === selected)).toMatchObject({
      replacementName: change.replacementName, replacementStats: change.stats, iconKey: change.icon,
      source: 'conquered', matched: true, selected: true,
    });
    expect(preview.nodes.filter(node => node.kind === 'keystone').map(node => node.nodeId)).toEqual([keystoneNodeId]);
    const keystone = { source: 'keystone', replacementName: conquerorInfo.keystoneName, replacementStats: conquerorInfo.stats, iconKey: conquerorInfo.icon };
    expect(preview.nodes.find(node => node.nodeId === keystoneNodeId)).toMatchObject(keystone);
    expect(buildPoe2TimelessMinimapModel({ ...params, conquerorInfo })!.nodes.find(node => node.nodeId === keystoneNodeId)).toMatchObject(keystone);
    expect(preview.nodes.some(node => node.source === 'tribute')).toBe(false);
  });

  it.each([
    ['en', 'Tribute', '+5 to Tribute'],
    ['zh-CN', '贡品', '+5 贡品'],
    ['zh-TW', '貢品', '+5 貢品'],
  ] as const)('shows Undying Hate Tribute and off-target desecrated art in %s', (locale: Locale, tribute, stat) => {
    const jewelKey = 'undyingHate';
    const conquerorInfo = listPoe2TimelessFinderJewels(locale, dataset)[1]!.conquerors[2]!;
    const request = {
      ...search, jewelKey, scope: 'all_in_radius', exactSeed: 7777, locale, conqueror: conquerorInfo.id,
      desecratedOverrideNames: ['Spiritkeeper'],
    } as const;
    const [initial] = searchPoe2TimelessJewelSeeds(request);
    const target = initial!.desecratedOverrideHits![0]!.targetNodeId;
    const other = candidates.find(id => id !== target)!;
    const [match] = searchPoe2TimelessJewelSeeds({ ...request, selectedNodeIds: [other] });
    const hit = match!.desecratedOverrideHits![0]!;
    expect(hit.inTargetScope).toBe(false);
    expect(match!.notableChanges.some(change => change.nodeId === target)).toBe(false);
    const preview = buildPoe2TimelessMinimapModel({ ...params, jewelKey, locale, match, conquerorInfo, selectedNodeIds: new Set([other]) })!;
    expect(preview.nodes.find(node => node.nodeId === target)).toMatchObject({
      matched: true, source: 'desecrated_override', overrideSlot: 1, selected: false,
      replacementName: hit.overrideName, replacementStats: hit.stats, iconKey: hit.icon,
    });
    expect(preview.nodes.find(node => node.source === 'tribute' && node.iconKey === 'AbyssJewelNode')).toMatchObject({
      kind: 'small', iconKey: 'AbyssJewelNode', replacementName: tribute, replacementStats: [stat],
    });
    const attributes = preview.nodes.filter(node => node.kind === 'small' && tree.nodes[node.nodeId]!.name.en === 'Attribute');
    expect(attributes.length).toBeGreaterThan(0);
    expect(attributes.every(node => node.source === 'tribute' && node.iconKey === undefined)).toBe(true);
    const attrTributeLine = locale === 'zh-TW' ? '+3 貢品' : locale === 'zh-CN' ? '+3 贡品' : '+3 to Tribute';
    expect(attributes.every(node => node.replacementStats?.includes(attrTributeLine))).toBe(true);
    expect(JSON.stringify(preview.nodes)).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
  });

  it('uses the matching Chinese name and stat data and strips PoE 2 display markup', () => {
    const node = tree.nodes[selected]!;
    const adjusted = { ...tree, nodes: { ...tree.nodes, [selected]: {
      ...node, name: { ...node.name, zh: '[Passive|核心天赋]', zhTw: '[Passive|核心天賦]' },
      statsZh: ['[Armour|护甲]提高 12%'], statsZhTw: ['增加 12% [Armour|護甲]'],
    } } };
    for (const [locale, originalName, stat] of [
      ['zh-CN', '核心天赋', '护甲提高 12%'], ['zh-TW', '核心天賦', '增加 12% 護甲'],
    ] as const) {
      const model = buildPoe2TimelessMinimapModel({ ...params, tree: adjusted, locale })!;
      expect(model.nodes.find(node => node.nodeId === selected)).toMatchObject({ originalName, originalStats: [stat] });
    }
  });
});
