import type { GameId, PassiveNode, PassiveTreeData } from '@webpob/core';
import { isBloodlineAscendancyId, resolveCanonicalPassiveNodeId } from '@webpob/data';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface MainTreeCenterParams {
  tree: PassiveTreeData;
  game: GameId;
  classId: string;
  allocatedNodeIds: readonly number[];
  weaponSet1NodeIds?: readonly number[];
  weaponSet2NodeIds?: readonly number[];
  weaponSet3NodeIds?: readonly number[];
  isOfficialFull: boolean;
}

export interface AllocatedFrameParams {
  tree: PassiveTreeData;
  visibleNodeMap: ReadonlyMap<number, PassiveNode>;
  game: GameId;
  allocatedNodeIds: readonly number[];
  weaponSet1NodeIds?: readonly number[];
  weaponSet2NodeIds?: readonly number[];
  weaponSet3NodeIds?: readonly number[];
  extraAllocatedCoords?: ReadonlyArray<{ x: number; y: number }>;
  secondaryAscStartNodeId?: number;
  bloodlineAllocatedCount: number;
  /**
   * When true (initial build load auto-framing), prioritize main passive tree nodes and never
   * allow isolated PoE 1 `bloodline_*` panels to pull the initial viewport away from the main tree.
   */
  preferMainTreeOnly?: boolean;
  viewportWidth: number;
  viewportHeight: number;
  isOfficialFull: boolean;
  padWorld?: number;
}

const isOnCanvas = (n: { x: number; y: number }): boolean => n.x > -90000 && n.y > -90000;

/**
 * Only auto-pan to an Ascendancy / Bloodline panel when the user actively changes the selector
 * within the same build/game/spec context — never on initial open, URL/code import, game switch,
 * or tree-spec switch.
 */
export function shouldAutoPanToAscendancy(
  prevContextKey: string,
  nextContextKey: string,
  prevAscKey: string,
  nextAscKey: string,
): boolean {
  return prevContextKey === nextContextKey && prevAscKey !== nextAscKey && Boolean(nextAscKey);
}

/**
 * Computes the camera state centered on the build's main passive tree (allocated main-tree nodes,
 * falling back to the character class start node). Never drifts to Ascendancy or Bloodline panels.
 */
export function computeMainTreeCenterCamera(params: MainTreeCenterParams): CameraState {
  const {
    tree,
    game,
    classId,
    allocatedNodeIds,
    weaponSet1NodeIds = [],
    weaponSet2NodeIds = [],
    weaponSet3NodeIds = [],
    isOfficialFull,
  } = params;

  const startId = tree.classStartNodeIds[classId];
  const combinedIds = new Set<number>(allocatedNodeIds);
  if (game === 'poe2') {
    for (const id of weaponSet1NodeIds) combinedIds.add(id);
    for (const id of weaponSet2NodeIds) combinedIds.add(id);
    for (const id of weaponSet3NodeIds) combinedIds.add(id);
  }

  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const id of combinedIds) {
    const canonicalId = resolveCanonicalPassiveNodeId(tree, id);
    const n = tree.nodes[canonicalId];
    if (n && !n.ascendancyId && isOnCanvas(n)) {
      sumX += n.x;
      sumY += n.y;
      count++;
    }
  }

  const defaultZoom = isOfficialFull ? (game === 'poe2' ? 0.12 : 0.13) : 0.62;
  if (game === 'poe2' && isOfficialFull && count <= 1) {
    // Frame the iconic PoE 2 central Ascendancy portrait medallion & class starts ring
    return { x: 0, y: 0, zoom: 0.14 };
  }
  if (count > 0) {
    const cx = sumX / count;
    const cy = sumY / count;
    return { x: -cx * defaultZoom, y: -cy * defaultZoom, zoom: defaultZoom };
  }
  const startNode = startId !== undefined ? tree.nodes[startId] : undefined;
  if (startNode && isOnCanvas(startNode)) {
    return { x: -startNode.x * defaultZoom, y: -startNode.y * defaultZoom, zoom: defaultZoom };
  }
  return { x: 0, y: 0, zoom: defaultZoom };
}

/**
 * Computes a zoom/pan camera framing the build's allocated passive nodes.
 * Excludes off-canvas anoint/forbidden nodes (`<= -90000`), excludes start-only unallocated
 * Bloodline nodes, and when `preferMainTreeOnly` is set (initial mobile auto-frame) frames
 * main-tree allocated nodes so detached Bloodline panels never pull the initial view away.
 */
export function computeAllocatedCamera(params: AllocatedFrameParams): CameraState | null {
  const {
    tree,
    visibleNodeMap,
    game,
    allocatedNodeIds,
    weaponSet1NodeIds = [],
    weaponSet2NodeIds = [],
    weaponSet3NodeIds = [],
    extraAllocatedCoords = [],
    secondaryAscStartNodeId,
    bloodlineAllocatedCount,
    preferMainTreeOnly = false,
    viewportWidth,
    viewportHeight,
    isOfficialFull,
    padWorld = isOfficialFull ? 520 : 140,
  } = params;

  const allocatedIds = new Set<number>([
    ...allocatedNodeIds,
    ...(game === 'poe2' ? [...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds] : []),
  ]);

  const resolvedNodes: PassiveNode[] = [];
  for (const id of allocatedIds) {
    const canonicalId = resolveCanonicalPassiveNodeId(tree, id);
    const node = visibleNodeMap.get(canonicalId) ?? tree.nodes[canonicalId];
    if (!node || !isOnCanvas(node)) continue;
    if (
      game === 'poe1' &&
      isBloodlineAscendancyId(node.ascendancyId) &&
      (bloodlineAllocatedCount === 0 || node.id === secondaryAscStartNodeId)
    ) {
      continue;
    }
    resolvedNodes.push(node);
  }

  let framingNodes = resolvedNodes;
  if (preferMainTreeOnly) {
    const mainTreeNodes = resolvedNodes.filter((n) => !n.ascendancyId);
    if (mainTreeNodes.length > 0) {
      framingNodes = mainTreeNodes;
    } else {
      const nonBloodlineNodes = resolvedNodes.filter((n) => !isBloodlineAscendancyId(n.ascendancyId));
      if (nonBloodlineNodes.length > 0) framingNodes = nonBloodlineNodes;
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const node of framingNodes) {
    minX = Math.min(minX, node.x);
    maxX = Math.max(maxX, node.x);
    minY = Math.min(minY, node.y);
    maxY = Math.max(maxY, node.y);
    count++;
  }
  for (const pt of extraAllocatedCoords) {
    if (!isOnCanvas(pt)) continue;
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
    count++;
  }

  if (count === 0) return null;

  const spanX = Math.max(isOfficialFull ? 700 : 260, maxX - minX + padWorld * 2);
  const spanY = Math.max(isOfficialFull ? 700 : 260, maxY - minY + padWorld * 2);
  const minZoom = isOfficialFull ? 0.025 : 0.3;
  const maxZoom = isOfficialFull ? 0.75 : 2.2;
  const zoom = Math.max(minZoom, Math.min(maxZoom, Math.min(viewportWidth / spanX, viewportHeight / spanY)));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  return { x: -midX * zoom, y: -midY * zoom, zoom };
}
