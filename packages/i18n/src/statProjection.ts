import type { EquipmentSlotId, GameId, Locale } from '@webpob/core';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from './normalizer.js';

export interface StatProjectionInput {
  readonly game: GameId;
  readonly treeVersion: string;
  readonly locale: Locale;
  readonly kind: 'item' | 'custom' | 'tree';
  readonly rawLine: string;
  readonly slot?: EquipmentSlotId;
  readonly tags?: readonly string[];
}

export interface StatProjection extends StatProjectionInput {
  readonly canonicalEn: string;
  readonly matchTier: 'english' | 'alias' | 'localized' | 'unmatched';
  readonly prefixTags: readonly string[];
  readonly suffixTags: readonly string[];
  readonly tags: readonly string[];
  readonly idempotent: boolean;
}

/**
 * Project one occurrence (possibly a wrapped description) without assigning
 * buckets or combining equal rolls. Version and locale identify the source.
 * The normalizer uses the game's currently registered catalogs. English
 * pass-through does not imply that a calculator or trade filter exists.
 */
export function projectStatLine(input: StatProjectionInput): StatProjection {
  const { rawLine, game, kind } = input;
  const prefix = rawLine.match(/^(?:\s*\{(?:rune|crafted|fractured|desecrated)\})+/i)?.[0] ?? '';
  const rest = rawLine.slice(prefix.length);
  const suffix = rest.match(/(?:\{(?:rune|crafted|fractured|desecrated)\}\s*)+$/i)?.[0] ?? '';
  const prefixTags = prefix.match(/\{[^}]+\}/g) ?? [];
  const suffixTags = suffix.match(/\{[^}]+\}/g) ?? [];
  const body = rest.slice(0, rest.length - suffix.length);
  const normalize = (line: string) => game === 'poe2' && kind !== 'tree'
    ? normalizeStatLineToPoe2En(line, { target: 'import', item: kind === 'item' })
    : normalizeStatLineToEn(line, game);
  const result = normalize(body);
  const unmatched = !result.trim() || /\p{Script=Han}/u.test(result) || /^\s*(?:#|\/\/)/.test(body);
  const canonicalEn = unmatched ? body : result;
  return {
    ...input, canonicalEn, prefixTags, suffixTags,
    tags: [...(input.tags ?? []), ...prefixTags, ...suffixTags],
    matchTier: unmatched ? 'unmatched' : /\p{Script=Han}/u.test(body) ? 'localized'
      : result === body.trim() ? 'english' : 'alias',
    idempotent: normalize(canonicalEn) === canonicalEn,
  };
}
