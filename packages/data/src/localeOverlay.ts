import type {
  CharacterClassDef,
  GameId,
  GemDefinition,
  Locale,
  PassiveTreeData,
} from '@webpob/core';
import { toTraditionalZh } from '@webpob/i18n';
import { lookupBaseNameZh, lookupBaseNameZhTw, refreshBaseItemLocaleIndex } from './baseItems.js';
import { getClassesForGame } from './classes.js';
import type { ClusterNotableDef } from './clusters.js';
import { getAllClusterNotables } from './clusters.js';
import { getGemsForGame } from './gems.js';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';
import { getLoadedTreeVersions, getTreeForGame, normalizeTreeVersion } from './trees.js';
import type { CompactUniqueEntry } from './uniques.js';
import {
  getUniquesForGame,
  lookupUniqueBaseNameZh,
  lookupUniqueBaseNameZhTw,
  lookupUniqueNameZh,
  lookupUniqueNameZhTw,
  refreshUniqueLocaleIndex,
} from './uniques.js';

export interface LocaleOverlayPack {
  game: GameId;
  locale: 'zh-TW';
  source: string;
  generatedAt: string;
  classes: Record<string, string>;
  ascendancies: Record<string, string>;
  nodes: Record<string, string>;
  nodeStats: Record<string, string[]>;
  masteries: Record<string, string[]>;
  /** PoE 1 scopes override individual rows. PoE 2 scopes replace the legacy pack. */
  treeOverlays?: Record<string, {
    nodes: Record<string, string>;
    nodeStats: Record<string, string[]>;
    masteries?: Record<string, string[]>;
  }>;
  gems: Record<string, string>;
  bases: Record<string, string>;
  uniques: Record<string, string>;
  clusters?: Record<string, string>;
  clusterStats?: Record<string, string[]>;
}

export const OFFICIAL_I18N_FILES: Record<GameId, Partial<Record<Locale, string>>> = {
  poe1: { 'zh-TW': 'poe1-i18n-zh-TW.json' },
  poe2: { 'zh-TW': 'poe2-i18n-zh-TW.json' },
};

const overlayCache: Record<GameId, Partial<Record<Locale, LocaleOverlayPack>>> = {
  poe1: {},
  poe2: {},
};

const baseLookupLower: Record<GameId, Map<string, string>> = {
  poe1: new Map(),
  poe2: new Map(),
};

const uniqueLookupLower: Record<GameId, Map<string, string>> = {
  poe1: new Map(),
  poe2: new Map(),
};

const inflightPromises = new Map<string, Promise<LocaleOverlayPack | null>>();

/** Dynamic skill names acquire a monster suffix at runtime, not in the gem catalog. */
export function cleanDynamicEntityName(name: string): string {
  return name.replace(/\s*[:：]\s*\{\d+\}\s*$/, '').trim();
}

/** Locale exports occasionally retain format arguments instead of the English roll. */
export function interpolateLocaleStat(localized: string, english: string): string {
  const numbers = english.match(/[+-]?\d+(?:\.\d+)?/g) ?? [];
  const interpolated = localized.replace(/\{(\d+)\}/g, (placeholder, index: string) => numbers[Number(index)] ?? placeholder);
  return /\{\d+\}/.test(interpolated) ? english : interpolated;
}

export function getLocaleOverlay(game: GameId, locale: Locale): LocaleOverlayPack | undefined {
  return overlayCache[game][locale];
}

export function hasLocaleOverlayLoaded(game: GameId, locale: Locale): boolean {
  return Boolean(overlayCache[game][locale]);
}

export function applyLocaleOverlayToClasses(game: GameId, classes: CharacterClassDef[]): void {
  const pack = overlayCache[game]['zh-TW'];
  if (!pack) return;
  for (const cls of classes) {
    const twCls = pack.classes[cls.id] ?? pack.classes[cls.name.en];
    if (twCls) cls.name.zhTw = twCls;
    for (const asc of cls.ascendancies) {
      const twAsc = pack.ascendancies[asc.id] ?? pack.ascendancies[asc.name.en];
      if (twAsc) asc.name.zhTw = twAsc;
    }
  }
}

// Re-registering a pack must restore native metadata before applying its replacement.
// Keep snapshots outside public node objects and allow unloaded trees to be collected.
const nativeTreeLocales = new WeakMap<PassiveTreeData, Array<() => void>>();

function restoreNativeTreeLocale(tree: PassiveTreeData): Array<() => void> {
  for (const reset of nativeTreeLocales.get(tree) ?? []) reset();
  const restore: Array<() => void> = [];
  nativeTreeLocales.set(tree, restore);
  return restore;
}

function traditionalStats(lines: string[], source: { stats: string[]; statsZh?: string[] }): string[] {
  return source.stats.map((english, i) => interpolateLocaleStat(
    lines[i]?.trim() || toTraditionalZh(source.statsZh?.[i] || '') || english, english,
  ));
}

export function applyLocaleOverlayToTree(tree: PassiveTreeData): void {
  const pack = overlayCache[tree.game]['zh-TW'];
  if (!pack) return;
  const version = normalizeTreeVersion(tree.version);
  const scoped = pack.treeOverlays?.[version] ??
    Object.entries(pack.treeOverlays ?? {}).find(([key]) => normalizeTreeVersion(key) === version)?.[1];
  // The unversioned PoE 2 pack was extracted from 0.5. Reused IDs in later trees
  // cannot inherit it. Missing exact scopes fall back to the current tree's native text.
  const [major, minor] = version.split('_').map(Number);
  const newerPoe2 = tree.game === 'poe2' && (Number(major) >= 1 || (major === 0 && Number(minor) > 5));
  const restore = tree.game === 'poe2' ? restoreNativeTreeLocale(tree) : undefined;
  const nodePack = tree.game === 'poe1' ? pack : scoped ?? (newerPoe2 ? undefined : pack);
  if (!nodePack) return;
  for (const node of Object.values(tree.nodes)) {
    const key = String(node.id);
    const twName = scoped?.nodes[key] ?? nodePack.nodes[key];
    if (twName) {
      const previous = node.name.zhTw;
      restore?.push(() => { node.name.zhTw = previous; });
      node.name.zhTw = twName;
    }
    // A new grant can shift every subsequent effect, even when the node ID is stable.
    const twStats = scoped?.nodeStats[key] ?? nodePack.nodeStats[key];
    if (twStats && twStats.length > 0) {
      const previous = node.statsZhTw;
      restore?.push(() => { node.statsZhTw = previous; });
      node.statsZhTw = traditionalStats(twStats, node);
    }
    if (node.masteryEffects) {
      for (const me of node.masteryEffects) {
        const twMe = scoped?.masteries?.[String(me.id)] ?? nodePack.masteries?.[String(me.id)];
        if (twMe && twMe.length > 0) {
          const previous = me.statsZhTw;
          restore?.push(() => { me.statsZhTw = previous; });
          me.statsZhTw = traditionalStats(twMe, me);
        }
      }
    }
    if (node.classOptions) {
      for (const opt of Object.values(node.classOptions)) {
        if (opt.shadowNodeId === undefined) continue;
        const shadowKey = String(opt.shadowNodeId);
        const twOptName = scoped?.nodes[shadowKey] ?? nodePack.nodes[shadowKey];
        if (twOptName) {
          const previous = opt.nameZhTw;
          restore?.push(() => { opt.nameZhTw = previous; });
          opt.nameZhTw = twOptName;
        }
        const twOptStats = scoped?.nodeStats[shadowKey] ?? nodePack.nodeStats[shadowKey];
        if (twOptStats && twOptStats.length === opt.stats.length) {
          const previous = opt.statsZhTw;
          restore?.push(() => { opt.statsZhTw = previous; });
          opt.statsZhTw = traditionalStats(twOptStats, opt);
        }
      }
    }
  }
}

export function applyLocaleOverlayToGems(game: GameId, gems: GemDefinition[]): void {
  const pack = overlayCache[game]['zh-TW'];
  if (!pack) return;
  for (const gem of gems) {
    // Merged curated gems can keep a different primary ID from the client catalog.
    const tw = pack.gems[gem.id] ?? gem.altIds?.map(id => pack.gems[id]).find(Boolean);
    if (tw) gem.name.zhTw = cleanDynamicEntityName(tw);
  }
}

export function applyLocaleOverlayToUniques(game: GameId, uniques: CompactUniqueEntry[]): void {
  const pack = overlayCache[game]['zh-TW'];
  if (!pack) return;
  for (const u of uniques) {
    const twName = pack.uniques[u.en] ?? uniqueLookupLower[game].get(u.en.toLowerCase());
    if (twName && HAS_CJK_RE.test(twName)) u.zhTw = twName;
    const twBase = pack.bases[u.b] ?? baseLookupLower[game].get(u.b.toLowerCase());
    if (twBase && HAS_CJK_RE.test(twBase)) u.bzTw = twBase;
  }
}

export function applyLocaleOverlayToClusters(clusters: ClusterNotableDef[]): void {
  const pack = overlayCache.poe1['zh-TW'];
  if (!pack) return;
  const byLower = new Map<string, string>();
  const statsByLower = new Map<string, string[]>();
  for (const [k, v] of Object.entries(pack.clusters ?? {})) {
    byLower.set(k.toLowerCase(), v);
  }
  for (const [k, v] of Object.entries(pack.clusterStats ?? {})) {
    statsByLower.set(k.toLowerCase(), v);
  }
  for (const def of clusters) {
    const key = def.en.toLowerCase();
    const tw = byLower.get(key);
    if (tw) def.zhTw = tw;
    const st = statsByLower.get(key);
    if (st && st.length > 0) {
      def.szTw = st.map((line, i) => {
        const english = def.st[i] ?? '';
        const previous = def.st[i - 1] ?? '';
        // Wrapped descriptions keep their roll on the preceding line (e.g. an
        // aura effect "for / each Herald ... up to 40%" uses 8%, not the 40% cap).
        const context = /\b(?:for|per|with|and|or|if|while)\s*$/i.test(previous)
          ? `${previous}\n${english}` : english;
        return interpolateLocaleStat(line || toTraditionalZh(def.sz?.[i] || '') || english, context);
      });
    }
  }
}

/**
 * Registers an official locale overlay pack (e.g. `zh-TW`) in memory and patches
 * all currently loaded trees, classes, gems, uniques, and clusters for that game.
 */
export function registerLocaleOverlay(
  game: GameId,
  locale: 'zh-TW',
  pack: LocaleOverlayPack,
): LocaleOverlayPack {
  overlayCache[game][locale] = pack;

  baseLookupLower[game].clear();
  for (const [en, tw] of Object.entries(pack.bases ?? {})) {
    baseLookupLower[game].set(en.toLowerCase(), tw);
  }
  uniqueLookupLower[game].clear();
  for (const [en, tw] of Object.entries(pack.uniques ?? {})) {
    uniqueLookupLower[game].set(en.toLowerCase(), tw);
  }

  applyLocaleOverlayToClasses(game, getClassesForGame(game));
  applyLocaleOverlayToTree(getTreeForGame(game));
  for (const version of getLoadedTreeVersions(game)) {
    const tree = getTreeForGame(game, version);
    if (tree !== getTreeForGame(game)) applyLocaleOverlayToTree(tree);
  }
  applyLocaleOverlayToGems(game, getGemsForGame(game));
  applyLocaleOverlayToUniques(game, getUniquesForGame(game));
  refreshBaseItemLocaleIndex(game);
  refreshUniqueLocaleIndex(game);
  if (game === 'poe1') {
    applyLocaleOverlayToClusters(getAllClusterNotables());
  }

  return pack;
}

const HAS_CJK_RE = /[\u3400-\u9fff]/;

/**
 * Looks up the localized base item name for `zh-CN` (loaded bases + uniques + CN aliases)
 * or `zh-TW` (official TW overlay + loaded bases/uniques).
 */
export function getLocalizedBaseName(
  enBaseName: string,
  locale: Locale,
  game: GameId,
  fallbackZh?: string,
): string {
  if (locale === 'en') return enBaseName;
  const key = enBaseName.toLowerCase().trim();
  if (locale === 'zh-TW') {
    const overlayTw = baseLookupLower[game].get(key);
    const tw = overlayTw && HAS_CJK_RE.test(overlayTw)
      ? overlayTw
      : lookupBaseNameZhTw(enBaseName, game) ?? lookupUniqueBaseNameZhTw(enBaseName, game);
    if (tw && HAS_CJK_RE.test(tw)) return tw;
    const cn = lookupBaseNameZh(enBaseName, game) ?? lookupUniqueBaseNameZh(enBaseName, game);
    if (cn && HAS_CJK_RE.test(cn)) return toTraditionalZh(cn);
    if (fallbackZh && HAS_CJK_RE.test(fallbackZh)) return toTraditionalZh(fallbackZh);
    return fallbackZh || enBaseName;
  }
  if (locale === 'zh-CN') {
    const cn = lookupBaseNameZh(enBaseName, game) ?? lookupUniqueBaseNameZh(enBaseName, game);
    if (cn) return cn;
  }
  return fallbackZh || enBaseName;
}

/**
 * Looks up the localized unique item name for `zh-CN` (loaded uniques + curated aliases)
 * or `zh-TW` (official TW overlay + loaded uniques + curated aliases).
 */
export function getLocalizedUniqueName(
  enName: string,
  locale: Locale,
  game: GameId,
  fallbackZh?: string,
): string {
  if (locale === 'en') return enName;
  const key = enName.toLowerCase().trim();
  if (locale === 'zh-TW') {
    const overlayTw = uniqueLookupLower[game].get(key);
    const tw = overlayTw && HAS_CJK_RE.test(overlayTw)
      ? overlayTw
      : lookupUniqueNameZhTw(enName, game);
    if (tw && HAS_CJK_RE.test(tw)) return tw;
    const cn = lookupUniqueNameZh(enName, game);
    if (cn && HAS_CJK_RE.test(cn)) return toTraditionalZh(cn);
    if (fallbackZh && HAS_CJK_RE.test(fallbackZh)) return toTraditionalZh(fallbackZh);
    return fallbackZh || enName;
  }
  if (locale === 'zh-CN') {
    const cn = lookupUniqueNameZh(enName, game);
    if (cn) return cn;
  }
  return fallbackZh || enName;
}

/**
 * On-demand loader for optional locale overlay packs (such as `zh-TW`).
 * No-ops for `en` and `zh-CN` (already baked into primary data files).
 */
export async function loadLocaleOverlay(
  game: GameId,
  locale: Locale,
  basePath = '/data',
  manifestFilename?: string,
): Promise<LocaleOverlayPack | null> {
  if (locale !== 'zh-TW') return null;
  if (overlayCache[game][locale]) return overlayCache[game][locale]!;

  const filename = manifestFilename ?? OFFICIAL_I18N_FILES[game]?.[locale];
  if (!filename) return null;

  const inflightKey = `${game}:${locale}:${filename}`;
  const existing = inflightPromises.get(inflightKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      if (typeof fetch !== 'function') return null;
      const manifest = await loadDataManifest(basePath);
      const pack = await fetchVersionedDataJson<LocaleOverlayPack>(basePath, filename, manifest);
      if (!pack || pack.game !== game) return null;
      return registerLocaleOverlay(game, locale, pack);
    } catch {
      return null;
    } finally {
      inflightPromises.delete(inflightKey);
    }
  })();

  inflightPromises.set(inflightKey, promise);
  return promise;
}
