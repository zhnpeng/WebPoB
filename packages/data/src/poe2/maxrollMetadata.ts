import { getCraftModTemplateById } from '../craftMods.js';
import { fetchVersionedDataJson, loadDataManifest } from '../manifestResolver.js';

/** Compact GGG metadata paths and English PoB stat templates for PoE 2 imports. */
export interface CompactPoe2MetadataIndex {
  game: 'poe2';
  version: string;
  /** GGG item paths without the leading Metadata/Items/ prefix. */
  bases: Record<string, string>;
  /** One GGG stat ID, with {0} for its value or static text for a flag. */
  singleStats: Record<string, string>;
  /** Two GGG stat IDs joined by |, in {0}, {1} substitution order. */
  rangeStats: Record<string, string>;
}

let metadataIndex: CompactPoe2MetadataIndex | null = null;
let lowercaseBases = new Map<string, string>();
let loadPromise: Promise<CompactPoe2MetadataIndex | null> | undefined;

export function registerPoe2MetadataIndex(payload: CompactPoe2MetadataIndex): number {
  if (payload?.game !== 'poe2' || typeof payload.version !== 'string' ||
      ![payload.bases, payload.singleStats, payload.rangeStats].every(isStringRecord)) {
    throw new Error('Invalid PoE 2 metadata index');
  }
  metadataIndex = payload;
  lowercaseBases = new Map(Object.entries(payload.bases).map(([key, value]) => [key.toLowerCase(), value]));
  return Object.keys(payload.bases).length;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(entry => typeof entry === 'string');
}

export function getPoe2MetadataIndex(): CompactPoe2MetadataIndex | null {
  return metadataIndex;
}

/** Deduplicates concurrent loads and permits retry after a failed request. */
export async function loadOfficialPoe2MetadataIndex(basePath = '/data'): Promise<CompactPoe2MetadataIndex | null> {
  if (metadataIndex) return metadataIndex;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const manifest = await loadDataManifest(basePath);
      const payload = await fetchVersionedDataJson<CompactPoe2MetadataIndex>(
        basePath, 'poe2-metadata-index.json', manifest,
      );
      registerPoe2MetadataIndex(payload);
      return payload;
    } catch {
      return null;
    }
  })().finally(() => { loadPromise = undefined; });
  return loadPromise;
}

export function resolvePoe2MetadataBaseName(metadataPath: string | null | undefined): string | undefined {
  if (typeof metadataPath !== 'string') return undefined;
  const key = metadataPath.trim().replace(/^Metadata\/Items\//i, '');
  if (!key) return undefined;
  return metadataIndex?.bases[key] ?? lowercaseBases.get(key.toLowerCase());
}

const CRAFT_PLACEHOLDER = /\([+-]?\d*\.?\d+\s*-\s*[+-]?\d*\.?\d+\)|#/g;

function cleanDisplay(text: string): string {
  return text
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^\]|]+\|)?([^\]]+)\]/g, '$1')
    .replace(/^Recover -(\d+(?:\.\d+)?)% of maximum (Life|Mana) on Kill$/gm, 'Lose $1% of maximum $2 on Kill')
    .replace(/\+\s*-/g, '-');
}

/** Substitutes roll ranges or # tokens while leaving fixed numeric text intact. */
export function substituteCraftModTemplate(template: string, values: number[]): string {
  let index = 0;
  return cleanDisplay(template.replace(CRAFT_PLACEHOLDER, token => {
    const value = values[index++];
    return value !== undefined && Number.isFinite(value) ? String(value) : token;
  }));
}

function substituteIndexedTemplate(template: string, values: number[]): string {
  const line = cleanDisplay(template.replace(/\{(\d+)\}/g, (token, index: string) =>
    values[Number(index)] === undefined ? token : String(values[Number(index)])));
  return line.replace(/\bHas (-?\d+(?:\.\d+)?) Charm Slot\b/g, (text, value: string) =>
    Number(value) === 1 ? text : `${text}s`);
}

// The compact templates omit GGG's divide_by_one_hundred handler. Keep totals
// and residuals in raw units, converting each roll only when substituting it.
function displayValue(key: string, value: number): number {
  return /(?:^|_)permyriad(?:_|$)/.test(key) ? value / 100 : value;
}

// The compact index omits these rolls when there is no matching craft tier.
function leechTemplate(key: string): string | undefined {
  const match = /^(base|local)_(life|mana)_leech_from_(physical|elemental|fire|cold|lightning|chaos)(_attack)?_damage_permyriad$/.exec(key);
  if (!match) return undefined;
  const [, scope, resource, damage, attack] = match;
  const type = damage!.replace(/^./, letter => letter.toUpperCase());
  const verb = scope === 'local' ? 'Leeches' : 'Leech';
  return `${verb} {0}% of ${type}${attack ? ' Attack' : ''} Damage as ${resource === 'life' ? 'Life' : 'Mana'}`;
}

/** Convert Maxroll's mod groups first, then resolve unconsumed stat pairs and singles. */
export function formatPoe2StatMapToModLines(
  stats: Record<string, number> | undefined,
  mods?: Record<string, Record<string, number>>,
): string[] {
  const lines: string[] = [];
  const seenFallback = new Set<string>();
  const modTotal: Record<string, number> = {};
  const consumedSum: Record<string, number> = {};
  const consumedKeys = new Set<string>();
  const emitMod = (text: string) => {
    for (const line of text.split(/\r?\n|\\n/).map(part => part.trim()).filter(Boolean)) lines.push(line);
  };
  const emitFallback = (text: string) => {
    for (const line of text.split(/\r?\n|\\n/).map(part => part.trim()).filter(Boolean)) {
      if (seenFallback.has(line)) continue;
      seenFallback.add(line);
      lines.push(line);
    }
  };
  for (const [modId, modStats] of Object.entries(mods ?? {})) {
    for (const [key, value] of Object.entries(modStats)) {
      if (Number.isFinite(value)) modTotal[key] = (modTotal[key] ?? 0) + value;
    }
    const template = getCraftModTemplateById('poe2', modId);
    if (template === undefined) continue;
    const entries = Object.entries(modStats);
    // A stat map may serialize maximum before minimum; damage templates always use minimum first.
    const ordered = [...entries];
    for (let i = 0; i < ordered.length; i++) {
      const key = ordered[i]![0];
      if (!key.includes('maximum_added_')) continue;
      const min = ordered.findIndex(([candidate]) => candidate === key.replace('maximum_added_', 'minimum_added_'));
      if (min > i) [ordered[i], ordered[min]] = [ordered[min]!, ordered[i]!];
    }
    const count = (template.match(CRAFT_PLACEHOLDER) ?? []).length;
    if (!entries.length || count !== entries.length || !entries.every(([, value]) => Number.isFinite(value))) continue;
    emitMod(substituteCraftModTemplate(template, ordered.map(([key, value]) => displayValue(key, value))));
    for (const [key, value] of entries) {
      consumedKeys.add(key);
      consumedSum[key] = (consumedSum[key] ?? 0) + value;
    }
  }
  const remaining: Record<string, number> = { ...modTotal, ...stats };
  for (const key of consumedKeys) {
    if (!Object.hasOwn(remaining, key) || !Number.isFinite(remaining[key])) continue;
    const residual = remaining[key]! - (consumedSum[key] ?? 0);
    if (Math.abs(residual) < 1e-9) {
      delete remaining[key];
    } else {
      remaining[key] = Math.round(residual * 1e6) / 1e6;
    }
  }
  const emittedPairs = new Set<string>();
  const available = (key: string) => !emittedPairs.has(key) &&
    Object.hasOwn(remaining, key) && Number.isFinite(remaining[key]);
  for (const [pair, template] of Object.entries(metadataIndex?.rangeStats ?? {})) {
    const [min, max] = pair.split('|');
    if (!min || !max || !available(min) || !available(max)) continue;
    emitFallback(substituteIndexedTemplate(template, [
      displayValue(min, remaining[min]!), displayValue(max, remaining[max]!),
    ]));
    emittedPairs.add(min);
    emittedPairs.add(max);
  }
  for (const [key, value] of Object.entries(remaining)) {
    if (!available(key)) continue;
    const template = metadataIndex?.singleStats[key] ?? leechTemplate(key);
    if (template === undefined || (value === 0 && !template.includes('{0}'))) continue;
    emitFallback(substituteIndexedTemplate(template, [displayValue(key, value)]));
  }
  return lines;
}
