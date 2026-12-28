import { getAllWeaponSetNodeIds, POE1_NESTED_EXPANSION_SOCKET_IDS } from '@webpob/core';
import type { Build, EquipmentSlotId, GameId, Item, PassiveTreeData } from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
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
import { isHistoricTimelessJewel, isPoe2SplitPersonalityJewel, resolveActiveAlternateClassStartIds } from '@webpob/calc';
import { canSocketPoe2JewelInNode } from './poe2/poe2JewelSockets';
import { computePoe2PassivePoints } from './poe2/poe2PassivePoints';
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
  ['The Adorned', '浮华', '浮華', '庄严', '莊嚴'], ['Controlled Metamorphosis', '可控变形', '可控變形', '受控的蜕变', '受控的蛻變'],
  ['Split Personality', '人格分裂'], ['Voices', '天神之音', '嗓音'], ['Against the Darkness', '抗衡黑暗', '力抗黑暗'],
  ['From Nothing', '无根之源', '無根之源', '从无到有', '從無到有', '无中生有', '無中生有'],
  ['Prism of Belief', '信念的棱镜', '信念的稜鏡', '信仰棱镜', '信仰稜鏡'],
  ['Megalomaniac', '妄想症'], ['Flesh Crucible', '血肉玄炉', '血肉熔炉', '血肉熔爐', '血肉坩埚', '血肉坩堝'],
  ['Heart of the Well', '泉井之心', '深井之心', '水井之心'], ['Grand Spectrum', '聚光之石', '巨光谱', '巨光譜'],
  ["Pale Sovereign's Demand", '苍白君王的苛求', '蒼白君王的苛求'],
];
export function poe2LimitedJewelKey(item: Item): string | undefined {
  if (item.rarity !== 'UNIQUE') return undefined;
  const enResolved = lookupUniqueNameEnFromZh(item.name.trim(), 'poe2');
  const candidates = [item.name, item.nameZh, item.nameZhTw, enResolved]
    .filter((v): v is string => Boolean(v?.trim()))
    .map(v => v.trim().toLowerCase());
  return POE2_LIMITED_JEWEL_NAMES.find(names =>
    names.some(name => candidates.includes(name.toLowerCase())),
  )?.[0];
}

/**
 * Complete official PoE 1 Limited Unique Jewel table (extracted from upstream PoB `Uniques/jewel.lua`
 * & `Special/Generated.lua` plus generated endgame unique jewels) so even headerless imports enforce limits.
 */
const POE1_LIMITED_UNIQUE_JEWEL_LIMITS: Record<string, number> = {
  'ancestral vision': 1, 'ancient waystones': 1, 'apex mode': 1, "assassin's haste": 1,
  "atziri's reign": 1, 'bloodnotch': 1, 'bound by destiny': 1, 'chill of corruption': 1,
  'clear mind': 1, 'collateral damage': 2, 'combat focus': 2, "conqueror's efficiency": 1,
  "conqueror's longevity": 1, "conqueror's potency": 1, 'dead reckoning': 1,
  'dissolution of the flesh': 1, 'divine inferno': 1, "emperor's cunning": 1,
  "emperor's mastery": 1, "emperor's might": 1, "emperor's wit": 1, 'endless misery': 1,
  'fevered mind': 1, 'fight for survival': 2, 'first snow': 2, 'forbidden flame': 1,
  'forbidden flesh': 1, 'fortified legion': 1, 'fortress covenant': 1, 'fragile bloom': 1,
  'from dust': 1, 'frozen trail': 2, 'grand spectrum': 3, 'growing agony': 1,
  'hazardous research': 1, 'healthy mind': 1, 'hidden potential': 1, 'hotheaded': 1,
  'hungry abyss': 1, 'immutable force': 1, 'impossible escape': 1, 'inevitability': 1,
  'lord of steel': 1, 'mantra of flames': 1, 'martial artistry': 1, 'melding of the flesh': 1,
  'might and influence': 1, 'mutated growth': 1, 'nadir mode': 1, 'omen on the winds': 2,
  'overwhelming odds': 1, "poacher's aim": 1, 'pure talent': 1, 'putrid seed': 1,
  'quickening covenant': 1, 'rain of splinters': 1, 'rapid expansion': 2, 'rational doctrine': 1,
  "replica conqueror's efficiency": 1, 'replica fragile bloom': 1, 'replica hotheaded': 1,
  'replica pure talent': 1, 'ring of blades': 1, 'rolling flames': 1, 'sacrificial harvest': 1,
  'seething fury': 1, 'self-flagellation': 1, "soul's wick": 1, 'spire of stone': 1,
  'spirit guards': 1, 'spirited response': 1, 'split personality': 2, 'spreading rot': 1,
  'stormshroud': 1, 'sublime vision': 1, 'sudden ignition': 1, 'survival instincts': 1,
  'survival secrets': 1, 'survival skills': 1, 'that which was taken': 1, 'the adorned': 1,
  'the anima stone': 1, 'the balance of terror': 1, 'the blue nightmare': 1,
  'the firesong': 1, 'the green nightmare': 1, 'the light of meaning': 1,
  'the long winter': 2, 'the perandus pact': 1, 'the red nightmare': 1, 'the vigil': 1,
  'unending hunger': 2, 'unnatural instinct': 1, 'violent dead': 2, 'volley fire': 1,
  "warlord's reach": 1, "warrior's tale": 1, "watcher's eye": 1, 'watchers eye': 1,
  'weight of the empire': 2, 'wildfire': 1, 'winter burial': 2, "winter's bounty": 1,
};

const POE1_LIMITED_JEWEL_ZH_ALIASES: Record<string, string> = {
  '守望之眼': "watcher's eye", '看守之眼': "watcher's eye",
  '禁断之火': 'forbidden flame', '禁斷之火': 'forbidden flame', '禁断烈焰': 'forbidden flame', '禁斷烈焰': 'forbidden flame',
  '禁断之肉': 'forbidden flesh', '禁斷之肉': 'forbidden flesh', '禁断血肉': 'forbidden flesh', '禁斷血肉': 'forbidden flesh',
  '碎雨': 'rain of splinters', '聚魂石': 'the anima stone', '靈魂之石': 'the anima stone',
  '人格分裂': 'split personality', '巨光谱': 'grand spectrum', '巨光譜': 'grand spectrum', '聚光之石': 'grand spectrum',
  '庄严': 'the adorned', '莊嚴': 'the adorned', '浮华': 'the adorned', '浮華': 'the adorned',
  '巅峰状态': 'apex mode', '巔峰狀態': 'apex mode', '低谷状态': 'nadir mode', '低谷狀態': 'nadir mode',
};

function resolveCanonicalPoe1LimitedJewelKey(item: Item): string | null {
  for (const raw of [item.name, item.nameZh, item.nameZhTw]) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (POE1_LIMITED_UNIQUE_JEWEL_LIMITS[lower] !== undefined) {
      return lower === 'watchers eye' ? "watcher's eye" : lower;
    }
    const alias = POE1_LIMITED_JEWEL_ZH_ALIASES[trimmed];
    if (alias) return alias;
    const enFromDict = lookupUniqueNameEnFromZh(trimmed, 'poe1')?.trim().toLowerCase();
    if (enFromDict && POE1_LIMITED_UNIQUE_JEWEL_LIMITS[enFromDict] !== undefined) {
      return enFromDict;
    }
  }
  return null;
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
  const enFromZh = lookupUniqueNameEnFromZh((item.name || item.nameZh || item.nameZhTw || '').trim(), game);
  const primary = (enFromZh || item.name || item.nameZh || item.nameZhTw || '').trim().toLowerCase();
  return primary ? `unique:${game}:${primary}` : null;
}

export function resolveLimitedUniqueJewelRule(
  item: Item | undefined | null,
  game: GameId,
): { key: string; limit: number } | null {
  if (!item || item.rarity !== 'UNIQUE') return null;
  if (isHistoricTimelessJewel(item, game)) return null;
  if (game === 'poe2') {
    const key = poe2LimitedJewelKey(item);
    if (key) return { key: `poe2:${key}`, limit: key === 'Grand Spectrum' ? 3 : 1 };
  } else {
    const canonical = resolveCanonicalPoe1LimitedJewelKey(item);
    if (canonical) return { key: `poe1:${canonical}`, limit: POE1_LIMITED_UNIQUE_JEWEL_LIMITS[canonical]! };
  }
  const text = [item.rawText ?? '', ...item.implicits, ...item.explicits].join('\n');
  const limitMatch = text.match(/^(?:Limited to|仅限|僅限)\s*[:：]?\s*(\d+)\b/im);
  if (limitMatch) {
    const limit = Number(limitMatch[1]);
    const idKey = uniqueJewelIdentityKey(item, game);
    if (Number.isInteger(limit) && limit > 0 && idKey) {
      return { key: idKey, limit };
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
): { identityKey: string; limit: number } | null {
  const identityKey = uniqueJewelIdentityKey(item, game);
  if (!identityKey) return null;
  const direct = resolveLimitedUniqueJewelRule(item, game);
  let minLimit = direct ? direct.limit : Infinity;
  for (const peer of peers) {
    if (!peer || uniqueJewelIdentityKey(peer, game) !== identityKey) continue;
    const peerRule = resolveLimitedUniqueJewelRule(peer, game);
    if (peerRule && peerRule.limit < minLimit) {
      minLimit = peerRule.limit;
    }
  }
  return Number.isFinite(minLimit) ? { identityKey, limit: minLimit } : null;
}

/** Existing socket policy using the caller-resolved requested tree, without mutation. */
export function socketJewelInBuild(cur: Build, nodeId: number, item: Item | null, tree: PassiveTreeData): Build {
  if (cur.game === 'poe2' && item && !canSocketPoe2JewelInNode(nodeId, item, tree)) return cur;
  if (cur.game === 'poe1' && item && isHistoricTimelessJewel(item, 'poe1') && isPoe1InvalidHistoricJewelSocket(nodeId)) {
    return cur;
  }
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
    const peerItems = Object.values(nextSockets).map(id => nextItems[id]);
    const limitedRule = resolveEffectiveUniqueJewelLimit(item, peerItems, cur.game);
    if (limitedRule) {
      const conflicts = Object.entries(nextSockets)
        .filter(([id, itemId]) =>
          Number(id) !== nodeId &&
          nextItems[itemId] &&
          uniqueJewelIdentityKey(nextItems[itemId], cur.game) === limitedRule.identityKey,
        )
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
    const afterNormal = computePoe2PassivePoints(allocateJewelSocketInBuild(build, socketNodeId, tree), tree).normalUsed;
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
): Build {
  if (!item) {
    return socketJewelInBuild(cur, nodeId, null, tree);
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
  return socketJewelInBuild(baseBuild, nodeId, item, tree);
}
