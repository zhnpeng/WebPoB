import { getDisplayItemModEntries, stripItemModTags, type Item, type ItemModLine } from '@webpob/core';
import { formatItemToPobText, getCatalystTags, interpolateModRanges, parseModLineRangeTag } from '@webpob/codec';
import {
  evaluateModSpawnTag, getBaseItemStats, getCraftMetaForGame, getItemModsForGame, getUniquesForGame,
  lookupUniqueNameEnFromZh, type CompactItemModEntry, type CompactUniqueVariant, type CraftCatalystDef,
} from '@webpob/data';
import { getItemPoe2Runes, getPoe2SocketLimits, setPoe2SocketCount } from './poe2RuneEditor';
import { convertsAugmentsToJewel, getPoe2ItemSockets } from './poe2ItemSockets';
import { isPoE2JewelItem } from './poe2JewelSockets';

export type CorruptionMode = 'clean' | 'corrupted' | 'double' | 'sanctified';
type Selection = Pick<CompactUniqueVariant, 'i' | 'e' | 'modTags'> & { ir?: readonly string[]; er?: readonly string[] };
export interface UniqueRoll {
  implicit: boolean;
  source: string;
  text: string;
  tags: string[];
  roll?: number;
  multiplier?: number;
  enchant: boolean;
  anoint: boolean;
  rune: boolean;
}

const range = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const plain = (line: string) => stripItemModTags(line).replace(/\[(?:[^\]|]*\|)?([^\]]+)\]/g, '$1');
const shape = (line: string) => plain(line).replace(new RegExp(range, 'g'), '0').replace(/[+-]?\d+(?:\.\d+)?/g, '#').toLowerCase();

export function uniqueEntry(item: Item) {
  const name = lookupUniqueNameEnFromZh(item.name, 'poe2') ?? item.name;
  return getUniquesForGame('poe2').find(entry => entry.en.toLowerCase() === name.toLowerCase());
}

export function corruptionMode(item: Item): CorruptionMode {
  return item.sanctified ? 'sanctified' : item.doubleCorrupted ? 'double' : item.corrupted ? 'corrupted' : 'clean';
}

export function catalystCategory(item: Item) {
  if (isPoE2JewelItem(item)) return 'jewel';
  if (/^(Ring|Belt|Amulet)/.test(item.slotType) || /\b(ring|amulet|belt)$/i.test(item.baseName) ||
      item.explicits.some(line => /CatalystsCanBeApplied|Catalysts can be applied/i.test(line))) return 'jewellery';
  return undefined;
}

export const catalystCap = (item: Item) => /Breach Ring/i.test(item.baseName) ? 40 : 20;
export const catalystKey = (c: CraftCatalystDef) => c.en.replace(/^Refined /, '').replace(/ Catalyst$/, '');

export function corruptionSlots(item: Item) {
  if (!item.corrupted && !item.doubleCorrupted) return 0;
  return item.explicits.some(line => /Can be modified while Corrupted/i.test(line)) ? 8 : item.doubleCorrupted ? 2 : 1;
}

export function corruptionChoices(item: Item, query = '', mods = getItemModsForGame('poe2')) {
  const tags = getBaseItemStats(item.baseName, 0, 'poe2', item)?.craftTags ?? [item.slotType.toLowerCase().replace(/ \d+$/, '').replace(' ', '_')];
  const special = corruptionSlots(item) === 8;
  const search = query.trim().toLowerCase();
  return mods.filter(m => m.p === 'corrupted' &&
    (special ? m.id.startsWith('SpecialCorruption') : !m.id.startsWith('SpecialCorruption') && evaluateModSpawnTag(m, tags).canSpawn) &&
    (!search || [...m.s, ...(m.sz ?? []), ...(m.stw ?? [])].join(' ').toLowerCase().includes(search)));
}

export function matchEnchant(row: UniqueRoll, choices: CompactItemModEntry[]) {
  return choices.find(m => shape(m.s[0]!) === shape(row.source));
}

function inferRoll(source: string, current: string) {
  const tagged = parseModLineRangeTag(source)?.[0];
  if (tagged !== undefined) return tagged;
  const match = range.exec(plain(source));
  if (!match || range.test(current)) return .5;
  const idx = plain(source).slice(0, match.index).match(/\d+(?:\.\d+)?/g)?.length ?? 0;
  const value = Number(plain(current).match(/-?\d+(?:\.\d+)?/g)?.[idx]);
  const min = Number(match[1]), max = Number(match[2]);
  return Number.isFinite(value) && min !== max ? clamp((value - min) / (max - min), 0, 1) : .5;
}

function structuredTags(meta?: ItemModLine) {
  if (!meta) return '';
  return (meta.bucket === 'rune' || meta.bucket === 'enchant' ? '{' + meta.bucket + '}' : '') +
    (['mutated', 'crafted', 'fractured', 'desecrated', 'unscalable'] as const)
      .filter(key => meta[key]).map(key => '{' + key + '}').join('');
}

/** Prefer the unscaled PoB source. Match by numeric template, never by position alone
 * because anoints, rune lines and legacy versions can change the order. */
export function uniqueRolls(item: Item, selection: Selection | undefined = uniqueEntry(item)): UniqueRoll[] {
  const rawMods = item.rawText?.split(/^Implicits:\s*\d+[ \t]*\r?$/im)[1];
  const raw = rawMods?.trim().split(/\r?\n/) ??
    item.rawText?.split(/\r?\n/).filter(line => range.test(line) || line.includes('{corruptedRange:')) ?? [];
  const meta = [...(item.modLines ?? [])];
  const result: UniqueRoll[] = [];
  for (const implicit of [true, false]) {
    const catalog = (implicit ? selection?.i : selection?.e) ?? [];
    const templates = implicit ? selection?.ir : selection?.er;
    for (const [idx, line] of (implicit ? item.implicits : item.explicits).entries()) {
      const key = shape(line);
      const mi = meta.findIndex(m => plain(m.line) === plain(line) && (m.bucket === 'explicit') !== implicit);
      const m = mi < 0 ? undefined : meta.splice(mi, 1)[0];
      const ri = raw.findIndex(r => shape(r) === key);
      const original = ri < 0 ? line : raw.splice(ri, 1)[0]!;
      const markers: string[] = [line, original, structuredTags(m)].join('').match(/\{[^}]+\}/g) ?? [];
      const rune = markers.includes('{rune}');
      const anoint = /^Allocates\s/i.test(plain(line));
      const enchant = !rune && !anoint && markers.includes('{enchant}');
      const ci = catalog[idx] && shape(catalog[idx]!) === key ? idx : catalog.findIndex(c => shape(c) === key);
      const template = templates?.[ci] ?? templates?.find(t => t && shape(t) === key);
      const source = range.test(original) || /\{corruptedRange:|\{tags:/i.test(original) ? original : line;
      const tags = source.match(/\{tags:([^}]+)\}/)?.[1]?.split(',') ?? m?.modTags ??
        (enchant || rune ? undefined : selection?.modTags?.[catalog[ci] ?? plain(line)]?.split(',')) ?? [];
      const useTemplate = !enchant && !rune && !anoint && !range.test(source) && template && shape(template) === key;
      const body = useTemplate ? template : source;
      const preserved = [...new Set(markers.filter(tag => !/^\{(?:range:|corruptedRange:|tags:|variant:)/i.test(tag) &&
        !(anoint && tag === '{enchant}' && !line.includes(tag))))].join('');
      const scalable = !implicit && !preserved.includes('{unscalable}') && /\d/.test(plain(body)) &&
        !/^(Has \d+ (?:Augment |Jewel |Charm )?Sockets?|Grants Skill:|Requires |Limited to:|Maximum Quality)/i.test(plain(body));
      const mult = Number(source.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? m?.corruptedRange ?? 1);
      result.push({
        implicit, rune, anoint, enchant, tags, source: preserved + plain(body), text: plain(line),
        roll: range.test(body) ? inferRoll(range.test(original) ? original : body, line) : undefined,
        multiplier: scalable ? clamp(mult, .78, 1.22) : undefined,
      });
    }
  }
  return result;
}

function scaleRoll(source: string, roll: number | undefined, mult: number, quality: number) {
  if (mult === 1 && !quality) return roll === undefined ? source : interpolateModRanges(source, roll);
  const scale = (sign: string, value: number, decimals: number) => {
    const unit = 10 ** decimals;
    const base = Math.round(Math.abs(value) * unit + 1e-9);
    const rounded = Math.round(base * mult + 1e-9);
    const result = Math.trunc(rounded * (100 + quality) / 100) / unit;
    if (!result) return '0';
    return ((value < 0) !== (sign === '-') ? '-' : sign === '+' ? '+' : '') + result;
  };
  const precision = (n: string) => n.split('.')[1]?.length ?? 0;
  if (roll !== undefined) {
    // Only scale the ranged fields, keeping fixed thresholds and decimal precision.
    const rolled = source.replace(/([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g,
      (_, sign: string, min: string, max: string) => scale(sign,
        Number(min) + (Number(max) - Number(min)) * roll, Math.max(precision(min), precision(max))));
    return interpolateModRanges(rolled);
  }
  return source.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (full, sign: string, n: string, i: number) => {
    if (/\b(?:per|every|up to|for|within|over|last|past|at least|at most|maximum of)\s+$/i.test(source.slice(0, i)) ||
        /^\s*(?:seconds?|metres?|meters?|stacks?|times?|enemies|allies)\b/i.test(source.slice(i + full.length))) return full;
    return scale(sign, Number(n), precision(n));
  });
}

/** Flat lines are for live calculations, rawText retains the source values for the next edit. */
export function saveUnique(item: Item, rows = uniqueRolls(item)): Item {
  if (item.rarity !== 'UNIQUE') return item;
  const base = getBaseItemStats(item.baseName, 0, 'poe2', item);
  const next: Item = { ...item, localStatsPrecomputed: false, implicits: [], explicits: [], modLines: [],
    ...(base ? { armourStats: base.armour, weaponStats: base.weapon } : {}) };
  const raw: Item = { ...next, implicits: [], explicits: [], modLines: undefined };
  const cat = getCraftMetaForGame('poe2')?.catalysts.find(c => catalystKey(c) === item.catalyst);
  const matchedTags = cat?.matchTags ?? getCatalystTags('poe2', item.catalyst, item.catalystQuality) ?? [];
  for (const row of rows) {
    const { implicit, tags, source, roll } = row;
    const mult = corruptionMode(item) === 'clean' ? 1 : row.multiplier ?? 1;
    const quality = !source.includes('{unscalable}') && tags.some(tag => matchedTags.includes(tag)) ? item.catalystQuality ?? 0 : 0;
    const prefix = (tags.length ? '{tags:' + tags.join(',') + '}' : '') +
      (roll === undefined ? '' : '{range:' + roll + '}') + (mult === 1 ? '' : '{corruptedRange:' + mult + '}');
    const taggedSource = row.anoint && !source.includes('{enchant}') ? '{enchant}' + source : source;
    (implicit ? raw.implicits : raw.explicits).push(prefix + taggedSource);
    const resolved = scaleRoll(plain(source), roll, mult, quality);
    const flags = source.match(/\{[^}]+\}/g)?.join('') ?? '';
    (implicit ? next.implicits : next.explicits).push(flags + resolved);
    next.modLines!.push({
      line: resolved, bucket: row.rune ? 'rune' : row.enchant || row.anoint ? 'enchant' : implicit ? 'implicit' : 'explicit',
      ...(tags.length ? { modTags: tags } : {}), ...(mult !== 1 ? { corruptedRange: mult } : {}),
      ...(flags.includes('{mutated}') ? { mutated: true } : {}),
      ...(flags.includes('{unscalable}') ? { unscalable: true } : {}),
    });
  }
  const sockets = getPoe2ItemSockets(item);
  if (!item.sockets && sockets.sockets) raw.sockets = next.sockets = sockets.sockets;
  const runes = getItemPoe2Runes(item);
  if (!item.runes && runes.length) raw.runes = next.runes = runes;
  if (sockets.jewelSocketCount && !sockets.explicitS && sockets.sockets) {
    raw.socketCount = next.socketCount = 0;
    raw.jewelSocketCount = next.jewelSocketCount = sockets.jewelSocketCount;
  }
  next.rawText = formatItemToPobText(raw, 'poe2');
  // The current formatter normalizes (min-max) to its midpoint. Put the ordered
  // tagged source back so a subsequent edit or XML import sees the same roll.
  const sources = [...raw.implicits, ...raw.explicits].filter(line => range.test(line));
  if (sources.length) next.rawText = next.rawText.split('\n').map(line => {
    if (!line.includes('{range:')) return line;
    const index = sources.findIndex(source => shape(source) === shape(line));
    return index >= 0 ? sources.splice(index, 1)[0]! : line;
  }).join('\n');
  if (item.catalyst && item.catalystQuality === 0 && !/^CatalystQuality:/m.test(next.rawText)) {
    next.rawText = next.rawText.replace(/^Catalyst:.*$/m, () => 'Catalyst: ' + item.catalyst + '\nCatalystQuality: 0');
  }
  if (convertsAugmentsToJewel(item)) next.rawText = next.rawText.replace(/^Sockets:.*$/im, 'Sockets: J');
  return next;
}

export function setCorruptionMode(item: Item, mode: CorruptionMode, slot: string, rows = uniqueRolls(item)): Item {
  const corrupted = mode === 'corrupted' || mode === 'double';
  const { currentSockets, baseArtificerMax } = getPoe2SocketLimits(slot, item);
  const limit = baseArtificerMax + (mode === 'double' ? 2 : corrupted ? 1 : 0);
  if (baseArtificerMax && getItemPoe2Runes(item).length > limit) return item;
  const resized = baseArtificerMax && currentSockets > limit ? setPoe2SocketCount(item, slot, limit) : item;
  const next = { ...resized, corrupted, doubleCorrupted: mode === 'double', sanctified: mode === 'sanctified',
    quality: !corrupted && item.quality > 20 ? 20 : item.quality };
  let remaining = corruptionSlots(next);
  return saveUnique(next, rows.filter(row => !row.enchant || remaining-- > 0));
}

export function setCorruptedEnchant(item: Item, rows: UniqueRoll[], index: number, mod?: CompactItemModEntry) {
  const choices = corruptionChoices(item);
  const existing = rows.filter(r => r.enchant);
  if (index < 0 || index >= corruptionSlots(item) || index > existing.length) return item;
  if (mod && (!choices.includes(mod) || existing.some((r, i) => i !== index && matchEnchant(r, choices)?.g === mod.g))) return item;
  const next = rows.filter(row => row !== existing[index]);
  if (mod) {
    const text = mod.s[0]!;
    next.splice(existing[index] ? rows.indexOf(existing[index]!) : next.length, 0, {
      text, source: '{enchant}' + text, implicit: true, enchant: true, rune: false, anoint: false,
      tags: mod.tags ?? [], roll: range.test(text) ? .5 : undefined,
    });
  }
  return saveUnique(item, next);
}

// Older imports carry provenance only in modLines, newer core builds expose it on display entries.
export function itemDisplayRows(item: Item, implicit: boolean) {
  return (implicit ? item.implicits : item.explicits).flatMap(line =>
    getDisplayItemModEntries([line], item.variant).map(entry => {
      const meta = item.modLines?.find(m => plain(m.line) === entry.text && (m.bucket === 'explicit') !== implicit);
      return { ...entry,
        isEnchant: ('isEnchant' in entry && !!entry.isEnchant) || line.includes('{enchant}') || meta?.bucket === 'enchant' || /^Allocates /.test(entry.text),
        isMutated: ('isMutated' in entry && !!entry.isMutated) || line.includes('{mutated}') || !!meta?.mutated,
      };
    }));
}
