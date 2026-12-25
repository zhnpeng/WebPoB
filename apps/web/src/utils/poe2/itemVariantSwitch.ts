import type { GameId, Item } from '@webpob/core';
import { isCultivatedVariant, resolveUniqueVariant, type CraftedCoreItem } from '@webpob/craft';
import { formatItemToPobText } from '@webpob/codec';
import { getBaseItemStats, instantiateUniqueItem } from '@webpob/data';
import {
  extractBaseImplicitVariants,
  resolveImplicitVariantLine,
  type BaseImplicitVariantOption,
} from '../rareWorkbench';

import { getUniqueVariantOptions, uniqueRolls, saveUnique, withCultivationStatus } from './uniqueWorkbench';

export { getUniqueVariantOptions };

export function applyUniqueVariantToItem(game: GameId, item: Item, variantId: string): Item {
  if (variantId === 'cultivated-custom') return item;
  const state = getUniqueVariantOptions(game, item);
  const variant = state?.variants.find((candidate) => candidate.id === variantId);
  if (!variant) return item;
  const index = state!.variants.indexOf(variant) + 1;
  if (game === 'poe2') {
    const entry = state!.entry;
    const fresh = instantiateUniqueItem(game, entry, item.quality, variantId === 'current' ? undefined : variantId);
    const historical = entry.legacyVersions?.some(v => v.id === variantId);
    const upstreamVariant = historical ? undefined : variant.variant ?? fresh.variant ?? index;
    const previous = uniqueRolls(item);
    const keepBase = !variant.i && !fresh.implicits.length && !entry.legacyVersions?.some(v => v.id === variantId);
    const retained = previous.filter(r => r.implicit && (keepBase || r.anoint || r.enchant || r.rune));
    const rows = [...uniqueRolls(fresh, resolveUniqueVariant(entry, variantId)), ...retained];
    const cultivated = isCultivatedVariant(variant);
    const status = cultivated || previous.some(r => r.source.includes('{mutated}'))
      ? withCultivationStatus(item, cultivated, retained) : item;
    const changedBase = fresh.baseName !== item.baseName;
    return saveUnique({
      ...status, variant: upstreamVariant, selectedVariant: upstreamVariant, variantAlts: fresh.variantAlts,
      ...(changedBase ? { baseName: fresh.baseName, baseNameZh: fresh.baseNameZh, baseNameZhTw: fresh.baseNameZhTw,
        baseTypeId: undefined, weaponStats: fresh.weaponStats, armourStats: fresh.armourStats } : {}),
      implicits: fresh.implicits, explicits: fresh.explicits, rawText: undefined,
    }, rows);
  }
  const entry = state!.entry;
  const resolved = resolveUniqueVariant(entry, variantId);
  const version = variantId.match(/^version-(\d+)$/)?.[1];
  const upstreamVariant =
    variantId === 'current' || Boolean(version) ? undefined : (variant.variant ?? index);
  const nextBaseName = resolved.b || item.baseName;
  const baseStats = getBaseItemStats(nextBaseName, 0, game);
  const fallbackBaseImplicits = baseStats?.implicit
    ? baseStats.implicit.replace(/\\n/g, '\n').split(/\r?\n/).map(l => l.replace(/\{[^}]+\}/g, '').trim()).filter(Boolean)
    : [];
  const nextImplicits =
    resolved.i !== undefined
      ? [...resolved.i]
      : Boolean(version) || variantId === 'current' || nextBaseName !== item.baseName
        ? fallbackBaseImplicits
        : [...item.implicits];
  const strippedRaw = (item.rawText ?? '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*Selected Version\s*[:：]/i.test(line))
    .join('\n');
  const next: CraftedCoreItem = {
    ...item,
    craftState: undefined,
    corruptedImplicits: undefined,
    baseName: nextBaseName,
    ...(nextBaseName !== item.baseName
      ? {
          armourStats: baseStats?.armour ? { ...baseStats.armour } : undefined,
          weaponStats: baseStats?.weapon ? { ...baseStats.weapon } : undefined,
        }
      : {}),
    implicits: nextImplicits,
    explicits: [...resolved.e],
    modLines: undefined,
    localStatsPrecomputed: false,
    variant: upstreamVariant,
    selectedVariant: upstreamVariant,
    rawText: version ? [strippedRaw, `Selected Version: ${version}`].filter(Boolean).join('\n') : strippedRaw || undefined,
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
  const next: CraftedCoreItem = { ...item, craftState: undefined, corruptedImplicits: undefined, implicits };
  if (game === 'poe2' && item.rarity === 'UNIQUE') return saveUnique(next);
  next.rawText = formatItemToPobText(next, game);
  return next;
}
