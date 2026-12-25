const genericShieldCatalogs = new WeakSet<object>();
const legacyShieldCatalogs = new WeakSet<object>();

/** A missing Shield entry excludes that rune unless the whole catalog predates generic Shields. */
function datasetHasGenericShieldSlot(runes: Record<string, unknown>): boolean {
  if (genericShieldCatalogs.has(runes)) return true;
  if (legacyShieldCatalogs.has(runes)) return false;
  const found = Object.values(runes).some(entry => entry && typeof entry === 'object' && 'shield' in entry);
  (found ? genericShieldCatalogs : legacyShieldCatalogs).add(runes);
  return found;
}

export function genericShieldRuneKey(runes?: Record<string, unknown>): 'shield' | 'tower shield' {
  return !runes || datasetHasGenericShieldSlot(runes) ? 'shield' : 'tower shield';
}

/** Shield tags take precedence over names and defences, including Ward-only bases. */
export function resolveShieldRuneKey(
  baseName: string,
  craftTags: readonly string[] | undefined,
  armour: { armour?: number; evasion?: number; energyShield?: number } | undefined,
): string {
  if (craftTags?.includes('dex_shield') || craftTags?.includes('buckler')) return 'buckler';
  if (craftTags?.includes('str_dex_shield')) return 'targe';
  if (craftTags?.includes('str_int_shield')) return 'crest shield';
  if (craftTags?.includes('str_shield')) return 'tower shield';
  if (/\bbuckler\b/i.test(baseName)) return 'buckler';
  if (/\btarge\b/i.test(baseName)) return 'targe';
  if (/\bcrest\s+shield\b/i.test(baseName)) return 'crest shield';
  if (/\btower\s+shield\b/i.test(baseName)) return 'tower shield';
  if (armour?.evasion && !armour.armour && !armour.energyShield) return 'buckler';
  if (armour?.armour && armour.evasion) return 'targe';
  if (armour?.armour && armour.energyShield) return 'crest shield';
  return 'tower shield';
}
