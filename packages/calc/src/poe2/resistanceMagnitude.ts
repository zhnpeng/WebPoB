import type { Item, ItemModLine } from '@webpob/core';

export const EXPLICIT_RESISTANCE_MAGNITUDE = /^(\d+)% increased (?:Explicit Resistance Modifier magnitudes|Magnitude of Explicit Resistance Modifiers)$/i;

// Missing mod tags are common on hand-edited XML. Infer ordinary resistance
// bonuses only. Maximum resistances require a resistance tag, as in Item.lua.
export const RESISTANCE_BONUS = /^[+-]?\d+% to (?:all )?(?:(?:Fire|Cold|Lightning|Chaos|Elemental)(?: and (?:Fire|Cold|Lightning|Chaos))? )?Resistances?\b/i;

// Item.lua applies modMagnitudeMods to advanced copies and crafted items.
// A flat clipboard or workbench export already contains the final values.
export function hasPoe2RollMetadata(item: Item): boolean {
  const raw = item.rawText || [...item.implicits, ...item.explicits].join('\n');
  return /\{(?:(?:corrupted)?range:[^}]+|crafted|mutated)\}/i.test(raw)
    || /^\s*(?:Crafted\s*:\s*true|\{ [^}]+ \})/im.test(raw)
    || /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(raw)
    || (!item.rawText && Boolean(item.modLines?.some(m => m.crafted || m.mutated || m.corruptedRange !== undefined)));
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
