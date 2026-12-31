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
const passiveVersions = new Map<string, PassiveStructuredModsPayload>();
const latestPassiveMods: Partial<Record<GameId, PassiveStructuredModsPayload>> = {};
const statMatcherPromises: Partial<Record<GameId, Promise<CompactStatMatcherPayload | null>>> = {};
const passiveModsPromises = new Map<string, Promise<PassiveStructuredModsPayload | null>>();

export const OFFICIAL_STAT_MATCHER_FILES: Record<GameId, string> = {
  poe1: 'poe1-stat-matcher.json',
  poe2: 'poe2-stat-matcher.json',
};

export const OFFICIAL_PASSIVE_MODS_FILES: Record<GameId, string> = {
  poe1: 'poe1-passive-mods.json',
  poe2: 'poe2-passive-mods.json',
};
export const POE2_V1_PASSIVE_MODS_FILE = 'poe2-passive-mods-1_0.json';

export function registerStatMatcher(payload: CompactStatMatcherPayload): void {
  statMatchers[payload.game] = payload;
  statMatcherPromises[payload.game] = undefined;
}

export function getStatMatcher(game: GameId): CompactStatMatcherPayload | null {
  return statMatchers[game] ?? null;
}

function majorMinor(version?: string): string | undefined {
  const match = version?.trim().match(/^v?(\d+)[._](\d+)(?:[._+-]|$)/i);
  return match ? `${match[1]}_${match[2]}` : undefined;
}

function passiveVersion(payload: PassiveStructuredModsPayload): string | undefined {
  return majorMinor(payload.treeVersion ?? payload.source?.match(/^ggg-cdn-(\d+\.\d+)(?:\.|$)/)?.[1]);
}

export function registerPassiveMods(payload: PassiveStructuredModsPayload): void {
  latestPassiveMods[payload.game] = payload;
  const version = passiveVersion(payload);
  if (version) passiveVersions.set(`${payload.game}:${version}`, payload);
}

export function getPassiveMods(game: GameId, treeVersion?: string): PassiveStructuredModsPayload | null {
  const latest = latestPassiveMods[game] ?? null;
  if (!treeVersion) return latest;
  // PoE 2 reuses node IDs across releases. PoE 1 retains its historical fallback.
  return passiveVersions.get(`${game}:${majorMinor(treeVersion)}`) ?? (game === 'poe1' ? latest : null);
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
  treeVersion?: string,
): Promise<PassiveStructuredModsPayload | null> {
  const version = game === 'poe2' ? majorMinor(treeVersion ?? '0_5') : undefined;
  const cached = getPassiveMods(game, treeVersion ?? version);
  if (cached) return cached;
  if (game === 'poe2' && version !== '0_5' && version !== '1_0') return null;
  const key = `${game}:${version}`;
  const pending = passiveModsPromises.get(key);
  if (pending) return pending;
  if (typeof fetch !== 'function') return null;

  const promise = (async () => {
    try {
      const manifest = await loadDataManifest(basePath);
      const file = version === '1_0' ? POE2_V1_PASSIVE_MODS_FILE
        : manifest?.games?.[game]?.passiveMods ?? OFFICIAL_PASSIVE_MODS_FILES[game];
      if (!file) return null;
      const payload = await fetchVersionedDataJson<PassiveStructuredModsPayload>(basePath, file, manifest);
      if (!payload || payload.game !== game || !Array.isArray(payload.defs) || !payload.nodes) return null;
      if (version && passiveVersion(payload) !== version) return null;
      registerPassiveMods(payload);
      return payload;
    } catch {
      return null;
    } finally {
      passiveModsPromises.delete(key);
    }
  })();

  passiveModsPromises.set(key, promise);
  return promise;
}
