import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData, registerTimelessJewelData,
  registerTimelessLutBuffer, registerGemsData, registerBaseItems, registerUniques, registerLocaleOverlay,
  type CompactTreePayload, type CompactGemsPayload, type CompactBaseItemsPayload, type CompactUniquesPayload, type LocaleOverlayPack } from '@webpob/data';
import { buildToPobXml, xmlToBuild, parseItemText } from '@webpob/codec';
import { UI_MESSAGES, localizeStatLine, normalizeStatLineToEn } from '@webpob/i18n';
import { calculateBuild, createBinaryDatasetTimelessLutLookup, evaluateTimelessJewels, parseModLine, parseTimelessJewel, runCalcSetup } from './index.js';
import { buildTimelessJewelItemText, buildTimelessTradeQueryJson, getPopularTimelessModPresets,
  listSearchableTimelessMods, listTimelessFinderJewels, listTimelessJewelSockets, searchTimelessJewelSeeds,
  type SearchableTimelessJewelKey, type TimelessSeedSearchParams } from './timelessJewelFinder.js';

const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');
const read = <T,>(file: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;
const data = read<{ radius: number; reachableNodeIds: number[]; legionPassives: Record<string, { id: string; sd: string[]; ks?: boolean }>;
  jewels: Record<SearchableTimelessJewelKey, { file: string; minSeed: number; maxSeed: number; seedStep: number; numSeeds: number; localToGlobal: Record<string, number> }> }>('poe1-timeless-jewels.json');
const keys = Object.keys(data.jewels) as SearchableTimelessJewelKey[];
const buffers = new Map<string, Uint8Array>();
let tree: PassiveTreeData;
let socket: number;
let allocated: Set<number>;
const desired: Record<SearchableTimelessJewelKey, number> = { lethalPride: 40, brutalRestraint: 67, militantFaith: 93, elegantHubris: 469, heroicTragedy: 507 };
const leaks = /\[[^\]|]+\|[^\]]+\]|\{\d+\}|\b(?:undefined|NaN)\b/;
const lookup = () => createBinaryDatasetTimelessLutLookup(data, file => buffers.get(file) ?? null)!;
const params = (key: SearchableTimelessJewelKey): TimelessSeedSearchParams => ({ tree, allocatedNodeIds: allocated, socketNodeId: socket,
  jewelKey: key, scope: 'all_in_radius', desiredMods: [{ modId: desired[key], weight: 3, minCount: 1 }], limit: 10 });

describe('PoE 1 Timeless Jewel Finder — real LUT reverse search and calculation parity', () => {
  beforeAll(() => {
    registerTimelessJewelData('poe1', data);
    for (const desc of Object.values(data.jewels)) {
      const bytes = inflateRawSync(fs.readFileSync(path.join(dataDir, desc.file)));
      buffers.set(desc.file, bytes);
      registerTimelessLutBuffer(desc.file, bytes);
    }
    registerTreeData(hydrateCompactTree(read<CompactTreePayload>('poe1-tree-3_30.json')));
    registerGemsData('poe1', read<CompactGemsPayload>('poe1-gems.json'));
    registerBaseItems(read<CompactBaseItemsPayload>('poe1-bases.json'));
    registerUniques(read<CompactUniquesPayload>('poe1-uniques.json'));
    registerLocaleOverlay('poe1', 'zh-TW', read<LocaleOverlayPack>('poe1-i18n-zh-TW.json'));
    tree = getTreeForGame('poe1', '3_30');
    const sockets = listTimelessJewelSockets(tree, new Set());
    socket = sockets.find(s => s.nodeId === 26725)?.nodeId ?? sockets.sort((a, b) => b.totalNotableCount - a.totalNotableCount)[0]!.nodeId;
    const center = tree.nodes[socket]!;
    allocated = new Set([socket, ...data.reachableNodeIds.filter(id => {
      const node = tree.nodes[id];
      return node?.kind === 'notable' && (node.x - center.x) ** 2 + (node.y - center.y) ** 2 <= data.radius ** 2;
    })]);
  });

  it('provides six trilingual jewels, only current conquerors, and an explicit Glorious Vanity limitation', () => {
    const uniques = read<CompactUniquesPayload>('poe1-uniques.json').uniques;
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const jewels = listTimelessFinderJewels(locale);
      expect(jewels).toHaveLength(6);
      for (const jewel of jewels) {
        expect(jewel.name).not.toMatch(leaks);
        if (locale !== 'en') expect(jewel.name).toMatch(/[\u3400-\u9fff]/);
        if (locale === 'zh-CN') expect(jewel.name).toBe(uniques.find(u => u.en === listTimelessFinderJewels('en').find(j => j.id === jewel.id)!.name)!.zh);
        for (const conqueror of jewel.conquerors) {
          expect(conqueror.name + conqueror.keystoneName + conqueror.stats.join('\n')).not.toMatch(leaks);
          if (locale !== 'en') for (const text of [conqueror.name, conqueror.keystoneName, ...conqueror.stats]) expect(text).toMatch(/[\u3400-\u9fff]/);
          expect(['Zerphi', 'Kiloava', 'Venarius', 'Olroth']).not.toContain(conqueror.id);
        }
      }
      const vanity = jewels.find(j => j.id === 'gloriousVanity')!;
      expect(vanity.supportsSeedSearch).toBe(false);
      expect(vanity.unsupportedReason).toBeTruthy();
      expect(vanity.lutFile).toBeUndefined();
    }
    expect(Object.keys(UI_MESSAGES.en).sort()).toEqual(Object.keys(UI_MESSAGES['zh-CN']).sort());
    expect(Object.keys(UI_MESSAGES.en).sort()).toEqual(Object.keys(UI_MESSAGES['zh-TW']).sort());
    for (const messages of Object.values(UI_MESSAGES)) for (const [key, value] of Object.entries(messages)) {
      expect(value).not.toMatch(leaks);
      if (key.startsWith('timeless.')) expect(value.trim()).not.toBe('');
    }
  });

  it('lists only usable sockets, allocated first, with accurate notable counts and nearest keystone labels', () => {
    const sockets = listTimelessJewelSockets(tree, allocated, { [socket]: 'equipped' }, 'zh-TW');
    expect(sockets[0]!.nodeId).toBe(socket);
    const selected = sockets[0]!;
    expect(selected.socketedItemId).toBe('equipped');
    expect(selected.totalNotableCount).toBe(allocated.size - 1);
    expect(selected.allocatedNotableCount).toBe(selected.totalNotableCount);
    expect(selected.label).toContain('靠近');
    expect(sockets.every(s => s.nodeId < 65536 && s.totalNotableCount > 0 && tree.nodes[s.nodeId]!.kind === 'jewel')).toBe(true);
    expect(listTimelessJewelSockets({ ...tree, game: 'poe2' }, allocated)).toEqual([]);
  });

  it.each(keys)('%s searchable modifiers are fully localized, reversible and exclude small-only entries', key => {
    const en = listSearchableTimelessMods(key, 'en');
    expect(en.length).toBeGreaterThan(10);
    expect(new Set(en.map(m => m.id)).size).toBe(en.length);
    expect(getPopularTimelessModPresets(key, 'en').length).toBeGreaterThanOrEqual(4);
    expect(getPopularTimelessModPresets(key, 'en').length).toBeLessThanOrEqual(6);
    for (const locale of ['zh-CN', 'zh-TW'] as const) for (const mod of listSearchableTimelessMods(key, locale)) {
      expect(mod.displayName).toMatch(/[\u3400-\u9fff]/);
      expect(mod.displayName + mod.searchText + mod.statLines.join('\n')).not.toMatch(leaks);
      const original = en.find(m => m.id === mod.id)!;
      for (const [i, line] of mod.statLines.entries()) {
        expect(line).toMatch(/[\u3400-\u9fff]/);
        // The normalizer's established Spell Critical Chance aliases have identical parsed modifiers.
        expect(parseModLine(normalizeStatLineToEn(line), 'test')).toEqual(parseModLine(original.statLines[i]!, 'test'));
      }
      expect(mod.rawId).toMatch(/_notable(?:_|$)/);
    }
    // Include small and keystone descriptions reachable by each LUT, not just selectable notable rows.
    for (const id of Object.values(data.jewels[key].localToGlobal)) for (const line of data.legionPassives[String(id)]!.sd) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) expect(localizeStatLine(line, locale)).toMatch(/[\u3400-\u9fff]/);
    }
  });

  it.each(keys)('%s searches all real seeds under 50ms and exactly reproduces direct byte lookups', key => {
    searchTimelessJewelSeeds(params(key));
    const start = performance.now();
    const results = searchTimelessJewelSeeds(params(key));
    expect(performance.now() - start).toBeLessThan(50);
    expect(results).toHaveLength(10);
    const desc = data.jewels[key], bytes = buffers.get(desc.file)!;
    const rows = [...allocated].filter(id => id !== socket).map(id => data.reachableNodeIds.indexOf(id) * desc.numSeeds);
    let maximum = -1, earliest = desc.minSeed;
    for (let seedIndex = 0; seedIndex < desc.numSeeds; seedIndex++) {
      const count = rows.filter(offset => desc.localToGlobal[String(bytes[offset + seedIndex])] === desired[key]).length;
      if (count > maximum) { maximum = count; earliest = desc.minSeed + seedIndex * desc.seedStep; }
    }
    expect(results[0]!.seed).toBe(earliest);
    expect(results[0]!.totalScore).toBe(maximum * 3);
    for (const result of results) {
      let count = 0;
      for (const change of result.notableChanges) {
        const direct = lookup().lookupNode!(listTimelessFinderJewels('en').find(j => j.id === key)!.name, result.seed, change.nodeId)!;
        expect(change.stats).toEqual(direct.stats);
        expect(change.mode).toBe(direct.mode);
        if (change.matchedModId === desired[key]) count++;
      }
      expect(result.matchedCounts[desired[key]]).toBe(count);
      expect(result.totalScore).toBe(count * 3);
      expect(result.totalMatchedNotables).toBe(count);
      expect(result.allocatedMatchedNotables).toBe(count);
    }
    expect(results.map(r => r.totalScore)).toEqual(results.map(r => r.totalScore).sort((a, b) => b - a));
    expect(searchTimelessJewelSeeds({ ...params(key), exactSeed: results[0]!.seed })).toEqual([results[0]]);
    expect(searchTimelessJewelSeeds({ ...params(key), desiredMods: [{ modId: desired[key], weight: 1, minCount: 99 }] })).toEqual([]);
    expect(searchTimelessJewelSeeds({ ...params(key), minTotalWeight: 999 })).toEqual([]);
    expect(searchTimelessJewelSeeds({ ...params(key), exactSeed: data.jewels[key].maxSeed + 1 })).toEqual([]);
  });

  it.each(keys)('%s top seed item round-trips Desktop XML and calculated stats equal the reported notable changes', key => {
    const match = searchTimelessJewelSeeds(params(key))[0]!;
    const meta = listTimelessFinderJewels('en').find(j => j.id === key)!;
    const item = parseItemText(buildTimelessJewelItemText({ jewelKey: key, seed: match.seed, conqueror: meta.conquerors[0]!.id }), 'Any', 'poe1')!;
    expect(item.rarity).toBe('UNIQUE');
    expect(item.baseName).toBe('Timeless Jewel');
    expect(item.rawText).toContain('Passives in radius are Conquered by the');
    expect(parseTimelessJewel(item)?.seed).toBe(match.seed);
    const build: Build = { ...createEmptyBuild('poe1'), classId: 'Witch', ascendancyId: 'None', level: 90,
      tree: { title: 'Finder parity', treeVersion: '3_30', allocatedNodeIds: [...allocated], masteryEffects: {}, weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: { [socket]: item.id } },
      items: { [item.id]: item, crown: { id: 'crown', name: 'Synthetic Crown', baseName: 'Synthetic Crown', rarity: 'RARE', slotType: 'Helmet', quality: 0,
        localStatsPrecomputed: true, armourStats: { armour: 1000, evasion: 500, energyShield: 100, ward: 100 }, implicits: [], explicits: [] } }, equipped: { Helmet: 'crown' },
      skills: [{ id: 'main', label: 'Arc', enabled: true, gems: [{ instanceId: 'arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }] }], mainSkillGroupId: 'main' };
    build.config = { ...build.config, enemyShocked: false, usePowerCharges: false, customMods: '' };
    const reference = structuredClone(build);
    reference.tree.socketedJewels = {};
    reference.tree.allocatedNodeIds = reference.tree.allocatedNodeIds.filter(id => !match.notableChanges.some(c => c.nodeId === id && c.mode === 'replace'));
    reference.config.customMods = match.notableChanges.flatMap(c => c.stats).join('\n');
    const actual = calculateBuild(build), expected = calculateBuild(reference);
    for (const field of ['str', 'dex', 'armour', 'evasion', 'energyShield', 'ward', 'fireResist'] as const) expect(actual.defence[field], `${key}/${field}`).toBe(expected.defence[field]);
    expect(actual.offence.totalDps).toBe(expected.offence.totalDps);
    expect(actual.offence.totalDps).toBeGreaterThan(0);
    const withoutJewel = structuredClone(build);
    withoutJewel.tree.socketedJewels = {};
    if (key === 'lethalPride') expect(actual.defence.str).toBeGreaterThan(calculateBuild(withoutJewel).defence.str);
    if (key === 'brutalRestraint') expect(actual.defence.dex).toBeGreaterThan(calculateBuild(withoutJewel).defence.dex);
    if (key === 'heroicTragedy') expect(actual.defence.ward).toBeGreaterThan(100);
    const evaluation = evaluateTimelessJewels([{ nodeId: socket, jewel: item }], tree, allocated, { lutLookup: lookup(), game: 'poe1', useOfficialSmallNodeRules: true });
    if (key === 'militantFaith') {
      expect(evaluation.totalDevotion).toBe(match.notableChanges.flatMap(c => c.stats).reduce((sum, s) => sum + Number(s.match(/^\+(\d+) to Devotion$/)?.[1] ?? 0), 0));
      expect(runCalcSetup(build).db.sum('BASE', 'Devotion')).toBe(evaluation.totalDevotion);
    }
    const roundTrip = xmlToBuild(buildToPobXml(build));
    expect(parseTimelessJewel(roundTrip.items[roundTrip.tree.socketedJewels![socket]!]!)?.seed).toBe(match.seed);
    expect(calculateBuild(roundTrip).defence.str).toBe(actual.defence.str);
  });

  it('honours allocated scope, multi-mod constraints, empty browsing, ranking ties, and invalid inputs', () => {
    const key = 'lethalPride';
    const all = searchTimelessJewelSeeds({ ...params(key), desiredMods: [], limit: 2 });
    const subset = new Set([socket, all[0]!.notableChanges[0]!.nodeId]);
    const selected = searchTimelessJewelSeeds({ ...params(key), allocatedNodeIds: subset, scope: 'allocated', desiredMods: [], exactSeed: all[0]!.seed });
    expect(selected[0]!.notableChanges).toHaveLength(1);
    expect(selected[0]!.notableChanges[0]!.allocated).toBe(true);
    const allScope = searchTimelessJewelSeeds({ ...params(key), allocatedNodeIds: subset, desiredMods: [], exactSeed: all[0]!.seed });
    expect(allScope[0]!.notableChanges.length).toBeGreaterThan(1);
    expect(allScope[0]!.allocatedMatchedNotables).toBe(1);
    const multi = searchTimelessJewelSeeds({ ...params(key), desiredMods: [{ modId: 40, weight: 2, minCount: 1 }, { modId: 41, weight: 5, minCount: 1 }] });
    expect(multi.length).toBeGreaterThan(0);
    for (const row of multi) expect(row.totalScore).toBe(row.matchedCounts[40]! * 2 + row.matchedCounts[41]! * 5);
    const penalty = searchTimelessJewelSeeds({ ...params(key), exactSeed: multi[0]!.seed, desiredMods: [{ modId: 40, weight: -1, minCount: 1 }] });
    expect(penalty[0]!.totalScore).toBe(-multi[0]!.matchedCounts[40]!);
    const fractional = searchTimelessJewelSeeds({ ...params(key), desiredMods: [{ modId: 40, weight: 0.1 }, { modId: 41, weight: 0.3 }] });
    for (const row of fractional) expect(row.totalScore).toBe(row.matchedCounts[40]! * 0.1 + row.matchedCounts[41]! * 0.3);
    expect(searchTimelessJewelSeeds({ ...params(key), exactSeed: NaN })).toEqual([]);
    expect(searchTimelessJewelSeeds({ ...params(key), socketNodeId: -1 })).toEqual([]);
    expect(() => searchTimelessJewelSeeds({ ...params(key), desiredMods: [{ modId: -1, weight: 1 }] })).toThrow(RangeError);
    expect(() => searchTimelessJewelSeeds({ ...params(key), limit: Infinity })).toThrow(RangeError);
    expect(searchTimelessJewelSeeds({ ...params('elegantHubris'), exactSeed: 2001 })).toEqual([]);
  });

  it('previews allocated conquered keystones and builds every supported conqueror, including Glorious Vanity', () => {
    const preview = searchTimelessJewelSeeds({ ...params('lethalPride'), desiredMods: [], limit: 1 })[0]!;
    if (preview.keystoneReplace) {
      const ks = preview.keystoneReplace.targetKeystoneNodeId;
      const ids = new Set([...allocated, ks]);
      const item = parseItemText(buildTimelessJewelItemText({ jewelKey: 'lethalPride', seed: preview.seed, conqueror: 'Rakiata' }), 'Any', 'poe1')!;
      const runtime = evaluateTimelessJewels([{ nodeId: socket, jewel: item }], tree, ids, { lutLookup: lookup(), game: 'poe1', useOfficialSmallNodeRules: true });
      const result = searchTimelessJewelSeeds({ ...params('lethalPride'), allocatedNodeIds: ids, desiredMods: [], exactSeed: preview.seed, conqueror: 'Rakiata' })[0]!;
      expect(result.keystoneReplace!.newKeystoneName).toBe(runtime.replacedKeystones[0]!.keystoneName);
      expect(runtime.addedMods.some(m => m.name === 'ColdTakenAsFire')).toBe(true);
      const build = createEmptyBuild('poe1');
      build.level = 90;
      build.tree = { ...build.tree, treeVersion: '3_30', allocatedNodeIds: [...ids], socketedJewels: { [socket]: item.id } };
      build.items = { [item.id]: item };
      expect(runCalcSetup(build).db.sum('BASE', 'ColdTakenAsFire')).toBe(50);
    }
    for (const jewel of listTimelessFinderJewels('en')) for (const conqueror of jewel.conquerors) {
      const item = parseItemText(buildTimelessJewelItemText({ jewelKey: jewel.id, seed: jewel.minSeed, conqueror: conqueror.id }), 'Any', 'poe1')!;
      expect(parseTimelessJewel(item)?.conqueror).toBe(conqueror.id);
    }
    expect(buildTimelessJewelItemText({ jewelKey: 'militantFaith', seed: 2000, conqueror: 'Dominus', devotionMod1: '4% increased Elemental Damage per 10 Devotion' })).toContain('per 10 Devotion');
    expect(() => buildTimelessJewelItemText({ jewelKey: 'elegantHubris', seed: 2001, conqueror: 'Caspiro' })).toThrow(RangeError);
    expect(() => buildTimelessJewelItemText({ jewelKey: 'lethalPride', seed: 10000, conqueror: 'Kiloava' })).toThrow(RangeError);
  });

  it('builds official Trade count-OR queries with exact seed bounds and no accidental gap matches', () => {
    for (const jewel of listTimelessFinderJewels('en')) for (const realm of ['intl', 'tencent'] as const) {
      const result = buildTimelessTradeQueryJson({ jewelKey: jewel.id, seeds: [jewel.minSeed, jewel.maxSeed, jewel.minSeed], realm });
      expect(result.tradeBaseUrl).toBe(realm === 'intl' ? 'https://www.pathofexile.com/trade/search' : 'https://poe.game.qq.com/trade/search');
      const query = JSON.parse(result.queryJson).query;
      expect(query.stats[0].type).toBe('count');
      expect(query.stats[0].value.min).toBe(1);
      expect(query.stats[0].filters).toHaveLength(2);
      expect(query.stats[0].filters[0].id).toBe(`explicit.pseudo_timeless_jewel_${jewel.conquerors[0]!.id.toLowerCase()}`);
      for (const filter of query.stats[0].filters) expect(filter.value.min).toBe(filter.value.max);
    }
    expect(() => buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: [] })).toThrow(RangeError);
  });
});
