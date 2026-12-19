import type { Locale } from '@webpob/core';
import {
  getSpectreCompanionCatalog,
  type Poe2SpectreSkillData,
  type SpectreCompanionEntry,
} from '@webpob/data';
import { localizeText, toSimplifiedZh, uiText } from '@webpob/i18n';

export type Poe2SpectreScopeFilter = 'recommended' | 'all';
export type Poe2SpectreCategoryFilter =
  | 'all'
  | 'Beast'
  | 'Humanoid'
  | 'Undead'
  | 'Demon'
  | 'Construct';
export type Poe2SpectreRoleFilter = 'all' | 'damage' | 'aura' | 'spell' | 'attack';
export type Poe2SpectreSortMode =
  | 'recommended'
  | 'spirit-asc'
  | 'spirit-desc'
  | 'damage-desc'
  | 'life-desc';

export interface Poe2SpectreSearchOptions {
  selectorKind: 'poe2-spectre' | 'poe2-companion';
  query?: string;
  scope?: Poe2SpectreScopeFilter;
  category?: Poe2SpectreCategoryFilter;
  role?: Poe2SpectreRoleFilter;
  sort?: Poe2SpectreSortMode;
  locale?: Locale;
  catalog?: readonly SpectreCompanionEntry[];
}

export interface Poe2SpectreSearchResult {
  items: SpectreCompanionEntry[];
  totalEligible: number;
  recommendedCount: number;
}

interface IndexedPoe2SpectreEntry {
  readonly entry: SpectreCompanionEntry;
  readonly originalIndex: number;
  readonly nameEnLower: string;
  readonly nameZhLower: string;
  readonly nameZhTwLower: string;
  readonly nameZhSimp: string;
  readonly nameZhTwSimp: string;
  readonly namesCombinedLower: string;
  readonly namesCombinedSimp: string;
  readonly aliasesLower: readonly string[];
  readonly aliasesSimp: readonly string[];
  readonly locsLower: string;
  readonly locsSimp: string;
  readonly skillsLower: string;
  readonly skillsSimp: string;
  readonly haystackLower: string;
  readonly haystackSimp: string;
  readonly isBeastEligible: boolean;
}

const poe2SpectreIndexCache = new WeakMap<
  readonly SpectreCompanionEntry[],
  readonly IndexedPoe2SpectreEntry[]
>();

function getOrBuildPoe2SpectreIndex(
  catalog: readonly SpectreCompanionEntry[],
): readonly IndexedPoe2SpectreEntry[] {
  const cached = poe2SpectreIndexCache.get(catalog);
  if (cached) return cached;

  const indexed: IndexedPoe2SpectreEntry[] = catalog.map((entry, originalIndex) => {
    const nameEnLower = entry.name.en.toLowerCase();
    const nameZhLower = entry.name.zh.toLowerCase();
    const nameZhTwLower = (entry.name.zhTw ?? entry.name.zh).toLowerCase();
    const nameZhSimp = toSimplifiedZh(nameZhLower);
    const nameZhTwSimp = toSimplifiedZh(nameZhTwLower);
    const aliasesLower = (entry.aliases ?? []).map((a) => a.toLowerCase()).filter(Boolean);
    const aliasesSimp = aliasesLower.map((a) => toSimplifiedZh(a));
    const namesCombinedLower = [nameEnLower, nameZhLower, nameZhTwLower, ...aliasesLower].join(' ');
    const namesCombinedSimp = [nameEnLower, nameZhSimp, nameZhTwSimp, ...aliasesSimp].join(' ');

    const locsLower = [
      ...(entry.spawnLocations?.en ?? []),
      ...(entry.spawnLocations?.zh ?? []),
      ...(entry.spawnLocations?.zhTw ?? []),
    ]
      .join(' ')
      .toLowerCase();
    const locsSimp = locsLower ? toSimplifiedZh(locsLower) : '';

    const skillsLower = (entry.skills ?? [])
      .flatMap((sk) => [sk.id, sk.name, sk.nameZh ?? '', sk.nameZhTw ?? ''])
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const skillsSimp = skillsLower ? toSimplifiedZh(skillsLower) : '';

    const haystackLower = [
      entry.id,
      entry.monsterCategory ?? '',
      namesCombinedLower,
      entry.summary.en,
      entry.summary.zh,
      entry.summary.zhTw ?? '',
      locsLower,
      skillsLower,
      ...entry.searchKeywords,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const haystackSimp = toSimplifiedZh(haystackLower);

    // Strictly require Beast category for Tamed Beast Companions (never admit non-Beasts)
    const isBeastEligible = entry.monsterCategory === 'Beast';

    return {
      entry,
      originalIndex,
      nameEnLower,
      nameZhLower,
      nameZhTwLower,
      nameZhSimp,
      nameZhTwSimp,
      namesCombinedLower,
      namesCombinedSimp,
      aliasesLower,
      aliasesSimp,
      locsLower,
      locsSimp,
      skillsLower,
      skillsSimp,
      haystackLower,
      haystackSimp,
      isBeastEligible,
    };
  });

  poe2SpectreIndexCache.set(catalog, indexed);
  return indexed;
}

function isPoe2EntryRecommended(
  entry: SpectreCompanionEntry,
  selectorKind: 'poe2-spectre' | 'poe2-companion',
): boolean {
  return selectorKind === 'poe2-companion'
    ? Boolean(entry.recommendedBeast)
    : Boolean(entry.recommendedSpectre);
}

function getPoe2SpiritSortValue(
  entry: SpectreCompanionEntry,
  selectorKind: 'poe2-spectre' | 'poe2-companion',
  missingFallback: number,
): number {
  const val =
    selectorKind === 'poe2-companion' ? entry.poe2CompanionSpiritPct : entry.poe2SpectreSpirit;
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : missingFallback;
}

function scorePoe2QueryMatch(
  item: IndexedPoe2SpectreEntry,
  rawQuery: string,
  simpQuery: string,
  tokens: readonly string[],
  simpTokens: readonly string[],
): number {
  // Tier 0: Exact name / alias match
  if (
    item.nameEnLower === rawQuery ||
    item.nameZhLower === rawQuery ||
    item.nameZhTwLower === rawQuery ||
    item.nameZhSimp === simpQuery ||
    item.nameZhTwSimp === simpQuery ||
    item.aliasesLower.includes(rawQuery) ||
    item.aliasesSimp.includes(simpQuery)
  ) {
    return 0;
  }

  // Tier 1: Prefix name / alias match
  if (
    item.nameEnLower.startsWith(rawQuery) ||
    item.nameZhLower.startsWith(rawQuery) ||
    item.nameZhTwLower.startsWith(rawQuery) ||
    item.nameZhSimp.startsWith(simpQuery) ||
    item.nameZhTwSimp.startsWith(simpQuery) ||
    item.aliasesLower.some((a) => a.startsWith(rawQuery)) ||
    item.aliasesSimp.some((a) => a.startsWith(simpQuery))
  ) {
    return 1;
  }

  // Tier 2: Substring name / alias match (or all tokens contained in names)
  if (
    item.namesCombinedLower.includes(rawQuery) ||
    item.namesCombinedSimp.includes(simpQuery) ||
    tokens.every(
      (tok, i) =>
        item.namesCombinedLower.includes(tok) || item.namesCombinedSimp.includes(simpTokens[i]!),
    )
  ) {
    return 2;
  }

  // Tier 3: Skill name match
  if (
    item.skillsLower &&
    (item.skillsLower.includes(rawQuery) ||
      item.skillsSimp.includes(simpQuery) ||
      tokens.every(
        (tok, i) => item.skillsLower.includes(tok) || item.skillsSimp.includes(simpTokens[i]!),
      ))
  ) {
    return 3;
  }

  // Tier 4: Spawn location match
  if (
    item.locsLower &&
    (item.locsLower.includes(rawQuery) ||
      item.locsSimp.includes(simpQuery) ||
      tokens.every(
        (tok, i) => item.locsLower.includes(tok) || item.locsSimp.includes(simpTokens[i]!),
      ))
  ) {
    return 4;
  }

  // Tier 5: Summary / keyword / ID match
  return 5;
}

/**
 * Fast, pre-indexed search, filter, and sort helper for the full PoE 2 Spectre & Beast Companion catalog.
 * Uses a WeakMap cache keyed by catalog reference so typing triggers zero per-entry `toSimplifiedZh` work.
 */
export function searchPoe2SpectreCatalog(opts: Poe2SpectreSearchOptions): Poe2SpectreSearchResult {
  const {
    selectorKind,
    query = '',
    scope = 'all',
    category = 'all',
    role = 'all',
    sort = 'recommended',
    locale = 'zh-CN',
    catalog = getSpectreCompanionCatalog('poe2'),
  } = opts;

  const indexed = getOrBuildPoe2SpectreIndex(catalog);
  const rawQuery = query.trim().toLowerCase();
  const simpQuery = rawQuery ? toSimplifiedZh(rawQuery) : '';
  const tokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
  const simpTokens = tokens.map((tok) => toSimplifiedZh(tok));

  let totalEligible = 0;
  let recommendedCount = 0;
  const matched: Array<{ item: IndexedPoe2SpectreEntry; score: number }> = [];

  for (const item of indexed) {
    if (selectorKind === 'poe2-companion' && !item.isBeastEligible) continue;
    totalEligible += 1;
    const isRec = isPoe2EntryRecommended(item.entry, selectorKind);
    if (isRec) recommendedCount += 1;

    if (scope === 'recommended' && !isRec) continue;

    if (selectorKind === 'poe2-spectre' && category !== 'all') {
      if (item.entry.monsterCategory !== category) continue;
    }

    if (role === 'damage' && item.entry.role !== 'damage') continue;
    if (role === 'aura' && item.entry.role !== 'aura' && !item.entry.grantsPlayerBuff) continue;
    if (role === 'spell' && !item.entry.isSpell) continue;
    if (role === 'attack' && item.entry.isSpell) continue;

    if (tokens.length > 0) {
      let ok = true;
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i]!;
        const sTok = simpTokens[i]!;
        if (!item.haystackLower.includes(tok) && !item.haystackSimp.includes(sTok)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      matched.push({
        item,
        score: scorePoe2QueryMatch(item, rawQuery, simpQuery, tokens, simpTokens),
      });
    } else {
      matched.push({ item, score: 0 });
    }
  }

  matched.sort((a, b) => {
    const ea = a.item.entry;
    const eb = b.item.entry;

    if (sort === 'spirit-asc') {
      const sa = getPoe2SpiritSortValue(ea, selectorKind, Number.POSITIVE_INFINITY);
      const sb = getPoe2SpiritSortValue(eb, selectorKind, Number.POSITIVE_INFINITY);
      if (sa !== sb) return sa - sb;
    } else if (sort === 'spirit-desc') {
      const sa = getPoe2SpiritSortValue(ea, selectorKind, -1);
      const sb = getPoe2SpiritSortValue(eb, selectorKind, -1);
      if (sa !== sb) return sb - sa;
    } else if (sort === 'damage-desc') {
      if (ea.damageMult !== eb.damageMult) return eb.damageMult - ea.damageMult;
    } else if (sort === 'life-desc') {
      if (ea.lifeMult !== eb.lifeMult) return eb.lifeMult - ea.lifeMult;
    } else if (tokens.length > 0) {
      if (a.score !== b.score) return a.score - b.score;
    }

    const recA = isPoe2EntryRecommended(ea, selectorKind) ? 0 : 1;
    const recB = isPoe2EntryRecommended(eb, selectorKind) ? 0 : 1;
    if (recA !== recB) return recA - recB;

    if (tokens.length > 0 && a.score !== b.score) return a.score - b.score;

    const nameA = localizeText(ea.name, locale);
    const nameB = localizeText(eb.name, locale);
    if (sort !== 'recommended' && nameA !== nameB) {
      return nameA.localeCompare(nameB);
    }
    return a.item.originalIndex - b.item.originalIndex;
  });

  return {
    items: matched.map((m) => m.item.entry),
    totalEligible,
    recommendedCount,
  };
}

/**
 * Resolves the 1-based PoE 2 Spectre/Companion skill index displayed in the dropdown,
 * matching upstream PoB2 (`skillMinionSkill or 1`) and `selectPoe2SpectreSkill` in Calc.
 */
export function resolveDisplayedPoe2SpectreSkillIndex(
  skills: readonly Poe2SpectreSkillData[] | undefined,
  skillMinionSkill?: number,
): number {
  if (!skills || skills.length === 0) return 1;
  if (skillMinionSkill !== undefined && Number.isFinite(skillMinionSkill)) {
    return Math.max(1, Math.min(skills.length, Math.floor(skillMinionSkill)));
  }
  return 1;
}

const POE2_MONSTER_CATEGORY_LABELS: Readonly<
  Record<string, { zhCn: string; en: string; zhTw: string }>
> = {
  Beast: { zhCn: '野兽', en: 'Beast', zhTw: '野獸' },
  Humanoid: { zhCn: '人形', en: 'Humanoid', zhTw: '人形' },
  Undead: { zhCn: '不死', en: 'Undead', zhTw: '不死' },
  Demon: { zhCn: '恶魔', en: 'Demon', zhTw: '惡魔' },
  Construct: { zhCn: '构装', en: 'Construct', zhTw: '構裝' },
  Eldritch: { zhCn: '古灵', en: 'Eldritch', zhTw: '古靈' },
};

export function localizePoe2MonsterCategory(category: string | undefined, locale: Locale): string {
  if (!category) return '';
  const hit = POE2_MONSTER_CATEGORY_LABELS[category];
  if (!hit) return category;
  return uiText(locale, hit.zhCn, hit.en, hit.zhTw);
}

export function localizePoe2SpectreSkillName(skill: Poe2SpectreSkillData, locale: Locale): string {
  if (locale === 'zh-TW') {
    return skill.nameZhTw || skill.nameZh || skill.name;
  }
  if (locale === 'zh-CN') {
    return skill.nameZh || skill.name;
  }
  return skill.name;
}

export function localizePoe2SpawnLocations(
  entry: SpectreCompanionEntry,
  locale: Locale,
): readonly string[] {
  const locs = entry.spawnLocations;
  if (!locs) return [];
  if (locale === 'zh-TW') {
    return locs.zhTw?.length ? locs.zhTw : locs.zh?.length ? locs.zh : locs.en;
  }
  if (locale === 'zh-CN') {
    return locs.zh?.length ? locs.zh : locs.en;
  }
  return locs.en;
}
