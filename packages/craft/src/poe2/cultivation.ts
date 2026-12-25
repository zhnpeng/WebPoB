import { getUniquesForGame, type CompactItemModEntry, type CompactUniqueEntry } from '@webpob/data';
import type { CraftDataContext, CraftingItemState, CraftRng, UniqueCraftModLine } from '../types.js';
import { stripPoe2Markup } from '../rolls.js';
import { rerollUnique, statShape } from './uniqueCraft.js';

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

type Explicit = Pick<UniqueCraftModLine, 'line' | 'isMutated' | 'modTags' | 'unmutatable' | 'cultivatedModId'>;
export const isCultivatedLine = (row: Explicit) => row.isMutated || /\{mutated\}/i.test(row.line);

export function cultivatedModifiers(entry: CultivableUnique | undefined, mods: readonly CompactItemModEntry[]) {
  const ids = entry?.cultivated && new Set(entry.cultivated.mods);
  return mods.filter(m => (m.p as string) === 'cultivated' && m.t === 'E' && m.s.length && (!ids || ids.has(m.id)));
}

/** Match untouched stats first. Clipboard imports can list mutations before the
 * unaffected lines, and a single cultivated modifier can have several lines. */
export function cultivationSlots(entry: CultivableUnique | undefined, rows: readonly Explicit[],
  choices: readonly CompactItemModEntry[]): CultivationSlot[] {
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
    const baselineIndex = [...available].find(i => statShape(templates[i]!) === statShape(row.line));
    if (baselineIndex === undefined) return;
    available.delete(baselineIndex);
    if (!protectedStat(baselineIndex) && !row.unmutatable && !/\bunmutatable\b/i.test([row.line, ...row.modTags ?? []].join(' '))) {
      slots.push({ index, length: 1, baselineIndex, mutated: false });
    }
  });
  for (let index = 0; index < rows.length; index++) {
    if (!isCultivatedLine(rows[index]!)) continue;
    // A compound modifier can share its first stat with a single-line option.
    // Prefer the known ID, or the longest complete match on a clipboard import.
    const id = rows[index]!.cultivatedModId;
    const mod = choices.filter(m => (!id || m.id === id) && m.s.every((line, j) => {
      const row = rows[index + j];
      return row && isCultivatedLine(row) && (!row.cultivatedModId || m.id === row.cultivatedModId)
        && statShape(row.line) === statShape(line);
    })).sort((a, b) => b.s.length - a.s.length)[0];
    const baselineIndex = [...available].find(i => !protectedStat(i)) ?? -1;
    available.delete(baselineIndex);
    const length = mod?.s.length ?? 1;
    slots.push({ index, length, baselineIndex, mutated: true, mod });
    index += length - 1;
  }
  return slots.sort((a, b) => a.index - b.index);
}

export function cultivationPlan(state: CraftingItemState, ctx: CraftDataContext) {
  const catalog = ctx.uniques ?? getUniquesForGame('poe2');
  const entry: CultivableUnique | undefined = catalog.find(u => u.en === (state.uniqueName ?? state.name) && u.b === state.baseName);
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
        cultivatedModId: mod!.id }, rng);
    }));
  }
  return rows.flatMap((row, index) => replacements.get(index) ?? [row]);
}
