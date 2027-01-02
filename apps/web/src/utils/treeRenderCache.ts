import type { GameId, PassiveNode, WeaponSetId } from '@webpob/core';
import { getPoe2WeaponSetTokens } from './poe2/weaponSetPalette';

type VisibleCoord = Pick<PassiveNode, 'x' | 'y' | 'ascendancyId'> & { ascendancyName?: string };

export function computeDuplicateVisibleCoordMetrics(
  visibleNodes: readonly VisibleCoord[],
  ascCenter?: { x: number; y: number } | null,
): { duplicateVisibleCoordCount: number; ascMaxProjectedRadius: number } {
  const seen = new Set<string>();
  let duplicateVisibleCoordCount = 0;
  let ascMaxProjectedRadius = 0;
  const cx = ascCenter?.x ?? 0;
  const cy = ascCenter?.y ?? 0;
  for (const node of visibleNodes) {
    if (node.x > -90000 && node.y > -90000) {
      const key = `${Math.round(node.x * 10)}:${Math.round(node.y * 10)}`;
      if (seen.has(key)) duplicateVisibleCoordCount++;
      else seen.add(key);
    }
    if (node.ascendancyId || node.ascendancyName) {
      ascMaxProjectedRadius = Math.max(ascMaxProjectedRadius, Math.hypot(node.x - cx, node.y - cy));
    }
  }
  return { duplicateVisibleCoordCount, ascMaxProjectedRadius: Math.round(ascMaxProjectedRadius) };
}

export function isPoe2AnyAttributeNode(node: Pick<PassiveNode, 'kind' | 'stats'>, game: GameId): boolean {
  return game === 'poe2' && node.kind === 'small' &&
    node.stats.some(stat => /^\+\d+\s+to\s+any\s+Attribute$/i.test(stat.trim()));
}

export function precomputePoe2AnyAttributeNodeIds(
  nodes: Iterable<Pick<PassiveNode, 'id' | 'kind' | 'stats'>>,
  game: GameId,
): ReadonlySet<number> {
  const ids = new Set<number>();
  if (game === 'poe2') {
    for (const node of nodes) {
      if (isPoe2AnyAttributeNode(node, game)) ids.add(node.id);
    }
  }
  return ids;
}

export interface TreeRenderEdge {
  a: PassiveNode;
  b: PassiveNode;
  arc: {
    cx: number;
    cy: number;
    radius: number;
    startAngle: number;
    endAngle: number;
    anticlockwise: boolean;
  } | null;
  isAscEdge: boolean;
}

interface EdgePath {
  path: Path2D | null;
  edgeIndices: number[];
}

export interface TreeEdgeChunk extends EdgePath {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface TreeEdgeBatch extends EdgePath {
  strokeStyle: string;
  glowColor?: string;
  lineWidthWorldScale?: number;
  /** Screen pixels. Multiply by inverse zoom at draw time. */
  dashPattern?: readonly number[];
}

export interface TreeEdgeBatches {
  inactiveMainChunks: TreeEdgeChunk[];
  inactiveAsc: TreeEdgeBatch;
  inactiveThemedBatches: TreeEdgeBatch[];
  activeBatches: TreeEdgeBatch[];
}

function createEdgePath(): EdgePath {
  return { path: typeof Path2D === 'undefined' ? null : new Path2D(), edgeIndices: [] };
}

function appendEdge(batch: EdgePath, { a, b, arc }: TreeRenderEdge, index: number): void {
  batch.edgeIndices.push(index);
  const path = batch.path;
  if (!path) return;
  path.moveTo(a.x, a.y);
  if (arc) path.arc(arc.cx, arc.cy, arc.radius, arc.startAngle, arc.endAngle, arc.anticlockwise);
  else path.lineTo(b.x, b.y);
}

const GRID_SIZE = 4;

/** Assign each edge once by midpoint. Cull against actual geometry, including orbit bulges beyond the cell. */
function chunkInactiveEdges(edges: readonly TreeRenderEdge[], indices: number[]): TreeEdgeChunk[] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const index of indices) {
    const { a, b } = edges[index]!;
    minX = Math.min(minX, a.x, b.x);
    minY = Math.min(minY, a.y, b.y);
    maxX = Math.max(maxX, a.x, b.x);
    maxY = Math.max(maxY, a.y, b.y);
  }
  const cellWidth = (maxX - minX) / GRID_SIZE || 1;
  const cellHeight = (maxY - minY) / GRID_SIZE || 1;
  const chunks = new Map<number, TreeEdgeChunk>();
  for (const index of indices) {
    const edge = edges[index]!;
    const { a, b, arc } = edge;
    const col = Math.min(GRID_SIZE - 1, Math.floor(((a.x + b.x) / 2 - minX) / cellWidth));
    const row = Math.min(GRID_SIZE - 1, Math.floor(((a.y + b.y) / 2 - minY) / cellHeight));
    const key = row * GRID_SIZE + col;
    let chunk = chunks.get(key);
    if (!chunk) {
      chunk = { ...createEdgePath(), minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      chunks.set(key, chunk);
    }
    chunk.minX = Math.min(chunk.minX, a.x, b.x, arc ? arc.cx - arc.radius : Infinity);
    chunk.minY = Math.min(chunk.minY, a.y, b.y, arc ? arc.cy - arc.radius : Infinity);
    chunk.maxX = Math.max(chunk.maxX, a.x, b.x, arc ? arc.cx + arc.radius : -Infinity);
    chunk.maxY = Math.max(chunk.maxY, a.y, b.y, arc ? arc.cy + arc.radius : -Infinity);
    appendEdge(chunk, edge, index);
  }
  return [...chunks.values()];
}

export interface TimelessNodeEdgeOwner {
  ownerSocketId: number;
  theme: 'abyss' | 'kalguur';
}

/** Camera-independent geometry. Draw preview paths separately so hover never invalidates the batches. */
export function buildTreeEdgeBatches({
  edges, allocatedSet, set1Set, set2Set, set3Set, activeWeaponSet, isPoe2, timelessOwnerByNode,
}: {
  edges: readonly TreeRenderEdge[];
  /** Shared allocations and active root anchors, excluding weapon-set-only nodes. */
  allocatedSet: ReadonlySet<number>;
  set1Set: ReadonlySet<number>;
  set2Set: ReadonlySet<number>;
  set3Set: ReadonlySet<number>;
  activeWeaponSet: WeaponSetId;
  isPoe2: boolean;
  /** Optional PoE 2 Timeless radius ownership map covering socket & every owned node in radius. */
  timelessOwnerByNode?: ReadonlyMap<number, TimelessNodeEdgeOwner>;
}): TreeEdgeBatches {
  const inactiveMain: number[] = [];
  const inactiveAsc = { ...createEdgePath(), strokeStyle: 'rgba(128, 114, 88, 0.38)' };
  const inactiveAbyss = { ...createEdgePath(), strokeStyle: 'rgba(34, 197, 94, 0.44)' };
  const inactiveKalguur = { ...createEdgePath(), strokeStyle: 'rgba(56, 189, 248, 0.36)' };
  const shared = { ...createEdgePath(), strokeStyle: '#e8bc72' };
  const sharedAbyss = { ...createEdgePath(), strokeStyle: '#bef264', glowColor: '#84cc16' };
  const sharedKalguur = { ...createEdgePath(), strokeStyle: '#7dd3fc', glowColor: '#38bdf8' };
  const asc = { ...createEdgePath(), strokeStyle: '#fbbf24' };
  const weaponSets = [set1Set, set2Set, set3Set];
  const weaponBatches = new Map<string, TreeEdgeBatch>();

  for (const [index, edge] of edges.entries()) {
    const { a, b, isAscEdge } = edge;
    if (a.kind === 'start' && b.kind === 'start') continue;
    const ownerA = isPoe2 && !isAscEdge ? timelessOwnerByNode?.get(a.id) : undefined;
    const ownerB = isPoe2 && !isAscEdge ? timelessOwnerByNode?.get(b.id) : undefined;
    const edgeTheme = ownerA && ownerB && ownerA.ownerSocketId === ownerB.ownerSocketId
      ? ownerA.theme
      : undefined;
    const sharedA = allocatedSet.has(a.id);
    const sharedB = allocatedSet.has(b.id);
    if (sharedA && sharedB) {
      if (isAscEdge) appendEdge(asc, edge, index);
      else if (edgeTheme === 'abyss') appendEdge(sharedAbyss, edge, index);
      else if (edgeTheme === 'kalguur') appendEdge(sharedKalguur, edge, index);
      else appendEdge(shared, edge, index);
      continue;
    }
    // At least one endpoint is unshared. Prefer the active weapon set when an imported node belongs to multiple sets.
    const matchesWeaponSet = (ids: ReadonlySet<number>) =>
      (sharedA || ids.has(a.id)) && (sharedB || ids.has(b.id));
    const activeWeaponIds = weaponSets[activeWeaponSet - 1];
    const set = !isPoe2
      ? 0
      : activeWeaponIds && matchesWeaponSet(activeWeaponIds)
        ? activeWeaponSet
        : weaponSets.findIndex(matchesWeaponSet) + 1;
    if (set) {
      const isActiveSet = set === activeWeaponSet;
      const batchKey = isActiveSet ? `${set}:${edgeTheme ?? 'plain'}` : `${set}:inactive`;
      let batch = weaponBatches.get(batchKey);
      if (!batch) {
        const colors = getPoe2WeaponSetTokens(set as WeaponSetId);
        const glowColor = isActiveSet && edgeTheme
          ? (edgeTheme === 'abyss' ? '#84cc16' : '#38bdf8')
          : undefined;
        batch = isActiveSet
          ? { ...createEdgePath(), strokeStyle: colors.stroke, ...(glowColor ? { glowColor } : {}) }
          : { ...createEdgePath(), strokeStyle: colors.inactiveEdge, dashPattern: [7, 5] };
        weaponBatches.set(batchKey, batch);
      }
      appendEdge(batch, edge, index);
    } else if (isAscEdge) {
      appendEdge(inactiveAsc, edge, index);
    } else if (edgeTheme === 'abyss') {
      appendEdge(inactiveAbyss, edge, index);
    } else if (edgeTheme === 'kalguur') {
      appendEdge(inactiveKalguur, edge, index);
    } else {
      inactiveMain.push(index);
    }
  }
  return {
    inactiveMainChunks: chunkInactiveEdges(edges, inactiveMain),
    inactiveAsc,
    inactiveThemedBatches: [inactiveAbyss, inactiveKalguur].filter(batch => batch.edgeIndices.length > 0),
    activeBatches: [shared, sharedAbyss, sharedKalguur, asc, ...weaponBatches.values()].filter(batch => batch.edgeIndices.length > 0),
  };
}
