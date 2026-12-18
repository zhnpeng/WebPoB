import type { GameId, Item } from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import {
  getBaseItemStats,
  getUniquesForGame,
  lookupUniqueNameEnFromZh,
  type CompactUniqueEntry,
  type CompactUniqueVariant,
} from '@webpob/data';
import {
  extractBaseImplicitVariants,
  resolveImplicitVariantLine,
  type BaseImplicitVariantOption,
} from '../rareWorkbench';

const normalizeLine = (line: string): string =>
  line.replace(/\{[^}]+\}/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

const normalizeLineTemplate = (line: string): string =>
  normalizeLine(line).replace(/\(\s*[+-]?\d+(?:\.\d+)?\s*-\s*[+-]?\d+(?:\.\d+)?\s*\)|[+-]?\d+(?:\.\d+)?/g, '#');

const variantLines = (variant: CompactUniqueVariant): string[] =>
  [...(variant.i ?? []), ...(variant.e ?? [])].map(normalizeLine).filter(Boolean);

function inferVariantFromItemLines(item: Item, variants: CompactUniqueVariant[]): CompactUniqueVariant | undefined {
  const itemLines = new Set([...item.implicits, ...item.explicits].map(normalizeLine).filter(Boolean));
  if (itemLines.size === 0) return undefined;

  const perVariantLines = variants.map(variantLines);
  const sharedAcrossAll = new Set(
    (perVariantLines[0] ?? []).filter((line) => perVariantLines.every((lines) => lines.includes(line))),
  );
  const distinguishingExact = perVariantLines.map((lines) => {
    const distinct = lines.filter((line) => !sharedAcrossAll.has(line));
    return distinct.length > 0 ? distinct : lines;
  });

  // Pass 1: exact normalized match on every distinguishing line of the variant.
  const exactMatches = variants.filter((_, idx) => {
    const req = distinguishingExact[idx]!;
    return req.length > 0 && req.every((line) => itemLines.has(line));
  });
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactMatches.length > 1) {
    const sorted = [...exactMatches].sort(
      (a, b) => distinguishingExact[variants.indexOf(b)]!.length - distinguishingExact[variants.indexOf(a)]!.length,
    );
    const bestLen = distinguishingExact[variants.indexOf(sorted[0]!)]!.length;
    const secondLen = distinguishingExact[variants.indexOf(sorted[1]!)]!.length;
    if (bestLen > secondLen) return sorted[0];
  }

  // Pass 2: numeric-template match for rolled distinguishing lines (e.g. seed/duration/roll ranges),
  // requiring an unambiguous single-variant match so numeric-only variants (like The Adorned / Voices) never collide.
  const itemTemplates = new Set([...itemLines].map(normalizeLineTemplate));
  const templateMatches = variants.filter((_, idx) => {
    const req = distinguishingExact[idx]!.map(normalizeLineTemplate);
    return req.length > 0 && req.every((tpl) => itemTemplates.has(tpl));
  });
  return templateMatches.length === 1 ? templateMatches[0] : undefined;
}

export function getUniqueVariantOptions(
  game: GameId,
  item: Item,
): { entry: CompactUniqueEntry; currentVariantId: string | undefined; variants: CompactUniqueVariant[] } | null {
  if (item.rarity !== 'UNIQUE') return null;
  const canonicalEn = lookupUniqueNameEnFromZh(item.name, game) ?? item.name;
  const entry = getUniquesForGame(game).find(
    (candidate) =>
      candidate.en.toLowerCase() === canonicalEn.toLowerCase() ||
      candidate.en.toLowerCase() === item.name.toLowerCase(),
  );
  const variants = entry?.variants ?? [];
  if (!entry || variants.length <= 1) return null;
  const metaIndex = item.selectedVariant ?? item.variant;
  const fromMeta =
    metaIndex !== undefined && Number.isInteger(metaIndex) && metaIndex >= 1 && metaIndex <= variants.length
      ? variants[metaIndex - 1]
      : undefined;
  const matched = fromMeta ?? inferVariantFromItemLines(item, variants);
  return { entry, currentVariantId: matched?.id, variants };
}

export function applyUniqueVariantToItem(game: GameId, item: Item, variantId: string): Item {
  const state = getUniqueVariantOptions(game, item);
  const variant = state?.variants.find((candidate) => candidate.id === variantId);
  if (!variant) return item;
  const index = state!.variants.indexOf(variant) + 1;
  const next: Item = {
    ...item,
    implicits: [...(variant.i ?? item.implicits)],
    explicits: [...variant.e],
    variant: index,
    selectedVariant: index,
  };
  next.rawText = formatItemToPobText(next, game);
  return next;
}

export function getBaseImplicitVariantState(
  game: GameId,
  item: Item,
): { options: BaseImplicitVariantOption[]; currentVariantIndex: number; currentSkillLevel: number } | null {
  const implicit = getBaseItemStats(item.baseName, 0, game)?.implicit;
  const options = extractBaseImplicitVariants(implicit).variants;
  if (options.length <= 1) return null;
  const currentSkill = item.implicits
    .map((line) => line.match(/^Grants Skill:\s*Level\s*(\d+)\s+(.+)$/i))
    .find(Boolean);
  const currentName = currentSkill?.[2]?.trim().toLowerCase();
  const matched = options.find((option) => option.skillName?.toLowerCase() === currentName);
  const currentVariantIndex = matched?.variantIndex ?? options[0]!.variantIndex;
  const currentSkillLevel = currentSkill ? Number(currentSkill[1]) || 20 : 20;
  return { options, currentVariantIndex, currentSkillLevel };
}

export function applyBaseImplicitVariantToItem(
  game: GameId,
  item: Item,
  variantIndex: number,
  skillLevel?: number,
): Item {
  const state = getBaseImplicitVariantState(game, item);
  if (!state) return item;
  const option = state.options.find((candidate) => candidate.variantIndex === variantIndex) ?? state.options[0]!;
  const replacement = resolveImplicitVariantLine(option, skillLevel);
  let replaced = false;
  const implicits = item.implicits.map((line) => {
    if (!/^Grants Skill:\s*Level\s*\d+\s+/i.test(line)) return line;
    replaced = true;
    return replacement;
  });
  if (!replaced) implicits.push(replacement);
  const next: Item = { ...item, implicits };
  next.rawText = formatItemToPobText(next, game);
  return next;
}
