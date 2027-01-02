import { getAllWeaponSetNodeIds, POE1_NESTED_EXPANSION_SOCKET_IDS } from '@webpob/core';
import type { Build, EquipmentSlotId, GameId, Item, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
  createShortestPathFinder,
  findMutuallyExclusiveMultipleChoiceOptionIds,
  findShortestPathToNode,
  getAscendancyStartNodeId,
  isBloodlineAscendancyId,
  lookupUniqueNameEnFromZh,
  normalizeAscendancyTreeKey,
  removePassiveNodeWithWeaponSets,
  resolveCanonicalPassiveNodeId,
  resolvePassiveUnlockSet,
} from '@webpob/data';
import { canAllocateDisconnectedNode, pruneInvalidJumpNodes } from './passiveJumpAlloc';
import {
  getPoe2TimelessTreeSolverData,
  isHistoricTimelessJewel,
  isPoe2SplitPersonalityJewel,
  resolveActiveAlternateClassStartIds,
} from '@webpob/calc';
import { toSimplifiedZh } from '@webpob/i18n';
import { canSocketPoe2JewelInNode } from './poe2/poe2JewelSockets';
import { computePoe2PassivePoints } from './poe2/poe2PassivePoints';
import { autoAllocateSocketedClusterSubgraph, isClusterJewelItem, pruneDisconnectedClusterSubgraphNodes } from './poe1/clusterSubgraphLayout';
import { reconcilePoe2MainHandOffHand } from './itemSlotRules';
import {
  POE1_UNIQUE_JEWEL_ZH_TO_EN,
  POE1_VERIFIED_LIMITED_JEWELS,
  POE2_UNIQUE_JEWEL_ZH_TO_EN,
} from './uniqueJewelColdIdentity';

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
  ['The Adorned', '浮华', '浮華', '庄严', '莊嚴'], ['Controlled Metamorphosis', '可控变形', '可控變形', '受控的蜕变', '受控的蛻變'],
  ['Split Personality', '人格分裂'], ['Voices', '天神之音', '嗓音'], ['Against the Darkness', '抗衡黑暗', '力抗黑暗'],
  ['From Nothing', '无根之源', '無根之源', '从无到有', '從無到有', '无中生有', '無中生有'],
  ['Prism of Belief', '信念的棱镜', '信念的稜鏡', '信仰棱镜', '信仰稜鏡'],
  ['Megalomaniac', '妄想症'], ['Flesh Crucible', '血肉玄炉', '血肉熔炉', '血肉熔爐', '血肉坩埚', '血肉坩堝'],
  ['Heart of the Well', '泉井之心', '深井之心', '水井之心'], ['Grand Spectrum', '聚光之石', '巨光谱', '巨光譜'],
  ["Pale Sovereign's Demand", '苍白王谕', '蒼白君主的號令', '苍白君主的号令', '蒼白王諭', '苍白君王的苛求', '蒼白君王的苛求', "Conqueror's Demand"],
];
export function poe2LimitedJewelKey(item: Item): string | undefined {
  if (item.rarity !== 'UNIQUE') return undefined;
  const candidates: string[] = [];
  for (const raw of [item.name, item.nameZh, item.nameZhTw]) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    candidates.push(trimmed.toLowerCase());
    const coldEn = POE2_UNIQUE_JEWEL_ZH_TO_EN[trimmed] ?? POE2_UNIQUE_JEWEL_ZH_TO_EN[toSimplifiedZh(trimmed)];
    if (coldEn) candidates.push(coldEn);
    const dictEn =
      lookupUniqueNameEnFromZh(trimmed, 'poe2') ??
      lookupUniqueNameEnFromZh(toSimplifiedZh(trimmed), 'poe2');
    if (dictEn) candidates.push(dictEn.trim().toLowerCase());
  }
  return POE2_LIMITED_JEWEL_NAMES.find(names =>
    names.some(name => candidates.includes(name.toLowerCase())),
  )?.[0];
}

function resolveCanonicalUniqueJewelEnName(
  item: Item,
  game: GameId,
  opts?: { allowCrossGameAliasFallback?: boolean },
): string | null {
  const coldMap = game === 'poe1' ? POE1_UNIQUE_JEWEL_ZH_TO_EN : POE2_UNIQUE_JEWEL_ZH_TO_EN;
  const fallbackColdMap = game === 'poe1' ? POE2_UNIQUE_JEWEL_ZH_TO_EN : POE1_UNIQUE_JEWEL_ZH_TO_EN;
  for (const raw of [item.name, item.nameZh, item.nameZhTw]) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower === 'watchers eye') return "watcher's eye";
    if (!/[\u3400-\u9fff]/.test(trimmed)) return lower;
    const simp = toSimplifiedZh(trimmed);
    const cold = coldMap[trimmed] ?? coldMap[simp];
    if (cold) return cold;
    const dictEn =
      lookupUniqueNameEnFromZh(trimmed, game) ??
      lookupUniqueNameEnFromZh(simp, game);
    if (dictEn) return dictEn.trim().toLowerCase();
    if (opts?.allowCrossGameAliasFallback) {
      const crossCold = fallbackColdMap[trimmed] ?? fallbackColdMap[simp];
      if (crossCold) return crossCold;
    }
  }
  return null;
}

function resolveCanonicalPoe1LimitedJewelKey(item: Item): string | null {
  const enName = resolveCanonicalUniqueJewelEnName(item, 'poe1');
  if (enName && POE1_VERIFIED_LIMITED_JEWEL_MAP[enName] !== undefined) {
    return enName;
  }
  return null;
}

const POE1_VERIFIED_LIMITED_JEWEL_MAP = POE1_VERIFIED_LIMITED_JEWELS;

/**
 * Upstream PoB `Limited to: 1 Survival` shared equip-limit group across the three legacy quest
 * Survival jewels (`Survival Instincts`, `Survival Secrets`, `Survival Skills`).
 * Note: `Fight for Survival` (`Limited to: 2`) is unrelated and keeps its own independent limit key.
 */
const POE1_SHARED_JEWEL_LIMIT_GROUPS: Readonly<Record<string, string>> = {
  'survival instincts': 'poe1:group:survival',
  'survival secrets': 'poe1:group:survival',
  'survival skills': 'poe1:group:survival',
};

function extractExplicitJewelLimitHeader(item: Item): { limit: number; groupTag?: string } | null {
  const text = [item.rawText ?? '', ...item.implicits, ...item.explicits].join('\n');
  const limitMatch = text.match(/^(?:Limited to|仅限|僅限)\s*[:：]\s*(\d+)(?:[ \t]+([A-Za-z][A-Za-z0-9_-]*))?\s*$/im);
  if (!limitMatch) return null;
  const limit = Number(limitMatch[1]);
  if (!Number.isInteger(limit) || limit <= 0) return null;
  const rawTag = limitMatch[2]?.trim().toLowerCase();
  const groupTag = rawTag && rawTag !== 'historic' ? rawTag : undefined;
  return { limit, ...(groupTag ? { groupTag } : {}) };
}

export function isPoe1InvalidHistoricJewelSocket(nodeId: number): boolean {
  return POE1_NESTED_EXPANSION_SOCKET_IDS.has(nodeId) || nodeId >= 65536;
}

export function uniqueJewelIdentityKey(item: Item | undefined | null, game: GameId): string | null {
  if (!item || item.rarity !== 'UNIQUE') return null;
  if (isHistoricTimelessJewel(item, game)) return null;
  if (game === 'poe2') {
    const key = poe2LimitedJewelKey(item);
    if (key) return `poe2:${key}`;
  } else {
    const canonical = resolveCanonicalPoe1LimitedJewelKey(item);
    if (canonical) return `poe1:${canonical}`;
  }
  const enName = resolveCanonicalUniqueJewelEnName(item, game, { allowCrossGameAliasFallback: true });
  const fallbackRaw = (item.name || item.nameZh || item.nameZhTw || '').trim();
  const primary = (enName || toSimplifiedZh(fallbackRaw)).trim().toLowerCase();
  return primary ? `unique:${game}:${primary}` : null;
}

export function uniqueJewelLimitGroupKey(item: Item | undefined | null, game: GameId): string | null {
  if (!item || item.rarity !== 'UNIQUE') return null;
  if (isHistoricTimelessJewel(item, game)) return null;
  if (game === 'poe1') {
    const canonical = resolveCanonicalPoe1LimitedJewelKey(item);
    if (canonical && POE1_SHARED_JEWEL_LIMIT_GROUPS[canonical]) {
      return POE1_SHARED_JEWEL_LIMIT_GROUPS[canonical]!;
    }
  }
  const explicitHeader = extractExplicitJewelLimitHeader(item);
  if (explicitHeader?.groupTag) {
    return `${game}:group:${explicitHeader.groupTag}`;
  }
  return uniqueJewelIdentityKey(item, game);
}

export function resolveLimitedUniqueJewelRule(
  item: Item | undefined | null,
  game: GameId,
): { key: string; groupKey: string; limit: number } | null {
  if (!item || item.rarity !== 'UNIQUE') return null;
  if (isHistoricTimelessJewel(item, game)) return null;
  if (game === 'poe2') {
    const key = poe2LimitedJewelKey(item);
    if (key) {
      const idKey = `poe2:${key}`;
      return { key: idKey, groupKey: idKey, limit: key === 'Grand Spectrum' ? 3 : 1 };
    }
  } else {
    const canonical = resolveCanonicalPoe1LimitedJewelKey(item);
    if (canonical) {
      const idKey = `poe1:${canonical}`;
      const groupKey = POE1_SHARED_JEWEL_LIMIT_GROUPS[canonical] ?? idKey;
      return { key: idKey, groupKey, limit: POE1_VERIFIED_LIMITED_JEWEL_MAP[canonical]! };
    }
  }
  const explicitHeader = extractExplicitJewelLimitHeader(item);
  if (explicitHeader) {
    const idKey = uniqueJewelIdentityKey(item, game);
    if (idKey) {
      const groupKey = explicitHeader.groupTag ? `${game}:group:${explicitHeader.groupTag}` : idKey;
      return { key: idKey, groupKey, limit: explicitHeader.limit };
    }
  }
  return null;
}

/**
 * Resolves the effective equip limit for `item` considering any same-identity unique jewels already
 * present in `peers` (so editing a unique jewel in a way that stripped its rawText still enforces
 * the limit carried by any sibling copy of the same unique jewel).
 */
export function resolveEffectiveUniqueJewelLimit(
  item: Item | undefined | null,
  peers: ReadonlyArray<Item | undefined | null>,
  game: GameId,
): { identityKey: string; groupKey: string; limit: number } | null {
  const identityKey = uniqueJewelIdentityKey(item, game);
  if (!identityKey) return null;
  const direct = resolveLimitedUniqueJewelRule(item, game);
  let minLimit = direct ? direct.limit : Infinity;
  let resolvedGroupKey = direct?.groupKey ?? uniqueJewelLimitGroupKey(item, game) ?? identityKey;
  for (const peer of peers) {
    if (!peer || uniqueJewelIdentityKey(peer, game) !== identityKey) continue;
    const peerRule = resolveLimitedUniqueJewelRule(peer, game);
    if (peerRule && peerRule.limit < minLimit) {
      minLimit = peerRule.limit;
      resolvedGroupKey = peerRule.groupKey;
    }
  }
  return Number.isFinite(minLimit) ? { identityKey, groupKey: resolvedGroupKey, limit: minLimit } : null;
}

/** Existing socket policy using the caller-resolved requested tree, without mutation. */
export function socketJewelInBuild(
  cur: Build,
  nodeId: number,
  item: Item | null,
  tree: PassiveTreeData,
  timelessDataset?: TimelessJewelDataset | null,
): Build {
  if (cur.game === 'poe2' && item && !canSocketPoe2JewelInNode(nodeId, item, tree)) return cur;
  if (cur.game === 'poe1' && item && isHistoricTimelessJewel(item, 'poe1') && isPoe1InvalidHistoricJewelSocket(nodeId)) {
    return cur;
  }
  const nextSockets = { ...(cur.tree.socketedJewels ?? {}) };
  const nextItems = { ...cur.items };
  const rawIgnoreJewelLimits = Boolean(cur.config?.rawInputs?.ignoreJewelLimits);
  const ignoreAllLimits = cur.game === 'poe1' && rawIgnoreJewelLimits;
  const ignoreHistoricLimit =
    rawIgnoreJewelLimits &&
    (cur.game === 'poe1' || Boolean(getPoe2TimelessTreeSolverData(tree.version, timelessDataset)));
  if (!item) {
    delete nextSockets[nodeId];
  } else {
    if (!ignoreHistoricLimit && isHistoricTimelessJewel(item, cur.game)) {
      for (const [otherNodeIdStr, otherItemId] of Object.entries(nextSockets)) {
        const otherNodeId = Number(otherNodeIdStr);
        if (otherNodeId === nodeId) continue;
        const otherItem = nextItems[otherItemId];
        if (otherItem && isHistoricTimelessJewel(otherItem, cur.game)) {
          delete nextSockets[otherNodeId];
        }
      }
    }
    if (!ignoreAllLimits && isPoe2SplitPersonalityJewel(item, cur.game)) {
      for (const [otherNodeId, otherItemId] of Object.entries(nextSockets)) {
        const otherItem = nextItems[otherItemId];
        if (Number(otherNodeId) !== nodeId && otherItem && isPoe2SplitPersonalityJewel(otherItem, cur.game)) {
          delete nextSockets[Number(otherNodeId)];
        }
      }
    }
    const limitedRule =
      ignoreAllLimits || (ignoreHistoricLimit && isHistoricTimelessJewel(item, cur.game))
        ? null
        : resolveEffectiveUniqueJewelLimit(item, Object.values(nextSockets).map(id => nextItems[id]), cur.game);
    if (limitedRule) {
      const conflicts = Object.entries(nextSockets)
        .filter(([id, itemId]) => {
          if (Number(id) === nodeId || !nextItems[itemId]) return false;
          const other = nextItems[itemId]!;
          return (
            uniqueJewelLimitGroupKey(other, cur.game) === limitedRule.groupKey ||
            uniqueJewelIdentityKey(other, cur.game) === limitedRule.identityKey
          );
        })
        .sort((a, b) => Number(b[0]) - Number(a[0]));
      for (const [id] of conflicts.slice(0, Math.max(0, conflicts.length - limitedRule.limit + 1))) {
        delete nextSockets[Number(id)];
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
 * Computes the shortest unallocated shared passive path to `socketNodeId` (`[]` if already
 * shared-allocated, `null` if unreachable or invalid for the active build/tree).
 *
 * In PoE 2, jewel sockets are global/shared nodes (`allocMode = 0`), so connectivity MUST be
 * rooted strictly in shared `allocatedNodeIds` + shared alternate starts (`mode: 0`), promoting
 * any weapon-set-only intermediate travel nodes into shared `allocatedNodeIds`.
 */
export function computeJewelSocketAllocationPath(
  build: Build,
  socketNodeId: number,
  tree: PassiveTreeData,
): number[] | null {
  const canonical = (id: number) => resolveCanonicalPassiveNodeId(tree, id);
  const targetId = canonical(socketNodeId);
  const sharedAllocated = new Set<number>(
    build.game === 'poe2'
      ? build.tree.allocatedNodeIds.map(canonical)
      : [...build.tree.allocatedNodeIds.map(canonical), ...(build.tree.clusterNodeIds ?? [])],
  );
  if (sharedAllocated.has(targetId) || sharedAllocated.has(socketNodeId)) return [];

  const socketNode = tree.nodes[targetId];
  if (!socketNode) return null;
  const isJewelNode = socketNode.kind === 'jewel' || (build.game === 'poe2' && targetId === 17788);
  if (!isJewelNode) return null;
  if (build.game === 'poe1' && isPoe1InvalidHistoricJewelSocket(socketNodeId)) return null;

  const activeAsc = normalizeAscendancyTreeKey(build.ascendancyId);
  const secondaryAsc = normalizeAscendancyTreeKey(build.tree.secondaryAscendancyId ?? build.secondaryAscendancyId);
  const isNodeEligible = (pid: number): boolean => {
    const node = tree.nodes[pid];
    if (!node || node.isOnlyWeaponSet) return false;
    if (node.classStartId && node.classStartId !== build.classId) return false;
    if (!node.ascendancyId) return true;
    if (build.game === 'poe1' && isBloodlineAscendancyId(node.ascendancyId)) {
      return Boolean(secondaryAsc) && normalizeAscendancyTreeKey(node.ascendancyId) === secondaryAsc;
    }
    return Boolean(activeAsc) && normalizeAscendancyTreeKey(node.ascendancyId) === activeAsc;
  };
  if (!isNodeEligible(targetId)) return null;

  const classStart = tree.classStartNodeIds[build.classId];
  const altStarts = resolveActiveAlternateClassStartIds(build, tree, {
    mode: build.game === 'poe2' ? 0 : 'all',
  });
  const ascStart = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStart =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const seed = new Set<number>([
    ...sharedAllocated,
    ...(classStart !== undefined ? [classStart] : []),
    ...altStarts,
    ...(ascStart !== undefined ? [ascStart] : []),
    ...(secondaryAscStart !== undefined ? [secondaryAscStart] : []),
  ]);
  const unlocked = new Set<number>(resolvePassiveUnlockSet(tree, seed, build.tree.masteryEffects, build.ascendancyId));
  const effectiveAllocSet =
    build.game === 'poe2'
      ? new Set<number>([...sharedAllocated, ...getAllWeaponSetNodeIds(build.tree).map(canonical)])
      : sharedAllocated;

  let rawPath: number[];
  if (canAllocateDisconnectedNode(build, tree, targetId, effectiveAllocSet)) {
    rawPath = [targetId];
  } else {
    rawPath = findShortestPathToNode(tree, unlocked, targetId).map(canonical);
    if (!rawPath.length && canAllocateDisconnectedNode(build, tree, targetId, effectiveAllocSet, { graphUnreachable: true })) {
      rawPath = [targetId];
    }
  }
  if (!rawPath.length) return null;

  const addPath: number[] = [];
  const seen = new Set<number>();
  for (const pid of rawPath) {
    if (sharedAllocated.has(pid) || tree.nodes[pid]?.kind === 'start' || seen.has(pid)) continue;
    if (!isNodeEligible(pid) || !areNodeUnlockConstraintsMet(tree.nodes[pid], unlocked, build.ascendancyId)) {
      return null;
    }
    seen.add(pid);
    addPath.push(pid);
  }
  return addPath;
}

function applyJewelSocketAllocationPath(
  cur: Build,
  addPath: readonly number[],
  tree: PassiveTreeData,
): Build {
  if (addPath.length === 0) return cur;

  const canonical = (id: number) => resolveCanonicalPassiveNodeId(tree, id);
  const baseAlloc = cur.tree.allocatedNodeIds.map(canonical);
  const mergedAllocated = [...new Set<number>([...baseAlloc, ...addPath])];
  if (cur.game !== 'poe2') {
    return {
      ...cur,
      tree: {
        ...cur.tree,
        allocatedNodeIds: mergedAllocated,
      },
    };
  }

  const mergedSet = new Set<number>(mergedAllocated);
  const stripLane = (ids?: number[]) =>
    ids ? [...new Set(ids.map(canonical))].filter(id => !mergedSet.has(id)) : [];
  let nextTreeSpec: Build['tree'] = {
    ...cur.tree,
    allocatedNodeIds: mergedAllocated,
    weaponSet1NodeIds: stripLane(cur.tree.weaponSet1NodeIds),
    weaponSet2NodeIds: stripLane(cur.tree.weaponSet2NodeIds),
    ...(cur.tree.weaponSet3NodeIds ? { weaponSet3NodeIds: stripLane(cur.tree.weaponSet3NodeIds) } : {}),
  };
  const excludedOptions = findMutuallyExclusiveMultipleChoiceOptionIds(tree, mergedAllocated, addPath);
  if (excludedOptions.length > 0) {
    const startId = tree.classStartNodeIds[cur.classId] ?? mergedAllocated[0] ?? 0;
    const ascStartId = getAscendancyStartNodeId(tree, cur.ascendancyId);
    const rootIds = [
      startId,
      ...(ascStartId !== undefined ? [ascStartId] : []),
      ...resolveActiveAlternateClassStartIds(cur, tree),
    ];
    for (const excludedId of excludedOptions) {
      nextTreeSpec = {
        ...nextTreeSpec,
        ...removePassiveNodeWithWeaponSets(tree, nextTreeSpec, rootIds, excludedId, 'shared'),
      };
    }
  }
  return { ...cur, tree: nextTreeSpec };
}

/**
 * Promotes `addPath` to shared `allocatedNodeIds`, cleans up duplicate weapon-set lanes and
 * mutually-exclusive multiple-choice options in PoE 2, and leaves `socketedJewels` untouched.
 */
export function allocateJewelSocketInBuild(
  cur: Build,
  nodeId: number,
  tree: PassiveTreeData,
): Build {
  if (cur.game === 'poe2' && [62152, 26178, 23960, 39087, 11184, 3367].includes(nodeId)) {
    return cur;
  }
  const addPath = computeJewelSocketAllocationPath(cur, nodeId, tree);
  if (!addPath || addPath.length === 0) return cur;
  return applyJewelSocketAllocationPath(cur, addPath, tree);
}

/**
 * Creates a single-call, stateless resolver that reuses one ordered multi-source BFS and one
 * baseline passive-point count across all socket candidates in a `listDiscoverableJewelSockets` scan.
 */
export function createJewelSocketPointCostResolver(
  build: Build,
  tree: PassiveTreeData,
): (socketNodeId: number) => { points: number | null; path: number[] } {
  const canonical = (id: number) => resolveCanonicalPassiveNodeId(tree, id);
  const sharedAllocated = new Set<number>(
    build.game === 'poe2'
      ? build.tree.allocatedNodeIds.map(canonical)
      : [...build.tree.allocatedNodeIds.map(canonical), ...(build.tree.clusterNodeIds ?? [])],
  );
  const activeAsc = normalizeAscendancyTreeKey(build.ascendancyId);
  const secondaryAsc = normalizeAscendancyTreeKey(build.tree.secondaryAscendancyId ?? build.secondaryAscendancyId);
  const isNodeEligible = (pid: number): boolean => {
    const node = tree.nodes[pid];
    if (!node || node.isOnlyWeaponSet) return false;
    if (node.classStartId && node.classStartId !== build.classId) return false;
    if (!node.ascendancyId) return true;
    if (build.game === 'poe1' && isBloodlineAscendancyId(node.ascendancyId)) {
      return Boolean(secondaryAsc) && normalizeAscendancyTreeKey(node.ascendancyId) === secondaryAsc;
    }
    return Boolean(activeAsc) && normalizeAscendancyTreeKey(node.ascendancyId) === activeAsc;
  };
  const classStart = tree.classStartNodeIds[build.classId];
  const altStarts = resolveActiveAlternateClassStartIds(build, tree, {
    mode: build.game === 'poe2' ? 0 : 'all',
  });
  const ascStart = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStart =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const seed = new Set<number>([
    ...sharedAllocated,
    ...(classStart !== undefined ? [classStart] : []),
    ...altStarts,
    ...(ascStart !== undefined ? [ascStart] : []),
    ...(secondaryAscStart !== undefined ? [secondaryAscStart] : []),
  ]);
  const unlocked = new Set<number>(resolvePassiveUnlockSet(tree, seed, build.tree.masteryEffects, build.ascendancyId));
  const effectiveAllocSet =
    build.game === 'poe2'
      ? new Set<number>([...sharedAllocated, ...getAllWeaponSetNodeIds(build.tree).map(canonical)])
      : sharedAllocated;
  const findPath = createShortestPathFinder(tree, unlocked);
  const beforeNormal =
    build.game === 'poe2' && tree.isOfficialFull ? computePoe2PassivePoints(build, tree).normalUsed : undefined;

  return (socketNodeId: number): { points: number | null; path: number[] } => {
    const targetId = canonical(socketNodeId);
    if (sharedAllocated.has(targetId) || sharedAllocated.has(socketNodeId)) {
      return { points: 0, path: [] };
    }
    const socketNode = tree.nodes[targetId];
    if (!socketNode) return { points: null, path: [] };
    const isJewelNode = socketNode.kind === 'jewel' || (build.game === 'poe2' && targetId === 17788);
    if (!isJewelNode) return { points: null, path: [] };
    if (build.game === 'poe1' && isPoe1InvalidHistoricJewelSocket(socketNodeId)) {
      return { points: null, path: [] };
    }
    if (!isNodeEligible(targetId)) return { points: null, path: [] };

    let rawPath: number[];
    if (canAllocateDisconnectedNode(build, tree, targetId, effectiveAllocSet)) {
      rawPath = [targetId];
    } else {
      rawPath = findPath(targetId).map(canonical);
      if (!rawPath.length && canAllocateDisconnectedNode(build, tree, targetId, effectiveAllocSet, { graphUnreachable: true })) {
        rawPath = [targetId];
      }
    }
    if (!rawPath.length) return { points: null, path: [] };

    const addPath: number[] = [];
    const seen = new Set<number>();
    for (const pid of rawPath) {
      if (sharedAllocated.has(pid) || tree.nodes[pid]?.kind === 'start' || seen.has(pid)) continue;
      if (!isNodeEligible(pid) || !areNodeUnlockConstraintsMet(tree.nodes[pid], unlocked, build.ascendancyId)) {
        return { points: null, path: [] };
      }
      seen.add(pid);
      addPath.push(pid);
    }
    if (addPath.length === 0) return { points: 0, path: [] };
    if (beforeNormal !== undefined) {
      const afterBuild = [62152, 26178, 23960, 39087, 11184, 3367].includes(socketNodeId)
        ? build
        : applyJewelSocketAllocationPath(build, addPath, tree);
      const afterNormal = computePoe2PassivePoints(afterBuild, tree).normalUsed;
      return { points: Math.max(1, afterNormal - beforeNormal), path: addPath };
    }
    return { points: addPath.length, path: addPath };
  };
}

/**
 * Returns both the shared allocation path (`[]` if already shared-allocated) and the exact net
 * normal passive point delta committed by `allocateJewelSocketInBuild` (`null` if unreachable).
 */
export function computeJewelSocketPointCost(
  build: Build,
  socketNodeId: number,
  tree: PassiveTreeData,
): { points: number | null; path: number[] } {
  const path = computeJewelSocketAllocationPath(build, socketNodeId, tree);
  if (path === null) return { points: null, path: [] };
  if (path.length === 0) return { points: 0, path: [] };
  if (build.game === 'poe2' && tree.isOfficialFull) {
    const beforeNormal = computePoe2PassivePoints(build, tree).normalUsed;
    const afterBuild = [62152, 26178, 23960, 39087, 11184, 3367].includes(socketNodeId)
      ? build
      : applyJewelSocketAllocationPath(build, path, tree);
    const afterNormal = computePoe2PassivePoints(afterBuild, tree).normalUsed;
    return { points: Math.max(1, afterNormal - beforeNormal), path };
  }
  return { points: path.length, path };
}

/**
 * Allocates the shortest shared passive path to `nodeId` (if not yet allocated and reachable)
 * and sockets `item` into `nodeId` in a single atomic transition (1-step `Ctrl+Z` undo).
 */
export function allocateAndSocketJewelInBuild(
  cur: Build,
  nodeId: number,
  item: Item | null,
  tree: PassiveTreeData,
  timelessDataset?: TimelessJewelDataset | null,
): Build {
  if (!item) {
    return socketJewelInBuild(cur, nodeId, null, tree, timelessDataset);
  }
  if (cur.game === 'poe2' && !canSocketPoe2JewelInNode(nodeId, item, tree)) {
    return cur;
  }
  if (cur.game === 'poe1' && isHistoricTimelessJewel(item, 'poe1') && isPoe1InvalidHistoricJewelSocket(nodeId)) {
    return cur;
  }
  const canonicalTarget = resolveCanonicalPassiveNodeId(tree, nodeId);
  const isVirtualSocket =
    (cur.game === 'poe2' && [62152, 26178, 23960, 39087, 11184, 3367].includes(nodeId)) ||
    (cur.game === 'poe1' && ((cur.tree.clusterNodeIds ?? []).includes(nodeId) || POE1_NESTED_EXPANSION_SOCKET_IDS.has(nodeId)));
  const alreadyShared =
    cur.tree.allocatedNodeIds.some(id => resolveCanonicalPassiveNodeId(tree, id) === canonicalTarget) ||
    isVirtualSocket;
  let baseBuild = cur;
  if (!alreadyShared) {
    baseBuild = allocateJewelSocketInBuild(cur, nodeId, tree);
    if (
      baseBuild === cur ||
      !baseBuild.tree.allocatedNodeIds.some(id => resolveCanonicalPassiveNodeId(tree, id) === canonicalTarget)
    ) {
      return cur;
    }
  }
  return socketJewelInBuild(baseBuild, nodeId, item, tree, timelessDataset);
}
