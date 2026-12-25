import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, GameId, Item, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getBaseItemStats, hydrateCompactTree, registerBaseItems, type CompactBaseItemsPayload, type CompactTreePayload } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import type { CraftedCoreItem } from '@webpob/craft';
import { createEmptyCalcOutput } from './emptyCalcOutput';

const transport = vi.hoisted(() => ({ batch: vi.fn(), tree: vi.fn() }));
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: transport.batch,
  warmCalcWorker: vi.fn(),
  pickBestSkillInWorker: vi.fn(),
}));
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  getTreeForGame: transport.tree,
}));
import { useWebPobStore as store } from '../store/useWebPobStore';
import { buildWithCandidate, candidateDraft, candidateFitsSlot, materializeCandidate, startCandidateComparison, type CandidateTarget } from './tradeCandidate';
import { normalizeActiveBuildSets, socketJewelInBuild } from './itemBuildTransition';
import { isHistoricTimelessJewel } from '@webpob/calc';

function item(patch: Partial<Item> = {}): Item {
  return { id: 'candidate', name: 'Example', baseName: 'Crimson Jewel', rarity: 'RARE', slotType: 'Any',
    quality: 0, implicits: [' +10 to maximum Mana\r\n+3 to Strength ', ''], explicits: [' +20 to maximum Life '], ...patch };
}
function tree(game: GameId): PassiveTreeData {
  return { game, version: game === 'poe1' ? '3_30' : '0_5',
    bounds: { minX: -5000, maxX: 5000, minY: -5000, maxY: 5000 }, classStartNodeIds: { Witch: 1, Druid: 1 },
    nodes: {
      1: { id: 1, kind: 'start', name: { en: 'Start', zh: '起点' }, x: 0, y: 0, adjacent: [2, 3], stats: [] },
      2: { id: 2, kind: 'jewel', name: { en: 'Socket', zh: '插槽' }, x: 500, y: 0, adjacent: [1], stats: [] },
      3: { id: 3, kind: 'jewel', name: { en: 'Socket', zh: '插槽' }, x: 600, y: 0, adjacent: [1], stats: [] },
      10: { id: 10, kind: 'keystone', name: { en: 'Chaos Inoculation', zh: '异灵之体' }, x: 3000, y: 0, adjacent: [11], stats: [] },
      11: { id: 11, kind: 'small', name: { en: 'Jump target', zh: '跳点' }, x: 3400, y: 0, adjacent: [10], stats: [] },
      12: { id: 12, kind: 'notable', name: { en: 'Unrelated orphan', zh: '独立点' }, x: 4900, y: 0, adjacent: [], stats: [] },
    } };
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}
function withSets(build: Build, index: number | undefined = 1): Build {
  build.itemSets = [0, 1].map(i => ({ id: `set-${i}`, title: `Set ${i}`, equipped: { Helmet: `inactive-${i}` }, activeFlaskSlots: { 'Flask 2': false } }));
  build.activeItemSetIndex = index;
  build.treeSpecs = [structuredClone(build.tree), structuredClone(build.tree)];
  build.activeTreeSpecIndex = index;
  build.skillSets = [0, 1].map(i => ({ id: `skill-${i}`, title: `Skills ${i}`, skills: [], mainSkillGroupId: '' }));
  build.activeSkillSetIndex = index;
  return build;
}
function compareSaved(build: Build, candidate: Item, target: CandidateTarget) {
  const original = structuredClone(build), originalItem = structuredClone(candidate);
  freeze(build); freeze(candidate);
  store.setState({ build, past: [], future: [], canUndo: false, canRedo: false, locale: 'en', calcReady: true, dataLoading: false });
  startCandidateComparison(build, candidate, target, 'en', vi.fn());
  const requests = transport.batch.mock.calls.at(-1)![0] as Array<{ key: string; build: Build }>;
  const preview = requests.find(request => request.key === 'candidate')!.build;
  expect(requests.find(request => request.key === 'baseline')!.build).toEqual(original);
  if (target.jewelSocketNodeId !== undefined) store.getState().socketJewel(target.jewelSocketNodeId, candidate);
  else store.getState().addItem(candidate, target.slot);
  const saved = store.getState().build;
  expect(preview).toEqual(saved);
  expect(build).toEqual(original); expect(candidate).toEqual(originalItem);
  expect(preview).not.toBe(build); expect(preview.items[candidate.id]).not.toBe(candidate);
  expect(preview.items[candidate.id]).toEqual(originalItem);
  expect(store.getState().past).toEqual([original]);
  return saved;
}

beforeEach(() => {
  transport.batch.mockReset().mockImplementation(() => new Promise(() => {}));
  transport.tree.mockReset().mockImplementation((game: GameId) => tree(game));
});

describe('captured candidate versus actual store save contract', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    for (const historic of [
      { name: 'Renamed jewel', explicits: [game === 'poe1' ? 'Subjugating 1 souls in the thrall of Tecrod' : 'Honouring 425 souls desecrated in the name of Amanamu'] },
      { name: 'Historic text', explicits: ['{crafted}Historic'] },
      { name: '[HeroicTragedy|Heroic Tragedy]', explicits: ['Remembrancing 421 songworthy deeds by the line of Vorana'] },
      ...(game === 'poe1' ? [
        { name: '殘酷的約束', explicits: ['Denoted service of 500 dekhara in the akhara of Balbala'] },
        { name: '恶念之缝', explicits: ['Subjugating 1 souls in the thrall of Tecrod'] },
        { name: '惡念之縫', explicits: ['Subjugating 1 souls in the thrall of Tecrod'] },
      ] : []),
      { name: '未知珠寶', explicits: ['歷史'] },
    ]) {
      it(`${game} uses the engine Historic identity for ${historic.name} in both replacement directions`, () => {
        const replacement = item({ ...historic, baseName: game === 'poe1' ? 'Crimson Jewel' : 'Diamond', rarity: 'UNIQUE' });
        expect(isHistoricTimelessJewel(replacement, game)).toBe(true);
        const build = createEmptyBuild(game); build.tree.allocatedNodeIds = [1, 2, 3];
        build.items.old = item({ id: 'old', explicits: ['Historic'] }); build.tree.socketedJewels = { 2: 'old' };
        const saved = compareSaved(build, replacement, { slot: 'Weapon 1', jewelSocketNodeId: 3 });
        expect(saved.tree.socketedJewels).toEqual({ 3: 'candidate' });
        const reversed = compareSaved(saved, item({ id: 'reverse', explicits: ['Historic'] }), { slot: 'Weapon 1', jewelSocketNodeId: 2 });
        expect(reversed.tree.socketedJewels).toEqual({ 2: 'reverse' });
      });
    }
    it(`${game} does not remove an existing Historic jewel for a bricked rare Timeless base`, () => {
      const build = createEmptyBuild(game); build.tree.allocatedNodeIds = [1, 2, 3];
      build.items.old = item({ id: 'old', explicits: ['Historic'] }); build.tree.socketedJewels = { 2: 'old' };
      const bricked = item({ baseName: 'Timeless Jewel', rarity: 'RARE', explicits: [] });
      expect(isHistoricTimelessJewel(bricked, game)).toBe(false);
      expect(compareSaved(build, bricked, { slot: 'Weapon 1', jewelSocketNodeId: 3 }).tree.socketedJewels).toEqual({ 2: 'old', 3: 'candidate' });
    });
    it.each(['absent', 'empty', 'default index'] as const)(`${game} preserves %s active-set representations`, representation => {
      const build = createEmptyBuild(game);
      if (representation === 'empty') { build.itemSets = []; build.treeSpecs = []; build.skillSets = []; }
      if (representation === 'default index') {
        withSets(build); delete build.activeItemSetIndex; delete build.activeTreeSpecIndex; delete build.activeSkillSetIndex;
      }
      const saved = compareSaved(build, item({ baseName: 'Example Helmet', slotType: 'Helmet' }), { slot: 'Helmet' });
      if (representation === 'default index') expect(saved.activeItemSetIndex).toBe(0);
      else expect(saved.itemSets).toEqual(build.itemSets);
    });
    for (const flasks of [undefined, {}, { 'Flask 1': false }, { 'Flask 1': true, 'Flask 2': false }]) {
      for (const index of [undefined, -1, 1, 99]) {
        it(`${game} activates a saved flask with ${JSON.stringify(flasks)} and item-set index ${index}`, () => {
          const build = createEmptyBuild(game); build.activeFlaskSlots = flasks;
          if (index !== undefined) withSets(build, index);
          const saved = compareSaved(build, item({ baseName: 'Granite Flask', slotType: 'Flask 1' }), { slot: 'Flask 1' });
          expect(saved.activeFlaskSlots?.['Flask 1']).toBe(true);
          if (index !== undefined) {
            const active = Math.max(0, Math.min(1, index));
            expect(saved.activeItemSetIndex).toBe(active);
            expect(saved.itemSets![active]!.activeFlaskSlots).toEqual(saved.activeFlaskSlots);
            expect(saved.itemSets![1 - active]).toEqual(build.itemSets![1 - active]);
          }
        });
      }
    }
    it(`${game} preserves ordinary equipment metadata and normalizes all active sets`, () => {
      const build = withSets(createEmptyBuild(game));
      const saved = compareSaved(build, item({ baseName: 'Example Helmet', slotType: 'Helmet', localStatsPrecomputed: true,
        armourStats: { energyShield: 777 }, rawText: 'Energy Shield: 777' }), { slot: 'Helmet' });
      expect(saved.itemSets![1]!.equipped.Helmet).toBe('candidate');
      expect(saved.treeSpecs![1]).toEqual(saved.tree);
      expect(saved.skillSets![1]!.skills).toEqual(saved.skills);
    });
    it(`${game} removes the previous Historic socket while keeping ordinary jewels and inactive specs`, () => {
      const build = createEmptyBuild(game); build.tree.allocatedNodeIds = [1, 2, 3];
      build.items.old = item({ id: 'old', explicits: ['Limited to: 1 Historic'] });
      build.items.ordinary = item({ id: 'ordinary' });
      build.tree.socketedJewels = { 2: 'old', 12: 'ordinary' }; withSets(build);
      const saved = compareSaved(build, item({ explicits: ['{crafted}Historic'] }), { slot: 'Weapon 1', jewelSocketNodeId: 3 });
      expect(saved.tree.socketedJewels).toEqual({ 3: 'candidate', 12: 'ordinary' });
      expect(saved.treeSpecs![0]!.socketedJewels).toEqual(build.tree.socketedJewels);
      expect(saved.items.old).toEqual(build.items.old);
    });
    it(`${game} prunes only revoked jump allocations on jewel replacement`, () => {
      const build = createEmptyBuild(game); build.classId = game === 'poe1' ? 'Witch' : 'Druid';
      build.tree.allocatedNodeIds = [1, 2, 11, 12];
      build.items.jump = item({ id: 'jump', name: 'From Nothing', rarity: 'UNIQUE', baseName: 'Diamond',
        explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'] });
      build.tree.socketedJewels = { 2: 'jump' }; withSets(build);
      const saved = compareSaved(build, item(), { slot: 'Weapon 1', jewelSocketNodeId: 2 });
      expect(saved.tree.allocatedNodeIds).toEqual([1, 2, 12]);
    });
    it(`${game} shares jewel removal and keeps unrelated allocations and inactive specs`, () => {
      const build = createEmptyBuild(game); build.classId = game === 'poe1' ? 'Witch' : 'Druid';
      build.tree.allocatedNodeIds = [1, 2, 11, 12];
      build.tree.weaponSet1NodeIds = [11]; build.tree.weaponSet2NodeIds = [12];
      build.items.jump = item({ id: 'jump', name: 'From Nothing', rarity: 'UNIQUE', baseName: 'Diamond',
        explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'] });
      build.tree.socketedJewels = { 2: 'jump' }; withSets(build);
      const original = structuredClone(build); freeze(build);
      const preview = normalizeActiveBuildSets(socketJewelInBuild(structuredClone(build), 2, null, tree(game)));
      store.setState({ build, past: [], future: [] }); store.getState().socketJewel(2, null);
      expect(preview).toEqual(store.getState().build);
      expect(preview.tree.allocatedNodeIds).toEqual([1, 2, 12]);
      expect(preview.tree.weaponSet1NodeIds).toEqual([]);
      expect(preview.tree.weaponSet2NodeIds).toEqual([12]);
      expect(preview.tree.socketedJewels).toEqual({}); expect(build).toEqual(original);
      expect(preview.treeSpecs![0]).toEqual(original.treeSpecs![0]);
    });
  }
  it('PoE 1 autoallocates a socketed cluster then prunes its subgraph on replacement', () => {
    const fullTree = hydrateCompactTree(JSON.parse(fs.readFileSync('apps/web/public/data/poe1-tree-3_30.json', 'utf8')) as CompactTreePayload);
    transport.tree.mockReturnValue(freeze(fullTree));
    const build = createEmptyBuild('poe1'); build.tree.treeVersion = '3_30'; build.tree.allocatedNodeIds = [54447, 32763]; withSets(build);
    const cluster = item({ baseName: 'Large Cluster Jewel', implicits: ['Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets',
      'Added Small Passive Skills grant: 12% increased Fire Damage'], explicits: ['1 Added Passive Skill is Cremator'] });
    const allocated = compareSaved(build, cluster, { slot: 'Weapon 1', jewelSocketNodeId: 32763 });
    expect(allocated.tree.allocatedNodeIds).toEqual(expect.arrayContaining([6910, 33753]));
    expect(allocated.tree.clusterNodeIds!.length).toBeGreaterThanOrEqual(6);
    const replaced = compareSaved(allocated, item({ id: 'replacement' }), { slot: 'Weapon 1', jewelSocketNodeId: 32763 });
    expect(replaced.tree.allocatedNodeIds).not.toContain(6910);
    expect(replaced.tree.allocatedNodeIds).not.toContain(33753);
    expect(replaced.tree.clusterNodeIds).toEqual([]);
    const removed = normalizeActiveBuildSets(socketJewelInBuild(structuredClone(allocated), 32763, null, fullTree));
    store.setState({ build: allocated, past: [], future: [] }); store.getState().socketJewel(32763, null);
    expect(removed).toEqual(store.getState().build);
    expect(removed.tree.clusterNodeIds).toEqual([]);
    expect(removed.tree.allocatedNodeIds).not.toContain(6910);
  });
  it('uses the explicitly supplied requested tree without consulting a different registry tree', () => {
    const build = createEmptyBuild('poe2'); build.tree.allocatedNodeIds = [1, 2];
    transport.tree.mockImplementation(() => { throw new Error('Registry lookup must not replace the captured tree'); });
    const preview = buildWithCandidate(build, item(), { slot: 'Weapon 1', jewelSocketNodeId: 2 }, freeze(tree('poe2')));
    expect(preview.tree.socketedJewels).toEqual({ 2: 'candidate' });
    expect(transport.tree).not.toHaveBeenCalled();
  });

  it('rebuilds modLines & corruptedImplicits, clears craftState, and preserves all 9 PoE 1 influence headers on edit (P1-2)', () => {
    const allInfluenceHeaders = [
      'Shaper Item',
      'Elder Item',
      'Crusader Item',
      'Hunter Item',
      'Redeemer Item',
      'Warlord Item',
      'Searing Exarch Item',
      'Eater of Worlds Item',
      'Synthesised Item',
    ] as const;

    for (const header of allInfluenceHeaders) {
      const source: CraftedCoreItem = {
        id: 'inf-helm',
        name: 'Influenced Crown',
        baseName: 'Hubris Circlet',
        rarity: 'RARE',
        slotType: 'Helmet',
        quality: 20,
        implicits: ['{enchant}+10% to Fire Resistance'],
        explicits: ['+80 to maximum Life', '{crafted}+30% to Cold Resistance'],
        modLines: [
          { line: '+10% to Fire Resistance', bucket: 'enchant' },
          { line: '+80 to maximum Life', bucket: 'explicit', modTags: ['life'] },
          { line: '+30% to Cold Resistance', bucket: 'explicit', crafted: true },
        ],
        corruptedImplicits: ['+10% to Fire Resistance'],
        craftState: {} as CraftedCoreItem['craftState'],
        rawText: [
          'Rarity: RARE',
          'Influenced Crown',
          'Hubris Circlet',
          'Implicits: 1',
          '{enchant}+10% to Fire Resistance',
          '+80 to maximum Life',
          '{crafted}+30% to Cold Resistance',
          header,
        ].join('\n'),
      };
      const draft = candidateDraft(source, 'edited-inf');
      const edited = materializeCandidate(
        {
          ...draft,
          implicits: '{enchant}+15% to Lightning Resistance',
          explicits: '+110 to maximum Life\n{fractured}+40% to Cold Resistance',
        },
        { itemType: 'Helmet', armour: { energyShield: 90 } },
        'Helmet',
        false,
      ) as CraftedCoreItem;

      expect(edited.craftState).toBeUndefined();
      expect(edited.rawText).toContain(header);
      expect(edited.corruptedImplicits).toEqual(['+15% to Lightning Resistance']);
      expect(edited.modLines).toEqual([
        { line: '+15% to Lightning Resistance', bucket: 'enchant' },
        { line: '+110 to maximum Life', bucket: 'explicit' },
        { line: '+40% to Cold Resistance', bucket: 'explicit', fractured: true },
      ]);
    }
  });

  it('resolves all 48 PoE 1 Flasks to slotType Flask 1, passes candidateFitsSlot, and saves/equips cleanly (P1-2)', () => {
    const payload = JSON.parse(
      fs.readFileSync('apps/web/public/data/poe1-bases.json', 'utf8'),
    ) as CompactBaseItemsPayload;
    registerBaseItems(payload);

    const flasks = Object.entries(payload.bases).filter(([, entry]) => entry.t === 'Flask');
    expect(flasks).toHaveLength(48);

    const build = createEmptyBuild('poe1');
    for (const [flaskName] of flasks) {
      const parsed = parseItemText(
        `Rarity: MAGIC\n${flaskName}\nQuality: +20%\nImplicits: 0\n25% increased Effect`,
        `flask_${flaskName}`,
        'poe1',
      );
      expect(parsed, flaskName).not.toBeNull();
      expect(parsed!.slotType, flaskName).toBe('Flask 1');
      const base = getBaseItemStats(flaskName, 0, 'poe1');
      for (const slot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) {
        expect(candidateFitsSlot(parsed!, base, slot, 'poe1', false, build), `${flaskName} -> ${slot}`).toBe(true);
      }
    }

    for (const featured of ['Quicksilver Flask', 'Granite Flask', 'Jade Flask', 'Diamond Flask', 'Divine Life Flask']) {
      const parsed = parseItemText(
        `Rarity: MAGIC\n${featured}\nQuality: +20%\nImplicits: 0\n25% increased Effect`,
        `save_${featured.replace(/\s+/g, '_')}`,
        'poe1',
      )!;
      const candidate = materializeCandidate(
        candidateDraft(parsed, parsed.id),
        getBaseItemStats(featured, 0, 'poe1'),
        'Flask 1',
        false,
      );
      const saved = compareSaved(createEmptyBuild('poe1'), candidate, { slot: 'Flask 1' });
      expect(saved.equipped['Flask 1']).toBe(candidate.id);
      expect(saved.activeFlaskSlots?.['Flask 1']).toBe(true);
    }
  });
});
