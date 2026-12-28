import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData } from '@webpob/data';
import {
  allocateAndSocketJewelInBuild,
  isItemExclusivelyAtJewelSocket,
  resolveReusableSocketJewelId,
  socketJewelInBuild,
} from './itemBuildTransition';
import {
  describeJewelEvictionConflict,
  findJewelSocketNearestLandmark,
  listDiscoverableJewelSockets,
} from './jewelSocketDiscovery';
import {
  clearJewelWorkshopSession,
  getPoe2WorkshopSessionDraft,
  savePoe2WorkshopSessionDraft,
} from './jewelWorkshopSession';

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
});
