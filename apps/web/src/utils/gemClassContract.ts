import type { GameId, GemDefinition, Locale } from '@webpob/core';

export type GemClassFilterId = 'all' | string;

export interface GemClassFilterOption {
  /** `'all'` or canonical class ID matching `build.classId` (e.g. `'Sorceress'`, `'Monk'`, `'Marauder'`). */
  id: GemClassFilterId;
  /** Full localized pill label (e.g. `'魔巫·元素'` / `'Sorceress · Elemental'`). */
  label: string;
  /** Compact class-only localized label (e.g. `'魔巫'` / `'Sorceress'`). */
  shortLabel: string;
  /** Localized weapon/magic school or attribute archetype subtitle (e.g. `'元素'`, `'细杖'`, `'力敏'`). */
  archetypeLabel?: string;
  /** Attribute color indicator(s) matching in-game gem socket/attribute affinity. */
  colors: ReadonlyArray<'red' | 'green' | 'blue' | 'white'>;
}

export interface GemClassSearchExtension {
  classFilter?: GemClassFilterId;
  game?: GameId;
}

export type GetGemClassFilterOptionsFn = (
  game: GameId,
  locale: Locale,
) => GemClassFilterOption[];

export type GemMatchesClassFilterFn = (
  gem: GemDefinition,
  classFilter: GemClassFilterId,
  game?: GameId,
) => boolean;

export type ResolveGemArchetypeBadgeFn = (
  gem: GemDefinition,
  locale: Locale,
) => string | null;
