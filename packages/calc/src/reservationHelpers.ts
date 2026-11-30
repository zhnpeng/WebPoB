/** Shared item-line normalization and modifier scaling for reservation domains. */
import { type Item, type Mod, type ModType } from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { ModDB } from './modDb.js';

export function stripPobTags(line: string): string {
  return normalizeStatLineToEn(line.replace(/\{[^}]*\}/g, '').trim()).trim();
}

export function mkMod(
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags = 0,
  keywordFlags = 0,
): Mod {
  return { name, type, value, flags, keywordFlags, source };
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function hasStatSource(
  db: ModDB,
  statName: string,
  type: ModType,
  sourceSubstr: string,
): boolean {
  const needle = sourceSubstr.toLowerCase();
  return db
    .calcStat(statName)
    .sources.some((s) => s.type === type && s.source.toLowerCase().includes(needle));
}

export function collectCleanItemLines(item: Item): string[] {
  const out: string[] = [];
  for (const raw of [...item.implicits, ...item.explicits]) {
    for (const part of raw.split(/\r?\n/)) {
      const cleaned = stripPobTags(part);
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

export function scaleNumericMods(
  mods: readonly Mod[],
  multiplier: number,
  includeMore: boolean,
): Mod[] {
  if (Math.abs(multiplier - 1) < 1e-9) return [...mods];
  return mods.map((mod) => {
    if (
      typeof mod.value === 'number' &&
      (mod.type === 'BASE' || mod.type === 'INC' || (includeMore && mod.type === 'MORE'))
    ) {
      return { ...mod, value: Math.trunc(mod.value * multiplier + Math.sign(mod.value) * 1e-9) };
    }
    return mod;
  });
}
