import type { GameId, GemDefinition, Locale } from '@webpob/core';
import { localizeText, toSimplifiedZh } from '@webpob/i18n';
import type { GemClassFilterId, GemClassFilterOption } from './gemClassContract';

export type { GemClassFilterId, GemClassFilterOption } from './gemClassContract';

export type GemCategoryFilter = 'all' | 'active' | 'support';

export interface GemSearchResult {
  items: GemDefinition[];
  totalMatched: number;
  totalActive: number;
  totalSupport: number;
  /** Per-class matching counts (after text query + category filter), keyed by `'all'` and canonical class IDs. */
  classCounts: Record<string, number>;
  /** Total gems matching the query + category across `'all'` classes (useful when an active classFilter yields 0 results). */
  totalAcrossClasses: number;
}

export function getGemClassFilterOptions(game: GameId, locale: Locale): GemClassFilterOption[] {
  const allLabel = locale === 'en' ? 'All Classes' : locale === 'zh-TW' ? '全部流派' : '全部流派';
  void game;
  return [{ id: 'all', label: allLabel, shortLabel: allLabel, colors: ['white'] }];
}

export function gemMatchesClassFilter(
  gem: GemDefinition,
  classFilter: GemClassFilterId,
  game?: GameId,
): boolean {
  void game;
  if (!classFilter || classFilter === 'all') return true;
  return Boolean(gem.gemClasses?.includes(classFilter));
}

export function resolveGemArchetypeBadge(gem: GemDefinition, locale: Locale): string | null {
  void locale;
  return gem.uncutTier ? `T${gem.uncutTier}` : null;
}

const ZH_TAG_ALIASES: Record<string, string[]> = {
  '法术': ['spell'],
  '攻击': ['attack'],
  '投射物': ['projectile'],
  '火焰': ['fire'],
  '冰霜': ['cold'],
  '闪电': ['lightning'],
  '混沌': ['chaos'],
  '物理': ['physical'],
  '元素': ['elemental', 'fire', 'cold', 'lightning'],
  '召唤': ['minion'],
  '图腾': ['totem'],
  '光环': ['aura'],
  '诅咒': ['curse', 'hex', 'mark'],
  '近战': ['melee'],
  '弓': ['bow'],
  '法杖': ['wand'],
  '范围': ['aoe', 'area'],
  '持续': ['duration', 'dot'],
  '触发': ['trigger', 'meta'],
  '位移': ['movement', 'travel'],
  '战吼': ['warcry'],
  '暴击': ['critical'],
  '陷阱': ['trap'],
  '地雷': ['mine'],
  '捷': ['herald'],
  '精魂': ['spirit', 'persistent'],
  '灵体': ['minion', 'spectre'],
  '幽魂': ['minion', 'spectre'],
  '伙伴': ['companion', 'minion'],
  '盟友': ['companion', 'minion'],
  '野兽': ['companion', 'minion'],
};

const GEM_SEARCH_SYNONYMS: Record<string, string[]> = {
  poe2_summonspectre: ['bind spectre', '绑定灵体', '束缚幽魂'],
  poe2_summonbeast: ['companion', 'beast companion', 'tame beast', '野兽伙伴', '驯服伙伴'],
  poe2_tamebeast: ['companion', 'beast companion', '野兽伙伴'],
  poe1_raisespectre: ['spectre', '灵体', '幽魂'],
};

function expandToken(token: string): string[] {
  const simplified = toSimplifiedZh(token);
  const aliases = ZH_TAG_ALIASES[token] ?? ZH_TAG_ALIASES[simplified];
  const base = simplified !== token ? [token, simplified] : [token];
  return aliases ? [...base, ...aliases] : base;
}

function scoreGemMatch(
  gem: GemDefinition,
  rawQuery: string,
  tokens: string[],
  locale: Locale,
  preferActive: boolean,
): number | null {
  const en = gem.name.en.toLowerCase();
  const zh = gem.name.zh.toLowerCase();
  const zhTw = (gem.name.zhTw ?? '').toLowerCase();
  const primary = localizeText(gem.name, locale).toLowerCase();
  const extraSynonyms = (GEM_SEARCH_SYNONYMS[gem.id] ?? []).map((s) => s.toLowerCase());
  const secondaries = [en, zh, zhTw, ...extraSynonyms].filter((s) => s && s !== primary);
  const tagsLower = gem.tags.map((tag) => tag.toLowerCase());

  if (tokens.length === 0) {
    // Unfiltered default order: optionally prioritize active skills first, then alphabetical/primary
    const catScore = preferActive ? (gem.category === 'active' ? 0 : 100) : gem.category === 'active' ? 0 : 10;
    return catScore;
  }

  // Every token must match name (ZH-CN / ZH-TW / EN) or tag (including Chinese tag alias)
  let tokenScore = 0;
  for (const tok of tokens) {
    const candidates = expandToken(tok);
    let bestTok = Infinity;
    for (const c of candidates) {
      if (primary === c) bestTok = Math.min(bestTok, 0);
      else if (secondaries.some((s) => s === c)) bestTok = Math.min(bestTok, 2);
      else if (primary.startsWith(c)) bestTok = Math.min(bestTok, 5);
      else if (secondaries.some((s) => s.startsWith(c))) bestTok = Math.min(bestTok, 8);
      else if (primary.includes(c)) bestTok = Math.min(bestTok, 15);
      else if (secondaries.some((s) => s.includes(c))) bestTok = Math.min(bestTok, 20);
      else if (tagsLower.some((t) => t === c)) bestTok = Math.min(bestTok, 30);
      else if (tagsLower.some((t) => t.includes(c))) bestTok = Math.min(bestTok, 40);
    }
    if (bestTok === Infinity) return null;
    tokenScore += bestTok;
  }

  // Bonus for matching the full query string directly
  if (primary === rawQuery || secondaries.some((s) => s === rawQuery)) tokenScore -= 50;
  else if (primary.startsWith(rawQuery) || secondaries.some((s) => s.startsWith(rawQuery))) tokenScore -= 20;
  else if (primary.includes(rawQuery) || secondaries.some((s) => s.includes(rawQuery))) tokenScore -= 8;

  // Mild tie-breaker favoring active skills when the group has no active gem yet
  if (preferActive && gem.category === 'active') tokenScore -= 3;
  return tokenScore;
}

export function searchGemsCatalog(
  gems: GemDefinition[],
  query: string,
  options: {
    category?: GemCategoryFilter;
    classFilter?: GemClassFilterId;
    game?: GameId;
    locale?: Locale;
    limit?: number;
    preferActive?: boolean;
  } = {},
): GemSearchResult {
  const {
    category = 'all',
    classFilter = 'all',
    game,
    locale = 'zh-CN',
    limit = 80,
    preferActive = false,
  } = options;
  const rawQuery = query.trim().toLowerCase();
  const tokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];

  const matched: Array<{ gem: GemDefinition; score: number }> = [];
  let totalActive = 0;
  let totalSupport = 0;
  let totalAcrossClasses = 0;
  const classCounts: Record<string, number> = { all: 0 };

  for (const gem of gems) {
    const score = scoreGemMatch(gem, rawQuery, tokens, locale, preferActive);
    if (score === null) continue;
    const catMatches = category === 'all' || gem.category === category;
    if (catMatches) {
      totalAcrossClasses++;
      classCounts.all = (classCounts.all ?? 0) + 1;
      for (const cls of gem.gemClasses ?? []) {
        classCounts[cls] = (classCounts[cls] ?? 0) + 1;
      }
    }
    if (!gemMatchesClassFilter(gem, classFilter, game)) continue;
    if (gem.category === 'active') totalActive++;
    else totalSupport++;
    if (catMatches) {
      matched.push({ gem, score });
    }
  }

  matched.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const aName = localizeText(a.gem.name, locale);
    const bName = localizeText(b.gem.name, locale);
    return aName.localeCompare(bName, locale);
  });

  return {
    items: matched.slice(0, limit).map((m) => m.gem),
    totalMatched: matched.length,
    totalActive,
    totalSupport,
    classCounts,
    totalAcrossClasses,
  };
}
