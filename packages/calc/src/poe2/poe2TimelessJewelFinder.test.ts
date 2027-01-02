import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PassiveNode, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import { getTreeForGame } from '@webpob/data';
import { registerOracleData } from '../oracleTestFixtures.js';
import { getJewelRadiusPx } from '../jewelAndTreeSetup.js';
import { isHistoricTimelessJewel, parseTimelessJewel } from '../timelessTreeRuntime.js';
import {
  buildPoe2TimelessJewelItemText,
  buildPoe2TimelessTradeBatches,
  buildPoe2TimelessTradeQueryJson,
  estimatePoe2SocketTribute,
  estimatePoe2TradeQueryComplexity,
  getPopularPoe2TimelessModPresets,
  hasPoe2TimelessSolverSupport,
  listPoe2DesecratedOverrideOptions,
  listPoe2SearchableTimelessMods,
  listPoe2TimelessFinderJewels,
  listPoe2TimelessJewelSockets,
  listPoe2TimelessModRawStats,
  MAX_POE2_TRADE_QUERY_COMPLEXITY,
  POE2_TENCENT_TRADE_URL_MAX_LEN,
  POE2_TIMELESS_TRADE_STAT_IDS,
  searchPoe2TimelessJewelSeeds,
} from './poe2TimelessJewelFinder.js';
import { extractPoe2DesecratedOverrideNames, solvePoe2TimelessSocket } from './poe2TimelessSolver.js';

const dataset: TimelessJewelDataset = JSON.parse(
  readFileSync(new URL('../../../../apps/web/public/data/poe2-timeless-jewels.json', import.meta.url), 'utf8'),
);

let poe2Tree: PassiveTreeData;

beforeAll(() => {
  registerOracleData();
  poe2Tree = getTreeForGame('poe2', '1_0');
});

describe('PoE 2 Timeless Jewel Finder Engine & Trade2 Contract', () => {
  it.each(['intl', 'tencent'] as const)('paginates %s Trade2 queries without losing any seeds', realm => {
    const seeds = Array.from({ length: 83 }, (_, index) => 10000 + index);
    const { batches, totalSeeds } = buildPoe2TimelessTradeBatches({
      jewelKey: 'undyingHate', seeds: [...seeds, seeds[5]!, seeds[0]!], realm, league: 'standard',
    });
    expect(totalSeeds).toBe(seeds.length);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flatMap(batch => batch.seeds)).toEqual(seeds);
    for (const [index, batch] of batches.entries()) {
      expect(batch).toMatchObject({ index, total: batches.length });
      expect(batch.tradeUrl).toBe(`${batch.tradeBaseUrl}?q=${encodeURIComponent(batch.queryJson)}`);
      const parsedQuery = JSON.parse(batch.queryJson).query;
      const filters: { value: { min: number; max: number } }[] = parsedQuery.stats[0].filters;
      expect(filters).toHaveLength(batch.seeds.length * 5);
      expect(filters.length).toBeLessThanOrEqual(43);
      expect(estimatePoe2TradeQueryComplexity(parsedQuery)).toBeLessThanOrEqual(MAX_POE2_TRADE_QUERY_COMPLEXITY);
      expect([...new Set(filters.map(filter => filter.value.min))]).toEqual(batch.seeds);
      if (realm === 'tencent') {
        expect(batch.tradeUrl.length).toBeLessThanOrEqual(POE2_TENCENT_TRADE_URL_MAX_LEN);
      }
    }

    // Verify exact 80-seed Undying Hate international batching starting at 12345 with conqueror 'any'
    const eightySeeds = Array.from({ length: 80 }, (_, index) => 12345 + index);
    const intlSingle = buildPoe2TimelessTradeQueryJson({
      jewelKey: 'undyingHate',
      seeds: eightySeeds,
      conqueror: 'any',
      realm: 'intl',
    });
    const intlSingleQuery = JSON.parse(intlSingle.queryJson).query;
    expect(intlSingle.includedSeedCount).toBe(8);
    expect(intlSingle.truncated).toBe(true);
    expect(intlSingleQuery.stats[0].filters).toHaveLength(40);
    expect(estimatePoe2TradeQueryComplexity(intlSingleQuery)).toBe(235);

    const intl80 = buildPoe2TimelessTradeBatches({
      jewelKey: 'undyingHate',
      seeds: eightySeeds,
      conqueror: 'any',
      realm: 'intl',
    });
    expect(intl80.totalSeeds).toBe(80);
    expect(intl80.batches).toHaveLength(10);
    expect(intl80.batches.flatMap(b => b.seeds)).toEqual(eightySeeds);
    for (const b of intl80.batches) {
      const q = JSON.parse(b.queryJson).query;
      expect(b.seeds).toHaveLength(8);
      expect(q.stats[0].filters).toHaveLength(40);
      expect(estimatePoe2TradeQueryComplexity(q)).toBe(235);
    }
  });

  it('handles empty Trade2 batches and validates seeds even beyond the first batch', () => {
    expect(buildPoe2TimelessTradeBatches({ jewelKey: 'heroicTragedy', seeds: [] })).toEqual({ batches: [], totalSeeds: 0 });
    expect(() => buildPoe2TimelessTradeBatches({
      jewelKey: 'heroicTragedy', seeds: [...Array.from({ length: 181 }, (_, index) => index + 100), 8001],
    })).toThrow(RangeError);
  });

  it('estimates Tribute from allocated regular and attribute smalls inside the radius', () => {
    const small: PassiveNode = { id: 2, kind: 'small', x: 0, y: 0, name: { en: 'Life', zh: '生命' }, stats: [], adjacent: [] };
    const radius = getJewelRadiusPx('Very Large', 'poe2', '1_0');
    const tree: PassiveTreeData = { ...poe2Tree, nodes: {
      1: { ...small, id: 1, kind: 'jewel' },
      2: { ...small, x: radius },
      3: { ...small, id: 3, name: { en: 'Attribute', zh: '属性' } },
      4: { ...small, id: 4, stats: ['+5 to [Strength]'] },
      5: { ...small, id: 5, ascendancyId: 'Ritualist' },
      6: { ...small, id: 6, isQuestReward: true },
      7: { ...small, id: 7, x: radius + 1 },
      8: { ...small, id: 8, kind: 'notable' },
      9: { ...small, id: 9, name: { en: 'All Attributes', zh: '全属性' }, stats: ['+5 to all Attributes'] },
    } };
    expect(estimatePoe2SocketTribute(tree, 1, [2, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(16);
    expect(estimatePoe2SocketTribute(tree, 1, new Set([5, 7]))).toBe(40);
    expect(estimatePoe2SocketTribute(tree, 2, [2])).toBe(0);
    expect(estimatePoe2SocketTribute(tree, 0, [2])).toBe(0);
  });

  it('returns every pool ID and strips markup from raw English stat lines', () => {
    const legionPassives = dataset.legionPassives as Record<string, { id: string; dn: string; sd: string[] }>;
    const key = Object.keys(legionPassives).find(key => legionPassives[key]?.id === 'kalguur_notable35')!;
    const withMarkup = { ...dataset, legionPassives: { ...legionPassives, [key]: {
      ...legionPassives[key], sd: ['40% increased maximum [EnergyShield|Energy Shield]', '+10% to [Lightning Resistance]'],
    } } };
    const heroic = listPoe2TimelessModRawStats('heroicTragedy', '0_5', withMarkup);
    expect(heroic).toHaveLength(37);
    expect(heroic.find(entry => entry.id === 'kalguur_notable35')).toEqual({
      id: 'kalguur_notable35', nameEn: 'Natural Energies',
      rawStatsEn: ['40% increased maximum Energy Shield', '+10% to Lightning Resistance'],
    });
    expect(listPoe2TimelessModRawStats('undyingHate', undefined, dataset)).toHaveLength(29);
  });

  it('lists both PoE 2 Timeless Jewels with official trilingual conquerors, keystones, stats and Trade2 stat IDs', () => {
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const jewels = listPoe2TimelessFinderJewels(locale, dataset);
      expect(jewels.map(j => j.id)).toEqual(['heroicTragedy', 'undyingHate']);
      const ht = jewels[0]!;
      const uh = jewels[1]!;
      expect(ht.minSeed).toBe(100);
      expect(ht.maxSeed).toBe(8000);
      expect(ht.conquerors.map(c => c.id)).toEqual(['Vorana', 'Medved', 'Olroth']);
      expect(uh.minSeed).toBe(79);
      expect(uh.maxSeed).toBe(30977);
      expect(uh.conquerors.map(c => c.id)).toEqual(['Amanamu', 'Kulemak', 'Kurgal', 'Tecrod', 'Ulaman']);

      for (const c of [...ht.conquerors, ...uh.conquerors]) {
        expect(c.tradeStatId).toBe(POE2_TIMELESS_TRADE_STAT_IDS[c.id]);
        expect(c.stats.length).toBeGreaterThan(0);
        if (locale !== 'en') {
          expect(c.keystoneName).toMatch(/[\u3400-\u9fff]/);
          for (const line of c.stats) {
            expect(line).not.toMatch(/[A-Za-z]{3,}/);
          }
        }
      }
    }
  });

  it.each([
    ['zh-CN', '梅德维德', '特克罗'],
    ['zh-TW', '梅德韋德', '特克羅德'],
  ] as const)('lists Medved and Tecrod using the %s conqueror labels', (locale, medved, tecrod) => {
    const conquerors = listPoe2TimelessFinderJewels(locale, dataset).flatMap(jewel => jewel.conquerors);
    expect(conquerors.find(conqueror => conqueror.id === 'Medved')?.name).toBe(medved);
    expect(conquerors.find(conqueror => conqueror.id === 'Tecrod')?.name).toBe(tecrod);
  });

  it('lists all 37 Heroic Tragedy notables, 29 Undying Hate notables, 6 presets each, and 25 desecrated overrides in 3 locales', () => {
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const htMods = listPoe2SearchableTimelessMods('heroicTragedy', locale, '1_0', dataset);
      const uhMods = listPoe2SearchableTimelessMods('undyingHate', locale, '1_0', dataset);
      expect(htMods).toHaveLength(37);
      expect(uhMods).toHaveLength(29);

      expect(getPopularPoe2TimelessModPresets('heroicTragedy', locale, '1_0', dataset)).toHaveLength(6);
      expect(getPopularPoe2TimelessModPresets('undyingHate', locale, '1_0', dataset)).toHaveLength(6);

      const overrides = listPoe2DesecratedOverrideOptions(locale, '1_0', dataset);
      expect(overrides).toHaveLength(25);

      if (locale !== 'en') {
        for (const mod of [...htMods, ...uhMods]) {
          expect(mod.displayName).toMatch(/[\u3400-\u9fff]/);
          for (const line of mod.statLines) {
            expect(line).not.toMatch(/[A-Za-z]{3,}/);
          }
        }
        for (const ov of overrides) {
          expect(ov.displayName).toMatch(/[\u3400-\u9fff]/);
          for (const line of ov.statLines) {
            expect(line).not.toMatch(/[A-Za-z]{3,}/);
          }
        }
      }
    }
  });

  it('discovers all 60 conquerable sockets on PoE 2 1_0 and degrades gracefully on historical 0_5 and PoE 1 trees', () => {
    expect(hasPoe2TimelessSolverSupport('1_0', dataset)).toBe(true);
    expect(hasPoe2TimelessSolverSupport('0_5', dataset)).toBe(false);

    const sockets = listPoe2TimelessJewelSockets(poe2Tree, new Set([344]), undefined, 'zh-CN', dataset);
    expect(sockets).toHaveLength(60);
    expect(sockets[0]!.nodeId).toBe(344);
    expect(sockets[0]!.allocated).toBe(true);

    const legacyTree: PassiveTreeData = { ...poe2Tree, version: '0_5' };
    expect(listPoe2TimelessJewelSockets(legacyTree, new Set([344]), undefined, 'en', dataset)).toEqual([]);
    expect(
      searchPoe2TimelessJewelSeeds({
        tree: legacyTree,
        allocatedNodeIds: new Set([344]),
        socketNodeId: 344,
        jewelKey: 'heroicTragedy',
        scope: 'all_in_radius',
        desiredMods: [{ passiveId: 'kalguur_notable1', weight: 1 }],
        dataset,
      }),
    ).toEqual([]);

    const poe1Tree: PassiveTreeData = { ...poe2Tree, game: 'poe1' };
    expect(listPoe2TimelessJewelSockets(poe1Tree, new Set([344]), undefined, 'en', dataset)).toEqual([]);
  });

  it('matches solvePoe2TimelessSocket bit-for-bit for Heroic Tragedy and Undying Hate across exact and full-scan paths', () => {
    const sockets = listPoe2TimelessJewelSockets(poe2Tree, new Set(), undefined, 'en', dataset);
    const socketIds = [sockets[0]!.nodeId, sockets[15]!.nodeId, sockets[59]!.nodeId];

    // Verify exactSeed direct path matches solvePoe2TimelessSocket 100% for Heroic Tragedy & Undying Hate
    const htSeeds = [100, 1234, 4242, 8000];
    for (const socketNodeId of socketIds) {
      for (const seed of htSeeds) {
        const ref = solvePoe2TimelessSocket({
          jewelType: 'Heroic Tragedy',
          seed,
          socketNodeId,
          treeVersion: '1_0',
          dataset,
        })!;
        const [found] = searchPoe2TimelessJewelSeeds({
          tree: poe2Tree,
          allocatedNodeIds: new Set(),
          socketNodeId,
          jewelKey: 'heroicTragedy',
          conqueror: 'Vorana',
          scope: 'all_in_radius',
          desiredMods: [],
          exactSeed: seed,
          locale: 'en',
          dataset,
        });
        expect(found).toBeDefined();
        const foundMap = new Map(found!.notableChanges.map(c => [c.nodeId, c.passiveId]));
        for (const [nodeId, notable] of ref.notables) {
          expect(foundMap.get(nodeId)).toBe(notable.id);
        }
      }
    }

    // Verify Undying Hate with 0, 1, and 2 desecrated overrides matches solvePoe2TimelessSocket 100%
    const uhSeeds = [79, 7777, 15432, 30977];
    const overrideCases: string[][] = [[], ['Spiritkeeper'], ['Spiritkeeper', 'Kingslayer']];
    for (const socketNodeId of socketIds.slice(0, 2)) {
      for (const seed of uhSeeds) {
        for (const overrides of overrideCases) {
          const ref = solvePoe2TimelessSocket({
            jewelType: 'Undying Hate',
            seed,
            socketNodeId,
            treeVersion: '1_0',
            desecratedOverrideNames: overrides,
            dataset,
          })!;
          const [found] = searchPoe2TimelessJewelSeeds({
            tree: poe2Tree,
            allocatedNodeIds: new Set(),
            socketNodeId,
            jewelKey: 'undyingHate',
            conqueror: 'Amanamu',
            scope: 'all_in_radius',
            desiredMods: [],
            desecratedOverrideNames: overrides,
            exactSeed: seed,
            locale: 'en',
            dataset,
          });
          expect(found).toBeDefined();
          const foundMap = new Map(found!.notableChanges.map(c => [c.nodeId, { id: c.passiveId, source: c.source, slot: c.overrideSlot }]));
          for (const [nodeId, notable] of ref.notables) {
            expect(foundMap.get(nodeId)).toEqual({
              id: notable.id,
              source: notable.source,
              slot: notable.overrideSlot,
            });
          }
          expect(found!.desecratedOverrideHits?.map(h => h.targetNodeId) ?? []).toEqual(
            ref.desecratedOverrides.map(o => o.targetNodeId),
          );
        }
      }
    }
  });

  it('scans all 7,901 Heroic Tragedy seeds and all 30,899 Undying Hate seeds accurately and fast', () => {
    const socket = listPoe2TimelessJewelSockets(poe2Tree, new Set(), undefined, 'en', dataset)[0]!;
    const t0 = performance.now();
    const htMatches = searchPoe2TimelessJewelSeeds({
      tree: poe2Tree,
      allocatedNodeIds: new Set(socket.candidateNodeIds.slice(0, 6)),
      socketNodeId: socket.nodeId,
      jewelKey: 'heroicTragedy',
      conqueror: 'Vorana',
      scope: 'all_in_radius',
      desiredMods: [{ passiveId: 'kalguur_notable35', weight: 2, minCount: 2 }],
      limit: 10,
      locale: 'zh-CN',
      dataset,
    });
    const htMs = performance.now() - t0;
    expect(htMatches.length).toBeGreaterThan(0);
    expect(htMs).toBeLessThan(2000);

    // Cross-check every returned Heroic Tragedy winner against solvePoe2TimelessSocket
    for (const match of htMatches) {
      const ref = solvePoe2TimelessSocket({
        jewelType: 'Heroic Tragedy',
        seed: match.seed,
        socketNodeId: socket.nodeId,
        treeVersion: '1_0',
        dataset,
      })!;
      const refCount = [...ref.notables.values()].filter(n => n.id === 'kalguur_notable35').length;
      expect(match.matchedCounts['kalguur_notable35']).toBe(refCount);
      expect(refCount).toBeGreaterThanOrEqual(2);
      expect(match.totalScore).toBe(refCount * 2);
    }

    const t1 = performance.now();
    const uhMatches = searchPoe2TimelessJewelSeeds({
      tree: poe2Tree,
      allocatedNodeIds: new Set(socket.candidateNodeIds.slice(0, 6)),
      socketNodeId: socket.nodeId,
      jewelKey: 'undyingHate',
      conqueror: 'Amanamu',
      scope: 'all_in_radius',
      desiredMods: [{ passiveId: 'abyss_notable_7', weight: 1, minCount: 2 }],
      limit: 10,
      locale: 'en',
      dataset,
    });
    const uhMs = performance.now() - t1;
    expect(uhMatches.length).toBeGreaterThan(0);
    expect(uhMs).toBeLessThan(4000);

    for (const match of uhMatches) {
      const ref = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate',
        seed: match.seed,
        socketNodeId: socket.nodeId,
        treeVersion: '1_0',
        dataset,
      })!;
      const refCount = [...ref.notables.values()].filter(n => n.id === 'abyss_notable_7').length;
      expect(match.matchedCounts['abyss_notable_7']).toBe(refCount);
      expect(refCount).toBeGreaterThanOrEqual(2);
    }
  });

  it('excludes replaced notables from conquered counts and enforces requireDesecratedOverrideOnTarget', () => {
    const socket = listPoe2TimelessJewelSockets(poe2Tree, new Set(), undefined, 'en', dataset)[0]!;
    const targetSubset = socket.candidateNodeIds.slice(0, 4);

    // Search purely for seeds where both desecrated overrides land inside targetSubset
    const overrideOnly = searchPoe2TimelessJewelSeeds({
      tree: poe2Tree,
      allocatedNodeIds: new Set(targetSubset),
      socketNodeId: socket.nodeId,
      jewelKey: 'undyingHate',
      conqueror: 'Tecrod',
      scope: 'allocated',
      selectedNodeIds: targetSubset,
      desiredMods: [],
      desecratedOverrideNames: ['守魂者', '弑君者'], // zh-CN override names
      requireDesecratedOverrideOnTarget: true,
      limit: 10,
      locale: 'zh-CN',
      dataset,
    });
    expect(overrideOnly.length).toBeGreaterThan(0);
    const targetSet = new Set(targetSubset);
    for (const match of overrideOnly) {
      expect(match.desecratedOverrideHits).toHaveLength(2);
      for (const hit of match.desecratedOverrideHits!) {
        expect(targetSet.has(hit.targetNodeId)).toBe(true);
        expect(hit.inTargetScope).toBe(true);
      }
      // Verify against solvePoe2TimelessSocket that replaced nodes no longer count as original conquered notables
      const ref = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate',
        seed: match.seed,
        socketNodeId: socket.nodeId,
        treeVersion: '1_0',
        desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
        dataset,
      })!;
      for (const nodeId of targetSubset) {
        const expected = ref.notables.get(nodeId)!;
        const actual = match.notableChanges.find(c => c.nodeId === nodeId)!;
        expect(actual.passiveId).toBe(expected.id);
        expect(actual.source).toBe(expected.source);
      }
    }
  });

  it('builds valid PoB2 item text that round-trips through parseItemText and parseTimelessJewel', () => {
    const htText = buildPoe2TimelessJewelItemText({
      jewelKey: 'heroicTragedy',
      seed: 2025,
      conqueror: 'Olroth',
      desecratedOverrideNames: ['Kingslayer'],
      desecratedPassiveGrants: ['{desecrated}Conquered Small Passive Skills also grant 4% increased Armour'],
      dataset,
    });
    expect(htText).not.toContain('{desecrated}');
    expect(htText).not.toContain('Kingslayer');
    expect(htText).not.toContain('also grant');
    const htItem = parseItemText(htText, 'ht-1', 'poe2');
    expect(htItem).not.toBeNull();
    expect(isHistoricTimelessJewel(htItem!, 'poe2')).toBe(true);
    const htParsed = parseTimelessJewel(htItem!, 'poe2');
    expect(htParsed?.jewelType).toBe('Heroic Tragedy');
    expect(htParsed?.conqueror).toBe('Olroth');
    expect(htParsed?.seed).toBe(2025);
    expect(htParsed?.radiusLabel).toBe('Very Large');

    const uhText = buildPoe2TimelessJewelItemText({
      jewelKey: 'undyingHate',
      seed: 12345,
      conqueror: 'Kurgal',
      desecratedOverrideNames: ['守魂者', '弑君者', '守魂者'],
      dataset,
    });
    const uhItem = parseItemText(uhText, 'uh-1', 'poe2');
    expect(uhItem).not.toBeNull();
    expect(isHistoricTimelessJewel(uhItem!, 'poe2')).toBe(true);
    const uhParsed = parseTimelessJewel(uhItem!, 'poe2');
    expect(uhParsed?.jewelType).toBe('Undying Hate');
    expect(uhParsed?.conqueror).toBe('Kurgal');
    expect(uhParsed?.seed).toBe(12345);
    expect(extractPoe2DesecratedOverrideNames(uhItem!)).toEqual(['Spiritkeeper', 'Kingslayer']);
  });

  it('adds each Undying Hate passive grant once with a desecrated tag', () => {
    const tribute = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const text = buildPoe2TimelessJewelItemText({
      jewelKey: 'undyingHate', seed: 12345, conqueror: 'Tecrod', dataset,
      desecratedOverrideNames: ['Kingslayer'],
      desecratedPassiveGrants: [`  ${tribute}\r\n `, '', '  {desecrated} ', ` {desecrated}{Desecrated} ${armour} `],
    });
    expect(text.split('\n').filter(line => line.startsWith('{desecrated}'))).toEqual([
      '{desecrated}One Conquered Notable Passive Skill becomes Kingslayer',
      `{desecrated}${tribute}`,
      `{desecrated}${armour}`,
    ]);
    const item = parseItemText(text, 'uh-grants', 'poe2')!;
    expect(parseTimelessJewel(item, 'poe2')?.conqueror).toBe('Tecrod');
    expect(item.modLines?.filter(line => line.desecrated).map(line => line.line)).toEqual([
      'One Conquered Notable Passive Skill becomes Kingslayer', tribute, armour,
    ]);
  });

  it('deduplicates Undying Hate grants by body and provenance while preserving distinct rolls', () => {
    const tribute = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const lowerTribute = tribute.replace('+5', '+4');
    const strength = tribute.replace('+5 to Tribute', '+8 to Strength');
    const intelligence = 'Conquered Notable Passive Skills also grant +13 to Intelligence';
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const text = buildPoe2TimelessJewelItemText({
      jewelKey: 'undyingHate', seed: 12345, conqueror: 'Tecrod', dataset,
      desecratedPassiveGrants: [
        `{desecrated}${tribute}\r\n{desecrated}${tribute}`,
        ` {variant:2}{group:1}${tribute.toLowerCase().replace('also grant', 'also   grant')} `,
        lowerTribute,
        strength,
        `{version:1}{base:2}{disabled}${intelligence}{DESECRATED}{desecrated}`,
        `{unscalable}{desecrated}${armour}`,
        `{desecrated}${armour}{UNSCALABLE}{unscalable}`,
        armour,
        `{crafted}{range:0.5}{desecrated}${armour}{CRAFTED}`,
        `{range:0.5}{crafted}${armour}`,
      ],
    });
    expect(text.split('\n').filter(line => line.startsWith('{'))).toEqual([
      `{desecrated}${tribute}`,
      `{desecrated}${lowerTribute}`,
      `{desecrated}${strength}`,
      `{desecrated}${intelligence}`,
      `{unscalable}{desecrated}${armour}`,
      `{desecrated}${armour}`,
      `{crafted}{range:0.5}{desecrated}${armour}`,
    ]);
    expect(text).not.toMatch(/\{(?:variant|group|version|base):|\{disabled\}/i);
    const item = parseItemText(text, 'uh-tagged-grants', 'poe2')!;
    expect(item.modLines).toContainEqual({ line: armour, bucket: 'explicit', desecrated: true, unscalable: true });
  });

  it('builds verified International & Tencent CN Trade2 URLs with exact stat IDs and 4,600-char URL safety cap', () => {
    const intl = buildPoe2TimelessTradeQueryJson({
      jewelKey: 'heroicTragedy',
      seeds: [1234, 5678],
      conqueror: 'Vorana',
      realm: 'intl',
      league: 'current',
    });
    expect(intl.tradeBaseUrl).toBe('https://www.pathofexile.com/trade2/search/poe2');
    expect(intl.includedSeedCount).toBe(2);
    expect(intl.truncated).toBe(false);
    const intlParsed = JSON.parse(intl.queryJson);
    expect(intlParsed.query.name).toBe('Heroic Tragedy');
    expect(intlParsed.query.type).toBe('Timeless Jewel');
    expect(intlParsed.query.status.option).toBe('any');
    expect(intlParsed.query.stats[0].filters).toEqual([
      { id: 'explicit.stat_3418580811|21', value: { min: 1234, max: 1234 }, disabled: false },
      { id: 'explicit.stat_3418580811|21', value: { min: 5678, max: 5678 }, disabled: false },
    ]);

    const tencent = buildPoe2TimelessTradeQueryJson({
      jewelKey: 'undyingHate',
      seeds: [79, 30977],
      conqueror: 'any',
      realm: 'tencent',
      league: 'standard',
    });
    expect(tencent.tradeBaseUrl).toBe('https://poe.game.qq.com/trade2/search/poe2/%E6%B0%B8%E4%B9%85');
    expect(tencent.includedSeedCount).toBe(2);
    const cnParsed = JSON.parse(tencent.queryJson);
    expect(cnParsed.query.name).toBe('不朽之恨');
    expect(cnParsed.query.type).toBe('永恒珠宝');
    expect(cnParsed.query.status.option).toBe('securable');
    expect(cnParsed.query.stats[0].filters).toHaveLength(10); // 2 seeds * 5 conquerors
    expect(cnParsed.query.stats[0].filters.map((f: { id: string }) => f.id).slice(0, 5)).toEqual([
      'explicit.stat_3418580811|24',
      'explicit.stat_3418580811|25',
      'explicit.stat_3418580811|26',
      'explicit.stat_3418580811|27',
      'explicit.stat_3418580811|28',
    ]);

    // Verify Tencent CN URL budget packing when many seeds + 'any' conqueror are passed
    const manySeeds = Array.from({ length: 60 }, (_, i) => 100 + i);
    const packed = buildPoe2TimelessTradeQueryJson({
      jewelKey: 'undyingHate',
      seeds: manySeeds,
      conqueror: 'any',
      realm: 'tencent',
      league: 'current',
    });
    expect(packed.tradeUrl.length).toBeLessThanOrEqual(POE2_TENCENT_TRADE_URL_MAX_LEN);
    expect(packed.includedSeedCount).toBeGreaterThanOrEqual(1);
    expect(packed.includedSeedCount).toBeLessThan(manySeeds.length);
    expect(packed.truncated).toBe(true);

    // Tencent CN always enforces `securable` even if caller passes `any` or `online`
    const tencentForced = buildPoe2TimelessTradeQueryJson({
      jewelKey: 'heroicTragedy',
      seeds: [1234],
      conqueror: 'Vorana',
      realm: 'tencent',
      status: 'any',
    });
    expect(JSON.parse(tencentForced.queryJson).query.status.option).toBe('securable');

    // Out-of-range seeds throw RangeError
    expect(() =>
      buildPoe2TimelessTradeQueryJson({ jewelKey: 'heroicTragedy', seeds: [99] }),
    ).toThrow(RangeError);
    expect(() =>
      buildPoe2TimelessTradeQueryJson({ jewelKey: 'undyingHate', seeds: [30978] }),
    ).toThrow(RangeError);
  });

  it('produces identical decimal scores and threshold acceptance on exact-seed and full-scan paths', () => {
    const desired = [
      { passiveId: 'kalguur_notable5', weight: 0.1, minCount: 1 },
      { passiveId: 'kalguur_notable17', weight: 0.2, minCount: 1 },
      { passiveId: 'kalguur_notable15', weight: 0.7, minCount: 1 },
    ];
    const common = {
      tree: poe2Tree,
      allocatedNodeIds: new Set([7128, 7777, 9009]),
      socketNodeId: 344,
      jewelKey: 'heroicTragedy' as const,
      conqueror: 'Vorana',
      scope: 'allocated' as const,
      selectedNodeIds: [7128, 7777, 9009],
      desiredMods: desired,
      minTotalWeight: 1,
      limit: 50,
      locale: 'en' as const,
      dataset,
    };
    const exactMatches = searchPoe2TimelessJewelSeeds({ ...common, exactSeed: 100 });
    const fullMatches = searchPoe2TimelessJewelSeeds(common);
    expect(exactMatches).toHaveLength(1);
    expect(exactMatches[0]!.totalScore).toBe(1);
    const fullSeed100 = fullMatches.find(m => m.seed === 100);
    expect(fullSeed100).toBeDefined();
    expect(fullSeed100!.totalScore).toBe(1);
  });
});
