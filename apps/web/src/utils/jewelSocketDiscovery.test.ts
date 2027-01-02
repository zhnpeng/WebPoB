import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { encodeBuildToPobCode, importBuildFromCode, parseItemText } from '@webpob/codec';
import type { Item } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData } from '@webpob/data';
import {
  allocateAndSocketJewelInBuild,
  allocateJewelSocketInBuild,
  computeJewelSocketPointCost,
  isItemExclusivelyAtJewelSocket,
  isPoe1InvalidHistoricJewelSocket,
  resolveReusableSocketJewelId,
  socketJewelInBuild,
} from './itemBuildTransition';
import {
  canFitJewelInDiscoverableSocket,
  describeJewelEvictionConflict,
  findJewelSocketNearestLandmark,
  listDiscoverableJewelSockets,
} from './jewelSocketDiscovery';
import {
  clearJewelWorkshopSession,
  getPoe2WorkshopSessionDraft,
  savePoe2WorkshopSessionDraft,
} from './jewelWorkshopSession';
import { candidateDraft, materializeCandidate } from './tradeCandidate';

const poe1TreePayload = JSON.parse(
  readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8'),
);
const poe2TreePayload = JSON.parse(
  readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
);

registerTreeData(hydrateCompactTree(poe1TreePayload));
registerTreeData(hydrateCompactTree(poe2TreePayload));

function makeJewel(id: string, name: string, baseName: string, explicits: string[] = []): Item {
  return {
    id,
    name,
    baseName,
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits,
  };
}

describe('jewelSocketDiscovery & itemBuildTransition shared contracts', () => {
  beforeEach(() => {
    clearJewelWorkshopSession();
  });

  it('lists reachable unallocated jewel sockets with shortest-path +N pts and nearest landmarks on a Lv.1 0-socket PoE 2 build across all 3 locales', () => {
    const tree = getTreeForGame('poe2', '1_0');
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.classId = 'Sorceress';
    build.tree.allocatedNodeIds = [];

    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const options = listDiscoverableJewelSockets(build, tree, locale, {
        includeUnallocated: true,
        maxUnallocated: 8,
      });
      expect(options.length).toBeGreaterThan(0);
      expect(options.every(o => !o.allocated && (o.pointsToAllocate ?? 0) > 0)).toBe(true);
      expect(options[0]!.pointsToAllocate!).toBeLessThanOrEqual(options.at(-1)!.pointsToAllocate!);
      expect(options[0]!.allocationPath.at(-1)).toBe(options[0]!.nodeId);
      expect(options.some(o => Boolean(o.nearestLandmarkName))).toBe(true);
      if (locale === 'zh-TW') {
        expect(options.map(o => o.optionLabel).join(' ')).not.toMatch(/[宝点镶]/);
      }
    }
  });

  it('allocates the shortest path and sockets a jewel atomically on both PoE 2 and PoE 1 0-socket builds', () => {
    for (const [game, version, classId, baseName] of [
      ['poe2', '1_0', 'Sorceress', 'Ruby'],
      ['poe1', '3_30', 'Witch', 'Cobalt Jewel'],
    ] as const) {
      const tree = getTreeForGame(game, version);
      const build = createEmptyBuild(game);
      build.tree.treeVersion = version;
      build.classId = classId;
      build.tree.allocatedNodeIds = [];

      const nearest = listDiscoverableJewelSockets(build, tree, 'en', { maxUnallocated: 3 })[0]!;
      expect(nearest).toBeDefined();
      expect(nearest.allocated).toBe(false);
      expect(nearest.pointsToAllocate).toBeGreaterThan(0);

      const jewel = makeJewel('j1', 'Test Jewel', baseName);
      const next = allocateAndSocketJewelInBuild(build, nearest.nodeId, jewel, tree);
      expect(next.tree.allocatedNodeIds).toContain(nearest.nodeId);
      expect(next.tree.allocatedNodeIds.length).toBe(nearest.pointsToAllocate);
      expect(next.tree.socketedJewels?.[nearest.nodeId]).toBe('j1');
      expect(next.items.j1).toEqual(jewel);
      expect(findJewelSocketNearestLandmark(tree, nearest.nodeId, 'zh-CN')).toBeTruthy();
    }
  });

  it('reuses item IDs in-place only when exclusively owned by that active jewel socket and mints a fresh ID when shared with another treeSpec', () => {
    const tree = getTreeForGame('poe2', '1_0');
    let build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.classId = 'Sorceress';
    const target = listDiscoverableJewelSockets(build, tree, 'en', { maxUnallocated: 1 })[0]!;
    const initial = makeJewel('workshop-1', 'Heroic Tragedy', 'Timeless Jewel', [
      'Limited to: 1 Historic',
      'Remembrancing 100 songworthy deeds by the line of Vorana',
    ]);
    build = allocateAndSocketJewelInBuild(build, target.nodeId, initial, tree);

    expect(isItemExclusivelyAtJewelSocket(build, target.nodeId, 'workshop-1')).toBe(true);
    expect(resolveReusableSocketJewelId(build, target.nodeId, 'poe2-workshop')).toBe('workshop-1');

    // Updating in place keeps Object.keys(build.items) free of orphaned duplicates
    const updated = { ...initial, explicits: ['Limited to: 1 Historic', 'Remembrancing 250 songworthy deeds by the line of Vorana'] };
    const inPlaceBuild = socketJewelInBuild(build, target.nodeId, updated, tree);
    expect(Object.keys(inPlaceBuild.items).filter(k => k.startsWith('workshop-') || k.startsWith('poe2-workshop'))).toEqual(['workshop-1']);

    // Now share `workshop-1` with a second inactive treeSpec -> must NOT reuse `workshop-1`
    const sharedBuild = {
      ...inPlaceBuild,
      activeTreeSpecIndex: 0,
      treeSpecs: [inPlaceBuild.tree, structuredClone(inPlaceBuild.tree)],
    };
    expect(isItemExclusivelyAtJewelSocket(sharedBuild, target.nodeId, 'workshop-1')).toBe(false);
    const freshId = resolveReusableSocketJewelId(sharedBuild, target.nodeId, 'poe2-workshop');
    expect(freshId).not.toBe('workshop-1');
    expect(freshId.startsWith('poe2-workshop-')).toBe(true);
  });

  it('detects Limited-to-1 and Historic jewel eviction conflicts and stores session drafts without cross-mutation', () => {
    const tree = getTreeForGame('poe2', '1_0');
    let build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.classId = 'Sorceress';
    const [s1, s2] = listDiscoverableJewelSockets(build, tree, 'en', { maxUnallocated: 2 });
    const cm1 = makeJewel('cm1', 'Controlled Metamorphosis', 'Diamond', ['Limited to: 1', 'Only affects Passives in Large Ring']);
    build = allocateAndSocketJewelInBuild(build, s1!.nodeId, cm1, tree);

    const cm2 = makeJewel('cm2', 'Controlled Metamorphosis', 'Diamond', ['Limited to: 1', 'Only affects Passives in Medium Ring']);
    const conflict = describeJewelEvictionConflict(build, tree, s2!.nodeId, cm2, 'zh-CN');
    expect(conflict).not.toBeNull();
    expect(conflict?.conflictingSocketIds).toEqual([s1!.nodeId]);
    expect(conflict?.message).toContain(`#${s1!.nodeId}`);

    savePoe2WorkshopSessionDraft(s1!.nodeId, cm1);
    const draft = getPoe2WorkshopSessionDraft(s1!.nodeId);
    expect(draft?.item.name).toBe('Controlled Metamorphosis');
    expect(getPoe2WorkshopSessionDraft(999999)?.item.name).toBe('Controlled Metamorphosis');
  });

  it('promotes PoE 2 weapon-set-only travel nodes into shared allocatedNodeIds and strips duplicates from both WS1 and WS2 (P1-1)', () => {
    const tree = getTreeForGame('poe2', '1_0');
    const wsTravel = [44871, 56216, 9485, 60685, 1826, 39037, 11672, 40783, 15358, 10320, 14548, 3443, 55180];

    // Case A: 13 travel nodes in WeaponSet1 (activeWeaponSet = 1) -> promotes all 13 + #28544 to shared, empties WS1, net cost +1
    const buildWs1 = createEmptyBuild('poe2');
    buildWs1.tree.treeVersion = '1_0';
    buildWs1.classId = 'Sorceress';
    buildWs1.activeWeaponSet = 1;
    buildWs1.tree.allocatedNodeIds = [54447];
    buildWs1.tree.weaponSet1NodeIds = [...wsTravel];
    buildWs1.tree.weaponSet2NodeIds = [];

    const costWs1 = computeJewelSocketPointCost(buildWs1, 28544, tree);
    expect(costWs1.points).toBe(1);
    expect(costWs1.path).toContain(28544);
    expect(costWs1.path.length).toBe(14);

    const afterWs1 = allocateJewelSocketInBuild(buildWs1, 28544, tree);
    expect(afterWs1.tree.allocatedNodeIds).toEqual(expect.arrayContaining([54447, ...wsTravel, 28544]));
    expect(afterWs1.tree.weaponSet1NodeIds).toEqual([]);
    expect(afterWs1.tree.weaponSet2NodeIds).toEqual([]);

    // Case B: 13 travel nodes in WeaponSet2 while activeWeaponSet = 1 -> promotes all 13 + #28544 to shared, strips duplicates from WS2, net cost +1
    const buildWs2 = createEmptyBuild('poe2');
    buildWs2.tree.treeVersion = '1_0';
    buildWs2.classId = 'Sorceress';
    buildWs2.activeWeaponSet = 1;
    buildWs2.tree.allocatedNodeIds = [54447];
    buildWs2.tree.weaponSet1NodeIds = [];
    buildWs2.tree.weaponSet2NodeIds = [...wsTravel];

    const costWs2 = computeJewelSocketPointCost(buildWs2, 28544, tree);
    expect(costWs2.points).toBe(1);
    const jewel = makeJewel('j-ws2', 'Test Ruby', 'Ruby');
    const afterWs2 = allocateAndSocketJewelInBuild(buildWs2, 28544, jewel, tree);
    expect(afterWs2.tree.allocatedNodeIds).toEqual(expect.arrayContaining([54447, ...wsTravel, 28544]));
    expect(afterWs2.tree.weaponSet2NodeIds).toEqual([]);
    expect(afterWs2.tree.socketedJewels?.[28544]).toBe('j-ws2');
  });

  it('rejects PoE 1 Historic Timeless jewels in nested cluster sub-sockets and enforces PoE 1 Watcher’s Eye Limited-to-1 (P1-5, P1-6)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    let build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.classId = 'Witch';
    build.tree.allocatedNodeIds = [54447, 26725, 33753];

    const timeless = makeJewel('lp1', 'Lethal Pride', 'Timeless Jewel', [
      'Limited to: 1 Historic',
      'Commanded leadership over 12345 warriors under Kaom',
    ]);
    expect(isPoe1InvalidHistoricJewelSocket(33753)).toBe(true);
    expect(isPoe1InvalidHistoricJewelSocket(65536)).toBe(true);
    expect(canFitJewelInDiscoverableSocket(build, tree, 33753, timeless)).toBe(false);
    expect(socketJewelInBuild(build, 33753, timeless, tree)).toBe(build);

    const we1 = makeJewel('we1', "Watcher's Eye", 'Prismatic Jewel', ['Limited to: 1']);
    const we2 = makeJewel('we2', "Watcher's Eye", 'Prismatic Jewel', ['Limited to: 1']);
    build = allocateAndSocketJewelInBuild(build, 26725, we1, tree);
    expect(build.tree.socketedJewels?.[26725]).toBe('we1');

    const conflict = describeJewelEvictionConflict(build, tree, 61419, we2, 'en');
    expect(conflict?.conflictingSocketIds).toEqual([26725]);
    const afterSecondWe = allocateAndSocketJewelInBuild(build, 61419, we2, tree);
    expect(afterSecondWe.tree.socketedJewels?.[26725]).toBeUndefined();
    expect(afterSecondWe.tree.socketedJewels?.[61419]).toBe('we2');
    // Original Watcher's Eye remains preserved in build.items (Build Stash)
    expect(afterSecondWe.items.we1).toEqual(we1);
  });

  it('preserves Limited-to-1 across candidate roll edits and enforces peer-inferred limits on Rain of Splinters (R2-4)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    let build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.classId = 'Witch';
    build.tree.allocatedNodeIds = [54447, 36634, 61419];

    const rain1: Item = {
      id: 'imp_item_1',
      name: 'Rain of Splinters',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      corrupted: true,
      implicits: [],
      explicits: ['35% reduced Totem Damage', 'Totems fire 2 additional Projectiles'],
      rawText: [
        'Rarity: UNIQUE',
        'Rain of Splinters',
        'Crimson Jewel',
        'Limited to: 1',
        'Implicits: 0',
        '35% reduced Totem Damage',
        'Totems fire 2 additional Projectiles',
        'Corrupted',
      ].join('\n'),
    };
    const rain2: Item = {
      ...rain1,
      id: 'imp_item_2',
      explicits: ['37% reduced Totem Damage', 'Totems fire 2 additional Projectiles'],
      rawText: rain1.rawText!.replace('35%', '37%'),
    };
    build.items = { imp_item_1: rain1, imp_item_2: rain2 };
    build.tree.socketedJewels = { 36634: 'imp_item_1' };

    // Simulate editing 35% -> 33% in ItemCompareModal via candidateDraft + materializeCandidate
    const draft = candidateDraft(rain1, 'imp_item_1');
    draft.explicits = '33% reduced Totem Damage\nTotems fire 2 additional Projectiles';
    const editedRain1 = materializeCandidate(draft, undefined, 'Weapon 1', true);
    expect(editedRain1.rawText).toContain('Limited to: 1');

    build = socketJewelInBuild(build, 36634, editedRain1, tree);
    expect(describeJewelEvictionConflict(build, tree, 61419, rain2, 'en')?.conflictingSocketIds).toEqual([36634]);

    // Even if an older item lost rawText completely, peer-inferred limit still warns and evicts #36634
    const strippedRain1 = { ...editedRain1, rawText: undefined };
    build = socketJewelInBuild(build, 36634, strippedRain1, tree);
    expect(describeJewelEvictionConflict(build, tree, 61419, rain2, 'zh-CN')?.conflictingSocketIds).toEqual([36634]);

    const afterStashSocket = socketJewelInBuild(build, 61419, rain2, tree);
    expect(afterStashSocket.tree.socketedJewels?.[36634]).toBeUndefined();
    expect(afterStashSocket.tree.socketedJewels?.[61419]).toBe('imp_item_2');
    expect(afterStashSocket.items.imp_item_1).toBeDefined();
    expect(afterStashSocket.items.imp_item_2).toBeDefined();
  });

  it('preserves Limited-to-1 through PoB share-code XML export/reimport and enforces limits on headerless imports (R3-2) plus localized Chinese occupied labels (R3-4)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    let build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.classId = 'Witch';
    build.tree.allocatedNodeIds = [54447, 36634, 61419];

    const rain1: Item = {
      id: 'imp_item_1',
      name: 'Rain of Splinters',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      corrupted: true,
      implicits: [],
      explicits: ['35% reduced Totem Damage', 'Totems fire 2 additional Projectiles'],
      rawText: [
        'Rarity: UNIQUE',
        'Rain of Splinters',
        'Crimson Jewel',
        'Limited to: 1',
        'Implicits: 0',
        '35% reduced Totem Damage',
        'Totems fire 2 additional Projectiles',
        'Corrupted',
      ].join('\n'),
    };
    const rain2: Item = {
      ...rain1,
      id: 'imp_item_2',
      explicits: ['37% reduced Totem Damage', 'Totems fire 2 additional Projectiles'],
      rawText: rain1.rawText!.replace('35%', '37%'),
    };
    const draft = candidateDraft(rain1, 'imp_item_1');
    draft.explicits = '33% reduced Totem Damage\nTotems fire 2 additional Projectiles';
    const editedRain1 = materializeCandidate(draft, undefined, 'Weapon 1', true);
    build.items = { imp_item_1: editedRain1, imp_item_2: rain2 };
    build.tree.socketedJewels = { 36634: 'imp_item_1' };

    const { build: reimported, xml } = importBuildFromCode(encodeBuildToPobCode(build));
    expect(xml.match(/Limited to: 1/g)?.length).toBeGreaterThanOrEqual(2);
    const socketedId = reimported.tree.socketedJewels?.[36634];
    expect(socketedId).toBeTruthy();
    const stashedCopy = Object.values(reimported.items).find(it => it.id !== socketedId)!;
    expect(describeJewelEvictionConflict(reimported, tree, 61419, stashedCopy, 'en')?.conflictingSocketIds).toEqual([36634]);
    const afterReimportSocket = socketJewelInBuild(reimported, 61419, stashedCopy, tree);
    expect(afterReimportSocket.tree.socketedJewels?.[36634]).toBeUndefined();
    expect(afterReimportSocket.tree.socketedJewels?.[61419]).toBe(stashedCopy.id);

    // R3-4: English-imported unique jewels without nameZh/nameZhTw still localize in zh-CN & zh-TW occupied socket labels, while Rare custom names remain intact
    const weBuild = structuredClone(reimported);
    weBuild.items[socketedId!] = {
      id: socketedId!,
      name: "Watcher's Eye",
      baseName: 'Prismatic Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['6% increased maximum Life'],
    };
    const cnOpts = listDiscoverableJewelSockets(weBuild, tree, 'zh-CN', { includeUnallocated: false });
    const twOpts = listDiscoverableJewelSockets(weBuild, tree, 'zh-TW', { includeUnallocated: false });
    expect(cnOpts.find(o => o.nodeId === 36634)?.optionLabel).toContain('守望之眼');
    expect(twOpts.find(o => o.nodeId === 36634)?.optionLabel).toContain('看守之眼');

    const poe2Tree = getTreeForGame('poe2', '1_0');
    const poe2Build = createEmptyBuild('poe2');
    poe2Build.tree.treeVersion = '1_0';
    poe2Build.classId = 'Sorceress';
    poe2Build.tree.allocatedNodeIds = [54447, 28544, 61834];
    poe2Build.items = {
      hero: {
        id: 'hero',
        name: 'Heroic Tragedy',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['Remembrancing 500 songworthy deeds by the line of Vorana'],
      },
      rare: {
        id: 'rare',
        name: 'Storm Scar',
        baseName: 'Time-Lost Ruby',
        rarity: 'RARE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['Notable Passive Skills in Radius also grant 3% increased Area of Effect'],
      },
    };
    poe2Build.tree.socketedJewels = { 28544: 'hero', 61834: 'rare' };
    const poe2Cn = listDiscoverableJewelSockets(poe2Build, poe2Tree, 'zh-CN', { includeUnallocated: false });
    const poe2Tw = listDiscoverableJewelSockets(poe2Build, poe2Tree, 'zh-TW', { includeUnallocated: false });
    expect(poe2Cn.find(o => o.nodeId === 28544)?.optionLabel).toContain('英雄的悲歌');
    expect(poe2Tw.find(o => o.nodeId === 28544)?.optionLabel).toContain('英雄悲劇');
    expect(poe2Cn.find(o => o.nodeId === 61834)?.optionLabel).toContain('Storm Scar');
    expect(poe2Tw.find(o => o.nodeId === 61834)?.optionLabel).toContain('Storm Scar');
  });

  it('enforces cold Traditional Chinese limited jewels (碎鏃雨) and mixed-language pairs without TW overlay loaded (R4-2)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.classId = 'Witch';
    build.tree.allocatedNodeIds = [54447, 36634, 61419];

    const twRain1 = parseItemText(
      [
        'Rarity: UNIQUE',
        '碎鏃雨',
        'Crimson Jewel',
        'Implicits: 0',
        '35% reduced Totem Damage',
        'Totems fire 2 additional Projectiles',
        'Corrupted',
      ].join('\n'),
      'imp_item_1',
      'poe1',
    )!;
    const twRain2 = parseItemText(
      [
        'Rarity: UNIQUE',
        '碎鏃雨',
        'Crimson Jewel',
        'Implicits: 0',
        '37% reduced Totem Damage',
        'Totems fire 2 additional Projectiles',
        'Corrupted',
      ].join('\n'),
      'imp_item_2',
      'poe1',
    )!;
    const enRainWithHeader = parseItemText(
      [
        'Rarity: UNIQUE',
        'Rain of Splinters',
        'Crimson Jewel',
        'Limited to: 1',
        'Implicits: 0',
        '37% reduced Totem Damage',
        'Totems fire 2 additional Projectiles',
        'Corrupted',
      ].join('\n'),
      'imp_item_en',
      'poe1',
    )!;

    // 1. Both copies named 碎鏃雨 in cold EN / zh-CN session
    build.items = { imp_item_1: twRain1, imp_item_2: twRain2 };
    build.tree.socketedJewels = { 36634: 'imp_item_1' };
    expect(describeJewelEvictionConflict(build, tree, 61419, twRain2, 'en')?.conflictingSocketIds).toEqual([36634]);
    expect(describeJewelEvictionConflict(build, tree, 61419, twRain2, 'zh-CN')?.conflictingSocketIds).toEqual([36634]);
    const afterTwPair = allocateAndSocketJewelInBuild(build, 61419, twRain2, tree);
    expect(afterTwPair.tree.socketedJewels).toEqual({ 61419: 'imp_item_2' });
    expect(afterTwPair.items.imp_item_1).toEqual(twRain1);

    // 2. Mixed 碎鏃雨 + Rain of Splinters (even with Limited to: 1 header on both)
    const twRainWithHeader = parseItemText(
      [
        'Rarity: UNIQUE',
        '碎鏃雨',
        'Crimson Jewel',
        'Limited to: 1',
        'Implicits: 0',
        '35% reduced Totem Damage',
        'Totems fire 2 additional Projectiles',
        'Corrupted',
      ].join('\n'),
      'imp_item_tw_hdr',
      'poe1',
    )!;
    build.items = { imp_item_tw_hdr: twRainWithHeader, imp_item_en: enRainWithHeader };
    build.tree.socketedJewels = { 36634: 'imp_item_tw_hdr' };
    expect(describeJewelEvictionConflict(build, tree, 61419, enRainWithHeader, 'en')?.conflictingSocketIds).toEqual([36634]);
    const afterMixedPair = allocateAndSocketJewelInBuild(build, 61419, enRainWithHeader, tree);
    expect(afterMixedPair.tree.socketedJewels).toEqual({ 61419: 'imp_item_en' });
  });

  it('preserves Chinese full-width limit headers (仅限：1 / 僅限：1) across direct edits and PoB share export/reimport (R4-4)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    for (const limitLine of ['仅限：1', '僅限：1']) {
      const build = createEmptyBuild('poe1');
      build.tree.treeVersion = '3_30';
      build.classId = 'Witch';
      build.tree.allocatedNodeIds = [54447, 36634, 61419];
      const testJewel1 = parseItemText(
        [
          'Rarity: UNIQUE',
          'Test Jewel',
          'Crimson Jewel',
          limitLine,
          'Implicits: 0',
          '35% reduced Totem Damage',
          'Corrupted',
        ].join('\n'),
        'imp_item_1',
        'poe1',
      )!;
      const testJewel2 = parseItemText(
        [
          'Rarity: UNIQUE',
          'Test Jewel',
          'Crimson Jewel',
          limitLine,
          'Implicits: 0',
          '37% reduced Totem Damage',
          'Corrupted',
        ].join('\n'),
        'imp_item_2',
        'poe1',
      )!;
      build.items = { imp_item_1: testJewel1, imp_item_2: testJewel2 };
      build.tree.socketedJewels = { 36634: 'imp_item_1' };

      const draft = candidateDraft(testJewel1, 'imp_item_1');
      draft.explicits = '33% reduced Totem Damage';
      const edited1 = materializeCandidate(draft, undefined, 'Weapon 1', true);
      build.items.imp_item_1 = edited1;

      const { build: reimported, xml } = importBuildFromCode(encodeBuildToPobCode(build));
      expect((xml.match(/Limited to: 1\b/g) ?? []).length).toBe(2);
      const reimpTree = getTreeForGame('poe1', reimported.tree.treeVersion);
      const stashCopy = Object.values(reimported.items).find(it =>
        it.explicits.some(l => l.includes('37%')),
      )!;
      expect(describeJewelEvictionConflict(reimported, reimpTree, 61419, stashCopy, 'en')?.conflictingSocketIds).toEqual([36634]);
      const afterSocket = allocateAndSocketJewelInBuild(reimported, 61419, stashCopy, reimpTree);
      expect(Object.keys(afterSocket.tree.socketedJewels ?? {})).toEqual(['61419']);
    }
  });

  it('allows multiple copies of unrestricted PoE 1 unique jewels (Stormshroud, Rational Doctrine, Firesong) without false eviction (R4-5)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    const unrestrictedSpecs = [
      {
        name: 'Stormshroud',
        base: 'Viridian Jewel',
        explicits: ['+12% to Lightning Resistance', 'Modifiers to Chance to Avoid being Shocked apply to all Elemental Ailments'],
      },
      {
        name: 'Rational Doctrine',
        base: 'Cobalt Jewel',
        explicits: ['You have Consecrated Ground around you while stationary if Strength is highest'],
      },
      {
        name: 'Firesong',
        base: 'Crimson Jewel',
        explicits: ['Modifiers to Ignite Duration on you apply to all Elemental Ailments'],
      },
    ];
    for (const spec of unrestrictedSpecs) {
      const build = createEmptyBuild('poe1');
      build.tree.treeVersion = '3_30';
      build.classId = 'Witch';
      build.tree.allocatedNodeIds = [54447, 36634, 61419];
      const copy1 = parseItemText(
        ['Rarity: UNIQUE', spec.name, spec.base, 'Implicits: 0', ...spec.explicits].join('\n'),
        'copy_1',
        'poe1',
      )!;
      const copy2 = parseItemText(
        ['Rarity: UNIQUE', spec.name, spec.base, 'Implicits: 0', ...spec.explicits].join('\n'),
        'copy_2',
        'poe1',
      )!;
      build.items = { copy_1: copy1, copy_2: copy2 };
      build.tree.socketedJewels = { 36634: 'copy_1' };
      expect(describeJewelEvictionConflict(build, tree, 61419, copy2, 'en')).toBeNull();
      const next = allocateAndSocketJewelInBuild(build, 61419, copy2, tree);
      expect(next.tree.socketedJewels).toEqual({ 36634: 'copy_1', 61419: 'copy_2' });
    }
  });

  it('enforces the shared Limited to: 1 Survival group across Survival Instincts, Survival Secrets, and Survival Skills while keeping Fight for Survival independent (R5-1)', () => {
    const tree = getTreeForGame('poe1', '3_30');
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.classId = 'Witch';
    build.tree.allocatedNodeIds = [54447, 36634, 61419, 26725];

    const instincts = parseItemText(
      [
        'Rarity: UNIQUE',
        'Survival Instincts',
        'Viridian Jewel',
        'Limited to: 1 Survival',
        'Implicits: 0',
        '+20 to Dexterity',
      ].join('\n'),
      'imp_item_1',
      'poe1',
    )!;
    const secrets = parseItemText(
      [
        'Rarity: UNIQUE',
        'Survival Secrets',
        'Cobalt Jewel',
        'Limited to: 1 Survival',
        'Implicits: 0',
        '3% Regenerate Mana per second',
      ].join('\n'),
      'imp_item_2',
      'poe1',
    )!;
    const skillsZh = parseItemText(
      [
        'Rarity: UNIQUE',
        '生存技巧',
        'Crimson Jewel',
        'Implicits: 0',
        '+50 to Armour',
      ].join('\n'),
      'imp_item_3',
      'poe1',
    )!;
    const fightForSurvival1 = parseItemText(
      [
        'Rarity: UNIQUE',
        'Fight for Survival',
        'Viridian Jewel',
        'Limited to: 2',
        'Implicits: 0',
        '12% increased Cold Damage',
      ].join('\n'),
      'fight_1',
      'poe1',
    )!;
    const fightForSurvival2 = parseItemText(
      [
        'Rarity: UNIQUE',
        'Fight for Survival',
        'Viridian Jewel',
        'Limited to: 2',
        'Implicits: 0',
        '14% increased Cold Damage',
      ].join('\n'),
      'fight_2',
      'poe1',
    )!;

    // 1. Survival Instincts at #36634 -> Survival Secrets warns about #36634 and evicts it while keeping Instincts in stash
    build.items = { imp_item_1: instincts, imp_item_2: secrets, imp_item_3: skillsZh };
    build.tree.socketedJewels = { 36634: 'imp_item_1' };
    expect(describeJewelEvictionConflict(build, tree, 61419, secrets, 'en')?.conflictingSocketIds).toEqual([36634]);
    const afterSecrets = allocateAndSocketJewelInBuild(build, 61419, secrets, tree);
    expect(afterSecrets.tree.socketedJewels).toEqual({ 61419: 'imp_item_2' });
    expect(afterSecrets.items.imp_item_1).toEqual(instincts);

    // 2. Chinese headerless Survival Skills (生存技巧) also shares the Survival limit group and evicts #61419
    expect(describeJewelEvictionConflict(afterSecrets, tree, 26725, skillsZh, 'zh-CN')?.conflictingSocketIds).toEqual([61419]);
    const afterSkills = allocateAndSocketJewelInBuild(afterSecrets, 26725, skillsZh, tree);
    expect(afterSkills.tree.socketedJewels).toEqual({ 26725: 'imp_item_3' });

    // 3. Unrelated Fight for Survival (Limited to: 2) coexists cleanly alongside a socketed Survival jewel
    expect(describeJewelEvictionConflict(afterSkills, tree, 36634, fightForSurvival1, 'en')).toBeNull();
    const withFight1 = allocateAndSocketJewelInBuild(afterSkills, 36634, fightForSurvival1, tree);
    expect(describeJewelEvictionConflict(withFight1, tree, 61419, fightForSurvival2, 'en')).toBeNull();
    const withFight2 = allocateAndSocketJewelInBuild(withFight1, 61419, fightForSurvival2, tree);
    expect(withFight2.tree.socketedJewels).toEqual({
      26725: 'imp_item_3',
      36634: 'fight_1',
      61419: 'fight_2',
    });
  });

  it('canonicalizes mixed-language explicit-limit unique jewels in PoE 2 without importing PoE 1 catalog limits onto headerless PoE 2 jewels (R5-2)', () => {
    const poe2Tree = getTreeForGame('poe2', '1_0');
    const enRainWithLimit = parseItemText(
      [
        'Rarity: UNIQUE',
        'Rain of Splinters',
        'Ruby',
        'Limited to: 1',
        'Implicits: 0',
        '10% increased Damage',
      ].join('\n'),
      'imp_en_rain',
      'poe2',
    )!;

    for (const zhAlias of ['碎鏃雨', '碎镞雨', '碎雨']) {
      const build = createEmptyBuild('poe2');
      build.tree.treeVersion = '1_0';
      build.classId = 'Sorceress';
      build.tree.allocatedNodeIds = [54447, 28544, 25970];
      const zhRainWithLimit = parseItemText(
        [
          'Rarity: UNIQUE',
          zhAlias,
          'Ruby',
          'Limited to: 1',
          'Implicits: 0',
          '10% increased Damage',
        ].join('\n'),
        'imp_zh_rain',
        'poe2',
      )!;
      build.items = { imp_zh_rain: zhRainWithLimit, imp_en_rain: enRainWithLimit };
      build.tree.socketedJewels = { 28544: 'imp_zh_rain' };

      expect(describeJewelEvictionConflict(build, poe2Tree, 25970, enRainWithLimit, 'en')?.conflictingSocketIds).toEqual([
        28544,
      ]);
      const afterSocket = allocateAndSocketJewelInBuild(build, 25970, enRainWithLimit, poe2Tree);
      expect(afterSocket.tree.socketedJewels).toEqual({ 25970: 'imp_en_rain' });
      expect(afterSocket.items.imp_zh_rain).toEqual(zhRainWithLimit);
    }

    // Headerless synthetic PoE 2 Rain of Splinters must NOT inherit PoE 1 catalog limits
    const headerlessBuild = createEmptyBuild('poe2');
    headerlessBuild.tree.treeVersion = '1_0';
    headerlessBuild.classId = 'Sorceress';
    headerlessBuild.tree.allocatedNodeIds = [54447, 28544, 25970];
    const headerless1 = parseItemText(['Rarity: UNIQUE', '碎鏃雨', 'Ruby', 'Implicits: 0', '10% increased Damage'].join('\n'), 'h1', 'poe2')!;
    const headerless2 = parseItemText(['Rarity: UNIQUE', 'Rain of Splinters', 'Ruby', 'Implicits: 0', '10% increased Damage'].join('\n'), 'h2', 'poe2')!;
    headerlessBuild.items = { h1: headerless1, h2: headerless2 };
    headerlessBuild.tree.socketedJewels = { 28544: 'h1' };
    expect(describeJewelEvictionConflict(headerlessBuild, poe2Tree, 25970, headerless2, 'en')).toBeNull();
    const bothHeaderless = allocateAndSocketJewelInBuild(headerlessBuild, 25970, headerless2, poe2Tree);
    expect(bothHeaderless.tree.socketedJewels).toEqual({ 28544: 'h1', 25970: 'h2' });
  });

  it('never returns stale sockets across Zarokh equip, in-place tree mutations, weapon-set pushes, or caller mutations', () => {
    const poe2Tree = getTreeForGame('poe2', '1_0');
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.classId = 'Witch';
    build.tree.allocatedNodeIds = [poe2Tree.classStartNodeIds.Witch!, 344];

    const initial = listDiscoverableJewelSockets(build, poe2Tree, 'en', { includeUnallocated: true, maxUnallocated: 12 });
    expect(initial.some(opt => opt.nodeId === 11184)).toBe(false);

    // Mutating returned option objects and allocationPath must not leak into subsequent calls.
    const unallocatedOpt = initial.find(opt => !opt.allocated && opt.allocationPath.length > 0)!;
    const savedNodeId = unallocatedOpt.nodeId;
    const savedPath = [...unallocatedOpt.allocationPath];
    unallocatedOpt.label = 'MUTATED';
    unallocatedOpt.allocationPath.push(999999);
    const freshAfterCallerMut = listDiscoverableJewelSockets(build, poe2Tree, 'en', { includeUnallocated: true, maxUnallocated: 12 });
    const freshOpt = freshAfterCallerMut.find(opt => opt.nodeId === savedNodeId)!;
    expect(freshOpt.label).not.toBe('MUTATED');
    expect(freshOpt.allocationPath).toEqual(savedPath);

    // Immutable equip of a Zarokh's Gift amulet keeping build.tree reference identical must reveal socket #11184.
    const zarokhAmulet = parseItemText([
      'Rarity: RARE', 'Zarokh Charm', 'Gold Amulet', 'Implicits: 0', "Allocates Zarokh's Gift",
    ].join('\n'), 'zarokh_amulet', 'poe2')!;
    const withZarokh = {
      ...build,
      items: { ...build.items, [zarokhAmulet.id]: zarokhAmulet },
      equipped: { ...build.equipped, Amulet: zarokhAmulet.id },
    };
    const afterZarokh = listDiscoverableJewelSockets(withZarokh, poe2Tree, 'en', { includeUnallocated: true, maxUnallocated: 12 });
    expect(afterZarokh.some(opt => opt.nodeId === 11184)).toBe(true);

    // In-place replacement of allocatedNodeIds entry (344 -> 2491) must reflect immediately.
    build.tree.allocatedNodeIds[1] = 2491;
    const afterInPlaceSwap = listDiscoverableJewelSockets(build, poe2Tree, 'en', { includeUnallocated: true, maxUnallocated: 12 });
    expect(afterInPlaceSwap.some(opt => opt.nodeId === 344 && opt.allocated)).toBe(false);
    expect(afterInPlaceSwap.find(opt => opt.nodeId === 2491)?.allocated).toBe(true);

    // In-place push onto weaponSet1NodeIds must reflect immediately.
    build.activeWeaponSet = 1;
    build.tree.weaponSet1NodeIds = [];
    const beforeWsPush = listDiscoverableJewelSockets(build, poe2Tree, 'en', { includeUnallocated: false });
    expect(beforeWsPush.some(opt => opt.nodeId === 344 && opt.allocated)).toBe(false);
    build.tree.weaponSet1NodeIds.push(344);
    const afterWsPush = listDiscoverableJewelSockets(build, poe2Tree, 'en', { includeUnallocated: false });
    expect(afterWsPush.some(opt => opt.nodeId === 344 && opt.allocated)).toBe(true);
  });
});
