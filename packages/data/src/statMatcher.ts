import type { GameId, ModType } from '@webpob/core';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export type StatMatcherScope = 'g' | 'a' | 'w' | 'e';

export interface CompiledStatModEmit {
  /** Target ModDB name (or `Local*` identifier for armour/weapon local resolution). */
  n: string;
  /** ModType (`BASE`, `INC`, `MORE`, `OVERRIDE`, `FLAG`). */
  t: Exclude<ModType, 'LIST'>;
  /** Placeholder capture index (default 0; `-1` for boolean FLAG = true). */
  a?: number;
  /** Value multiplier (default 1; e.g. `-1` for CSD `negate`). */
  m?: number;
  /** ModFlag bitmask. */
  f?: number;
  /** KeywordFlag bitmask. */
  k?: number;
}

export interface CompiledStatRule {
  /** Normalized template with `{0}` / `{1}` placeholders. */
  p: string;
  /** Scope: `g` global, `a` local armour, `w` local weapon, `e` either. */
  s: StatMatcherScope;
  /** Language bucket: `en` or `zh`. */
  l: 'en' | 'zh';
  /** Mod emissions produced on match. */
  o: CompiledStatModEmit[];
}

export interface CompactStatMatcherPayload {
  game: GameId;
  schemaVersion: number;
  source: string;
  generatedAt: string;
  canonicalCount: number;
  ruleCount: number;
  rules: CompiledStatRule[];
}

export interface PassiveStructuredModsPayload {
  game: GameId;
  source: string;
  generatedAt: string;
  /** Tree major/minor for node-ID compatibility; older payloads encode it in source. */
  treeVersion?: string;
  defs: CompiledStatModEmit[][];
  nodes: Record<string, Array<[number, ...number[]]>>;
}

const statMatchers: Partial<Record<GameId, CompactStatMatcherPayload>> = {};
const passiveModsMap: Partial<Record<GameId, PassiveStructuredModsPayload>> = {};
const statMatcherPromises: Partial<Record<GameId, Promise<CompactStatMatcherPayload | null>>> = {};
const passiveModsPromises: Partial<Record<GameId, Promise<PassiveStructuredModsPayload | null>>> = {};

export const OFFICIAL_STAT_MATCHER_FILES: Record<GameId, string> = {
  poe1: 'poe1-stat-matcher.json',
  poe2: 'poe2-stat-matcher.json',
};

export const OFFICIAL_PASSIVE_MODS_FILES: Record<GameId, string> = {
  poe1: 'poe1-passive-mods.json',
  poe2: 'poe2-passive-mods.json',
};

export function registerStatMatcher(payload: CompactStatMatcherPayload): void {
  statMatchers[payload.game] = payload;
  statMatcherPromises[payload.game] = undefined;
}

export function getStatMatcher(game: GameId): CompactStatMatcherPayload | null {
  return statMatchers[game] ?? null;
}

export function registerPassiveMods(payload: PassiveStructuredModsPayload): void {
  passiveModsMap[payload.game] = payload;
  passiveModsPromises[payload.game] = undefined;
}

export function getPassiveMods(game: GameId, treeVersion?: string): PassiveStructuredModsPayload | null {
  const payload = passiveModsMap[game] ?? null;
  if (!payload || game !== 'poe2' || !treeVersion) return payload;
  // Node IDs are reused between releases. Never recover old stats into a new tree.
  const sourceVersion = payload.treeVersion ?? payload.source.match(/^ggg-cdn-(\d+\.\d+)(?:\.|$)/)?.[1];
  const majorMinor = (version: string) => version.replace(/_/g, '.').split('.').slice(0, 2).join('.');
  return sourceVersion && majorMinor(sourceVersion) === majorMinor(treeVersion) ? payload : null;
}

export async function loadOfficialStatMatcher(
  game: GameId,
  basePath = '/data',
): Promise<CompactStatMatcherPayload | null> {
  if (statMatchers[game]) return statMatchers[game]!;
  if (statMatcherPromises[game]) return statMatcherPromises[game]!;

  const promise = (async () => {
    try {
      if (typeof fetch !== 'function') return null;
      const manifest = await loadDataManifest(basePath);
      const file = manifest?.games?.[game]?.statMatcher ?? OFFICIAL_STAT_MATCHER_FILES[game];
      if (!file) return null;
      const payload = await fetchVersionedDataJson<CompactStatMatcherPayload>(basePath, file, manifest);
      if (!payload || payload.game !== game || !Array.isArray(payload.rules)) return null;
      statMatchers[game] = payload;
      return payload;
    } catch {
      return null;
    } finally {
      statMatcherPromises[game] = undefined;
    }
  })();

  statMatcherPromises[game] = promise;
  return promise;
}

export async function loadOfficialPassiveMods(
  game: GameId,
  basePath = '/data',
): Promise<PassiveStructuredModsPayload | null> {
  if (passiveModsMap[game]) return passiveModsMap[game]!;
  if (passiveModsPromises[game]) return passiveModsPromises[game]!;

  const promise = (async () => {
    try {
      if (typeof fetch !== 'function') return null;
      const manifest = await loadDataManifest(basePath);
      const file = manifest?.games?.[game]?.passiveMods ?? OFFICIAL_PASSIVE_MODS_FILES[game];
      if (!file) return null;
      const payload = await fetchVersionedDataJson<PassiveStructuredModsPayload>(basePath, file, manifest);
      if (!payload || payload.game !== game || !Array.isArray(payload.defs) || !payload.nodes) return null;
      passiveModsMap[game] = payload;
      return payload;
    } catch {
      return null;
    } finally {
      passiveModsPromises[game] = undefined;
    }
  })();

  passiveModsPromises[game] = promise;
  return promise;
}
