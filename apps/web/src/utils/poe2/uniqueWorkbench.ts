import { getDisplayItemModEntries, stripItemModTags, type GameId, type Item, type ItemModLine, type Locale } from '@webpob/core';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import {
  cultivatedModifiers, cultivationBaseline, cultivationSlots, inferUniqueRolls as inferRolls, numericField,
  resolveUniqueVariant, sameStatShape, uniqueModShape, uniqueVariantOptions, variantForMutation,
  type CultivableUnique, type CraftedCoreItem, type UniqueModProvenance,
} from '@webpob/craft';
import {
  evaluateModSpawnTag, getBaseItemStats, getItemModsForGame, getUniquesForGame,
  lookupUniqueNameEnFromZh, type CompactItemModEntry, type CraftCatalystDef,
} from '@webpob/data';
import { localizeStatLine } from '@webpob/i18n';
import { getItemPoe2Runes, getPoe2SocketLimits, setPoe2SocketCount } from './poe2RuneEditor';
import { convertsAugmentsToJewel, getPoe2ItemSockets } from './poe2ItemSockets';
import { isPoE2JewelItem } from './poe2JewelSockets';

export type CorruptionMode = 'clean' | 'corrupted' | 'double' | 'sanctified';
type Selection = Pick<CultivableUnique, 'i' | 'e' | 'modTags' | 'cultivated'> & { ir?: readonly string[]; er?: readonly string[] };

export interface UniqueRoll {
  cultivatedModId?: string;
  baselineIndex?: number;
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
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const plain = (line: string) => stripItemModTags(line).replace(/\[(?:[^\]|]*\|)?([^\]]+)\]/g, '$1');
export { uniqueModShape };

function findEntry(game: GameId, item: Item) {
  const name = lookupUniqueNameEnFromZh(item.name, game) ?? item.name;
  const matches = getUniquesForGame(game).filter(entry => entry.en.toLowerCase() === name.toLowerCase());
  return matches.find(entry => entry.b === item.baseName) ?? matches[0];
}

export function getUniqueVariantOptions(game: GameId, item: Item) {
  const entry = item.rarity === 'UNIQUE' && findEntry(game, item);
  return entry ? uniqueVariantOptions(entry, item, game === 'poe2') : null;
}

export function uniqueEntry(item: Item) {
  const options = getUniqueVariantOptions('poe2', item);
  return options ? resolveUniqueVariant(options.entry, options.currentVariantId) : findEntry('poe2', item);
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

export function setDivineRoll(row: UniqueRoll, roll: number): UniqueRoll {
  return { ...row, roll, rolls: row.rolls?.map(() => roll) };
}

function structuredTags(meta?: ItemModLine) {
  if (!meta) return '';
  return (meta.bucket === 'rune' || meta.bucket === 'enchant' ? '{' + meta.bucket + '}' : '') +
    (['mutated', 'crafted', 'fractured', 'desecrated', 'unscalable'] as const)
      .filter(key => meta[key]).map(key => '{' + key + '}').join('');
}

function liveModifiers(rows: UniqueRoll[]) {
  return rows.map(row => ({ line: row.text, template: row.source, modTags: row.tags,
    isMutated: row.source.includes('{mutated}'), cultivatedModId: row.cultivatedModId,
    baselineIndex: row.baselineIndex, corruptedMultiplier: row.multiplier }));
}

function sourceIndex(sources: readonly string[], line: string) {
  const exact = sources.findIndex(source => uniqueModShape(source) === uniqueModShape(line));
  return exact >= 0 ? exact : sources.findIndex(source => sameStatShape(source, line));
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
      const mi = meta.findIndex(m => plain(m.line) === plain(line) && (m.bucket === 'explicit') !== implicit);
      const m: (ItemModLine & UniqueModProvenance) | undefined = mi < 0 ? undefined : meta.splice(mi, 1)[0];
      const ri = sourceIndex(raw, line);
      const original = ri < 0 ? line : raw.splice(ri, 1)[0]!;
      const markers: string[] = [line, original, structuredTags(m)].join('').match(/\{[^}]+\}/g) ?? [];
      const rune = markers.includes('{rune}');
      const anoint = /^Allocates\s/i.test(plain(line));
      const enchant = !rune && !anoint && markers.includes('{enchant}');
      const ci = catalog[idx] && uniqueModShape(catalog[idx]!) === uniqueModShape(line) ? idx : sourceIndex(catalog, line);
      const mutated = markers.includes('{mutated}');
      const preset = selection?.modTags?.[catalog[ci] ?? '']?.split(',').includes('mutatedunique_vaal');
      const template = mutated && !preset ? undefined : templates?.[ci] ?? templates?.[sourceIndex(templates, line)];
      const source = range.test(original) || /\{corruptedRange:|\{tags:/i.test(original) ? original : line;
      const tags = source.match(/\{tags:([^}]+)\}/)?.[1]?.split(',') ?? m?.modTags ??
        (enchant || rune || mutated ? undefined : selection?.modTags?.[catalog[ci] ?? plain(line)]?.split(',')) ?? [];
      const useTemplate = !enchant && !rune && !anoint && !markers.includes('{unscalable}') &&
        !range.test(source) && template && range.test(template) && sameStatShape(template, line);
      const body = useTemplate ? template : source;
      const preserved = [...new Set(markers.filter(tag => !/^\{(?:range:|corruptedRange:|tags:|variant:)/i.test(tag) &&
        !(anoint && tag === '{enchant}' && !line.includes(tag))))].join('');
      const scalable = !implicit && !preserved.includes('{unscalable}') && /\d/.test(plain(body)) &&
        !/^(Has \d+ (?:Augment |Jewel |Charm )?Sockets?|Grants Skill:|Requires |Limited to:|Maximum Quality)/i.test(plain(body));
      const mult = Number(source.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? m?.corruptedRange ?? 1);
      const rolls = range.test(body) ? inferRolls(body, useTemplate ? source : line) : undefined;
      result.push({
        cultivatedModId: m?.cultivatedModId, baselineIndex: m?.baselineIndex,
        implicit, rune, anoint, enchant, tags, source: preserved + plain(body), text: plain(line),
        roll: rolls?.[0], rolls,
        multiplier: scalable ? clamp(mult, .78, 1.22) : undefined,
      });
    }
  }
  // Resolve complete mutations before picking a ranged template. Selecting by
  // the first stat alone loses compound modifiers and same-shape numeric tiers.
  const explicit = result.filter(row => !row.implicit);
  const live = liveModifiers(explicit);
  if (live.some(row => row.isMutated)) {
    const entry = selection && 'en' in selection ? selection as CultivableUnique : uniqueEntry(item);
    const choices = cultivatedModifiers(entry, getItemModsForGame('poe2'));
    for (const slot of cultivationSlots(entry, live, choices)) {
      if (!slot.mod) continue;
      for (const [i, template] of slot.mod.s.entries()) {
        const row = explicit[slot.index + i]!;
        row.cultivatedModId = slot.mod.id;
        row.baselineIndex = slot.baselineIndex;
        if (!row.tags.length) row.tags = slot.mod.tags ?? [];
        if (!range.test(row.source) && range.test(template) && !row.source.includes('{unscalable}')) {
          row.rolls = inferRolls(template, plain(row.source));
          row.roll = row.rolls?.[0];
          row.source = '{mutated}' + plain(template);
        }
      }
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
    const index = sourceIndex(sources, line);
    return index >= 0 ? sources.splice(index, 1)[0]! : line;
  }).join('\n');
  if (item.catalyst && item.catalystQuality === 0 && !/^CatalystQuality:/m.test(rawText)) {
    rawText = rawText.replace(/^Catalyst:.*$/m, () => 'Catalyst: ' + item.catalyst + '\nCatalystQuality: 0');
  }
  if (convertsAugmentsToJewel(item)) rawText = rawText.replace(/^Sockets:.*$/im, 'Sockets: J');
  const parsed = parseItemText(rawText, undefined, 'poe2');
  if (!parsed) return item;
  const mutations = rows.filter(row => row.source.includes('{mutated}'));
  for (const line of parsed.modLines ?? []) {
    if (!line.mutated) continue;
    const row = mutations.shift();
    if (row) Object.assign(line, { cultivatedModId: row.cultivatedModId, baselineIndex: row.baselineIndex });
  }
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

export function cultivationOptions(item: Item, rows = uniqueRolls(item)) {
  const entry: CultivableUnique | undefined = uniqueEntry(item);
  const explicit = rows.filter(row => !row.implicit);
  const live = liveModifiers(explicit);
  const imported = live.some(row => row.isMutated);
  if (!entry?.cultivated && !imported) return { choices: [], slots: [], explicit, baseline: [] };
  const choices = cultivatedModifiers(entry, getItemModsForGame('poe2'));
  const slots = cultivationSlots(entry, live, choices);
  const original = entry && cultivationBaseline(entry);
  const baseline = original ? uniqueRolls({
    ...item, implicits: [], explicits: original.e, rawText: undefined, modLines: undefined,
  }, original) : [];
  return { choices, slots, explicit, baseline };
}

/** Imported catalog lines can be newer than the stat dictionary. Keep the
 * translated template and substitute the actual Divine/corruption values. */
const POLARITY_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['缩短', '延长'],
  ['縮短', '延長'],
  ['降低', '提高'],
  ['减慢', '加快'],
  ['減緩', '加快'],
  ['减少', '增加'],
  ['減少', '增加'],
];

function flipChinesePolarity(text: string): string {
  for (const [neg, pos] of POLARITY_PAIRS) {
    if (text.includes(neg)) return text.replace(neg, pos);
    if (text.includes(pos)) return text.replace(pos, neg);
  }
  return text;
}

export function localizedUniqueLine(line: string, locale: Locale, mod?: CompactItemModEntry) {
  const text = plain(line);
  const viaDict = localizeStatLine(text, locale, 'poe2');
  if (!mod || locale === 'en' || (viaDict !== text && !/[A-Za-z]{3,}/.test(viaDict))) return viaDict;
  const index = sourceIndex(mod.s, text);
  const translated = (locale === 'zh-CN' ? mod.sz : mod.stw)?.[index];
  if (!translated) return viaDict;
  // Translation can move "per 100" or "in the past 20 seconds" before
  // the variable. Pair each field with its catalog token before substituting.
  const sourceTemplate = plain(mod.s[index]!);
  const fields = [...sourceTemplate.matchAll(numericField)].map(([token], i) => ({ token, i }));
  const values = text.match(numericField) ?? [];
  const unsigned = (token: string) => token.replace(/^\+/, '');
  const substituted = plain(translated).replace(numericField, token => {
    let match = fields.findIndex(field => unsigned(field.token) === unsigned(token));
    if (match < 0) {
      const candidates = fields.filter(field => range.test(field.token) === range.test(token));
      if (candidates.length !== 1) return token;
      match = fields.indexOf(candidates[0]!);
    }
    const value = values[fields.splice(match, 1)[0]!.i];
    if (!value) return token;
    return token.startsWith('+') && !/^[+-]/.test(value) ? '+' + value : value;
  });
  return uniqueModShape(sourceTemplate) !== uniqueModShape(text) ? flipChinesePolarity(substituted) : substituted;
}

export function searchCultivatedModifiers(choices: CompactItemModEntry[], query: string) {
  const search = query.trim().toLowerCase();
  return choices.filter(m => !search || [...m.s, ...m.sz ?? [], ...m.stw ?? []].some(line =>
    plain(line).toLowerCase().includes(search)));
}

function restoreCultivation(item: Item, rows: UniqueRoll[], index?: number) {
  const { slots, explicit, baseline } = cultivationOptions(item, rows);
  for (const slot of slots.slice().reverse()) {
    if (!slot.mutated || (index !== undefined && slot.index !== index)) continue;
    const original = baseline[slot.baselineIndex];
    // Unknown legacy Uniques have no catalog baseline. Preserve their stats.
    const replacement = original ? [original] : explicit.slice(slot.index, slot.index + slot.length)
      .map(row => ({ ...row, source: row.source.replace('{mutated}', '') }));
    explicit.splice(slot.index, slot.length, ...replacement);
  }
  return [...rows.filter(row => row.implicit), ...explicit];
}

/** Removing a cultivated preset only clears corruption when no other
 * corruption-only properties still depend on it. */
export function withCultivationStatus(item: Item, cultivated: boolean, rows: UniqueRoll[]): Item {
  if (cultivated) return { ...item, corrupted: true, sanctified: false };
  const { currentSockets, baseArtificerMax } = getPoe2SocketLimits(item.slotType, item);
  if (rows.some(row => row.enchant) || item.quality > 20 || currentSockets > baseArtificerMax ||
      (item.socketCount ?? 0) > baseArtificerMax) return item;
  return { ...item, corrupted: false, doubleCorrupted: false };
}

function syncMutationVariant(item: Item, mod?: CompactItemModEntry) {
  const entry = uniqueEntry(item);
  const variant = entry && variantForMutation(entry, mod);
  if (!variant) return item;
  return { ...item, variant: variant.variant, selectedVariant: variant.variant };
}

/** Choosing a modifier in the sandbox also sets corruption. Clearing one slot
 * restores just its catalog roll, leaving other edited rolls intact. */
export function setCultivatedModifier(item: Item, rows: UniqueRoll[], index: number, modId?: string) {
  const { choices, slots, explicit } = cultivationOptions(item, rows);
  const slot = slots.find(s => s.index === index);
  if (!slot || item.sanctified) return item;
  if (!modId) {
    if (!slot.mutated) return item;
    const restored = restoreCultivation(item, rows, index);
    const next = syncMutationVariant(item);
    return saveUnique(next === item ? item : withCultivationStatus(next, false, restored), restored);
  }
  const mod = choices.find(m => m.id === modId);
  if (!mod || (!slot.mutated && slots.filter(s => s.mutated).length >= 2) ||
    slots.some(s => s !== slot && s.mod?.id === mod.id)) return item;
  explicit.splice(index, slot.length, ...mod.s.map(source => {
    const text = plain(source);
    const rolls = inferRolls(text, text);
    return {
      cultivatedModId: mod.id, baselineIndex: slot.baselineIndex,
      source: '{mutated}' + text, text, tags: mod.tags ?? [], roll: rolls?.[0], rolls,
      implicit: false, rune: false, enchant: false, anoint: false, multiplier: 1,
    };
  }));
  return saveUnique(withCultivationStatus(syncMutationVariant(item, mod), true, rows),
    [...rows.filter(row => row.implicit), ...explicit]);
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
  const restored = corrupted ? rows : restoreCultivation(item, rows);
  const resetVariant = !corrupted && rows.some(row => row.source.includes('{mutated}'));
  return saveUnique(resetVariant ? syncMutationVariant(next) : next, restored.filter(row => !row.enchant || remaining-- > 0));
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
