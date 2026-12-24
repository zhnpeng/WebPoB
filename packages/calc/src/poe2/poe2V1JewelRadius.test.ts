import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  createSamplePoe2Build,
  findShortestPathToNode,
  getAscendancyStartNodeId,
  hydrateCompactTree,
} from '@webpob/data';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import {
  evaluateRadiusAndDistanceJewels,
  getJewelRadiusPx,
  type JewelRadiusLabel,
} from '../jewelAndTreeSetup.js';
import { evaluateTimelessJewels } from '../timelessTreeRuntime.js';
import {
  filterPoe2LimitedJewels,
  getPoe2JewelDistanceMultiplier,
  getPoe2JewelRadiusBounds,
  getPoe2JewelRadiusPx,
  isPoe2AttributeTravelSmall,
} from './jewelAndTreePoe2.js';

function loadTree(version: string): PassiveTreeData {
  return hydrateCompactTree(JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-tree-${version}.json`, import.meta.url), 'utf8',
  )) as Parameters<typeof hydrateCompactTree>[0]);
}

const trees = { '1_0': loadTree('1_0'), '0_5': loadTree('0_5') };
const fromNothingNames = ['From Nothing', '无根之源', '無根之源', '从无到有', '從無到有', '无中生有', '無中生有'];
const discRadii: [JewelRadiusLabel, number, number][] = [
  ['Small', 840, 1200], ['Medium', 966, 1380], ['Large', 1092, 1560],
  ['Very Large', 1260, 1800], ['Massive', 1260, 1800],
];
const rings = [
  ['Very Small', 546, 798, 780, 1140],
  ['Small', 672, 924, 960, 1320],
  ['Medium-Small', 798, 1050, 1140, 1500],
  ['Medium', 924, 1176, 1320, 1680],
  ['Medium-Large', 1050, 1302, 1500, 1860],
  ['Large', 1176, 1428, 1680, 2040],
  ['Very Large', 1386, 1638, 1980, 2340],
  ['Massive', 1512, 1764, 2160, 2520],
] as const;

function jewel(name: string, explicits: string[] = [], extra: Partial<Item> = {}): Item {
  return { id: 'radius-jewel', name, baseName: 'Diamond', rarity: 'UNIQUE',
    slotType: 'Any', quality: 0, implicits: [], explicits, ...extra };
}
const distance = (a: PassiveNode, b: PassiveNode) => Math.hypot(a.x - b.x, a.y - b.y);
const mainPassive = (n: PassiveNode) => !n.ascendancyId && !n.isClassOptionShadow
  && (n.kind === 'small' || n.kind === 'notable' || n.kind === 'keystone');

function findNode(tree: PassiveTreeData, predicate: (n: PassiveNode) => boolean): PassiveNode {
  const found = Object.values(tree.nodes).find(n => mainPassive(n) && predicate(n));
  expect(found, `real ${tree.version} tree must contain the requested distance-band witness`).toBeDefined();
  return found!;
}

/** Keep all shipped coordinates and edges; allocate real paths only for the grant sources. */
function rootedBuild(tree: PassiveTreeData, item: Item, socketId = 7960, classId = 'Witch'): Build {
  const sample = createSamplePoe2Build();
  const root = tree.classStartNodeIds[classId]!;
  expect(tree.nodes[socketId]?.kind).toBe('jewel');
  const path = findShortestPathToNode(tree, new Set([root]), socketId);
  expect(path.length).toBeGreaterThan(0);
  return { ...sample, classId, ascendancyId: '', items: { [item.id]: item }, equipped: {}, skills: [], tree: {
    ...sample.tree, treeVersion: tree.version, allocatedNodeIds: [root, ...path],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], masteryEffects: {},
    socketedJewels: { [socketId]: item.id },
  } };
}

function evaluate(tree: PassiveTreeData, socketId: number, item: Item, ids: number[]) {
  return evaluateRadiusAndDistanceJewels([{ nodeId: socketId, jewel: item }], tree,
    new Set([socketId, ...ids]), 0);
}
const grantedLines = (result: ReturnType<typeof evaluate>) => result.addedStatLines.flatMap(entry => entry.lines);

// Radius constants follow upstream PassiveTreeJewelDistanceMultiplier and JewelRadii.
describe('PoE 2 1.0 versioned jewel geometry', () => {
  it.each([['1_0', 0.84], ['1_1', 0.84], [undefined, 0.84], ['0_5', 1.2], ['0_1', 1.2]] as const)(
    'uses the exact multiplier for %s', (version, multiplier) => {
      expect(getPoe2JewelDistanceMultiplier(version)).toBe(multiplier);
    },
  );
  it.each(discRadii)('%s disc respects current, default, and historical versions', (label, current, historical) => {
    expect(getPoe2JewelRadiusPx(label, '1_0')).toBe(current);
    expect(getPoe2JewelRadiusPx(label)).toBe(current);
    expect(getPoe2JewelRadiusPx(label, '0_5')).toBe(historical);
    for (const [version, outer] of [['1_0', current], ['0_5', historical]] as const) {
      expect(getPoe2JewelRadiusBounds(jewel('Synthetic', [`Radius: ${label}`]), version)).toEqual({ inner: 0, outer });
    }
  });
  it.each(rings)('%s Controlled Metamorphosis annulus respects tree version', (label, inner, outer, oldInner, oldOuter) => {
    const item = jewel('Controlled Metamorphosis', [`Only affects Passives in ${label} Ring`]);
    expect(getPoe2JewelRadiusBounds(item, '1_0')).toEqual({ inner, outer });
    expect(getPoe2JewelRadiusBounds(item)).toEqual({ inner, outer });
    expect(getPoe2JewelRadiusBounds(item, '0_5')).toEqual({ inner: oldInner, outer: oldOuter });
  });
});

describe('From Nothing on shipped PoE 2 trees', () => {
  it.each(fromNothingNames)('%s reaches and counts only the 840px inner passives around Chaos Inoculation', name => {
    const tree = trees['1_0'];
    const center = tree.nodes[56349]!;
    expect(center.name.en).toBe('Chaos Inoculation');
    const item = jewel(name, ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree']);
    const build = rootedBuild(tree, item);
    const baseline = new Set(build.tree.allocatedNodeIds);
    const isolated = (n: PassiveNode) => !baseline.has(n.id) && n.id !== center.id
      && !n.adjacent.some(id => baseline.has(id) || id === center.id);
    const inside = findNode(tree, n => isolated(n) && distance(n, center) <= 840);
    const outside = findNode(tree, n => isolated(n) && !n.adjacent.includes(inside.id)
      && distance(n, center) > 840 && distance(n, center) <= 1200);
    build.tree.allocatedNodeIds.push(inside.id, outside.id, center.id);
    const reachable = resolveActiveTreeReachability(build, tree).reachable;
    expect(reachable.has(inside.id)).toBe(true);
    expect(reachable.has(outside.id)).toBe(false);
    expect(reachable.has(center.id)).toBe(false);
    expect(evaluate(tree, 7960, item, [inside.id, outside.id, center.id]).details).toEqual([
      expect.objectContaining({ kind: 'from-nothing', radiusPx: 840, nodesInRadius: 1 }),
    ]);
    expect(evaluate(tree, 7960, item, [outside.id, center.id]).details[0]?.nodesInRadius).toBe(0);
  });

  it('retains the 1200px historical radius on the real 0_5 tree', () => {
    const tree = trees['0_5'];
    const center = tree.nodes[56349]!;
    const item = jewel('From Nothing', ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree']);
    const build = rootedBuild(tree, item);
    const baseline = new Set(build.tree.allocatedNodeIds);
    const inside = findNode(tree, n => !baseline.has(n.id) && !n.adjacent.some(id => baseline.has(id) || id === center.id)
      && distance(n, center) > 840 && distance(n, center) <= 1200);
    build.tree.allocatedNodeIds.push(inside.id, center.id);
    const reachable = resolveActiveTreeReachability(build, tree).reachable;
    expect(reachable.has(inside.id)).toBe(true);
    expect(reachable.has(center.id)).toBe(false);
    expect(evaluate(tree, 7960, item, [inside.id, center.id]).details[0]).toMatchObject({ radiusPx: 1200, nodesInRadius: 1 });
  });

  it.each(fromNothingNames)('shares the From Nothing limit across the %s alias', name => {
    expect(filterPoe2LimitedJewels([
      { nodeId: 200, jewel: jewel(name) }, { nodeId: 100, jewel: jewel('From Nothing') },
    ]).map(entry => entry.nodeId)).toEqual([100]);
  });
});

describe('regular and special jewels on the shipped 1_0 tree', () => {
  const tree = trees['1_0'];
  const socket = tree.nodes[344]!;
  const bonus = 'Small Passive Skills in Radius also grant +7 to maximum Life';
  const regularSmall = (n: PassiveNode) => n.kind === 'small' && !isPoe2AttributeTravelSmall(n);

  it('expands a non-unique Time-Lost jewel from 840px to 1176px only with Baryanic Leylines allocated', () => {
    expect(tree.nodes[36891]!.name.en).toBe('Baryanic Leylines');
    expect(tree.nodes[36891]!.stats).toContain('Non-Unique Time-Lost Jewels have 40% increased radius');
    const inside = findNode(tree, n => regularSmall(n) && distance(n, socket) <= 840);
    const expanded = findNode(tree, n => regularSmall(n) && distance(n, socket) > 840 && distance(n, socket) <= 1176);
    const outside = findNode(tree, n => regularSmall(n) && distance(n, socket) > 1176 && distance(n, socket) <= 1200);
    const item = jewel('Synthetic Time-Lost', [bonus], { baseName: 'Time-Lost Ruby', rarity: 'RARE' });
    expect(evaluate(tree, socket.id, item, [inside.id]).details[0]).toMatchObject({ radiusPx: 840, nodesInRadius: 1 });
    expect(grantedLines(evaluate(tree, socket.id, item, [inside.id]))).toEqual(['+7 to maximum Life']);
    expect(grantedLines(evaluate(tree, socket.id, item, [expanded.id]))).toEqual([]);
    const withLeylines = evaluate(tree, socket.id, item, [expanded.id, 36891]);
    expect(withLeylines.details[0]).toMatchObject({ radiusPx: 840 * 1.4, nodesInRadius: 1 });
    expect(grantedLines(withLeylines)).toEqual(['+7 to maximum Life']);
    expect(evaluate(tree, socket.id, item, [outside.id, 36891]).details[0]?.nodesInRadius).toBe(0);
    expect(grantedLines(evaluate(tree, socket.id, item, [outside.id, 36891]))).toEqual([]);
  });

  it('keeps Against the Darkness at 840px even with Baryanic Leylines', () => {
    const inside = findNode(tree, n => regularSmall(n) && distance(n, socket) <= 840);
    const outside = findNode(tree, n => regularSmall(n) && distance(n, socket) > 840 && distance(n, socket) <= 1200);
    const item = jewel('Against the Darkness', [bonus], { baseName: 'Time-Lost Diamond' });
    const result = evaluate(tree, socket.id, item, [inside.id, outside.id, 36891]);
    expect(result.details[0]).toMatchObject({ radiusPx: 840, nodesInRadius: 1 });
    expect(grantedLines(result)).toEqual(['+7 to maximum Life']);
    expect(grantedLines(evaluate(tree, socket.id, item, [outside.id, 36891]))).toEqual([]);
  });

  it.each([
    ['Heroic Tragedy', 'Remembrancing 123 songworthy deeds by the line of Vorana'],
    ['Undying Hate', 'Honouring 123 souls desecrated in the name of Kulemak'],
  ])('%s conquers within 1260px and excludes a real keystone in the old 1800px disc', (name, line) => {
    const keystone = findNode(tree, n => n.kind === 'keystone'
      && distance(n, socket) > 1260 && distance(n, socket) <= 1800);
    const inside = findNode(tree, n => n.kind === 'small' && distance(n, socket) <= 1260);
    const item = jewel(name, [line]);
    const result = evaluateTimelessJewels([{ nodeId: socket.id, jewel: item }], tree,
      new Set([socket.id, inside.id, keystone.id]), { game: 'poe2' });
    expect(result.details[0]?.radiusPx).toBe(1260);
    expect(result.conqueredNodeIds.has(inside.id)).toBe(true);
    expect(result.conqueredNodeIds.has(keystone.id)).toBe(false);
    expect(result.replacedKeystones.some(entry => entry.replacedNodeId === keystone.id)).toBe(false);
    // Same geometry with a historical version proves the excluded keystone is a radius witness.
    const oldRadius = evaluateTimelessJewels([{ nodeId: socket.id, jewel: item }], { ...tree, version: '0_5' },
      new Set([socket.id, keystone.id]), { game: 'poe2' });
    expect(oldRadius.details[0]?.radiusPx).toBe(1800);
    expect(oldRadius.conqueredNodeIds.has(keystone.id)).toBe(true);
    expect(oldRadius.replacedKeystones.some(entry => entry.replacedNodeId === keystone.id)).toBe(true);
    const historicalTree = trees['0_5'];
    const historicalSocket = historicalTree.nodes[7960]!;
    expect(evaluateTimelessJewels([{ nodeId: historicalSocket.id, jewel: item }], historicalTree,
      new Set([historicalSocket.id]), { game: 'poe2' }).details[0]?.radiusPx).toBe(1800);
  });

  it('Oracle Entwined Realities grants Very Large jump reach within 1260px of allocated keystones', () => {
    const build = rootedBuild(tree, jewel('Synthetic'), 7960, 'Druid');
    build.ascendancyId = 'Oracle';
    const oracleStart = getAscendancyStartNodeId(tree, 'Oracle')!;
    expect(tree.nodes[32905]!.name.en).toBe('Entwined Realities');
    const oraclePath = findShortestPathToNode(tree, new Set([oracleStart]), 32905);
    expect(oraclePath.length).toBeGreaterThan(0);
    const center = tree.nodes[56349]!;
    const keystonePath = findShortestPathToNode(tree, new Set(build.tree.allocatedNodeIds), center.id);
    expect(keystonePath.length).toBeGreaterThan(0);
    build.tree.allocatedNodeIds.push(oracleStart, ...oraclePath, ...keystonePath);
    const baseline = new Set(build.tree.allocatedNodeIds);
    const allocatedKeystones = [...baseline].map(id => tree.nodes[id]!).filter(n => n.kind === 'keystone');
    const isolated = (n: PassiveNode) => n.kind !== 'keystone' && !baseline.has(n.id) && !n.adjacent.some(id => baseline.has(id));
    const inside = findNode(tree, n => isolated(n) && distance(n, center) > 966 && distance(n, center) <= 1260);
    const outside = findNode(tree, n => isolated(n) && !n.adjacent.includes(inside.id)
      && distance(n, center) > 1260 && distance(n, center) <= 1380
      && allocatedKeystones.every(ks => distance(n, ks) > 1260));
    build.tree.allocatedNodeIds.push(inside.id, outside.id);
    const reachable = resolveActiveTreeReachability(build, tree).reachable;
    expect(reachable.has(32905)).toBe(true);
    expect(reachable.has(center.id)).toBe(true);
    expect(reachable.has(inside.id)).toBe(true);
    expect(reachable.has(outside.id)).toBe(false);
    expect(resolveActiveTreeReachability(build, { ...tree, version: '0_5' }).reachable.has(outside.id)).toBe(true);
    // Without Entwined Realities the inner witness has no connected allocation path.
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 32905);
    expect(resolveActiveTreeReachability(build, tree).reachable.has(inside.id)).toBe(false);
  });

  it('keeps localized ordinary radius headers as discs while preserving Controlled Metamorphosis annuli', () => {
    const discCases = [
      ['影响范围: 小型', 840, 1200],
      ['范围: 中型', 966, 1380],
      ['影響範圍: 大型', 1092, 1560],
      ['范围: 极大型', 1260, 1800],
      ['影響範圍: 非常大型', 1260, 1800],
    ] as const;
    for (const [header, r10, r05] of discCases) {
      const timeLost = jewel('失落的蓝宝石', [], { baseName: 'Time-Lost Sapphire', rarity: 'RARE', rawText: header });
      expect(getPoe2JewelRadiusBounds(timeLost, '1_0')).toEqual({ inner: 0, outer: r10 });
      expect(getPoe2JewelRadiusBounds(timeLost, '0_5')).toEqual({ inner: 0, outer: r05 });
    }
    const fnLocalized = jewel('从无到有', ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'], {
      rawText: '影响范围: 小型',
    });
    expect(getPoe2JewelRadiusBounds(fnLocalized, '1_0')).toEqual({ inner: 0, outer: 840 });
    expect(getPoe2JewelRadiusBounds(fnLocalized, '0_5')).toEqual({ inner: 0, outer: 1200 });

    const upgraded = jewel('失落的蓝宝石', ['将范围升级为极大型'], {
      baseName: 'Time-Lost Sapphire',
      rarity: 'RARE',
      rawText: '影响范围: 小型',
    });
    expect(getPoe2JewelRadiusBounds(upgraded, '1_0')).toEqual({ inner: 0, outer: 1260 });
    expect(getPoe2JewelRadiusBounds(upgraded, '0_5')).toEqual({ inner: 0, outer: 1800 });

    const controlled = jewel('可控变形', [], { rawText: '影响范围: 小型' });
    expect(getPoe2JewelRadiusBounds(controlled, '1_0')).toEqual({ inner: 672, outer: 924 });
    expect(getPoe2JewelRadiusBounds(controlled, '0_5')).toEqual({ inner: 960, outer: 1320 });
  });
});

describe('PoE 1 radius non-regression through the shared API', () => {
  it.each([
    ['Small', 960, 800], ['Medium', 1440, 1200], ['Large', 1800, 1500],
    ['Very Large', 2400, 1800], ['Massive', 2880, 1800],
  ] as const)('%s preserves 3_30 and 3_15 radii', (label, current, legacy) => {
    expect(getJewelRadiusPx(label, 'poe1', '3_30')).toBe(current);
    expect(getJewelRadiusPx(label, 'poe1', '3_15')).toBe(legacy);
  });
});
