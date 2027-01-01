import {
  stripItemModTags,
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
  icon?: string;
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

const ALT_VARIANT_NAMES = ['', 'Two', 'Three', 'Four', 'Five'] as const;

export interface Poe2RawVariantSelection {
  activeVariants: Set<number>;
  selectedVariantList: number[];
  resolvedPrimary?: number;
  resolvedAlts: number[];
  usesVariantGroups: boolean;
  selectedVersion?: number;
  variantGroupSelections: Map<number, number>;
  hasBaseVariants: boolean;
  selectedBase?: number;
  allowDuplicateVariants: boolean;
}

function parseTaggedNumbers(line: string, pattern: RegExp, allowZero = false): number[] | undefined {
  const m = line.match(pattern);
  if (!m?.[1]) return undefined;
  const nums = m[1]
    .split(',')
    .map(part => Number(part.trim()))
    .filter(n => Number.isFinite(n) && (allowZero ? n >= 0 : n > 0));
  return nums.length > 0 ? nums : undefined;
}

function parseVariantTagNumbers(line: string): number[] | undefined {
  return parseTaggedNumbers(line, /\{variant:([\d,\s]+)\}/i);
}

/**
 * Resolve full PoB variant/version/group/base/duplicate selection state from structured fields
 * (`variant`, `selectedVariant`, `variantAlts`, legacy `variantAlt`) and raw-text PoB headers
 * using the exact semantics of `packages/codec/src/itemParser.ts`.
 *
 * Legacy `variantAlt` sets slot 0 while preserving independent raw `Selected Alt VariantTwo..Five`
 * slot declarations, and `selectedVariantList` / `resolvedAlts` preserve multiplicity when
 * `Allow Duplicate Variants: true` is declared.
 */
export function resolveRawItemVariantSelection(item: Item & { variantAlt?: number }): Poe2RawVariantSelection {
  const rawLines = (item.rawText ?? '').split(/\r?\n/);
  let variantListCount = 0;
  let versionListCount = 0;
  let baseVariantCount = 0;
  let usesVariantGroups = false;
  let hasBaseVariants = false;
  let allowDuplicateVariants = false;
  let selectedVersion: number | undefined;
  let selectedBaseVariant: number | undefined;
  let selectedVariantFromText: number | undefined;
  const selectedAltVariantsFromText: number[] = [];
  const variantGroupSelections = new Map<number, number>();
  const variantGroups = new Map<number, Map<number, Set<number>>>();

  for (const rawLine of rawLines) {
    const line = toSimplifiedZh(rawLine).trim();
    if (!line) continue;
    if (/^Variant\s*[:：]\s*/i.test(line)) {
      variantListCount++;
      continue;
    }
    if (/^Version\s*[:：]\s*/i.test(line)) {
      versionListCount++;
      usesVariantGroups = true;
      continue;
    }
    if (/^Base Variant\s*[:：]\s*/i.test(line)) {
      baseVariantCount++;
      hasBaseVariants = true;
      continue;
    }
    const mSel = line.match(/^Selected Variant\s*[:：]\s*(\d+)$/i);
    if (mSel) {
      selectedVariantFromText = Number(mSel[1]);
      continue;
    }
    const mAlt = line.match(/^(Selected|Has) Alt Variant\s*(Two|Three|Four|Five|[2-5])?\s*[:：]\s*(\d+|true|false)$/i);
    if (mAlt) {
      const idxToken = mAlt[2] ?? '';
      const slot = Number(idxToken)
        ? Number(idxToken) - 1
        : ALT_VARIANT_NAMES.findIndex(name => name.toLowerCase() === idxToken.toLowerCase());
      if (slot >= 0 && mAlt[1]!.toLowerCase() === 'selected' && Number(mAlt[3]) > 0) {
        selectedAltVariantsFromText[slot] = Number(mAlt[3]);
      }
      continue;
    }
    const mVer = line.match(/^Selected Version\s*[:：]\s*(\d+)$/i);
    if (mVer) {
      selectedVersion = Number(mVer[1]);
      usesVariantGroups = true;
      continue;
    }
    const mBase = line.match(/^Selected Base Variant\s*[:：]\s*(\d+)$/i);
    if (mBase) {
      selectedBaseVariant = Number(mBase[1]);
      hasBaseVariants = true;
      continue;
    }
    const mGroupSel = line.match(/^Selected Variant Group\s*[:：]\s*(\d+)\s*=\s*(\d+)$/i);
    if (mGroupSel) {
      variantGroupSelections.set(Number(mGroupSel[1]), Number(mGroupSel[2]));
      usesVariantGroups = true;
      continue;
    }
    const mDup = line.match(/^Allow Duplicate Variants\s*[:：]\s*(true|false)$/i);
    if (mDup) {
      allowDuplicateVariants = mDup[1]!.toLowerCase() === 'true';
      continue;
    }
    const gIds = parseTaggedNumbers(line, /\{group:([\d,\s]+)\}/i);
    if (gIds) {
      usesVariantGroups = true;
      const vIds = parseVariantTagNumbers(line);
      if (vIds) {
        const verIds = parseTaggedNumbers(line, /\{version:([\d,\s]+)\}/i) ?? [0];
        for (const gid of gIds) {
          let groupMap = variantGroups.get(gid);
          if (!groupMap) {
            groupMap = new Map<number, Set<number>>();
            variantGroups.set(gid, groupMap);
          }
          for (const vid of vIds) {
            let versions = groupMap.get(vid);
            if (!versions) {
              versions = new Set<number>();
              groupMap.set(vid, versions);
            }
            for (const verId of verIds) versions.add(verId);
          }
        }
      }
    }
  }

  // Also scan structured modifier arrays for `{group:...}` declarations so tagged structured
  // items without raw text still apply per-group selection semantics.
  for (const entry of [...item.implicits, ...item.explicits]) {
    if (typeof entry !== 'string') continue;
    for (const rawLine of entry.split(/\r?\n/)) {
      const line = toSimplifiedZh(rawLine).trim();
      if (!line) continue;
      const gIds = parseTaggedNumbers(line, /\{group:([\d,\s]+)\}/i);
      if (!gIds) continue;
      usesVariantGroups = true;
      const vIds = parseVariantTagNumbers(line);
      if (!vIds) continue;
      const verIds = parseTaggedNumbers(line, /\{version:([\d,\s]+)\}/i) ?? [0];
      for (const gid of gIds) {
        let groupMap = variantGroups.get(gid);
        if (!groupMap) {
          groupMap = new Map<number, Set<number>>();
          variantGroups.set(gid, groupMap);
        }
        for (const vid of vIds) {
          let versions = groupMap.get(vid);
          if (!versions) {
            versions = new Set<number>();
            groupMap.set(vid, versions);
          }
          for (const verId of verIds) versions.add(verId);
        }
      }
    }
  }

  const optPrimary = item.variant ?? item.selectedVariant;
  const hasStructuredAlts = Boolean(item.variantAlts?.length);
  const mergedRawAlts = [...selectedAltVariantsFromText];
  if (
    !hasStructuredAlts &&
    typeof item.variantAlt === 'number' &&
    Number.isFinite(item.variantAlt) &&
    item.variantAlt > 0
  ) {
    mergedRawAlts[0] = item.variantAlt;
  }

  if (versionListCount > 0) {
    selectedVersion = Math.max(1, Math.min(versionListCount, selectedVersion ?? versionListCount));
  }
  if (variantGroups.size > 0) {
    const isGroupOptionEligible = (groupId: number, variantId: number): boolean => {
      const versions = variantGroups.get(groupId)?.get(variantId);
      if (!versions) return false;
      return versions.has(0) || (selectedVersion !== undefined && versions.has(selectedVersion));
    };
    const usedVariants = new Set<number>();
    const sortedGroupIds = [...variantGroups.keys()].sort((a, b) => a - b);
    const saved = [optPrimary ?? selectedVariantFromText, ...(hasStructuredAlts ? item.variantAlts! : mergedRawAlts)];
    sortedGroupIds.forEach((gid, index) => {
      const id = saved[index];
      if (id !== undefined && isGroupOptionEligible(gid, id)) variantGroupSelections.set(gid, id);
    });
    const needsSelection: number[] = [];
    for (const gid of sortedGroupIds) {
      const existing = variantGroupSelections.get(gid);
      if (existing !== undefined && isGroupOptionEligible(gid, existing) && !usedVariants.has(existing)) {
        usedVariants.add(existing);
      } else {
        needsSelection.push(gid);
      }
    }
    for (const gid of needsSelection) {
      const groupMap = variantGroups.get(gid)!;
      const eligibleIds = [...groupMap.keys()]
        .filter(vid => isGroupOptionEligible(gid, vid))
        .sort((a, b) => a - b);
      const chosen = eligibleIds.find(vid => !usedVariants.has(vid)) ?? eligibleIds[0];
      if (chosen !== undefined) {
        variantGroupSelections.set(gid, chosen);
        usedVariants.add(chosen);
      }
    }
  }

  const groupChoices = [...variantGroupSelections].sort(([a], [b]) => a - b).map(([, value]) => value);
  const resolvedPrimary =
    (variantGroups.size ? groupChoices[0] : undefined) ??
    optPrimary ??
    selectedVariantFromText ??
    groupChoices[0] ??
    (variantListCount > 0 ? variantListCount : undefined);
  const filteredMergedRawAlts = mergedRawAlts.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0,
  );
  const rawResolvedAlts = variantGroups.size
    ? groupChoices.slice(1)
    : hasStructuredAlts
      ? item.variantAlts!
      : filteredMergedRawAlts.length > 0
        ? filteredMergedRawAlts
        : groupChoices.slice(1);
  const resolvedAlts = rawResolvedAlts.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0,
  );

  const selectedVariantList: number[] = [];
  if (typeof resolvedPrimary === 'number' && Number.isFinite(resolvedPrimary)) {
    selectedVariantList.push(resolvedPrimary);
  }
  for (const alt of resolvedAlts) {
    selectedVariantList.push(alt);
  }
  const activeVariants = new Set<number>(selectedVariantList);
  const selectedBase =
    selectedBaseVariant !== undefined
      ? Math.max(1, baseVariantCount > 0 ? Math.min(baseVariantCount, selectedBaseVariant) : selectedBaseVariant)
      : hasBaseVariants
        ? 1
        : undefined;

  return {
    activeVariants,
    selectedVariantList,
    ...(resolvedPrimary !== undefined ? { resolvedPrimary } : {}),
    resolvedAlts,
    usesVariantGroups,
    ...(selectedVersion !== undefined ? { selectedVersion } : {}),
    variantGroupSelections,
    hasBaseVariants,
    ...(selectedBase !== undefined ? { selectedBase } : {}),
    allowDuplicateVariants,
  };
}

const ITEM_SELECTOR_TAG_RE = /\{(?:variant|group|version|base):[^}]+\}/gi;

/**
 * Remove selector-only PoB tags (`{variant:...}`, `{group:...}`, `{version:...}`, `{base:...}`)
 * after a modifier line has been resolved, while preserving provenance and range tags such as
 * `{desecrated}`, `{crafted}`, `{fractured}`, `{mutated}`, `{enchant}`, and `{range:...}`.
 */
export function stripItemSelectorTags(line: string): string {
  return line.replace(ITEM_SELECTOR_TAG_RE, '').trim();
}

/**
 * Evaluate whether a PoB item line is active under `selection` (mirroring
 * `packages/codec/src/pobXmlHelpers.ts:shouldIncludeVariantLine` and `{disabled}` filtering).
 */
export function shouldIncludeRawVariantLine(line: string, selection: Poe2RawVariantSelection): boolean {
  if (/\{disabled\}/i.test(line) || /^\s*\/\//.test(line)) return false;
  const variantIds = parseVariantTagNumbers(line);
  const baseIds = parseTaggedNumbers(line, /\{base:([\d,\s]+)\}/i);
  const versionIds = parseTaggedNumbers(line, /\{version:([\d,\s]+)\}/i, true);
  const groupIds = parseTaggedNumbers(line, /\{group:([\d,\s]+)\}/i);

  if (baseIds) {
    const effectiveBase = selection.selectedBase ?? 1;
    if (!baseIds.includes(effectiveBase)) return false;
  }

  if (selection.usesVariantGroups) {
    if (versionIds) {
      if (selection.selectedVersion === undefined || !versionIds.includes(selection.selectedVersion)) {
        return false;
      }
    }
    if (groupIds) {
      if (!variantIds) return false;
      for (const gid of groupIds) {
        const selectedForGroup = selection.variantGroupSelections.get(gid);
        if (selectedForGroup !== undefined && variantIds.includes(selectedForGroup)) {
          return true;
        }
      }
      return false;
    }
    if (!variantIds) return true;
    return variantIds.some(id => selection.activeVariants.has(id));
  }

  if (!variantIds) return true;
  return variantIds.some(id => selection.activeVariants.has(id));
}

/**
 * Mirror `packages/codec/src/itemParser.ts:getDuplicateVariantRepeatCount` when
 * `Allow Duplicate Variants: true` repeats a `{variant:...}` line across duplicate selections.
 */
export function getRawVariantRepeatCount(line: string, selection: Poe2RawVariantSelection): number {
  if (!selection.allowDuplicateVariants || selection.selectedVariantList.length <= 1) return 1;
  const variantIds = parseVariantTagNumbers(line);
  if (!variantIds) return 1;
  const lineVariants = new Set(variantIds);
  let matches = 0;
  for (const v of selection.selectedVariantList) {
    if (lineVariants.has(v)) matches++;
  }
  return Math.max(1, matches);
}

/**
 * Filter, duplicate-expand, and optionally strip selector tags from a list of physical or
 * multiline PoB modifier entries under `selection`.
 */
export function filterActiveItemSectionLines(
  lines: readonly string[],
  selection: Poe2RawVariantSelection,
  opts?: { stripSelectorTags?: boolean },
): string[] {
  const out: string[] = [];
  for (const entry of lines) {
    if (typeof entry !== 'string') continue;
    for (const line of entry.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (!shouldIncludeRawVariantLine(line, selection)) continue;
      const resolved = opts?.stripSelectorTags ? stripItemSelectorTags(line) : line;
      if (!resolved.trim()) continue;
      const repeatCount = getRawVariantRepeatCount(line, selection);
      for (let i = 0; i < repeatCount; i++) out.push(resolved);
    }
  }
  return out;
}

/**
 * Resolve active item variant numbers once from structured fields (`variant`, `selectedVariant`,
 * `variantAlts`, legacy `variantAlt`) and raw-text PoB variant headers (`Selected Variant`,
 * `Selected Alt Variant*`, `Variant:`, `Version:`, `Selected Variant Group:`) using the exact
 * slot and default semantics of `packages/codec/src/itemParser.ts`.
 */
export function resolveActiveItemVariants(item: Item & { variantAlt?: number }): number[] | undefined {
  const { activeVariants } = resolveRawItemVariantSelection(item);
  return activeVariants.size > 0 ? [...activeVariants] : undefined;
}

/**
 * Read active physical lines (before `{...}` tag stripping) from structured modifiers,
 * falling back to `rawText` only for raw-only imports while matching codec per-line
 * `{group:...}`, `{version:...}`, `{base:...}`, empty-selection, and duplicate-variant rules.
 */
export function extractActiveItemRawLines(item: Item & { variantAlt?: number }): string[] {
  const selection = resolveRawItemVariantSelection(item);
  const hasStructuredLines = item.implicits.length > 0 || item.explicits.length > 0;
  const sourceEntries = hasStructuredLines ? [...item.implicits, ...item.explicits] : [item.rawText ?? ''];
  return filterActiveItemSectionLines(sourceEntries, selection);
}

/**
 * Read active physical lines (with `{...}` tags stripped) from the structured modifiers,
 * falling back to raw-only imports while matching codec per-line variant gating and multiplicity.
 */
export function extractActiveItemLines(item: Item & { variantAlt?: number }): string[] {
  const out: string[] = [];
  for (const line of extractActiveItemRawLines(item)) {
    const clean = stripItemModTags(line);
    if (clean) out.push(clean);
  }
  return out;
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
  icon?: string;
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
      ...(row.icon ? { icon: row.icon } : {}),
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
          ...(ov.icon ? { icon: ov.icon } : {}),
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
