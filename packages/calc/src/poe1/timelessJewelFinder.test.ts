import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData, registerTimelessJewelData,
  registerTimelessLutBuffer, registerGemsData, registerBaseItems, registerUniques, registerLocaleOverlay,
  getTimelessLutBuffer, loadTimelessLutBuffer, pinTimelessLutKeys,
  type CompactTreePayload, type CompactGemsPayload, type CompactBaseItemsPayload, type CompactUniquesPayload, type LocaleOverlayPack } from '@webpob/data';
import { buildToPobXml, xmlToBuild, parseItemText } from '@webpob/codec';
import { UI_MESSAGES, localizeStatLine, normalizeStatLineToEn } from '@webpob/i18n';
import { calculateBuild, createBinaryDatasetTimelessLutLookup, evaluateTimelessJewels, parseModLine, parseTimelessJewel, runCalcSetup,
  indexTimelessShard, visitTimelessAbyssSeed, decodeTimelessGvNode, formatTimelessAbyssComponent, getTimelessAscendancyNodes, resolveTimelessZorathPath } from '../index.js';
import { buildTimelessJewelItemText, buildTimelessTradeQueryJson, getPopularTimelessModPresets,
  listSearchableTimelessMods, listTimelessFinderJewels, listTimelessJewelSockets, searchTimelessJewelSeeds,
  resolveTimelessJewelLutFiles, listMilitantFaithDevotionMods, listZorathAscendancyNotables,
  TENCENT_TRADE_URL_MAX_LEN,
  type SearchableTimelessJewelKey, type TimelessSeedSearchParams } from './timelessJewelFinder.js';

const dataDir = path.resolve(__dirname, '../../../../apps/web/public/data');
const read = <T,>(file: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;
const data = read<{ radius: number; reachableNodeIds: number[]; legionPassives: Record<string, { id: string; sd: string[]; ks?: boolean }>;
  jewels: Record<SearchableTimelessJewelKey, { file: string; minSeed: number; maxSeed: number; seedStep: number; numSeeds: number; localToGlobal: Record<string, number> }> }>('poe1-timeless-jewels.json');
type ClassicKey = 'lethalPride' | 'brutalRestraint' | 'militantFaith' | 'elegantHubris' | 'heroicTragedy';
const keys: ClassicKey[] = ['lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy'];
const buffers = new Map<string, Uint8Array>();
let tree: PassiveTreeData;
let socket: number;
let allocated: Set<number>;
const desired: Record<ClassicKey, number> = { lethalPride: 40, brutalRestraint: 67, militantFaith: 93, elegantHubris: 469, heroicTragedy: 507 };
const leaks = /\[[^\]|]+\|[^\]]+\]|\{\d+\}|\b(?:undefined|NaN)\b/;
const lookup = () => createBinaryDatasetTimelessLutLookup(data, file => buffers.get(file) ?? null)!;
const params = (key: ClassicKey): TimelessSeedSearchParams => ({ tree, allocatedNodeIds: allocated, socketNodeId: socket,
  jewelKey: key, scope: 'all_in_radius', desiredMods: [{ modId: desired[key], weight: 3, minCount: 1 }], limit: 10 });

describe('PoE 1 Timeless Jewel Finder — real LUT reverse search and calculation parity', () => {
  beforeAll(() => {
    registerTimelessJewelData('poe1', data);
    for (const desc of Object.values(data.jewels)) {
      if (!desc.file) continue;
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

  it('provides eleven trilingual seed-searchable jewels and current conquerors', () => {
    const uniques = read<CompactUniquesPayload>('poe1-uniques.json').uniques;
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const jewels = listTimelessFinderJewels(locale);
      expect(jewels).toHaveLength(11);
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
      expect(vanity.supportsSeedSearch).toBe(true);
      expect(vanity.unsupportedReason).toBeUndefined();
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
        expect(parseModLine(normalizeStatLineToEn(line), 'test', { game: 'poe1' })).toEqual(parseModLine(original.statLines[i]!, 'test', { game: 'poe1' }));
      }
      if (mod.id >= 0) expect(mod.rawId).toMatch(/_notable(?:_|$)/);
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

  it('builds official Trade count-OR queries with exact seed bounds, no hardcoded /Standard, and Chinese Tencent names/types', () => {
    for (const jewel of listTimelessFinderJewels('en')) for (const realm of ['intl', 'tencent'] as const) {
      const result = buildTimelessTradeQueryJson({ jewelKey: jewel.id, seeds: [jewel.minSeed, jewel.maxSeed, jewel.minSeed], realm });
      expect(result.tradeBaseUrl).toBe(realm === 'intl' ? 'https://www.pathofexile.com/trade/search' : 'https://poe.game.qq.com/trade/search');
      expect(result.tradeUrl).not.toContain('/Standard');
      expect(result.tradeUrl.startsWith(`${result.tradeBaseUrl}?q=`)).toBe(true);
      const query = JSON.parse(result.queryJson).query;
      expect(query.status.option).toBe(realm === 'tencent' ? 'securable' : 'any');
      if (realm === 'tencent') {
        expect(query.name).toMatch(/[\u3400-\u9fff]/);
        expect(query.type).toMatch(/[\u3400-\u9fff]/);
      } else {
        expect(query.name).toBe(jewel.name);
        expect(query.type).toMatch(/Jewel$/);
      }
      expect(query.stats[0].type).toBe('count');
      expect(query.stats[0].value.min).toBe(1);
      expect(query.stats[0].filters).toHaveLength(2);
      expect(query.stats[0].filters[0].id).toBe(`explicit.pseudo_timeless_jewel_${jewel.conquerors[0]!.id.toLowerCase()}`);
      for (const filter of query.stats[0].filters) expect(filter.value.min).toBe(filter.value.max);
    }
    const stdIntl = buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: [12000], realm: 'intl', league: 'standard', status: 'securable' });
    expect(stdIntl.tradeBaseUrl).toBe('https://www.pathofexile.com/trade/search/Standard');
    expect(JSON.parse(stdIntl.queryJson).query.status.option).toBe('securable');
    const stdCn = buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: [12000], realm: 'tencent', league: 'standard', status: 'online' });
    expect(stdCn.tradeBaseUrl).toBe('https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85');
    expect(stdCn.tradeUrl).not.toContain('/Standard');
    expect(JSON.parse(stdCn.queryJson).query.name).toBe('致命的骄傲');
    expect(JSON.parse(stdCn.queryJson).query.type).toBe('永恒珠宝');
    expect(JSON.parse(stdCn.queryJson).query.status.option).toBe('online');
    expect(() => buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: [] })).toThrow(RangeError);
  });
});

const r2Keys: SearchableTimelessJewelKey[] = ['gloriousVanity', 'festeringVengeance', 'extinguishingGrasp', 'balefulDominion', 'destructiveAspiration', 'reclaimedMalevolence'];
const r2Root = process.env.WEBPOB_TIMELESS_R2_DIR ?? path.join(dataDir, '../../../../../.cache/timeless-r2');
const extended = data as typeof data & { zorathNodeRegions: Record<string, number>; abyssAscendancyNotables: Array<{ id: string; globalId: number }> };
function bytes(parts: Array<number | number[] | string>): Uint8Array {
  return Uint8Array.from(parts.flatMap(p => typeof p === 'string' ? [...new TextEncoder().encode(p)] : p));
}
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
function modification(local: number, rolls: number[], type = 1): number[] { return [1, type, local, rolls.length, ...rolls.flatMap(le16)]; }
function syntheticR2(key: SearchableTimelessJewelKey, file: string): Uint8Array {
  const meta = data.jewels[key], count = meta.numSeeds;
  const node = [...allocated].find(id => id !== socket)!;
  if (key === 'gloriousVanity') {
    const local = Object.entries(meta.localToGlobal).find(([, id]) => id === 0)![0];
    return bytes(['GVS1', le16(1), le16(count), le16(node), Array(count).fill(2), Array.from({ length: count }, (_, i) => [Number(local), 7 + i % 6]).flat()]);
  }
  const entry = Object.entries(meta.localToGlobal).find(([, id]) => /small_attribute1$/.test(data.legionPassives[String(id)]!.id)) ?? Object.entries(meta.localToGlobal).find(([, id]) => id === 523)!;
  if (key !== 'reclaimedMalevolence') {
    return bytes(['ABS1', [7 + r2Keys.indexOf(key) - 1, 1], le16(socket), le16(100), le16(8000), le16(1),
      Array.from({ length: count }, (_, i) => [1, ...le16(node), ...modification(Number(entry[0]), [9 + i % 4])]).flat()]);
  }
  const pathNodes = resolveTimelessZorathPath(tree, socket, 'Witch', allocated);
  const ids = file.endsWith('ascendancy.bin') ? [node] : pathNodes.filter(id => extended.zorathNodeRegions[String(id)] === Number(file.match(/region-(\d)/)?.[1])).slice(0, 1);
  const asc = file.endsWith('ascendancy.bin');
  const local = Object.entries(meta.localToGlobal).find(([, id]) => id === 525)![0];
  return bytes([asc ? 'ABZA' : 'ABZR', ...(asc ? [] : [[Number(file.match(/region-(\d)/)?.[1]), 0]]), le16(100), le16(8000), le16(1), le16(ids.length), ids.flatMap(le16),
    ids.flatMap(() => Array.from({ length: count }, () => modification(Number(local), [1])).flat()),
    ...(asc ? ['ASCS', le16(1), [12], 'Elementalist', Array.from({ length: count }, () => [1, ...le16(node)]).flat()] : [])]);
}

describe('R2 Timeless shards — synthetic clean-clone coverage and optional real shards', () => {
  function registerFor(key: SearchableTimelessJewelKey): string[] {
    const files = resolveTimelessJewelLutFiles({ jewelKey: key, socketNodeId: socket, tree, classId: 'Witch', allocatedNodeIds: allocated });
    for (const file of files) {
      const candidate = path.join(r2Root, file.slice(3));
      const raw = fs.existsSync(candidate) ? inflateRawSync(fs.readFileSync(candidate)) : syntheticR2(key, file);
      registerTimelessLutBuffer(file, raw); buffers.set(file, raw);
    }
    return files;
  }

  it('decodes GV duplicate additions, global-ID bias, roll indexing, signed Abyss rolls and fractional formatting', () => {
    const desc = { localToGlobal: { '1': 4, '2': 24, '3': 100 } };
    const passives = {
      '4': { id: 'addition', dn: 'Damage', sd: ['7% increased Damage'], stats: { damage: { fmt: 'd', index: 1, min: 7, max: 7 } } },
      '24': { id: 'addition', dn: 'Life', sd: ['2% increased Life'], stats: { life: { fmt: 'd', index: 1, min: 2, max: 2 } } },
      '100': { id: 'notable', dn: 'Two Rolls', sd: ['(3-9)% increased Damage', '(1-5)% increased Speed'], sortedStats: ['a', 'b'], stats: { a: { fmt: 'd', index: 2, min: 3, max: 9 }, b: { fmt: 'd', index: 1, min: 1, max: 5 } } },
      '413': { id: 'might', dn: 'Might of the Vaal', sd: [] }, '414': { id: 'legacy', dn: 'Legacy of the Vaal', sd: [] },
    };
    const shard = bytes(['GVS1', le16(1), le16(3), le16(123), [3, 6, 8], [3, 2, 8], [1, 1, 2, 7, 8, 2], [2, 2, 2, 1, 2, 3, 4, 9]]);
    const index = indexTimelessShard(shard);
    expect(decodeTimelessGvNode(index, 0, 123, desc, passives, true)!.stats).toEqual(['8% increased Damage', '2% increased Speed']);
    const duplicate = decodeTimelessGvNode(index, 1, 123, desc, passives, true)!;
    expect(duplicate.name).toBe('Might of the Vaal');
    expect(duplicate.stats).toEqual(['15% increased Damage', '2% increased Life']);
    expect(decodeTimelessGvNode(index, 2, 123, desc, passives, true)!.name).toBe('Legacy of the Vaal');
    expect(formatTimelessAbyssComponent({ id: 'roll', sd: ['Regenerate (1-3) Life per second', '(5-10)% increased Damage'],
      stats: { regen_per_minute: { fmt: 'g', min: 1, max: 3, index: 1 }, damage: { fmt: 'd', min: 5, max: 10, index: 2 } } }, [90, -8]))
      .toEqual(['Regenerate 1.5 Life per second', '8% increased Damage']);
    expect(() => indexTimelessShard(Uint8Array.from([1, 2, 3]))).toThrow();
  });

  it('scores Glorious Vanity fire damage ID zero by matching nodes and reports node kinds', () => {
    const jewelKey = 'gloriousVanity' as const;
    const meta = data.jewels[jewelKey];
    const localId = (id: number) => Number(Object.entries(meta.localToGlobal).find(([, global]) => global === id)![0]);
    const fire = localId(0), cold = localId(1), notable = localId(407);
    const center = tree.nodes[socket]!;
    const nodeIds = [1, 2, 3, 4];
    const miniature: PassiveTreeData = { ...tree, nodes: {
      [socket]: center,
      ...Object.fromEntries(nodeIds.map(id => [id, {
        ...center, id, kind: id === 4 ? 'notable' : 'small',
        name: { en: id === 4 ? 'Notable' : 'Strength' }, adjacent: [],
      }])),
    } };
    const counts = [1, 3, 2];
    const records = nodeIds.map((id, index) => Array.from({ length: meta.numSeeds }, (_, seedIndex) =>
      id === 4 ? [notable, 20, 8] : [index < (counts[seedIndex] ?? 0) ? fire : cold, 9]));
    const shard = bytes(['GVS1', le16(nodeIds.length), le16(meta.numSeeds), nodeIds.flatMap(le16),
      records.flatMap(row => row.map(record => record.length)), records.flat(2)]);
    const file = resolveTimelessJewelLutFiles({ jewelKey, socketNodeId: socket })[0]!;
    const previous = getTimelessLutBuffer(file);
    registerTimelessLutBuffer(file, shard);
    try {
      const search: TimelessSeedSearchParams = {
        tree: miniature, allocatedNodeIds: [socket, ...nodeIds], socketNodeId: socket,
        jewelKey, scope: 'allocated', desiredMods: [{ modId: 0, weight: 1 }],
      };
      const zero = searchTimelessJewelSeeds({ ...search, exactSeed: 103 })[0]!;
      const subset = { ...search, allocatedNodeIds: [socket, 1, 4], exactSeed: 101, selectedNodeIds: [4] };
      const scoped = searchTimelessJewelSeeds(subset)[0]!;
      expect(scoped.totalScore).toBe(1);
      expect(scoped.notableChanges.map(n => n.nodeId)).toEqual([1, 4]);
      const radius = searchTimelessJewelSeeds({ ...subset, scope: 'all_in_radius' })[0]!;
      expect(radius.totalScore).toBe(3);
      expect(radius.notableChanges.map(n => n.nodeId)).toEqual([1, 2, 3, 4]);
      const unchecked = searchTimelessJewelSeeds({ ...subset, selectedNodeIds: [99] })[0]!;
      expect(unchecked.notableChanges.map(n => n.nodeId)).toEqual([1]);
      expect(zero.totalScore).toBe(0);
      expect(zero.matchedCounts[0]).toBe(0);
      expect(searchTimelessJewelSeeds({ ...search, exactSeed: 103, minTotalWeight: 1 })).toEqual([]);
      const ranked = searchTimelessJewelSeeds({ ...search, minTotalWeight: 1 });
      expect(ranked.map(m => [m.seed, m.totalScore, m.matchedCounts[0]])).toEqual([[101, 3, 3], [102, 2, 2], [100, 1, 1]]);
      expect(searchTimelessJewelSeeds({ ...search, minTotalWeight: 2 })).toEqual(ranked.slice(0, 2));
      expect(searchTimelessJewelSeeds({ ...search, desiredMods: [{ modId: 0, weight: 1, minCount: 2 }] })).toEqual(ranked.slice(0, 2));
      expect(ranked[0]!.notableChanges.map(n => [n.nodeId, n.nodeKind])).toEqual([
        [1, 'small'], [2, 'small'], [3, 'small'], [4, 'notable'],
      ]);
    } finally {
      if (previous) registerTimelessLutBuffer(file, previous);
    }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('orders and localizes notable-first catalogues and presets in %s', locale => {
    for (const key of [...keys, ...r2Keys]) {
      const mods = listSearchableTimelessMods(key, locale);
      const tiers = mods.map(m => m.tier);
      const pseudoCount = ['lethalPride', 'brutalRestraint', 'militantFaith'].includes(key) ? 1 : 0;
      const notableCount = mods.filter(m => /_notable(?:_|$)/.test(m.rawId)).length;
      expect(notableCount).toBeGreaterThan(0);
      expect(tiers).toEqual([
        ...Array(pseudoCount).fill('pseudo'), ...Array(notableCount).fill('notable'),
        ...Array(mods.length - pseudoCount - notableCount).fill('small'),
      ]);
      const presets = getPopularTimelessModPresets(key, locale);
      expect(presets).toHaveLength(key === 'militantFaith' ? 5 : 6);
      expect(presets.every(m => m.tier === 'notable' && /_notable(?:_|$)/.test(m.rawId))).toBe(true);
      if (key === 'gloriousVanity') {
        expect(presets.map(m => m.id)).toEqual([407, 396, 401, 388, 393, 412]);
      }
      for (const preset of presets) {
        for (const line of [preset.displayName, ...preset.statLines]) {
          expect(line.trim()).not.toBe('');
          expect(line).not.toMatch(leaks);
          if (locale !== 'en') expect(line).toMatch(/[\u3400-\u9fff]/);
        }
      }
    }
  });

  it.each(r2Keys)('%s decodes registered shards, searches and calculates affected node stats', key => {
    const files = registerFor(key);
    expect(files.length).toBeGreaterThan(0);
    const asc = key === 'reclaimedMalevolence' ? 'Elementalist' : undefined;
    const search: TimelessSeedSearchParams = { tree, allocatedNodeIds: allocated, socketNodeId: socket, jewelKey: key, classId: 'Witch', ascendancyId: asc,
      scope: 'all_in_radius', desiredMods: [], limit: 3 };
    searchTimelessJewelSeeds(search);
    const start = performance.now();
    const results = searchTimelessJewelSeeds(search);
    expect(performance.now() - start).toBeLessThan(15);
    expect(results.length).toBeGreaterThan(0);
    const match = results[0]!;
    expect(match.notableChanges.length).toBeGreaterThan(0);
    const first = match.notableChanges[0]!;
    const exact = searchTimelessJewelSeeds({ ...search, exactSeed: match.seed });
    expect(exact).toEqual([match]);
    const item = parseItemText(buildTimelessJewelItemText({ jewelKey: key, seed: match.seed, conqueror: listTimelessFinderJewels('en').find(j => j.id === key)!.conquerors[0]!.id }), 'Any', 'poe1')!;
    const zorathPath = key === 'reclaimedMalevolence' ? resolveTimelessZorathPath(tree, socket, 'Witch', allocated) : [];
    const witchStart = tree.classStartNodeIds.Witch;
    const ids = new Set([
      socket,
      ...(key === 'reclaimedMalevolence' && witchStart !== undefined ? [witchStart, ...zorathPath] : []),
      ...match.notableChanges.map(c => c.nodeId),
    ]);
    const runtime = evaluateTimelessJewels([{ nodeId: socket, jewel: item }], tree, ids, { game: 'poe1', lutLookup: lookup(), useOfficialSmallNodeRules: true, classId: 'Witch', ascendancyId: asc });
    expect(runtime.addedStatLines.flatMap(x => x.lines).sort()).toEqual(match.notableChanges.flatMap(x => x.stats).sort());
    const build = createEmptyBuild('poe1'); build.level = 90; build.classId = 'Witch'; build.ascendancyId = asc ?? 'None';
    build.tree = { ...build.tree, treeVersion: '3_30', allocatedNodeIds: [...ids], socketedJewels: { [socket]: item.id } }; build.items = { [item.id]: item };
    build.skills = [{ id: 'main', label: 'Arc', enabled: true, gems: [{ instanceId: 'arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = 'main';
    const ref = structuredClone(build); ref.tree.socketedJewels = {};
    ref.tree.allocatedNodeIds = [...ids].filter(id => !runtime.suppressedNodeIds.has(id)); ref.config.customMods = runtime.addedStatLines.flatMap(x => x.lines).join('\n');
    const actual = calculateBuild(build), expected = calculateBuild(ref);
    for (const field of ['str', 'dex', 'int', 'life', 'mana', 'energyShield', 'armour', 'ward'] as const) expect(actual.defence[field], `${key}/${field}`).toBe(expected.defence[field]);
    expect(actual.offence.totalDps).toBeGreaterThan(0);
    expect(actual.offence.totalDps).toBe(expected.offence.totalDps);
    for (const field of ['fireResist', 'coldResist', 'lightningResist', 'chaosResist'] as const) expect(actual.defence[field]).toBe(expected.defence[field]);
    expect(first.stats.join(' ')).not.toMatch(leaks);
    if (key === 'reclaimedMalevolence') {
      const indices = files.map(f => indexTimelessShard(getTimelessLutBuffer(f)!));
      const ascIndex = indices.find(i => i.magic === 'ABZA')!;
      const selected = new Set(getTimelessAscendancyNodes(ascIndex, match.seed - data.jewels[key].minSeed, asc));
      let globalId: number | undefined;
      visitTimelessAbyssSeed(ascIndex, match.seed - data.jewels[key].minSeed, data.jewels[key].localToGlobal, (_node, id) => {
        if (extended.abyssAscendancyNotables.some(n => n.globalId === id)) globalId = id;
      }, selected);
      if (globalId !== undefined) {
        expect(searchTimelessJewelSeeds({ ...search, exactSeed: match.seed, requiredAscendancyNotableId: globalId })).toHaveLength(1);
        expect(searchTimelessJewelSeeds({ ...search, exactSeed: match.seed, requiredAscendancyNotableId: 'missing' })).toEqual([]);
      }
    }
  });

  it('previews unallocated Zorath ascendancy outcomes but applies their stats only after allocation', () => {
    const ascNodeId = 61259; // Elementalist: Mastermind of Discord.
    const jewelKey = 'reclaimedMalevolence' as const;
    const meta = data.jewels[jewelKey];
    const local = Number(Object.entries(meta.localToGlobal).find(([, id]) => id === 524)![0]);
    const shardKey = 'r2:abyss-zorath/ascendancy.bin';
    const previous = getTimelessLutBuffer(shardKey);
    // One deterministic Ephemeral Bolts replacement at seed 100; no path stats.
    const shard = bytes(['ABZA', le16(100), le16(8000), le16(1), le16(1), le16(ascNodeId),
      modification(local, [1]), Array(meta.numSeeds - 1).fill(0),
      'ASCS', le16(1), [12], 'Elementalist', [1], le16(ascNodeId), Array(meta.numSeeds - 1).fill(0)]);
    registerTimelessLutBuffer(shardKey, shard);
    try {
      const item = parseItemText(buildTimelessJewelItemText({ jewelKey, seed: 100, conqueror: 'Zorath' }), 'zorath', 'poe1')!;
      const build = createEmptyBuild('poe1');
      build.level = 90; build.classId = 'Witch'; build.ascendancyId = 'Elementalist';
      build.items = { [item.id]: item };
      build.tree = { ...build.tree, treeVersion: '3_30', allocatedNodeIds: [54447, socket], socketedJewels: { [socket]: item.id } };
      build.skills = [{ id: 'main', label: 'Eye of Winter', enabled: true,
        gems: [{ instanceId: 'eye', gemId: 'poe1_eyeofwinter', level: 20, quality: 0, enabled: true }] }];
      build.mainSkillGroupId = 'main';
      const search = (): TimelessSeedSearchParams => ({ tree, allocatedNodeIds: build.tree.allocatedNodeIds,
        socketNodeId: socket, jewelKey, classId: 'Witch', ascendancyId: 'Elementalist', scope: 'allocated', exactSeed: 100,
        desiredMods: [{ modId: 524, weight: 1, minCount: 1 }], requiredAscendancyNotableId: 'abyss_special_ascendancy_notable_2' });
      const preview = searchTimelessJewelSeeds(search())[0]!;
      expect(preview.matchedCounts[524]).toBe(1);
      expect(preview.allocatedMatchedNotables).toBe(0);
      expect(preview.notableChanges.find(n => n.nodeId === ascNodeId)?.allocated).toBe(false);
      const naked = structuredClone(build); naked.tree.socketedJewels = {};
      const unallocated = calculateBuild(build);
      expect(unallocated.offence.totalDps).toBeGreaterThan(0);
      expect(unallocated.offence.totalDps).toBe(calculateBuild(naked).offence.totalDps);
      expect(runCalcSetup(build).timelessEval.suppressedNodeIds.has(ascNodeId)).toBe(false);

      build.tree.allocatedNodeIds.push(ascNodeId);
      const allocatedPreview = searchTimelessJewelSeeds(search())[0]!;
      expect(allocatedPreview.allocatedMatchedNotables).toBe(1);
      expect(allocatedPreview.notableChanges.find(n => n.nodeId === ascNodeId)?.allocated).toBe(true);
      expect(runCalcSetup(build).timelessEval.suppressedNodeIds.has(ascNodeId)).toBe(true);
      const expected = structuredClone(naked);
      expected.config.customMods = 'Projectiles have 5 metres maximum Direct Flight\n40% more Projectile Speed';
      const allocatedResult = calculateBuild(build);
      expect(allocatedResult.offence.totalDps).not.toBe(unallocated.offence.totalDps);
      expect(allocatedResult.offence.totalDps).toBe(calculateBuild(expected).offence.totalDps);
    } finally { if (previous) registerTimelessLutBuffer(shardKey, previous); }
  });

  it('resolves Zorath allocated paths first, fallback paths and selected ascendancy filters', () => {
    const miniature: PassiveTreeData = { ...tree, nodes: {
      1: { ...tree.nodes[socket]!, id: 1, kind: 'start', classStartId: 'Witch', adjacent: [2, 4] },
      2: { ...tree.nodes[socket]!, id: 2, kind: 'small', adjacent: [1, 3] },
      3: { ...tree.nodes[socket]!, id: 3, kind: 'small', adjacent: [2, 5] },
      4: { ...tree.nodes[socket]!, id: 4, kind: 'small', adjacent: [1, 5] },
      5: { ...tree.nodes[socket]!, id: 5, kind: 'jewel', adjacent: [3, 4] },
    } };
    expect(resolveTimelessZorathPath(miniature, 5, 'Witch', [1, 2, 3, 5])).toEqual([2, 3]);
    expect(resolveTimelessZorathPath(miniature, 5, 'Witch', [])).toEqual([4]);
    expect(resolveTimelessJewelLutFiles({ jewelKey: 'gloriousVanity', socketNodeId: -1 })).toEqual([]);
    expect(resolveTimelessJewelLutFiles({ jewelKey: 'reclaimedMalevolence', socketNodeId: socket, tree, classId: 'Witch', allocatedNodeIds: allocated })[0]).toBe('r2:abyss-zorath/ascendancy.bin');
  });

  it('counts allocated Devotion-contributing notables for a pseudo-stat search', () => {
    const [result] = searchTimelessJewelSeeds({
      ...params('militantFaith'),
      socketNodeId: 6230,
      allocatedNodeIds: [6230, 1006],
      scope: 'allocated',
      exactSeed: 2000,
      desiredMods: [{ modId: -4, weight: 1 }],
    });
    expect(result).toMatchObject({
      totalScore: 5,
      matchedCounts: { [-4]: 5 },
      totalMatchedNotables: 1,
      allocatedMatchedNotables: 1,
    });
    expect(result?.notableChanges).toContainEqual(expect.objectContaining({
      nodeId: 1006,
      stats: ['+5 to Devotion'],
    }));
  });

  it('counts total Strength, Dexterity and Devotion points and builds Devotion variants with bounded batch Trade filters', () => {
    const small = Object.values(tree.nodes).find(n => n.kind === 'small' && !n.ascendancyId && (n.x - tree.nodes[socket]!.x) ** 2 + (n.y - tree.nodes[socket]!.y) ** 2 < 1800 ** 2)!;
    for (const [key, id] of [['lethalPride', -2], ['brutalRestraint', -3], ['militantFaith', -4]] as const) {
      const search = { ...params(key), allocatedNodeIds: new Set([...allocated, small.id]), scope: 'allocated' as const, desiredMods: [{ modId: id, weight: 1, minCount: 1 }], exactSeed: data.jewels[key].minSeed };
      const result = searchTimelessJewelSeeds(search)[0]!;
      expect(result.matchedCounts[id]).toBeGreaterThan(0);
      expect(result.totalScore).toBe(result.matchedCounts[id]);
    }
    expect(listMilitantFaithDevotionMods('zh-TW')).toHaveLength(16);
    expect(listZorathAscendancyNotables('zh-CN')).toHaveLength(4);
    const text = buildTimelessJewelItemText({ jewelKey: 'militantFaith', seed: 2000, conqueror: 'Dominus', devotionVariant1: 2, devotionVariant2: 7 });
    expect(text).toContain('4% increased Totem Damage per 10 Devotion');
    const query = JSON.parse(buildTimelessTradeQueryJson({ jewelKey: 'militantFaith', seeds: Array.from({ length: 100 }, (_, i) => 2000 + i), conqueror: 'any', devotionVariantIds: [2, 7] }).queryJson).query;
    expect(query.stats[0].filters).toHaveLength(180);
    expect(new Set(query.stats[0].filters.map((f: { id: string }) => f.id)).size).toBe(3);
    expect(query.stats[1].filters.map((f: { id: string }) => f.id)).toEqual(['explicit.stat_2566390555', 'explicit.stat_1910205563']);
  });

  it('loads compressed R2 shards once per key, refreshes LRU access and never evicts classic tables', async () => {
    const classic = getTimelessLutBuffer(data.jewels.lethalPride.file)!;
    const compressed = (await import('node:zlib')).deflateRawSync(Uint8Array.of(5, 6, 7));
    const fetchMock = vi.fn(async (_url: string) => new Response(compressed));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await Promise.all([loadTimelessLutBuffer('r2:gv/test-load.bin', 'https://example.test/data'), loadTimelessLutBuffer('r2:gv/test-load.bin', 'https://example.test/data')]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![0]).toBe('https://example.test/api/timeless-lut/gv/test-load.bin');
      expect(getTimelessLutBuffer('r2:gv/test-load.bin')).toEqual(Uint8Array.of(5, 6, 7));
      for (let i = 0; i < 16; i++) registerTimelessLutBuffer(`r2:gv/lru-${i}.bin`, Uint8Array.of(i));
      getTimelessLutBuffer('r2:gv/lru-0.bin'); registerTimelessLutBuffer('r2:gv/lru-16.bin', Uint8Array.of(16));
      expect(getTimelessLutBuffer('r2:gv/lru-1.bin')).toBeNull();
      expect(getTimelessLutBuffer('r2:gv/lru-0.bin')).not.toBeNull();
      expect(getTimelessLutBuffer(data.jewels.lethalPride.file)).toBe(classic);
      expect(await loadTimelessLutBuffer('r2:gv/../bad.bin')).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('Timeless R2 gateway and complete trilingual catalogue', () => {
  it('validates keys, streams GET, serves cached HEAD, and handles missing bindings and objects', async () => {
    const gatewayModule = '../../../../apps/web/functions/api/timeless-lut/[[key]].ts';
    const { onRequest } = await import(gatewayModule);
    const store = new Map<string, Response>();
    const pending: Promise<unknown>[] = [];
    const cache = { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, v: Response) => { store.set(r.url, v); } };
    vi.stubGlobal('caches', { default: cache });
    const get = vi.fn(async () => ({ body: new Response(Uint8Array.of(1, 2, 3)).body!, httpEtag: '"fixture"' }));
    const context = (method = 'GET', key: string | string[] = ['gv', 'socket-26725.bin']) => ({ request: new Request('https://example.test/api/timeless-lut/gv/socket-26725.bin?ignored=1', { method }), params: { key }, env: { TIMELESS_LUTS: { get } }, waitUntil: (p: Promise<unknown>) => { pending.push(p); } });
    try {
      expect((await onRequest(context('OPTIONS'))).status).toBe(204);
      expect((await onRequest(context('GET', 'gv/../secret.bin'))).status).toBe(400);
      expect((await onRequest(context('POST'))).status).toBe(405);
      expect((await onRequest({ ...context(), env: {} })).status).toBe(503);
      expect((await onRequest({ ...context(), env: { TIMELESS_LUTS: { get: async () => null } } })).status).toBe(404);
      const response = await onRequest(context());
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
      expect(response.headers.get('ETag')).toBe('"fixture"');
      expect(response.headers.get('Cache-Control')).toContain('immutable');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
      await Promise.all(pending);
      const head = await onRequest(context('HEAD'));
      expect(head.status).toBe(200); expect(await head.text()).toBe('');
      expect(get).toHaveBeenCalledTimes(1);
      expect([...store.keys()]).toEqual(['https://example.test/api/timeless-lut/gv/socket-26725.bin']);
    } finally { vi.unstubAllGlobals(); }
  });

  it('localizes at least 95% of every jewel catalogue and all Devotion variants without markup', () => {
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      for (const key of [...keys, ...r2Keys]) {
        const mods = listSearchableTimelessMods(key, locale);
        const lines = mods.flatMap(m => m.statLines);
        expect(lines.length).toBeGreaterThan(0);
        expect(lines.join('\n')).not.toMatch(leaks);
        expect(lines.filter(l => /[\u3400-\u9fff]/.test(l)).length / lines.length, `${key}/${locale}`).toBeGreaterThanOrEqual(0.95);
        expect(getPopularTimelessModPresets(key, locale).length).toBeGreaterThan(0);
      }
      const labels = read<{ abyssNotableNames: Record<string, string> }>('poe1-timeless-jewels.json').abyssNotableNames;
      for (const label of Object.values(labels)) expect(localizeStatLine(label, locale), label).toMatch(/[\u3400-\u9fff]/);
      for (const mod of listMilitantFaithDevotionMods(locale)) {
        expect(mod.localizedStatLine).toMatch(/[\u3400-\u9fff]/);
        expect(mod.localizedStatLine).not.toMatch(leaks);
      }
      for (const notable of listZorathAscendancyNotables(locale)) {
        expect(notable.name).toMatch(/[\u3400-\u9fff]/);
        expect(notable.stats.join(' ')).not.toMatch(leaks);
      }
    }
  });

  it.each([
    ['lethalPride', -2, 10000, 4],
    ['brutalRestraint', -3, 500, 4],
    ['militantFaith', -4, 2000, 5],
  ] as const)('scores small-only allocated nodes for %s', (jewelKey, pseudoId, exactSeed, expected) => {
    const options = { ...params(jewelKey), socketNodeId: 26725, allocatedNodeIds: [26725, 864],
      scope: 'allocated' as const, exactSeed, desiredMods: [{ modId: pseudoId, weight: 1, minCount: 2 }] };
    const matches = searchTimelessJewelSeeds(options);
    expect(matches[0]?.matchedCounts[pseudoId]).toBe(expected);
    expect(searchTimelessJewelSeeds({ ...options, selectedNodeIds: [] })).toEqual([]);
    expect(searchTimelessJewelSeeds({ ...options, desiredMods: [] })).toHaveLength(1);
  });

  it('lists every keystone in radius with allocated keystones first', () => {
    const match = searchTimelessJewelSeeds({ ...params('lethalPride'), socketNodeId: 6230,
      allocatedNodeIds: [6230, 50288, 45175], conqueror: 'any', desiredMods: [], exactSeed: 10000 })[0]!;
    expect(match.keystoneReplaces?.map(change => change.targetKeystoneNodeId).slice(0, 2).sort()).toEqual([45175, 50288]);
    expect(match.keystoneReplace).toEqual(match.keystoneReplaces?.[0]);
  });

  it('keeps pinned active and search shards resident through LRU pressure', () => {
    const active = 'r2:gv/pinned-active.bin', search = 'r2:gv/pinned-search.bin';
    const release = pinTimelessLutKeys([active, search]);
    try {
      registerTimelessLutBuffer(active, Uint8Array.of(1));
      for (let i = 0; i < 17; i++) registerTimelessLutBuffer('r2:gv/pressure-' + i + '.bin', Uint8Array.of(i));
      registerTimelessLutBuffer(search, Uint8Array.of(2));
      expect(getTimelessLutBuffer(active)).toEqual(Uint8Array.of(1));
      expect(getTimelessLutBuffer(search)).toEqual(Uint8Array.of(2));
    } finally { release(); }
  });

  it('handles selectedNodeIds empty/dedup/order-independent filtering without polluting smallPoints pseudo-stats (Total Str/Dex/Devotion)', () => {
    const targetSocket = 26725;
    const oneNotable = 861;
    const minimalAlloc = new Set([targetSocket, oneNotable]);

    // Empty selectedNodeIds must return [] strictly (never fall back to all_in_radius)
    expect(
      searchTimelessJewelSeeds({
        ...params('lethalPride'),
        socketNodeId: targetSocket,
        allocatedNodeIds: minimalAlloc,
        scope: 'allocated',
        selectedNodeIds: [],
        desiredMods: [],
      }),
    ).toEqual([]);

    // Order-independent & deduplicated selectedNodeIds produce identical results and cache keys
    const allInSocket = searchTimelessJewelSeeds({
      ...params('lethalPride'),
      socketNodeId: targetSocket,
      allocatedNodeIds: minimalAlloc,
      scope: 'all_in_radius',
      desiredMods: [],
      exactSeed: 10000,
    })[0]!;
    const subsetIds = allInSocket.notableChanges.slice(0, 2).map(c => c.nodeId);
    expect(subsetIds.length).toBe(2);
    const orderedA = searchTimelessJewelSeeds({
      ...params('lethalPride'),
      socketNodeId: targetSocket,
      allocatedNodeIds: minimalAlloc,
      scope: 'allocated',
      selectedNodeIds: [subsetIds[0]!, subsetIds[1]!, subsetIds[0]!],
      desiredMods: [],
      exactSeed: 10000,
    });
    const orderedB = searchTimelessJewelSeeds({
      ...params('lethalPride'),
      socketNodeId: targetSocket,
      allocatedNodeIds: minimalAlloc,
      scope: 'allocated',
      selectedNodeIds: [subsetIds[1]!, subsetIds[0]!],
      desiredMods: [],
      exactSeed: 10000,
    });
    expect(orderedA).toEqual(orderedB);
    expect(orderedA[0]!.notableChanges.map(c => c.nodeId).sort((a, b) => a - b)).toEqual(
      [...subsetIds].sort((a, b) => a - b),
    );

    // Pseudo-stat scoring across Lethal Pride (-2), Brutal Restraint (-3), Militant Faith (-4):
    // with `scope: 'allocated'` and zero allocated small nodes, selectedNodeIds must NOT add unallocated radius small nodes!
    for (const [jewelKey, pseudoId, seed] of [
      ['lethalPride', -2, 10000],
      ['brutalRestraint', -3, 500],
      ['militantFaith', -4, 2000],
    ] as const) {
      const allocBaseline = searchTimelessJewelSeeds({
        ...params(jewelKey),
        socketNodeId: targetSocket,
        allocatedNodeIds: minimalAlloc,
        scope: 'allocated',
        desiredMods: [{ modId: pseudoId, weight: 1, minCount: 0 }],
        exactSeed: seed,
      })[0]!;
      const explicitAllocatedSmall = searchTimelessJewelSeeds({
        ...params(jewelKey),
        socketNodeId: targetSocket,
        allocatedNodeIds: minimalAlloc,
        scope: 'allocated',
        selectedNodeIds: [oneNotable],
        desiredMods: [{ modId: pseudoId, weight: 1, minCount: 0 }],
        exactSeed: seed,
      })[0]!;
      const allRadiusSmall = searchTimelessJewelSeeds({
        ...params(jewelKey),
        socketNodeId: targetSocket,
        allocatedNodeIds: minimalAlloc,
        scope: 'all_in_radius',
        selectedNodeIds: [oneNotable],
        desiredMods: [{ modId: pseudoId, weight: 1, minCount: 0 }],
        exactSeed: seed,
      })[0]!;
      expect(explicitAllocatedSmall.totalScore).toBe(allocBaseline.totalScore);
      expect(allRadiusSmall.totalScore).toBeGreaterThan(explicitAllocatedSmall.totalScore);

      // When minCount exceeds actual allocated + notable pseudo-stat points, seed must be filtered out
      const blockedByMinCount = searchTimelessJewelSeeds({
        ...params(jewelKey),
        socketNodeId: targetSocket,
        allocatedNodeIds: minimalAlloc,
        scope: 'allocated',
        selectedNodeIds: [oneNotable],
        desiredMods: [{ modId: pseudoId, weight: 1, minCount: explicitAllocatedSmall.totalScore + 1 }],
        exactSeed: seed,
      });
      expect(blockedByMinCount).toEqual([]);
    }
  });

  it('enforces Tencent CN batch trade URL length safety budget (<= 4600 chars) even for Militant Faith any-conqueror + Devotion variants', () => {
    const tenSeeds = [2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009];
    const devotionIds = listMilitantFaithDevotionMods('zh-CN')
      .filter(m => m.id !== 1)
      .slice(0, 2)
      .map(m => m.id);
    const worstCase = buildTimelessTradeQueryJson({
      jewelKey: 'militantFaith',
      seeds: tenSeeds,
      conqueror: 'any',
      realm: 'tencent',
      league: 'standard',
      status: 'securable',
      devotionVariantIds: devotionIds,
    });
    expect(worstCase.tradeUrl.length).toBeLessThanOrEqual(TENCENT_TRADE_URL_MAX_LEN);
    expect(worstCase.includedSeedCount).toBeGreaterThanOrEqual(1);
    expect(worstCase.includedSeedCount).toBeLessThanOrEqual(tenSeeds.length);
    const parsed = JSON.parse(worstCase.queryJson);
    expect(parsed.query.stats[0].filters).toHaveLength(worstCase.includedSeedCount * 3);
    expect(parsed.query.stats[1].filters).toHaveLength(2);
  });
});

describe('PoE 1 Legion / Timeless Trade end-to-end query contract', () => {
  const EXPECTED_PAIR_MAP: Record<SearchableTimelessJewelKey, { en: [string, string]; cn: [string, string]; conquerors: string[] }> = {
    lethalPride: { en: ['Lethal Pride', 'Timeless Jewel'], cn: ['致命的骄傲', '永恒珠宝'], conquerors: ['kaom', 'rakiata', 'akoya'] },
    brutalRestraint: { en: ['Brutal Restraint', 'Timeless Jewel'], cn: ['残酷的约束', '永恒珠宝'], conquerors: ['balbala', 'asenath', 'nasima'] },
    militantFaith: { en: ['Militant Faith', 'Timeless Jewel'], cn: ['好战的信仰', '永恒珠宝'], conquerors: ['dominus', 'maxarius', 'avarius'] },
    elegantHubris: { en: ['Elegant Hubris', 'Timeless Jewel'], cn: ['优雅的狂妄', '永恒珠宝'], conquerors: ['cadiro', 'victario', 'caspiro'] },
    heroicTragedy: { en: ['Heroic Tragedy', 'Timeless Jewel'], cn: ['英勇悲剧', '永恒珠宝'], conquerors: ['vorana', 'uhtred', 'medved'] },
    gloriousVanity: { en: ['Glorious Vanity', 'Timeless Jewel'], cn: ['光彩夺目', '永恒珠宝'], conquerors: ['doryani', 'xibaqua', 'ahuana'] },
    festeringVengeance: { en: ['Festering Vengeance', 'Murderous Eye Jewel'], cn: ['溃烂复仇', '凶残之凝珠宝'], conquerors: ['tecrod'] },
    extinguishingGrasp: { en: ['Extinguishing Grasp', 'Searching Eye Jewel'], cn: ['熄灭之握', '锐利之凝珠宝'], conquerors: ['ulaman'] },
    balefulDominion: { en: ['Baleful Dominion', 'Hypnotic Eye Jewel'], cn: ['噩兆统御', '安睡之凝珠宝'], conquerors: ['kurgal'] },
    destructiveAspiration: { en: ['Destructive Aspiration', 'Ghastly Eye Jewel'], cn: ['毁灭渴望', '苍白之凝珠宝'], conquerors: ['amanamu'] },
    reclaimedMalevolence: { en: ['Reclaimed Malevolence', 'Assembled Eye Jewel'], cn: ['再造恶意', '聚合之凝珠宝'], conquerors: ['zorath'] },
  };

  it.each(keys)('%s real LUT search -> single & batch Trade URL/JSON round-trip across Intl & Tencent CN', key => {
    const matches = searchTimelessJewelSeeds(params(key));
    expect(matches.length).toBe(10);
    const topSeeds = matches.map(m => m.seed);
    const expected = EXPECTED_PAIR_MAP[key];

    for (const realm of ['tencent', 'intl'] as const) {
      for (const league of ['current', 'standard'] as const) {
        const expectedBase =
          realm === 'tencent'
            ? league === 'standard'
              ? 'https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85'
              : 'https://poe.game.qq.com/trade/search'
            : league === 'standard'
              ? 'https://www.pathofexile.com/trade/search/Standard'
              : 'https://www.pathofexile.com/trade/search';
        const expectedPair = realm === 'tencent' ? expected.cn : expected.en;

        // 1. Single-seed specific conqueror check across every active conqueror of the jewel
        for (const conqueror of expected.conquerors) {
          const single = buildTimelessTradeQueryJson({
            jewelKey: key,
            seeds: [topSeeds[0]!],
            conqueror,
            realm,
            league,
          });
          expect(single.tradeBaseUrl).toBe(expectedBase);
          expect(single.includedSeedCount).toBe(1);
          const url = new URL(single.tradeUrl);
          expect(`${url.origin}${url.pathname}`).toBe(expectedBase);
          const decoded = JSON.parse(url.searchParams.get('q')!);
          expect(decoded).toEqual(JSON.parse(single.queryJson));
          expect(decoded.query.name).toBe(expectedPair[0]);
          expect(decoded.query.type).toBe(expectedPair[1]);
          expect(decoded.query.status.option).toBe(realm === 'tencent' ? 'securable' : 'any');
          expect(decoded.sort).toEqual({ price: 'asc' });
          expect(decoded.query.stats).toHaveLength(1);
          expect(decoded.query.stats[0]).toEqual({
            type: 'count',
            value: { min: 1 },
            filters: [
              {
                id: `explicit.pseudo_timeless_jewel_${conqueror}`,
                value: { min: topSeeds[0], max: topSeeds[0] },
                disabled: false,
              },
            ],
          });
        }

        // 2. Batch top-10 with conqueror='any' (verifying rank order & Tencent URL length budget)
        const batch = buildTimelessTradeQueryJson({
          jewelKey: key,
          seeds: topSeeds,
          conqueror: 'any',
          realm,
          league,
          ...(realm === 'intl' ? { status: 'online' as const } : {}),
        });
        if (realm === 'tencent') {
          expect(batch.tradeUrl.length).toBeLessThanOrEqual(TENCENT_TRADE_URL_MAX_LEN);
        }
        const batchUrl = new URL(batch.tradeUrl);
        const batchPayload = JSON.parse(batchUrl.searchParams.get('q')!);
        expect(batchPayload).toEqual(JSON.parse(batch.queryJson));
        expect(batchPayload.query.status.option).toBe(realm === 'tencent' ? 'securable' : 'online');
        const filters = batchPayload.query.stats[0].filters as Array<{ id: string; value: { min: number; max: number }; disabled: boolean }>;
        expect(filters).toHaveLength(batch.includedSeedCount * expected.conquerors.length);
        const expectedSeeds = topSeeds.slice(0, batch.includedSeedCount);
        const emittedSeeds: number[] = [];
        for (let i = 0; i < filters.length; i += expected.conquerors.length) {
          const group = filters.slice(i, i + expected.conquerors.length);
          const seed = group[0]!.value.min;
          emittedSeeds.push(seed);
          expect(group.map(f => f.id)).toEqual(expected.conquerors.map(c => `explicit.pseudo_timeless_jewel_${c}`));
          for (const f of group) {
            expect(f.value).toEqual({ min: seed, max: seed });
            expect(f.disabled).toBe(false);
          }
        }
        expect(emittedSeeds).toEqual(expectedSeeds);
      }
    }
  });

  it('builds Militant Faith Trade queries for 0, 1, 2, duplicate, and all 16 Devotion variants', () => {
    const seeds = searchTimelessJewelSeeds(params('militantFaith')).slice(0, 5).map(m => m.seed);
    const allDevotion = listMilitantFaithDevotionMods('en');
    expect(allDevotion).toHaveLength(16);
    expect(new Set(allDevotion.map(d => d.tradeStatId)).size).toBe(16);

    const noDev = JSON.parse(buildTimelessTradeQueryJson({ jewelKey: 'militantFaith', seeds, realm: 'tencent' }).queryJson);
    expect(noDev.query.stats).toHaveLength(1);

    const oneDev = JSON.parse(
      buildTimelessTradeQueryJson({ jewelKey: 'militantFaith', seeds, realm: 'tencent', devotionVariantIds: [allDevotion[0]!.id] }).queryJson,
    );
    expect(oneDev.query.stats).toHaveLength(2);
    expect(oneDev.query.stats[1]).toEqual({
      type: 'and',
      filters: [{ id: allDevotion[0]!.tradeStatId, disabled: false }],
    });

    // Duplicate selection (user picks same Devotion mod in both dropdowns) must deduplicate cleanly
    const dedupDev = JSON.parse(
      buildTimelessTradeQueryJson({
        jewelKey: 'militantFaith',
        seeds,
        realm: 'intl',
        devotionVariantIds: [allDevotion[2]!.id, allDevotion[2]!.id],
      }).queryJson,
    );
    expect(dedupDev.query.stats[1].filters).toEqual([{ id: allDevotion[2]!.tradeStatId, disabled: false }]);

    // Every Devotion variant emits a valid explicit.stat_* filter ID
    for (const mod of allDevotion) {
      const q = JSON.parse(
        buildTimelessTradeQueryJson({
          jewelKey: 'militantFaith',
          seeds: [seeds[0]!],
          conqueror: 'Dominus',
          realm: 'tencent',
          devotionVariantIds: [mod.id],
        }).queryJson,
      );
      expect(q.query.stats[1].filters).toEqual([{ id: mod.tradeStatId, disabled: false }]);
      expect(mod.tradeStatId).toMatch(/^explicit\.stat_\d+$/);
    }

    expect(() =>
      buildTimelessTradeQueryJson({ jewelKey: 'militantFaith', seeds: [seeds[0]!], devotionVariantIds: [999] }),
    ).toThrow(RangeError);
  });

  it.each(r2Keys)('%s emits exact official EN/CN (name, type) pairs and conqueror seed stat IDs', key => {
    const desc = data.jewels[key];
    const expected = EXPECTED_PAIR_MAP[key];
    for (const realm of ['intl', 'tencent'] as const) {
      const built = buildTimelessTradeQueryJson({
        jewelKey: key,
        seeds: [desc.minSeed, desc.maxSeed],
        conqueror: 'any',
        realm,
        league: 'standard',
      });
      const url = new URL(built.tradeUrl);
      const payload = JSON.parse(url.searchParams.get('q')!);
      expect(payload).toEqual(JSON.parse(built.queryJson));
      const [name, type] = realm === 'tencent' ? expected.cn : expected.en;
      expect(payload.query.name).toBe(name);
      expect(payload.query.type).toBe(type);
      expect(payload.query.status.option).toBe(realm === 'tencent' ? 'securable' : 'any');
      const ids = [...new Set((payload.query.stats[0].filters as Array<{ id: string }>).map(f => f.id))];
      expect(ids).toEqual(expected.conquerors.map(c => `explicit.pseudo_timeless_jewel_${c}`));
    }
  });

  it('caps Intl batch queries at 180 filters, packs Tencent CN <= 4600 chars, and rejects invalid seeds', () => {
    const hundredSeeds = Array.from({ length: 100 }, (_, i) => 10000 + i);
    const intl = buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: hundredSeeds, conqueror: 'any', realm: 'intl' });
    expect(intl.includedSeedCount).toBe(60);
    expect(JSON.parse(intl.queryJson).query.stats[0].filters).toHaveLength(180);

    const cn = buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: hundredSeeds, conqueror: 'any', realm: 'tencent' });
    expect(cn.tradeUrl.length).toBeLessThanOrEqual(TENCENT_TRADE_URL_MAX_LEN);
    expect(cn.includedSeedCount).toBeGreaterThanOrEqual(1);
    expect(cn.includedSeedCount).toBeLessThan(60);
    const cnFilters = JSON.parse(cn.queryJson).query.stats[0].filters as Array<{ value: { min: number } }>;
    expect(cnFilters).toHaveLength(cn.includedSeedCount * 3);
    expect(cnFilters[0]!.value.min).toBe(10000);
    expect(cnFilters[cnFilters.length - 1]!.value.min).toBe(10000 + cn.includedSeedCount - 1);

    expect(() => buildTimelessTradeQueryJson({ jewelKey: 'lethalPride', seeds: [9999] })).toThrow(RangeError);
    expect(() => buildTimelessTradeQueryJson({ jewelKey: 'elegantHubris', seeds: [2001] })).toThrow(RangeError);
    expect(() => buildTimelessTradeQueryJson({ jewelKey: 'brutalRestraint', seeds: [8001] })).toThrow(RangeError);
    expect(() => buildTimelessTradeQueryJson({ jewelKey: 'reclaimedMalevolence', seeds: [99] })).toThrow(RangeError);
  });
});
