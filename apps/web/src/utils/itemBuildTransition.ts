import type { Build, EquipmentSlotId, Item, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId } from '@webpob/data';
import { pruneInvalidJumpNodes } from './passiveJumpAlloc';
import { isHistoricTimelessJewel, isPoe2SplitPersonalityJewel } from '@webpob/calc';
import { autoAllocateSocketedClusterSubgraph, isClusterJewelItem, pruneDisconnectedClusterSubgraphNodes } from './poe1/clusterSubgraphLayout';

/** Existing store commit normalization, shared with captured candidate previews. */
export function normalizeActiveBuildSets(rawNext: Build): Build {
  let nextBuild = rawNext;
  if (nextBuild.treeSpecs && nextBuild.treeSpecs.length > 0) {
    const idx = Math.max(0, Math.min(nextBuild.treeSpecs.length - 1, nextBuild.activeTreeSpecIndex ?? 0));
    const syncedSpecs = nextBuild.treeSpecs.map((s, i) => (i === idx ? nextBuild.tree : s));
    nextBuild = { ...nextBuild, treeSpecs: syncedSpecs, activeTreeSpecIndex: idx };
  }
  if (nextBuild.itemSets && nextBuild.itemSets.length > 0) {
    const idx = Math.max(0, Math.min(nextBuild.itemSets.length - 1, nextBuild.activeItemSetIndex ?? 0));
    const syncedSets = nextBuild.itemSets.map((s, i) =>
      i === idx
        ? { ...s, equipped: nextBuild.equipped, activeFlaskSlots: nextBuild.activeFlaskSlots }
        : s,
    );
    nextBuild = { ...nextBuild, itemSets: syncedSets, activeItemSetIndex: idx };
  }
  if (nextBuild.skillSets && nextBuild.skillSets.length > 0) {
    const idx = Math.max(0, Math.min(nextBuild.skillSets.length - 1, nextBuild.activeSkillSetIndex ?? 0));
    const syncedSkillSets = nextBuild.skillSets.map((s, i) =>
      i === idx
        ? { ...s, skills: nextBuild.skills, mainSkillGroupId: nextBuild.mainSkillGroupId }
        : s,
    );
    nextBuild = { ...nextBuild, skillSets: syncedSkillSets, activeSkillSetIndex: idx };
  }
  return nextBuild;
}

/** Pure item-add transition; history, persistence and scheduling stay in the store. */
export function addItemToBuild(cur: Build, item: Item, autoEquipSlot?: EquipmentSlotId | string): Build {
  const nextItems = { ...cur.items, [item.id]: item };
  const targetSlot = autoEquipSlot as EquipmentSlotId | undefined;
  const nextEquipped = targetSlot ? { ...cur.equipped, [targetSlot]: item.id } : cur.equipped;
  const nextFlasks =
    targetSlot && targetSlot.startsWith('Flask ')
      ? { ...(cur.activeFlaskSlots ?? {}), [targetSlot]: true }
      : cur.activeFlaskSlots;
  return { ...cur, items: nextItems, equipped: nextEquipped, activeFlaskSlots: nextFlasks };
}

/** Existing socket policy using the caller-resolved requested tree, without mutation. */
export function socketJewelInBuild(cur: Build, nodeId: number, item: Item | null, tree: PassiveTreeData): Build {
  const nextSockets = { ...(cur.tree.socketedJewels ?? {}) };
  const nextItems = { ...cur.items };
  if (!item) {
    delete nextSockets[nodeId];
  } else {
    if (isHistoricTimelessJewel(item, cur.game)) {
      for (const [otherNodeIdStr, otherItemId] of Object.entries(nextSockets)) {
        const otherNodeId = Number(otherNodeIdStr);
        if (otherNodeId === nodeId) continue;
        const otherItem = nextItems[otherItemId];
        if (otherItem && isHistoricTimelessJewel(otherItem, cur.game)) {
          delete nextSockets[otherNodeId];
        }
      }
    }
    if (isPoe2SplitPersonalityJewel(item, cur.game)) {
      for (const [otherNodeId, otherItemId] of Object.entries(nextSockets)) {
        const otherItem = nextItems[otherItemId];
        if (Number(otherNodeId) !== nodeId && otherItem && isPoe2SplitPersonalityJewel(otherItem, cur.game)) {
          delete nextSockets[Number(otherNodeId)];
        }
      }
    }
    nextItems[item.id] = item;
    nextSockets[nodeId] = item.id;
  }
  const candidate: Build = {
    ...cur,
    items: nextItems,
    tree: {
      ...cur.tree,
      socketedJewels: nextSockets,
    },
  };
  const startId = tree.classStartNodeIds[cur.classId] ?? cur.tree.allocatedNodeIds[0] ?? 0;
  const ascStartId = getAscendancyStartNodeId(tree, cur.ascendancyId);
  const secondaryAscStartId =
    cur.game === 'poe1' ? getAscendancyStartNodeId(tree, cur.secondaryAscendancyId) : undefined;
  const rootIds = [startId, ascStartId, secondaryAscStartId].filter(
    (id): id is number => id !== undefined,
  );
  const pruned = pruneInvalidJumpNodes(cur, candidate, tree, rootIds);
  let nextBuild: Build = {
    ...candidate,
    tree: {
      ...candidate.tree,
      ...pruned,
    },
  };
  if (cur.game === 'poe1') {
    nextBuild = {
      ...nextBuild,
      tree: pruneDisconnectedClusterSubgraphNodes(nextBuild, tree),
    };
    const socketIsAllocated =
      nextBuild.tree.allocatedNodeIds.includes(nodeId) ||
      (nextBuild.tree.clusterNodeIds ?? []).includes(nodeId);
    if (item && isClusterJewelItem(item) && socketIsAllocated) {
      nextBuild = autoAllocateSocketedClusterSubgraph(nextBuild, tree, nodeId);
    }
  }
  return nextBuild;
}
