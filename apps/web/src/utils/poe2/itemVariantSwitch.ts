import type { GameId, Item } from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import {
  getBaseItemStats,
  getUniquesForGame,
  type CompactUniqueEntry,
  type CompactUniqueVariant,
} from '@webpob/data';
import {
  extractBaseImplicitVariants,
  resolveImplicitVariantLine,
  type BaseImplicitVariantOption,
} from '../rareWorkbench';

const sameLine = (left: string, right: string) => {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  return a === b || a.includes(b) || b.includes(a);
};

const variantMatchesItem = (item: Item, variant: CompactUniqueVariant): boolean =>
  [...(variant.e ?? []), ...(variant.i ?? [])].some((line) =>
    [...item.explicits, ...item.implicits].some((current) => sameLine(current, line)),
  );

export function getUniqueVariantOptions(
  game: GameId,
  item: Item,
): { entry: CompactUniqueEntry; currentVariantId: string | undefined; variants: CompactUniqueVariant[] } | null {
  if (item.rarity !== 'UNIQUE') return null;
  const entry = getUniquesForGame(game).find((candidate) => candidate.en.toLowerCase() === item.name.toLowerCase());
  const variants = entry?.variants ?? [];
  if (!entry || variants.length <= 1) return null;
  const matched = variants.find((variant) => variantMatchesItem(item, variant));
  const fallbackIndex = item.selectedVariant ?? item.variant;
  const currentVariantId = matched?.id ?? (fallbackIndex && fallbackIndex > 0 ? variants[fallbackIndex - 1]?.id : undefined);
  return { entry, currentVariantId, variants };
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
