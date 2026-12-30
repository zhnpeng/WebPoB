import {
  getCleanItemModLines,
  isVariantActiveForItem,
  type Item,
  type Poe2TimelessDesecratedOverride,
  type Poe2TimelessPoolEntry,
  type Poe2TimelessSocketMeta,
  type Poe2TimelessTreeSolverData,
  type TimelessJewelDataset,
} from '@webpob/core';
import { getTimelessJewelData } from '@webpob/data';
import { normalizeStatLineToPoe2En, toSimplifiedZh } from '@webpob/i18n';

export type Poe2TimelessJewelType = 'Heroic Tragedy' | 'Undying Hate';
export type Poe2TimelessAlternateTreeVersion = 6 | 7;

export interface Poe2SolvedTimelessNotable {
  nodeId: number;
  id: string;
  nameEn: string;
  nameZh?: string;
  nameZhTw?: string;
  stats: string[];
  statsZh?: string[];
  statsZhTw?: string[];
  source: 'conquered' | 'desecrated_override';
  /** Desecrated override passive hash when `source === 'desecrated_override'`. */
  overrideHash?: number;
  /** 1-based modifier slot index (1 or 2) when `source === 'desecrated_override'`. */
  overrideSlot?: 1 | 2;
}

export interface Poe2SolvedTimelessSocketResult {
  treeVersion: string;
  jewelType: Poe2TimelessJewelType;
  version: Poe2TimelessAlternateTreeVersion;
  seed: number;
  socketNodeId: number;
  slotIndex: number;
  breakValue: number;
  /** Conquered notables keyed by original PassiveSkillGraphId, covering every conquerable notable in exact radius. */
  notables: Map<number, Poe2SolvedTimelessNotable>;
  /** Exact ordered candidate notable IDs inside this socket's Very Large radius. */
  candidateNodeIds: readonly number[];
  /** Applied Undying Hate desecrated overrides in modifier order (at most 2). */
  desecratedOverrides: Array<{
    slot: 1 | 2;
    targetNodeId: number;
    override: Poe2TimelessDesecratedOverride;
  }>;
}

const UINT32_RANGE = 0x1_0000_0000;
const MAT1 = 0x8f7011ee;
const MAT2 = 0xfc78ff1f;
const TMAT = 0x3793fdff;

export const POE2_TIMELESS_SEED_BOUNDS: Record<Poe2TimelessJewelType, { version: Poe2TimelessAlternateTreeVersion; min: number; max: number }> = {
  'Heroic Tragedy': { version: 6, min: 100, max: 8000 },
  'Undying Hate': { version: 7, min: 79, max: 30977 },
};

function mix32(x: number, mult: number): number {
  return Math.imul((x ^ (x >>> 27)) >>> 0, mult) >>> 0;
}

/**
 * Clean pure-TypeScript implementation of PoE 2's TinyMT32 variant:
 * - `init_by_array` seeding without period certification
 * - 8 warmup state transitions
 * - rejection-sampled uniform integer draw `roll(n)` over `[0, n)`
 */
export class Poe2TinyMt32 {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(keys: readonly number[]) {
    const s = [0, MAT1, MAT2, TMAT];
    const count = keys.length;
    const initRounds = Math.max(count + 1, 8);

    let r = mix32((s[0]! ^ s[1]! ^ s[3]!) >>> 0, 1664525);
    s[1] = (s[1]! + r) >>> 0;
    r = (r + count) >>> 0;
    s[2] = (s[2]! + r) >>> 0;
    s[0] = r;

    let i = 1;
    for (let j = 0; j < initRounds - 1; j++) {
      const i1 = (i + 1) & 3;
      const i2 = (i + 2) & 3;
      const i3 = (i + 3) & 3;
      r = mix32((s[i]! ^ s[i1]! ^ s[i3]!) >>> 0, 1664525);
      s[i1] = (s[i1]! + r) >>> 0;
      r = (r + (j < count ? (keys[j]! >>> 0) : 0) + i) >>> 0;
      s[i2] = (s[i2]! + r) >>> 0;
      s[i] = r;
      i = i1;
    }

    for (let k = 0; k < 4; k++) {
      const i1 = (i + 1) & 3;
      const i2 = (i + 2) & 3;
      const i3 = (i + 3) & 3;
      r = mix32((s[i]! + s[i1]! + s[i3]!) >>> 0, 1566083941);
      s[i1] = (s[i1]! ^ r) >>> 0;
      r = (r - i) >>> 0;
      s[i2] = (s[i2]! ^ r) >>> 0;
      s[i] = r;
      i = i1;
    }

    this.s0 = s[0]!;
    this.s1 = s[1]!;
    this.s2 = s[2]!;
    this.s3 = s[3]!;

    for (let w = 0; w < 8; w++) {
      this.advance();
    }
  }

  private advance(): void {
    const a = (this.s3 ^ (this.s3 << 1)) >>> 0;
    let b = ((this.s0 & 0x7fffffff) ^ this.s1 ^ this.s2) >>> 0;
    b = (b ^ (b >>> 1) ^ a) >>> 0;
    const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;

    this.s0 = this.s1;
    this.s1 = (this.s2 ^ (MAT1 & oddMask)) >>> 0;
    this.s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
    this.s3 = b;
  }

  nextUint32(): number {
    this.advance();
    const b = (this.s0 + (this.s2 >>> 8)) >>> 0;
    return (this.s3 ^ b ^ ((b & 1) !== 0 ? TMAT : 0)) >>> 0;
  }

  roll(n: number): number {
    if (n <= 1) return 0;
    const limit = UINT32_RANGE - (UINT32_RANGE % n);
    let value = this.nextUint32();
    while (value >= limit) {
      value = this.nextUint32();
    }
    return value % n;
  }
}

export function normalizePoe2SolverTreeVersion(version?: string): string {
  return String(version ?? '').trim().toLowerCase().replace(/^v/, '').replace(/[.-]/g, '_');
}

export function getPoe2TimelessTreeSolverData(
  treeVersion: string | undefined,
  dataset: TimelessJewelDataset | null | undefined = getTimelessJewelData('poe2'),
): Poe2TimelessTreeSolverData | null {
  const key = normalizePoe2SolverTreeVersion(treeVersion);
  const byTree = dataset?.poe2SolverByTree;
  if (!key || !byTree || !Object.prototype.hasOwnProperty.call(byTree, key)) return null;
  return byTree[key] ?? null;
}

/**
 * Step 1: Compute the signed 16-bit hidden break value in `[-32768, 32767]`
 * for a PoE 2 Timeless Jewel seed placed in `slotIndex` (0-based row in `PassiveJewelSlots`).
 */
export function computePoe2TimelessBreakValue(
  seed: number,
  version: Poe2TimelessAlternateTreeVersion,
  slotIndex: number,
): number {
  const rng = new Poe2TinyMt32([seed, version, 1, slotIndex, 0]);
  return rng.roll(65536) - 32768;
}

/**
 * Step 2: Weighted reservoir roll for one conquered notable in radius.
 */
export function rollPoe2ConqueredNotablePoolIndex(
  notableNodeId: number,
  breakValue: number,
  pool: readonly Poe2TimelessPoolEntry[],
): number {
  const rng = new Poe2TinyMt32([notableNodeId, breakValue & 0xffff, 12345]);
  rng.roll(101);
  let pick = 0;
  let total = 0;
  for (let idx = 0; idx < pool.length; idx++) {
    const weight = pool[idx]!.weight;
    if (weight <= 0) continue;
    total += weight;
    if (rng.roll(total) < weight) {
      pick = idx;
    }
  }
  return pick;
}

/**
 * Step 3: Resolve the 1 or 2 target notable node IDs replaced by Undying Hate desecrated
 * `"One Conquered Notable Passive Skill becomes X"` modifiers.
 */
export function resolvePoe2DesecratedOverrideNodeIds(
  socketNodeId: number,
  socketMeta: Poe2TimelessSocketMeta,
  breakValue: number,
  overrideHashes: readonly number[],
): number[] {
  const candidates = socketMeta.candidates;
  const n = candidates.length;
  if (n === 0 || overrideHashes.length === 0) return [];

  const firstHash = overrideHashes[0]!;
  const key3 = (candidates[0]! & 1) === 1 ? candidates[n - 1]! : socketNodeId;
  const acc1 = (firstHash + socketMeta.hashBase) >>> 0;
  const firstIdx = new Poe2TinyMt32([acc1, breakValue & 0xffff, key3]).roll(n);
  const placed = [candidates[firstIdx]!];

  if (overrideHashes.length > 1 && n >= 2) {
    const secondHash = overrideHashes[1]!;
    const offset = n === 2 ? 1 : (((secondHash + acc1) >>> 0) % (n - 2)) + 1;
    placed.push(candidates[(firstIdx + offset) % n]!);
  }
  return placed;
}

/**
 * Resolve active item variant numbers once from structured fields (`selectedVariant`, `variant`,
 * `variantAlts`, legacy `variantAlt`) and raw-text PoB variant headers (`Selected Variant`,
 * `Selected Alt Variant`).
 */
export function resolveActiveItemVariants(item: Item & { variantAlt?: number }): number[] | undefined {
  const rawLines = (item.rawText ?? '').split(/\r?\n/).map(line => line.trim());
  let rawSelected: number | undefined;
  const rawAlts: number[] = [];
  for (const line of rawLines) {
    const mSel = line.match(/^Selected Variant\s*[:：]\s*(\d+)$/i);
    if (mSel) {
      rawSelected = Number(mSel[1]);
      continue;
    }
    const mAlt = line.match(/^Selected Alt Variant\s*(?:Two|Three|Four|Five|[2-5])?\s*[:：]\s*(\d+)$/i);
    if (mAlt && Number(mAlt[1]) > 0) {
      rawAlts.push(Number(mAlt[1]));
    }
  }
  const primary = item.variant ?? item.selectedVariant ?? rawSelected;
  const alts = item.variantAlts?.length
    ? item.variantAlts
    : [
        ...(item.variantAlt === undefined ? [] : [item.variantAlt]),
        ...rawAlts,
      ];
  const active: number[] = [];
  if (typeof primary === 'number' && Number.isFinite(primary)) active.push(primary);
  for (const v of alts) {
    if (typeof v === 'number' && Number.isFinite(v) && !active.includes(v)) active.push(v);
  }
  return active.length > 0 ? active : undefined;
}

/**
 * Read active physical lines (before `{...}` tag stripping) from structured modifiers,
 * falling back to `rawText` only for raw-only imports.
 */
export function extractActiveItemRawLines(item: Item & { variantAlt?: number }): string[] {
  const activeVariants = resolveActiveItemVariants(item);
  const hasStructuredLines = item.implicits.length > 0 || item.explicits.length > 0;
  const sourceEntries = hasStructuredLines ? [...item.implicits, ...item.explicits] : [item.rawText ?? ''];
  const out: string[] = [];
  for (const entry of sourceEntries) {
    if (typeof entry !== 'string') continue;
    for (const line of entry.split(/\r?\n/)) {
      if (!isVariantActiveForItem(line, activeVariants)) continue;
      if (line.trim()) out.push(line);
    }
  }
  return out;
}

/**
 * Read active physical lines (with `{...}` tags stripped) from the structured modifiers,
 * falling back to raw-only imports.
 */
export function extractActiveItemLines(item: Item & { variantAlt?: number }): string[] {
  const activeVariants = resolveActiveItemVariants(item);
  const hasStructuredLines = item.implicits.length > 0 || item.explicits.length > 0;
  return getCleanItemModLines({
    implicits: item.implicits,
    explicits: hasStructuredLines ? item.explicits : [item.rawText ?? ''],
    variant: activeVariants?.[0],
    variantAlts: activeVariants && activeVariants.length > 1 ? activeVariants.slice(1) : undefined,
  });
}

/**
 * Extract up to 2 `"One Conquered Notable Passive Skill becomes X"` override names (canonical EN
 * or localized) in modifier order from a PoE 2 Undying Hate jewel item.
 */
export function extractPoe2DesecratedOverrideNames(jewel: Item): string[] {
  const names: string[] = [];
  for (const line of extractActiveItemLines(jewel)) {
    const normalized = normalizeStatLineToPoe2En(line, { target: 'import' });
    for (const part of normalized.split(/\r?\n/)) {
      const m = part.trim().match(/^One Conquered Notable Passive Skill becomes (.+)$/i);
      if (m?.[1]) {
        names.push(m[1].trim());
        if (names.length >= 2) return names;
      }
    }
  }
  return names;
}

interface LegionPassiveRow {
  id: string;
  dn: string;
  dnZh?: string;
  dnZhTw?: string;
  sd: string[];
}

interface IndexedDatasetCache {
  dataset: TimelessJewelDataset;
  legionById: Map<string, LegionPassiveRow>;
}

let cachedDatasetIndex: IndexedDatasetCache | null = null;

function getLegionById(dataset: TimelessJewelDataset): Map<string, LegionPassiveRow> {
  if (cachedDatasetIndex?.dataset === dataset) return cachedDatasetIndex.legionById;
  const map = new Map<string, LegionPassiveRow>();
  const raw = dataset.legionPassives as Record<string, LegionPassiveRow> | undefined;
  if (raw && typeof raw === 'object') {
    for (const row of Object.values(raw)) {
      if (row && typeof row.id === 'string') {
        map.set(row.id, row);
      }
    }
  }
  cachedDatasetIndex = { dataset, legionById: map };
  return map;
}

function matchDesecratedOverride(
  name: string,
  overrides: readonly Poe2TimelessDesecratedOverride[],
): Poe2TimelessDesecratedOverride | undefined {
  const nameKey = (value: string) => toSimplifiedZh(value.trim().toLowerCase());
  const needle = nameKey(name);
  if (!needle) return undefined;
  return overrides.find(entry => [entry.dn, entry.dnZh, entry.dnZhTw, entry.id].some(value => nameKey(value) === needle));
}

/**
 * Solve every conquered notable (and Undying Hate desecrated notable override placement) for a
 * PoE 2 Timeless Jewel in `socketNodeId` on `treeVersion`.
 *
 * Returns `null` when solver metadata is unavailable for `treeVersion` (e.g. historical `0_x`
 * trees), `socketNodeId` is not a conquerable socket, or `seed` is outside the jewel's bounds.
 */
export function solvePoe2TimelessSocket(params: {
  jewelType: Poe2TimelessJewelType;
  seed: number;
  socketNodeId: number;
  treeVersion?: string;
  jewel?: Item;
  desecratedOverrideNames?: readonly string[];
  dataset?: TimelessJewelDataset | null;
}): Poe2SolvedTimelessSocketResult | null {
  const bounds = POE2_TIMELESS_SEED_BOUNDS[params.jewelType];
  if (!bounds || !Number.isInteger(params.seed) || params.seed < bounds.min || params.seed > bounds.max) {
    return null;
  }
  const dataset = params.dataset !== undefined ? params.dataset : getTimelessJewelData('poe2');
  const treeKey = normalizePoe2SolverTreeVersion(params.treeVersion);
  const solverData = getPoe2TimelessTreeSolverData(treeKey, dataset);
  if (!dataset || !solverData) return null;

  const socketKey = String(params.socketNodeId);
  if (!Object.prototype.hasOwnProperty.call(solverData.sockets, socketKey)) return null;
  const socketMeta = solverData.sockets[socketKey];
  if (!socketMeta) return null;

  const poolKey = bounds.version === 6 ? '6' : '7';
  const pool = solverData.pools[poolKey];
  if (!pool?.length) return null;

  const legionById = getLegionById(dataset);
  const breakValue = computePoe2TimelessBreakValue(params.seed, bounds.version, socketMeta.slot);
  const notables = new Map<number, Poe2SolvedTimelessNotable>();

  for (const nodeId of socketMeta.candidates) {
    const pickIdx = rollPoe2ConqueredNotablePoolIndex(nodeId, breakValue, pool);
    const poolEntry = pool[pickIdx];
    const row = poolEntry ? legionById.get(poolEntry.id) : undefined;
    if (!poolEntry || !row) continue;
    notables.set(nodeId, {
      nodeId,
      id: row.id,
      nameEn: row.dn,
      ...(row.dnZh ? { nameZh: row.dnZh } : {}),
      ...(row.dnZhTw ? { nameZhTw: row.dnZhTw } : {}),
      stats: [...row.sd],
      source: 'conquered',
    });
  }

  const appliedOverrides: Poe2SolvedTimelessSocketResult['desecratedOverrides'] = [];
  if (params.jewelType === 'Undying Hate') {
    const rawOverrideNames = params.desecratedOverrideNames ?? (params.jewel ? extractPoe2DesecratedOverrideNames(params.jewel) : []);
    const matchedOverrides: Poe2TimelessDesecratedOverride[] = [];
    for (const rawName of rawOverrideNames) {
      const ov = matchDesecratedOverride(rawName, solverData.desecratedOverrides);
      if (ov) {
        matchedOverrides.push(ov);
        if (matchedOverrides.length >= 2) break;
      }
    }
    if (matchedOverrides.length > 0) {
      const targetNodeIds = resolvePoe2DesecratedOverrideNodeIds(
        params.socketNodeId,
        socketMeta,
        breakValue,
        matchedOverrides.map(ov => ov.hash),
      );
      for (let idx = 0; idx < targetNodeIds.length; idx++) {
        const targetNodeId = targetNodeIds[idx]!;
        const ov = matchedOverrides[idx]!;
        const slot = (idx + 1) as 1 | 2;
        appliedOverrides.push({ slot, targetNodeId, override: ov });
        notables.set(targetNodeId, {
          nodeId: targetNodeId,
          id: ov.id,
          nameEn: ov.dn,
          nameZh: ov.dnZh,
          nameZhTw: ov.dnZhTw,
          stats: [...ov.sd],
          statsZh: [...ov.sdZh],
          statsZhTw: [...ov.sdZhTw],
          source: 'desecrated_override',
          overrideHash: ov.hash,
          overrideSlot: slot,
        });
      }
    }
  }

  return {
    treeVersion: treeKey,
    jewelType: params.jewelType,
    version: bounds.version,
    seed: params.seed,
    socketNodeId: params.socketNodeId,
    slotIndex: socketMeta.slot,
    breakValue,
    notables,
    candidateNodeIds: socketMeta.candidates,
    desecratedOverrides: appliedOverrides,
  };
}
