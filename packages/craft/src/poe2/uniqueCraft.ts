import { stripItemModTags, type Item, type ItemModLine } from '@webpob/core';
import type { BaseItemStatsEntry, CompactUniqueEntry } from '@webpob/data';
import { interpolateModRanges, parseModLineRangeTag } from '@webpob/codec';
import { rollMultiplier, stripPoe2Markup } from '../rolls.js';
import type { CraftingItemState, CraftRng, UniqueCraftModLine, UniqueModProvenance } from '../types.js';

export const MAX_SOCKETS = 6;
export const convertsSockets = (name: string) => /^Cadigan['’]s Epiphany$/i.test(name);

export function augmentCapacity(item: CraftingItemState): number {
  const jewels = item.jewelSocketCount ?? 0;
  if (item.runes.some(convertsSockets) || (item.rarity === 'UNIQUE' && jewels && !item.socketCount)) return 0;
  return Math.max(0, MAX_SOCKETS - jewels);
}

export function artificerLimit(item: CraftingItemState) {
  return Math.min(augmentCapacity(item), item.baseSocketMax ?? item.socketLimit);
}

/** Normalize imports and older drafts as well as freshly socketed items. */
export function normalizeCraftSockets(item: CraftingItemState): CraftingItemState {
  const next = { ...item };
  const converter = item.runes.find(convertsSockets);
  if (converter) {
    const baseJewels = item.jewelSocketLimit ?? 0;
    next.socketsBeforeConversion = item.socketsBeforeConversion ?? (item.socketCount ||
      Math.max(1, (item.baseSocketMax ?? item.socketLimit) + (item.corruptedBonusSockets ?? 0)));
    next.jewelSocketCount = baseJewels + 1;
    next.runes = [converter];
  }
  next.jewelSocketCount = Math.min(MAX_SOCKETS, Math.max(0, next.jewelSocketCount ?? 0));
  next.socketCount = Math.min(augmentCapacity(next), Math.max(0, next.socketCount));
  if (!converter && next.rarity === 'UNIQUE' && next.jewelSocketCount && !next.socketCount) {
    next.socketLimit = next.baseSocketMax = 0;
  }
  if (!converter && next.runes.length > next.socketCount) next.runes = next.runes.slice(0, next.socketCount);
  return next;
}

export function withoutCraftRune(item: CraftingItemState, index: number): CraftingItemState {
  const next = { ...item, runes: item.runes.filter((_, i) => i !== index) };
  if (convertsSockets(item.runes[index]!)) {
    next.jewelSocketCount = item.jewelSocketLimit ?? 0;
    next.socketCount = Math.max(1, item.socketsBeforeConversion ??
      (item.baseSocketMax ?? item.socketLimit) + (item.corruptedBonusSockets ?? 0));
    delete next.socketsBeforeConversion;
    return normalizeCraftSockets(next);
  }
  return next;
}

export function standardSocketMax(name: string, cls: string, base?: BaseItemStatsEntry): number {
  if (/^(Ring|Belt|Amulet|Quiver|Jewel|Charm|.*Flask)$/.test(cls)) return 0;
  if (/Exceptional/i.test(name) || base?.tags?.includes('exceptional')) return 3;
  if (/Sword/.test(cls) && base?.jewelSocketLimit) return 1;
  if (/^(Body Armour|Two Hand .*|Bow|Crossbow|Quarterstaff|Warstaff|Staff|Trap|Talisman)$/.test(cls) || base?.weapon?.twoHanded) return 2;
  if (/^(One Hand .*|Claw|Dagger|Spear|Flail|Wand|Sceptre|Helmet|Gloves|Boots|Shield|Buckler|Targe|Crest Shield|Tower Shield|Focus)$/.test(cls)
      || base?.weapon) return 1;
  return 0;
}

export const hasUniqueRange = (line: string) => /\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/.test(line);
const clean = (line: string) => stripPoe2Markup(stripItemModTags(line));
export const numericField = /([+-]?)\(([+-]?\d+(?:\.\d+)?)\s*-\s*([+-]?\d+(?:\.\d+)?)\)|[+-]?\d+(?:\.\d+)?/g;
export const normalizedStat = (line: string) => clean(line).toLowerCase().replace(/\s+/g, ' ').trim()
  .replace(/\bper (\d+) player maximum life\b/g, 'per $1 of your maximum life');
export const statShape = (line: string) => normalizedStat(line).replace(numericField, '#')
  .replace(/\b(slot|time|charge|target|socket|skill|stack|second|metre|meter)s\b/g, '$1')
  .replace(/\benemies\b/g, 'enemy').replace(/\ballies\b/g, 'ally');
const unsignedShape = (shape: string) => shape.replace(/\b(increased|reduced)\b/g, 'inc_red').replace(/\b(more|less)\b/g, 'more_less');
export function sameStatShape(a: string, b: string) {
  return unsignedShape(statShape(a)) === unsignedShape(statShape(b));
}
function polarityFlipped(source: string, current: string) {
  return statShape(source) !== statShape(current) && sameStatShape(source, current);
}

export function inferRolls(source: string, current: string) {
  const tagged = parseModLineRangeTag(source) ?? parseModLineRangeTag(current);
  const values = clean(current).match(numericField) ?? [];
  const polarity = polarityFlipped(source, current) ? -1 : 1;
  const rolls: number[] = [];
  // Count fixed numbers as fields too, but only consume ratios for ranges.
  for (const [index, match] of [...clean(source).matchAll(numericField)].entries()) {
    const [, sign, low, high] = match;
    if (low === undefined) continue;
    const value = Number(values[index]) * polarity * (sign === '-' ? -1 : 1);
    const min = Number(low), max = Number(high);
    rolls.push(tagged?.[rolls.length] ?? tagged?.[0] ??
      (Number.isFinite(value) && min !== max ? Math.min(1, Math.max(0, (value - min) / (max - min))) : .5));
  }
  return rolls.length ? rolls : undefined;
}

export function rerollUnique(mod: UniqueCraftModLine, rng: CraftRng): UniqueCraftModLine {
  if (mod.unscalable || !hasUniqueRange(mod.template)) return mod;
  const range = rng();
  return { ...mod, range, ranges: undefined, line: interpolateModRanges(mod.template, range) };
}

export function scaleUnique(mod: UniqueCraftModLine, rng: CraftRng, sanctify: boolean): UniqueCraftModLine {
  if (mod.unscalable || !/\d/.test(mod.line)) return mod;
  return { ...mod, [sanctify ? 'sanctifiedMultiplier' : 'corruptedMultiplier']: rollMultiplier(rng) };
}

function scaleValues(line: string, mult: number): string {
  if (mult === 1) return line;
  return line.replace(/\d+(?:\.\d+)?/g, (token, offset: number) => {
    // Match magnitudes only. Keep skill levels, durations and denominators intact.
    if (/\b(?:per|every|for|within|over|last|past|at least|at most|level)\s+$/i.test(line.slice(0, offset))
        || /^\s*(?:seconds?|metres?)\b/i.test(line.slice(offset + token.length))) return token;
    const unit = 10 ** (token.split('.')[1]?.length ?? 0);
    return String(Math.round(Number(token) * mult * unit + 1e-9) / unit);
  });
}

// Range arrays are optional in older data contracts.
type UniqueWithRanges = CompactUniqueEntry & { ir?: string[]; er?: string[] };
export function uniqueMods(item: Item, entry: UniqueWithRanges | undefined, bucket: 'implicit' | 'explicit',
  rawLines: string[], catalyst: { matchTags: readonly string[]; mult: number }): UniqueCraftModLine[] {
  const defaults = (bucket === 'implicit' ? entry?.i : entry?.e) ?? [];
  const templates = (bucket === 'implicit' ? entry?.ir : entry?.er) ?? defaults;
  const metadata = item.modLines?.filter(m => m.bucket === bucket) ?? [];
  return rawLines.map((raw, index) => {
    const line = clean(raw);
    const mi = metadata.findIndex(m => clean(m.line) === line);
    const meta: (ItemModLine & UniqueModProvenance) | undefined = mi < 0 ? undefined : metadata.splice(mi, 1)[0];
    const isMutated = meta?.mutated || /\{mutated\}/i.test(raw);
    const idx = templates[index] && sameStatShape(templates[index]!, line)
      ? index : templates.findIndex(t => sameStatShape(t, line));
    const original = meta?.corruptionSource?.resolved === line ? meta.corruptionSource : undefined;
    const source = isMutated ? original?.body ?? raw : templates[idx] ?? raw;
    const template = clean(source);
    const tags = raw.match(/\{tags:([^}]+)\}/i)?.[1] ?? source.match(/\{tags:([^}]+)\}/i)?.[1]
      ?? entry?.modTags?.[defaults[idx] ?? line] ?? entry?.modTags?.[line];
    const modTags = meta?.modTags?.slice() ?? tags?.split(',').map(t => t.trim());
    const ratios = original?.range ?? parseModLineRangeTag(raw) ?? .5;
    const range = Array.isArray(ratios) ? ratios[0] : ratios;
    const unmutatable = /\bunmutatable\b/i.test(raw + source + ' ' + (modTags ?? []).join(','));
    const unscalable = meta?.unscalable || /\{unscalable\}/i.test(raw + source);
    const corruptedMultiplier = meta?.corruptedRange ?? Number(raw.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? 1);
    // Parsed clipboard lines already include Catalyst and corruption effects.
    const cat = item.rawText && modTags?.some(tag => catalyst.matchTags.includes(tag)) ? catalyst.mult : 1;
    const baked = unscalable ? 1 : (meta?.corruptedRange ?? 1) * cat;
    const unscaled = isMutated && original ? template : line;
    return { template, line: hasUniqueRange(unscaled) ? interpolateModRanges(unscaled, ratios)
      : isMutated && original ? unscaled : scaleValues(line, 1 / baked),
      range, ranges: Array.isArray(ratios) ? ratios : undefined, modTags, unscalable, unmutatable, corruptedMultiplier, isMutated,
      cultivatedModId: meta?.cultivatedModId, baselineIndex: meta?.baselineIndex };
  });
}

export function effectiveUniqueMod(mod: UniqueCraftModLine, bucket: 'implicit' | 'explicit',
  catalyst: { matchTags: readonly string[]; mult: number; name?: string; quality?: number }): ItemModLine & UniqueModProvenance {
  const cat = mod.modTags?.some(tag => catalyst.matchTags.includes(tag)) ? catalyst.mult : 1;
  const mult = mod.unscalable ? 1 : cat * (mod.corruptedMultiplier ?? 1) * (mod.sanctifiedMultiplier ?? 1);
  const line = scaleValues(mod.line, mult);
  const preserve = mod.isMutated && !mod.unscalable;
  return { line, bucket, modTags: mod.modTags?.slice(), mutated: mod.isMutated,
    unscalable: mod.unscalable || (!preserve && cat !== 1),
    ...(preserve ? {
      cultivatedModId: mod.cultivatedModId, baselineIndex: mod.baselineIndex,
      corruptedRange: mod.corruptedMultiplier !== 1 ? mod.corruptedMultiplier : undefined,
      corruptionSource: { body: mod.template, resolved: line, catalyst: catalyst.name, catalystQuality: catalyst.quality,
        range: hasUniqueRange(mod.template) ? mod.ranges ?? mod.range : undefined },
    } : {}) };
}
