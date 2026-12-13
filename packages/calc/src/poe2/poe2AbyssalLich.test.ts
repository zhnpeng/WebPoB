import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, PassiveTreeData } from '@webpob/core';
import {
  applyLocaleOverlayToTree, createEmptyBuild, findShortestPathToNode, hydrateCompactTree,
  registerGemsData, registerLocaleOverlay, registerTreeData, removePassiveNodeWithWeaponSets,
  resolveCanonicalPassiveNodeId, type CompactGemsPayload, type CompactTreeNode,
  type CompactTreePayload, type LocaleOverlayPack,
} from '@webpob/data';
import { buildToPobXml, parseCharacterJsonToBuild, xmlToBuild } from '@webpob/codec';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { collectSetupTree, resolveActiveTreeNodes } from '../setupTreeCollection.js';

const apparitionId = 'poe2_triggeredabyssalapparition';
const priceStats = ['Spells consume a Power Charge if able to deal 40% more Damage'];
const stewardStats = ['Grants Skill: Abyssal Apparition'];
const reservationStats = ['6% increased Reservation Efficiency of Minion Skills'];

function node(id: number, en: string, k: CompactTreeNode['k'], adj: number[], st: string[] = []): CompactTreeNode {
  return { id, en, k, x: id, y: 0, asc: 'Lich', adj, st };
}

// Hydrate a complete graph with the official primary/replacement pairs. Shadow
// nodes share coordinates and outgoing edges but have no incoming references.
const nodes: CompactTreeNode[] = [
  { ...node(1, 'Witch', 'S', []), cs: 'Witch', asc: undefined },
  node(23710, 'Lich', 's', [58751, 2995, 51142]),
  node(2995, 'Spell Damage', 's', [23710, 2516]),
  node(2516, 'Price of Power', 'n', [2995], priceStats),
  node(26085, 'Necromantic Conduit', 'n', [51142], ['Lose 5% of maximum Mana per Second']),
  node(51142, 'Mana', 's', [23710, 26085], ['3% increased maximum Mana']),
  node(58751, 'Energy Shield', 's', [23710, 17788], ['20% increased maximum Energy Shield']),
  node(17788, 'Crystalline Phylactery', 'n', [58751], [
    'Can Socket a non-Unique Basic Jewel into the Phylactery',
    '100% increased Effect of bonuses gained from Socketed Jewel',
  ]),
];
const options = [
  { primary: 2516, shadow: 11705, en: 'Steward of Kulemak', zh: '库勒马克的管家', tw: '庫勒馬克的管家',
    st: stewardStats, sz: ['获得技能：深渊幻象'], szTw: ['獲得技能：深淵幻象'] },
  { primary: 26085, shadow: 41162, en: 'Umbral Well', zh: '暗影之井', tw: '暗影之井',
    st: ['Skeletal Minions you would create instead grant you Umbral Souls for each Minion you would have created'] },
  { primary: 51142, shadow: 15373, en: 'Minion Reservation Efficiency', zh: '召唤生物保留效能', tw: '召喚生物保留效能',
    st: reservationStats, sz: ['召唤生物技能的保留效能提高 6%'], szTw: ['召喚生物技能的保留效能提高 6%'] },
  { primary: 58751, shadow: 35941, en: 'Energy Shield', zh: '能量护盾', tw: '能量護盾', st: ['20% increased maximum Energy Shield'] },
];
for (const option of options) {
  const primary = nodes.find(n => n.id === option.primary)!;
  primary.co = { 'Abyssal Lich': { en: option.en, zh: option.zh, zhTw: option.tw,
    st: option.st, sz: option.sz, szTw: option.szTw } };
  nodes.push({ ...primary, id: option.shadow, en: option.en, zh: option.zh,
    st: option.st, sz: option.sz, co: undefined, asc: 'Abyssal Lich' });
}
// Exercise production orphan pruning (>50 nodes), independent of the data refresh.
for (let id = 100; id < 150; id++) nodes.push({ ...node(id, 'Unallocated', 's', []), asc: undefined });
const payload: CompactTreePayload = {
  game: 'poe2', version: 'abyssal-lich-regression', nodes,
  bounds: { minX: 0, maxX: 65535, minY: 0, maxY: 1 }, groups: {}, classStartNodeIds: { Witch: 1 },
};
const tree = hydrateCompactTree(payload);

beforeAll(() => {
  registerTreeData(tree);
  registerGemsData('poe2', { game: 'poe2', count: 2, gems: [
    { id: apparitionId, en: 'Abyssal Apparition', zh: '深渊幻象', zhTw: '深淵幻象',
      cat: 'active', color: 'blue', tags: ['spell', 'chaos'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, bd: { Chaos: [100, 100] } },
    { id: 'poe2_skeletalwarrior', en: 'Skeletal Warrior', cat: 'active', color: 'red', tags: ['minion'],
      stypes: ['Minion', 'Persistent', 'HasReservation'], sr: 30, mb: { pMin: 100, pMax: 100, aps: 1, cc: 0, cm: 200 } },
  ] });
});

function buildFor(ids: number[], ascendancyId = 'Abyssal Lich'): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Witch';
  build.ascendancyId = ascendancyId;
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.mainSkillGroupId = '';
  build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [1, 23710, 2995, ...ids],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], masteryEffects: {} };
  return build;
}

describe('PoE 2 Abyssal Lich primary passive identities', () => {
  it.each(options)('hydrates replacement $shadow as primary $primary', ({ primary, shadow }) => {
    expect(tree.nodes[shadow]).toMatchObject({ isClassOptionShadow: true, shadowOfNodeId: primary });
    expect(resolveCanonicalPassiveNodeId(tree, shadow)).toBe(primary);
  });

  it.each([[2516], [11705], [2516, 11705]].map(ids => ({ ids })))('grants exactly one localized Apparition for allocations $ids', ({ ids }) => {
    const build = buildFor(ids);
    const grants = discoverGrantedSkills(build);
    expect(grants).toHaveLength(1);
    const grant = grants[0]!;
    expect(grant).toMatchObject({ sourceNodeId: 2516, sourceTag: 'Ascendancy:Steward of Kulemak',
      gem: { id: apparitionId }, weaponSets: [1, 2, 3],
      skillNameLocalized: { en: 'Abyssal Apparition', zh: '深渊幻象', zhTw: '深淵幻象' } });
    expect([...resolveActiveTreeNodes(build, tree)].filter(id => id === 2516)).toHaveLength(1);
    // Follow the existing grant-linker contract before evaluating the granted skill.
    build.skills = [{ id: 'sg_grant_apparition', label: grant.skillNameRaw, enabled: true, source: grant.sourceTag,
      gems: [{ instanceId: 'apparition', gemId: grant.gem!.id, level: grant.level, quality: 0, enabled: true, fromItem: true }] }];
    build.mainSkillGroupId = build.skills[0]!.id;
    const linked = reconcileGrantedSkillGroups(build);
    expect(linked.skills).toHaveLength(1);
    expect(calculateBuild(linked).offence.mainSkillName.en).toBe('Abyssal Apparition');
  });

  it('keeps regular Lich Price of Power without an Apparition grant', () => {
    const build = buildFor([2516], 'Lich');
    expect(discoverGrantedSkills(build)).toEqual([]);
    const setup = collectSetupTree({ build });
    expect(setup.tree.nodes[2516]!.stats).toEqual(priceStats);
    expect(setup.db.entriesByPrefix('').flatMap(([, mods]) => mods).some(mod => mod.source?.includes('Price of Power'))).toBe(true);
  });

  it.each([1, 2, 3] as const)('retains canonical grant membership in weapon set %s', set => {
    const build = buildFor([]);
    build.activeWeaponSet = set;
    const key = `weaponSet${set}NodeIds` as const;
    build.tree[key] = [11705, 2516];
    expect(discoverGrantedSkills(build)).toMatchObject([{ sourceNodeId: 2516, weaponSets: [set] }]);
    build.activeWeaponSet = set === 1 ? 2 : 1;
    expect(discoverGrantedSkills(build)).toEqual([]);
    expect(discoverGrantedSkills(build, { includeInactive: true })).toMatchObject([{ sourceNodeId: 2516, weaponSets: [set] }]);
  });

  it.each([[51142], [15373], [51142, 15373]].map(ids => ({ ids })))('applies minion reservation efficiency once for $ids', ({ ids }) => {
    const build = buildFor(ids);
    build.config.customMods = '+100 to Spirit';
    build.skills = [{ id: 'minion', label: 'Skeletal Warrior', enabled: true,
      gems: [{ instanceId: 'warrior', gemId: 'poe2_skeletalwarrior', level: 20, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = 'minion';
    const abyssalSetup = collectSetupTree({ build });
    expect(abyssalSetup.db.sum('INC', 'MinionReservationEfficiency')).toBe(6);
    const abyssal = calculateBuild(build);
    const regularBuild = { ...build, ascendancyId: 'Lich' };
    const regularSetup = collectSetupTree({ build: regularBuild });
    expect(regularSetup.db.sum('INC', 'MinionReservationEfficiency')).toBe(0);
    expect(regularSetup.db.sum('INC', 'Mana') - abyssalSetup.db.sum('INC', 'Mana')).toBe(3);
    const regular = calculateBuild(regularBuild);
    expect(regular.defence.spiritReserved).toBe(30);
    expect(abyssal.defence.spiritReserved).toBe(28);
    expect(abyssal.defence.mana).toBeLessThan(regular.defence.mana);
  });

  it.each([0, 1, 2, 3])('keeps Phylactery reachable through the shadow bridge in mode %s', mode => {
    const build = buildFor([17788]);
    if (mode === 0) build.tree.allocatedNodeIds.push(35941);
    else {
      build.activeWeaponSet = mode as 1 | 2 | 3;
      const key = `weaponSet${mode}NodeIds` as 'weaponSet1NodeIds' | 'weaponSet2NodeIds' | 'weaponSet3NodeIds';
      build.tree[key] = [35941, 58751, 17788];
      build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 17788);
    }
    const active = resolveActiveTreeNodes(build, tree);
    expect(active.has(17788)).toBe(true);
    expect(active.has(58751)).toBe(true);
    expect(active.has(35941)).toBe(false);
  });

  it('canonicalizes pathfinding and weapon-set refund traversal', () => {
    expect(findShortestPathToNode(tree, new Set([23710, 35941]), 17788)).toEqual([17788]);
    const result = removePassiveNodeWithWeaponSets(tree, {
      allocatedNodeIds: [23710], weaponSet1NodeIds: [35941, 58751, 17788], weaponSet2NodeIds: [],
    }, 23710, 35941, 'set1');
    expect(result.weaponSet1NodeIds).toEqual([]);
  });

  it('canonicalizes XML allocations and socketed jewels through a PoB round-trip', () => {
    const imported = xmlToBuild(`<PathOfBuilding2><Build className="Witch" ascendClassName="Abyssal Lich" level="90"/>
      <Tree><Spec treeVersion="${tree.version}" nodes="23710,35941,17788,11705,15373">
        <Sockets><Socket nodeId="17788" itemId="1"/></Sockets>
      </Spec></Tree><Items><Item id="1">Rarity: RARE
Synthetic Jewel
Ruby
Implicits: 0
+10 to Intelligence</Item></Items></PathOfBuilding2>`);
    expect(imported.tree.allocatedNodeIds).toEqual([1, 23710, 58751, 17788, 2516, 51142]);
    expect(resolveActiveTreeNodes(imported, tree).has(17788)).toBe(true);
    const jewelId = imported.tree.socketedJewels![17788]!;
    expect(imported.items[jewelId]!.name).toBe('Synthetic Jewel');
    const roundTrip = xmlToBuild(buildToPobXml(imported));
    expect(new Set(roundTrip.tree.allocatedNodeIds)).toEqual(new Set(imported.tree.allocatedNodeIds));
    expect(roundTrip.items[roundTrip.tree.socketedJewels![17788]!]!.name).toBe('Synthetic Jewel');
    expect(resolveActiveTreeNodes(roundTrip, tree).has(17788)).toBe(true);
  });

  it('remaps all weapon sets and keyed XML data while preserving explicit primary entries', () => {
    const imported = xmlToBuild(`<PathOfBuilding2><Build className="Witch" ascendClassName="Abyssal Lich"/>
      <Tree><Spec treeVersion="${tree.version}" nodes="23710,11705,2516,15373,51142"
        weaponSet1Nodes="11705,2516" weaponSet2Nodes="15373,51142" weaponSet3Nodes="35941,58751"
        masteryEffects="{11705,1},{2516,2},{15373,3},{51142,4}">
        <AttributeOverride strNodes="11705,15373" dexNodes="2516,51142"/>
        <Sockets><Socket nodeId="11705" itemId="1"/><Socket nodeId="2516" itemId="2"/>
          <Socket nodeId="15373" itemId="1"/><Socket nodeId="51142" itemId="2"/></Sockets>
      </Spec></Tree><Items><Item id="1">Rarity: NORMAL
Ruby</Item><Item id="2">Rarity: NORMAL
Emerald</Item></Items></PathOfBuilding2>`);
    expect(imported.tree.allocatedNodeIds).toEqual([1, 23710]);
    expect(imported.tree.weaponSet1NodeIds).toEqual([2516]);
    expect(imported.tree.weaponSet2NodeIds).toEqual([51142]);
    expect(imported.tree.weaponSet3NodeIds).toEqual([58751]);
    expect(imported.tree.masteryEffects).toEqual({ 2516: '2', 51142: '4' });
    expect(imported.tree.attributeOverrides).toEqual({ 2516: 'dex', 51142: 'dex' });
    expect(Object.keys(imported.tree.socketedJewels!)).toEqual(['2516', '51142']);
    for (const itemId of Object.values(imported.tree.socketedJewels!)) expect(imported.items[itemId]!.baseName).toBe('Emerald');
  });

  it('canonicalizes character hashes and weapon specialisations without duplicate allocations', () => {
    const imported = parseCharacterJsonToBuild({ game: 'poe2', passivesJson: { character: {
      name: 'Synthetic Character', class: 'Witch', level: 90, passives: {
        hashes: [23710, 35941, 58751, 17788, 11705, 2516], hashes_ex: [15373, 51142],
        specialisations: { set1: [11705, 2516], set2: [15373, 51142], set3: [35941, 58751] },
      },
    } } });
    expect(imported.tree.weaponSet1NodeIds).toEqual([2516]);
    expect(imported.tree.weaponSet2NodeIds).toEqual([51142]);
    expect(imported.tree.weaponSet3NodeIds).toEqual([58751]);
    expect(imported.tree.allocatedNodeIds).toEqual([1, 23710, 17788]);
  });

  it('canonicalizes shadow bridge allocations directly inside resolveActiveTreeReachability', () => {
    const build = buildFor([35941, 17788]);
    const { reachable } = resolveActiveTreeReachability(build, tree);
    expect(reachable.has(23710)).toBe(true);
    expect(reachable.has(58751)).toBe(true);
    expect(reachable.has(17788)).toBe(true);
    expect(reachable.has(35941)).toBe(false);
  });
});

describe('PoE 2 1.0 shipped catalog Abyssal Lich integration', () => {
  const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../apps/web/public/data');
  let shippedTree: PassiveTreeData;

  beforeAll(() => {
    const overlay = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-i18n-zh-TW.json'), 'utf8')) as LocaleOverlayPack;
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    shippedTree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-1_0.json'), 'utf8')) as CompactTreePayload);
    applyLocaleOverlayToTree(shippedTree);
    registerTreeData(shippedTree);
    const gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload;
    registerGemsData('poe2', gems);
  });

  function shippedBuild(ids: number[], ascendancyId = 'Abyssal Lich'): Build {
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.ascendancyId = ascendancyId;
    build.items = {};
    build.equipped = {};
    build.skills = [];
    build.mainSkillGroupId = '';
    build.tree = {
      ...build.tree,
      treeVersion: shippedTree.version,
      allocatedNodeIds: [shippedTree.classStartNodeIds.Witch!, 23710, ...ids],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      weaponSet3NodeIds: [],
      masteryEffects: {},
    };
    return build;
  }

  it('grants localized Abyssal Apparition on 1.0 Steward of Kulemak (2516 / 11705) for Abyssal Lich only', () => {
    for (const ids of [[2995, 2516], [12474, 11705]]) {
      const build = shippedBuild(ids);
      const grants = discoverGrantedSkills(build);
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({
        sourceNodeId: 2516,
        sourceTag: 'Ascendancy:Steward of Kulemak',
        gem: { id: 'poe2_triggeredabyssalapparition' },
        skillNameLocalized: { en: 'Abyssal Apparition', zh: '深渊幻象', zhTw: '深淵幻象' },
      });
    }
    expect(discoverGrantedSkills(shippedBuild([2995, 2516], 'Lich'))).toEqual([]);
  });

  it('applies 6% Minion Reservation Efficiency on 1.0 node 51142 / 15373 for Abyssal Lich only', () => {
    for (const id of [51142, 15373]) {
      const abyssal = shippedBuild([id]);
      abyssal.config.customMods = '+100 to Spirit';
      abyssal.skills = [{
        id: 'sk_minion',
        label: 'Skeletal Brute',
        enabled: true,
        gems: [{ instanceId: 'g_sb', gemId: 'poe2_skeletalbrute', level: 20, quality: 0, enabled: true }],
      }];
      abyssal.mainSkillGroupId = 'sk_minion';

      const regular = { ...abyssal, ascendancyId: 'Lich' };
      const abyssalSetup = collectSetupTree({ build: abyssal });
      const regularSetup = collectSetupTree({ build: regular });
      expect(abyssalSetup.db.sum('INC', 'MinionReservationEfficiency')).toBe(6);
      expect(regularSetup.db.sum('INC', 'MinionReservationEfficiency')).toBe(0);
      const abyssalReserved = calculateBuild(abyssal).defence.spiritReserved;
      const regularReserved = calculateBuild(regular).defence.spiritReserved;
      expect(regularReserved).toBeGreaterThan(0);
      expect(abyssalReserved).toBeLessThan(regularReserved);
    }
  });

  it('preserves Phylactery reachability and socketed jewel across shadow 35941 and XML round-trip on shipped 1.0 tree', () => {
    const raw = shippedBuild([35941, 17788]);
    const directReachable = resolveActiveTreeReachability(raw, shippedTree).reachable;
    expect(directReachable.has(58751)).toBe(true);
    expect(directReachable.has(17788)).toBe(true);
    expect(directReachable.has(35941)).toBe(false);

    const active = resolveActiveTreeNodes(raw, shippedTree);
    expect(active.has(58751)).toBe(true);
    expect(active.has(17788)).toBe(true);
    expect(active.has(35941)).toBe(false);

    const imported = xmlToBuild(`<PathOfBuilding2><Build className="Witch" ascendClassName="Abyssal Lich" level="90"/>
      <Tree><Spec treeVersion="1_0" nodes="23710,35941,17788,12474,11705,15373">
        <Sockets><Socket nodeId="17788" itemId="1"/></Sockets>
      </Spec></Tree><Items><Item id="1">Rarity: RARE
Shipped Jewel
Ruby
Implicits: 0
+10 to Intelligence</Item></Items></PathOfBuilding2>`);
    expect(imported.tree.allocatedNodeIds).toContain(58751);
    expect(imported.tree.allocatedNodeIds).toContain(17788);
    expect(imported.tree.allocatedNodeIds).toContain(2516);
    expect(imported.tree.allocatedNodeIds).toContain(51142);
    expect(imported.tree.allocatedNodeIds).not.toContain(35941);
    expect(imported.tree.allocatedNodeIds).not.toContain(11705);
    expect(imported.tree.allocatedNodeIds).not.toContain(15373);
    expect(imported.items[imported.tree.socketedJewels![17788]!]?.name).toBe('Shipped Jewel');

    const roundTrip = xmlToBuild(buildToPobXml(imported));
    expect(new Set(roundTrip.tree.allocatedNodeIds)).toEqual(new Set(imported.tree.allocatedNodeIds));
    expect(roundTrip.items[roundTrip.tree.socketedJewels![17788]!]?.name).toBe('Shipped Jewel');
    expect(resolveActiveTreeNodes(roundTrip, shippedTree).has(17788)).toBe(true);
  });
});
