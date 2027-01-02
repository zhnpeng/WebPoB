import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import type { PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import { POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS } from '@webpob/i18n';
import {
  listPoe2SearchableTimelessMods,
  listPoe2TimelessFinderJewels,
  parseTimelessJewel,
  runCalcSetup,
} from '@webpob/calc';
import {
  createEmptyBuild,
  findShortestPathToNode,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import {
  buildPoe2FinderItemText,
  canApplyExactPoe2TimelessSeed,
  choosePoe2TimelessFinderSocket,
  createPoe2TimelessJewelItem,
  detectEquippedPoe2TimelessJewel,
  equipPoe2TimelessFinderItem,
  extractPoe2TimelessDesecratedPassiveGrants,
  extractPoe2TimelessDesecratedPassiveGrantsRaw,
  evaluatePoe2TimelessSearchGuard,
  filterPoe2TimelessMods,
  getPoe2ActiveAllocatedNodeSet,
  listPoe2FinderSocketOptions,
  listPoe2TimelessRadiusNotables,
  parsePoe2TimelessJewelPaste,
  resolveInitialPoe2FinderMode,
  summarizePoe2TimelessMatchedEffects,
} from './poe2TimelessFinderHelpers';
import { buildPoe2TimelessPreviewBuild } from './poe2TimelessCanvasPreview';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../../public/data');
const readData = <T,>(file: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;

let tree10: PassiveTreeData;
let dataset: TimelessJewelDataset;

beforeAll(() => {
  tree10 = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json'));
  registerTreeData(tree10);
  dataset = readData<TimelessJewelDataset>('poe2-timeless-jewels.json');
});

beforeEach(() => {
  registerTimelessJewelData('poe2', dataset);
});

afterEach(() => {
  registerTimelessJewelData('poe2', null);
});

describe('PoE 2 Timeless Jewel Finder Helpers', () => {
  it.each(['best_dps', 'best_ehp'] as const)('allows %s without user-selected modifiers', mode => {
    expect(evaluatePoe2TimelessSearchGuard({
      mode, jewelKey: 'heroicTragedy', desired: [], minimum: 100, exactSeed: '',
    })).toEqual({ allowed: true, effectiveMinTotalWeight: -Infinity });
  });

  it.each([
    [
      'Item Class: Jewels\r\nRarity: Unique\r\nUndying Hate\r\nTimeless Jewel\r\n--------\r\nGlorifying the defilement of 712 souls in tribute to Amanamu\r\nOne Conquered Notable Passive Skill becomes Kingslayer (desecrated)',
      'undyingHate', 'Amanamu', ['Kingslayer'],
    ],
    [
      '稀 有 度: 传奇\n不朽之恨\n永恒珠宝\n--------\n赞颂以阿曼娜姆之名亵渎的 712 个灵魂 范围内的天赋被深渊抑制 渎灵会使物品不稳定。\n一个被抑制的核心天赋变为 弑君者',
      'undyingHate', 'Amanamu', ['Kingslayer'],
    ],
    [
      '稀有度: 傳奇\n英雄悲劇\n永恆珠寶\n--------\n緬懷712個梅德韋德血脈值得歌頌的事蹟',
      'heroicTragedy', 'Medved', [],
    ],
  ])('parses localized game paste %s', (raw, jewelKey, conqueror, desecratedOverrideNames) => {
    expect(parsePoe2TimelessJewelPaste(raw, dataset)).toEqual({ jewelKey, seed: 712, conqueror, desecratedOverrideNames, desecratedPassiveGrants: [] });
  });

  it('parses PoB2 item text and its ordered overrides before finder data loads', () => {
    const item = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate', seed: 30977, conqueror: 'Tecrod', desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'], dataset,
    });
    expect(parsePoe2TimelessJewelPaste(item.rawText!, null)).toEqual({
      jewelKey: 'undyingHate', seed: 30977, conqueror: 'Tecrod', desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
      desecratedPassiveGrants: [],
    });
  });

  it.each([
    ['en', 'Rarity: Unique\nUndying Hate\nTimeless Jewel\nGlorifying the defilement of 712 souls in tribute to Tecrod'],
    ['zhCn', '稀有度: 传奇\n不朽之恨\n永恒珠宝\n赞颂以特克罗之名亵渎的 712 个灵魂'],
    ['zhTw', '稀有度: 傳奇\n不朽恨意\n永恆珠寶\n贊頌以特克羅之名褻瀆的 712 個靈魂'],
  ] as const)('round-trips the full passive grant catalog from a %s paste', (language, headers) => {
    const lines = POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.map(grant => grant[language].replace('{0}', String(grant.max)));
    const expected = POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.map(grant => grant.en.replace('{0}', String(grant.max)));
    const parsed = parsePoe2TimelessJewelPaste([headers, ...lines].join('\n'), dataset)!;
    expect(parsed).toMatchObject({ jewelKey: 'undyingHate', conqueror: 'Tecrod', seed: 712, desecratedPassiveGrants: expected });
    const item = createPoe2TimelessJewelItem({ ...parsed, dataset });
    expect(item.modLines?.filter(line => line.desecrated).map(line => line.line.toLowerCase())).toEqual(expected.map(line => line.toLowerCase()));
    expect(parsePoe2TimelessJewelPaste(item.rawText!, dataset)).toEqual(parsed);
  });

  it('deduplicates identical grants while keeping distinct rolls, Notable grants and provenance', () => {
    const tribute = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const different = 'Conquered Attribute Passive Skills also grant +4 to Tribute';
    const notable = 'Conquered Notable Passive Skills also grant +13 to Intelligence';
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      ...[tribute, tribute, different, notable].map(line => '{desecrated}' + line),
      '{unscalable}{desecrated}' + armour,
    ].join('\n');
    const parsed = parsePoe2TimelessJewelPaste(raw, dataset)!;
    const grants = [tribute, different, notable, '{unscalable}' + armour];
    expect(parsed.desecratedPassiveGrants).toEqual(grants);
    const params = { ...parsed, dataset };
    const text = buildPoe2FinderItemText(params);
    expect(text.split('\n').filter(line => line.includes('Skills also grant'))).toEqual([
      '{desecrated}' + tribute,
      '{desecrated}' + different,
      '{desecrated}' + notable,
      '{unscalable}{desecrated}' + armour,
    ]);
    const item = createPoe2TimelessJewelItem(params);
    expect(item.modLines?.find(mod => mod.line === armour)).toMatchObject({ desecrated: true, unscalable: true });
    expect(extractPoe2TimelessDesecratedPassiveGrants(item)).toEqual(grants);
  });

  it('reads provenance from active structured records with the same grant text', () => {
    const grant = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const item = createPoe2TimelessJewelItem({ jewelKey: 'undyingHate', seed: 100, conqueror: 'Amanamu', dataset });
    item.variant = 1;
    item.explicits.push('{variant:1}' + grant, grant, '{variant:2}' + grant);
    item.modLines?.push(
      { bucket: 'explicit', line: '{variant:2}' + grant, fractured: true },
      { bucket: 'explicit', line: '{variant:1}' + grant, unscalable: true },
      { bucket: 'explicit', line: grant },
    );
    expect(extractPoe2TimelessDesecratedPassiveGrants(item)).toEqual(['{unscalable}' + grant, grant]);
  });

  it.each([
    '',
    'Rarity: Unique\nLethal Pride\nTimeless Jewel\nImplicits: 0\nCommanded leadership over 10000 warriors under Kaom\nHistoric',
    'Rarity: Unique\nHeroic Tragedy\nTimeless Jewel\nRadius: Large\nImplicits: 0\nRemembrancing 712 songworthy deeds by the line of Vorana\nHistoric',
    'Rarity: Rare\nTest Jewel\nRuby\nImplicits: 0\n+10 to Strength',
    'Rarity: Unique\nHeroic Tragedy\nTimeless Jewel\nImplicits: 0\nRemembrancing 99 songworthy deeds by the line of Vorana',
    'Rarity: Unique\nHeroic Tragedy\nTimeless Jewel\nImplicits: 0\nRemembrancing 712 songworthy deeds by the line of Uhtred',
  ])('rejects invalid PoE 2 Timeless Jewel text %s', raw => {
    expect(parsePoe2TimelessJewelPaste(raw, dataset)).toBeNull();
  });

  it('discovers reachable sockets with landmarks, point costs, and weapon-set notable counts', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    const startId = tree10.classStartNodeIds[build.classId]!;
    build.tree.allocatedNodeIds = [startId];
    // Add one candidate notable of socket 344 into weapon set 1
    const sampleCandidate = dataset.poe2SolverByTree!['1_0']!.sockets['344']!.candidates[0]!;
    build.activeWeaponSet = 1;
    build.tree.weaponSet1NodeIds = [sampleCandidate];

    const activeSet = getPoe2ActiveAllocatedNodeSet(build);
    expect(activeSet.has(sampleCandidate)).toBe(true);

    const sockets = listPoe2FinderSocketOptions(build, tree10, 'zh-CN', dataset);
    expect(sockets.length).toBeGreaterThan(0);
    // Sinister sockets and basic-only sockets must not be returned
    expect(sockets.some(s => s.nodeId === 62152 || s.nodeId === 17788)).toBe(false);
    const s344 = sockets.find(s => s.nodeId === 344)!;
    expect(s344.allocatedNotableCount).toBe(1);
    expect(s344.pointsToAllocate).toBeGreaterThan(0);
    expect(s344.label).toContain('#344');

    const chosen = choosePoe2TimelessFinderSocket(sockets, 344);
    expect(chosen).toEqual({ socketNodeId: 344, scope: 'allocated' });
  });

  it('detects equipped PoE 2 Timeless Jewels including Undying Hate desecrated overrides', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds[build.classId]!, 344];

    const jewel = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate',
      seed: 12345,
      conqueror: 'Kurgal',
      desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
      dataset,
    });
    build.items[jewel.id] = jewel;
    build.tree.socketedJewels = { 344: jewel.id };

    const sockets = listPoe2FinderSocketOptions(build, tree10, 'en', dataset);
    const detected = detectEquippedPoe2TimelessJewel(build, sockets, 344);
    expect(detected).toEqual({
      socketNodeId: 344,
      jewelKey: 'undyingHate',
      conqueror: 'Kurgal',
      seed: 12345,
      desecratedOverrideNames: ['Spiritkeeper', 'Kingslayer'],
      desecratedPassiveGrants: [],
    });

    const notables = listPoe2TimelessRadiusNotables(tree10, 344, new Set([dataset.poe2SolverByTree!['1_0']!.sockets['344']!.candidates[0]!]), 'zh-CN', dataset);
    expect(notables.length).toBe(dataset.poe2SolverByTree!['1_0']!.sockets['344']!.candidates.length);
    expect(notables[0]!.allocated).toBe(true);
  });

  it('evaluates search guards, exact seed validation, and trilingual mod filtering cleanly', () => {
    expect(
      evaluatePoe2TimelessSearchGuard({
        jewelKey: 'heroicTragedy',
        desired: [],
        minimum: 0,
        exactSeed: '',
      }),
    ).toEqual({ allowed: false, reason: 'missing_desired_mods' });

    // Undying Hate override-target search allowed even without desired mods
    expect(
      evaluatePoe2TimelessSearchGuard({
        jewelKey: 'undyingHate',
        desired: [],
        minimum: 0,
        exactSeed: '',
        desecratedOverrideNames: ['Spiritkeeper'],
        requireDesecratedOverrideOnTarget: true,
      }),
    ).toEqual({ allowed: true, effectiveMinTotalWeight: 0 });

    // Exact seed bypasses positive minimum when desired is empty
    expect(
      evaluatePoe2TimelessSearchGuard({
        jewelKey: 'heroicTragedy',
        desired: [],
        minimum: 3,
        exactSeed: '1234',
      }),
    ).toEqual({ allowed: true, effectiveMinTotalWeight: 0, overriddenMinimum: 3 });

    // Mode-aware guards: effects mode ignores remembered exactSeed; exact mode requires exactSeed
    expect(resolveInitialPoe2FinderMode(undefined)).toBe('effects');
    expect(resolveInitialPoe2FinderMode(123)).toBe('exact');
    expect(
      evaluatePoe2TimelessSearchGuard({
        mode: 'effects',
        jewelKey: 'heroicTragedy',
        desired: [],
        minimum: 0,
        exactSeed: '12345',
      }),
    ).toEqual({ allowed: false, reason: 'missing_desired_mods' });
    expect(
      evaluatePoe2TimelessSearchGuard({
        mode: 'exact',
        jewelKey: 'heroicTragedy',
        desired: [],
        minimum: 0,
        exactSeed: '',
      }),
    ).toEqual({ allowed: false, reason: 'missing_exact_seed' });
    expect(
      evaluatePoe2TimelessSearchGuard({
        mode: 'exact',
        jewelKey: 'heroicTragedy',
        desired: [],
        minimum: 5,
        exactSeed: '1234',
      }),
    ).toEqual({ allowed: true, effectiveMinTotalWeight: 0, overriddenMinimum: 5 });

    const [ht, uh] = listPoe2TimelessFinderJewels('en', dataset);
    expect(canApplyExactPoe2TimelessSeed(ht, 'Vorana', '100')).toBe(true);
    expect(canApplyExactPoe2TimelessSeed(ht, 'any', '100')).toBe(false);
    expect(canApplyExactPoe2TimelessSeed(ht, 'Vorana', '99')).toBe(false);
    expect(canApplyExactPoe2TimelessSeed(uh, 'Amanamu', '30977')).toBe(true);
    expect(canApplyExactPoe2TimelessSeed(uh, 'Amanamu', '30978')).toBe(false);

    const mods = listPoe2SearchableTimelessMods('heroicTragedy', 'zh-CN', '1_0', dataset);
    expect(filterPoe2TimelessMods(mods, '能量护盾').some(m => m.id === 'kalguur_notable35')).toBe(true);
    expect(filterPoe2TimelessMods(mods, '焦土').some(m => m.id === 'kalguur_notable1')).toBe(true);
    expect(filterPoe2TimelessMods(mods, 'scorched fire').some(m => m.id === 'kalguur_notable1')).toBe(true);

    const summary = summarizePoe2TimelessMatchedEffects(
      { matchedCounts: { kalguur_notable35: 3, kalguur_notable16: 1, kalguur_notable1: 0 } },
      mods,
      ['kalguur_notable35', 'kalguur_notable16'],
    );
    expect(summary.map(p => [p.passiveId, p.count, p.requested])).toEqual([
      ['kalguur_notable35', 3, true],
      ['kalguur_notable16', 1, true],
    ]);
    expect(summary[0]!.statLines.length).toBeGreaterThan(0);
  });

  it('equips found PoE 2 Timeless Jewels with path allocation, historic limit enforcement, and in-place ID reuse', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds[build.classId]!];

    const first = createPoe2TimelessJewelItem({
      jewelKey: 'heroicTragedy',
      seed: 1234,
      conqueror: 'Vorana',
      dataset,
    });
    const afterFirst = equipPoe2TimelessFinderItem(build, 344, first, dataset);
    expect(afterFirst.tree.allocatedNodeIds).toContain(344);
    const firstId = afterFirst.tree.socketedJewels![344]!;
    expect(parseTimelessJewel(afterFirst.items[firstId]!, 'poe2')?.seed).toBe(1234);

    // Updating same jewel type in same socket reuses ID cleanly
    const updatedSame = createPoe2TimelessJewelItem({
      jewelKey: 'heroicTragedy',
      seed: 4321,
      conqueror: 'Olroth',
      dataset,
    });
    const afterUpdate = equipPoe2TimelessFinderItem(afterFirst, 344, updatedSame, dataset);
    expect(afterUpdate.tree.socketedJewels![344]).toBe(firstId);
    expect(parseTimelessJewel(afterUpdate.items[firstId]!, 'poe2')?.seed).toBe(4321);

    // Equipping a Timeless Jewel in another socket evicts socket 344 (Limited to: 1 Historic)
    const otherSocketId = Number(Object.keys(dataset.poe2SolverByTree!['1_0']!.sockets).find(id => Number(id) !== 344)!);
    const second = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate',
      seed: 5555,
      conqueror: 'Amanamu',
      dataset,
    });
    const afterEvict = equipPoe2TimelessFinderItem(afterUpdate, otherSocketId, second, dataset);
    expect(afterEvict.tree.socketedJewels![otherSocketId]).toBeDefined();
    expect(afterEvict.tree.socketedJewels![344]).toBeUndefined();

    // Sinister socket is rejected cleanly
    expect(() => equipPoe2TimelessFinderItem(build, 62152, first, dataset)).toThrow(RangeError);
  });

  it('preserves imported corrupted/implicit Timeless Jewels on reapply and keeps them in Build Stash when trying another seed', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds[build.classId]!, 344];

    const imported = {
      ...createPoe2TimelessJewelItem({
        jewelKey: 'undyingHate',
        seed: 20173,
        conqueror: 'Amanamu',
        id: 'imported-corrupted-uh',
        dataset,
      }),
      corrupted: true,
      implicits: ['+8% to Fire Resistance'],
    };
    build.items[imported.id] = imported;
    build.tree.socketedJewels = { 344: imported.id };

    // Reapplying the exact same seed/conqueror preserves the imported corrupted implicit item intact
    const sameSeedItem = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate',
      seed: 20173,
      conqueror: 'Amanamu',
      dataset,
    });
    const afterSame = equipPoe2TimelessFinderItem(build, 344, sameSeedItem, dataset);
    expect(afterSame.tree.socketedJewels![344]).toBe('imported-corrupted-uh');
    expect(afterSame.items['imported-corrupted-uh']?.corrupted).toBe(true);
    expect(afterSame.items['imported-corrupted-uh']?.implicits).toEqual(['+8% to Fire Resistance']);

    // Equipping a different seed mints a fresh ID and preserves the imported corrupted jewel in Build Stash
    const trialItem = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate',
      seed: 12345,
      conqueror: 'Amanamu',
      dataset,
    });
    const afterTrial = equipPoe2TimelessFinderItem(afterSame, 344, trialItem, dataset);
    const trialId = afterTrial.tree.socketedJewels![344]!;
    expect(trialId).not.toBe('imported-corrupted-uh');
    expect(afterTrial.items['imported-corrupted-uh']?.corrupted).toBe(true);
    expect(afterTrial.items['imported-corrupted-uh']?.implicits).toEqual(['+8% to Fire Resistance']);
    expect(parseTimelessJewel(afterTrial.items[trialId]!, 'poe2')?.seed).toBe(12345);
  });

  it('preserves legacy raw-only custom PoE 2 Timeless Jewels in Build Stash when changing seed', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds[build.classId]!, 344];

    const rawOnlyText = [
      'Rarity: UNIQUE',
      'Undying Hate',
      'Timeless Jewel',
      'Variant: Pre 1.0',
      'Variant: Current',
      'Selected Variant: 2',
      'Radius: Very Large',
      'Limited to: 1 Historic',
      'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      'Historic',
    ].join('\n');
    build.items['legacy-raw-uh'] = {
      id: 'legacy-raw-uh',
      name: 'Undying Hate',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [],
      rawText: rawOnlyText,
    };
    build.tree.socketedJewels = { 344: 'legacy-raw-uh' };

    // Applying a new seed must NOT overwrite legacy-raw-uh; original rawText stays intact in Build Stash
    const nextItem = createPoe2TimelessJewelItem({
      jewelKey: 'undyingHate',
      seed: 101,
      conqueror: 'Amanamu',
      dataset,
    });
    const afterChange = equipPoe2TimelessFinderItem(build, 344, nextItem, dataset);
    const newId = afterChange.tree.socketedJewels![344]!;
    expect(newId).not.toBe('legacy-raw-uh');
    expect(afterChange.items['legacy-raw-uh']?.rawText).toBe(rawOnlyText);
    expect(parseTimelessJewel(afterChange.items[newId]!, 'poe2')?.seed).toBe(101);
  });

  it('keeps the imported item in Build Stash when equipping over an inactive custom variant', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds.Ranger!, 344];
    const inactive = '{variant:2}12% increased Damage';
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1', 'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals', inactive,
    ].join('\n');
    const imported = parseItemText(raw, 'imp_item_1', 'poe2')!;
    expect(imported.explicits).not.toContain(inactive);
    build.items[imported.id] = imported;
    build.tree.socketedJewels = { 344: imported.id };
    const replacement = createPoe2TimelessJewelItem({ jewelKey: 'undyingHate', seed: 101, conqueror: 'Amanamu', dataset });
    const next = equipPoe2TimelessFinderItem(build, 344, replacement, dataset);
    const newId = next.tree.socketedJewels![344]!;
    expect(newId).not.toBe('imp_item_1');
    expect(parseTimelessJewel(next.items[newId]!, 'poe2')?.seed).toBe(101);
    expect(next.items.imp_item_1?.rawText).toBe(raw);
    expect(next.items.imp_item_1?.rawText).toContain(inactive);
  });

  it.each([712, 713])('preserves a jewel with passive grants in the stash when trial seed %s changes them', seed => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds.Ranger!, 344];
    const params = { jewelKey: 'undyingHate', conqueror: 'Tecrod', dataset } as const;
    const imported = createPoe2TimelessJewelItem({
      ...params, seed: 712, id: 'conquered-grant',
      desecratedPassiveGrants: ['Conquered Attribute Passive Skills also grant +5 to Tribute'],
    });
    build.items[imported.id] = imported;
    build.tree.socketedJewels = { 344: imported.id };

    const same = equipPoe2TimelessFinderItem(build, 344, createPoe2TimelessJewelItem({
      ...params, seed: 712, desecratedPassiveGrants: ['Conquered Attribute Passive Skills also grant +5 to Tribute'],
    }), dataset);
    expect(same.tree.socketedJewels?.[344]).toBe(imported.id);
    const trial = equipPoe2TimelessFinderItem(same, 344, createPoe2TimelessJewelItem({
      ...params, seed, desecratedPassiveGrants: ['Conquered Small Passive Skills also grant 4% increased Armour'],
    }), dataset);
    expect(trial.tree.socketedJewels?.[344]).not.toBe(imported.id);
    expect(trial.items[imported.id]).toEqual(imported);
    expect(detectEquippedPoe2TimelessJewel(trial, [{ nodeId: 344, allocated: true }], 344)).toMatchObject({
      seed, desecratedPassiveGrants: ['Conquered Small Passive Skills also grant 4% increased Armour'],
    });
  });

  it('equips the same deduplicated rolls and Tribute as Canvas while keeping the imported duplicates in the stash', () => {
    const socketNodeId = 38615;
    const build = createEmptyBuild('poe2');
    build.classId = 'Monk';
    build.tree.treeVersion = '1_0';
    const start = tree10.classStartNodeIds.Monk!;
    build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree10, new Set([start]), socketNodeId)];

    const plusFive = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const plusFour = plusFive.replace('+5', '+4');
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
      ...[plusFive, plusFive, plusFour].map(grant => '{desecrated}' + grant),
    ].join('\n');
    const imported = parseItemText(raw, 'imp_item_1', 'poe2')!;
    build.items[imported.id] = imported;
    build.tree.socketedJewels = { [socketNodeId]: imported.id };
    const tribute = (candidate: typeof build) => runCalcSetup(candidate).db.getEvalContext().stats.Tribute;
    expect(tribute(build)).toBe(32);
    expect(extractPoe2TimelessDesecratedPassiveGrantsRaw(imported)).toEqual([plusFive, plusFive, plusFour]);

    const desecratedPassiveGrants = extractPoe2TimelessDesecratedPassiveGrants(imported);
    expect(desecratedPassiveGrants).toEqual([plusFive, plusFour]);
    const preview = buildPoe2TimelessPreviewBuild(build, {
      socketNodeId, jewelKey: 'undyingHate', targetNodeIds: [],
      previewSeed: { seed: 100, conqueror: 'Amanamu', desecratedPassiveGrants },
    }, tree10, dataset)!;
    const equipped = equipPoe2TimelessFinderItem(build, socketNodeId, preview.previewItem, dataset, tree10);
    const equippedId = equipped.tree.socketedJewels![socketNodeId]!;
    expect(equippedId).not.toBe(imported.id);
    expect(equipped.items.imp_item_1).toEqual(imported);
    expect(extractPoe2TimelessDesecratedPassiveGrantsRaw(equipped.items.imp_item_1!)).toEqual([plusFive, plusFive, plusFour]);
    expect(extractPoe2TimelessDesecratedPassiveGrantsRaw(equipped.items[equippedId]!)).toEqual([plusFive, plusFour]);
    expect(tribute(preview.previewBuild)).toBe(27);
    expect(tribute(equipped)).toBe(27);
    expect(equipPoe2TimelessFinderItem(equipped, socketNodeId, preview.previewItem, dataset, tree10).tree.socketedJewels![socketNodeId])
      .toBe(equippedId);
  });

  it('emits each desecrated passive grant once in item text and preserves them in live canvas preview', () => {
    const grant = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const text = buildPoe2FinderItemText({
      jewelKey: 'undyingHate',
      seed: 12345,
      conqueror: 'Kurgal',
      desecratedPassiveGrants: [grant],
      dataset,
    });
    const matches = text.split('\n').filter(line => line.includes(grant));
    expect(matches).toEqual([`{desecrated}${grant}`]);

    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree10.classStartNodeIds.Ranger!, 344];
    const preview = buildPoe2TimelessPreviewBuild(
      build,
      {
        socketNodeId: 344,
        jewelKey: 'undyingHate',
        targetNodeIds: [],
        previewSeed: {
          seed: 12345,
          conqueror: 'Kurgal',
          desecratedPassiveGrants: [grant],
        },
      },
      tree10,
      dataset,
    );
    expect(preview).not.toBeNull();
    expect(preview!.previewItem.explicits.filter(line => line.includes(grant))).toHaveLength(1);
  });
});
