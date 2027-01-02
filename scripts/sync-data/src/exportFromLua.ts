import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CompactUniqueEntry, CompactUniquesPayload } from '../../../packages/data/src/uniques.js';
import { parseTranslationCsv } from './csvParser.js';
import { runProtectedLuaExport, resolveLuaCacheDir } from './exportGuard.js';
import { indexExportedLuaGems, normalizeGemMetadata, resolveExportedLuaGemRecord, type ExportedLuaGemRecord } from './gemExportIdentity.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const CACHE_DIR = resolveLuaCacheDir(ROOT_DIR);
const PUBLIC_DATA_DIR = path.join(ROOT_DIR, 'apps/web/public/data');
const LUAJIT_BIN = path.join(CACHE_DIR, 'luajit-src/src/luajit');
const CLIBS_DIR = path.join(CACHE_DIR, 'clibs');
const EXPORT_LUA = path.join(__dirname, '../lua/export_pob_data.lua');

interface ExportedGemLevel {
  cmods?: unknown[];
  bd?: Record<string, [number, number]>;
  am?: number;
  de?: number;
  mc?: number;
  rl?: number;
  st?: string[];
  stZh?: string[];
  stZhTw?: string[];
  sdata?: Record<string, number | boolean | string>;
}

interface ExportedStatSet extends ExportedGemLevel {
  label?: string;
  baseFlags?: Record<string, boolean>;
  ls?: Record<string, ExportedGemLevel>;
  levels?: ReadonlyArray<{ baseMultiplier?: number }> | Record<string, { baseMultiplier?: number }>;
}

interface GemPartEntry extends ExportedStatSet {
  idx: number;
  name: string;
  nameZh?: string;
  nameZhTw?: string;
  hit?: boolean;
  attack?: boolean;
  spell?: boolean;
  melee?: boolean;
  area?: boolean;
  projectile?: boolean;
}

interface ExportedGemData extends ExportedLuaGemRecord {
  en: string;
  sup: number;
  snapshotIncomplete?: boolean;
  variantId?: string;
  baseTypeName?: string;
  gid?: string;
  tags?: string[];
  color?: GemEntry["color"];
  attr?: [number, number, number];
  reqLv?: [number, number];
  desc?: string;
  ct?: number;
  cd?: number;
  dm?: number;
  cc?: number;
  asm?: number;
  mrp?: number;
  mrf?: number;
  sr?: number;
  bd?: Record<string, [number, number]>;
  am?: number;
  de?: number;
  mc?: number;
  sdata?: Record<string, number | boolean | string>;
  st?: string[];
  qs?: Array<{ t: string; q: number }>;
  ls?: Record<string, ExportedGemLevel>;
  parts?: GemPartEntry[];
  partsIncomplete?: boolean;
  statSets?: ExportedStatSet[];
  [k: string]: unknown;
}

interface GemEntry {
  id: string;
  en: string;
  zh?: string;
  cat: 'active' | 'support';
  color: 'red' | 'green' | 'blue' | 'white';
  tags: string[];
  parts?: GemPartEntry[];
  [k: string]: unknown;
}

interface ExistingGemsFile {
  game: 'poe1' | 'poe2';
  count: number;
  gems: GemEntry[];
}

async function fetchUniqueZhDict(game: 'poe1' | 'poe2'): Promise<Map<string, string>> {
  const repo = game === 'poe1' ? 'PoeCharm' : 'PoeCharm2';
  const files = [
    'Uniques.txt.csv',
    'Items_Armour.txt.csv',
    'Items_Weapons.txt.csv',
    'Items_Accessories.txt.csv',
    'Items_Flasks.txt.csv',
    'Items_Jewels.txt.csv',
  ];
  const merged = new Map<string, string>();
  await Promise.all(
    files.map(async (f) => {
      try {
        const res = await fetch(
          `https://raw.githubusercontent.com/Chuanhsing/${repo}/master/Data/Translate/zh-rCN/${f}`,
          { headers: { 'User-Agent': 'WebPoB-Sync/0.3' } },
        );
        if (!res.ok) return;
        const text = await res.text();
        const dict = parseTranslationCsv(text);
        for (const [k, v] of dict) {
          if (!merged.has(k)) merged.set(k, v);
        }
      } catch {
        // tolerate optional network hiccups
      }
    }),
  );
  return merged;
}

async function fetchClusterZhDict(): Promise<{ dn: Map<string, string>; sd: Map<string, string> }> {
  const dn = new Map<string, string>();
  const sd = new Map<string, string>();
  await Promise.all([
    (async () => {
      try {
        const res = await fetch(
          'https://raw.githubusercontent.com/Chuanhsing/PoeCharm/master/Data/Translate/zh-rCN/tree_dn.csv',
          { headers: { 'User-Agent': 'WebPoB-Sync/0.3' } },
        );
        if (res.ok) {
          for (const [k, v] of parseTranslationCsv(await res.text())) dn.set(k, v);
        }
      } catch {}
    })(),
    (async () => {
      try {
        const res = await fetch(
          'https://raw.githubusercontent.com/Chuanhsing/PoeCharm/master/Data/Translate/zh-rCN/tree_sd.csv',
          { headers: { 'User-Agent': 'WebPoB-Sync/0.3' } },
        );
        if (res.ok) {
          for (const [k, v] of parseTranslationCsv(await res.text())) sd.set(k, v);
        }
      } catch {}
    })(),
  ]);
  return { dn, sd };
}

export type RawLuaUniqueEntry = Pick<CompactUniqueEntry, 'en' | 'b' | 's' | 'sk' | 'i' | 'e' | 'variants'>;

const KULEMAK_RING = 'Grip of Kulemak||Abyssal Signet';

function uniqueKey({ en, b }: Pick<RawLuaUniqueEntry, 'en' | 'b'>): string {
  return `${en}||${b}`;
}

export function indexPreviousUniques(uniques: readonly CompactUniqueEntry[]) {
  return new Map(uniques.map(u => [uniqueKey(u), u]));
}

// Only retire an old identity when its replacement is in the merged catalog.
// A second base alone is insufficient evidence (e.g. both Pragmatism bases).
const POE2_REPLACEMENTS = new Map([
  ['Infernoclasp||Plate Belt', 'Molten Tenet||Plate Belt'],
  ['Kingsguard||Full Plate', 'The Biting Gale||Full Plate'],
  ['The Dancing Mirage||Wayfarer Jacket', 'Vow of Naoma||Wayfarer Jacket'],
  ["Aerisvane's Wings||Burnished Gauntlets", 'Pledge of Absolution||Burnished Gauntlets'],
  ['Horns of Bynden||Rusted Greathelm', 'Horns of Brynden||Rusted Greathelm'],
  ['Midnight Braid||Rawhide Belt', 'Midnight Braid||Linen Belt'],
  ['Umbilicus Immortalis||Linen Belt', 'Umbilicus Immortalis||Rawhide Belt'],
  ['Silks of Veneration||Enlightened Robe', 'Silks of Veneration||Arcane Raiment'],
  ['Irongrasp||Vagabond Armour', 'Irongrasp||Knight Armour'],
  ["Zerphi's Serape||Scalper's Jacket", "Zerphi's Serape||Reckoner Jacket"],
  ['Beetlebite||Velour Shoes', 'Beetlebite||Threaded Shoes'],
  ['Killjoy||Linen Wraps', 'Killjoy||Buckled Wraps'],
  ['Nightfall||Fortress Tower Shield', 'Nightfall||Glacial Fortress'],
]);

// Keep the catalog's verified trade bases when matching these upstream aliases.
const POE2_TRADE_BASES = new Map([
  ['Nebuloch||Execratus Hammer', 'Brigand Mace'],
  ['Prism Guardian||Intricate Crest Shield', 'Sectarian Crest Shield'],
]);

function preserveDisplayRolls(lines: string[], previous?: string[]): string[] {
  if (!previous) return lines;
  // Match only the same skill/seed description. The raw exporter uses the
  // midpoint for level 1–20 skills and Timeless seeds, unlike curated previews.
  const key = (line: string) => line.toLowerCase().replace(/charm slots$/, 'charm slot');
  return lines.map((line, i) => {
    const prior = previous[i];
    if (!prior) return line;
    if (line.startsWith('Grants Skill: Level 10 ') &&
        line === prior.replace(/^Grants Skill: Level \d+ /, 'Grants Skill: Level 10 ')) return prior;
    if (line.startsWith('Glorifying the defilement of ') &&
        line.replace(/\d+/, '#') === prior.replace(/\d+/, '#')) return prior;
    return key(prior) === key(line) ? prior : line;
  });
}

function selectedExplicits(lines: string[], previous?: CompactUniqueEntry): string[] {
  const current = preserveDisplayRolls(lines, previous?.e);
  if (!previous?.variants || current.length !== previous.e.length) return current;
  const { variants, e } = previous;
  // Keep a curated default (including its order) only while the new lines
  // are all known variant choices. A new or changed modifier must still win.
  const hasDefault = variants.some(v => v.e.length === e.length && v.e.every((line, i) => line === e[i]));
  return hasDefault && current.every(line => variants.some(v => v.e.includes(line))) ? e : current;
}

export function enrichExportedUniques(
  uniques: ReadonlyArray<RawLuaUniqueEntry>,
  zhDict: ReadonlyMap<string, string>,
  previous: ReadonlyMap<string, CompactUniqueEntry>,
  game: 'poe1' | 'poe2' = 'poe2',
) {
  const poe2 = game === 'poe2';
  // Seed in catalog order so the generated and special items outside the
  // flat Lua categories, and legacy bases, retain their position and metadata.
  const merged = new Map(poe2 ? previous : []);
  for (const u of uniques) {
    const alias = poe2 && POE2_TRADE_BASES.get(uniqueKey(u));
    const b = alias && previous.has(uniqueKey({ en: u.en, b: alias })) ? alias : u.b;
    const key = uniqueKey({ en: u.en, b });
    const prev = previous.get(key);
    const kulemak = poe2 && key === KULEMAK_RING;
    const zh = poe2 ? prev?.zh ?? (kulemak ? '库勒马克的掌握' : zhDict.get(u.en)) : zhDict.get(u.en) ?? prev?.zh;
    const bz = poe2 ? prev?.bz ?? zhDict.get(b) : zhDict.get(b) ?? prev?.bz;
    const entry: CompactUniqueEntry = {
      ...(poe2 ? prev : undefined),
      ...u,
      ...(zh ? { zh } : {}),
      ...(kulemak ? { zhTw: prev?.zhTw ?? '骷髏馬克的掌握' } : {}),
      b,
      ...(bz ? { bz } : {}),
      e: selectedExplicits(Array.isArray(u.e) ? u.e : [], poe2 ? prev : undefined),
    };
    if (kulemak && u.variants && prev?.variants) {
      // Upstream can renumber variants when it removes a mod. Translation
      // belongs to the label, and the incoming list owns option eligibility.
      const translations = new Map(prev.variants.map(option => [option.en, option]));
      entry.variants = u.variants.map(option => {
        const prior = translations.get(option.en);
        return { ...option, zh: prior?.zh ?? option.zh, zhTw: prior?.zhTw ?? option.zhTw };
      });
    }
    if (poe2 && prev?.cultivated && entry.variants) {
      // Eligibility comes from the client rather than Lua. Keep it only when
      // explicit positions still match, also restoring JSON arrays which Lua
      // serializes as {} when a variant has no remaining eligible modifier.
      entry.variants = entry.variants.map(option => {
        const prior = prev.variants?.find(v => v.id === option.id);
        if (!prior?.cultivated || JSON.stringify(prior.e) !== JSON.stringify(option.e)) return option;
        return { ...prior, ...option, cultivated: prior.cultivated };
      });
    }
    if (typeof u.sk === 'string' && u.sk.trim()) entry.sk = u.sk.trim();
    else delete entry.sk;
    if (Array.isArray(u.i) && u.i.length) entry.i = preserveDisplayRolls(u.i, poe2 ? prev?.i : undefined);
    else delete entry.i;
    merged.set(key, entry);
  }
  if (poe2) {
    for (const [old, replacement] of POE2_REPLACEMENTS) {
      if (merged.has(replacement)) merged.delete(old);
    }
  }
  const enrichedUniques = [...merged.values()];
  const zhUniqueHits = enrichedUniques.filter(u => u.zh).length;
  return { enrichedUniques, zhUniqueHits };
}

export function luaExportTargets(game: 'poe1' | 'poe2', cacheDir: string, publicDir: string) {
  // PoE 2 Lua bases are keyed by metadata ID and contain only raw combat
  // stats. The display-name catalog also owns translations, historical
  // variants, crafting tags, requirements and sockets. Never promote the
  // raw map over that catalog, even temporarily during a failed export.
  return {
    bases: game === 'poe2' ? path.join(cacheDir, 'poe2-bases-lua.json') : path.join(publicDir, 'poe1-bases.json'),
    gems: path.join(cacheDir, `${game}-gems-lua.json`),
    uniques: path.join(cacheDir, `${game}-uniques-lua.json`),
    ...(game === 'poe1' ? { clusters: path.join(publicDir, 'poe1-clusters.json') } : {}),
  };
}

const POE2_ACTIVE_GEM_PATH = /^Metadata\/Items\/Gems?\/SkillGem/i;
const NON_PLAYABLE_GEM_NAME = /\{0\}|\b(?:Royale|Test|Playtest|DNT|WIP|Unused)\b|Coming Soon/i;

function canonicalPoe2GemId(lua: ExportedGemData): string {
  const variant = lua.variantId ?? lua.gemId?.split('/').at(-1)?.replace(/^SkillGem/i, '') ?? '';
  return 'poe2_' + variant.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
}

function cleanLuaGemDescription(value: string | undefined): string | undefined {
  return value?.replace(/\[(?:[^\]|]+\|)?([^\]]+)\]/g, '$1').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

// Only parts exported directly by export_pob_data.lua carry sdata.fromItem;
// pre-existing curated multi-part gems never set part.sdata.fromItem and must
// remain untouched during Lua resyncs.
function hasLuaOwnedParts(entry: GemEntry): boolean {
  return Boolean(entry.parts?.length && entry.parts.some(part => part.sdata?.fromItem === true));
}

function sameStringArray(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((line, index) => line === b[index]);
}

export function splitLuaStatLines(lines: readonly string[] | undefined): string[] | undefined {
  return lines?.flatMap(line => line.replace(/\\n/g, '\n').match(/[^\r\n]+/g) ?? []);
}

function buildLuaOwnedLevel(snapshot: ExportedGemLevel, previous?: ExportedGemLevel): ExportedGemLevel | undefined {
  const next: ExportedGemLevel = {};
  for (const key of ['am', 'de', 'mc', 'rl'] as const) {
    if (snapshot[key] !== undefined) next[key] = snapshot[key];
  }
  if (snapshot.cmods?.length) next.cmods = structuredClone(snapshot.cmods);
  if (snapshot.bd && Object.keys(snapshot.bd).length > 0) next.bd = structuredClone(snapshot.bd);
  if (snapshot.sdata && Object.keys(snapshot.sdata).length > 0) next.sdata = { ...snapshot.sdata };
  const statLines = splitLuaStatLines(snapshot.st);
  if (statLines?.length) {
    next.st = statLines;
    if (sameStringArray(previous?.st, statLines)) {
      if (previous?.stZh) next.stZh = [...previous.stZh];
      if (previous?.stZhTw) next.stZhTw = [...previous.stZhTw];
    }
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function buildLuaOwnedPart(source: ExportedStatSet | GemPartEntry, idx: number, previous?: GemPartEntry): GemPartEntry {
  const name = ('name' in source && typeof source.name === 'string' ? source.name : source.label) ?? previous?.name ?? `Part ${idx}`;
  const next: GemPartEntry = { idx, name };
  if (previous?.nameZh) next.nameZh = previous.nameZh;
  if (previous?.nameZhTw) next.nameZhTw = previous.nameZhTw;

  if (source.baseFlags) {
    const flags = source.baseFlags;
    if (flags.attack || flags.nonWeaponAttack) next.attack = true;
    else if (flags.attack === false || flags.nonWeaponAttack === false) next.attack = false;
    for (const flag of ['spell', 'melee', 'area', 'projectile', 'hit'] as const) {
      if (typeof flags[flag] === 'boolean') next[flag] = flags[flag];
    }
  } else {
    for (const flag of ['attack', 'spell', 'melee', 'area', 'projectile', 'hit'] as const) {
      const value = (source as GemPartEntry)[flag];
      if (typeof value === 'boolean') next[flag] = value;
    }
  }

  if (source.am !== undefined) next.am = source.am;
  if (source.de !== undefined) next.de = source.de;
  if (source.bd && Object.keys(source.bd).length > 0) next.bd = structuredClone(source.bd);
  if (source.cmods?.length) next.cmods = structuredClone(source.cmods);
  if (source.sdata && Object.keys(source.sdata).length > 0) next.sdata = { ...source.sdata };
  const statLines = splitLuaStatLines(source.st);
  if (statLines?.length) {
    next.st = statLines;
    if (sameStringArray(previous?.st, statLines)) {
      if (previous?.stZh) next.stZh = [...previous.stZh];
      if (previous?.stZhTw) next.stZhTw = [...previous.stZhTw];
    }
  }
  if (source.ls && Object.keys(source.ls).length > 0) {
    const nextLs: Record<string, ExportedGemLevel> = {};
    for (const [level, snapshot] of Object.entries(source.ls)) {
      const built = buildLuaOwnedLevel(snapshot, previous?.ls?.[level]);
      if (built) nextLs[level] = built;
    }
    if (Object.keys(nextLs).length > 0) next.ls = nextLs;
  }
  return next;
}

function sameNormalizedStats(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (!a?.length && !b?.length) return true;
  return sameStringArray(a, splitLuaStatLines(b));
}

function refreshLuaOwnedParts(
  existingParts: readonly GemPartEntry[],
  incomingSets: readonly (ExportedStatSet | GemPartEntry)[],
): GemPartEntry[] {
  const labels = incomingSets.map(source => ('name' in source && typeof source.name === 'string' ? source.name : source.label));
  const incomingNames = new Set(labels.filter((name): name is string => Boolean(name)));
  const matched = new Array<GemPartEntry | undefined>(incomingSets.length);
  const used = new Set<GemPartEntry>();

  const claim = (
    predicate: (part: GemPartEntry, source: ExportedStatSet | GemPartEntry, label: string | undefined, idx: number) => boolean,
  ) => {
    for (let index = 0; index < incomingSets.length; index++) {
      if (matched[index]) continue;
      const source = incomingSets[index]!;
      const label = labels[index];
      const idx = index + 1;
      const hit = existingParts.find(part => !used.has(part) && predicate(part, source, label, idx));
      if (hit) {
        matched[index] = hit;
        used.add(hit);
      }
    }
  };

  // Match duplicate labels by (label + stats + index), then (label + stats),
  // then (label + index), then remaining exact label or unclaimed unnamed slot.
  claim((part, source, label, idx) => Boolean(label) && part.name === label && part.idx === idx && sameNormalizedStats(part.st, source.st));
  claim((part, source, label) => Boolean(label) && part.name === label && sameNormalizedStats(part.st, source.st));
  claim((part, _source, label, idx) => Boolean(label) && part.name === label && part.idx === idx);
  claim((part, _source, label, idx) => (label ? part.name === label : part.idx === idx && !incomingNames.has(part.name)));

  return incomingSets.map((source, index) => buildLuaOwnedPart(source, index + 1, matched[index]));
}

export function mergeExplicitSecondaryAttackMultipliers(
  parts: readonly GemPartEntry[],
  sets: readonly ExportedStatSet[],
): GemPartEntry[] {
  return parts.map(part => {
    const atIndex = sets[part.idx - 1];
    if (part.idx === 1 || atIndex?.label !== part.name || !atIndex.levels || atIndex.baseFlags?.hit === false) return part;
    const levels = Array.isArray(atIndex.levels)
      ? atIndex.levels.map((level, index) => [String(index + 1), level] as const)
      : Object.entries(atIndex.levels);
    let ls = part.ls;
    for (const [level, row] of levels) {
      // PoB applies UseSetAttackMulti during generation. A raw secondary
      // multiplier of 1 explicitly overrides the primary damage with 100%.
      if (row?.baseMultiplier !== 1 || ls?.[level]?.am === 100) continue;
      if (ls === part.ls) ls = { ...part.ls };
      ls![level] = { ...ls![level], am: 100 };
    }
    return ls === part.ls ? part : { ...part, ls };
  });
}

function mergeLuaGem(entry: GemEntry, lua: ExportedGemData, game: 'poe1' | 'poe2', grantsOnly = false): GemEntry {
  const enriched: GemEntry = lua.grants
    ? { ...entry, gemKey: lua.gemId, variantId: lua.variantId, grants: lua.grants }
    : { ...entry };
  if (grantsOnly || entry.legacyRemoved || lua.snapshotIncomplete) return lua.grants ? enriched : entry;
  if (lua.cd === undefined) delete enriched.cd;
  for (const key of ['ct', 'cd', 'dm', 'cc', 'asm', 'mrp', 'mrf', 'sr', 'bd', 'am', 'de', 'mc', 'sdata', 'qs', 'ls',
    'cmods', 'qmods', 'stypes', 'mstypes', 'reqTypes', 'addTypes', 'excTypes', 'altIds', 'supportContext',
    'additionalGrantedEffectIds', 'zhTw', 'descZh', 'descZhTw', 'cls', 'tier', 'attr', 'gid']) {
    if (lua[key] !== undefined) enriched[key] = lua[key];
  }
  if (lua.ls) {
    enriched.ls = Object.fromEntries(Object.entries(lua.ls).map(([level, row]) => [
      level, row.st ? { ...row, st: splitLuaStatLines(row.st) } : row,
    ]));
  }
  if (lua.partsIncomplete) {
    // Keep previously evaluated parts and localization intact when Lua failed to evaluate a part snapshot.
  } else if (lua.parts && !entry.parts) {
    const incomingParts = lua.statSets ?? lua.parts;
    if (incomingParts.length) {
      enriched.parts = refreshLuaOwnedParts([], incomingParts);
      delete enriched.statSets;
    }
  } else if (entry.parts && hasLuaOwnedParts(entry)) {
    const incomingParts = lua.statSets ?? lua.parts;
    if (incomingParts?.length) {
      enriched.parts = refreshLuaOwnedParts(entry.parts, incomingParts);
      delete enriched.statSets;
    } else {
      delete enriched.parts;
    }
  } else if (lua.statSets && !enriched.parts) {
    enriched.statSets = lua.statSets;
  }
  if (game === 'poe2' && enriched.parts && !lua.partsIncomplete && lua.statSets) {
    enriched.parts = mergeExplicitSecondaryAttackMultipliers(enriched.parts, lua.statSets);
  }
  const statLines = splitLuaStatLines(lua.st);
  if (statLines?.length) enriched.st = statLines;
  else if (lua.st) {
    delete enriched.st;
    delete enriched.stZh;
    delete enriched.stZhTw;
  }
  if (game === 'poe2') {
    const desc = cleanLuaGemDescription(lua.desc);
    if (desc && !entry.desc) enriched.desc = desc;
    if (lua.reqLv && !entry.reqLv) enriched.reqLv = lua.reqLv;
    if (enriched.qs && Object.keys(enriched.qs).length === 0) delete enriched.qs;
    // These sparse fields disappear when the upstream effect no longer qualifies.
    for (const key of ['astypes', 'imt', 'sgo', 'cbs', 'ut', 'geid']) {
      if (lua[key] !== undefined) enriched[key] = lua[key];
      else if (key !== 'geid' || entry.ut) delete enriched[key];
    }
    if (lua.mstypes !== undefined) enriched.mstypes = lua.mstypes;
  }
  return enriched;
}

export function mergeExportedLuaGems(
  existingGems: readonly GemEntry[],
  luaGemsMap: Record<string, ExportedGemData>,
  game: 'poe1' | 'poe2',
  grantsOnly = false,
): GemEntry[] {
  const luaGems = indexExportedLuaGems(luaGemsMap);
  const matched = new Set<ExportedGemData>();
  const gidOwners = new Map<string, GemEntry | null>();
  if (game === 'poe2') {
    for (const entry of existingGems) {
      if (typeof entry.gid !== 'string') continue;
      const key = `${entry.cat}:${normalizeGemMetadata(entry.gid)}`;
      gidOwners.set(key, gidOwners.has(key) ? null : entry);
    }
  }
  const merged = existingGems.map(entry => {
    const supportName = entry.cat === 'support' ? entry.en.replace(/\s+support$/i, '') : undefined;
    const lua = resolveExportedLuaGemRecord(entry, luaGems) ?? resolveExportedLuaGemRecord({ en: supportName }, luaGems);
    if (!lua || Boolean(lua.sup) !== (entry.cat === 'support')) return entry;
    const luaMetadata = lua.gid ?? (lua.sup ? undefined : lua.gemId);
    if (!lua.snapshotIncomplete && game === 'poe2' && typeof entry.gid === 'string' && luaMetadata &&
        normalizeGemMetadata(entry.gid) !== normalizeGemMetadata(luaMetadata)) {
      const key = `${entry.cat}:${normalizeGemMetadata(luaMetadata)}`;
      const owner = gidOwners.get(key);
      const sameEffect = [entry.geid, entry.grantedEffectId].some(effect => {
        if (typeof effect !== 'string' || !effect.trim()) return false;
        const id = effect.trim().toLowerCase();
        return luaGems.byIdentity.get(id) === lua && [lua.geid, lua.grantedEffectId]
          .some(luaEffect => luaEffect?.trim().toLowerCase() === id);
      });
      if (!sameEffect || entry.en.trim().toLowerCase() !== lua.en.trim().toLowerCase() ||
          (owner !== undefined && owner !== entry)) return entry;
      if (!entry.legacyRemoved) gidOwners.set(key, entry);
    }
    matched.add(lua);
    return mergeLuaGem(entry, lua, game, grantsOnly);
  });

  // Weapon and item variants can share one public ID. Keep their actual
  // ordered lists separate, selected by skillId at runtime.
  if (game === 'poe2') {
    const aliases = new Map<string, ExportedGemData>();
    for (const row of Object.values(luaGemsMap)) {
      if (row.grants && row.grantedEffectId && !matched.has(row)) aliases.set(row.grantedEffectId, row);
    }
    for (const entry of merged) {
      if (!entry.grants || !Array.isArray(entry.altIds)) continue;
      const variants = entry.altIds.flatMap(id => {
        const row = aliases.get(id);
        return row ? [{ gemKey: row.gemId, gameId: row.gameId, variantId: row.variantId, grants: row.grants }] : [];
      });
      if (variants.length) entry.grantVariants = variants;
    }
  }
  if (grantsOnly) return merged;
  if (game === 'poe2') {
    const ids = new Set(merged.map(entry => entry.id));
    // Several main skills already carry weapon and item variants as aliases.
    const identities = new Set(merged.filter(entry => entry.cat === 'active').flatMap(entry =>
      [entry.gid, entry.geid, ...(Array.isArray(entry.altIds) ? entry.altIds : [])]
        .filter((value): value is string => typeof value === 'string').map(normalizeGemMetadata),
    ));
    const occupiedGids = new Set([...existingGems, ...merged].flatMap(entry =>
      typeof entry.gid === 'string' ? [normalizeGemMetadata(entry.gid)] : [],
    ));
    for (const lua of Object.values(luaGemsMap).sort((a, b) => (a.gemId ?? '').localeCompare(b.gemId ?? ''))) {
      if (matched.has(lua) || lua.snapshotIncomplete || lua.sup || !lua.gemId || !POE2_ACTIVE_GEM_PATH.test(lua.gemId) ||
          NON_PLAYABLE_GEM_NAME.test(lua.en) || /\{0\}|Royale|Playtest|DNT|SkillGemTest/i.test(lua.gemId)) continue;
      const id = canonicalPoe2GemId(lua);
      const gid = lua.gid ?? lua.gemId;
      const luaIdentities = [lua.gemId, gid, lua.grantedEffectId]
        .filter((value): value is string => Boolean(value)).map(normalizeGemMetadata);
      if (ids.has(id) || occupiedGids.has(normalizeGemMetadata(gid)) || luaIdentities.some(key => identities.has(key))) continue;
      const altIds = [...new Set([
        lua.gemId, gid, gid.split('/').at(-1), lua.variantId, lua.grantedEffectId,
        lua.baseTypeName !== lua.en ? lua.baseTypeName : undefined, ...(lua.altIds ?? []),
      ].filter((value): value is string => Boolean(value)))].sort();
      const entry = mergeLuaGem({
        id, gid, en: lua.en.trim(), cat: 'active', color: lua.color ?? 'white',
        tags: lua.tags ?? ['grants_active_skill'], altIds, attr: lua.attr ?? [0, 0, 0], cls: [],
        ...(lua.gtype ? { gtype: lua.gtype } : {}),
        ...(lua.wreq ? { wreq: lua.wreq } : {}),
        ...(lua.internalOnly ? { internalOnly: true } : {}),
      }, lua, game);
      entry.altIds = altIds;
      if (lua.grantedEffectId) entry.geid = lua.grantedEffectId;
      merged.push(entry);
      ids.add(id);
      occupiedGids.add(normalizeGemMetadata(gid));
      for (const key of luaIdentities) identities.add(key);
    }
  }
  return merged;
}

async function runGameExport(game: 'poe1' | 'poe2') {
  const upstreamSrc = path.join(
    CACHE_DIR,
    game === 'poe1' ? 'upstream-pob/src' : 'upstream-pob2/src',
  );
  const targetPaths = luaExportTargets(game, CACHE_DIR, PUBLIC_DATA_DIR);
  const { bases: outBases, gems: tmpGems, uniques: tmpUniques, clusters: outClusters } = targetPaths;
  const outUniques = path.join(PUBLIC_DATA_DIR, `${game}-uniques.json`);

  // Never replace a curated file with a partial raw export on a read failure.
  let previous = new Map<string, CompactUniqueEntry>();
  try {
    const catalog = JSON.parse(await fs.readFile(outUniques, 'utf-8')) as CompactUniquesPayload;
    previous = indexPreviousUniques(catalog.uniques);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  console.log(`\n=== Exporting ${game.toUpperCase()} Bases, Uniques, Clusters & Official Skill Tables via LuaJIT ===`);
  const [zhDict, clusterZh] = await Promise.all([
    fetchUniqueZhDict(game),
    game === 'poe1' ? fetchClusterZhDict() : Promise.resolve(null),
  ]);
  const { stdout } = await runProtectedLuaExport({
    game,
    luajitBin: LUAJIT_BIN,
    luaScript: EXPORT_LUA,
    upstreamSrc,
    clibsDir: CLIBS_DIR,
    targetPaths,
    validation: { requireExactGemKeyCount: true },
  });
  for (const line of stdout.split('\n')) {
    if (line.startsWith('Exported ')) console.log('  ' + line);
  }

  if (outClusters && clusterZh) {
    const rawCl = JSON.parse(await fs.readFile(outClusters, 'utf-8')) as {
      game: 'poe1';
      count: number;
      notables: Record<string, { en: string; st: string[] }>;
    };
    const enrichedClusters: Record<string, { en: string; zh?: string; st: string[]; sz?: string[] }> = {};
    let zhClHits = 0;
    for (const [k, v] of Object.entries(rawCl.notables)) {
      const zh = clusterZh.dn.get(v.en);
      if (zh) zhClHits++;
      const sz = v.st.map((l) => clusterZh.sd.get(l) ?? l);
      const anySz = sz.some((l, idx) => l !== v.st[idx]);
      enrichedClusters[k] = {
        en: v.en,
        ...(zh ? { zh } : {}),
        st: v.st,
        ...(anySz ? { sz } : {}),
      };
    }
    await fs.writeFile(
      outClusters,
      JSON.stringify({ game: 'poe1', count: rawCl.count, notables: enrichedClusters }),
      'utf-8',
    );
    console.log(`  ✓ Enriched ${zhClHits}/${rawCl.count} PoE 1 Cluster Jewel notables with ZH names`);
  }

  // Publish only the enriched catalog. Raw Lua records omit curated metadata.
  const rawUniques = JSON.parse(await fs.readFile(tmpUniques, 'utf-8')) as {
    game: 'poe1' | 'poe2';
    count: number;
    uniques: RawLuaUniqueEntry[];
  };
  const { enrichedUniques, zhUniqueHits } = enrichExportedUniques(rawUniques.uniques, zhDict, previous, game);
  await fs.writeFile(
    outUniques,
    JSON.stringify({ game, count: enrichedUniques.length, uniques: enrichedUniques }),
    'utf-8',
  );
  const uniqKb = Math.round(((await fs.stat(outUniques)).size / 1024) * 10) / 10;
  console.log(
    `  ✓ Enriched ${zhUniqueHits}/${enrichedUniques.length} ${game.toUpperCase()} Uniques with ZH names (${uniqKb} KB)`,
  );

  // Merge Lua-evaluated official skill numbers into existing bilingual poeX-gems.json (preserving all ZH names!)
  const existingPath = path.join(PUBLIC_DATA_DIR, `${game}-gems.json`);
  const existing = JSON.parse(await fs.readFile(existingPath, 'utf-8')) as ExistingGemsFile;
  const luaPayload = JSON.parse(await fs.readFile(tmpGems, 'utf-8')) as {
    gems: Record<string, ExportedGemData>;
    incompleteGrants?: Record<string, Pick<ExportedGemData, 'grants' | 'gameId' | 'variantId'>>;
  };
  for (const row of Object.values(luaPayload.gems)) {
    if (row.snapshotIncomplete && row.gemId) Object.assign(row, luaPayload.incompleteGrants?.[row.gemId]);
  }
  const mergedGems = mergeExportedLuaGems(existing.gems, luaPayload.gems, game);

  const outPayload = {
    ...existing,
    game,
    count: mergedGems.length,
    gems: mergedGems,
  };
  await fs.writeFile(existingPath, JSON.stringify(outPayload), 'utf-8');
  const sizeKb = Math.round((Buffer.byteLength(JSON.stringify(outPayload)) / 1024) * 10) / 10;
  const baseSizeKb = Math.round(((await fs.stat(outBases)).size / 1024) * 10) / 10;
  console.log(
    `  ✓ Enriched ${mergedGems.length} ${game.toUpperCase()} gems with official Lv.1-40 stats (${sizeKb} KB); bases (${baseSizeKb} KB)`,
  );
}

async function main() {
  await runGameExport('poe1');
  await runGameExport('poe2');
  console.log('\nDone!');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
