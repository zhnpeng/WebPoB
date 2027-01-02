import {
  POE1_NESTED_EXPANSION_SOCKET_IDS,
  stripPoe2ClientKeyMarkup,
  type Build,
  type ClusterJewelSize,
  type GameId,
  type Item,
  type Locale,
  type PassiveNode,
  type PassiveTreeData,
} from '@webpob/core';
import { isHistoricTimelessJewel, isPoe2SplitPersonalityJewel } from '@webpob/calc';
import { localizeText, toTraditionalZh, uiText } from '@webpob/i18n';
import { resolveLocalizedItemDisplay } from './itemDisplayName';
import {
  computeJewelSocketPointCost,
  isPoe1InvalidHistoricJewelSocket,
  resolveEffectiveUniqueJewelLimit,
  uniqueJewelIdentityKey,
  uniqueJewelLimitGroupKey,
} from './itemBuildTransition';
import { canSocketPoe2JewelInNode, listBuildJewelSocketEntries } from './jewelSockets';
import {
  isClusterJewelItem,
  parseClusterJewelVisualMeta,
  POE1_EXPANSION_SOCKET_PROXIES,
} from './poe1/clusterSubgraphLayout';
import { POE2_ALL_SINISTER_SOCKET_IDS } from './poe2/poe2JewelSockets';
import { computePoe2PassivePoints } from './poe2/poe2PassivePoints';

export interface DiscoverableJewelSocketOption {
  nodeId: number;
  allocated: boolean;
  occupied: boolean;
  item?: Item;
  /** Number of unallocated passive nodes required along shortest path (`0` when allocated, `null` when unreachable). */
  pointsToAllocate: number | null;
  /** Unallocated node IDs along shortest path (`[]` when already allocated or unreachable). */
  allocationPath: number[];
  /** Localized nearest Keystone/Notable landmark for human-readable disambiguation. */
  nearestLandmarkName?: string;
  /** Concise localized socket label, e.g. `珠宝插槽 #26725 · 近「异灵之体」`. */
  label: string;
  /** Rich option label including status / point cost for `<select>` and quick-pickers. */
  optionLabel: string;
  sinisterOnlyNonUnique?: boolean;
  basicJewelOnly?: boolean;
  maxClusterSize?: ClusterJewelSize | null;
  depth: 0 | 1 | 2;
}

const POE1_NESTED_PROXY_SET = new Set<number>(POE1_NESTED_EXPANSION_SOCKET_IDS);
const POE2_SINISTER_SET = new Set<number>(POE2_ALL_SINISTER_SOCKET_IDS);
const landmarkCache = new WeakMap<PassiveTreeData, Map<string, string>>();

function cleanLandmarkText(node: PassiveNode, locale: Locale): string {
  const raw = localizeText(node.name, locale).trim();
  return stripPoe2ClientKeyMarkup(raw).replace(/\s+/g, ' ').trim();
}

function isEligibleLandmarkNode(node: PassiveNode | undefined, socketAscendancyId?: string): node is PassiveNode {
  if (!node) return false;
  if (node.kind !== 'keystone' && node.kind !== 'notable') return false;
  if (node.isClassOptionShadow) return false;
  if ((node.ascendancyId ?? '') !== (socketAscendancyId ?? '')) return false;
  return Boolean(node.name.en?.trim());
}

/**
 * Finds the closest named Keystone or Notable to `socketNodeId` (preferring 1–4 hop graph
 * neighbors, falling back to nearest Euclidean Keystone/Notable within 1600 world units).
 */
export function findJewelSocketNearestLandmark(
  tree: PassiveTreeData,
  socketNodeId: number,
  locale: Locale,
): string | undefined {
  const socketNode = tree.nodes[socketNodeId];
  if (!socketNode) return undefined;

  let byTree = landmarkCache.get(tree);
  if (!byTree) {
    byTree = new Map<string, string>();
    landmarkCache.set(tree, byTree);
  }
  const cacheKey = `${locale}:${socketNodeId}`;
  if (byTree.has(cacheKey)) {
    const cached = byTree.get(cacheKey)!;
    return cached || undefined;
  }

  const ascId = socketNode.ascendancyId;
  const visited = new Set<number>([socketNodeId]);
  let frontier: number[] = [socketNodeId];
  let bestLandmark: PassiveNode | undefined;

  for (let hop = 1; hop <= 4 && frontier.length > 0 && !bestLandmark; hop++) {
    const nextFrontier: number[] = [];
    const hopLandmarks: PassiveNode[] = [];
    for (const currId of frontier) {
      const curr = tree.nodes[currId];
      if (!curr) continue;
      for (const nbId of curr.adjacent ?? []) {
        if (visited.has(nbId)) continue;
        visited.add(nbId);
        const nb = tree.nodes[nbId];
        if (!nb) continue;
        if (isEligibleLandmarkNode(nb, ascId)) {
          hopLandmarks.push(nb);
        }
        nextFrontier.push(nbId);
      }
    }
    if (hopLandmarks.length > 0) {
      hopLandmarks.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'keystone' ? -1 : 1;
        const da = Math.hypot(a.x - socketNode.x, a.y - socketNode.y);
        const db = Math.hypot(b.x - socketNode.x, b.y - socketNode.y);
        return da - db || a.id - b.id;
      });
      bestLandmark = hopLandmarks[0];
      break;
    }
    frontier = nextFrontier;
  }

  if (!bestLandmark) {
    let bestDistSq = 1600 * 1600;
    for (const node of Object.values(tree.nodes)) {
      if (!isEligibleLandmarkNode(node, ascId)) continue;
      const dx = node.x - socketNode.x;
      const dy = node.y - socketNode.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestLandmark = node;
      }
    }
  }

  const label = bestLandmark ? cleanLandmarkText(bestLandmark, locale) : '';
  byTree.set(cacheKey, label);
  return label || undefined;
}

export function formatJewelSocketLandmarkLabel(
  baseSocketLabel: string,
  landmarkName: string | undefined,
  locale: Locale,
): string {
  if (!landmarkName) return baseSocketLabel;
  return uiText(
    locale,
    `${baseSocketLabel} · 近「${landmarkName}」`,
    `${baseSocketLabel} · Near ${landmarkName}`,
    `${baseSocketLabel} · 近「${landmarkName}」`,
  );
}

function clusterSizeRank(size: ClusterJewelSize | null | undefined): number {
  if (size === 'Large') return 2;
  if (size === 'Medium') return 1;
  if (size === 'Small') return 0;
  return -1;
}

export function canFitJewelInDiscoverableSocket(
  build: Build,
  tree: PassiveTreeData,
  socketNodeId: number,
  item: Item | undefined | null,
  maxClusterSize?: ClusterJewelSize | null,
  sinisterOnlyNonUnique?: boolean,
): boolean {
  if (!item) return true;
  if (build.game === 'poe2') {
    return canSocketPoe2JewelInNode(socketNodeId, item, tree);
  }
  if (isHistoricTimelessJewel(item, 'poe1') && isPoe1InvalidHistoricJewelSocket(socketNodeId)) {
    return false;
  }
  if (sinisterOnlyNonUnique && item.rarity === 'UNIQUE') return false;
  if (isClusterJewelItem(item)) {
    const reqIdx = parseClusterJewelVisualMeta(item).sizeIndex;
    const resolvedMax =
      maxClusterSize !== undefined
        ? clusterSizeRank(maxClusterSize)
        : POE1_EXPANSION_SOCKET_PROXIES[socketNodeId]?.socketSize ?? -1;
    return resolvedMax >= reqIdx;
  }
  return true;
}

const KNOWN_UNIQUE_JEWEL_ZH: Record<string, readonly [string, string]> = {
  "against the darkness": ['抗衡黑暗', '抗衡黑暗'],
  "controlled metamorphosis": ['可控变形', '可控變形'],
  "from nothing": ['无根之源', '無根之源'],
  "undying hate": ['不朽之恨', '不朽恨意'],
  "heroic tragedy": ['英雄的悲歌', '英雄悲劇'],
  "prism of belief": ['信念的棱镜', '信念的稜鏡'],
  "split personality": ['人格分裂', '人格分裂'],
  "the adorned": ['浮华', '浮華'],
  "grand spectrum": ['聚光之石', '聚光之石'],
  "voices": ['天神之音', '天神之音'],
  "megalomaniac": ['妄想症', '妄想症'],
  "flesh crucible": ['血肉玄炉', '血肉熔爐'],
  "heart of the well": ['泉井之心', '深井之心'],
  "pale sovereign's demand": ['苍白君王的苛求', '蒼白君王的苛求'],
  "watcher's eye": ['守望之眼', '看守之眼'],
  "watchers eye": ['守望之眼', '看守之眼'],
  "forbidden flame": ['禁断之火', '禁斷之火'],
  "forbidden flesh": ['禁断之肉', '禁斷之肉'],
  "lethal pride": ['致命的骄傲', '致命的驕傲'],
  "brutal restraint": ['残酷的约束', '殘酷的約束'],
  "glorious vanity": ['光彩夺目', '光彩奪目'],
  "militant faith": ['好战的信仰', '好戰的信仰'],
  "elegant hubris": ['优雅的狂妄', '優雅的狂妄'],
  "festering vengeance": ['溃烂复仇', '潰爛復仇'],
  "extinguishing grasp": ['湮灭之握', '湮滅之握'],
  "baleful dominion": ['恶毒统御', '惡毒統御'],
  "destructive aspiration": ['毁灭渴求', '毀滅渴求'],
  "reclaimed malevolence": ['重铸恶意', '重鑄惡意'],
  "rain of splinters": ['碎雨', '碎雨'],
  "thread of hope": ['希望之线', '希望之線'],
  "unnatural instinct": ['超自然本能', '超自然本能'],
  "impossible escape": ['绝境逃生', '絕境逃生'],
  "melding of the flesh": ['血肉融合', '血肉融合'],
  "stormshroud": ['风暴笼罩', '風暴籠罩'],
  "ancestral vision": ['先祖远见', '先祖遠見'],
  "bloodnotch": ['血痕', '血痕'],
  "immutable force": ['不屈之力', '不屈之力'],
  "sublime vision": ['崇高愿景', '崇高願景'],
  "the light of meaning": ['意义之光', '意義之光'],
  "the perandus pact": ['卡迪罗的契约', '卡迪羅的契約'],
};

export function resolveLocalizedJewelOccupantName(
  occupiedItem: Item,
  locale: Locale,
  game: GameId,
): string {
  const display = resolveLocalizedItemDisplay(occupiedItem, locale, game);
  if (locale === 'en') {
    return stripPoe2ClientKeyMarkup(display.displayName || display.displayBase || occupiedItem.name || occupiedItem.baseName).trim();
  }
  if (occupiedItem.rarity === 'UNIQUE') {
    if (/[\u3400-\u9fff]/.test(display.displayName)) {
      const clean = stripPoe2ClientKeyMarkup(display.displayName).trim();
      return locale === 'zh-TW' ? toTraditionalZh(clean) : clean;
    }
    const fallback = KNOWN_UNIQUE_JEWEL_ZH[occupiedItem.name.trim().toLowerCase()];
    if (fallback) return locale === 'zh-TW' ? fallback[1] : fallback[0];
  }
  if (occupiedItem.rarity === 'RARE') {
    const customName = stripPoe2ClientKeyMarkup(occupiedItem.nameZhTw && locale === 'zh-TW'
      ? occupiedItem.nameZhTw
      : occupiedItem.nameZh && locale === 'zh-CN'
        ? occupiedItem.nameZh
        : occupiedItem.name || display.displayBase).trim();
    return customName || stripPoe2ClientKeyMarkup(display.displayBase).trim();
  }
  const normalOrMagic = stripPoe2ClientKeyMarkup(display.displayName || display.displayBase || occupiedItem.baseName).trim();
  return locale === 'zh-TW' && /[\u3400-\u9fff]/.test(normalOrMagic) ? toTraditionalZh(normalOrMagic) : normalOrMagic;
}

function formatOptionLabel(
  label: string,
  allocated: boolean,
  occupiedItem: Item | undefined,
  pointsToAllocate: number | null,
  locale: Locale,
  game: GameId,
): string {
  if (allocated) {
    if (occupiedItem) {
      const occName = resolveLocalizedJewelOccupantName(occupiedItem, locale, game);
      return uiText(
        locale,
        `${label}（已镶嵌：${occName}）`,
        `${label} (Occupied: ${occName})`,
        `${label}（已鑲嵌：${occName}）`,
      );
    }
    return uiText(
      locale,
      `${label}（已点亮 · 空槽）`,
      `${label} (Allocated · Empty)`,
      `${label}（已點亮 · 空槽）`,
    );
  }
  if (pointsToAllocate !== null && pointsToAllocate > 0) {
    return uiText(
      locale,
      `${label}（未点亮 · +${pointsToAllocate} 点可点亮）`,
      `${label} (Unallocated · +${pointsToAllocate} pts)`,
      `${label}（未點亮 · +${pointsToAllocate} 點可點亮）`,
    );
  }
  return uiText(locale, `${label}（未点亮）`, `${label} (Unallocated)`, `${label}（未點亮）`);
}

interface DiscoverableSocketsCacheEntry {
  items: Build['items'];
  allocated: Build['tree']['allocatedNodeIds'];
  ws1: Build['tree']['weaponSet1NodeIds'];
  ws2: Build['tree']['weaponSet2NodeIds'];
  ws3: Build['tree']['weaponSet3NodeIds'];
  socketedSig: string;
  key: string;
  options: DiscoverableJewelSocketOption[];
}
const discoverableSocketsCache = new WeakMap<PassiveTreeData, WeakMap<Build['tree'], Map<string, DiscoverableSocketsCacheEntry>>>();

/**
 * Lists allocated/occupied passive jewel sockets PLUS reachable unallocated sockets sorted by
 * shortest-path point cost (`+N pts`), enriched with nearest Keystone/Notable landmarks across EN / `zh-CN` / `zh-TW`.
 */
export function listDiscoverableJewelSockets(
  build: Build,
  tree: PassiveTreeData,
  locale: Locale,
  opts?: {
    forItem?: Item | null;
    includeUnallocated?: boolean;
    maxUnallocated?: number;
  },
): DiscoverableJewelSocketOption[] {
  const canCache = !opts?.forItem;
  const socketedSig = canCache
    ? Object.entries(build.tree.socketedJewels ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${v}`).join('|')
    : '';
  const cacheKey = canCache
    ? `${build.game}:${build.classId}:${build.ascendancyId ?? ''}:${build.secondaryAscendancyId ?? ''}:${build.activeWeaponSet ?? 1}:${locale}:${opts?.includeUnallocated !== false ? 1 : 0}:${opts?.maxUnallocated ?? 0}:${build.tree.allocatedNodeIds.length}:${socketedSig}`
    : '';
  if (canCache) {
    const byTree = discoverableSocketsCache.get(tree)?.get(build.tree);
    const hit = byTree?.get(cacheKey);
    if (
      hit &&
      hit.items === build.items &&
      hit.allocated === build.tree.allocatedNodeIds &&
      hit.ws1 === build.tree.weaponSet1NodeIds &&
      hit.ws2 === build.tree.weaponSet2NodeIds &&
      hit.ws3 === build.tree.weaponSet3NodeIds &&
      hit.socketedSig === socketedSig
    ) {
      return [...hit.options];
    }
  }
  const precomputedBeforeNormal =
    build.game === 'poe2' && tree.isOfficialFull ? computePoe2PassivePoints(build, tree).normalUsed : undefined;
  const existingEntries = listBuildJewelSocketEntries(build, tree, locale);
  const seenIds = new Set<number>();
  const options: DiscoverableJewelSocketOption[] = [];

  for (const entry of existingEntries) {
    seenIds.add(entry.nodeId);
    const sinisterOnly = Boolean('sinisterOnlyNonUnique' in entry && entry.sinisterOnlyNonUnique);
    const basicOnly = Boolean('basicJewelOnly' in entry && entry.basicJewelOnly);
    if (
      opts?.forItem &&
      !canFitJewelInDiscoverableSocket(build, tree, entry.nodeId, opts.forItem, entry.maxClusterSize, sinisterOnly)
    ) {
      continue;
    }
    const cost = entry.allocated
      ? { points: 0, path: [] as number[] }
      : computeJewelSocketPointCost(build, entry.nodeId, tree, precomputedBeforeNormal);
    const points = entry.allocated ? 0 : cost.points;
    const allocPath = cost.path;
    const landmark = sinisterOnly ? undefined : findJewelSocketNearestLandmark(tree, entry.nodeId, locale);
    const label = formatJewelSocketLandmarkLabel(entry.label, landmark, locale);
    options.push({
      nodeId: entry.nodeId,
      allocated: entry.allocated,
      occupied: Boolean(entry.item),
      item: entry.item,
      pointsToAllocate: points,
      allocationPath: allocPath ?? [],
      ...(landmark ? { nearestLandmarkName: landmark } : {}),
      label,
      optionLabel: formatOptionLabel(label, entry.allocated, entry.item, points, locale, build.game),
      ...(sinisterOnly ? { sinisterOnlyNonUnique: true } : {}),
      ...(basicOnly ? { basicJewelOnly: true } : {}),
      maxClusterSize: entry.maxClusterSize,
      depth: entry.depth,
    });
  }

  if (opts?.includeUnallocated !== false) {
    const unallocatedCandidates: DiscoverableJewelSocketOption[] = [];
    for (const node of Object.values(tree.nodes)) {
      if (seenIds.has(node.id)) continue;
      if (node.kind !== 'jewel') continue;
      if (node.isClassOptionShadow) continue;
      if (build.game === 'poe1') {
        if (node.id >= 65536 || POE1_NESTED_PROXY_SET.has(node.id)) continue;
      } else {
        if (POE2_SINISTER_SET.has(node.id)) continue;
      }
      if (
        node.ascendancyId &&
        node.ascendancyId !== build.ascendancyId &&
        node.ascendancyId !== build.secondaryAscendancyId
      ) {
        continue;
      }
      const proxySize = build.game === 'poe1' ? POE1_EXPANSION_SOCKET_PROXIES[node.id]?.socketSize : undefined;
      const maxClusterSize: ClusterJewelSize | null =
        proxySize === 2 ? 'Large' : proxySize === 1 ? 'Medium' : proxySize === 0 ? 'Small' : null;
      if (
        opts?.forItem &&
        !canFitJewelInDiscoverableSocket(build, tree, node.id, opts.forItem, maxClusterSize, false)
      ) {
        continue;
      }
      const cost = computeJewelSocketPointCost(build, node.id, tree, precomputedBeforeNormal);
      if (cost.points === null || cost.path.length === 0) continue;
      const baseName = stripPoe2ClientKeyMarkup(localizeText(node.name, locale)).trim() ||
        uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽');
      const baseLabel = `${baseName} #${node.id}`;
      const landmark = findJewelSocketNearestLandmark(tree, node.id, locale);
      const label = formatJewelSocketLandmarkLabel(baseLabel, landmark, locale);
      unallocatedCandidates.push({
        nodeId: node.id,
        allocated: false,
        occupied: false,
        pointsToAllocate: cost.points,
        allocationPath: cost.path,
        ...(landmark ? { nearestLandmarkName: landmark } : {}),
        label,
        optionLabel: formatOptionLabel(label, false, undefined, cost.points, locale, build.game),
        maxClusterSize,
        depth: 0,
      });
    }
    unallocatedCandidates.sort(
      (a, b) => (a.pointsToAllocate ?? 999) - (b.pointsToAllocate ?? 999) || a.nodeId - b.nodeId,
    );
    const limit = opts?.maxUnallocated && opts.maxUnallocated > 0
      ? unallocatedCandidates.slice(0, opts.maxUnallocated)
      : unallocatedCandidates;
    options.push(...limit);
  }

  const sorted = options.sort((a, b) => {
    const rank = (opt: DiscoverableJewelSocketOption) =>
      opt.allocated && !opt.occupied ? 0 : opt.allocated && opt.occupied ? 1 : 2;
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (!a.allocated && !b.allocated) {
      const diff = (a.pointsToAllocate ?? 999) - (b.pointsToAllocate ?? 999);
      if (diff !== 0) return diff;
    }
    return a.nodeId - b.nodeId;
  });
  if (canCache) {
    let byBuildTree = discoverableSocketsCache.get(tree);
    if (!byBuildTree) {
      byBuildTree = new WeakMap();
      discoverableSocketsCache.set(tree, byBuildTree);
    }
    let byKey = byBuildTree.get(build.tree);
    if (!byKey) {
      byKey = new Map();
      byBuildTree.set(build.tree, byKey);
    }
    byKey.set(cacheKey, {
      items: build.items,
      allocated: build.tree.allocatedNodeIds,
      ws1: build.tree.weaponSet1NodeIds,
      ws2: build.tree.weaponSet2NodeIds,
      ws3: build.tree.weaponSet3NodeIds,
      socketedSig,
      key: cacheKey,
      options: sorted,
    });
    return [...sorted];
  }
  return sorted;
}

/**
 * Checks whether socketing `item` into `targetSocketNodeId` will evict a limited unique/historic
 * jewel currently socketed in another socket, returning a localized player-facing notice.
 */
export function describeJewelEvictionConflict(
  build: Build,
  tree: PassiveTreeData,
  targetSocketNodeId: number,
  item: Item | undefined | null,
  locale: Locale,
  opts?: { excludeSocketNodeIds?: readonly number[] },
): { conflictingSocketIds: number[]; message: string } | null {
  if (!item) return null;
  const excluded = new Set<number>([targetSocketNodeId, ...(opts?.excludeSocketNodeIds ?? [])]);
  const socketed = build.tree.socketedJewels ?? {};
  const otherEntries = Object.entries(socketed)
    .map(([idStr, itemId]) => ({ nodeId: Number(idStr), item: build.items[itemId] }))
    .filter(e => Number.isFinite(e.nodeId) && !excluded.has(e.nodeId) && Boolean(e.item));

  if (isHistoricTimelessJewel(item, build.game)) {
    const conflicts = otherEntries
      .filter(e => e.item && isHistoricTimelessJewel(e.item, build.game))
      .map(e => e.nodeId)
      .sort((a, b) => a - b);
    if (conflicts.length > 0) {
      const list = conflicts.map(id => `#${id}`).join(locale === 'en' ? ', ' : '、');
      return {
        conflictingSocketIds: conflicts,
        message: uiText(
          locale,
          `仅限 1 颗史实永恒珠宝：镶嵌后将自动替换插槽 ${list} 中的永恒珠宝。`,
          `Limited to 1 Historic jewel: socketing will automatically unsocket ${list}.`,
          `僅限 1 顆史實永恆珠寶：鑲嵌後將自動替換插槽 ${list} 中的永恆珠寶。`,
        ),
      };
    }
  }

  if (isPoe2SplitPersonalityJewel(item, build.game)) {
    const conflicts = otherEntries
      .filter(e => e.item && isPoe2SplitPersonalityJewel(e.item, build.game))
      .map(e => e.nodeId)
      .sort((a, b) => a - b);
    if (conflicts.length > 0) {
      const list = conflicts.map(id => `#${id}`).join(locale === 'en' ? ', ' : '、');
      return {
        conflictingSocketIds: conflicts,
        message: uiText(
          locale,
          `仅限 1 颗人格分裂珠宝：镶嵌后将自动取下插槽 ${list} 中的人格分裂。`,
          `Limited to 1 Split Personality: socketing will automatically unsocket ${list}.`,
          `僅限 1 顆人格分裂珠寶：鑲嵌後將自動取下插槽 ${list} 中的人格分裂。`,
        ),
      };
    }
  }

  const limitedRule = resolveEffectiveUniqueJewelLimit(
    item,
    otherEntries.map(e => e.item),
    build.game,
  );
  if (limitedRule) {
    const conflicts = otherEntries
      .filter(
        e =>
          e.item &&
          (uniqueJewelLimitGroupKey(e.item, build.game) === limitedRule.groupKey ||
            uniqueJewelIdentityKey(e.item, build.game) === limitedRule.identityKey),
      )
      .map(e => e.nodeId)
      .sort((a, b) => b - a);
    if (conflicts.length >= limitedRule.limit) {
      const evicted = conflicts.slice(0, conflicts.length - limitedRule.limit + 1);
      const list = evicted.map(id => `#${id}`).join(locale === 'en' ? ', ' : '、');
      const isSharedGroup = limitedRule.groupKey !== limitedRule.identityKey;
      return {
        conflictingSocketIds: evicted,
        message: uiText(
          locale,
          isSharedGroup
            ? `此类传奇珠宝仅限镶嵌 ${limitedRule.limit} 颗：镶嵌后将自动取下插槽 ${list} 中的冲突珠宝。`
            : `此传奇珠宝仅限镶嵌 ${limitedRule.limit} 颗：镶嵌后将自动取下插槽 ${list} 中的同名珠宝。`,
          `Limited to ${limitedRule.limit}: socketing will automatically unsocket ${list}.`,
          isSharedGroup
            ? `此類傳奇珠寶僅限鑲嵌 ${limitedRule.limit} 顆：鑲嵌後將自動取下插槽 ${list} 中的衝突珠寶。`
            : `此傳奇珠寶僅限鑲嵌 ${limitedRule.limit} 顆：鑲嵌後將自動取下插槽 ${list} 中的同名珠寶。`,
        ),
      };
    }
  }

  void tree;
  return null;
}
