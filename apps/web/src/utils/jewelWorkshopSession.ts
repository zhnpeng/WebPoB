import type { Item } from '@webpob/core';

/**
 * Session-scoped in-memory draft store for PoE 2 Jewel Workshop and PoE 1 Timeless / Endgame
 * Jewel Builders (Issue #68).
 *
 * Priority order when opening a jewel workshop/builder at `socketNodeId`:
 * 1. If `build.tree.socketedJewels[socketNodeId]` holds a currently equipped jewel of a supported
 *    type, always hydrate from that live equipped jewel first.
 * 2. Otherwise (empty socket), fall back to the per-socket session draft (`socketNodeId`), or the
 *    last-edited session draft for that modal so players can re-open and tweak parameters seamlessly.
 */
export interface Poe2WorkshopSessionDraft {
  /** Snapshot of the last previewed/crafted PoE 2 workshop `Item` (parsed back via `hydratePoe2WorkshopStateFromItem`). */
  item: Item;
  updatedAt: number;
}

export interface Poe1TimelessSessionDraft {
  jewelKey: string;
  conqueror: string;
  exactSeed: string;
  devotionVariant1: number;
  devotionVariant2: number;
  requiredAscendancy: string;
  desired: Array<{ modId: number; weight: number; minCount: number }>;
  minimum: number;
  updatedAt: number;
}

export interface Poe1EndgameSessionDraft {
  activeTab: 'watchers' | 'forbidden';
  selectedModIds: string[];
  selectedNotableId: number | null;
  updatedAt: number;
}

const poe2BySocket = new Map<number, Poe2WorkshopSessionDraft>();
let lastPoe2Draft: Poe2WorkshopSessionDraft | null = null;
let poe2DraftBuildId: string | undefined;

const poe1TimelessBySocket = new Map<number, Poe1TimelessSessionDraft>();
let lastPoe1TimelessDraft: Poe1TimelessSessionDraft | null = null;
let poe1TimelessDraftBuildId: string | undefined;

const poe1EndgameBySocket = new Map<number, Poe1EndgameSessionDraft>();
let lastPoe1EndgameDraft: Poe1EndgameSessionDraft | null = null;
let poe1EndgameDraftBuildId: string | undefined;

export function savePoe2WorkshopSessionDraft(socketNodeId: number | undefined, item: Item, buildId?: string): void {
  if (buildId !== undefined && poe2DraftBuildId !== undefined && poe2DraftBuildId !== buildId) {
    poe2BySocket.clear();
    lastPoe2Draft = null;
  }
  if (buildId !== undefined) poe2DraftBuildId = buildId;
  const entry: Poe2WorkshopSessionDraft = { item: structuredClone(item), updatedAt: Date.now() };
  if (typeof socketNodeId === 'number' && socketNodeId > 0) {
    poe2BySocket.set(socketNodeId, entry);
  }
  lastPoe2Draft = entry;
}

export function getPoe2WorkshopSessionDraft(socketNodeId?: number, buildId?: string): Poe2WorkshopSessionDraft | null {
  if (buildId !== undefined && poe2DraftBuildId !== undefined && poe2DraftBuildId !== buildId) {
    return null;
  }
  if (typeof socketNodeId === 'number' && socketNodeId > 0) {
    const exact = poe2BySocket.get(socketNodeId);
    if (exact) return { item: structuredClone(exact.item), updatedAt: exact.updatedAt };
  }
  return lastPoe2Draft ? { item: structuredClone(lastPoe2Draft.item), updatedAt: lastPoe2Draft.updatedAt } : null;
}

export function savePoe1TimelessSessionDraft(
  socketNodeId: number | undefined,
  draft: Omit<Poe1TimelessSessionDraft, 'updatedAt'>,
  buildId?: string,
): void {
  if (buildId !== undefined && poe1TimelessDraftBuildId !== undefined && poe1TimelessDraftBuildId !== buildId) {
    poe1TimelessBySocket.clear();
    lastPoe1TimelessDraft = null;
  }
  if (buildId !== undefined) poe1TimelessDraftBuildId = buildId;
  const entry: Poe1TimelessSessionDraft = { ...structuredClone(draft), updatedAt: Date.now() };
  if (typeof socketNodeId === 'number' && socketNodeId > 0) {
    poe1TimelessBySocket.set(socketNodeId, entry);
  }
  lastPoe1TimelessDraft = entry;
}

export function getPoe1TimelessSessionDraft(socketNodeId?: number, buildId?: string): Poe1TimelessSessionDraft | null {
  if (buildId !== undefined && poe1TimelessDraftBuildId !== undefined && poe1TimelessDraftBuildId !== buildId) {
    return null;
  }
  if (typeof socketNodeId === 'number' && socketNodeId > 0) {
    const exact = poe1TimelessBySocket.get(socketNodeId);
    if (exact) return structuredClone(exact);
  }
  return lastPoe1TimelessDraft ? structuredClone(lastPoe1TimelessDraft) : null;
}

export function savePoe1EndgameSessionDraft(
  socketNodeId: number | undefined,
  draft: Omit<Poe1EndgameSessionDraft, 'updatedAt'>,
  buildId?: string,
): void {
  if (buildId !== undefined && poe1EndgameDraftBuildId !== undefined && poe1EndgameDraftBuildId !== buildId) {
    poe1EndgameBySocket.clear();
    lastPoe1EndgameDraft = null;
  }
  if (buildId !== undefined) poe1EndgameDraftBuildId = buildId;
  const entry: Poe1EndgameSessionDraft = { ...structuredClone(draft), updatedAt: Date.now() };
  if (typeof socketNodeId === 'number' && socketNodeId > 0) {
    poe1EndgameBySocket.set(socketNodeId, entry);
  }
  lastPoe1EndgameDraft = entry;
}

export function getPoe1EndgameSessionDraft(socketNodeId?: number, buildId?: string): Poe1EndgameSessionDraft | null {
  if (buildId !== undefined && poe1EndgameDraftBuildId !== undefined && poe1EndgameDraftBuildId !== buildId) {
    return null;
  }
  if (typeof socketNodeId === 'number' && socketNodeId > 0) {
    const exact = poe1EndgameBySocket.get(socketNodeId);
    if (exact) return structuredClone(exact);
  }
  return lastPoe1EndgameDraft ? structuredClone(lastPoe1EndgameDraft) : null;
}

export function clearJewelWorkshopSession(): void {
  poe2BySocket.clear();
  lastPoe2Draft = null;
  poe2DraftBuildId = undefined;
  poe1TimelessBySocket.clear();
  lastPoe1TimelessDraft = null;
  poe1TimelessDraftBuildId = undefined;
  poe1EndgameBySocket.clear();
  lastPoe1EndgameDraft = null;
  poe1EndgameDraftBuildId = undefined;
}
