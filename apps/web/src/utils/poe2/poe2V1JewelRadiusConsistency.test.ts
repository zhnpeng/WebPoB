import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, type CompactTreePayload, type LocaleOverlayPack } from '@webpob/data';
import { getJewelRadiusPx, getPoe2JewelRadiusBounds, resolveActiveTreeReachability } from '@webpob/calc';
import { formatItemToPobText } from '@webpob/codec';
import {
  getPoe1ThreadOfHopeRingBounds,
  parsePoe1ThreadOfHopeRingSize,
  resolveJewelRadiusSpec,
  type JewelRadiusSpec,
} from '../jewelRadius';
import { canAllocateDisconnectedNode, resolveEntwinedRealitiesRings } from '../passiveJumpAlloc';

function loadTree(game: 'poe1' | 'poe2', version: string): PassiveTreeData {
  const payload = JSON.parse(readFileSync(new URL(`../../../public/data/${game}-tree-${version}.json`, import.meta.url), 'utf8')) as CompactTreePayload;
  return hydrateCompactTree(payload);
}

const trees = [loadTree('poe2', '1_0'), loadTree('poe2', '0_5')];
const aliases = ['From Nothing', '无根之源', '無根之源', '从无到有', '從無到有', '无中生有', '無中生有'];
const rings = [
  ['Very Small', '极小型', 650, 950],
  ['Small', '小圈', 800, 1100],
  ['Medium-Small', '中小型', 950, 1250],
  ['Medium', '中圈', 1100, 1400],
  ['Medium-Large', '中大型', 1250, 1550],
  ['Large', '大圈', 1400, 1700],
  ['Very Large', '特大圈', 1650, 1950],
  ['Massive', '巨型', 1800, 2100],
] as const;

function jewel(name: string, overrides: Partial<Item> = {}): Item {
  return {
    id: 'radius-jewel', name, baseName: 'Diamond', rarity: 'UNIQUE', slotType: 'Any',
    quality: 0, implicits: [], explicits: [], ...overrides,
  };
}

function socket(tree: PassiveTreeData): PassiveNode {
  return Object.values(tree.nodes).find(node => node.kind === 'jewel' && !node.ascendancyId &&
    !node.isClassOptionShadow && ![11184, 17788, 3367].includes(node.id))!;
}

function eligible(node: PassiveNode): boolean {
  return !node.ascendancyId && !node.isClassOptionShadow && ['small', 'notable', 'keystone'].includes(node.kind);
}

/** Independently check the complete node set as well as every included node's distance. */
function expectGeometry(spec: JewelRadiusSpec, tree: PassiveTreeData, excludedId?: number): void {
  const expected = Object.values(tree.nodes).filter(node => {
    if (!eligible(node) || node.id === excludedId) return false;
    const distance = Math.hypot(node.x - spec.centerX, node.y - spec.centerY);
    return distance >= (spec.innerRadius ?? 0) && distance <= spec.outerRadius;
  }).map(node => node.id);
  expect(spec.affectedNodeIds).toEqual(expected);
  expect(expected.length).toBeGreaterThan(0);
}

for (const tree of trees) {
  const current = tree.version === '1_0';
  const multiplier = current ? 0.84 : 1.2;
  const socketNode = socket(tree);

  describe(`PoE 2 ${tree.version} shipped-tree canvas / calc radius consistency`, () => {
    it.each(aliases)('centers %s on the remote keystone and agrees with every jump allocation', name => {
      const item = jewel(name, {
        explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
      });
      const center = tree.nodes[56349]!;
      expect(center.name.en).toBe('Chaos Inoculation');
      const spec = resolveJewelRadiusSpec(item, 'poe2', tree, socketNode)!;
      expect(spec.outerRadius).toBe(current ? 840 : 1200);
      expect(spec.outerRadius).toBe(getJewelRadiusPx('Small', 'poe2', tree.version));
      expect([spec.centerX, spec.centerY]).toEqual([center.x, center.y]);
      expect(spec.affectedNodeIds).not.toContain(center.id);
      expectGeometry(spec, tree, center.id);

      const build = createEmptyBuild('poe2');
      build.items[item.id] = item;
      build.tree.allocatedNodeIds = [socketNode.id];
      build.tree.socketedJewels = { [socketNode.id]: item.id };
      const actual = Object.values(tree.nodes)
        .filter(node => canAllocateDisconnectedNode(build, tree, node.id)).map(node => node.id);
      expect(actual).toEqual(spec.affectedNodeIds);
      if (current) {
        const near = tree.nodes[1022]!;
        const oldBand = tree.nodes[419]!;
        expect(Math.hypot(near.x - center.x, near.y - center.y)).toBeLessThanOrEqual(840);
        const oldDistance = Math.hypot(oldBand.x - center.x, oldBand.y - center.y);
        expect(oldDistance).toBeGreaterThan(840);
        expect(oldDistance).toBeLessThanOrEqual(1200);
        expect(canAllocateDisconnectedNode(build, tree, near.id)).toBe(true);
        expect(canAllocateDisconnectedNode(build, tree, oldBand.id)).toBe(false);
      }
    });

    it.each([
      ['Small', 840, 1200, 1176],
      ['Medium', 966, 1380, 1352.4],
      ['Large', 1092, 1560, 1528.8],
      ['Very Large', 1260, 1800, 1764],
    ] as const)('matches Time-Lost %s upgrades and Baryanic Leylines', (label, modern, legacy, upgraded) => {
      const item = jewel('Time-Lost Diamond', {
        baseName: 'Time-Lost Diamond', rarity: 'RARE',
        // A stale header must not override an upgrade modifier.
        rawText: 'Radius: Small', explicits: label === 'Small' ? [] : [`Upgrades Radius to ${label}`],
      });
      const spec = resolveJewelRadiusSpec(item, 'poe2', tree, socketNode)!;
      expect(spec.outerRadius).toBe(current ? modern : legacy);
      expect(spec.outerRadius).toBe(getJewelRadiusPx(label, 'poe2', tree.version));
      expectGeometry(spec, tree);
      expect(tree.nodes[36891]!.name.en).toBe('Baryanic Leylines');
      const allocated = new Set([socketNode.id, 36891]);
      const increased = resolveJewelRadiusSpec(item, 'poe2', tree, socketNode, allocated)!;
      expect(increased.outerRadius).toBeCloseTo(current ? upgraded : legacy * 1.4, 8);
      expectGeometry(increased, tree);
      const unique = resolveJewelRadiusSpec({ ...item, rarity: 'UNIQUE' }, 'poe2', tree, socketNode, allocated)!;
      expect(unique.outerRadius).toBe(spec.outerRadius);
    });

    it.each([
      ['Against the Darkness', 840, 1200, undefined],
      ['Heroic Tragedy', 1260, 1800, 'Radius: Large'],
      ['Undying Hate', 1260, 1800, 'Radius: Large'],
    ] as const)('uses the versioned fixed radius for %s', (name, modern, legacy, rawText) => {
      const item = jewel(name, { rawText });
      const spec = resolveJewelRadiusSpec(item, 'poe2', tree, socketNode)!;
      expect(spec.outerRadius).toBe(current ? modern : legacy);
      expectGeometry(spec, tree);
    });

    it('passes the effective allocation override into jump-jewel radius geometry', () => {
      const item = jewel('Time-Lost Diamond', {
        baseName: 'Time-Lost Diamond', rarity: 'RARE',
        explicits: ['Passives in Radius can be Allocated without being connected to your tree'],
      });
      const build = createEmptyBuild('poe2');
      build.items[item.id] = item;
      build.tree.allocatedNodeIds = [socketNode.id];
      build.tree.socketedJewels = { [socketNode.id]: item.id };
      const baseRadius = current ? 840 : 1200;
      const expandedNode = Object.values(tree.nodes).find(node => {
        const distance = Math.hypot(node.x - socketNode.x, node.y - socketNode.y);
        return eligible(node) && node.kind !== 'keystone' && distance > baseRadius && distance <= baseRadius * 1.4;
      })!;
      expect(expandedNode).toBeDefined();
      expect(canAllocateDisconnectedNode(build, tree, expandedNode.id)).toBe(false);
      expect(canAllocateDisconnectedNode(build, tree, expandedNode.id, new Set([socketNode.id, 36891]))).toBe(true);
    });

    for (const [label, zh, baseInner, baseOuter] of rings) {
      for (const header of [`Radius: ${label} Ring`, `范围: ${zh}`]) {
        it(`uses Controlled Metamorphosis annulus ${header}`, () => {
          const item = jewel('Controlled Metamorphosis', { rawText: header });
          const bounds = getPoe2JewelRadiusBounds(item, tree.version);
          const inner = Math.round(baseInner * multiplier * 100) / 100;
          const outer = Math.round(baseOuter * multiplier * 100) / 100;
          expect(bounds).toEqual({ inner, outer });
          const spec = resolveJewelRadiusSpec(item, 'poe2', tree, socketNode)!;
          expect([spec.innerRadius, spec.outerRadius]).toEqual([inner, outer]);
          expectGeometry(spec, tree);
          for (const id of spec.affectedNodeIds) {
            const node = tree.nodes[id]!;
            const distance = Math.hypot(node.x - socketNode.x, node.y - socketNode.y);
            expect(distance).toBeGreaterThanOrEqual(inner);
            expect(distance).toBeLessThanOrEqual(outer);
          }
        });
      }
    }

    it('keeps localized ordinary Time-Lost and From Nothing headers as discs matching calc (never annuli)', () => {
      const targetSocket = tree.nodes[7960] ?? socketNode;
      const smallTimeLost = jewel('失落的蓝宝石', { baseName: 'Time-Lost Sapphire', rarity: 'RARE', rawText: '影响范围: 小型' });
      const spec = resolveJewelRadiusSpec(smallTimeLost, 'poe2', tree, targetSocket)!;
      expect(spec.innerRadius).toBeUndefined();
      expect(spec.outerRadius).toBe(current ? 840 : 1200);
      expectGeometry(spec, tree);
      if (current && tree.nodes[7960]) {
        expect(spec.affectedNodeIds).toContain(5728);
        expect(spec.affectedNodeIds).not.toContain(47931);
      }

      const upgradedTimeLost = jewel('失落的蓝宝石', {
        baseName: 'Time-Lost Sapphire',
        rarity: 'RARE',
        rawText: '影响范围: 小型',
        explicits: ['将范围升级为极大型'],
      });
      const upgradedSpec = resolveJewelRadiusSpec(upgradedTimeLost, 'poe2', tree, targetSocket)!;
      expect(upgradedSpec.innerRadius).toBeUndefined();
      expect(upgradedSpec.outerRadius).toBe(current ? 1260 : 1800);
      expectGeometry(upgradedSpec, tree);

      const fnLocalized = jewel('从无到有', {
        rawText: '影响范围: 小型',
        explicits: ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'],
      });
      const fnSpec = resolveJewelRadiusSpec(fnLocalized, 'poe2', tree, targetSocket)!;
      expect(fnSpec.innerRadius).toBeUndefined();
      expect(fnSpec.outerRadius).toBe(current ? 840 : 1200);
      expectGeometry(fnSpec, tree, 56349);
    });

    it('matches Entwined Realities canvas rings and jump allocation', () => {
      const build = createEmptyBuild('poe2');
      expect(tree.nodes[32905]!.name.en).toBe('Entwined Realities');
      build.tree.allocatedNodeIds = [32905, 56349];
      const result = resolveEntwinedRealitiesRings(build, tree);
      expect(result).toHaveLength(1);
      const ring = result[0]!;
      expect(ring.nodeId).toBe(56349);
      expect(ring.outerRadius).toBe(current ? 1260 : 1380);
      expect(ring.outerRadius).toBe(getJewelRadiusPx(current ? 'Very Large' : 'Medium', 'poe2', tree.version));
      const center = tree.nodes[56349]!;
      expect([ring.centerX, ring.centerY]).toEqual([center.x, center.y]);
      const expected = Object.values(tree.nodes).filter(node => eligible(node) && node.kind !== 'keystone' &&
        Math.hypot(node.x - center.x, node.y - center.y) <= ring.outerRadius).map(node => node.id);
      expect(expected.length).toBeGreaterThan(0);
      expect(ring.affectedNodeIds).toEqual(expected);
      expect(Object.values(tree.nodes).filter(node => canAllocateDisconnectedNode(build, tree, node.id))
        .map(node => node.id)).toEqual(expected);

      // Preserve shipped coordinates but isolate every target so graph paths cannot mask a bad jump.
      const start = tree.classStartNodeIds[build.classId]!;
      const isolated: PassiveTreeData = { ...tree, nodes: Object.fromEntries(Object.values(tree.nodes).map(node =>
        [node.id, { ...node, adjacent: node.id === start ? [32905, center.id] : [] }])) };
      const targets = Object.values(tree.nodes).filter(eligible);
      build.tree.allocatedNodeIds = [start, 32905, ...targets.map(node => node.id)];
      const { reachable } = resolveActiveTreeReachability(build, isolated);
      expect(targets.filter(node => node.id !== center.id && reachable.has(node.id)).map(node => node.id)).toEqual(expected);
      if (current) {
        const distance = (node: PassiveNode) => Math.hypot(node.x - center.x, node.y - center.y);
        expect(targets.some(node => distance(node) > 966 && distance(node) <= 1260 && reachable.has(node.id))).toBe(true);
        expect(targets.some(node => distance(node) > 1260 && reachable.has(node.id))).toBe(false);
      }
    });
  });
}

it('applies an explicit Medium jewel grant only around allocated keystones on 1_0', () => {
  const build = createEmptyBuild('poe2');
  const tree = trees[0]!;
  const center = tree.nodes[56349]!;
  const origin = socket(tree);
  const item = jewel('Synthetic', {
    explicits: ['Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree'],
  });
  build.items[item.id] = item;
  build.tree.allocatedNodeIds = [center.id, origin.id];
  build.tree.socketedJewels = { [origin.id]: item.id };
  const [ring] = resolveEntwinedRealitiesRings(build, tree);
  expect(ring).toMatchObject({ outerRadius: 966, nodeId: center.id });
  const nearSocket = Object.values(tree.nodes).find(node => eligible(node) && node.kind !== 'keystone' &&
    Math.hypot(node.x - origin.x, node.y - origin.y) < 840 && Math.hypot(node.x - center.x, node.y - center.y) > 966)!;
  expect(canAllocateDisconnectedNode(build, tree, nearSocket.id)).toBe(false);
  expect(canAllocateDisconnectedNode(build, tree, ring!.affectedNodeIds[0]!)).toBe(true);
});

it('keeps Entwined Realities canvas rings aligned for active anoints, customMods, locked slots, and replaced node 32905', () => {
  const tree = trees[0]!;
  const centerId = 56349;
  const mediumLine = 'Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree';

  const anointed = createEmptyBuild('poe2');
  anointed.classId = 'Druid';
  anointed.tree.allocatedNodeIds = [61525, centerId];
  anointed.items.amu = {
    id: 'amu', name: 'Amber Amulet', baseName: 'Amber Amulet', slotType: 'Amulet', rarity: 'RARE',
    quality: 0, implicits: [], explicits: ['Allocates Entwined Realities'],
  };
  anointed.equipped.Amulet = 'amu';
  expect(resolveEntwinedRealitiesRings(anointed, tree)).toEqual([
    expect.objectContaining({ nodeId: centerId, outerRadius: 1260 }),
  ]);

  const custom = createEmptyBuild('poe2');
  custom.classId = 'Druid';
  custom.tree.allocatedNodeIds = [61525, centerId];
  custom.config.customMods = mediumLine;
  expect(resolveEntwinedRealitiesRings(custom, tree)).toEqual([
    expect.objectContaining({ nodeId: centerId, outerRadius: 966 }),
  ]);

  const lockedRing3 = createEmptyBuild('poe2');
  lockedRing3.classId = 'Druid';
  lockedRing3.tree.allocatedNodeIds = [61525, centerId];
  lockedRing3.items.r3 = {
    id: 'r3', name: 'Gold Ring', baseName: 'Gold Ring', slotType: 'Ring 3', rarity: 'RARE',
    quality: 0, implicits: [], explicits: [mediumLine],
  };
  lockedRing3.equipped['Ring 3'] = 'r3';
  expect(resolveEntwinedRealitiesRings(lockedRing3, tree)).toEqual([]);

  const overridden = createEmptyBuild('poe2');
  overridden.classId = 'Druid';
  overridden.tree.allocatedNodeIds = [61525, centerId, 32905];
  overridden.tree.nodeOverrides = { 32905: { stats: ['+10 to maximum Life'] } };
  expect(resolveEntwinedRealitiesRings(overridden, tree)).toEqual([]);

  const twPack = JSON.parse(readFileSync(new URL('../../../public/data/poe2-i18n-zh-TW.json', import.meta.url), 'utf8')) as LocaleOverlayPack;
  const rawCases = [
    [tree.nodes[32905]!.stats[0]!, 1260],
    [tree.nodes[32905]!.statsZh![0]!, 1260],
    [twPack.treeOverlays!['1_0']!.nodeStats['32905']![0]!, 1260],
    [trees[1]!.nodes[32905]!.statsZh![0]!, 966],
    [twPack.nodeStats['32905']![0]!, 966],
  ] as const;
  for (const [rawLine, expectedOuter] of rawCases) {
    const onGear = createEmptyBuild('poe2');
    onGear.classId = 'Druid';
    onGear.tree.allocatedNodeIds = [61525, centerId];
    onGear.items.amu = {
      id: 'amu', name: 'Amber Amulet', baseName: 'Amber Amulet', slotType: 'Amulet', rarity: 'RARE',
      quality: 0, implicits: [], explicits: [rawLine],
    };
    onGear.equipped.Amulet = 'amu';
    expect(resolveEntwinedRealitiesRings(onGear, tree)).toEqual([
      expect.objectContaining({ nodeId: centerId, outerRadius: expectedOuter }),
    ]);

    const inCustom = createEmptyBuild('poe2');
    inCustom.classId = 'Druid';
    inCustom.tree.allocatedNodeIds = [61525, centerId];
    inCustom.config.customMods = rawLine;
    expect(resolveEntwinedRealitiesRings(inCustom, tree)).toEqual([
      expect.objectContaining({ nodeId: centerId, outerRadius: expectedOuter }),
    ]);
  }
});

describe('PoE 1 radius non-regression through shared geometry', () => {
  const modern = loadTree('poe1', '3_30');
  for (const version of ['3_30', '3_15']) {
    const tree = { ...modern, version };
    const socketNode = socket(tree);
    const legacy = version === '3_15';
    it.each([
      ['Small', 960, 800], ['Medium', 1440, 1200], ['Large', 1800, 1500],
      ['Very Large', 2400, 1800], ['Massive', 2880, 1800],
    ] as const)(`${version} ordinary %s disc`, (label, currentRadius, legacyRadius) => {
      const spec = resolveJewelRadiusSpec(jewel('Synthetic Jewel', { rawText: `Radius: ${label}` }), 'poe1', tree, socketNode)!;
      expect(spec.outerRadius).toBe(legacy ? legacyRadius : currentRadius);
      expect(spec.innerRadius).toBeUndefined();
      expectGeometry(spec, tree);
    });
    it.each([
      ['Small', 960, 1320, 850, 1100], ['Medium', 1320, 1680, 1150, 1400],
      ['Large', 1680, 2040, 1450, 1700], ['Very Large', 2040, 2400, 1750, 2000],
      ['Massive', 2400, 2880, 1750, 2000],
    ] as const)(`${version} Thread of Hope %s ring`, (label, inner, outer, oldInner, oldOuter) => {
      const item = jewel('Thread of Hope', { rawText: `Radius: ${label} Ring` });
      const expected = { inner: legacy ? oldInner : inner, outer: legacy ? oldOuter : outer };
      expect(parsePoe1ThreadOfHopeRingSize(item)).toBe(label);
      expect(getPoe1ThreadOfHopeRingBounds(label, version)).toEqual(expected);
      const spec = resolveJewelRadiusSpec(item, 'poe1', tree, socketNode)!;
      expect([spec.innerRadius, spec.outerRadius]).toEqual([expected.inner, expected.outer]);
      expectGeometry(spec, tree);
    });
  }
});

it.each(aliases)('exports Radius: Small for From Nothing alias %s', name => {
  const text = formatItemToPobText(jewel(name), 'poe2');
  expect(text.split('\n').filter(line => line.startsWith('Radius:'))).toEqual(['Radius: Small']);
});
