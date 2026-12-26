import type { Locale, PassiveNode, TreeSpec } from '@webpob/core';
import { localizeStatLine, toSimplifiedZh } from '@webpob/i18n';

export type PassiveSearchMode = 'empty' | 'id' | 'text' | 'regex' | 'regex-fallback';

export interface CompiledPassiveSearch {
  mode: PassiveSearchMode;
  rawQuery: string;
  targetId?: number;
  q?: string;
  qSimp?: string;
  rawRegex?: RegExp;
  simpRegex?: RegExp;
  fallbackReason?: 'invalid' | 'unsafe';
}

export interface PassiveSearchEntry {
  node: PassiveNode;
  raw: string;
  simp: string;
}

export interface PassiveSearchIndexOptions {
  nodeOverrides?: TreeSpec['nodeOverrides'];
  attributeOverrides?: TreeSpec['attributeOverrides'];
  masteryEffects?: TreeSpec['masteryEffects'];
  /** Optional localized display names for a `nodeOverrides` entry (e.g. Tattoo/Runegraft CN/TW titles). */
  resolveOverrideNames?: (override: NonNullable<TreeSpec['nodeOverrides']>[number]) => readonly string[];
}

const zhCnStatCache = new Map<string, string>();
const zhTwStatCache = new Map<string, string>();
// Guard all localized name and stat fields so late overlays or in-place edits invalidate cleanly.
const baseEntries = new WeakMap<PassiveNode, {
  entry: PassiveSearchEntry;
  nameEn: string;
  nameZh: string;
  nameZhTw: PassiveNode['name']['zhTw'];
  stats: readonly string[];
  statsZh: PassiveNode['statsZh'];
  statsZhTw: PassiveNode['statsZhTw'];
}>();

function cachedLocalizeStat(stat: string, locale: 'zh-CN' | 'zh-TW'): string {
  const cache = locale === 'zh-TW' ? zhTwStatCache : zhCnStatCache;
  let hit = cache.get(stat);
  if (hit === undefined) {
    hit = localizeStatLine(stat, locale);
    cache.set(stat, hit);
  }
  return hit;
}

const ATTR_SEARCH_LABELS: Record<'str' | 'dex' | 'int', { en: string; zh: string }> = {
  str: { en: 'Strength', zh: '力量' },
  dex: { en: 'Dexterity', zh: '敏捷' },
  int: { en: 'Intelligence', zh: '智慧' },
};

function expandStatsMultilingual(
  stats: readonly string[],
  statsZh?: readonly string[],
  statsZhTw?: readonly string[],
): string[] {
  const cn =
    statsZh && statsZh.length > 0
      ? statsZh
      : stats.map((stat) => cachedLocalizeStat(stat, 'zh-CN'));
  const tw =
    statsZhTw && statsZhTw.length > 0
      ? statsZhTw
      : stats.map((stat) => cachedLocalizeStat(stat, 'zh-TW'));
  const lines = [...stats, ...cn, ...tw];
  // Search the visible description too when source data contains PoE inline links.
  return [...new Set([...lines, ...lines.map(line => localizeStatLine(line, 'en'))])];
}

function buildEffectiveNodeParts(
  node: PassiveNode,
  options?: PassiveSearchIndexOptions,
  chosenMastery?: string,
): string[] {
  const parts: string[] = [`#${node.id}`];

  // 1. PoE 1 Tattoo / Runegraft or PoE 2 explicit nodeOverrides replace the original name & stats.
  const override = options?.nodeOverrides?.[node.id];
  if (override) {
    if (override.name) parts.push(override.name);
    if (options?.resolveOverrideNames) {
      parts.push(...options.resolveOverrideNames(override));
    }
    parts.push(...expandStatsMultilingual(override.stats));
    return parts;
  }

  // 2. PoE 2 selectable "+N to any Attribute" travel-node overrides replace the generic attribute stat.
  const chosenAttr = options?.attributeOverrides?.[node.id];
  if (chosenAttr) {
    const label = ATTR_SEARCH_LABELS[chosenAttr];
    const hasAnyAttrStat = node.stats.some((s) => /^\+\d+\s+to\s+any\s+Attribute$/i.test(s.trim()));
    if (hasAnyAttrStat) {
      parts.push(label.en, label.zh, node.name.en, node.name.zh, node.name.zhTw ?? '');
      for (let i = 0; i < node.stats.length; i++) {
        const line = node.stats[i]!;
        const match = line.trim().match(/^\+(\d+)\s+to\s+any\s+Attribute$/i);
        if (match) {
          parts.push(`+${match[1]} to ${label.en}`, `+${match[1]} ${label.zh}`);
        } else {
          parts.push(
            ...expandStatsMultilingual(
              [line],
              node.statsZh?.[i] ? [node.statsZh[i]!] : undefined,
              node.statsZhTw?.[i] ? [node.statsZhTw[i]!] : undefined,
            ),
          );
        }
      }
      return parts;
    }
  }

  // 3. Base node name + stats (including cached TW fallback across all locales).
  parts.push(
    node.name.en,
    node.name.zh,
    node.name.zhTw ?? '',
    ...expandStatsMultilingual(node.stats, node.statsZh, node.statsZhTw),
  );

  // 4. Unselected multiple-choice nodes preview every candidate; a selection narrows the index.
  if (!chosenMastery?.trim() && node.variantEffects?.length) {
    const baseStats = new Set(expandStatsMultilingual(node.stats, node.statsZh, node.statsZhTw));
    for (const variant of node.variantEffects) {
      parts.push(
        variant.name.en,
        variant.name.zh,
        variant.name.zhTw ?? '',
        ...expandStatsMultilingual(variant.stats, variant.statsZh, variant.statsZhTw)
          .filter((line) => !baseStats.has(line)),
      );
    }
  }

  // 5. Selected variant effect or regular mastery effect text.
  if (chosenMastery) {
    const trimmedChoice = chosenMastery.trim();
    const matchedVariant = node.variantEffects?.find(
      (v) => String(v.id) === trimmedChoice || v.name.en === trimmedChoice,
    );
    if (matchedVariant) {
      parts.push(
        matchedVariant.name.en,
        matchedVariant.name.zh,
        matchedVariant.name.zhTw ?? '',
        ...expandStatsMultilingual(matchedVariant.stats, matchedVariant.statsZh, matchedVariant.statsZhTw),
      );
    } else if (node.masteryEffects && node.masteryEffects.length > 0) {
      const matchedEffect = node.masteryEffects.find(
        (eff) =>
          String(eff.id) === trimmedChoice ||
          eff.stats.join('\n').trim() === trimmedChoice ||
          eff.stats.some((s) => s.trim() === trimmedChoice),
      );
      if (matchedEffect) {
        parts.push(
          ...expandStatsMultilingual(
            matchedEffect.stats,
            matchedEffect.statsZh,
            matchedEffect.statsZhTw,
          ),
        );
      } else {
        parts.push(...expandStatsMultilingual([trimmedChoice]));
      }
    } else {
      parts.push(...expandStatsMultilingual([trimmedChoice]));
    }
  }

  return parts;
}

const EXACT_ID_RE = /^#(\d+)$/;
const SLASH_REGEX_RE = /^\/(.+)\/([gimsuy]*)$/;
const REGEX_META_RE = /[\\^$.*+?()[\]{}|]/;
const QUANTIFIER_BRACE_RE = /^\{(\d+)(?:,(\d*))?\}/;

const MAX_REGEX_PATTERN_LENGTH = 160;
const MAX_REGEX_GROUP_DEPTH = 6;
const MAX_REGEX_QUANTIFIER_REPEAT = 50;
const MAX_REGEX_WILDCARD_UNBOUNDED = 6;
const REGEX_SCAN_BUDGET_MS = 80;

interface GroupFrame {
  hasQuantifier: boolean;
  hasAlternation: boolean;
}

/**
 * Rejects patterns that are excessively long, deeply nested, or contain
 * catastrophic backtracking (ReDoS) constructs such as nested quantifiers,
 * quantified alternations, excessive `{m,n}` repeat bounds, backreferences,
 * or adjacent unescaped quantifiers. Leaves syntax errors (e.g. unclosed `[`
 * or `(`) unflagged so `compilePassiveSearchQuery` classifies them as `'invalid'`.
 */
export function isUnsafeRegexPattern(pattern: string): boolean {
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) return true;

  const groupStack: GroupFrame[] = [];
  let inCharClass = false;
  let lastToken: 'none' | 'atom' | 'wildcard' | 'group' | 'quantifier' = 'none';
  let lastQuantifierLazy = false;
  let lastClosedGroup: GroupFrame | null = null;
  let unboundedWildcards = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;

    if (ch === '\\') {
      if (i + 1 >= pattern.length) {
        // Trailing backslash — syntax error, let RegExp report 'invalid'.
        break;
      }
      const next = pattern[i + 1]!;
      if (!inCharClass && ((next >= '1' && next <= '9') || next === 'k')) {
        // Backreferences can cause exponential backtracking.
        return true;
      }
      i++;
      if (!inCharClass) {
        lastToken = next === 'b' || next === 'B' ? 'none' : 'atom';
        lastClosedGroup = null;
        lastQuantifierLazy = false;
      }
      continue;
    }

    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
        lastToken = 'atom';
        lastClosedGroup = null;
        lastQuantifierLazy = false;
      }
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      continue;
    }

    if (ch === '(') {
      if (groupStack.length + 1 > MAX_REGEX_GROUP_DEPTH) return true;
      groupStack.push({ hasQuantifier: false, hasAlternation: false });
      lastToken = 'none';
      lastClosedGroup = null;
      lastQuantifierLazy = false;

      // Skip non-capturing / lookaround / named-group prefix after `(?`.
      if (i + 1 < pattern.length && pattern[i + 1] === '?') {
        const mod = pattern[i + 2];
        if (mod === ':' || mod === '=' || mod === '!') {
          i += 2;
        } else if (mod === '<') {
          const mod2 = pattern[i + 3];
          if (mod2 === '=' || mod2 === '!') {
            i += 3;
          } else {
            const closeIdx = pattern.indexOf('>', i + 3);
            if (closeIdx !== -1) {
              i = closeIdx;
            } else {
              i += 2;
            }
          }
        }
      }
      continue;
    }

    if (ch === ')') {
      const closed = groupStack.pop();
      if (!closed) {
        // Unmatched `)` — syntax error, let RegExp report 'invalid'.
        lastToken = 'none';
        lastClosedGroup = null;
        lastQuantifierLazy = false;
        continue;
      }
      if (groupStack.length > 0) {
        const parent = groupStack[groupStack.length - 1]!;
        if (closed.hasQuantifier) parent.hasQuantifier = true;
        if (closed.hasAlternation) parent.hasAlternation = true;
      }
      lastClosedGroup = closed;
      lastToken = 'group';
      lastQuantifierLazy = false;
      continue;
    }

    if (ch === '|') {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1]!.hasAlternation = true;
      }
      lastToken = 'none';
      lastClosedGroup = null;
      lastQuantifierLazy = false;
      continue;
    }

    if (ch === '^' || ch === '$') {
      lastToken = 'none';
      lastClosedGroup = null;
      lastQuantifierLazy = false;
      continue;
    }

    let isQuantifier = false;
    let isRepeating = false;
    let isUnbounded = false;
    let maxRepeat = 1;

    if (ch === '*' || ch === '+') {
      isQuantifier = true;
      isRepeating = true;
      isUnbounded = true;
      maxRepeat = Infinity;
    } else if (ch === '?') {
      if (lastToken === 'quantifier') {
        if (lastQuantifierLazy) return true;
        lastQuantifierLazy = true;
        continue;
      }
      isQuantifier = true;
      isRepeating = false;
      isUnbounded = false;
      maxRepeat = 1;
    } else if (ch === '{') {
      const match = QUANTIFIER_BRACE_RE.exec(pattern.slice(i));
      if (match) {
        const min = Number(match[1]);
        const hasComma = match[0].includes(',');
        const max = hasComma ? (match[2] === '' ? Infinity : Number(match[2])) : min;
        if (
          min > MAX_REGEX_QUANTIFIER_REPEAT ||
          (Number.isFinite(max) && max > MAX_REGEX_QUANTIFIER_REPEAT)
        ) {
          return true;
        }
        isQuantifier = true;
        isRepeating = max > 1;
        isUnbounded = !Number.isFinite(max);
        maxRepeat = max;
        i += match[0].length - 1;
      }
    }

    if (isQuantifier) {
      if (lastToken === 'quantifier') {
        // Adjacent unescaped quantifiers (e.g. `a++`, `a+*`, `a*{2}`).
        return true;
      }
      if (lastToken === 'wildcard' && isUnbounded) {
        unboundedWildcards++;
        if (unboundedWildcards > MAX_REGEX_WILDCARD_UNBOUNDED) {
          return true;
        }
      }
      if (lastToken === 'group' && lastClosedGroup && isRepeating) {
        if (lastClosedGroup.hasQuantifier) {
          return true;
        }
        if (lastClosedGroup.hasAlternation && (isUnbounded || maxRepeat > 3)) {
          return true;
        }
      }
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1]!.hasQuantifier = true;
      }
      lastToken = 'quantifier';
      lastQuantifierLazy = false;
      lastClosedGroup = null;
      continue;
    }

    lastToken = ch === '.' ? 'wildcard' : 'atom';
    lastClosedGroup = null;
    lastQuantifierLazy = false;
  }

  return false;
}

/**
 * Compiles a passive-tree search query once per keystroke into an exact ID,
 * plain-text, safe multi-line regex, or graceful plain-text fallback matcher.
 */
export function compilePassiveSearchQuery(rawQuery: string): CompiledPassiveSearch {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { mode: 'empty', rawQuery };
  }

  const exactIdMatch = EXACT_ID_RE.exec(trimmed);
  if (exactIdMatch) {
    return {
      mode: 'id',
      rawQuery,
      targetId: Number(exactIdMatch[1]),
    };
  }

  const q = trimmed.toLowerCase();
  const qSimp = toSimplifiedZh(q);

  const slashMatch = SLASH_REGEX_RE.exec(trimmed);
  const pattern = slashMatch ? slashMatch[1]! : trimmed;
  const isRegexQuery = Boolean(slashMatch) || REGEX_META_RE.test(trimmed);

  if (!isRegexQuery) {
    return {
      mode: 'text',
      rawQuery,
      q,
      qSimp,
    };
  }

  if (isUnsafeRegexPattern(pattern)) {
    return {
      mode: 'regex-fallback',
      rawQuery,
      q,
      qSimp,
      fallbackReason: 'unsafe',
    };
  }

  let rawRegex: RegExp;
  try {
    rawRegex = new RegExp(pattern, 'im');
  } catch {
    return {
      mode: 'regex-fallback',
      rawQuery,
      q,
      qSimp,
      fallbackReason: 'invalid',
    };
  }

  const patternSimp = toSimplifiedZh(pattern);
  let simpRegex: RegExp | undefined;
  if (patternSimp !== pattern) {
    try {
      simpRegex = new RegExp(patternSimp, 'im');
    } catch {
      simpRegex = undefined;
    }
  }

  return {
    mode: 'regex',
    rawQuery,
    q,
    qSimp,
    rawRegex,
    simpRegex,
  };
}

/**
 * Precompute lowercased, newline-delimited, and simplified-Chinese search
 * haystacks once per unmodified node across locales and mounts, avoiding
 * `localizeStatLine` and `toSimplifiedZh` across all ~5,000 passive nodes on
 * every keystroke. Joining lines with `\n` keeps regex anchors (`^`, `$`) and
 * `.` wildcards scoped to individual names and stat lines.
 */
export function buildPassiveSearchIndex(
  nodes: readonly PassiveNode[],
  _locale: Locale = 'en',
  options?: PassiveSearchIndexOptions,
): PassiveSearchEntry[] {
  const entries: PassiveSearchEntry[] = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const chosenMastery = node.kind === 'mastery' || node.variantEffects?.length
      ? options?.masteryEffects?.[node.id] : undefined;
    const customized = options?.nodeOverrides?.[node.id] || options?.attributeOverrides?.[node.id] || chosenMastery;
    if (!customized) {
      const cached = baseEntries.get(node);
      if (
        cached &&
        cached.nameEn === node.name.en &&
        cached.nameZh === node.name.zh &&
        cached.nameZhTw === node.name.zhTw &&
        cached.stats === node.stats &&
        cached.statsZh === node.statsZh &&
        cached.statsZhTw === node.statsZhTw
      ) {
        entries[i] = cached.entry;
        continue;
      }
    }
    const raw = buildEffectiveNodeParts(node, options, chosenMastery)
      .filter(Boolean)
      .join('\n')
      .toLowerCase();
    const entry = { node, raw, simp: toSimplifiedZh(raw) };
    entries[i] = entry;
    if (!customized) {
      baseEntries.set(node, {
        entry,
        nameEn: node.name.en,
        nameZh: node.name.zh,
        nameZhTw: node.name.zhTw,
        stats: node.stats,
        statsZh: node.statsZh,
        statsZhTw: node.statsZhTw,
      });
    }
  }
  return entries;
}

export function matchesPassiveSearchEntry(
  entry: PassiveSearchEntry,
  q: string,
  qSimp: string,
): boolean {
  if (entry.raw.includes(q)) return true;
  if (qSimp !== q) return entry.simp.includes(qSimp);
  return entry.simp !== entry.raw && entry.simp.includes(qSimp);
}

export function matchesCompiledPassiveSearch(
  entry: PassiveSearchEntry,
  compiled: CompiledPassiveSearch,
): boolean {
  switch (compiled.mode) {
    case 'empty':
      return false;
    case 'id':
      return entry.node.id === compiled.targetId;
    case 'regex': {
      const { rawRegex, simpRegex } = compiled;
      if (!rawRegex) return false;
      if (rawRegex.test(entry.raw)) return true;
      if (simpRegex) return simpRegex.test(entry.simp);
      return entry.simp !== entry.raw && rawRegex.test(entry.simp);
    }
    case 'text':
    case 'regex-fallback': {
      const { q, qSimp } = compiled;
      if (!q || !qSimp) return false;
      return matchesPassiveSearchEntry(entry, q, qSimp);
    }
  }
}

export function filterPassiveSearchIndex(
  entries: readonly PassiveSearchEntry[],
  rawQuery: string,
): PassiveNode[] {
  const compiled = compilePassiveSearchQuery(rawQuery);
  if (compiled.mode === 'empty') return [];

  if (compiled.mode === 'id') {
    const exact: PassiveNode[] = [];
    for (let i = 0; i < entries.length; i++) {
      const node = entries[i]!.node;
      if (node.id === compiled.targetId) exact.push(node);
    }
    return exact;
  }

  if (compiled.mode === 'regex') {
    const matches: PassiveNode[] = [];
    const t0 = performance.now();
    for (let i = 0; i < entries.length; i++) {
      if (i > 0 && (i & 255) === 0 && performance.now() - t0 > REGEX_SCAN_BUDGET_MS) {
        return matches;
      }
      const entry = entries[i]!;
      if (matchesCompiledPassiveSearch(entry, compiled)) {
        matches.push(entry.node);
      }
    }
    return matches;
  }

  const q = compiled.q!;
  const qSimp = compiled.qSimp!;
  const matches: PassiveNode[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (matchesPassiveSearchEntry(entry, q, qSimp)) {
      matches.push(entry.node);
    }
  }
  return matches;
}
