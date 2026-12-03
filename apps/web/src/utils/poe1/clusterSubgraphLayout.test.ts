import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { importBuildFromCode } from '@webpob/codec';
import {
  createEmptyBuild,
  getTreeForGame,
  hydrateCompactTree,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import {
  POE1_CLUSTER_ORBIT_RADII,
  POE1_EXPANSION_SOCKET_PROXIES,
  POE1_NESTED_PROXY_SOCKET_IDS,
  autoAllocateSocketedClusterSubgraph,
  encodeClusterNodeId,
  isClusterJewelItem,
  isJewelItem,
  listBuildJewelSocketEntries,
  parseClusterJewelVisualMeta,
  pruneDisconnectedClusterSubgraphNodes,
  synthesizePoE1ClusterSubgraphs,
  toggleClusterSubgraphNode,
} from './clusterSubgraphLayout';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
}));

import { useWebPobStore } from '../../store/useWebPobStore';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, '../../../../..');
const dataDir = path.join(rootDir, 'apps/web/public/data');
const ninjaDir = path.join(rootDir, 'fixtures/ninja');

interface NinjaFixtureFile {
  builds: Array<{ id: string; title: string; pobCode: string }>;
}

describe('PoE 1 nested Cluster Jewel geometry, socket bindings & ItemsTab listing', () => {
  beforeAll(() => {
    const poe1Tree = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf-8'),
    ) as CompactTreePayload;
    const poe2Tree = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf-8'),
    ) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(poe1Tree));
    registerTreeData(hydrateCompactTree(poe2Tree));
  });

  beforeEach(() => {
    useWebPobStore.setState({
      build: createEmptyBuild('poe1'),
      past: [],
      future: [],
      ensureOfficialDataLoaded: vi.fn(async () => {}),
    });
  });

  it('strips {crafted} PoB tags when parsing Cluster Jewel visual metadata', () => {
    const mediumCluster: Item = {
      id: 'med_crafted',
      name: 'Rapture Star',
      baseName: 'Medium Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        '{crafted}Adds 4 Passive Skills',
        '{crafted}1 Added Passive Skill is a Jewel Socket',
        '{crafted}Added Small Passive Skills grant: 12% increased Trap and Mine Damage',
      ],
      explicits: [
        'Added Small Passive Skills also grant: +4% to Chaos Resistance',
        '1 Added Passive Skill is Guerilla Tactics',
        '1 Added Passive Skill is Surprise Sabotage',
      ],
    };

    const meta = parseClusterJewelVisualMeta(mediumCluster);
    expect(meta.size).toBe('Medium');
    expect(meta.sizeIndex).toBe(1);
    expect(meta.totalAdded).toBe(4);
    expect(meta.socketCount).toBe(1);
    expect(meta.notableNames).toEqual(['Guerilla Tactics', 'Surprise Sabotage']);
    expect(meta.smallGrants).toEqual([
      '12% increased Trap and Mine Damage',
      '+4% to Chaos Resistance',
    ]);
  });

  it('synthesizes non-overlapping Large -> Medium -> Small subgraphs & binds child jewels on real poe1-assassin-winter-orb', () => {
    const poe1Builds = (
      JSON.parse(fs.readFileSync(path.join(ninjaDir, 'poe1-builds.json'), 'utf-8')) as NinjaFixtureFile
    ).builds;
    const assassinCode = poe1Builds.find((b) => b.id === 'poe1-assassin-winter-orb')!.pobCode;
    const { build } = importBuildFromCode(assassinCode);
    const tree = getTreeForGame('poe1', build.tree.treeVersion);

    const subgraphs = synthesizePoE1ClusterSubgraphs(build, tree, true);
    // 1 Outer Large (32763) + 2 Nested Mediums (6910, 33753) = 3 subgraphs
    expect(subgraphs).toHaveLength(3);

    const largeSg = subgraphs.find((g) => g.parentSocketId === 32763)!;
    const medTopSg = subgraphs.find((g) => g.parentSocketId === 6910)!;
    const medBotSg = subgraphs.find((g) => g.parentSocketId === 33753)!;
    expect(largeSg).toBeDefined();
    expect(medTopSg).toBeDefined();
    expect(medBotSg).toBeDefined();

    // Exact PoB 1 orbit radii (Large = 335, Medium = 162 — never oversized 320!)
    expect(largeSg.ringRadius).toBe(POE1_CLUSTER_ORBIT_RADII[2]);
    expect(medTopSg.ringRadius).toBe(POE1_CLUSTER_ORBIT_RADII[1]);
    expect(medBotSg.ringRadius).toBe(POE1_CLUSTER_ORBIT_RADII[1]);

    // Medium clusters must be well separated vertically (center distance > 1400 >> 2 * 162)
    const medCenterDist = Math.hypot(medTopSg.cx - medBotSg.cx, medTopSg.cy - medBotSg.cy);
    expect(medCenterDist).toBeGreaterThan(1300);

    // Neither Medium circle may overlap the parent Large circle (center distance > 335 + 162 = 497)
    expect(Math.hypot(medTopSg.cx - largeSg.cx, medTopSg.cy - largeSg.cy)).toBeGreaterThan(
      largeSg.ringRadius + medTopSg.ringRadius,
    );
    expect(Math.hypot(medBotSg.cx - largeSg.cx, medBotSg.cy - largeSg.cy)).toBeGreaterThan(
      largeSg.ringRadius + medBotSg.ringRadius,
    );

    // Large cluster child jewel sockets bind to 6910 (Rapture Star) and 33753 (Dragon Stone)
    const largeSockets = largeSg.nodes.filter((n) => n.kind === 'jewel');
    expect(largeSockets.map((s) => s.id).sort((a, b) => a - b)).toEqual([6910, 33753]);
    expect(largeSockets.every((s) => Boolean(s.socketedItem) && s.allocated)).toBe(true);

    // Medium cluster child jewel sockets bind to 18436 (Plague Ruin) and 22748 (Forbidden Flesh)!
    const smallTopSocket = medTopSg.nodes.find((n) => n.kind === 'jewel')!;
    const smallBotSocket = medBotSg.nodes.find((n) => n.kind === 'jewel')!;
    expect(smallTopSocket.id).toBe(18436);
    expect(smallTopSocket.allocated).toBe(true);
    expect(smallTopSocket.socketedItem?.name).toBe('Plague Ruin');

    expect(smallBotSocket.id).toBe(22748);
    expect(smallBotSocket.allocated).toBe(true);
    expect(smallBotSocket.socketedItem?.name).toBe('Forbidden Flesh');

    // ItemsTab listing exposes all socketed jewels across zh-CN, zh-TW, and en in hierarchical depth order
    for (const locale of ['zh-CN', 'zh-TW', 'en'] as const) {
      const entries = listBuildJewelSocketEntries(build, tree, locale);
      const byId = new Map(entries.map((e) => [e.nodeId, e]));
      expect(byId.get(32763)?.depth).toBe(0);
      expect(byId.get(6910)?.depth).toBe(1);
      expect(byId.get(6910)?.parentSocketId).toBe(32763);
      expect(byId.get(18436)?.depth).toBe(2);
      expect(byId.get(18436)?.parentSocketId).toBe(6910);
      expect(byId.get(18436)?.item?.name).toBe('Plague Ruin');
      expect(byId.get(22748)?.depth).toBe(2);
      expect(byId.get(22748)?.parentSocketId).toBe(33753);
      expect(byId.get(22748)?.item?.name).toBe('Forbidden Flesh');
    }
  });

  it('synthesizes 3-tier Large -> Medium -> Small Cluster Jewel rings (335 / 162 / 82) with open-arc Small pathing', () => {
    const tree = getTreeForGame('poe1', '3_30');
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [54447, 32763];

    const largeCluster: Item = {
      id: 'c_large',
      name: 'Storm Large',
      baseName: 'Large Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        'Adds 8 Passive Skills',
        '2 Added Passive Skills are Jewel Sockets',
        'Added Small Passive Skills grant: 12% increased Lightning Damage',
      ],
      explicits: [
        '1 Added Passive Skill is Storm Drinker',
        '1 Added Passive Skill is Prismatic Heart',
      ],
    };
    const medCluster: Item = {
      id: 'c_med',
      name: 'Crit Medium',
      baseName: 'Medium Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        'Adds 4 Passive Skills',
        '1 Added Passive Skill is a Jewel Socket',
        'Added Small Passive Skills grant: 15% increased Critical Strike Chance',
      ],
      explicits: ['1 Added Passive Skill is Basics of Pain'],
    };
    const smallCluster: Item = {
      id: 'c_small',
      name: 'Life Small',
      baseName: 'Small Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        'Adds 3 Passive Skills',
        'Added Small Passive Skills grant: 4% increased maximum Life',
      ],
      explicits: ['1 Added Passive Skill is Fettle'],
    };

    build.items = {
      [largeCluster.id]: largeCluster,
      [medCluster.id]: medCluster,
      [smallCluster.id]: smallCluster,
    };
    build.tree.socketedJewels = {
      32763: largeCluster.id,
      6910: medCluster.id,
      18436: smallCluster.id,
    };

    let hydrated = autoAllocateSocketedClusterSubgraph(build, tree, 32763);
    hydrated = autoAllocateSocketedClusterSubgraph(hydrated, tree, 6910);
    hydrated = autoAllocateSocketedClusterSubgraph(hydrated, tree, 18436);

    const subgraphs = synthesizePoE1ClusterSubgraphs(hydrated, tree, true);
    expect(subgraphs).toHaveLength(3);

    const largeSg = subgraphs.find((g) => g.parentSocketId === 32763)!;
    const medSg = subgraphs.find((g) => g.parentSocketId === 6910)!;
    const smallSg = subgraphs.find((g) => g.parentSocketId === 18436)!;

    expect(largeSg.ringRadius).toBe(335);
    expect(largeSg.closeLoop).toBe(true);
    expect(medSg.ringRadius).toBe(162);
    expect(medSg.closeLoop).toBe(true);
    expect(smallSg.ringRadius).toBe(82);
    expect(smallSg.closeLoop).toBe(false);
    // 3-passive Small Cluster has 1 entrance bridge + 2 arc connectors (0->2, 2->4), never closing 4->0
    expect(smallSg.nodes).toHaveLength(3);
    expect(smallSg.connectors).toHaveLength(3);

    // Unallocating Medium socket 6910 prunes the downstream Medium & Small cluster nodes cleanly
    const afterUnallocMed = toggleClusterSubgraphNode(hydrated, tree, 6910);
    expect(afterUnallocMed.tree.allocatedNodeIds).not.toContain(6910);
    expect(afterUnallocMed.tree.clusterNodeIds).not.toContain(18436);
    const smallNotableId = encodeClusterNodeId({
      nodeIndex: 4,
      sizeIndex: 0,
      largeSocketIndex: 4,
      mediumSocketIndex: 0,
    });
    expect(afterUnallocMed.tree.clusterNodeIds).not.toContain(smallNotableId);

    // Re-allocating Medium socket 6910 -> Small socket 18436 -> Small notable via shortest path
    const step1 = toggleClusterSubgraphNode(afterUnallocMed, tree, 6910);
    expect(step1.tree.allocatedNodeIds).toContain(6910);
    const step2 = toggleClusterSubgraphNode(step1, tree, 18436);
    expect(step2.tree.clusterNodeIds).toContain(18436);
    const step3 = toggleClusterSubgraphNode(step2, tree, smallNotableId);
    expect(step3.tree.clusterNodeIds).toContain(smallNotableId);

    // Pruning when outer socket 32763 is unallocated removes all cluster & nested proxy allocations
    const stripped = pruneDisconnectedClusterSubgraphNodes(
      {
        ...step3,
        tree: {
          ...step3.tree,
          allocatedNodeIds: step3.tree.allocatedNodeIds.filter((id) => id !== 32763),
        },
      },
      tree,
    );
    expect(stripped.clusterNodeIds).toEqual([]);
    expect(stripped.allocatedNodeIds.some((id) => POE1_NESTED_PROXY_SOCKET_IDS.has(id))).toBe(false);
  });

  it('wires useWebPobStore.socketJewel and resetPassiveTree to auto-allocate and prune cluster subgraphs', () => {
    const b = createEmptyBuild('poe1');
    b.tree.treeVersion = '3_30';
    b.tree.allocatedNodeIds = [54447, 32763];
    useWebPobStore.setState({ build: b });

    const largeCluster: Item = {
      id: 'store_large',
      name: 'Store Large',
      baseName: 'Large Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        'Adds 8 Passive Skills',
        '2 Added Passive Skills are Jewel Sockets',
        'Added Small Passive Skills grant: 12% increased Fire Damage',
      ],
      explicits: ['1 Added Passive Skill is Cremator'],
    };

    useWebPobStore.getState().socketJewel(32763, largeCluster);
    const afterSocket = useWebPobStore.getState().build;
    // Both child Medium sockets (6910 & 33753) and >=65536 cluster nodes are auto-allocated
    expect(afterSocket.tree.allocatedNodeIds).toContain(6910);
    expect(afterSocket.tree.allocatedNodeIds).toContain(33753);
    expect((afterSocket.tree.clusterNodeIds ?? []).length).toBeGreaterThanOrEqual(6);

    // Unsocketing the Large Cluster Jewel prunes 6910, 33753, and all >=65536 cluster nodes
    useWebPobStore.getState().socketJewel(32763, null);
    const afterUnsocket = useWebPobStore.getState().build;
    expect(afterUnsocket.tree.allocatedNodeIds).not.toContain(6910);
    expect(afterUnsocket.tree.allocatedNodeIds).not.toContain(33753);
    expect(afterUnsocket.tree.clusterNodeIds).toEqual([]);

    // Re-socket then resetPassiveTree clears clusterNodeIds cleanly
    useWebPobStore.getState().socketJewel(32763, largeCluster);
    useWebPobStore.getState().resetPassiveTree();
    expect(useWebPobStore.getState().build.tree.clusterNodeIds).toEqual([]);
  });

  it('classifies PoE 1 & PoE 2 Jewels accurately without false positives on rings or flasks', () => {
    const mk = (baseName: string, name = 'Test'): Item => ({
      id: 't',
      name,
      baseName,
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [],
    });

    expect(isJewelItem(mk('Large Cluster Jewel'))).toBe(true);
    expect(isJewelItem(mk('Medium Cluster Jewel'))).toBe(true);
    expect(isJewelItem(mk('Cobalt Jewel'))).toBe(true);
    expect(isJewelItem(mk('Searching Eye Jewel'))).toBe(true);
    expect(isJewelItem(mk('Timeless Jewel'))).toBe(true);
    expect(isJewelItem(mk('Sapphire'))).toBe(true);
    expect(isJewelItem(mk('Time-Lost Emerald'))).toBe(true);
    expect(isClusterJewelItem(mk('Large Cluster Jewel'))).toBe(true);

    // Must NEVER classify rings, flasks, shields, or weapons as passive tree jewels!
    expect(isJewelItem(mk('Diamond Ring'))).toBe(false);
    expect(isJewelItem(mk('Ruby Ring'))).toBe(false);
    expect(isJewelItem(mk('Sapphire Flask'))).toBe(false);
    expect(isJewelItem(mk('Diamond Flask'))).toBe(false);
    expect(isJewelItem(mk('Prophecy Wand'))).toBe(false);

    // Verify all 42 official PoE 1 expansion sockets are accounted for (6 Large + 18 Medium + 18 Small)
    expect(Object.keys(POE1_EXPANSION_SOCKET_PROXIES)).toHaveLength(42);
    expect(POE1_NESTED_PROXY_SOCKET_IDS.size).toBe(36);
  });

  it('computes machine-verifiable Canvas cluster geometry invariants and catches layout/proxy/binding regressions', async () => {
    const { computeClusterGeometryMetrics, shouldHideStaticPassiveTreeProxyNode } = await import(
      './clusterSubgraphLayout'
    );
    const tree = getTreeForGame('poe1', '3_30');
    const build = createEmptyBuild('poe1');

    const largeCluster: Item = {
      id: 'c-large',
      name: 'Bramble Track',
      baseName: 'Large Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        '{tags:damage}{crafted}Adds 8 Passive Skills',
        '{crafted}2 Added Passive Skills are Jewel Sockets',
        '{crafted}Added Small Passive Skills grant: 12% increased Cold Damage',
      ],
      explicits: ['1 Added Passive Skill is Blanketed Snow', '1 Added Passive Skill is Prismatic Heart'],
    };
    const mediumCluster: Item = {
      id: 'c-med',
      name: 'solace Star',
      baseName: 'Medium Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        '{crafted}Adds 4 Passive Skills',
        '{crafted}1 Added Passive Skill is a Jewel Socket',
        '{crafted}Added Small Passive Skills grant: 10% increased Effect of Non-Damaging Ailments',
      ],
      explicits: ['1 Added Passive Skill is Astonishing Affliction'],
    };
    const smallCluster: Item = {
      id: 'c-small',
      name: 'Vigor Shard',
      baseName: 'Small Cluster Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [
        '{crafted}Adds 2 Passive Skills',
        '{crafted}Added Small Passive Skills grant: 4% increased maximum Life',
      ],
      explicits: ['1 Added Passive Skill is Fettle'],
    };
    const childCobalt: Item = {
      id: 'c-cobalt',
      name: 'Hypnotic Eye',
      baseName: 'Cobalt Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['{fractured}7% increased maximum Life', '{tags:caster}{crafted}12% increased Cast Speed'],
    };

    build.items = {
      [largeCluster.id]: largeCluster,
      [mediumCluster.id]: mediumCluster,
      [smallCluster.id]: smallCluster,
      [childCobalt.id]: childCobalt,
    };
    build.tree.allocatedNodeIds = [32763, 6910, 33753, 18436];
    build.tree.socketedJewels = {
      32763: largeCluster.id,
      6910: mediumCluster.id,
      33753: childCobalt.id,
      18436: smallCluster.id,
    };

    const subgraphs = synthesizePoE1ClusterSubgraphs(build, tree, true);
    const allocatedSet = new Set<number>(build.tree.allocatedNodeIds);
    const filteredVisibleNodes = Object.values(tree.nodes).filter(
      (n) => !shouldHideStaticPassiveTreeProxyNode(n, 'poe1', true, allocatedSet),
    );
    const metrics = computeClusterGeometryMetrics(subgraphs, filteredVisibleNodes, build, true);

    expect(metrics.invariantsOk).toBe(true);
    expect(metrics.bySize).toEqual({ Large: 1, Medium: 1, Small: 1 });
    expect(metrics.orbitRadiiBySize).toEqual({ Large: [335], Medium: [162], Small: [82] });
    expect(metrics.radiusRatioValid).toBe(true);
    expect(metrics.leakedStaticProxyIds).toEqual([]);
    expect(metrics.overlappingNodePairs).toEqual([]);
    expect(metrics.parentChildCenterClearanceOk).toBe(true);
    expect(metrics.occupiedSynthesizedSocketIds).toEqual(expect.arrayContaining([6910, 33753, 18436]));
    expect(metrics.missingChildSocketBindings).toEqual([]);

    // Negative check 1: leaking static Medium Jewel Socket proxies onto visibleNodes flips invariantsOk -> false
    const withLeakedProxies = computeClusterGeometryMetrics(subgraphs, Object.values(tree.nodes), build, true);
    expect(withLeakedProxies.invariantsOk).toBe(false);
    expect(withLeakedProxies.leakedStaticProxyIds.length).toBeGreaterThan(0);

    // Negative check 2: oversized Medium ring (320 instead of 162) flips radiusRatioValid & invariantsOk -> false
    const brokenRadiusGraphs = subgraphs.map((sg) =>
      sg.size === 'Medium' ? { ...sg, ringRadius: 320 } : sg,
    );
    const brokenRadiusMetrics = computeClusterGeometryMetrics(
      brokenRadiusGraphs,
      filteredVisibleNodes,
      build,
      true,
    );
    expect(brokenRadiusMetrics.radiusRatioValid).toBe(false);
    expect(brokenRadiusMetrics.invariantsOk).toBe(false);
  });
});
