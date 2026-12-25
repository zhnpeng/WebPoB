import type { Item, ItemModLine } from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';

export const EXPLICIT_RESISTANCE_MAGNITUDE = /^(\d+)% increased (?:Explicit Resistance Modifier magnitudes|Magnitude of Explicit Resistance Modifiers)$/i;

// Missing mod tags are common on hand-edited XML. Infer ordinary resistance
// bonuses only. Maximum resistances require a resistance tag, as in Item.lua.
export const RESISTANCE_BONUS = /^[+-]?\d+% to (?:all )?(?:(?:Fire|Cold|Lightning|Chaos|Elemental)(?: and (?:Fire|Cold|Lightning|Chaos))? )?Resistances?\b/i;

const ROLL_MARKER = /\{(?:corrupted)?range:[^}]+\}|\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/i;
const ADVANCED_AFFIX = /^\{\s*(?:(?:Prefix|Suffix) Modifier\b|[前后後][缀綴][词詞][缀綴])[^}]*\}$/i;

export function poe2ResistanceSources(item: Item) {
  const lines = item.rawText?.split(/\r?\n/).map(line => line.trim()).filter(Boolean) ?? [];
  const header = lines.findIndex(line => /^Implicits\s*:\s*\d+$/i.test(line));
  const count = header < 0 ? 0 : Number(lines[header]!.split(':')[1]);
  const explicit = lines.slice(header + 1 + count);
  return {
    crafted: lines.some(line => /^Crafted\s*:\s*true$/i.test(line)) || explicit.some(line => ADVANCED_AFFIX.test(line)),
    rawExplicits: header < 0 ? [] : explicit.filter(line => !ADVANCED_AFFIX.test(line)),
    modLines: item.modLines?.filter(mod => mod.bucket === 'explicit'),
  };
}

export type Poe2ResistanceSources = ReturnType<typeof poe2ResistanceSources>;

// Flat workbench rolls already include the Alloy. Only a crafted item header
// or advanced affix header applies to the whole item. Tags on one modifier
// (including an implicit range) cannot establish another modifier's origin.
export function hasPoe2RollMetadata(sources: Poe2ResistanceSources, rawLine: string, index: number, mod?: ItemModLine): boolean {
  if (mod?.unscalable || /\{unscalable\}/i.test(rawLine)) return false;
  // Older item models may have raw PoB text but no structured modLines.
  // Match both position and value so identical implicit/explicit stats and
  // edits that leave stale rawText cannot borrow each other's roll markers.
  const original = sources.rawExplicits[index];
  if (original && normalizeStatLineToEn(original, 'poe2') === normalizeStatLineToEn(rawLine, 'poe2')) {
    if (/\{unscalable\}/i.test(original)) return false;
    if (ROLL_MARKER.test(original)) return true;
  }
  return sources.crafted || ROLL_MARKER.test(rawLine)
    || Boolean(mod && ('corruptionSource' in mod || mod.corruptedRange !== undefined));
}

const catalystElements: Record<string, string> = {
  xoph: 'fire', tul: 'cold', esh: 'lightning', chayula: 'chaos',
};

// The codec keeps corruptionSource on rolled and Catalyst-adjusted lines.
// A tag on an advanced clipboard header alone does not apply a Catalyst.
export function poe2ResistanceCatalyst(item: Item, line?: ItemModLine): number {
  if (!item.catalyst || !line?.modTags || !('corruptionSource' in line)) return 0;
  const key = item.catalyst.toLowerCase().replace(/(?:'s| modifiers| damage)$/i, '');
  const tag = catalystElements[key] ?? key;
  return line.modTags.includes(tag) ? (item.catalystQuality ?? 20) / 100 : 0;
}
