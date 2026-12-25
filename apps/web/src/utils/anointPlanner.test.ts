import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, type CompactTreePayload } from '@webpob/data';
import { encodeBuildToPobCode, importBuildFromCode, parseItemText } from '@webpob/codec';
import type { GameId, PassiveNode } from '@webpob/core';
import {
  anointCandidates,
  anointReagents,
  applyAnointToItem,
  getCurrentAnointNotableName,
  getCurrentAnointNotableNames,
  getMaxAnointCount,
  isAnointRecipeAllowedForTree,
  isItemAnointable,
  loadAnointRecipes,
  matchesAnointSearch,
  rankAnointNotables,
  withAmuletAnoint,
  withSlotAnoint,
  type AnointRecipes,
} from './anointPlanner';
import type { CraftedCoreItem } from '@webpob/craft';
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

  it('preserves corruptedImplicits, syncs modLines with {enchant}, and patches structured rawText (P1-1)', () => {
    const source: CraftedCoreItem = {
      id: 'corrupted-amulet',
      name: 'Corrupted Amulet',
      baseName: 'Gold Amulet',
      rarity: 'RARE',
      slotType: 'Amulet',
      quality: 0,
      corrupted: true,
      corruptedImplicits: ['+10% to all Elemental Resistances'],
      implicits: ['16% increased Rarity of Items found', '{enchant}+10% to all Elemental Resistances'],
      explicits: ['+80 to maximum Life'],
      modLines: [
        { line: '16% increased Rarity of Items found', bucket: 'implicit' },
        { line: '+10% to all Elemental Resistances', bucket: 'enchant' },
        { line: '+80 to maximum Life', bucket: 'explicit' },
      ],
      rawText: [
        'Rarity: RARE',
        'Corrupted Amulet',
        'Gold Amulet',
        'Implicits: 2',
        '16% increased Rarity of Items found',
        '{enchant}+10% to all Elemental Resistances',
        '+80 to maximum Life',
        'Corrupted',
      ].join('\n'),
    };
    const anointed = applyAnointToItem(source, 'Whispers of Doom');
    expect(anointed.corruptedImplicits).toEqual(['+10% to all Elemental Resistances']);
    expect(anointed.implicits).toEqual([
      '16% increased Rarity of Items found',
      '{enchant}+10% to all Elemental Resistances',
      'Allocates Whispers of Doom',
    ]);
    expect(anointed.modLines).toEqual([
      { line: '16% increased Rarity of Items found', bucket: 'implicit' },
      { line: '+10% to all Elemental Resistances', bucket: 'enchant' },
      { line: 'Allocates Whispers of Doom', bucket: 'enchant' },
      { line: '+80 to maximum Life', bucket: 'explicit' },
    ]);
    expect(anointed.rawText).toContain('Implicits: 3');
    expect(anointed.rawText).toContain('{enchant}Allocates Whispers of Doom');

    // Replacing anoint updates rawText and modLines in lockstep without dropping corruptedImplicits
    const replaced = applyAnointToItem(anointed, 'Charisma');
    expect(replaced.corruptedImplicits).toEqual(['+10% to all Elemental Resistances']);
    expect(replaced.rawText).toContain('{enchant}Allocates Charisma');
    expect(replaced.rawText).not.toContain('Whispers of Doom');
    expect(replaced.modLines?.filter((ml) => ml.bucket === 'enchant').map((ml) => ml.line)).toEqual([
      '+10% to all Elemental Resistances',
      'Allocates Charisma',
    ]);
  });

  it('supports up to 4 multi-anoints on Stranglegasp and slot-specific replace/remove without wiping prior anoints (P1-1)', () => {
    const stranglegasp: CraftedCoreItem = {
      id: 'stranglegasp',
      name: 'Stranglegasp',
      baseName: 'Onyx Amulet',
      rarity: 'UNIQUE',
      slotType: 'Amulet',
      quality: 0,
      implicits: ['+13 to all Attributes'],
      explicits: ['Can have 3 additional Enchantment Modifiers'],
    };
    expect(getMaxAnointCount(stranglegasp)).toBe(4);
    let item = applyAnointToItem(stranglegasp, 'Charisma');
    item = applyAnointToItem(item, 'Sovereignty');
    item = applyAnointToItem(item, 'Influence');
    item = applyAnointToItem(item, 'Whispers of Doom');
    expect(getCurrentAnointNotableNames(item)).toEqual([
      'Charisma',
      'Sovereignty',
      'Influence',
      'Whispers of Doom',
    ]);
    expect(item.modLines?.filter((ml) => ml.bucket === 'enchant').map((ml) => ml.line)).toEqual([
      'Allocates Charisma',
      'Allocates Sovereignty',
      'Allocates Influence',
      'Allocates Whispers of Doom',
    ]);

    // Replace slot 1 specifically without touching slots 0, 2, 3
    item = applyAnointToItem(item, 'Champion of the Cause', { slotIndex: 1 });
    expect(getCurrentAnointNotableNames(item)).toEqual([
      'Charisma',
      'Champion of the Cause',
      'Influence',
      'Whispers of Doom',
    ]);

    // Remove slot 2 specifically without wiping the remaining 3 anoints
    item = applyAnointToItem(item, null, { slotIndex: 2 });
    expect(getCurrentAnointNotableNames(item)).toEqual([
      'Charisma',
      'Champion of the Cause',
      'Whispers of Doom',
    ]);
  });

  it('enables anointing PoE 1 Blight Uniques in Helmet/Body/Gloves/Boots slots via isItemAnointable and withSlotAnoint (P1-1)', () => {
    const blightCases = [
      { slot: 'Boots' as const, name: 'The Stampede', baseName: 'Assassin\'s Boots', explicits: ['This item can be anointed by Cassia'], max: 1 },
      { slot: 'Body Armour' as const, name: 'Sporeguard', baseName: 'Saint\'s Hauberk', explicits: ['This item can be anointed by Cassia'], max: 1 },
      { slot: 'Gloves' as const, name: 'Breathstealer', baseName: 'Hydrascale Gauntlets', explicits: ['This item can be anointed by Cassia'], max: 1 },
      { slot: 'Helmet' as const, name: 'Cowl of the Ceraunophile', baseName: 'Solaris Circlet', explicits: ['Can have a second Enchantment Modifier', 'This item can be anointed by Cassia'], max: 2 },
      { slot: 'Helmet' as const, name: 'Cowl of the Cryophile', baseName: 'Silken Hood', explicits: ['Can have a second Enchantment Modifier', 'This item can be anointed by Cassia'], max: 2 },
      { slot: 'Helmet' as const, name: 'Cowl of the Thermophile', baseName: 'Ezomyte Burgonet', explicits: ['Can have a second Enchantment Modifier', 'This item can be anointed by Cassia'], max: 2 },
      { slot: 'Boots' as const, name: 'Custom Blight Boots', baseName: 'Sorcerer Boots', explicits: ['Can have 1 additional Anointed modifier'], max: 1 },
    ];
    for (const tc of blightCases) {
      const build = createEmptyBuild('poe1');
      const item = {
        id: tc.name,
        name: tc.name,
        baseName: tc.baseName,
        rarity: 'UNIQUE' as const,
        slotType: tc.slot,
        quality: 20,
        implicits: [],
        explicits: tc.explicits,
      };
      build.items[item.id] = item;
      build.equipped[tc.slot] = item.id;
      expect(isItemAnointable(item, tc.slot, 'poe1'), tc.name).toBe(true);
      expect(isItemAnointable(item, tc.slot, 'poe2'), tc.name).toBe(false);
      expect(getMaxAnointCount(item), tc.name).toBe(tc.max);
      const updated = withSlotAnoint(build, tc.slot, 'Beef');
      expect(getCurrentAnointNotableName(updated.items[item.id])).toBe('Beef');
    }
    const ordinaryBoots = {
      id: 'ord',
      name: 'Ordinary Boots',
      baseName: 'Sorcerer Boots',
      rarity: 'RARE' as const,
      slotType: 'Boots' as const,
      quality: 20,
      implicits: [],
      explicits: ['30% increased Movement Speed'],
    };
    expect(isItemAnointable(ordinaryBoots, 'Boots', 'poe1')).toBe(false);
  });

  it('never inflates Implicits header count in structured rawText when Rune headers live above Implicits (P1-6)', () => {
    const corona: CraftedCoreItem = {
      id: 'corona-amulet',
      name: 'Crafted Corona Amulet',
      baseName: 'Corona Amulet',
      rarity: 'RARE',
      slotType: 'Amulet',
      quality: 0,
      implicits: [
        'Has 1 Augment Socket (as though it was a Helmet)',
        '+16% to Armour (Iron Rune)',
      ],
      explicits: ['+50 to maximum Life'],
      rawText: [
        'Rarity: RARE',
        'Crafted Corona Amulet',
        'Corona Amulet',
        'Sockets: S',
        'Rune: Iron Rune',
        'Implicits: 1',
        'Has 1 Augment Socket (as though it was a Helmet)',
        '+50 to maximum Life',
      ].join('\n'),
    };
    const anointed = applyAnointToItem(corona, 'Jack of all Trades');
    expect(anointed.rawText).toContain('Implicits: 2');
    expect(anointed.rawText).not.toContain('Implicits: 3');
    const reparsed = parseItemText(anointed.rawText!, 'reparsed', 'poe2')!;
    expect(reparsed.explicits).toContain('+50 to maximum Life');
    expect(reparsed.implicits.some((l) => /Allocates Jack of all Trades/i.test(l))).toBe(true);
  });
});
