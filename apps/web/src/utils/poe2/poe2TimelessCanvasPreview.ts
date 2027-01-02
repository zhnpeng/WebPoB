import {
  filterActiveHistoricJewels,
  getJewelRadiusPx,
  parseTimelessJewel,
  type Poe2TimelessFinderJewelId,
} from '@webpob/calc';
import type { Build, Item, PassiveTreeData, TimelessJewelDataset } from '@webpob/core';
import type { Poe2TimelessFinderMode } from './poe2TimelessFinderHelpers';
import { createPoe2TimelessJewelItem } from './poe2TimelessFinderHelpers';
import type { Poe2TimelessLiveMatch } from './poe2TimelessLiveScoring';

export interface Poe2TimelessCanvasPreview {
  socketNodeId: number;
  jewelKey: Poe2TimelessFinderJewelId;
  /** All solver-eligible candidate notable IDs inside this socket (excludes Sinister Jewel Sockets). */
  eligibleNodeIds?: readonly number[];
  /** Target notable IDs currently evaluated by the Finder (highlighted on the real Canvas). */
  targetNodeIds: readonly number[];
  /** Notable IDs matched by desired effects or desecrated overrides for the active preview seed. */
  matchedNodeIds?: readonly number[];
  /** Optional lossless candidate seed preview rendered over the real Canvas without mutating build. */
  previewSeed?: {
    seed: number;
    conqueror: string;
    desecratedOverrideNames?: readonly string[];
    desecratedPassiveGrants?: readonly string[];
  } | null;
}

export interface Poe2TimelessTreeHandoff {
  socketNodeId?: number;
  initialMode?: Poe2TimelessFinderMode;
  initialJewelKey?: Poe2TimelessFinderJewelId;
  initialConqueror?: string;
  initialScope?: 'allocated' | 'all_in_radius';
  initialSelectedNodes?: readonly number[];
  initialExactSeed?: number;
  initialDesecratedOverrides?: readonly string[];
  initialDesecratedPassiveGrants?: readonly string[];
  initialResults?: readonly Poe2TimelessLiveMatch[];
  initialActiveSeed?: number;
  initialLastSearchMode?: Poe2TimelessFinderMode;
  focusNodeId?: number;
  sessionEpoch?: number;
}

export interface DockedTimelessCameraResult {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Computes a camera state that frames either the socket's Very Large Timeless radius or a specific
 * notable node in the exact center of the visible open canvas to the right of a docked left drawer.
 */
export function computeDockedTimelessCamera(params: {
  targetX: number;
  targetY: number;
  viewportWidth: number;
  viewportHeight: number;
  drawerWidthPx: number;
  mode: 'socket_radius' | 'node_focus';
  worldRadiusPx: number;
  isOfficialFull: boolean;
}): DockedTimelessCameraResult {
  const {
    targetX,
    targetY,
    viewportWidth,
    viewportHeight,
    drawerWidthPx,
    mode,
    worldRadiusPx,
    isOfficialFull,
  } = params;
  const safeDrawer = Math.max(0, Math.min(drawerWidthPx, Math.max(0, viewportWidth - 120)));
  const openW = Math.max(120, viewportWidth - safeDrawer - 28);
  const openH = Math.max(200, viewportHeight - 88);
  const minZoom = isOfficialFull ? 0.04 : 0.25;
  const maxZoom = isOfficialFull ? 0.34 : 1.4;
  const radius = Math.max(100, worldRadiusPx);
  const fitZoom = Math.min(maxZoom, Math.max(minZoom, Math.min(openW, openH) / (radius * 2.18)));
  const zoom = mode === 'node_focus'
    ? Math.min(isOfficialFull ? 0.36 : 1.5, Math.max(fitZoom * 1.45, isOfficialFull ? 0.24 : 1.05))
    : fitZoom;
  // Screen X projection is `viewportW / 2 + camera.x + worldX * zoom`; shifting by +safeDrawer / 2
  // places the world point at `safeDrawer + (viewportW - safeDrawer) / 2` (open canvas center).
  return {
    x: safeDrawer / 2 - targetX * zoom,
    y: -targetY * zoom,
    zoom,
  };
}

/**
 * Creates a lightweight, non-mutating virtual Build with the candidate Timeless Jewel temporarily
 * socketed for live Canvas icon/tooltip rendering without modifying the user's actual build.
 */
export function buildPoe2TimelessPreviewBuild(
  build: Build,
  preview: Poe2TimelessCanvasPreview | null,
  tree: PassiveTreeData,
  dataset?: TimelessJewelDataset | null,
): { previewBuild: Build; previewItem: Item } | null {
  if (build.game !== 'poe2' || !preview?.previewSeed) return null;
  const socketNode = tree.nodes[preview.socketNodeId];
  if (!socketNode || socketNode.kind !== 'jewel' || socketNode.ascendancyId) return null;

  const { seed, conqueror, desecratedOverrideNames, desecratedPassiveGrants } = preview.previewSeed;
  const previewItemId = `__poe2-timeless-canvas-preview-${preview.socketNodeId}-${seed}`;
  let previewItem: Item;
  try {
    previewItem = createPoe2TimelessJewelItem({
      jewelKey: preview.jewelKey,
      seed,
      conqueror,
      desecratedOverrideNames,
      desecratedPassiveGrants,
      id: previewItemId,
      dataset,
    });
  } catch {
    return null;
  }

  const ignoreLimits = Boolean(build.config?.rawInputs?.ignoreJewelLimits);
  const nextSocketed: Record<number, string> = { ...(build.tree.socketedJewels ?? {}) };
  if (!ignoreLimits) {
    // Remove competing Historic jewels from the virtual preview build so the previewed socket always resolves.
    const existingEntries = Object.entries(nextSocketed)
      .map(([id, itemId]) => ({ nodeId: Number(id), jewel: build.items[itemId] }))
      .filter((entry): entry is { nodeId: number; jewel: Item } =>
        Number.isFinite(entry.nodeId) && entry.nodeId !== preview.socketNodeId && Boolean(entry.jewel));
    for (const entry of existingEntries) {
      if (parseTimelessJewel(entry.jewel, 'poe2')) {
        delete nextSocketed[entry.nodeId];
      }
    }
  }
  nextSocketed[preview.socketNodeId] = previewItemId;

  const nextAllocated = build.tree.allocatedNodeIds.includes(preview.socketNodeId)
    ? build.tree.allocatedNodeIds
    : [...build.tree.allocatedNodeIds, preview.socketNodeId];

  const previewBuild: Build = {
    ...build,
    items: {
      ...build.items,
      [previewItemId]: previewItem,
    },
    tree: {
      ...build.tree,
      allocatedNodeIds: nextAllocated,
      socketedJewels: nextSocketed,
    },
  };

  // Sanity check that the preview jewel survives historic limit filtering in the virtual build.
  const active = filterActiveHistoricJewels(
    Object.entries(nextSocketed)
      .map(([id, itemId]) => ({ nodeId: Number(id), jewel: previewBuild.items[itemId] }))
      .filter((entry): entry is { nodeId: number; jewel: Item } => Number.isFinite(entry.nodeId) && Boolean(entry.jewel)),
    'poe2',
    ignoreLimits,
  );
  if (!active.some(entry => entry.nodeId === preview.socketNodeId)) return null;

  return { previewBuild, previewItem };
}

/**
 * Returns the world-space Very Large radius spec used to draw the Finder's active socket radius
 * circle on the Passive Tree Canvas (even before any jewel is actually equipped in that socket).
 */
export function resolvePoe2TimelessPreviewRing(
  tree: PassiveTreeData,
  preview: Poe2TimelessCanvasPreview | null,
): {
  nodeId: number;
  radius: number;
  color: string;
  fill: string;
  timelessTheme: 'abyss' | 'kalguur';
  label: string;
  socket: PassiveTreeData['nodes'][number];
} | null {
  if (!preview || tree.game !== 'poe2') return null;
  const socket = tree.nodes[preview.socketNodeId];
  if (!socket || socket.kind !== 'jewel') return null;
  const isUndying = preview.jewelKey === 'undyingHate';
  return {
    nodeId: preview.socketNodeId,
    socket,
    radius: getJewelRadiusPx('Very Large', 'poe2', tree.version),
    color: isUndying ? '#a3e635' : '#38bdf8',
    fill: isUndying ? 'rgba(132, 204, 22, 0.08)' : 'rgba(56, 189, 248, 0.08)',
    timelessTheme: isUndying ? 'abyss' : 'kalguur',
    label: 'Very Large',
  };
}
