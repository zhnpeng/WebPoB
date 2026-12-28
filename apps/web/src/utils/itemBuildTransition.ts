import { getAllWeaponSetNodeIds, getWeaponSetNodeIds } from '@webpob/core';
import type { Build, EquipmentSlotId, Item, PassiveTreeData } from '@webpob/core';
import { findShortestPathToNode, getAscendancyStartNodeId, resolvePassiveUnlockSet } from '@webpob/data';
import { pruneInvalidJumpNodes } from './passiveJumpAlloc';
import { isHistoricTimelessJewel, isPoe2SplitPersonalityJewel, resolveActiveAlternateClassStartIds } from '@webpob/calc';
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

/**
 * Returns true iff `itemId` is socketed in at least one of `allowedSocketNodeIds` on the active tree
 * and is NOT referenced by any other socket on the active tree, any inactive treeSpec, active/inactive
 * equipment itemSets, or itemSubSockets. Safe for in-place `build.items[itemId]` updates without stash bloat.
 */
export function isItemExclusivelyAtJewelSockets(
  build: Build,
  allowedSocketNodeIds: readonly number[],
  itemId: string | undefined | null,
): boolean {
  if (!itemId || !build.items[itemId]) return false;
  const allowed = new Set(allowedSocketNodeIds);
  const activeSockets = build.tree.socketedJewels ?? {};
  let foundInAllowed = false;
  for (const [nodeIdStr, boundId] of Object.entries(activeSockets)) {
    if (boundId !== itemId) continue;
    const nodeId = Number(nodeIdStr);
    if (!allowed.has(nodeId)) return false;
    foundInAllowed = true;
  }
  if (!foundInAllowed) return false;

  if (Object.values(build.equipped).includes(itemId)) return false;

  const activeItemSetIdx = Math.max(0, Math.min((build.itemSets?.length ?? 1) - 1, build.activeItemSetIndex ?? 0));
  if (
    build.itemSets?.some(
      (set, idx) => idx !== activeItemSetIdx && Object.values(set.equipped).includes(itemId),
    )
  ) {
    return false;
  }

  const activeTreeSpecIdx = Math.max(0, Math.min((build.treeSpecs?.length ?? 1) - 1, build.activeTreeSpecIndex ?? 0));
  if (
    build.treeSpecs?.some(
      (spec, idx) => idx !== activeTreeSpecIdx && Object.values(spec.socketedJewels ?? {}).includes(itemId),
    )
  ) {
    return false;
  }

  return true;
}

export function isItemExclusivelyAtJewelSocket(
  build: Build,
  socketNodeId: number,
  itemId: string | undefined | null,
): boolean {
  return isItemExclusivelyAtJewelSockets(build, [socketNodeId], itemId);
}

/**
 * Reuses the existing item ID at `socketNodeId` when exclusively owned by that socket,
 * otherwise mints a fresh unique ID so shared loadouts/specs are never mutated unexpectedly.
 */
export function resolveReusableSocketJewelId(
  build: Build,
  socketNodeId: number,
  prefix = 'jewel',
): string {
  const existingId = build.tree.socketedJewels?.[socketNodeId];
  if (existingId && isItemExclusivelyAtJewelSocket(build, socketNodeId, existingId)) {
    return existingId;
  }
  let candidateId = '';
  do {
    candidateId = `${prefix}-${crypto.randomUUID()}`;
  } while (build.items[candidateId]);
  return candidateId;
}

/**
 * Computes the shortest unallocated passive path to `socketNodeId` (`[]` if already allocated,
 * `null` if unreachable or invalid for the active build/tree).
 */
export function computeJewelSocketAllocationPath(
  build: Build,
  socketNodeId: number,
  tree: PassiveTreeData,
): number[] | null {
  const activeAllocated = new Set<number>(
    build.game === 'poe2'
      ? [...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]
      : [...build.tree.allocatedNodeIds, ...(build.tree.clusterNodeIds ?? [])],
  );
  if (activeAllocated.has(socketNodeId)) return [];

  const socketNode = tree.nodes[socketNodeId];
  if (!socketNode) return null;
  const isJewelNode = socketNode.kind === 'jewel' || (build.game === 'poe2' && socketNodeId === 17788);
  if (!isJewelNode) return null;
  if (build.game === 'poe1' && socketNodeId >= 65536) return null;
  if (
    socketNode.ascendancyId &&
    socketNode.ascendancyId !== build.ascendancyId &&
    socketNode.ascendancyId !== build.secondaryAscendancyId
  ) {
    return null;
  }

  const classStart = tree.classStartNodeIds[build.classId];
  const altStarts = resolveActiveAlternateClassStartIds(build, tree, {
    mode: build.game === 'poe2' ? build.activeWeaponSet : 'all',
  });
  const ascStart = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStart =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const seed = new Set<number>([
    ...activeAllocated,
    ...(classStart !== undefined ? [classStart] : []),
    ...altStarts,
    ...(ascStart !== undefined ? [ascStart] : []),
    ...(secondaryAscStart !== undefined ? [secondaryAscStart] : []),
  ]);
  const unlocked = resolvePassiveUnlockSet(tree, seed, build.tree.masteryEffects, build.ascendancyId);
  const path = findShortestPathToNode(tree, new Set(unlocked), socketNodeId);
  if (!path.length) return null;
  return path.filter(id => !activeAllocated.has(id) && tree.nodes[id]?.kind !== 'start');
}

/**
 * Allocates the shortest passive path to `nodeId` (if not yet allocated and reachable)
 * and sockets `item` into `nodeId` in a single atomic transition (1-step `Ctrl+Z` undo).
 */
export function allocateAndSocketJewelInBuild(
  cur: Build,
  nodeId: number,
  item: Item | null,
  tree: PassiveTreeData,
): Build {
  if (!item) {
    return socketJewelInBuild(cur, nodeId, null, tree);
  }
  if (cur.game === 'poe2' && !canSocketPoe2JewelInNode(nodeId, item, tree)) {
    return cur;
  }
  const activeAllocated = new Set<number>(
    cur.game === 'poe2'
      ? [...cur.tree.allocatedNodeIds, ...getWeaponSetNodeIds(cur.tree, cur.activeWeaponSet)]
      : [...cur.tree.allocatedNodeIds, ...(cur.tree.clusterNodeIds ?? [])],
  );
  let baseBuild = cur;
  if (!activeAllocated.has(nodeId)) {
    const existingEntriesSupported =
      cur.game === 'poe2' && [62152, 26178, 23960, 39087, 11184, 3367].includes(nodeId);
    if (!existingEntriesSupported) {
      const addPath = computeJewelSocketAllocationPath(cur, nodeId, tree);
      if (!addPath) return cur;
      if (addPath.length > 0) {
        const merged = [...cur.tree.allocatedNodeIds];
        const seen = new Set(merged);
        for (const pid of addPath) {
          if (!seen.has(pid)) {
            seen.add(pid);
            merged.push(pid);
          }
        }
        baseBuild = {
          ...cur,
          tree: {
            ...cur.tree,
            allocatedNodeIds: merged,
          },
        };
      }
    }
  }
  return socketJewelInBuild(baseBuild, nodeId, item, tree);
}
