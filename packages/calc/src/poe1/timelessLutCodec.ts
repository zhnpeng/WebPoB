/** Pure compact/static/R2 Timeless LUT indexing, binary decoding and stat formatting. */
import { resolveTimelessZorathPath } from '../timelessRuntimeHelpers.js';
import {
  type CompactTimelessJewelLutSection,
  type CompactTimelessLutPayload,
  type TimelessLutLookup,
  type TimelessLutNodeEntry,
} from '../timelessRuntimeTypes.js';
function decodeBase64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(cleaned, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === 'function') {
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  // Pure JS fallback
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(128);
  lookup.fill(255);
  for (let i = 0; i < alphabet.length; i++) {
    lookup[alphabet.charCodeAt(i)] = i;
  }
  const len = cleaned.length;
  const pad = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const out = new Uint8Array(((len * 3) >> 2) - pad);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = lookup[cleaned.charCodeAt(i)] ?? 0;
    const b = lookup[cleaned.charCodeAt(i + 1)] ?? 0;
    const c = i + 2 < len ? (lookup[cleaned.charCodeAt(i + 2)] ?? 0) : 0;
    const d = i + 3 < len ? (lookup[cleaned.charCodeAt(i + 3)] ?? 0) : 0;
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < out.length) out[p++] = (triple >> 16) & 0xff;
    if (p < out.length) out[p++] = (triple >> 8) & 0xff;
    if (p < out.length) out[p++] = triple & 0xff;
  }
  return out;
}

function defaultLutModeForJewel(jewelType: string): 'add' | 'replace' {
  const lower = jewelType.trim().toLowerCase();
  if (lower === 'glorious vanity' || lower === 'elegant hubris') {
    return 'replace';
  }
  return 'add';
}

/**
 * Creates an O(1) cached `TimelessLutLookup` from a compact base64 `Uint8Array` / `Uint16Array`
 * or numeric-array LUT payload (matching `poe1-timeless-jewels.json` contract).
 */
export function createCompactTimelessLutLookup(
  payload: CompactTimelessLutPayload,
): TimelessLutLookup {
  const normalizedSections = new Map<string, CompactTimelessJewelLutSection>();
  for (const [key, sec] of Object.entries(payload)) {
    if (sec) {
      normalizedSections.set(key.trim().toLowerCase(), sec);
    }
  }

  const decodedCache = new Map<string, Uint8Array>();

  return {
    lookupNode(jewelType, seed, nodeId): TimelessLutNodeEntry | null {
      const secKey = jewelType.trim().toLowerCase();
      const section = normalizedSections.get(secKey);
      if (!section) return null;

      const step = section.seedStep && section.seedStep > 0 ? section.seedStep : 1;
      if (seed < section.minSeed || seed > section.maxSeed) return null;
      const offset = seed - section.minSeed;
      if (offset % step !== 0) return null;
      const slotIndex = Math.floor(offset / step);

      const rawNodeTable = section.nodes[nodeId];
      if (rawNodeTable === undefined) return null;

      let passiveIdx: number;
      if (Array.isArray(rawNodeTable)) {
        if (slotIndex < 0 || slotIndex >= rawNodeTable.length) return null;
        passiveIdx = rawNodeTable[slotIndex]!;
      } else {
        const cacheKey = `${secKey}:${nodeId}`;
        let bytes = decodedCache.get(cacheKey);
        if (!bytes) {
          bytes = decodeBase64ToBytes(rawNodeTable);
          decodedCache.set(cacheKey, bytes);
        }
        const bpe = section.bytesPerEntry ?? 1;
        if (bpe === 2) {
          const bytePos = slotIndex * 2;
          if (bytePos + 1 >= bytes.length) return null;
          passiveIdx = bytes[bytePos]! | (bytes[bytePos + 1]! << 8);
        } else {
          if (slotIndex < 0 || slotIndex >= bytes.length) return null;
          passiveIdx = bytes[slotIndex]!;
        }
      }

      const oneBased = section.oneBasedIndex !== false;
      if (oneBased && passiveIdx === 0) return null;

      const arrayIdx = oneBased ? passiveIdx - 1 : passiveIdx;
      const passive =
        section.legionPassives[arrayIdx] ??
        section.legionPassives.find((p) => p.id === passiveIdx);
      if (!passive || !passive.stats || passive.stats.length === 0) return null;

      return {
        mode: passive.mode ?? section.defaultMode ?? defaultLutModeForJewel(jewelType),
        stats: [...passive.stats],
        name: passive.name,
      };
    },
  };
}

interface BinaryDatasetJewelDesc {
  name: string;
  file?: string;
  storage?: string;
  shardTemplate?: string;
  socketIds?: number[];
  ascendancyShard?: string;
  regionShardTemplate?: string;
  nodeRegions?: Record<string, number>;
  minSeed: number;
  maxSeed: number;
  seedStep?: number;
  numSeeds: number;
  numNodes: number;
  localToGlobal?: Record<string, number>;
}

interface BinaryDatasetPassiveEntry {
  id: string;
  dn?: string;
  sd?: string[];
  ks?: boolean;
  kind?: 'addition' | 'replace';
  stats?: Record<string, { fmt: string; index: number; min: number; max: number }>;
  sortedStats?: string[];
}

/** Indexed offsets retain only numbers; decoded rolls and display strings are created for winners only. */
export interface TimelessShardIndex {
  magic: string; bytes: Uint8Array; view: DataView; numSeeds: number; minSeed: number; seedStep: number;
  nodes: number[]; nodeOffsets: Map<number, Uint32Array>; seedOffsets?: Uint32Array;
  ascendancies: Map<string, Uint32Array>; end: number;
}

const shardIndices = new WeakMap<Uint8Array, TimelessShardIndex>();

export function indexTimelessShard(bytes: Uint8Array): TimelessShardIndex {
  const previous = shardIndices.get(bytes);
  if (previous) return previous;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  const result: TimelessShardIndex = { magic, bytes, view, numSeeds: 0, minSeed: 100, seedStep: 1,
    nodes: [], nodeOffsets: new Map(), ascendancies: new Map(), end: 0 };
  const u16 = (p: number): number => view.getUint16(p, true);
  const skip = (p: number): number => {
    const count = bytes[p++]!;
    for (let i = 0; i < count; i++) { const n = bytes[p + 2]!; p += 3 + n * 2; }
    if (p > bytes.length) throw new Error('Truncated Timeless shard');
    return p;
  };
  let p: number;
  if (magic === 'GVS1') {
    const count = u16(4); result.numSeeds = u16(6);
    result.nodes = Array.from({ length: count }, (_, i) => u16(8 + i * 2));
    const headers = 8 + count * 2;
    p = headers + count * result.numSeeds;
    for (let n = 0; n < count; n++) {
      const offsets = new Uint32Array(result.numSeeds + 1);
      for (let s = 0; s < result.numSeeds; s++) { offsets[s] = p; p += bytes[headers + n * result.numSeeds + s]!; }
      offsets[result.numSeeds] = p;
      result.nodeOffsets.set(result.nodes[n]!, offsets);
    }
  } else if (magic === 'ABS1') {
    result.minSeed = u16(8); result.seedStep = u16(12);
    result.numSeeds = (u16(10) - result.minSeed) / result.seedStep + 1;
    const seeds = new Uint32Array(result.numSeeds + 1), nodes = new Set<number>();
    p = 14;
    for (let s = 0; s < result.numSeeds; s++) {
      seeds[s] = p;
      const count = bytes[p++]!;
      for (let i = 0; i < count; i++) { nodes.add(u16(p)); p = skip(p + 2); }
    }
    seeds[result.numSeeds] = p; result.seedOffsets = seeds; result.nodes = [...nodes];
  } else if (magic === 'ABZA' || magic === 'ABZR') {
    const start = magic === 'ABZA' ? 4 : 6;
    result.minSeed = u16(start); result.seedStep = u16(start + 4);
    result.numSeeds = (u16(start + 2) - result.minSeed) / result.seedStep + 1;
    const count = u16(start + 6); p = start + 8;
    result.nodes = Array.from({ length: count }, (_, i) => u16(p + i * 2)); p += count * 2;
    for (const id of result.nodes) {
      const offsets = new Uint32Array(result.numSeeds + 1);
      for (let s = 0; s < result.numSeeds; s++) { offsets[s] = p; p = skip(p); }
      offsets[result.numSeeds] = p; result.nodeOffsets.set(id, offsets);
    }
    if (magic === 'ABZA') {
      if (String.fromCharCode(...bytes.subarray(p, p + 4)) !== 'ASCS') throw new Error('Missing Timeless ascendancy index');
      const count = u16(p + 4); p += 6;
      for (let i = 0; i < count; i++) {
        const length = bytes[p++]!; const name = new TextDecoder().decode(bytes.subarray(p, p + length)); p += length;
        const offsets = new Uint32Array(result.numSeeds);
        for (let s = 0; s < result.numSeeds; s++) { offsets[s] = p; p += 1 + bytes[p]! * 2; }
        result.ascendancies.set(name.toLowerCase(), offsets);
      }
    }
  } else throw new Error('Unknown Timeless shard format');
  if (!Number.isInteger(result.numSeeds) || result.numSeeds <= 0 || p !== bytes.length) throw new Error('Invalid Timeless shard length');
  result.end = p; shardIndices.set(bytes, result);
  return result;
}

export interface TimelessRollComponent { id: number; type: number; rolls: number[] }

export function visitTimelessAbyssSeed(index: TimelessShardIndex, seedIndex: number, mapping: Record<string, number>,
  visit: (nodeId: number, id: number, type: number, rollOffset: number, rollCount: number) => void, wanted?: ReadonlySet<number>): void {
  const { bytes, view } = index;
  const modification = (node: number, start: number): number => {
    let p = start; const count = bytes[p++]!;
    for (let i = 0; i < count; i++) {
      const type = bytes[p++]!, local = bytes[p++]!, rolls = bytes[p++]!;
      if (!wanted || wanted.has(node)) visit(node, mapping[String(local)] ?? local, type, p, rolls);
      p += rolls * 2;
    }
    return p;
  };
  if (index.seedOffsets) {
    let p = index.seedOffsets[seedIndex]!; const count = bytes[p++]!;
    for (let i = 0; i < count; i++) { const node = view.getUint16(p, true); p = modification(node, p + 2); }
  } else {
    for (const node of wanted ?? index.nodes) {
      const offsets = index.nodeOffsets.get(node);
      if (offsets) modification(node, offsets[seedIndex]!);
    }
  }
}

export function getTimelessAscendancyNodes(index: TimelessShardIndex, seedIndex: number, ascendancy?: string): number[] {
  const offsets = index.ascendancies.get(ascendancy?.toLowerCase() ?? '');
  if (!offsets) return [];
  const p = offsets[seedIndex]!, count = index.bytes[p]!;
  return Array.from({ length: count }, (_, i) => index.view.getUint16(p + 1 + i * 2, true));
}

function replaceTimelessRoll(line: string, key: string, mod: { fmt: string; min: number; max: number }, roll: number): string {
  if (!Number.isFinite(roll)) throw new Error('Missing Timeless roll');
  if (mod.fmt === 'g') {
    if (key.includes('per_minute')) roll = Math.floor(roll / 60 * 10 + 0.5) / 10;
    else if (key.includes('permyriad')) roll /= 100;
    else if (key.includes('_ms')) roll /= 1000;
  }
  return mod.min !== mod.max ? line.split(`(${mod.min}-${mod.max})`).join(String(roll))
    : mod.min !== roll ? line.split(String(mod.min)).join(String(roll)) : line;
}

export function formatTimelessAbyssComponent(passive: BinaryDatasetPassiveEntry, rolls: number[]): string[] {
  return (passive.sd ?? []).map(source => {
    let line = source;
    for (const [key, mod] of Object.entries(passive.stats ?? {})) {
      let roll = rolls[mod.index - 1]!;
      if (roll < 0 && mod.min >= 0) roll = -roll;
      line = replaceTimelessRoll(line, key, mod, roll);
    }
    return line;
  });
}

export function decodeTimelessGvNode(index: TimelessShardIndex, seedIndex: number, nodeId: number,
  desc: { localToGlobal?: Record<string, number> }, passives: Record<string, BinaryDatasetPassiveEntry>, notable: boolean,
  mightId = 413, legacyId = 414): TimelessLutNodeEntry | null {
  const offsets = index.nodeOffsets.get(nodeId);
  if (!offsets) return null;
  const start = offsets[seedIndex]!, size = offsets[seedIndex + 1]! - start;
  if (![2, 3, 6, 8].includes(size)) return null;
  const count = size <= 3 ? 1 : size / 2;
  const values = Array.from(index.bytes.subarray(start, start + size), (v, i) => i < count ? desc.localToGlobal?.[String(v)] ?? v : v);
  if (size <= 3) {
    const passive = passives[String(values[0])]; if (!passive) return null;
    return { mode: 'replace', name: passive.dn, stats: (passive.sd ?? []).map((line, i) => {
      const key = passive.sortedStats?.[i]!, mod = passive.stats?.[key];
      return mod ? replaceTimelessRoll(line, key, mod, values[notable ? mod.index : 1]!) : line;
    }), components: [{ id: values[0]!, mode: 'replace', name: passive.dn ?? '', stats: (passive.sd ?? []).map((line, i) => {
      const key = passive.sortedStats?.[i]!, mod = passive.stats?.[key];
      return mod ? replaceTimelessRoll(line, key, mod, values[notable ? mod.index : 1]!) : line;
    }) }] };
  }
  // Bias uses converted GLOBAL IDs, matching PassiveSpec's val <= 21 rule.
  const bias = values.slice(0, count).reduce((sum, id) => sum + (id <= 21 ? 1 : -1), 0);
  const passive = passives[String(bias >= 0 ? mightId : legacyId)];
  const sums = new Map<number, number>();
  for (let i = 0; i < count; i++) sums.set(values[i]!, (sums.get(values[i]!) ?? 0) + values[count + i]!);
  const components = [...sums].map(([id, roll]) => {
    const addition = passives[String(id)]!;
    const stats = (addition.sd ?? []).map(source => {
      let line = source;
      for (const [key, mod] of Object.entries(addition.stats ?? {})) line = replaceTimelessRoll(line, key, mod, roll);
      return line;
    });
    return { id, mode: 'add' as const, name: addition.dn ?? '', stats };
  });
  return { mode: 'replace', name: passive?.dn, stats: components.flatMap(c => c.stats).sort(), components };
}

/**
 * Creates an O(1) `TimelessLutLookup` backed by `poe1-timeless-jewels.json` metadata
 * and inflated `timeless/poe1-*.bin` raw `Uint8Array` buffers (`nodeIdx * numSeeds + seedIdx`).
 */
export function createBinaryDatasetTimelessLutLookup(
  dataset: import('@webpob/core').TimelessJewelDataset | null | undefined,
  getBuffer: (file: string) => Uint8Array | null,
): TimelessLutLookup | undefined {
  if (!dataset || typeof dataset !== 'object') return undefined;
  const rawNodes = (dataset as { reachableNodeIds?: unknown }).reachableNodeIds;
  const rawJewels = (dataset as { jewels?: Record<string, BinaryDatasetJewelDesc> }).jewels;
  const rawPassives = (dataset as { legionPassives?: Record<string, BinaryDatasetPassiveEntry> })
    .legionPassives;
  if (!Array.isArray(rawNodes) || !rawJewels || !rawPassives) return undefined;

  const nodeIdToIndex = new Map<number, number>();
  rawNodes.forEach((nid, idx) => {
    if (typeof nid === 'number') nodeIdToIndex.set(nid, idx);
  });

  const jewelsByName = new Map<string, BinaryDatasetJewelDesc>();
  for (const desc of Object.values(rawJewels)) {
    if (desc?.name) {
      jewelsByName.set(desc.name.trim().toLowerCase(), desc);
    }
  }

  return {
    affectedNodes(jewelType, seed, socketNodeId, tree, allocated, classId, ascendancyId, options) {
      const desc = jewelsByName.get(jewelType.toLowerCase());
      if (!desc || desc.storage !== 'r2') return [];
      const selected = new Set<number>();
      if (desc.ascendancyShard) {
        for (const id of resolveTimelessZorathPath(tree, socketNodeId, classId, allocated, { requireAllocatedPath: options?.requireAllocatedPath ?? true })) selected.add(id);
        const bytes = getBuffer(`r2:${desc.ascendancyShard}`);
        if (bytes) for (const id of getTimelessAscendancyNodes(indexTimelessShard(bytes), (seed - desc.minSeed) / (desc.seedStep ?? 1), ascendancyId)) selected.add(id);
      } else if (desc.shardTemplate) {
        const bytes = getBuffer(`r2:${desc.shardTemplate.replace('{socketId}', String(socketNodeId))}`);
        if (bytes) {
          const index = indexTimelessShard(bytes);
          if (index.magic === 'GVS1') index.nodes.forEach(id => selected.add(id));
          else visitTimelessAbyssSeed(index, (seed - desc.minSeed) / (desc.seedStep ?? 1), desc.localToGlobal ?? {}, id => { selected.add(id); });
        }
      }
      return [...selected];
    },
    lookupNode(jewelType, seed, nodeId, socketNodeId): TimelessLutNodeEntry | null {
      const desc = jewelsByName.get(jewelType.trim().toLowerCase());
      if (!desc) return null;
      if (desc.storage === 'r2') {
        const seedIndex = (seed - desc.minSeed) / (desc.seedStep ?? 1);
        if (!Number.isInteger(seedIndex) || seedIndex < 0 || seedIndex >= desc.numSeeds) return null;
        const region = desc.nodeRegions?.[String(nodeId)];
        const file = desc.ascendancyShard
          ? region === -1 ? desc.ascendancyShard : region !== undefined ? desc.regionShardTemplate?.replace('{region}', String(region)) : undefined
          : socketNodeId === undefined ? undefined : desc.shardTemplate?.replace('{socketId}', String(socketNodeId));
        if (!file) return null;
        const bytes = getBuffer(`r2:${file}`); if (!bytes) return null;
        const index = indexTimelessShard(bytes);
        if (index.magic === 'GVS1') return decodeTimelessGvNode(index, seedIndex, nodeId, desc, rawPassives, rawNodes.includes(nodeId),
          Number(dataset.mightOfTheVaalGlobalId ?? 413), Number(dataset.legacyOfTheVaalGlobalId ?? 414));
        const components: NonNullable<TimelessLutNodeEntry['components']> = [];
        visitTimelessAbyssSeed(index, seedIndex, desc.localToGlobal ?? {}, (_node, id, type, offset, count) => {
          const passive = rawPassives[String(id)]; if (!passive) return;
          const rolls = Array.from({ length: count }, (_, i) => index.view.getInt16(offset + i * 2, true));
          components.push({ id, mode: type === 1 ? 'replace' : 'add', name: passive.dn ?? '', stats: formatTimelessAbyssComponent(passive, rolls) });
        }, new Set([nodeId]));
        if (!components.length) return null;
        return { mode: components.some(c => c.mode === 'replace') ? 'replace' : 'add', name: components.find(c => c.mode === 'replace')?.name,
          stats: components.flatMap(c => c.stats), components };
      }
      const nodeIdx = nodeIdToIndex.get(nodeId);
      if (nodeIdx === undefined || nodeIdx < 0 || nodeIdx >= desc.numNodes) return null;
      const step = desc.seedStep && desc.seedStep > 0 ? desc.seedStep : 1;
      if (seed < desc.minSeed || seed > desc.maxSeed) return null;
      const offset = seed - desc.minSeed;
      if (offset % step !== 0) return null;
      const seedIdx = Math.floor(offset / step);
      if (seedIdx < 0 || seedIdx >= desc.numSeeds) return null;

      const buf = desc.file ? getBuffer(desc.file) : null;
      if (!buf) return null;
      const byteIndex = nodeIdx * desc.numSeeds + seedIdx;
      if (byteIndex < 0 || byteIndex >= buf.length) return null;

      const localId = buf[byteIndex]!;
      const globalId = desc.localToGlobal?.[String(localId)] ?? localId;
      const passive = rawPassives[String(globalId)];
      if (!passive) return null;

      const mode: 'add' | 'replace' =
        passive.kind === 'replace'
          ? 'replace'
          : passive.kind === 'addition'
            ? 'add'
            : defaultLutModeForJewel(jewelType);
      return {
        mode,
        stats: Array.isArray(passive.sd) ? [...passive.sd] : [],
        name: passive.dn,
      };
    },
  };
}
