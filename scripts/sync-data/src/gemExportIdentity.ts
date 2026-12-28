/** Identity fields emitted by export_pob_data.lua and consumed by the
 * bilingual gem contract merger.  All comparisons are intentionally
 * case-insensitive because PoB metadata has historically varied casing. */
export interface ExportedLuaGemRecord {
  en: string;
  gemId?: string;
  grantedEffectId?: string;
  geid?: string;
  gid?: string;
  id?: string;
  altIds?: string[];
  [key: string]: unknown;
}

export interface ExistingGemIdentity {
  id?: string;
  en?: string;
  gemId?: string;
  grantedEffectId?: string;
  geid?: string;
  gid?: string;
  altIds?: string[];
  [key: string]: unknown;
}

export interface ExportedLuaGemIndex<T extends ExportedLuaGemRecord = ExportedLuaGemRecord> {
  byIdentity: Map<string, T>;
  byAlias: Map<string, T>;
  byUniqueName: Map<string, T>;
  duplicateNames: Set<string>;
}

function normalize(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim().toLowerCase();
  return result || undefined;
}

export function normalizeGemMetadata(value: string): string {
  return value.trim().toLowerCase().replace(/^metadata\/items\/gems?\//, '');
}

function normalizeIdentities(values: readonly (string | undefined)[]): string[] {
  return values.filter((value): value is string => typeof value === 'string').map(normalizeGemMetadata).filter(Boolean);
}

function staleGemId(record: ExistingGemIdentity): string | undefined {
  if (!record.gid || !record.gemId) return undefined;
  const gemId = normalizeGemMetadata(record.gemId);
  return gemId === normalizeGemMetadata(record.gid) ? undefined : gemId;
}

function primaryIdentities(record: ExistingGemIdentity): string[] {
  return normalizeIdentities([
    record.grantedEffectId, record.geid, record.gid, record.id, staleGemId(record) ? undefined : record.gemId,
  ]);
}

function indexUnique<T>(index: Map<string, T>, duplicates: Set<string>, key: string, record: T): void {
  if (duplicates.has(key)) return;
  const previous = index.get(key);
  if (previous && previous !== record) {
    index.delete(key);
    duplicates.add(key);
  } else if (!previous) {
    index.set(key, record);
  }
}

/** Build deterministic identity and display-name indexes for a Lua export. */
export function indexExportedLuaGems<T extends ExportedLuaGemRecord>(luaGemsMap: Record<string, T>): ExportedLuaGemIndex<T> {
  const byIdentity = new Map<string, T>();
  const byAlias = new Map<string, T>();
  const byUniqueName = new Map<string, T>();
  const duplicateNames = new Set<string>();
  const duplicateIdentities = new Set<string>();
  const duplicateAliases = new Set<string>();
  for (const [mapKey, record] of Object.entries(luaGemsMap).sort(([a], [b]) => a.localeCompare(b))) {
    if (!record || typeof record !== 'object') continue;
    // Old exporters can identify the gem by map key. A renamed table key or
    // a display-name key would bypass the current identity and name checks.
    const name = normalize(record.en);
    const keyIdentity = normalizeGemMetadata(mapKey);
    const identities = primaryIdentities(record);
    if (keyIdentity && keyIdentity !== name && keyIdentity !== staleGemId(record)) identities.push(keyIdentity);
    for (const identity of identities) indexUnique(byIdentity, duplicateIdentities, identity, record);
    for (const alias of normalizeIdentities(record.altIds ?? [])) indexUnique(byAlias, duplicateAliases, alias, record);
    if (name) indexUnique(byUniqueName, duplicateNames, name, record);
  }
  // An alias cannot resolve an ambiguous primary identity.
  for (const identity of duplicateIdentities) byAlias.delete(identity);
  return { byIdentity, byAlias, byUniqueName, duplicateNames };
}

/** Resolve an existing contract gem by metadata identity, then safe name fallback. */
export function resolveExportedLuaGemRecord<T extends ExportedLuaGemRecord>(
  existingGem: ExistingGemIdentity,
  luaGemsMap: Record<string, T> | ExportedLuaGemIndex<T>,
): T | undefined {
  const index = isGemIndex(luaGemsMap) ? luaGemsMap : indexExportedLuaGems(luaGemsMap);
  for (const identities of [primaryIdentities(existingGem), normalizeIdentities(existingGem.altIds ?? [])]) {
    for (const lookup of [index.byIdentity, index.byAlias]) {
      for (const identity of identities) {
        const match = lookup.get(identity);
        if (match) return match;
      }
    }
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
