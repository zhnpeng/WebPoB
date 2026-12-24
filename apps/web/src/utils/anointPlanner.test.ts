import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, type CompactTreePayload } from '@webpob/data';
import { encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import type { GameId, PassiveNode } from '@webpob/core';
import { anointCandidates, anointReagents, applyAnointToItem, getCurrentAnointNotableName, isAnointRecipeAllowedForTree, loadAnointRecipes, matchesAnointSearch, rankAnointNotables, withAmuletAnoint, type AnointRecipes } from './anointPlanner';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import { createEmptyCalcOutput } from './emptyCalcOutput';

vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function recipes(game: GameId): AnointRecipes {
  return JSON.parse(readFileSync(new URL(`../../public/data/${game}-anoint-recipes.json`, import.meta.url), 'utf8'));
}

describe('official anoint planner contract', () => {
  it('isolates all nine 1.0 recipes from colliding historical PoE 2 node IDs', () => {
    const ids = [4423, 27290, 27417, 37688, 46565, 56366, 59263, 62001, 63659];
    const build = createEmptyBuild('poe2');
    const data = recipes('poe2');
    for (const version of ['0_5', '1_0']) {
      const payload = JSON.parse(readFileSync(new URL(`../../public/data/poe2-tree-${version}.json`, import.meta.url), 'utf8')) as CompactTreePayload;
      const tree = hydrateCompactTree(payload);
      const candidates = anointCandidates(build, tree, data);
      const selected = new Set(candidates.map(node => node.id));
      for (const id of ids) {
        expect(tree.nodes[id], `${version}: ${id}`).toBeDefined();
        expect(isAnointRecipeAllowedForTree(id, tree)).toBe(version === '1_0');
        expect(selected.has(id), `${version}: ${id}`).toBe(version === '1_0');
      }
      if (version === '1_0') {
        expect(candidates).toHaveLength(962);
        for (const id of [9609, 16395, 64037]) {
          expect(selected.has(id), `1.0.1 notable ${id}`).toBe(true);
        }
        expect(tree.nodes[27417]!.name.en).toBe('Explosives Expert');
        expect(tree.nodes[9609]!.name.en).toBe("Prospero's Pact");
        expect(tree.nodes[16395]!.name.en).toBe('Harmony of Elements');
        expect(tree.nodes[64037]!.name.en).toBe('Infinite Incantation');
      }
      for (const normalized of ['0.1', 'v0.5', '0_5']) {
        expect(isAnointRecipeAllowedForTree(ids[0]!, { ...tree, version: normalized })).toBe(false);
      }
      for (const normalized of ['1.0', 'v1_0', '1_1', '2.0']) {
        expect(isAnointRecipeAllowedForTree(ids[0]!, { ...tree, version: normalized })).toBe(true);
      }
      expect(isAnointRecipeAllowedForTree(ids[0]!, { ...tree, game: 'poe1', version: '0_5' })).toBe(true);
    }
  });

  it.each([['poe1', 472], ['poe2', 982]] as const)('loads %s official recipes with complete trilingual reagent labels', async (game, count) => {
    const data = recipes(game);
    expect(Object.keys(data)).toHaveLength(count);
    for (const recipe of Object.values(data)) {
      expect(recipe).toHaveLength(3);
      for (const id of recipe) {
        const label = anointReagents[id];
        expect(label, id).toBeDefined();
        expect(label!.en).toMatch(/\s/);
        expect(label!['zh-CN']).toMatch(/[\u4e00-\u9fff]/);
        expect(label!['zh-TW']).toMatch(/[\u4e00-\u9fff]/);
        expect(label!.color).toMatch(/^#[\da-f]{6}$/i);
      }
    }
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => data }));
    vi.stubGlobal('fetch', fetcher);
    expect(await loadAnointRecipes(game)).toEqual(data);
    expect(fetcher).toHaveBeenCalledWith(`/data/${game}-anoint-recipes.json`);
  });

  it.each(['poe1', 'poe2'] as const)('replaces, clears and round-trips %s Allocates implicit without losing other mods', game => {
    const build = withAmuletAnoint(createEmptyBuild(game), 'Test Notable');
    const amulet = build.items[build.equipped.Amulet!]!;
    amulet.implicits.unshift('+20 to Strength');
    amulet.explicits.push('+100 to maximum Life');
    amulet.rawText = 'stale source';
    const changed = applyAnointToItem(amulet, 'Replacement Notable');
    expect(changed.implicits).toEqual(['+20 to Strength', 'Allocates Replacement Notable']);
    expect(changed.rawText).toBeUndefined();
    const next = { ...build, items: { ...build.items, [changed.id]: changed } };
    const imported = importBuildFromCode(encodeBuildToPobCode(next)).build;
    const restored = imported.items[imported.equipped.Amulet!]!;
    expect(getCurrentAnointNotableName(restored)).toBe('Replacement Notable');
    expect(restored.explicits).toContain('+100 to maximum Life');
    expect(applyAnointToItem(restored, null).implicits).toEqual(['+20 to Strength']);
    expect(getCurrentAnointNotableName()).toBeNull();
  });

  it('searches notable names, localized stats and reagents across all three languages', () => {
    const node = { id: 1, kind: 'notable', name: { en: 'Test', zh: '测试', zhTw: '測試' }, stats: ['+10 to Strength'], statsZh: ['+10 力量'], statsZhTw: ['+10 力量'] } as PassiveNode;
    for (const query of ['test', '测试', '測試', '力量', 'Golden Oil', '金色油']) expect(matchesAnointSearch(node, ['GoldenOil'], query), query).toBe(true);
    expect(matchesAnointSearch(node, ['GoldenOil'], 'nonexistent')).toBe(false);
    const build = createEmptyBuild('poe1');
    const tree = getTreeForGame('poe1');
    const notable = Object.values(tree.nodes).find(n => n.kind === 'notable')!;
    expect(anointCandidates(build, tree, { [notable.id]: ['GoldenOil', 'GoldenOil', 'GoldenOil'] })).toContain(notable);
    build.tree.allocatedNodeIds.push(notable.id);
    expect(anointCandidates(build, tree, { [notable.id]: ['GoldenOil', 'GoldenOil', 'GoldenOil'] })).toEqual([]);
  });

  it('ranks actual anoint replacement deltas against the current build using worker batches', async () => {
    const build = withAmuletAnoint(createEmptyBuild('poe1'), 'Old Notable');
    vi.mocked(calculateBatchInWorker).mockImplementation(async requests => Object.fromEntries(requests.map(({ key, build: candidate }) => {
      const name = getCurrentAnointNotableName(candidate.items[candidate.equipped.Amulet!]!);
      const output = createEmptyCalcOutput(candidate);
      output.offence.totalDps = name === 'Damage' ? 120 : 100;
      output.defence.effectiveHitPool = name === 'Defence' ? 1500 : 1000;
      return [key, output];
    })));
    const nodes = [{ id: 1, name: { en: 'Damage' } }, { id: 2, name: { en: 'Defence' } }] as PassiveNode[];
    expect(await rankAnointNotables(build, nodes, 'dps', 'zh-CN')).toEqual([{ nodeId: 1, dpsPct: 20, ehpPct: 0 }, { nodeId: 2, dpsPct: 0, ehpPct: 50 }]);
    expect((await rankAnointNotables(build, nodes, 'ehp', 'zh-TW'))[0]!.nodeId).toBe(2);
    expect(getCurrentAnointNotableName(build.items[build.equipped.Amulet!]!)).toBe('Old Notable');
  });
});
