import { stripItemModTags, type Item, type ItemModLine } from '@webpob/core';
import type { BaseItemStatsEntry, CompactUniqueEntry } from '@webpob/data';
import { applyRollsToTemplateLines, rollMultiplier, stripPoe2Markup } from '../rolls.js';
import type { CraftingItemState, CraftRng, UniqueCraftModLine } from '../types.js';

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
  if (/^(Body Armour|Two Hand .*|Bow|Crossbow|Quarterstaff|Warstaff|Staff)$/.test(cls) || base?.weapon?.twoHanded) return 2;
  if (/^(One Hand .*|Claw|Dagger|Spear|Flail|Trap|Talisman|Wand|Sceptre|Helmet|Gloves|Boots|Shield|Buckler|Focus)$/.test(cls)
      || base?.weapon) return 1;
  return 0;
}

const ranges = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
const clean = (line: string) => stripPoe2Markup(stripItemModTags(line));
export const statShape = (line: string) => clean(line).replace(ranges, '#').replace(/\d+(?:\.\d+)?/g, '#').replace(/[+-]#/g, '#');

function resolveRoll(template: string, range: number): string {
  const values = [...template.matchAll(ranges)].map(([, min, max]) => {
    const digits = Math.max(min!.split('.')[1]?.length ?? 0, max!.split('.')[1]?.length ?? 0);
    const factor = 10 ** digits;
    return Math.round((Number(min) + (Number(max) - Number(min)) * range) * factor) / factor;
  });
  return applyRollsToTemplateLines([template], values)[0]!;
}

export function rerollUnique(mod: UniqueCraftModLine, rng: CraftRng): UniqueCraftModLine {
  if (mod.unscalable || !mod.template.match(ranges)) return mod;
  const range = rng();
  return { ...mod, range, line: resolveRoll(mod.template, range) };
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
    const idx = templates[index] && statShape(templates[index]!) === statShape(line)
      ? index : templates.findIndex(t => statShape(t) === statShape(line));
    const source = templates[idx] ?? raw;
    const template = clean(source);
    const meta = metadata.find(m => clean(m.line) === line);
    const tags = raw.match(/\{tags:([^}]+)\}/i)?.[1] ?? source.match(/\{tags:([^}]+)\}/i)?.[1]
      ?? entry?.modTags?.[defaults[idx] ?? line] ?? entry?.modTags?.[line];
    const modTags = meta?.modTags?.slice() ?? tags?.split(',').map(t => t.trim());
    const range = Number(raw.match(/\{range:([\d.]+)\}/i)?.[1] ?? 0.5);
    const unmutatable = /\bunmutatable\b/i.test(raw + source + ' ' + (modTags ?? []).join(','));
    const unscalable = meta?.unscalable || /\{unscalable\}/i.test(raw + source);
    const corruptedMultiplier = meta?.corruptedRange ?? Number(raw.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? 1);
    // Parsed clipboard lines already include Catalyst and corruption effects.
    const cat = item.rawText && modTags?.some(tag => catalyst.matchTags.includes(tag)) ? catalyst.mult : 1;
    const baked = unscalable ? 1 : (meta?.corruptedRange ?? 1) * cat;
    return { template, line: line.match(ranges) ? resolveRoll(line, range) : scaleValues(line, 1 / baked),
      range, modTags, unscalable, unmutatable, corruptedMultiplier, isMutated: meta?.mutated || /\{mutated\}/i.test(raw) };
  });
}

export function effectiveUniqueMod(mod: UniqueCraftModLine, bucket: 'implicit' | 'explicit',
  catalyst: { matchTags: readonly string[]; mult: number }): ItemModLine {
  const cat = mod.modTags?.some(tag => catalyst.matchTags.includes(tag)) ? catalyst.mult : 1;
  const mult = mod.unscalable ? 1 : cat * (mod.corruptedMultiplier ?? 1) * (mod.sanctifiedMultiplier ?? 1);
  return { line: scaleValues(mod.line, mult), bucket, modTags: mod.modTags?.slice(),
    mutated: mod.isMutated, unscalable: mod.unscalable || cat !== 1 };
}
