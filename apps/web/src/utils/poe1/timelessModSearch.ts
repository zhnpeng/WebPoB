import type { Locale } from '@webpob/core';
import type { SearchableTimelessMod } from '@webpob/calc';

/**
 * Multi-token bilingual filter & relevance ranker for Timeless Jewel target affixes.
 * Every whitespace-separated token must match the affix's cross-locale searchText (EN/zh-CN/zh-TW/id).
 */
export function filterTimelessTargetMods(
  mods: readonly SearchableTimelessMod[],
  rawQuery: string,
  locale: Locale,
): SearchableTimelessMod[] {
  const normalized = rawQuery.trim().toLocaleLowerCase(locale);
  if (!normalized) return [...mods];

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...mods];

  const scored: Array<{ mod: SearchableTimelessMod; rank: number; index: number }> = [];
  for (let index = 0; index < mods.length; index++) {
    const mod = mods[index]!;
    const haystack = mod.searchText.toLocaleLowerCase(locale);
    if (!tokens.every(token => haystack.includes(token))) continue;

    const displayLower = mod.displayName.toLocaleLowerCase(locale);
    const statsLower = mod.statLines.join(' ').toLocaleLowerCase(locale);

    let rank = 4;
    if (displayLower.startsWith(normalized)) {
      rank = 0;
    } else if (displayLower.includes(normalized)) {
      rank = 1;
    } else if (tokens.every(token => displayLower.includes(token))) {
      rank = 2;
    } else if (statsLower.includes(normalized)) {
      rank = 3;
    }
    scored.push({ mod, rank, index });
  }

  scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return scored.map(entry => entry.mod);
}

/**
 * Returns a secondary stat summary only when statLines carry detail beyond displayName
 * (e.g. Elegant Hubris / Abyssal notables whose title differs from their modifier text).
 */
export function getTimelessModSubtitle(mod: SearchableTimelessMod): string | null {
  const joined = mod.statLines.join(' · ').trim();
  if (!joined) return null;
  if (joined.toLowerCase() === mod.displayName.trim().toLowerCase()) return null;
  return joined;
}
