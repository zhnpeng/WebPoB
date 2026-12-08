import type { Build, Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx } from '@webpob/calc';
import { localizeText, uiText } from '@webpob/i18n';
import {
  getPoe1ThreadOfHopeRingBounds,
  parsePoe1ThreadOfHopeRingSize,
  POE1_THREAD_OF_HOPE_RING_SIZES,
  type Poe1ThreadOfHopeRingSize,
} from '../jewelRadius';

export type TimelessNodeFilterMode =
  | 'allocated'
  | 'allocated_plus_toh'
  | 'toh_only'
  | 'all_in_radius';

export interface TimelessRadiusNotable {
  nodeId: number;
  name: string;
  allocated: boolean;
}

export interface OverlappingThreadOfHopeSocket {
  nodeId: number;
  label: string;
  allocated: boolean;
  hasEquippedToh: boolean;
  equippedRingSize?: Poe1ThreadOfHopeRingSize;
  overlapCount: number;
  maxOverlapCount: number;
}

export interface EquippedThreadOfHopeMatch {
  socketNodeId: number;
  ringSize: Poe1ThreadOfHopeRingSize;
  overlapsTimeless: boolean;
}

function isMainTreeNotable(node: PassiveNode | undefined): node is PassiveNode {
  return Boolean(node && node.kind === 'notable' && !node.ascendancyId && node.id < 65536);
}

function isMainTreeJewelSocket(node: PassiveNode | undefined): node is PassiveNode {
  return Boolean(node && node.kind === 'jewel' && !node.ascendancyId && node.id < 65536);
}

function findNearestKeystoneLabel(
  socket: PassiveNode,
  tree: PassiveTreeData,
  locale: Locale,
): string {
  let nearest: PassiveNode | undefined;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (const node of Object.values(tree.nodes)) {
    if (node.kind !== 'keystone' || node.ascendancyId) continue;
    const dx = node.x - socket.x;
    const dy = node.y - socket.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      nearest = node;
    }
  }
  return nearest ? localizeText(nearest.name, locale) : `#${socket.id}`;
}

/**
 * Lists all main-tree PoE 1 notables within the Large radius of a Timeless Jewel socket.
 */
export function listTimelessRadiusNotables(
  tree: PassiveTreeData,
  timelessSocketId: number,
  allocatedSet: ReadonlySet<number>,
  locale: Locale,
): TimelessRadiusNotable[] {
  const socket = tree.nodes[timelessSocketId];
  if (!isMainTreeJewelSocket(socket)) return [];
  const radius = getJewelRadiusPx('Large', 'poe1', tree.version);
  const rSq = radius * radius;
  const out: TimelessRadiusNotable[] = [];
  for (const node of Object.values(tree.nodes)) {
    if (!isMainTreeNotable(node)) continue;
    const dx = node.x - socket.x;
    const dy = node.y - socket.y;
    if (dx * dx + dy * dy <= rSq) {
      out.push({
        nodeId: node.id,
        name: localizeText(node.name, locale),
        allocated: allocatedSet.has(node.id),
      });
    }
  }
  return out.sort(
    (a, b) => Number(b.allocated) - Number(a.allocated) || a.name.localeCompare(b.name),
  );
}

/**
 * Computes main-tree PoE 1 notable node IDs that lie BOTH inside the Timeless Jewel Large radius
 * (`timelessSocketId`) AND inside the Thread of Hope annulus (`ringInner <= dist <= ringOuter`)
 * centered at `tohSocketId`.
 */
export function computeThreadOfHopeOverlapNotables(
  tree: PassiveTreeData,
  timelessSocketId: number,
  tohSocketId: number,
  ringSize: Poe1ThreadOfHopeRingSize,
): number[] {
  if (timelessSocketId === tohSocketId) return [];
  const timelessSocket = tree.nodes[timelessSocketId];
  const tohSocket = tree.nodes[tohSocketId];
  if (!isMainTreeJewelSocket(timelessSocket) || !isMainTreeJewelSocket(tohSocket)) return [];

  const timelessRadius = getJewelRadiusPx('Large', 'poe1', tree.version);
  const timelessRSq = timelessRadius * timelessRadius;
  const { inner, outer } = getPoe1ThreadOfHopeRingBounds(ringSize, tree.version);

  const ids: number[] = [];
  for (const node of Object.values(tree.nodes)) {
    if (!isMainTreeNotable(node)) continue;
    const tdx = node.x - timelessSocket.x;
    const tdy = node.y - timelessSocket.y;
    if (tdx * tdx + tdy * tdy > timelessRSq) continue;
    const distToToh = Math.hypot(node.x - tohSocket.x, node.y - tohSocket.y);
    if (distToToh >= inner && distToToh <= outer) {
      ids.push(node.id);
    }
  }
  return ids.sort((a, b) => a - b);
}

/**
 * Detects an equipped PoE 1 Thread of Hope in `build` (excluding `timelessSocketId`), preferring
 * one whose ring intersects `timelessSocketId`'s Timeless Jewel Large circle.
 */
export function detectEquippedThreadOfHope(
  build: Build,
  tree: PassiveTreeData,
  timelessSocketId: number,
): EquippedThreadOfHopeMatch | null {
  const socketed = build.tree.socketedJewels ?? {};
  const allocatedSet = new Set(build.tree.allocatedNodeIds);
  const matches: EquippedThreadOfHopeMatch[] = [];
  for (const [nodeIdStr, itemId] of Object.entries(socketed)) {
    const socketNodeId = Number(nodeIdStr);
    if (!Number.isFinite(socketNodeId) || socketNodeId === timelessSocketId || !allocatedSet.has(socketNodeId)) continue;
    const item = build.items[itemId];
    if (!item) continue;
    const ringSize = parsePoe1ThreadOfHopeRingSize(item);
    if (!ringSize) continue;
    const overlapsTimeless =
      computeThreadOfHopeOverlapNotables(tree, timelessSocketId, socketNodeId, ringSize).length > 0;
    matches.push({ socketNodeId, ringSize, overlapsTimeless });
  }
  if (!matches.length) return null;
  matches.sort((a, b) => Number(b.overlapsTimeless) - Number(a.overlapsTimeless));
  return matches[0]!;
}

/**
 * Lists all adjacent PoE 1 main-tree jewel sockets whose Thread of Hope ring (at any size)
 * intersects the Timeless Jewel Large circle centered at `timelessSocketId`.
 */
export function listOverlappingThreadOfHopeSockets(
  build: Build,
  tree: PassiveTreeData,
  timelessSocketId: number,
  selectedRingSize: Poe1ThreadOfHopeRingSize,
  locale: Locale,
): OverlappingThreadOfHopeSocket[] {
  if (!isMainTreeJewelSocket(tree.nodes[timelessSocketId])) return [];
  const allocatedSet = new Set(build.tree.allocatedNodeIds);
  const socketed = build.tree.socketedJewels ?? {};
  const out: OverlappingThreadOfHopeSocket[] = [];

  for (const node of Object.values(tree.nodes)) {
    if (!isMainTreeJewelSocket(node) || node.id === timelessSocketId) continue;
    let maxOverlapCount = 0;
    let overlapCount = 0;
    for (const size of POE1_THREAD_OF_HOPE_RING_SIZES) {
      const count = computeThreadOfHopeOverlapNotables(tree, timelessSocketId, node.id, size).length;
      if (count > maxOverlapCount) maxOverlapCount = count;
      if (size === selectedRingSize) overlapCount = count;
    }
    if (maxOverlapCount === 0) continue;

    const itemId = socketed[node.id];
    const item = itemId ? build.items[itemId] : undefined;
    const equippedRingSize = item ? parsePoe1ThreadOfHopeRingSize(item) ?? undefined : undefined;
    const hasEquippedToh = Boolean(equippedRingSize);
    const nearKs = findNearestKeystoneLabel(node, tree, locale);
    const statusTag = hasEquippedToh
      ? uiText(locale, ' · 已装通途', ' · Equipped ToH', ' · 已裝通途')
      : allocatedSet.has(node.id)
        ? uiText(locale, ' · 已点', ' · Allocated', ' · 已點')
        : '';
    const countTag = uiText(
      locale,
      `（当前环重叠 ${overlapCount} 大点）`,
      ` (${overlapCount} overlap)`,
      `（當前環重疊 ${overlapCount} 大點）`,
    );
    out.push({
      nodeId: node.id,
      label: `${uiText(locale, '靠近', 'Near', '靠近')} ${nearKs} (#${node.id})${statusTag}${countTag}`,
      allocated: allocatedSet.has(node.id),
      hasEquippedToh,
      equippedRingSize,
      overlapCount,
      maxOverlapCount,
    });
  }

  return out.sort(
    (a, b) =>
      Number(b.hasEquippedToh) - Number(a.hasEquippedToh) ||
      Number(b.allocated) - Number(a.allocated) ||
      b.overlapCount - a.overlapCount ||
      b.maxOverlapCount - a.maxOverlapCount ||
      a.nodeId - b.nodeId,
  );
}

/**
 * Picks a ring size that yields > 0 overlapping notables between `timelessSocketId` and
 * `tohSocketId` (keeping `currentSize` when it already overlaps).
 */
export function pickOverlappingThreadOfHopeRingSize(
  tree: PassiveTreeData,
  timelessSocketId: number,
  tohSocketId: number,
  currentSize: Poe1ThreadOfHopeRingSize,
): Poe1ThreadOfHopeRingSize {
  if (computeThreadOfHopeOverlapNotables(tree, timelessSocketId, tohSocketId, currentSize).length > 0) {
    return currentSize;
  }
  const preferenceOrder: readonly Poe1ThreadOfHopeRingSize[] = [
    'Large',
    'Very Large',
    'Massive',
    'Medium',
    'Small',
  ];
  let bestSize = currentSize;
  let bestCount = 0;
  for (const size of preferenceOrder) {
    const count = computeThreadOfHopeOverlapNotables(tree, timelessSocketId, tohSocketId, size).length;
    if (count > bestCount) {
      bestCount = count;
      bestSize = size;
    }
  }
  return bestSize;
}

/**
 * Resolves the active notable node ID list for a given filter mode + Thread of Hope overlap set.
 */
export function resolveTimelessTargetNodeIds(
  mode: TimelessNodeFilterMode,
  notables: readonly TimelessRadiusNotable[],
  tohOverlapSet: ReadonlySet<number>,
): number[] {
  if (mode === 'all_in_radius') {
    return notables.map(n => n.nodeId);
  }
  if (mode === 'toh_only') {
    return notables.filter(n => tohOverlapSet.has(n.nodeId)).map(n => n.nodeId);
  }
  if (mode === 'allocated_plus_toh') {
    return notables.filter(n => n.allocated || tohOverlapSet.has(n.nodeId)).map(n => n.nodeId);
  }
  return notables.filter(n => n.allocated).map(n => n.nodeId);
}

/**
 * Resolves the `{ scope, selectedNodeIds }` payload sent to the Timeless seed search worker.
 * Only uncustomized `all_in_radius` mode counts unallocated small passives for Total Str/Dex/Devotion;
 * any explicit node subset (Thread of Hope mode or manual per-notable checkbox toggle, even when
 * starting from `all_in_radius`) uses `scope: 'allocated'` so unallocated small nodes never inflate
 * pseudo-stat scores or `minCount` thresholds.
 */
export function resolveTimelessWorkerFilterArgs(params: {
  supportsCircularNodeFilter: boolean;
  filterMode: TimelessNodeFilterMode;
  customSelectedNodeIds: readonly number[] | null;
  fallbackScope: 'allocated' | 'all_in_radius';
  effectiveNodeIds: readonly number[];
}): { scope: 'allocated' | 'all_in_radius'; selectedNodeIds?: number[] } {
  const usesExplicitNodeFilter =
    params.supportsCircularNodeFilter &&
    (params.customSelectedNodeIds !== null ||
      params.filterMode === 'allocated_plus_toh' ||
      params.filterMode === 'toh_only');
  const scope: 'allocated' | 'all_in_radius' = params.supportsCircularNodeFilter
    ? (!usesExplicitNodeFilter && params.filterMode === 'all_in_radius' ? 'all_in_radius' : 'allocated')
    : params.fallbackScope;
  return {
    scope,
    ...(usesExplicitNodeFilter ? { selectedNodeIds: [...params.effectiveNodeIds] } : {}),
  };
}

export function formatThreadOfHopeRingSizeLabel(
  size: Poe1ThreadOfHopeRingSize,
  locale: Locale,
): string {
  const labels: Record<Poe1ThreadOfHopeRingSize, [string, string, string]> = {
    Small: ['小环 (Small)', 'Small Ring', '小環 (Small)'],
    Medium: ['中环 (Medium)', 'Medium Ring', '中環 (Medium)'],
    Large: ['大环 (Large)', 'Large Ring', '大環 (Large)'],
    'Very Large': ['极大环 (Very Large)', 'Very Large Ring', '極大環 (Very Large)'],
    Massive: ['巨环 (Massive)', 'Massive Ring', '巨環 (Massive)'],
  };
  const [zh, en, zhTw] = labels[size];
  return uiText(locale, zh, en, zhTw);
}
