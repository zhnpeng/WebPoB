import { getDisplayItemModEntries, stripItemModTags, type Item, type ItemModLine } from '@webpob/core';
import { formatItemToPobText, parseItemText, parseModLineRangeTag } from '@webpob/codec';
import type { CraftedCoreItem } from '@webpob/craft';
import {
  evaluateModSpawnTag, getBaseItemStats, getItemModsForGame, getUniquesForGame,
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
  /** The slider displays the first ratio until the player adjusts the whole row. */
  roll?: number;
  rolls?: number[];
  multiplier?: number;
  enchant: boolean;
  anoint: boolean;
  rune: boolean;
}

const range = /([+-]?)\(([+-]?\d+(?:\.\d+)?)\s*-\s*([+-]?\d+(?:\.\d+)?)\)/;
const numericField = new RegExp(range.source + '|[+-]?\\d+(?:\\.\\d+)?', 'g');
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const plain = (line: string) => stripItemModTags(line).replace(/\[(?:[^\]|]*\|)?([^\]]+)\]/g, '$1');
export const uniqueModShape = (line: string) => plain(line).replace(numericField, '#').toLowerCase()
  .replace(/\b(slot|time|charge|target|socket|skill|stack|second|metre|meter)s\b/g, '$1')
  .replace(/\benemies\b/g, 'enemy').replace(/\ballies\b/g, 'ally').replace(/\s+/g, ' ').trim();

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
  return choices.find(m => uniqueModShape(m.s[0]!) === uniqueModShape(row.source));
}

function inferRolls(source: string, current: string) {
  const tagged = parseModLineRangeTag(source) ?? parseModLineRangeTag(current);
  const values = plain(current).match(numericField) ?? [];
  const rolls: number[] = [];
  // Count fixed numbers as fields too, but only consume ratios for ranges.
  for (const [index, match] of [...plain(source).matchAll(numericField)].entries()) {
    const [, sign, low, high] = match;
    if (low === undefined) continue;
    const value = Number(values[index]) * (sign === '-' ? -1 : 1);
    const min = Number(low), max = Number(high);
    rolls.push(tagged?.[rolls.length] ?? tagged?.[0] ??
      (Number.isFinite(value) && min !== max ? clamp((value - min) / (max - min), 0, 1) : .5));
  }
  return rolls.length ? rolls : undefined;
}

export function setDivineRoll(row: UniqueRoll, roll: number): UniqueRoll {
  return { ...row, roll, rolls: row.rolls?.map(() => roll) };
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
  // Anoint edits can invalidate the text while leaving the codec's source metadata intact.
  const text = item.rawText ?? (item.modLines?.some(m => 'corruptionSource' in m) ? formatItemToPobText(item, 'poe2') : undefined);
  const rawMods = text?.split(/^Implicits:\s*\d+[ \t]*\r?$/im)[1];
  const raw = rawMods?.trim().split(/\r?\n/) ??
    text?.split(/\r?\n/).filter(line => range.test(line) || line.includes('{corruptedRange:')) ?? [];
  const meta = [...(item.modLines ?? [])];
  const result: UniqueRoll[] = [];
  for (const implicit of [true, false]) {
    const catalog = (implicit ? selection?.i : selection?.e) ?? [];
    const templates = implicit ? selection?.ir : selection?.er;
    for (const [idx, line] of (implicit ? item.implicits : item.explicits).entries()) {
      const key = uniqueModShape(line);
      const mi = meta.findIndex(m => plain(m.line) === plain(line) && (m.bucket === 'explicit') !== implicit);
      const m = mi < 0 ? undefined : meta.splice(mi, 1)[0];
      const ri = raw.findIndex(r => uniqueModShape(r) === key);
      const original = ri < 0 ? line : raw.splice(ri, 1)[0]!;
      const markers: string[] = [line, original, structuredTags(m)].join('').match(/\{[^}]+\}/g) ?? [];
      const rune = markers.includes('{rune}');
      const anoint = /^Allocates\s/i.test(plain(line));
      const enchant = !rune && !anoint && markers.includes('{enchant}');
      const ci = catalog[idx] && uniqueModShape(catalog[idx]!) === key ? idx : catalog.findIndex(c => uniqueModShape(c) === key);
      const template = templates?.[ci] ?? templates?.find(t => t && uniqueModShape(t) === key);
      const source = range.test(original) || /\{corruptedRange:|\{tags:/i.test(original) ? original : line;
      const tags = source.match(/\{tags:([^}]+)\}/)?.[1]?.split(',') ?? m?.modTags ??
        (enchant || rune ? undefined : selection?.modTags?.[catalog[ci] ?? plain(line)]?.split(',')) ?? [];
      const useTemplate = !enchant && !rune && !anoint && !markers.includes('{unscalable}') &&
        !range.test(source) && template && range.test(template) && uniqueModShape(template) === key;
      const body = useTemplate ? template : source;
      const preserved = [...new Set(markers.filter(tag => !/^\{(?:range:|corruptedRange:|tags:|variant:)/i.test(tag) &&
        !(anoint && tag === '{enchant}' && !line.includes(tag))))].join('');
      const scalable = !implicit && !preserved.includes('{unscalable}') && /\d/.test(plain(body)) &&
        !/^(Has \d+ (?:Augment |Jewel |Charm )?Sockets?|Grants Skill:|Requires |Limited to:|Maximum Quality)/i.test(plain(body));
      const mult = Number(source.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? m?.corruptedRange ?? 1);
      const rolls = range.test(body) ? inferRolls(body, useTemplate ? source : line) : undefined;
      result.push({
        implicit, rune, anoint, enchant, tags, source: preserved + plain(body), text: plain(line),
        roll: rolls?.[0], rolls,
        multiplier: scalable ? clamp(mult, .78, 1.22) : undefined,
      });
    }
  }
  return result;
}

/** Build an unscaled PoB source and let the codec resolve both live stats and XML provenance. */
export function saveUnique(item: Item, rows = uniqueRolls(item)): Item {
  if (item.rarity !== 'UNIQUE') return item;
  const base = getBaseItemStats(item.baseName, 0, 'poe2', item);
  const raw: Item = { ...item, localStatsPrecomputed: false, implicits: [], explicits: [], modLines: undefined };
  for (const row of rows) {
    const { implicit, tags, source, roll, rolls } = row;
    const mult = corruptionMode(item) === 'clean' ? 1 : row.multiplier ?? 1;
    const ratios = roll === undefined || rolls?.[0] === roll ? rolls : rolls?.map(() => roll) ?? [roll];
    const prefix = (tags.length ? '{tags:' + tags.join(',') + '}' : '') +
      (ratios ? '{range:' + ratios.join(',') + '}' : '') + (mult === 1 ? '' : '{corruptedRange:' + mult + '}');
    const taggedSource = row.anoint && !source.includes('{enchant}') ? '{enchant}' + source : source;
    (implicit ? raw.implicits : raw.explicits).push(prefix + taggedSource);
  }
  const sockets = getPoe2ItemSockets(item);
  if (!item.sockets && sockets.sockets) raw.sockets = sockets.sockets;
  const runes = getItemPoe2Runes(item);
  if (!item.runes && runes.length) raw.runes = runes;
  if (sockets.jewelSocketCount && !sockets.explicitS && sockets.sockets) {
    raw.socketCount = 0;
    raw.jewelSocketCount = sockets.jewelSocketCount;
  }
  let rawText = formatItemToPobText(raw, 'poe2');
  // The current formatter normalizes (min-max) to its midpoint. Put the ordered
  // tagged source back so a subsequent edit or XML import sees the same roll.
  const sources = [...raw.implicits, ...raw.explicits].filter(line => range.test(line));
  if (sources.length) rawText = rawText.split('\n').map(line => {
    if (!line.includes('{range:')) return line;
    const index = sources.findIndex(source => uniqueModShape(source) === uniqueModShape(line));
    return index >= 0 ? sources.splice(index, 1)[0]! : line;
  }).join('\n');
  if (item.catalyst && item.catalystQuality === 0 && !/^CatalystQuality:/m.test(rawText)) {
    rawText = rawText.replace(/^Catalyst:.*$/m, () => 'Catalyst: ' + item.catalyst + '\nCatalystQuality: 0');
  }
  if (convertsAugmentsToJewel(item)) rawText = rawText.replace(/^Sockets:.*$/im, 'Sockets: J');
  const parsed = parseItemText(rawText, undefined, 'poe2');
  if (!parsed) return item;
  const currentEnchants = parsed.modLines
    ?.filter((m) => m.bucket === 'enchant' && !/^Allocates\s+/i.test(m.line))
    .map((m) => m.line);
  const next: CraftedCoreItem = {
    ...item, ...parsed, rawText, craftState: undefined,
    corruptedImplicits: currentEnchants?.length ? currentEnchants : undefined,
    localStatsPrecomputed: false,
    id: item.id, name: item.name, nameZh: item.nameZh, nameZhTw: item.nameZhTw,
    baseName: item.baseName, baseNameZh: item.baseNameZh, baseNameZhTw: item.baseNameZhTw,
    slotType: item.slotType, armourStats: base?.armour, weaponStats: base?.weapon,
    variant: item.variant, selectedVariant: item.selectedVariant, variantAlts: item.variantAlts,
    modLines: parsed.modLines, grantedSkills: parsed.grantedSkills,
  };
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
      tags: mod.tags ?? [], roll: range.test(text) ? .5 : undefined, rolls: inferRolls(text, text),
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
