import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildTimelessJewelItemText, listTimelessFinderJewels, listZorathAscendancyNotables } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import { createEmptyBuild, hydrateCompactTree, registerTimelessJewelData, registerTreeData } from '@webpob/data';
import { clearJewelWorkshopSession, savePoe1TimelessSessionDraft } from '../jewelWorkshopSession';
import {
  canApplyExactTimelessSeed,
  detectEquippedTimelessJewel,
  equipTimelessFinderItem,
  resolveTimelessFinderState,
} from './timelessFinderGuards';

const loadData = (file: string) => JSON.parse(readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
registerTimelessJewelData('poe1', loadData('poe1-timeless-jewels.json'));
registerTreeData(hydrateCompactTree(loadData('poe1-tree-3_30.json')));
const jewels = listTimelessFinderJewels('en');
const sockets = [26725, 61834].map(nodeId =>
  ({ nodeId, label: '', allocated: true, allocatedNotableCount: 0, totalNotableCount: 1 }));

function buildWithSeed(seed: number) {
  const build = createEmptyBuild('poe1');
  build.classId = 'Witch';
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [];
  return equipTimelessFinderItem(build, 26725, pride(seed));
}

function pride(seed: number) {
  const text = buildTimelessJewelItemText({ jewelKey: 'lethalPride', seed, conqueror: 'Kaom' });
  return parseItemText(text, `timeless-${seed}`, 'poe1')!;
}

describe('PoE 1 Timeless Finder hydration and direct edits', () => {
  beforeEach(clearJewelWorkshopSession);

  it('hydrates seed and conqueror on open and both devotion variants on socket change', () => {
    const build = buildWithSeed(12345);
    const text = buildTimelessJewelItemText({
      jewelKey: 'militantFaith', seed: 4100, conqueror: 'Dominus', devotionVariant1: 6, devotionVariant2: 3,
    });
    build.items.faith = parseItemText(text, 'faith', 'poe1')!;
    build.tree.socketedJewels = { ...build.tree.socketedJewels, 61834: 'faith' };
    expect(detectEquippedTimelessJewel(build, sockets, undefined, jewels)).toMatchObject({
      socketNodeId: 26725, jewelKey: 'lethalPride', seed: 12345, conqueror: 'Kaom',
    });
    const equipped = detectEquippedTimelessJewel(build, sockets, 61834, jewels);
    expect(resolveTimelessFinderState(61834, equipped, jewels)).toMatchObject({
      jewelKey: 'militantFaith', exactSeed: '4100', conqueror: 'Dominus', devotionVariant1: 6, devotionVariant2: 3,
    });
  });

  it('recovers the legacy seed from the matching line and requires a modern conqueror', () => {
    const build = buildWithSeed(10000);
    const id = build.tree.socketedJewels![26725]!;
    build.items[id] = { ...build.items[id]!, explicits: [],
      rawText: 'Item Level: 86\nCommanded leadership over 12000 warriors under Kiloava' };
    expect(detectEquippedTimelessJewel(build, sockets, 26725, jewels)).toMatchObject({
      seed: 12000, jewelKey: 'lethalPride', conqueror: 'any', legacyConqueror: 'Kiloava',
    });
  });

  it('recognizes a Zorath ascendancy line by localized name', () => {
    const build = createEmptyBuild('poe1');
    const text = buildTimelessJewelItemText({ jewelKey: 'reclaimedMalevolence', seed: 100, conqueror: 'Zorath' });
    const notable = listZorathAscendancyNotables('zh-TW')[1]!;
    build.items.eye = parseItemText(text, 'eye', 'poe1')!;
    build.items.eye.explicits.push(`配置「${notable.name}」`);
    build.tree.socketedJewels = { 26725: 'eye' };
    expect(detectEquippedTimelessJewel(build, sockets, 26725, jewels)).toMatchObject({
      seed: 100, conqueror: 'Zorath', requiredAscendancy: notable.id,
    });
  });

  it('uses the per-socket or last search draft only when no live jewel is detected', () => {
    const draft = {
      jewelKey: 'militantFaith', conqueror: 'Dominus', exactSeed: '4100',
      devotionVariant1: 6, devotionVariant2: 3, requiredAscendancy: '',
      desired: [{ modId: 100, weight: 2, minCount: 1 }], minimum: 2,
    };
    savePoe1TimelessSessionDraft(61834, draft);
    savePoe1TimelessSessionDraft(26725, { ...draft, exactSeed: '4300' });
    const build = buildWithSeed(12345);
    const empty = detectEquippedTimelessJewel(build, sockets, 61834, jewels);
    expect(resolveTimelessFinderState(61834, empty, jewels)).toMatchObject(draft);
    expect(resolveTimelessFinderState(1, null, jewels)?.exactSeed).toBe('4300');
    const equipped = detectEquippedTimelessJewel(build, sockets, 26725, jewels);
    expect(resolveTimelessFinderState(26725, equipped, jewels)).toMatchObject({
      jewelKey: 'lethalPride', conqueror: 'Kaom', exactSeed: '12345', desired: [], minimum: 0,
    });
  });

  it('guards exact seed range, step and conqueror, then updates without a search or stash duplicates', () => {
    const jewel = jewels.find(j => j.id === 'lethalPride')!;
    for (const seed of ['', '9999', '10000.5', '18001', '1e4']) {
      expect(canApplyExactTimelessSeed(jewel, 'Kaom', seed)).toBe(false);
    }
    expect(canApplyExactTimelessSeed(jewel, 'any', '10000')).toBe(false);
    expect(canApplyExactTimelessSeed(jewel, 'Dominus', '10000')).toBe(false);
    const hubris = jewels.find(j => j.id === 'elegantHubris')!;
    expect(canApplyExactTimelessSeed(hubris, hubris.conquerors[0]!.id, String(hubris.minSeed + 1))).toBe(false);
    let build = buildWithSeed(10000);
    const originalId = build.tree.socketedJewels![26725]!;
    for (const seed of [12345, 15000, 18000]) {
      expect(canApplyExactTimelessSeed(jewel, 'Kaom', ` ${seed} `)).toBe(true);
      build = equipTimelessFinderItem(build, 26725, pride(seed));
      expect(Object.keys(build.items)).toEqual([originalId]);
      expect(detectEquippedTimelessJewel(build, sockets, 26725, jewels)?.seed).toBe(seed);
    }
  });

  it('mints a new ID when an inactive spec shares the original seed', () => {
    const build = buildWithSeed(10000);
    build.treeSpecs = [build.tree, { ...build.tree }];
    build.activeTreeSpecIndex = 0;
    const next = equipTimelessFinderItem(build, 26725, pride(12000));
    expect(next.tree.socketedJewels![26725]).not.toBe(build.tree.socketedJewels![26725]);
    expect(next.treeSpecs![1]).toEqual(build.tree);
    expect(next.items['timeless-10000']).toEqual(build.items['timeless-10000']);
    expect(next.treeSpecs![0]).toEqual(next.tree);
  });
});
