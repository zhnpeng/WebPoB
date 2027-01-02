import { getDisplayItemModEntries, stripItemModTags, type GameId, type Item, type ItemModLine, type Locale } from '@webpob/core';
import { formatItemToPobText, interpolateModRanges, parseItemText } from '@webpob/codec';
import {
  cultivatedModifiers, cultivationBaseline, cultivationSlots, importCoreItemToCrafting, inferUniqueRolls as inferRolls, numericField,
  isCultivatedVariant, resolveUniqueVariant, sameStatShape, uniqueModShape as statShape, uniqueVariantOptions, variantForMutation,
  type CraftDataContext, type CultivableUnique, type CraftedCoreItem, type UniqueModProvenance,
} from '@webpob/craft';
import {
  evaluateModSpawnTag, getBaseItemStats, getCraftMetaForGame, getItemModsForGame, getUniquesForGame,
  lookupUniqueNameEnFromZh, resolveBaseItemName, type CompactItemModEntry, type CraftCatalystDef,
} from '@webpob/data';
import { localizeStatLine, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { getItemPoe2Runes, getPoe2SocketLimits, resolveCanonicalPoe2RuneName, setPoe2SocketCount } from './poe2RuneEditor';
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
const canonicalStat = (line: string) => line.replace(/\bGrants (?=(?:\d+|\(\d+-\d+\)) Rage on Hit$)/i, 'Gain ');
export const uniqueModShape = (line: string) => statShape(canonicalStat(line));

function findEntry(game: GameId, item: Item) {
  const resolvedBase = resolveBaseItemName(item.baseName, game) ?? item.baseName;
  const name = lookupUniqueNameEnFromZh(item.name, game, resolvedBase) ?? item.name;
  const matches = getUniquesForGame(game).filter(entry => entry.en.toLowerCase() === name.toLowerCase());
  return matches.find(entry => entry.b === resolvedBase) ?? matches[0];
}

function fitsRolls(template: string, line: string) {
  const values = plain(line).match(numericField) ?? [];
  const polarity = uniqueModShape(template) === uniqueModShape(line) ? 1 : -1;
  return [...plain(template).matchAll(numericField)].every(([token, sign, low, high], i) => {
    const value = Number(values[i]);
    if (low === undefined) return value === Number(token);
    const roll = polarity * (sign === '-' ? -value : value);
    return roll >= Math.min(Number(low), Number(high)) && roll <= Math.max(Number(low), Number(high));
  });
}

// A cultivated replacement can remove the only distinguishing stat. Compare the
// surviving rolls against each curated template without counting missing lines.
function rolledVariant(entry: CultivableUnique, item: Item, selectedId?: string) {
  const variants = entry.variants ?? [];
  if (entry.variant === undefined || variants.length < 2 || variants.some(isCultivatedVariant) ||
      !variants.some(v => v.er?.some(line => range.test(line)))) return;
  // Keep explicit historical selections, original range templates and complete
  // matches (including older subsets of a newer variant's stats).
  if (selectedId) {
    const selected = variants.find(v => v.id === selectedId);
    if (!selected || /^\s*Selected Version\s*[:：]/im.test(item.rawText ?? '')) return;
    const templates = selected.er ?? selected.e;
    if (templates.length === item.explicits.length && templates.every((template, i) => {
      const line = item.explicits[i]!;
      return plain(selected.e[i] ?? template) === plain(line) ||
        (sameStatShape(template, canonicalStat(line)) && fitsRolls(template, line));
    })) return;
    const raw = item.rawText ?? '';
    if (raw.includes('{range:') && selected.er?.some(t => range.test(t) && raw.includes(t) &&
        !variants.some(other => other !== selected && other.er?.includes(t)))) return;
  }
  const explicit = item.explicits.map(line => {
    const meta: (ItemModLine & UniqueModProvenance) | undefined =
      item.modLines?.find(m => m.bucket === 'explicit' && plain(m.line) === plain(line));
    const text = /[\u3400-\u9fff]/.test(line) ? normalizeStatLineToPoe2En(line) : line;
    return { line: canonicalStat(text), isMutated: meta?.mutated || line.includes('{mutated}'),
      cultivatedModId: meta?.cultivatedModId };
  });
  const mutated = explicit.some(row => row.isMutated);
  // A player-selected variant can lose its distinguishing mod to cultivation.
  // Without that selection, ambiguous rolls belong to the catalog default.
  const selectedNumber = item.selectedVariant ?? item.variant;
  const preferred = variants.find(v => v.variant !== undefined && v.variant === selectedNumber)?.variant ?? entry.variant;
  let bestScore = -1;
  let bestId: string | undefined;
  for (const variant of variants) {
    const candidate = resolveUniqueVariant(entry, variant.id);
    const remaining = [...(candidate.er ?? candidate.e)];
    let score = 0;
    for (const { line, isMutated } of explicit) {
      if (isMutated) continue;
      const index = sourceIndex(remaining, line);
      if (index < 0) continue;
      score += fitsRolls(remaining.splice(index, 1)[0]!, line) ? 2 : 1;
    }
    if (mutated && candidate.cultivated) {
      const choices = cultivatedModifiers(candidate, getItemModsForGame('poe2'));
      const slots = cultivationSlots(candidate, explicit, choices);
      score += slots.filter(slot => slot.mod && slot.baselineIndex >= 0).length;
    }
    if (score > bestScore || (score === bestScore && variant.variant === preferred)) {
      bestScore = score;
      bestId = variant.id;
    }
  }
  return bestId;
}

export function getUniqueVariantOptions(game: GameId, item: Item) {
  const entry = item.rarity === 'UNIQUE' && findEntry(game, item);
  if (!entry) return null;
  if (game === 'poe2' && !/\{range:/i.test(item.rawText ?? '') &&
      item.modLines?.some(m => m.bucket === 'explicit' && m.corruptedRange && m.corruptedRange !== 1 && !m.unscalable)) {
    const meta = item.modLines.filter(m => m.bucket === 'explicit');
    const unscaledExplicits = item.explicits.map(line => {
      const mi = meta.findIndex(m => plain(m.line) === plain(line));
      const m = mi >= 0 ? meta.splice(mi, 1)[0] : undefined;
      return m?.corruptedRange && m.corruptedRange !== 1 && !m.unscalable
        ? scaleLineNumeric(plain(line), 1 / m.corruptedRange, 1, false)
        : line;
    });
    item = { ...item, explicits: unscaledExplicits };
  }
  const options = uniqueVariantOptions(entry, item, true);
  if (game !== 'poe2' || !options) return options;
  const id = rolledVariant(entry, item, options.currentVariantId);
  return id ? { ...options, currentVariantId: id } : options;
}

export function uniqueEntry(item: Item) {
  const options = getUniqueVariantOptions('poe2', item);
  return options ? resolveUniqueVariant(options.entry, options.currentVariantId) : findEntry('poe2', item);
}

// The codec takes precision from the template. Match by numeric field so fixed
// numbers and integer rolls in the same modifier retain their original format.
function withRollPrecision(template: string, observed: string) {
  if (!/\d\.\d/.test(observed)) return template;
  const values = observed.match(numericField) ?? [];
  let index = 0;
  return template.replace(numericField, (token, sign, low, high) => {
    const places = Math.min(2, values[index++]?.split('.')[1]?.length ?? 0);
    if (!places || low === undefined || low.includes('.') || high.includes('.')) return token;
    return sign + '(' + Number(low).toFixed(places) + '-' + Number(high).toFixed(places) + ')';
  });
}

/** Use the same variant, stat wording and precision in the simulator and Items editor. */
export function importWorkbenchItem(item: Item, ctx: CraftDataContext) {
  if (item.rarity !== 'UNIQUE') return importCoreItemToCrafting(item, ctx);
  const options = getUniqueVariantOptions('poe2', item);
  const entry = options?.entry ?? findEntry('poe2', item);
  const source = {
    ...item, name: entry?.en ?? item.name, baseName: resolveBaseItemName(item.baseName, 'poe2') ?? item.baseName,
    explicits: item.explicits.map(canonicalStat),
    modLines: item.modLines?.map(m => ({ ...m, line: canonicalStat(m.line) })),
  };
  const state = importCoreItemToCrafting(source, ctx, entry, options?.currentVariantId);
  const preserve = (mods: typeof state.uniqueExplicits) =>
    mods?.map(mod => ({ ...mod, template: withRollPrecision(mod.template, mod.line) }));
  return { ...state, uniqueImplicits: preserve(state.uniqueImplicits), uniqueExplicits: preserve(state.uniqueExplicits) };
}

export function corruptionMode(item: Item): CorruptionMode {
  return item.sanctified ? 'sanctified' : item.doubleCorrupted ? 'double' : item.corrupted ? 'corrupted' : 'clean';
}

export function catalystCategory(item: Item) {
  if (isPoE2JewelItem(item)) return 'jewel';
  if (/^(Ring|Amulet)/.test(item.slotType) || /\b(ring|amulet)$/i.test(item.baseName) ||
      [...item.implicits, ...item.explicits].some(line => /CatalystsCanBeApplied|Catalysts can be applied/i.test(line))) return 'jewellery';
  return undefined;
}

function parseMaximumQualityLines(lines: readonly string[]) {
  let fixedCap: number | undefined;
  let bonus = 0;
  for (const raw of lines) {
    for (const part of plain(raw).split(/\r?\n/)) {
      const fixedMatch = part.match(/\bMaximum Quality is (\d+)%/i);
      if (fixedMatch) fixedCap = Math.max(fixedCap ?? 0, Number(fixedMatch[1]));
      const bonusMatch = part.match(/\+(\d+)% to Maximum Quality/i);
      if (bonusMatch) bonus += Number(bonusMatch[1]);
    }
  }
  return { fixedCap, bonus };
}

export function catalystCap(item: Item): number {
  const { fixedCap, bonus } = parseMaximumQualityLines([...item.implicits, ...item.explicits]);
  if (fixedCap !== undefined) return fixedCap;
  if (bonus > 0) return 20 + bonus;
  const baseImplicit = getBaseItemStats(item.baseName, 0, 'poe2', item)?.implicit;
  if (baseImplicit) {
    const baseCap = parseMaximumQualityLines([baseImplicit]);
    if (baseCap.fixedCap !== undefined) return baseCap.fixedCap;
    if (baseCap.bonus > 0) return 20 + baseCap.bonus;
  }
  return /Refined Breach Ring/i.test(item.baseName) ? 45 : /Breach Ring/i.test(item.baseName) ? 40 : 20;
}

export function maxUniqueQuality(item: Item): number {
  const { fixedCap, bonus } = parseMaximumQualityLines([...item.implicits, ...item.explicits]);
  const hasSerleRune = getItemPoe2Runes(item).some(rune => {
    const canonical = resolveCanonicalPoe2RuneName(rune);
    return /Legacy\s*of\s*Serle['’]?s\s*Grit|LegacyOfSerlesGrit|legacy_of_serles_grit/i.test(canonical) ||
      /Legacy\s*of\s*Serle['’]?s\s*Grit|LegacyOfSerlesGrit|legacy_of_serles_grit/i.test(rune);
  });
  const effectiveFixed = hasSerleRune ? Math.max(fixedCap ?? 0, 40) : fixedCap;
  if (effectiveFixed !== undefined) return effectiveFixed;
  if (bonus > 0) return 20 + bonus;
  const baseImplicit = getBaseItemStats(item.baseName, 0, 'poe2', item)?.implicit;
  if (baseImplicit) {
    const baseCap = parseMaximumQualityLines([baseImplicit]);
    if (baseCap.fixedCap !== undefined) return baseCap.fixedCap;
    if (baseCap.bonus > 0) return 20 + baseCap.bonus;
  }
  return 20;
}

export const catalystKey = (c: CraftCatalystDef) => c.en.replace(/^Refined /, '').replace(/ Catalyst$/, '');

export function corruptionSlots(item: Item) {
  if (!item.corrupted && !item.doubleCorrupted) return 0;
  return item.explicits.some(line => /Can be modified while Corrupted/i.test(line)) ? 8 : item.doubleCorrupted ? 2 : 1;
}

const HIDDEN_UNIQUE_BASE_TAGS: Record<string, readonly string[]> = {
  'rotwood oar': ['warstaff', 'two_hand_weapon', 'weapon'],
  'scarlet pendant': ['amulet'],
  'loaded belt': ['belt'],
  'anemic flask': ['flask', 'life_flask'],
};

export function corruptionBaseTags(item: Item): string[] {
  const baseTags = getBaseItemStats(item.baseName, 0, 'poe2', item)?.craftTags;
  if (baseTags?.length) return [...baseTags];
  const extraTags = getCraftMetaForGame('poe2')?.extraBases?.[item.baseName]?.tg;
  if (extraTags?.length) return [...extraTags];
  const hidden = HIDDEN_UNIQUE_BASE_TAGS[item.baseName.trim().toLowerCase()];
  if (hidden) return [...hidden];
  return [item.slotType.toLowerCase().replace(/ \d+$/, '').replace(' ', '_')];
}

export function corruptionChoices(item: Item, query = '', mods = getItemModsForGame('poe2')) {
  const tags = corruptionBaseTags(item);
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
  return rows.map(row => ({ line: canonicalStat(row.text), template: row.source, modTags: row.tags,
    isMutated: row.source.includes('{mutated}'), cultivatedModId: row.cultivatedModId,
    baselineIndex: row.baselineIndex, corruptedMultiplier: row.multiplier }));
}

function sourceIndex(sources: readonly string[], line: string) {
  const exact = sources.findIndex(source => uniqueModShape(source) === uniqueModShape(line));
  return exact >= 0 ? exact : sources.findIndex(source => sameStatShape(source, line));
}

function catalystMatchTagsForItem(item: Item): readonly string[] {
  if (!item.catalyst || !(item.catalystQuality && item.catalystQuality > 0)) return [];
  const isJewel = isPoE2JewelItem(item);
  const needle = item.catalyst.trim().toLowerCase();
  const catalysts = getCraftMetaForGame('poe2')?.catalysts ?? [];
  const match = catalysts.find(c =>
    (c.targetCategory === 'jewel') === isJewel && (
      catalystKey(c).toLowerCase() === needle ||
      c.qualityTag.toLowerCase() === needle ||
      c.id.toLowerCase() === needle ||
      c.en.toLowerCase() === needle
    ));
  return match?.matchTags ?? [];
}

function scaleLineNumeric(line: string, mult: number, catMult = 1, singlePass = false): string {
  if (mult === 1 && catMult === 1) return line;
  return line.replace(/\d+(?:\.\d+)?/g, (token, offset: number) => {
    if (/\b(?:per|every|for|within|over|last|past|at least|at most|level)\s+$/i.test(line.slice(0, offset)) ||
        /^\s*(?:seconds?|metres?|meters?)\b/i.test(line.slice(offset + token.length))) return token;
    const decimals = token.split('.')[1]?.length ?? 0;
    const factor = 10 ** decimals;
    let val = Number(token);
    if (singlePass) {
      val = Math.round(val * mult * catMult * factor + 1e-9) / factor;
    } else {
      if (mult !== 1) val = Math.round(val * mult * factor + 1e-9) / factor;
      if (catMult !== 1) val = Math.trunc(val * catMult * factor + Math.sign(val) * 1e-9) / factor;
    }
    return decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
  });
}

function unscaleLineNumeric(line: string, divisor: number): string {
  if (divisor === 1 || !Number.isFinite(divisor) || divisor <= 0) return line;
  return line.replace(/\d+(?:\.\d+)?/g, (token, offset: number) => {
    if (/\b(?:per|every|for|within|over|last|past|at least|at most|level)\s+$/i.test(line.slice(0, offset)) ||
        /^\s*(?:seconds?|metres?|meters?)\b/i.test(line.slice(offset + token.length))) return token;
    return String(Number(token) / divisor);
  });
}

function matchesScaledLine(baseLine: string, observedLine: string, mult: number, catMult: number): boolean {
  const target = plain(observedLine);
  const base = plain(baseLine);
  return scaleLineNumeric(base, mult, catMult, false) === target ||
    scaleLineNumeric(base, mult, catMult, true) === target;
}

function inferMultiplierFromBaseLine(baseLine: string, observedLine: string, catMult = 1): number | undefined {
  if (matchesScaledLine(baseLine, observedLine, 1, catMult)) return undefined;
  const baseNums = (plain(baseLine).match(numericField) ?? []).map(Number);
  const obsNums = (plain(observedLine).match(numericField) ?? []).map(Number);
  let approx = 1;
  for (let i = 0; i < Math.min(baseNums.length, obsNums.length); i++) {
    const b = baseNums[i]!;
    const o = obsNums[i]!;
    if (Number.isFinite(b) && Number.isFinite(o) && b !== 0 && Math.abs(o - b * catMult) > 1e-6) {
      approx = Math.abs(o / (b * catMult));
      break;
    }
  }
  const candidates = Array.from({ length: 45 }, (_, i) => Number(((78 + i) / 100).toFixed(2)))
    .filter(m => m !== 1)
    .sort((a, b) => Math.abs(a - approx) - Math.abs(b - approx));
  for (const m of candidates) {
    if (matchesScaledLine(baseLine, observedLine, m, catMult)) return m;
  }
  return undefined;
}

function inferSanctifiedScale(
  template: string,
  observedLine: string,
  catMult = 1,
): { multiplier: number; rolls?: number[] } | null {
  if (!sameStatShape(template, observedLine)) return null;
  const cleanTemplate = plain(template);
  const cleanObserved = plain(observedLine);
  if (!range.test(cleanTemplate)) {
    const m = inferMultiplierFromBaseLine(cleanTemplate, cleanObserved, catMult);
    return m !== undefined ? { multiplier: m } : null;
  }
  const tMatches = [...cleanTemplate.matchAll(numericField)];
  const oValues = cleanObserved.match(numericField) ?? [];
  if (tMatches.length !== oValues.length) return null;
  const polarity = uniqueModShape(cleanTemplate) !== uniqueModShape(cleanObserved) ? -1 : 1;
  const ratios: number[] = [];
  for (const [index, match] of tMatches.entries()) {
    const [, sign, low, high] = match;
    if (low === undefined || high === undefined) continue;
    const min = Number(low);
    const max = Number(high);
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const rawObs = Number(oValues[index]) * polarity * (sign === '-' ? -1 : 1);
    const uncat = rawObs / catMult;
    if (uncat >= lo - 1e-6 && uncat <= hi + 1e-6) continue;
    if (uncat > hi && hi > 0) ratios.push(uncat / hi);
    else if (uncat < lo && lo > 0) ratios.push(uncat / lo);
    else if (uncat < lo && lo < 0) ratios.push(uncat / lo);
    else if (uncat > hi && hi < 0) ratios.push(uncat / hi);
    else if (lo < 0 && hi > 0) ratios.push(uncat > hi ? uncat / hi : uncat / lo);
  }
  if (!ratios.length) return null;
  const targetRatio = ratios.some(r => r > 1) ? Math.max(...ratios) : Math.min(...ratios);
  const roundedTarget = clamp(Number(targetRatio.toFixed(2)), 0.78, 1.22);
  const candidates = [
    roundedTarget,
    ...Array.from({ length: 45 }, (_, i) => Number(((78 + i) / 100).toFixed(2)))
      .filter(m => m !== 1 && m !== roundedTarget)
      .sort((a, b) => Math.abs(a - targetRatio) - Math.abs(b - targetRatio)),
  ];
  for (const m of candidates) {
    const rolls = inferRolls(cleanTemplate, unscaleLineNumeric(cleanObserved, m * catMult));
    if (!rolls) continue;
    const interpolated = interpolateModRanges(cleanTemplate, rolls.length > 1 ? rolls : rolls[0]!);
    if (matchesScaledLine(interpolated, cleanObserved, m, catMult)) {
      return { multiplier: m, rolls };
    }
  }
  const fallbackRolls = inferRolls(cleanTemplate, unscaleLineNumeric(cleanObserved, roundedTarget * catMult));
  return { multiplier: roundedTarget, rolls: fallbackRolls };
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
  const catTags = catalystMatchTagsForItem(item);
  const catFactor = item.catalyst && item.catalystQuality && item.catalystQuality > 0 ? 1 + item.catalystQuality / 100 : 1;
  const craftState = (item as CraftedCoreItem).craftState;
  const craftExplicits = craftState && craftState.rarity === 'UNIQUE' &&
    Boolean(craftState.sanctified) === Boolean(item.sanctified) &&
    Boolean(craftState.corrupted || craftState.doubleCorrupted) === Boolean(item.corrupted || item.doubleCorrupted)
    ? [...(craftState.uniqueExplicits ?? [])] : [];
  const craftCatFactor = craftState?.catalystQuality && craftState.catalystQuality > 0 ? 1 + craftState.catalystQuality / 100 : 1;
  const result: UniqueRoll[] = [];
  for (const implicit of [true, false]) {
    const catalog = (implicit ? selection?.i : selection?.e) ?? [];
    const templates = implicit ? selection?.ir : selection?.er;
    for (const [idx, line] of (implicit ? item.implicits : item.explicits).entries()) {
      const mi = meta.findIndex(m => plain(m.line) === plain(line) && (m.bucket === 'explicit') !== implicit);
      const m: (ItemModLine & UniqueModProvenance) | undefined = mi < 0 ? undefined : meta.splice(mi, 1)[0];
      const ri = sourceIndex(raw, line);
      const original = ri < 0 ? line : raw.splice(ri, 1)[0]!;
      let markers: string[] = [line, original, structuredTags(m)].join('').match(/\{[^}]+\}/g) ?? [];
      const rune = markers.includes('{rune}');
      const anoint = /^Allocates\s/i.test(plain(line));
      const enchant = !rune && !anoint && markers.includes('{enchant}');
      const ci = catalog[idx] && uniqueModShape(catalog[idx]!) === uniqueModShape(line) ? idx : sourceIndex(catalog, line);
      const mutated = markers.includes('{mutated}');
      const preset = selection?.modTags?.[catalog[ci] ?? '']?.split(',').includes('mutatedunique_vaal');
      const template = mutated && !preset ? undefined : templates?.[ci] ?? templates?.[sourceIndex(templates, line)];
      const source = range.test(original) || /\{corruptedRange:|\{tags:/i.test(original) ? original : line;
      const sourceTagMatches = [...source.matchAll(/\{tags:([^}]+)\}/gi)].flatMap(match => (match[1] ?? '').split(',')).map(t => t.trim()).filter(Boolean);
      const tags = (sourceTagMatches.length ? sourceTagMatches : undefined) ?? m?.modTags ??
        (enchant || rune || mutated ? undefined : selection?.modTags?.[catalog[ci] ?? plain(line)]?.split(',')) ?? [];

      // Verify simulator craftState entry before trusting its multipliers or rolls.
      let matchedCraftMod: NonNullable<typeof craftState>['uniqueExplicits'] extends (infer U)[] | undefined ? U | undefined : never;
      let craftEffectiveMult = 1;
      if (!implicit && !enchant && !rune && !anoint && craftExplicits.length) {
        const cIdx = craftExplicits.findIndex(cm => {
          if (Boolean(cm.isMutated) !== mutated || !sameStatShape(cm.template, line)) return false;
          const cmMult = cm.unscalable ? 1 : Number(((cm.corruptedMultiplier ?? 1) * (cm.sanctifiedMultiplier ?? 1)).toFixed(4));
          const cmCat = !cm.unscalable && cm.modTags?.some(tag => catTags.includes(tag)) ? craftCatFactor : 1;
          return matchesScaledLine(cm.line, line, cmMult, cmCat);
        });
        if (cIdx >= 0) {
          matchedCraftMod = craftExplicits.splice(cIdx, 1)[0];
          craftEffectiveMult = matchedCraftMod!.unscalable ? 1
            : Number(((matchedCraftMod!.corruptedMultiplier ?? 1) * (matchedCraftMod!.sanctifiedMultiplier ?? 1)).toFixed(4));
          if (!matchedCraftMod!.unscalable && !line.includes('{unscalable}') && !original.includes('{unscalable}')) {
            markers = markers.filter(tag => tag !== '{unscalable}');
          }
        }
      }

      const preserved = [...new Set(markers.filter(tag => !/^\{(?:range:|corruptedRange:|tags:|variant:)/i.test(tag) &&
        !(anoint && tag === '{enchant}' && !line.includes(tag))))].join('');
      const unscalable = preserved.includes('{unscalable}');
      const lineCatBaked = Boolean(item.rawText || m?.corruptionSource?.catalyst === item.catalyst || matchedCraftMod);
      const lineCatMult = !unscalable && lineCatBaked && tags.some(tag => catTags.includes(tag)) ? catFactor : 1;

      const useTemplate = !enchant && !rune && !anoint && !unscalable &&
        !range.test(source) && template && range.test(template) && sameStatShape(template, canonicalStat(line));
      let body = useTemplate ? template : source;
      const scalable = !implicit && !unscalable && /\d/.test(plain(body)) &&
        !/^(Has \d+ (?:Augment |Jewel |Charm )?Sockets?|Grants Skill:|Requires |Limited to:|Maximum Quality)/i.test(plain(body));
      const explicitMultRaw = source.match(/\{corruptedRange:([\d.]+)\}/i)?.[1] ?? m?.corruptedRange;
      let mult = Number(explicitMultRaw ?? 1);
      if (scalable && matchedCraftMod && craftEffectiveMult !== 1) {
        mult = craftEffectiveMult;
      }

      let rolls: number[] | undefined;
      if (matchedCraftMod && !enchant && !rune && !anoint && !unscalable) {
        if (range.test(matchedCraftMod.template)) {
          body = matchedCraftMod.template;
          rolls = matchedCraftMod.ranges?.slice() ??
            (matchedCraftMod.range !== undefined ? [matchedCraftMod.range] : inferRolls(matchedCraftMod.template, matchedCraftMod.line));
        } else if (mult !== 1) {
          body = matchedCraftMod.line;
        }
      } else {
        // Recover unscaled fixed body when meta.corruptedRange came without {corruptedRange:...} in source.
        if (scalable && mult !== 1 && !range.test(body) && !/\{corruptedRange:/i.test(source)) {
          const sourceBody = m?.corruptionSource?.resolved === plain(line) ? m.corruptionSource.body : undefined;
          const fixedCatalog = sourceBody ?? (catalog[ci] && sameStatShape(catalog[ci]!, line) ? catalog[ci] : undefined);
          if (fixedCatalog && matchesScaledLine(fixedCatalog, line, mult, lineCatMult)) {
            body = fixedCatalog;
          }
        }
        // Check corruptionSource mismatch on sanctified items when {corruptedRange:...} was omitted.
        if (scalable && item.sanctified && mult === 1 && m?.corruptionSource && m.corruptionSource.resolved === plain(line)) {
          const srcBody = m.corruptionSource.body;
          const srcBase = range.test(srcBody) && m.corruptionSource.range !== undefined
            ? interpolateModRanges(srcBody, m.corruptionSource.range)
            : srcBody;
          const inferred = inferMultiplierFromBaseLine(srcBase, line, lineCatMult);
          if (inferred !== undefined) {
            mult = inferred;
            if (!range.test(body)) body = srcBody;
          }
        }
        // Infer sanctified multiplier when value exceeds catalog range or differs from fixed catalog line.
        const catalogTemplate = template ?? (catalog[ci] && !mutated ? catalog[ci] : undefined);
        if (scalable && item.sanctified && mult === 1 && catalogTemplate && !/\{range:|\{corruptedRange:/i.test(source)) {
          const inferred = inferSanctifiedScale(catalogTemplate, line, lineCatMult);
          if (inferred) {
            mult = inferred.multiplier;
            body = catalogTemplate;
            rolls = inferred.rolls;
          }
        }
        if (rolls === undefined && range.test(body)) {
          const hasExplicitRange = /\{range:/i.test(source);
          const inferTarget = hasExplicitRange
            ? source
            : mult !== 1 || (lineCatMult !== 1 && useTemplate)
              ? unscaleLineNumeric(plain(line), mult * lineCatMult)
              : useTemplate ? source : line;
          rolls = inferRolls(body, inferTarget);
          if (scalable && item.sanctified && mult === 1 && hasExplicitRange && rolls) {
            const baseLine = interpolateModRanges(plain(body), rolls.length > 1 ? rolls : rolls[0]!);
            const inferred = inferMultiplierFromBaseLine(baseLine, line, lineCatMult);
            if (inferred !== undefined) mult = inferred;
          }
        }
      }

      result.push({
        cultivatedModId: m?.cultivatedModId ?? matchedCraftMod?.cultivatedModId,
        baselineIndex: m?.baselineIndex ?? matchedCraftMod?.baselineIndex,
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
        const rowCatMult = !row.source.includes('{unscalable}') && Boolean(item.rawText || craftState) &&
          row.tags.some(tag => catTags.includes(tag)) ? catFactor : 1;
        if (!range.test(row.source) && !row.source.includes('{unscalable}')) {
          if (range.test(template)) {
            if (row.multiplier !== undefined && row.multiplier !== 1) {
              row.rolls = inferRolls(template, unscaleLineNumeric(plain(row.source), row.multiplier * rowCatMult));
              row.roll = row.rolls?.[0];
              row.source = '{mutated}' + plain(template);
            } else if (item.sanctified && row.multiplier !== undefined) {
              const inferred = inferSanctifiedScale(template, plain(row.source), rowCatMult);
              if (inferred) {
                row.multiplier = inferred.multiplier;
                row.rolls = inferred.rolls;
              } else {
                row.rolls = inferRolls(template, unscaleLineNumeric(plain(row.source), rowCatMult));
              }
              row.roll = row.rolls?.[0];
              row.source = '{mutated}' + plain(template);
            } else {
              row.rolls = inferRolls(template, plain(row.source));
              row.roll = row.rolls?.[0];
              row.source = '{mutated}' + plain(template);
            }
          } else if (item.sanctified && row.multiplier === 1) {
            const inferred = inferSanctifiedScale(template, plain(row.source), rowCatMult);
            if (inferred) {
              row.multiplier = inferred.multiplier;
              row.source = '{mutated}' + plain(template);
            }
          }
        }
      }
    }
  }
  for (const row of result) {
    if (row.rolls) row.source = withRollPrecision(row.source, row.text);
  }
  return result;
}

/** Build an unscaled PoB source and let the codec resolve both live stats and XML provenance. */
export function saveUnique(item: Item, rows = uniqueRolls(item)): Item {
  if (item.rarity !== 'UNIQUE') return item;
  const base = getBaseItemStats(resolveBaseItemName(item.baseName, 'poe2') ?? item.baseName, 0, 'poe2', item);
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
  if (item.sanctified ||
      rows.some(row => row.enchant || row.source.includes('{mutated}')) ||
      item.quality > maxUniqueQuality(item) ||
      currentSockets > baseArtificerMax ||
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
    const next = restored.some(row => row.source.includes('{mutated}')) ? item : syncMutationVariant(item);
    return saveUnique(next.doubleCorrupted ? next : withCultivationStatus(next, false, restored), restored);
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
  const naturalCap = maxUniqueQuality(resized);
  const next = { ...resized, corrupted, doubleCorrupted: mode === 'double', sanctified: mode === 'sanctified',
    quality: !corrupted && item.quality > naturalCap ? naturalCap : item.quality };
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
