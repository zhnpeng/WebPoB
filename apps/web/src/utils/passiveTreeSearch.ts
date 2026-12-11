import type { Locale, PassiveNode } from '@webpob/core';
import { localizeStatLine, toSimplifiedZh } from '@webpob/i18n';

export interface PassiveSearchEntry {
  node: PassiveNode;
  raw: string;
  simp: string;
}

/**
 * Precompute lowercased and simplified-Chinese search haystacks once per
 * tree/locale revision instead of re-running `localizeStatLine` and
 * `toSimplifiedZh` across all ~5,000 passive nodes on every keystroke.
 */
export function buildPassiveSearchIndex(
  nodes: readonly PassiveNode[],
  locale: Locale,
): PassiveSearchEntry[] {
  const entries: PassiveSearchEntry[] = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const statsZh =
      node.statsZh && node.statsZh.length > 0
        ? node.statsZh
        : node.stats.map((stat) => localizeStatLine(stat, 'zh-CN'));
    // Avoid running ~10,000 zh-TW fallback localizations in zh-CN/en sessions
    // when the zh-TW overlay has not been loaded; still index official statsZhTw
    // whenever present, and fall back when actively browsing in zh-TW.
    const statsZhTw =
      node.statsZhTw && node.statsZhTw.length > 0
        ? node.statsZhTw
        : locale === 'zh-TW'
          ? node.stats.map((stat) => localizeStatLine(stat, 'zh-TW'))
          : [];
    const raw = [
      `#${node.id}`,
      node.name.en,
      node.name.zh,
      node.name.zhTw ?? '',
      ...node.stats,
      ...statsZh,
      ...statsZhTw,
    ]
      .join(' ')
      .toLowerCase();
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
