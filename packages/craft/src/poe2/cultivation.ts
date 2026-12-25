import type { Item } from '@webpob/core';
import { getUniquesForGame, type CompactItemModEntry, type CompactUniqueEntry, type CompactUniqueVariant } from '@webpob/data';
import type { CraftDataContext, CraftingItemState, CraftRng, UniqueCraftModLine } from '../types.js';
import { stripPoe2Markup } from '../rolls.js';
import { normalizedStat, numericField, rerollUnique, sameStatShape, statShape } from './uniqueCraft.js';

export { inferRolls as inferUniqueRolls, numericField, sameStatShape, statShape as uniqueModShape } from './uniqueCraft.js';

const variantLines = (variant: CompactUniqueVariant): string[] =>
  [...(variant.i ?? []), ...(variant.e ?? [])].map(normalizedStat).filter(Boolean);

function inferVariantFromItemLines(item: Item, variants: CompactUniqueVariant[]): CompactUniqueVariant | undefined {
  if (!variants.length) return undefined;
  const itemLines = new Set([...item.implicits, ...item.explicits].map(normalizedStat).filter(Boolean));
  if (itemLines.size === 0) return undefined;

  const complete = variants.filter(v => {
    const vImp = v.i ?? [];
    return vImp.length === item.implicits.length &&
      vImp.every((line, i) => normalizedStat(line) === normalizedStat(item.implicits[i]!)) &&
      v.e.length === item.explicits.length &&
      v.e.every((line, i) => normalizedStat(line) === normalizedStat(item.explicits[i]!));
  });
  if (complete.length === 1) return complete[0];

  const perVariantLines = variants.map(variantLines);
  const sharedAcrossAll = new Set(
    (perVariantLines[0] ?? []).filter((line) => perVariantLines.every((lines) => lines.includes(line))),
  );
  const distinctOnly = perVariantLines.map((lines) => lines.filter((line) => !sharedAcrossAll.has(line)));

  // Pass 1a: variants with genuine non-shared distinguishing lines take strict priority over shared-only subsets.
  const distinctMatches = variants.filter((_, idx) => {
    const req = distinctOnly[idx]!;
    return req.length > 0 && req.every((line) => itemLines.has(line));
  });
  if (distinctMatches.length === 1) return distinctMatches[0];
  if (distinctMatches.length > 1) {
    const sorted = [...distinctMatches].sort(
      (a, b) => distinctOnly[variants.indexOf(b)]!.length - distinctOnly[variants.indexOf(a)]!.length,
    );
    const bestLen = distinctOnly[variants.indexOf(sorted[0]!)]!.length;
    const secondLen = distinctOnly[variants.indexOf(sorted[1]!)]!.length;
    if (bestLen > secondLen) return sorted[0];
  }
  if (distinctMatches.length === 0) {
    // Pass 1b: subset variant whose lines are all shared, only when no distinguishing line of another variant is present.
    const subsetMatches = variants.filter((_, idx) => {
      const all = perVariantLines[idx]!;
      return distinctOnly[idx]!.length === 0 && all.length > 0 && all.every((line) => itemLines.has(line));
    });
    if (subsetMatches.length === 1) return subsetMatches[0];
  }

  // Pass 2: numeric-template match for rolled distinguishing lines (e.g. seed/duration/roll ranges),
  // requiring an unambiguous single-variant match so numeric-only variants (like The Adorned / Voices) never collide.
  const itemTemplates = new Set([...itemLines].map(statShape));
  const distinctTplMatches = variants.filter((_, idx) => {
    const req = distinctOnly[idx]!.map(statShape);
    return req.length > 0 && req.every((tpl) => itemTemplates.has(tpl));
  });
  if (distinctTplMatches.length === 1) return distinctTplMatches[0];
  if (distinctTplMatches.length === 0) {
    const subsetTplMatches = variants.filter((_, idx) => {
      const all = perVariantLines[idx]!.map(statShape);
      return distinctOnly[idx]!.length === 0 && all.length > 0 && all.every((tpl) => itemTemplates.has(tpl));
    });
    if (subsetTplMatches.length === 1) return subsetTplMatches[0];
  }
  return undefined;
}

/** Keep upstream selection numbers separate from historical version IDs. */
export function uniqueVariantOptions(entry: CompactUniqueEntry, item: Item, includeHistory = true) {
  const curated = entry.variants ?? [];
  const variants = [...curated];
  const history = includeHistory ? entry.legacyVersions ?? [] : [];
  if (history.length && !variants.length) variants.push({ ...entry, id: 'current', en: 'Current', zh: '当前版本', zhTw: '目前版本' });
  const sameVersion = (name: string) => curated.find(v => v.en === name || v.en.startsWith(name + ' ('));
  for (const version of history) {
    if (sameVersion(version.en)) continue;
    const before = version.en.replace(/^Pre /, '');
    variants.push({ ...version, variant: undefined, zh: version.zh ?? before + ' 之前', zhTw: version.zhTw ?? before + ' 之前' });
  }
  const mutated = item.modLines?.some(m => m.mutated) || item.explicits.some(l => l.includes('{mutated}'));
  const hasCultivatedPreset = curated.some(isCultivatedVariant);
  const matchesCultivatedPreset = curated.filter(isCultivatedVariant).some(v =>
    v.e.some(line => item.explicits.some(l => sameStatShape(l, line))));
  const customOption: CompactUniqueVariant | undefined = mutated && hasCultivatedPreset && !matchesCultivatedPreset
    ? {
        id: 'cultivated-custom',
        en: 'Cultivated (Custom)',
        zh: '已培育（自选词缀）',
        zhTw: '已栽培（自選詞綴）',
        e: [...item.explicits],
        cultivated: entry.cultivated,
      }
    : undefined;
  if (customOption) variants.push(customOption);
  if (variants.length <= 1) return null;
  const meta = item.selectedVariant ?? item.variant;
  const fromMeta = curated.find(v => v.variant !== undefined && v.variant === meta);
  const explicitVersion = includeHistory
    ? item.rawText?.match(/^\s*Selected Version\s*[:：]\s*(\d+)\s*$/im)?.[1]
    : undefined;
  const explicitHistory = explicitVersion
    ? history.find(v => v.id === `version-${explicitVersion}`)
    : undefined;
  const explicitLegacy = explicitHistory
    ? sameVersion(explicitHistory.en) ?? variants.find(v => v.id === explicitHistory.id)
    : undefined;
  const inferred = inferVariantFromItemLines(item, curated);
  const all = inferVariantFromItemLines(item, variants);
  // Historical and current jewels can share the same rolled number. An original
  // range in the clipboard is more specific than a midpoint or a reused ID.
  const raw = new Set(item.rawText?.split(/\r?\n/).filter(line => /\{range:/i.test(line)).map(normalizedStat));
  const ranged = variants.filter(v => v.er?.some(t => t.includes('(') && raw.has(normalizedStat(t))));
  const historyMatch = history.find(v => meta !== undefined && v.variant === meta && v.e.length === item.explicits.length &&
    v.e.every((line, i) => normalizedStat(line) === normalizedStat(item.explicits[i]!)));
  const historical = historyMatch && (sameVersion(historyMatch.en) ?? historyMatch);
  const compatible = fromMeta && (fromMeta.e.some(line => item.explicits.some(l => sameStatShape(l, line))) ||
    (mutated && !isCultivatedVariant(fromMeta)));
  const reused = !compatible && meta !== undefined && history.find(v => v.variant === meta &&
    v.e.some(line => item.explicits.some(l => sameStatShape(l, line))));
  const matched = customOption ??
    (explicitLegacy && !mutated ? explicitLegacy : undefined) ??
    (ranged.length === 1 ? ranged[0] : undefined) ??
    (mutated && compatible ? fromMeta : undefined) ??
    (historical && !mutated ? historical : undefined) ??
    (includeHistory ? inferred ?? all ?? (compatible ? fromMeta : undefined) : fromMeta ?? inferred) ??
    (reused ? sameVersion(reused.en) ?? reused : undefined) ??
    (meta !== undefined && variants.every(v => v.variant === undefined) ? variants[meta - 1] : undefined);
  return { entry, currentVariantId: matched?.id, variants };
}

/** Project a selection onto its parent without changing the Unique's identity. */
export function resolveUniqueVariant(entry: CompactUniqueEntry, id?: string): CompactUniqueEntry {
  if (id === 'cultivated-custom') return cultivationBaseline(entry);
  const legacy = entry.legacyVersions?.find(v => v.id === id);
  const v = legacy ?? entry.variants?.find(v => v.id === id);
  if (!v) return entry;
  const complete = legacy || v.b;
  return { ...entry, b: v.b ?? entry.b, e: v.e, er: v.er, i: v.i ?? (complete ? undefined : entry.i),
    ir: v.ir ?? (complete ? undefined : entry.ir), sk: v.sk ?? (complete ? undefined : entry.sk),
    variant: legacy ? undefined : v.variant, variantAlts: v.variantAlts, modTags: v.modTags ?? entry.modTags,
    cultivated: v.cultivated ?? (legacy ? undefined : entry.cultivated) };
}

export function isCultivatedVariant(variant: CompactUniqueVariant | CompactUniqueEntry) {
  return variant.e.some(line => variant.modTags?.[line]?.split(',').includes('mutatedunique_vaal'));
}

/** A catalog preset containing a mutation is restored to its uncultivated parent. */
export function cultivationBaseline(entry: CompactUniqueEntry) {
  const original = entry.variants?.find(v => v.cultivated?.mutatable?.length && !isCultivatedVariant(v));
  return original && isCultivatedVariant(entry) ? resolveUniqueVariant(entry, original.id) : entry;
}

export function variantForMutation(entry: CompactUniqueEntry, mod?: CompactItemModEntry): CompactUniqueVariant | undefined {
  const variants = entry.variants?.filter(isCultivatedVariant);
  if (!variants?.length) return undefined;
  if (mod) {
    return variants.find(v => (v.er ?? v.e).some(line => normalizedStat(line) === normalizedStat(mod.s[0]!)))
      ?? { id: 'cultivated-custom', en: 'Cultivated (Custom)', e: [...mod.s], variant: undefined };
  }
  return entry.variants?.find(v => v.cultivated?.mutatable?.length && !isCultivatedVariant(v));
}

export type CultivableUnique = CompactUniqueEntry & {
  cultivated?: { mods: string[]; mutatable?: number[] };
};

export interface CultivationSlot {
  /** Index in the live explicit list, including any extra lines from imported items. */
  index: number;
  length: number;
  baselineIndex: number;
  mutated: boolean;
  mod?: CompactItemModEntry;
}

type Explicit = Omit<UniqueCraftModLine, 'template'> & { template?: string };
export const isCultivatedLine = (row: Explicit) => row.isMutated || /\{mutated\}/i.test(row.line);

export function cultivatedModifiers(entry: CultivableUnique | undefined, mods: readonly CompactItemModEntry[]) {
  const ids = entry?.cultivated && new Set(entry.cultivated.mods);
  return mods.filter(m => (m.p as string) === 'cultivated' && m.t === 'E' && m.s.length && (!ids || ids.has(m.id)));
}

/** Clipboard lines can contain only the final roll. Distinguish overlapping
 * stat shapes using their source templates, then the narrowest compatible bounds. */
function matchStat(template: string, row: Explicit) {
  const source = row.template ?? row.line;
  if (normalizedStat(template) === normalizedStat(source)) return { exact: 1, compatible: 1, polarity: 1, width: 0 };
  if (!sameStatShape(template, row.line)) return undefined;
  const polarity = Number(statShape(template) === statShape(row.line));
  const mult = row.corruptedMultiplier ?? 1;
  const current = normalizedStat(row.line).match(numericField) ?? [];
  let width = 0;
  const compatible = [...normalizedStat(template).matchAll(numericField)].every(([field, sign, a, b], i) => {
    const n = Number(current[i]) * (polarity ? 1 : -1) * (sign === '-' ? -1 : 1);
    const precision = 10 ** Math.max(...[a ?? field, b].map(s => s?.split('.')[1]?.length ?? 0));
    const scaled = (value: number) => Math.round(value * mult * precision) / precision;
    if (a === undefined) return n === scaled(Number(field)) || n === Number(field);
    const lo = scaled(Number(a)), hi = scaled(Number(b));
    width += Math.abs(hi - lo);
    return n >= Math.min(lo, hi) && n <= Math.max(lo, hi);
  });
  return { exact: 0, compatible: Number(compatible), polarity, width };
}

function matchMutation(rows: readonly Explicit[], index: number, choices: readonly CompactItemModEntry[]) {
  const id = rows[index]!.cultivatedModId;
  const candidates = choices.flatMap(mod => {
    if (id && id !== mod.id) return [];
    let exact = 1, compatible = 1, polarity = 1, width = 0;
    for (const [i, line] of mod.s.entries()) {
      const row = rows[index + i];
      if (!row || !isCultivatedLine(row) || (row.cultivatedModId && row.cultivatedModId !== mod.id)) return [];
      if (id) continue;
      const stat = matchStat(line, row);
      if (!stat) return [];
      exact *= stat.exact;
      compatible *= stat.compatible;
      polarity *= stat.polarity;
      width += stat.width;
    }
    return [{ mod, exact, compatible, polarity, width }];
  });
  return candidates.sort((a, b) => b.exact - a.exact || b.compatible - a.compatible ||
    b.polarity - a.polarity || b.mod.s.length - a.mod.s.length || a.width - b.width)[0]?.mod;
}

/** Match untouched stats first. Clipboard imports can list mutations before the
 * unaffected lines, and a single cultivated modifier can have several lines. */
export function cultivationSlots(entry: CultivableUnique | undefined, rows: readonly Explicit[],
  choices: readonly CompactItemModEntry[]): CultivationSlot[] {
  if (entry && rows.some(isCultivatedLine)) entry = cultivationBaseline(entry);
  const templates = entry?.er ?? entry?.e ?? [];
  const allowed = entry?.cultivated?.mutatable;
  const available = new Set(templates.map((_, i) => i));
  const protectedStat = (i: number) => {
    const text = entry?.e[i] ?? '';
    return (allowed && !allowed.includes(i)) || /\bunmutatable\b/i.test(
      [templates[i], text, entry?.modTags?.[text], entry?.modTags?.[templates[i]!]].join(' '));
  };
  const slots: CultivationSlot[] = [];
  rows.forEach((row, index) => {
    if (isCultivatedLine(row)) return;
    const matches = [...available].filter(i => sameStatShape(templates[i]!, row.line));
    const baselineIndex = matches.find(i => normalizedStat(entry!.e[i]!) === normalizedStat(row.line))
      ?? matches.find(i => statShape(templates[i]!) === statShape(row.line)) ?? matches[0];
    if (baselineIndex === undefined) return;
    available.delete(baselineIndex);
    if (!protectedStat(baselineIndex) && !row.unmutatable && !/\bunmutatable\b/i.test([row.line, ...row.modTags ?? []].join(' '))) {
      slots.push({ index, length: 1, baselineIndex, mutated: false });
    }
  });
  for (let index = 0; index < rows.length; index++) {
    if (!isCultivatedLine(rows[index]!)) continue;
    const mod = matchMutation(rows, index, choices);
    const preferred = rows[index]!.baselineIndex;
    const baselineIndex = preferred !== undefined && available.has(preferred) && !protectedStat(preferred)
      ? preferred : [...available].find(i => !protectedStat(i)) ?? -1;
    available.delete(baselineIndex);
    const length = mod?.s.length ?? 1;
    slots.push({ index, length, baselineIndex, mutated: true, mod });
    index += length - 1;
  }
  return slots.sort((a, b) => a.index - b.index);
}

export function cultivationPlan(state: CraftingItemState, ctx: CraftDataContext) {
  const catalog = ctx.uniques ?? getUniquesForGame('poe2');
  const parent = catalog.find(u => u.en === (state.uniqueName ?? state.name) &&
    (u.b === state.baseName || [...u.variants ?? [], ...u.legacyVersions ?? []].some(v => v.b === state.baseName)));
  const meta = state.uniqueProperties?.selectedVariant ?? state.uniqueProperties?.variant;
  const id = state.variantId ?? parent?.variants?.find(v => meta !== undefined && v.variant === meta)?.id;
  const entry = parent && resolveUniqueVariant(parent, id);
  const rows = state.uniqueExplicits ?? [];
  const mutated = rows.some(isCultivatedLine);
  if (mutated || ((state.corrupted || state.doubleCorrupted) && entry?.cultivated)) {
    const mods = cultivatedModifiers(entry, ctx.mods);
    return { entry, mutated, mods, slots: cultivationSlots(entry, rows, mods) };
  }
  const replacements = catalog.filter(u => {
    const base = ctx.bases[u.b];
    const cls = base?.itemClass ?? base?.itemType ?? u.s.replace(/^(Ring|Charm) \d+$/, '$1');
    return cls === state.itemClass;
  });
  return { replacements, mutated };
}

export function applyCultivation(rows: UniqueCraftModLine[], slots: CultivationSlot[],
  mods: CompactItemModEntry[], rng: CraftRng) {
  const availableSlots = slots.slice();
  const availableMods = mods.slice();
  const count = Math.min(slots.length, mods.length, rng() < 0.5 ? 1 : 2);
  const replacements = new Map<number, UniqueCraftModLine[]>();
  for (let i = 0; i < count; i++) {
    const [slot] = availableSlots.splice(Math.floor(rng() * availableSlots.length), 1);
    const [mod] = availableMods.splice(Math.floor(rng() * availableMods.length), 1);
    replacements.set(slot!.index, mod!.s.map(raw => {
      const template = stripPoe2Markup(raw);
      return rerollUnique({ template, line: template, modTags: mod!.tags?.slice(), isMutated: true,
        cultivatedModId: mod!.id, baselineIndex: slot!.baselineIndex }, rng);
    }));
  }
  return rows.flatMap((row, index) => replacements.get(index) ?? [row]);
}
