import { getAllWeaponSetNodeIds } from '@webpob/core';
import type { Build, EquipmentSlotId, Item, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId } from '@webpob/data';
import { pruneInvalidJumpNodes } from './passiveJumpAlloc';
import { isHistoricTimelessJewel, isPoe2SplitPersonalityJewel } from '@webpob/calc';
import { canSocketPoe2JewelInNode } from './poe2/poe2JewelSockets';
import { autoAllocateSocketedClusterSubgraph, isClusterJewelItem, pruneDisconnectedClusterSubgraphNodes } from './poe1/clusterSubgraphLayout';
import { reconcilePoe2MainHandOffHand } from './itemSlotRules';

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
  const rawEquipped = targetSlot ? { ...cur.equipped, [targetSlot]: item.id } : cur.equipped;
  const nextEquipped = targetSlot
    ? reconcilePoe2MainHandOffHand({ ...cur, items: nextItems }, targetSlot, rawEquipped)
    : rawEquipped;
  const nextFlasks =
    targetSlot && targetSlot.startsWith('Flask ')
      ? { ...(cur.activeFlaskSlots ?? {}), [targetSlot]: true }
      : cur.activeFlaskSlots;
  return { ...cur, items: nextItems, equipped: nextEquipped, activeFlaskSlots: nextFlasks };
}

const POE2_LIMITED_JEWEL_NAMES = [
  ['The Adorned', '浮华', '浮華'], ['Controlled Metamorphosis', '可控变形', '可控變形'],
  ['Split Personality', '人格分裂'], ['Voices', '天神之音'], ['Against the Darkness', '抗衡黑暗'],
  ['From Nothing', '无根之源', '無根之源'], ['Prism of Belief', '信念的棱镜', '信念的稜鏡'],
  ['Megalomaniac', '妄想症'], ['Flesh Crucible', '血肉玄炉', '血肉熔炉', '血肉熔爐'],
  ['Heart of the Well', '泉井之心', '深井之心'], ['Grand Spectrum', '聚光之石'],
];
export function poe2LimitedJewelKey(item: Item): string | undefined {
  if (item.rarity !== 'UNIQUE') return undefined;
  return POE2_LIMITED_JEWEL_NAMES.find(names => names.some(name =>
    name.toLowerCase() === item.name.trim().toLowerCase() || name === item.nameZh))?.[0];
}

/** Existing socket policy using the caller-resolved requested tree, without mutation. */
export function socketJewelInBuild(cur: Build, nodeId: number, item: Item | null, tree: PassiveTreeData): Build {
  if (cur.game === 'poe2' && item && !canSocketPoe2JewelInNode(nodeId, item, tree)) return cur;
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
    if (cur.game === 'poe2') {
      const key = poe2LimitedJewelKey(item);
      if (key) {
        const limit = key === 'Grand Spectrum' ? 3 : 1;
        const conflicts = Object.entries(nextSockets).filter(([id, itemId]) =>
          Number(id) !== nodeId && nextItems[itemId] && poe2LimitedJewelKey(nextItems[itemId]) === key)
          .sort((a, b) => Number(b[0]) - Number(a[0]));
        for (const [id] of conflicts.slice(0, Math.max(0, conflicts.length - limit + 1))) delete nextSockets[Number(id)];
      }
    }
    nextItems[item.id] = item;
    nextSockets[nodeId] = item.id;
  }
  if (cur.game === 'poe2') {
    let count = 0;
    for (const [id, itemId] of Object.entries(nextSockets).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const jewel = nextItems[itemId];
      if (!jewel || poe2LimitedJewelKey(jewel) !== 'Voices' ||
          ![...cur.tree.allocatedNodeIds, ...getAllWeaponSetNodeIds(cur.tree)].includes(Number(id))) continue;
      count = Number([...jewel.explicits, jewel.rawText ?? ''].join('\n').match(/Allocates ([234]) Sinister Jewel sockets/i)?.[1] ?? 0);
      break;
    }
    for (const id of [62152, 26178, 23960, 39087].slice(count)) delete nextSockets[id];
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
