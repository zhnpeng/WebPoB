/** Identity fields emitted by export_pob_data.lua and consumed by the
 * bilingual gem contract merger.  All comparisons are intentionally
 * case-insensitive because PoB metadata has historically varied casing. */
export interface ExportedLuaGemRecord {
  en: string;
  gemId?: string;
  grantedEffectId?: string;
  altIds?: string[];
  [key: string]: unknown;
}

export interface ExistingGemIdentity {
  id?: string;
  en?: string;
  gemId?: string;
  grantedEffectId?: string;
  altIds?: string[];
  [key: string]: unknown;
}

export interface ExportedLuaGemIndex<T extends ExportedLuaGemRecord = ExportedLuaGemRecord> {
  byIdentity: Map<string, T>;
  byUniqueName: Map<string, T>;
  duplicateNames: Set<string>;
}

function normalize(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim().toLowerCase();
  return result || undefined;
}

function identityValues(record: ExportedLuaGemRecord | ExistingGemIdentity): string[] {
  const values: unknown[] = [record.grantedEffectId, record.geid, record.gemId, record.gid, record.id, ...(record.altIds ?? [])];
  return values.flatMap((value) => {
    const normalized = normalize(value);
    return normalized ? [normalized, normalized.replace(/^metadata\/items\/gems?\//, '')] : [];
  });
}

/** Build deterministic identity and display-name indexes for a Lua export. */
export function indexExportedLuaGems<T extends ExportedLuaGemRecord>(luaGemsMap: Record<string, T>): ExportedLuaGemIndex<T> {
  const byIdentity = new Map<string, T>();
  const byUniqueName = new Map<string, T>();
  const duplicateNames = new Set<string>();
  const duplicateIdentities = new Set<string>();
  for (const [mapKey, record] of Object.entries(luaGemsMap).sort(([a], [b]) => a.localeCompare(b))) {
    if (!record || typeof record !== 'object') continue;
    // The map key is itself an identity for old/custom exporters that omit
    // gemId in the value. A legacy display-name key must not bypass ambiguity.
    const name = normalize(record.en);
    const keyIdentity = normalize(mapKey);
    const identities = [...identityValues(record), ...(keyIdentity !== name ? [keyIdentity] : [])]
      .filter((value): value is string => Boolean(value));
    for (const identity of identities) {
      if (duplicateIdentities.has(identity)) continue;
      const previous = byIdentity.get(identity);
      if (previous && previous !== record) {
        byIdentity.delete(identity);
        duplicateIdentities.add(identity);
      } else if (!previous) byIdentity.set(identity, record);
    }
    if (!name) continue;
    if (duplicateNames.has(name)) continue;
    const previous = byUniqueName.get(name);
    if (previous && previous !== record) {
      byUniqueName.delete(name);
      duplicateNames.add(name);
    } else if (!previous) {
      byUniqueName.set(name, record);
    }
  }
  return { byIdentity, byUniqueName, duplicateNames };
}

/** Resolve an existing contract gem by metadata identity, then safe name fallback. */
export function resolveExportedLuaGemRecord<T extends ExportedLuaGemRecord>(
  existingGem: ExistingGemIdentity,
  luaGemsMap: Record<string, T> | ExportedLuaGemIndex<T>,
): T | undefined {
  const index = isGemIndex(luaGemsMap) ? luaGemsMap : indexExportedLuaGems(luaGemsMap);
  for (const identity of identityValues(existingGem)) {
    const match = index.byIdentity.get(identity);
    if (match) return match;
  }
  const name = normalize(existingGem.en);
  if (!name || index.duplicateNames.has(name)) return undefined;
  return index.byUniqueName.get(name);
}

function isGemIndex<T extends ExportedLuaGemRecord>(
  value: Record<string, T> | ExportedLuaGemIndex<T>,
): value is ExportedLuaGemIndex<T> {
  return value.byIdentity instanceof Map;
}
