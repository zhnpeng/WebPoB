import type { Locale, PassiveNode, TreeSpec } from '@webpob/core';
import { localizeStatLine, toSimplifiedZh } from '@webpob/i18n';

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
  return [...stats, ...cn, ...tw];
}

function buildEffectiveNodeParts(
  node: PassiveNode,
  options?: PassiveSearchIndexOptions,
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

  // 4. Selected Warband variant effect or regular mastery effect text.
  const chosenMastery = options?.masteryEffects?.[node.id];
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

/**
 * Precompute lowercased and simplified-Chinese search haystacks once per
 * tree/build-override/locale revision instead of re-running `localizeStatLine`
 * and `toSimplifiedZh` across all ~5,000 passive nodes on every keystroke.
 */
export function buildPassiveSearchIndex(
  nodes: readonly PassiveNode[],
  _locale: Locale = 'en',
  options?: PassiveSearchIndexOptions,
): PassiveSearchEntry[] {
  const entries: PassiveSearchEntry[] = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const raw = buildEffectiveNodeParts(node, options).join(' ').toLowerCase();
    entries[i] = {
      node,
      raw,
      simp: toSimplifiedZh(raw),
    };
  }
  return entries;
}

export function matchesPassiveSearchEntry(
  entry: PassiveSearchEntry,
  q: string,
  qSimp: string,
): boolean {
  return entry.raw.includes(q) || entry.simp.includes(qSimp);
}

export function filterPassiveSearchIndex(
  entries: readonly PassiveSearchEntry[],
  rawQuery: string,
): PassiveNode[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const exactIdMatch = q.match(/^#(\d+)$/);
  if (exactIdMatch) {
    const targetId = Number(exactIdMatch[1]);
    const exact: PassiveNode[] = [];
    for (let i = 0; i < entries.length; i++) {
      const node = entries[i]!.node;
      if (node.id === targetId) exact.push(node);
    }
    return exact;
  }
  const qSimp = toSimplifiedZh(q);
  const matches: PassiveNode[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (matchesPassiveSearchEntry(entry, q, qSimp)) {
      matches.push(entry.node);
    }
  }
  return matches;
}
