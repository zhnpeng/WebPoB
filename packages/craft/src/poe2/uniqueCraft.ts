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

export function standardSocketMax(
  name: string,
  cls: string,
  base?: BaseItemStatsEntry,
  extraLines?: readonly string[],
): number {
  const lines =
    extraLines !== undefined
      ? extraLines
      : base?.implicit
        ? base.implicit.replace(/\\n/g, '\n').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
        : [];
  let explicitFixed: number | undefined;
  let maxBonus = 0;
  let impersonatesArmour = false;
  for (const raw of lines) {
    const line = clean(raw);
    const fixedMatch = line.match(/^Has (\d+) (?:Augment )?Sockets?$/i);
    if (fixedMatch) explicitFixed = Math.min(MAX_SOCKETS, (explicitFixed ?? 0) + Number(fixedMatch[1]));
    const bonusMatch = line.match(/^\+(\d+) to maximum Sockets$/i);
    if (bonusMatch) maxBonus += Number(bonusMatch[1]);
    if (/as though it (?:was|were) (?:a )?(?:Helmet|Gloves|Boots)\b/i.test(line)) {
      impersonatesArmour = true;
    }
  }
  if (explicitFixed !== undefined) {
    return Math.min(MAX_SOCKETS, explicitFixed + maxBonus);
  }
  let baseMax = 0;
  if (/^(Ring|Belt|Amulet|Quiver|Jewel|Charm|.*Flask)$/.test(cls)) {
    baseMax = impersonatesArmour ? 1 : 0;
  } else if (/Exceptional/i.test(name) || base?.tags?.includes('exceptional')) {
    baseMax = 3;
  } else if (/Sword/.test(cls) && base?.jewelSocketLimit) {
    baseMax = 1;
  } else if (/^(Body Armour|Two Hand .*|Bow|Crossbow|Quarterstaff|Warstaff|Staff|Trap|Talisman)$/.test(cls) || base?.weapon?.twoHanded) {
    baseMax = 2;
  } else if (/^(One Hand .*|Claw|Dagger|Spear|Flail|Wand|Sceptre|Helmet|Gloves|Boots|Shield|Buckler|Targe|Crest Shield|Tower Shield|Focus)$/.test(cls)
      || base?.weapon) {
    baseMax = 1;
  }
  return Math.min(MAX_SOCKETS, baseMax + maxBonus);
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

const NON_SCALABLE_STRUCTURAL_LINE =
  /^(?:Has \d+ (?:Augment |Jewel )?Sockets?|Grants Skill:|Requires |Limited to:|Maximum Quality\b)/i;

export function scaleUnique(mod: UniqueCraftModLine, rng: CraftRng, sanctify: boolean): UniqueCraftModLine {
  if (mod.unscalable || !/\d/.test(mod.line) || NON_SCALABLE_STRUCTURAL_LINE.test(clean(mod.line))) return mod;
  return { ...mod, [sanctify ? 'sanctifiedMultiplier' : 'corruptedMultiplier']: rollMultiplier(rng) };
}

export function scaleValues(line: string, mult: number): string {
  if (mult === 1 || NON_SCALABLE_STRUCTURAL_LINE.test(clean(line))) return line;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (full, sign: string, token: string, offset: number) => {
    const before = line.slice(0, offset);
    const after = line.slice(offset + full.length);
    // Match magnitudes only. Keep skill levels, durations, thresholds and denominators intact.
    if (
      /\b(?:per|every|for each|up to(?: a maximum of)?|for|within|over|last|past|at least|at most|maximum of)\s+$/i.test(before) ||
      /^\s*(?:seconds?|metres?|meters?|stacks?|times?|enemies|allies)\b/i.test(after) ||
      (sign === '' && /\b(?:level|above|below|under)\s+$/i.test(before))
    ) {
      return full;
    }
    const unit = 10 ** (token.split('.')[1]?.length ?? 0);
    const scaled = Math.round(Number(token) * mult * unit + 1e-9) / unit;
    return `${sign}${scaled}`;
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
    const source = isMutated ? original?.body ?? raw : templates[idx] ?? original?.body ?? raw;
    const template = clean(source);
    const extractTags = (s: string) => {
      const found = [...s.matchAll(/\{tags:([^}]+)\}/gi)].map(m => m[1]).filter(Boolean);
      return found.length ? found.join(',') : undefined;
    };
    const tags = extractTags(raw) ?? extractTags(source)
      ?? entry?.modTags?.[defaults[idx] ?? line] ?? entry?.modTags?.[line];
    const modTags = meta?.modTags?.slice() ?? tags?.split(',').map(t => t.trim());
    const unmutatable = /\bunmutatable\b/i.test(raw + source + ' ' + (modTags ?? []).join(','));
    const unscalable = meta?.unscalable || /\{unscalable\}/i.test(raw + source);
    const parsedMultiplier = meta?.corruptedRange ?? Number(raw.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? 1);
    const isSanctifiedOnly = Boolean(item.sanctified && !item.corrupted && !item.doubleCorrupted);
    const corruptedMultiplier = isSanctifiedOnly ? 1 : parsedMultiplier;
    const sanctifiedMultiplier = isSanctifiedOnly && parsedMultiplier !== 1 ? parsedMultiplier : undefined;
    // Parsed clipboard lines already include Catalyst and corruption effects.
    const cat = item.rawText && modTags?.some(tag => catalyst.matchTags.includes(tag)) ? catalyst.mult : 1;
    const baked = unscalable ? 1 : (meta?.corruptedRange ?? 1) * cat;
    const unscaledBase = original && !unscalable ? template : line;
    const inferredRatios =
      !original?.range && !parseModLineRangeTag(raw) && hasUniqueRange(template) && !hasUniqueRange(line)
        ? inferRolls(template, scaleValues(line, 1 / baked))
        : undefined;
    const ratios = original?.range ?? parseModLineRangeTag(raw) ?? (inferredRatios && inferredRatios.length === 1 ? inferredRatios[0] : inferredRatios) ?? .5;
    const range = Array.isArray(ratios) ? ratios[0] : ratios;
    return {
      template,
      line: hasUniqueRange(unscaledBase)
        ? interpolateModRanges(unscaledBase, ratios)
        : original && !unscalable
          ? unscaledBase
          : scaleValues(line, 1 / baked),
      range,
      ranges: Array.isArray(ratios) ? ratios : undefined,
      modTags,
      unscalable,
      unmutatable,
      corruptedMultiplier,
      ...(sanctifiedMultiplier !== undefined ? { sanctifiedMultiplier } : {}),
      isMutated,
      cultivatedModId: meta?.cultivatedModId,
      baselineIndex: meta?.baselineIndex,
    };
  });
}

export function effectiveUniqueMod(mod: UniqueCraftModLine, bucket: 'implicit' | 'explicit',
  catalyst: { matchTags: readonly string[]; mult: number; name?: string; quality?: number }): ItemModLine & UniqueModProvenance {
  const cat = mod.modTags?.some(tag => catalyst.matchTags.includes(tag)) ? catalyst.mult : 1;
  const combinedMult = Number(((mod.corruptedMultiplier ?? 1) * (mod.sanctifiedMultiplier ?? 1)).toFixed(6));
  const mult = mod.unscalable ? 1 : cat * combinedMult;
  const line = scaleValues(mod.line, mult);
  const preserve = !mod.unscalable && (Boolean(mod.isMutated) || combinedMult !== 1);
  const effectiveRange = hasUniqueRange(mod.template)
    ? (mod.ranges ?? mod.range ?? (() => {
        const inferred = inferRolls(mod.template, mod.line);
        return inferred && inferred.length === 1 ? inferred[0] : inferred;
      })())
    : undefined;
  return { line, bucket, modTags: mod.modTags?.slice(), mutated: mod.isMutated,
    unscalable: mod.unscalable || (!preserve && cat !== 1),
    ...(preserve ? {
      cultivatedModId: mod.cultivatedModId, baselineIndex: mod.baselineIndex,
      corruptedRange: combinedMult !== 1 ? combinedMult : undefined,
      corruptionSource: { body: mod.template, resolved: line, catalyst: catalyst.name, catalystQuality: catalyst.quality,
        range: effectiveRange },
    } : {}) };
}
