import { isShieldItemType } from '@webpob/core';
import {
  addModExclusions,
  evaluateModSpawnTag,
  hasModExclusion,
  modBelongsToPool,
  type CompactEssenceEntry,
  type CompactItemModEntry,
  type ItemModPoolId,
  type ModWeightConfidence,
} from '@webpob/data';
import type {
  CandidateTierProbability,
  CraftDataContext,
  CraftingItemState,
  CraftRng,
  MotherAffixGroup,
  PoolProbabilityReport,
} from './types.js';

/** Core baseline 1000-weight common mod groups verified across PoE2DB & Recombinator sheets. */
const VERIFIED_BASELINE_1000_GROUPS = new Set([
  'Strength',
  'Dexterity',
  'Intelligence',
  'IncreasedLife',
  'IncreasedMana',
  'FireResistance',
  'ColdResistance',
  'LightningResistance',
  'LifeRegeneration',
  'ManaRegeneration',
  'IncreasedStunThreshold',
  'StunThreshold',
  'LocalPhysicalDamageReductionRating',
  'LocalPhysicalDamageReductionRatingPercent',
  'LocalEvasionRating',
  'LocalEnergyShield',
  'SpellDamage',
  'WeaponSpellDamageAndMana',
  'FireDamageWeaponPrefix',
  'ColdDamageWeaponPrefix',
  'LightningDamageWeaponPrefix',
  'ChaosDamageWeaponPrefix',
  'ThornsPhysicalDamage',
  'LocalAttributeRequirements',
  'LightRadiusAndAccuracy',
  'LightRadiusAndManaRegeneration',
]);

/**
 * Resolves the PoE 2 `1.0` `Essence.lua` modifier ID for an item class, subType, and base tags.
 * Handles `Trap` -> `TrapTool`, `Quarterstaff` <-> `Warstaff`, and split Shield sub-classes
 * (`TowerShield`, `CrestShield`, `Targe`, `Buckler`).
 */
export function resolveEssenceModIdForItem(
  essence: CompactEssenceEntry,
  itemClass: string,
  subType?: string,
  tags?: Iterable<string>,
): string | undefined {
  const direct = essence.mods[itemClass];
  if (direct) return direct;

  if (itemClass === 'Trap') {
    return essence.mods['TrapTool'];
  }
  if (itemClass === 'Quarterstaff') {
    return essence.mods['Warstaff'];
  }
  if (itemClass === 'Warstaff') {
    return essence.mods['Quarterstaff'];
  }

  if (isShieldItemType(itemClass)) {
    if (itemClass !== 'Shield') return essence.mods[itemClass.replaceAll(' ', '')] ?? essence.mods['Shield'];
    const tagSet = new Set<string>(tags ?? []);
    if (
      subType === 'Evasion' ||
      tagSet.has('buckler') ||
      tagSet.has('dex_shield')
    ) {
      return essence.mods['Buckler'] ?? essence.mods['Shield'];
    }
    if (subType === 'Armour/Evasion' || tagSet.has('str_dex_shield')) {
      return essence.mods['Targe'] ?? essence.mods['Shield'];
    }
    if (subType === 'Armour/Energy Shield' || tagSet.has('str_int_shield')) {
      return essence.mods['CrestShield'] ?? essence.mods['Shield'];
    }
    if (subType === 'Armour' || tagSet.has('str_shield')) {
      return essence.mods['TowerShield'] ?? essence.mods['Shield'];
    }
    return (
      essence.mods['Shield'] ??
      essence.mods['TowerShield'] ??
      essence.mods['CrestShield'] ??
      essence.mods['Targe'] ??
      essence.mods['Buckler']
    );
  }

  return undefined;
}

export function resolvePrimaryModPool(
  itemClass: string,
  tags?: Iterable<string>,
): ItemModPoolId {
  if (itemClass === 'Jewel') return 'jewel';
  if (itemClass === 'Flask' || itemClass === 'Life Flask' || itemClass === 'Mana Flask') {
    return 'flask';
  }
  if (itemClass === 'Charm') return 'charm';
  if (itemClass === 'Transcendent Limb') return 'limb';
  if (tags) {
    for (const tag of tags) {
      if (tag === 'charm') return 'charm';
      if (tag === 'jewel') return 'jewel';
      if (tag === 'flask') return 'flask';
    }
  }
  return 'item';
}

const DESECRATION_BOSS_TAGS = ['amanamu_mod', 'ulaman_mod', 'kurgal_mod'];

export function resolveDesecrationTargetGroup(
  itemClass: string,
): 'weapon' | 'armour' | 'accessory' | 'jewel' | null {
  if (itemClass === 'Jewel') return 'jewel';
  if (['Ring', 'Amulet', 'Belt'].includes(itemClass)) return 'accessory';
  if (isShieldItemType(itemClass) || ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Focus'].includes(itemClass)) {
    return 'armour';
  }
  if (
    [
      'One Hand Mace',
      'Two Hand Mace',
      'One Hand Sword',
      'Two Hand Sword',
      'One Hand Axe',
      'Two Hand Axe',
      'Sceptre',
      'Wand',
      'Staff',
      'Quarterstaff',
      'Warstaff',
      'Bow',
      'Crossbow',
      'Spear',
      'Dagger',
      'Claw',
      'Flail',
      'Talisman',
      'Trap',
      'TrapTool',
      'Quiver',
    ].includes(itemClass)
  ) {
    return 'weapon';
  }
  return null;
}

/**
 * Unescapes literal `\\n` sequences and resolves `{variant:N}` templates on base item implicits.
 * Pass `selectedVariant = null` to retain all variant lines (e.g. for Divine + Blessed template matching).
 */
export function parseBaseImplicitLines(
  rawImplicit: string | undefined,
  selectedVariant: number | null = 1,
): string[] {
  if (!rawImplicit) return [];
  const out: string[] = [];
  for (const rawLine of rawImplicit.replace(/\\n/g, '\n').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const variantMatch = trimmed.match(/\{variant:([\d,\s]+)\}/i);
    if (variantMatch) {
      if (selectedVariant !== null) {
        const ids = variantMatch[1]!
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n));
        if (!ids.includes(selectedVariant)) continue;
      }
      const cleaned = trimmed.replace(/\{variant:[\d,\s]+\}/gi, '').trim();
      if (cleaned) out.push(cleaned);
    } else {
      out.push(trimmed);
    }
  }
  return out;
}

/** Parses implicit prefix/suffix slot limit modifiers (e.g. Dusk Ring, Gloam Amulet, Penumbra Ring). */
export function parseImplicitAffixBonuses(implicits: readonly string[]): {
  prefixBonus: number;
  suffixBonus: number;
} {
  let prefixBonus = 0;
  let suffixBonus = 0;
  for (const line of implicits) {
    const pPlus =
      line.match(/^\+(\d+) Prefix Modifiers? allowed$/i) ??
      line.match(/^Can have (\d+) additional Prefix Modifiers?$/i);
    if (pPlus) prefixBonus += Number(pPlus[1]);
    const pMinus =
      line.match(/^-(\d+) Prefix Modifiers? allowed$/i) ??
      line.match(/^(\d+) fewer Prefix Modifiers? allowed$/i);
    if (pMinus) prefixBonus -= Number(pMinus[1]);
    const sPlus =
      line.match(/^\+(\d+) Suffix Modifiers? allowed$/i) ??
      line.match(/^Can have (\d+) additional Suffix Modifiers?$/i);
    if (sPlus) suffixBonus += Number(sPlus[1]);
    const sMinus =
      line.match(/^-(\d+) Suffix Modifiers? allowed$/i) ??
      line.match(/^(\d+) fewer Suffix Modifiers? allowed$/i);
    if (sMinus) suffixBonus -= Number(sMinus[1]);
  }
  return { prefixBonus, suffixBonus };
}

/** Computes effective prefix, suffix, and crafted modifier capacities for the item's current rarity & sockets. */
export function getAffixCapacities(state: CraftingItemState, resolvedItemClass?: string): {
  maxPrefixes: number;
  maxSuffixes: number;
  maxCrafted: number;
} {
  if (state.rarity === 'NORMAL') {
    return { maxPrefixes: 0, maxSuffixes: 0, maxCrafted: 0 };
  }
  const serlesBonus = state.runes.filter((r) => /Serle's Triumph/i.test(r)).length;
  const astridsBonus = state.runes.filter((r) => /Astrid's Creativity/i.test(r)).length;
  const itemClass = resolvedItemClass ?? state.itemClass;
  const baseCap = state.rarity === 'MAGIC' ? 1 : itemClass === 'Jewel' ? 2 : 3;
  // Special +/- prefix/suffix implicits apply to Rare items (Magic items keep max 1P/1S unless 0)
  const pDelta = state.rarity === 'RARE' ? state.prefixLimitBonus : Math.min(0, state.prefixLimitBonus);
  const sDelta =
    state.rarity === 'RARE'
      ? state.suffixLimitBonus + serlesBonus
      : Math.min(0, state.suffixLimitBonus);
  return {
    maxPrefixes: Math.max(0, baseCap + pDelta),
    maxSuffixes: Math.max(0, baseCap + sDelta),
    maxCrafted: Math.max(1, 1 + state.craftedLimitBonus + astridsBonus),
  };
}

function resolveEffectiveItemClass(state: CraftingItemState, ctx: CraftDataContext): string {
  if (state.itemClass) return state.itemClass;
  const baseEntry = ctx.bases[state.baseName];
  return baseEntry?.itemClass ?? baseEntry?.itemType ?? '';
}

/** Collects all currently active spawn tags on the item (base tags + dynamic `addsTags` + implicit special tags). */
export function getActiveItemTags(state: CraftingItemState, ctx: CraftDataContext, excludeUid?: string): Set<string> {
  const baseEntry = ctx.bases[state.baseName];
  const tags = new Set<string>(baseEntry?.tags ?? baseEntry?.craftTags ?? []);
  tags.add('default');

  // Fallback class tag when synthetic/unregistered base name is used
  const effectiveClass = resolveEffectiveItemClass(state, ctx);
  const clsLower = effectiveClass.toLowerCase().replace(/\s+/g, '_');
  if (tags.size === 1 && clsLower) {
    tags.add(clsLower);
  }
  if (effectiveClass === 'Quarterstaff') tags.add('warstaff');
  if (isShieldItemType(effectiveClass)) tags.add('shield');
  if (state.runes.some((r) => /Thrud's Might/i.test(r))) tags.add('destruction');

  for (const imp of state.implicits) {
    if (/Can roll Ring Modifiers/i.test(imp)) tags.add('ring');
  }

  for (const aff of [...state.prefixes, ...state.suffixes]) {
    if (aff.uid === excludeUid || (aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark')) continue;
    if (aff.addsTags) {
      for (const dt of aff.addsTags) tags.add(dt);
    }
  }
  return tags;
}

/** Returns existing `group` families present on the item (optionally excluding one UID being replaced). */
export function getExistingModGroups(
  state: CraftingItemState,
  excludeUid?: string,
): Set<string> {
  const groups = new Set<string>();
  for (const aff of [...state.prefixes, ...state.suffixes]) {
    if (aff.uid === excludeUid || aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark') continue;
    if (aff.group) groups.add(aff.group);
  }
  return groups;
}

export function getExistingModExclusions(
  state: CraftingItemState,
  ctx: CraftDataContext,
  excludeUid?: string,
): Set<string> {
  const exclusions = new Set<string>();
  for (const aff of [...state.prefixes, ...state.suffixes]) {
    if (aff.uid === excludeUid || aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark') continue;
    addModExclusions(exclusions, aff.group, resolveAffixFamilies(ctx, aff.modId, aff.group));
  }
  return exclusions;
}

/** Attribute Essences share a catalog ID across distinct rolled groups. */
export function resolveAffixFamilies(ctx: CraftDataContext, modId: string, group: string): string[] | undefined {
  const rawMod = ctx.modById.get(modId);
  if (group && group !== rawMod?.g &&
    (rawMod?.g === 'EssenceDisplayAttributes' || rawMod?.g === 'EssenceDisplayAttributesIncrease')) {
    return [group];
  }
  return rawMod?.families;
}

/** Collects all `modTags` across existing explicit modifiers (for Homogenising Omen matching). */
export function getExistingModCategoryTags(
  state: CraftingItemState,
  excludeUid?: string,
): Set<string> {
  const out = new Set<string>();
  for (const aff of [...state.prefixes, ...state.suffixes]) {
    if (aff.uid === excludeUid || aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark') continue;
    for (const t of aff.modTags ?? []) out.add(t);
  }
  return out;
}

export interface PoolQueryOptions {
  pool?: ItemModPoolId;
  allowedSides?: Array<'P' | 'S'>;
  minLevel?: number;
  maxLevel?: number;
  excludeUid?: string;
  /** Catalyst tag weighting multiplier (`1 + quality * 0.10` on matching modTags). */
  catalystMatchTags?: readonly string[];
  catalystMultiplier?: number;
  /** Require sharing at least one modTag with existing modifiers (Legacy Homogenising Omen). */
  homogenisingTags?: ReadonlySet<string>;
  /** Require specific desecration boss/breach tag (`amanamu_mod` | `ulaman_mod` | `kurgal_mod` | `breach_desecration`). */
  requiredDesecrationTag?: string;
  /** Include Breach Desecration (`breach_desecration`) modifiers on Ring/Amulet/Belt alongside regular desecrated pools. */
  includeBreachDesecration?: boolean;
  /** List only Abyss-exclusive modifiers, e.g. when classifying solver goals. */
  desecratedExclusiveOnly?: boolean;
  bloodforgedFaction?: 'karui' | 'ezomyte' | 'maraketh' | 'vampire';
  /** Ignore current prefix/suffix slot fullness (useful for browsing full Modifier Encyclopedia). */
  ignoreSlotCapacity?: boolean;
}

// Only cache WeakMap indexes for frozen immutable catalogs (e.g. `buildCraftDataContext()`).
// Unfrozen caller-supplied arrays skip cross-call caching so arbitrary in-place mutations are always observed.
const modsByPool = new WeakMap<CraftDataContext['mods'], Map<ItemModPoolId, CompactItemModEntry[]>>();
const mixedDesecrationPools = new WeakMap<CraftDataContext['mods'], Map<ItemModPoolId, CompactItemModEntry[]>>();
const tierRankMapCache = new WeakMap<readonly CompactItemModEntry[], Map<string, Map<string, number>>>();

function poolMods(ctx: CraftDataContext, pool: ItemModPoolId): readonly CompactItemModEntry[] {
  const supplied = ctx.modsByPool?.get(pool);
  if (supplied) return supplied;
  const frozen = Object.isFrozen(ctx.mods);
  let index = frozen ? modsByPool.get(ctx.mods) : undefined;
  if (!index) {
    index = new Map();
    for (const mod of ctx.mods) {
      const memberships = mod.pools ? new Set([mod.p, ...mod.pools]) : [mod.p];
      for (const member of memberships) {
        const bucket = index.get(member) ?? [];
        bucket.push(mod);
        index.set(member, bucket);
      }
    }
    if (frozen) modsByPool.set(ctx.mods, index);
  }
  return index.get(pool) ?? [];
}

function mixedDesecrationMods(ctx: CraftDataContext, primary: ItemModPoolId): readonly CompactItemModEntry[] {
  if (ctx.modsByPool) return [...new Set([...poolMods(ctx, primary), ...poolMods(ctx, 'desecrated')])];
  const frozen = Object.isFrozen(ctx.mods);
  if (!frozen) {
    return ctx.mods.filter(m => modBelongsToPool(m, primary) || modBelongsToPool(m, 'desecrated'));
  }
  // Preserve original order on tied tiers, including mods shared by both pools.
  let mixed = mixedDesecrationPools.get(ctx.mods);
  if (!mixed) {
    mixed = new Map();
    mixedDesecrationPools.set(ctx.mods, mixed);
  }
  let list = mixed.get(primary);
  if (!list) {
    list = ctx.mods.filter(m => modBelongsToPool(m, primary) || modBelongsToPool(m, 'desecrated'));
    mixed.set(primary, list);
  }
  return list;
}

/**
 * Computes full tier rankings (`T1` = highest level on this base) for `(pool, side, group)`
 * across all mods spawnable on this base regardless of current itemLevel, so T-ranks match PoE 2's
 * absolute base tiering (e.g. an ilvl 60 item rolling max-available Lv.54 Life shows its true base tier).
 */
export function buildBaseTierRankMap(
  pool: ItemModPoolId,
  baseOnlyTags: ReadonlySet<string>,
  ctx: CraftDataContext,
): Map<string, number> {
  const cacheKey = `${pool}|${[...baseOnlyTags].sort().join('|')}`;
  const catalog = ctx.modsByPool?.get(pool) ?? ctx.mods;
  const frozen = Object.isFrozen(catalog);
  let cache = frozen ? tierRankMapCache.get(catalog) : undefined;
  if (frozen && !cache) {
    cache = new Map();
    tierRankMapCache.set(catalog, cache);
  }
  const cached = cache?.get(cacheKey);
  if (cached) return cached;
  const byFamily = new Map<string, CompactItemModEntry[]>();
  for (const m of poolMods(ctx, pool)) {
    if (m.t !== 'P' && m.t !== 'S') continue;
    if (!evaluateModSpawnTag(m, baseOnlyTags).canSpawn) continue;
    const key = `${m.t}::${m.g}`;
    const arr = byFamily.get(key) ?? [];
    arr.push(m);
    byFamily.set(key, arr);
  }

  const rankByModId = new Map<string, number>();
  for (const list of byFamily.values()) {
    list.sort((a, b) => b.lv - a.lv || b.id.localeCompare(a.id));
    list.forEach((m, idx) => {
      rankByModId.set(m.id, idx + 1);
    });
  }
  if (cache) cache.set(cacheKey, rankByModId);
  return rankByModId;
}

export function resolveRecombBaseCategory(
  state: CraftingItemState,
  ctx: CraftDataContext,
): string | null {
  const baseEntry = ctx.bases[state.baseName];
  const c = resolveEffectiveItemClass(state, ctx);
  const st = state.subType ?? baseEntry?.subType ?? '';
  const tg = new Set<string>(baseEntry?.tags ?? baseEntry?.craftTags ?? []);
  const attrMap: Record<string, string> = {
    Armour: 'STR',
    Evasion: 'DEX',
    'Energy Shield': 'INT',
    'Armour/Evasion': 'STR/DEX',
    'Armour/Energy Shield': 'STR/INT',
    'Evasion/Energy Shield': 'DEX/INT',
  };
  const tagAttr = tg.has('str_int_shield') ? 'STR/INT' : tg.has('str_dex_shield') ? 'STR/DEX' : tg.has('str_shield') ? 'STR' : '';
  const attr = attrMap[st] ?? tagAttr;
  if (c === 'Boots' && attr) return `BOOTS (${attr})`;
  if (c === 'Helmet' && attr) return `HELMET (${attr})`;
  if (c === 'Body Armour' && attr) return `BODY ARMOUR (${attr})`;
  if (c === 'Gloves' && attr) return `GLOVES (${attr})`;
  if (c === 'Quarterstaff') return 'WARSTAFF';
  if (c === 'Targe') return 'SHIELD (STR/DEX)';
  if (c === 'Crest Shield') return 'SHIELD (STR/INT)';
  if (c === 'Tower Shield') return 'SHIELD (STR)';
  if (c === 'Buckler' || (c === 'Shield' && (st === 'Evasion' || tg.has('buckler') || tg.has('dex_shield')))) {
    return 'BUCKLER';
  }
  if (c === 'Shield' && (attr === 'STR' || attr === 'STR/INT' || attr === 'STR/DEX')) {
    return `SHIELD (${attr})`;
  }
  if (
    [
      'Belt',
      'Ring',
      'Amulet',
      'Spear',
      'Crossbow',
      'Bow',
      'Warstaff',
      'Two Hand Mace',
      'One Hand Mace',
      'One Hand Sword',
      'Two Hand Sword',
      'One Hand Axe',
      'Two Hand Axe',
      'Dagger',
      'Claw',
      'Flail',
      'Trap',
      'Focus',
      'Sceptre',
      'Quiver',
      'Talisman',
    ].includes(c)
  ) {
    return c.toUpperCase();
  }
  if (c === 'Wand') {
    if (tg.has('fire_implicit_skill')) return 'FIRE WAND';
    if (tg.has('cold_implicit_skill')) return 'ICE WAND';
    if (tg.has('lightning_implicit_skill')) return 'LIGHTNING WAND';
    if (tg.has('physical_implicit_skill')) return 'PHYSICAL WAND';
    if (tg.has('chaos_implicit_skill')) return 'CHAOS WAND';
    return 'WAND';
  }
  if (c === 'Staff') {
    if (tg.has('fire_implicit_skill')) return 'FIRE STAFF';
    if (tg.has('cold_implicit_skill')) return 'ICE STAFF';
    if (tg.has('lightning_implicit_skill')) return 'LIGHTNING STAFF';
    if (tg.has('physical_implicit_skill')) return 'PHYSICAL STAFF';
    if (tg.has('chaos_implicit_skill')) return 'CHAOS STAFF';
    return 'STAFF';
  }
  return null;
}

export function resolveCalibratedWeight(
  mod: CompactItemModEntry,
  tierRank: number,
  ctx: CraftDataContext,
  recombBaseCategory?: string | null,
): { weight: number; confidence: ModWeightConfidence } {
  if (mod.p === 'desecrated') {
    return { weight: 1000, confidence: 'desecrated_uniform' };
  }
  if (mod.p === 'bloodforged') {
    return { weight: 1000, confidence: 'bloodforged_uniform' };
  }
  if (mod.p === 'corrupted') {
    return { weight: 1000, confidence: 'corrupted_uniform' };
  }
  const exactEntry = ctx.meta.modWeights?.[mod.id];
  if (typeof exactEntry === 'number') {
    // The 1.0.1 reduction applies to these two slots, even though armour and belts share the tiers.
    if (mod.g === 'LifeRegeneration' && (recombBaseCategory === 'RING' || recombBaseCategory === 'AMULET')) {
      return { weight: Math.round(exactEntry * 0.8), confidence: 'recomb_verified' };
    }
    return { weight: exactEntry, confidence: 'recomb_verified' };
  }
  if (exactEntry && typeof exactEntry === 'object') {
    const slotOverride = recombBaseCategory ? exactEntry[recombBaseCategory] : undefined;
    const resolved = slotOverride ?? exactEntry['*'] ?? ctx.meta.defaultNormalWeight;
    return { weight: resolved, confidence: 'recomb_verified' };
  }
  const inferredEntry = ctx.meta.inferredModWeights?.[mod.id];
  if (typeof inferredEntry === 'number') {
    return { weight: inferredEntry, confidence: 'trade_estimated' };
  }
  if (inferredEntry && typeof inferredEntry === 'object') {
    const slotOverride = recombBaseCategory ? inferredEntry[recombBaseCategory] : undefined;
    const resolved = slotOverride ?? inferredEntry['*'] ?? ctx.meta.defaultNormalWeight;
    return { weight: resolved, confidence: 'trade_estimated' };
  }
  // Binary eligibility on new 1.0 domains does not establish an older family's weight.
  if (mod.p === 'item' && Object.keys(mod.w).length && Object.keys(mod.w).every(tag =>
    /^(genesis_tree_|destruction$|trap$|cannon$)/.test(tag))) {
    return { weight: ctx.meta.defaultNormalWeight, confidence: 'unverified_1_0' };
  }
  const rule = ctx.meta.familyWeights[mod.g];
  if (rule && rule.w.length > 0) {
    const idx = Math.min(Math.max(0, tierRank - 1), rule.w.length - 1);
    return { weight: rule.w[idx] ?? ctx.meta.defaultNormalWeight, confidence: rule.c };
  }
  if (mod.p === 'jewel' || mod.p === 'flask' || mod.p === 'charm') {
    return { weight: ctx.meta.defaultNormalWeight, confidence: 'trade_estimated' };
  }
  if (VERIFIED_BASELINE_1000_GROUPS.has(mod.g)) {
    return { weight: ctx.meta.defaultNormalWeight, confidence: 'recomb_verified' };
  }
  return { weight: ctx.meta.defaultNormalWeight, confidence: 'unverified_1_0' };
}

/**
 * Evaluates the exact eligible modifier pool, calibrated weights, mother-group probabilities,
 * and per-tier conditional probabilities for a `CraftingItemState`.
 */
export function computePoolProbabilities(
  state: CraftingItemState,
  ctx: CraftDataContext,
  opts: PoolQueryOptions = {},
): PoolProbabilityReport {
  const baseEntry = ctx.bases[state.baseName];
  const baseTagList = baseEntry?.tags ?? baseEntry?.craftTags ?? [];
  const effectiveClass = resolveEffectiveItemClass(state, ctx);
  const primaryPool = resolvePrimaryModPool(effectiveClass, baseTagList);
  const pool = opts.pool ?? primaryPool;
  const includeBasePool = pool === 'desecrated' && !opts.desecratedExclusiveOnly && !opts.requiredDesecrationTag;
  const minLv = opts.minLevel ?? 0;
  const maxLv = Math.min(opts.maxLevel ?? state.itemLevel, state.itemLevel);
  const capacities = getAffixCapacities(state, effectiveClass);

  const curPrefixes = state.prefixes.filter((p) => p.uid !== opts.excludeUid).length;
  const curSuffixes = state.suffixes.filter((s) => s.uid !== opts.excludeUid).length;
  const pending = [state.pendingDesecration, ...(state.pendingDesecrations ?? [])];
  const pendingP = pending.filter((p) => p?.side === 'P').length;
  const pendingS = pending.filter((p) => p?.side === 'S').length;

  const canAddPrefix = opts.ignoreSlotCapacity ? true : curPrefixes + pendingP < capacities.maxPrefixes;
  const canAddSuffix = opts.ignoreSlotCapacity ? true : curSuffixes + pendingS < capacities.maxSuffixes;

  const allowedSides = new Set<'P' | 'S'>(opts.allowedSides ?? ['P', 'S']);
  if (!canAddPrefix) allowedSides.delete('P');
  if (!canAddSuffix) allowedSides.delete('S');

  const activeTags = getActiveItemTags(state, ctx, opts.excludeUid);
  // Only weapons/accessories need boss tags. Time-Lost bases already supply
  // their attribute-specific radius tags, which ordinary jewels must never gain.
  if (pool === 'desecrated') {
    const desGroup = resolveDesecrationTargetGroup(effectiveClass);
    // Class-only bases still need the shared sword tag and the opposite-hand exclusion.
    if (effectiveClass === 'One Hand Sword' || effectiveClass === 'Two Hand Sword') {
      activeTags.add('sword');
      activeTags.add(effectiveClass === 'One Hand Sword' ? 'one_hand_weapon' : 'two_hand_weapon');
    }
    if (effectiveClass === 'TrapTool') activeTags.add('trap');
    if (desGroup === 'weapon' || desGroup === 'accessory') {
      if (opts.requiredDesecrationTag) {
        if (opts.requiredDesecrationTag !== 'breach_desecration' || desGroup === 'accessory') {
          activeTags.add(opts.requiredDesecrationTag);
        }
      } else {
        for (const tag of DESECRATION_BOSS_TAGS) activeTags.add(tag);
      }
    }
    if (opts.includeBreachDesecration && desGroup === 'accessory') {
      activeTags.add('breach_desecration');
    }
  }

  if (pool === 'bloodforged' && opts.bloodforgedFaction) {
    activeTags.add(opts.bloodforgedFaction);
    activeTags.add(`${opts.bloodforgedFaction}_mod`);
    activeTags.add(`${opts.bloodforgedFaction}_bloodforged`);
    activeTags.add(`bloodforged_${opts.bloodforgedFaction}`);
  }

  // Shared families compete in one draw, but each source has its own absolute tier ranks.
  const primaryBaseOnlyTags = new Set<string>(baseTagList).add('default');
  const primaryTierRankMap = includeBasePool ? buildBaseTierRankMap(primaryPool, primaryBaseOnlyTags, ctx) : undefined;
  let baseOnlyTags = primaryBaseOnlyTags;
  if (pool === 'desecrated' || pool === 'bloodforged') {
    baseOnlyTags = new Set([...primaryBaseOnlyTags, ...activeTags]);
  }
  const tierRankMap = buildBaseTierRankMap(pool, baseOnlyTags, ctx);
  const recombBaseCategory = pool === 'item' || (includeBasePool && primaryPool === 'item')
    ? resolveRecombBaseCategory(state, ctx) : null;
  const existingExclusions = opts.ignoreSlotCapacity
    ? new Set<string>()
    : getExistingModExclusions(state, ctx, opts.excludeUid);

  const catTags = opts.catalystMatchTags && opts.catalystMatchTags.length > 0 ? new Set(opts.catalystMatchTags) : null;
  const catMult = opts.catalystMultiplier && opts.catalystMultiplier > 1 ? opts.catalystMultiplier : 1;

  const candidates: RawCandidate[] = [];

  // BetterCurrencyMinimumLevel keeps the best eligible tier of families that
  // would otherwise disappear entirely. Establish eligibility before applying it.
  const factions = ['karui', 'ezomyte', 'maraketh', 'vampire'];
  const source = includeBasePool ? mixedDesecrationMods(ctx, primaryPool) : poolMods(ctx, pool);
  const rawWeights = new Map<CompactItemModEntry, number>();
  const eligible = source.filter((mod) => {
    if ((mod.t !== 'P' && mod.t !== 'S') || mod.lv > maxLv) return false;
    const { canSpawn, rawWeight } = evaluateModSpawnTag(mod, activeTags);
    if (!canSpawn) return false;
    if (
      ctx.meta.game === 'poe1' ||
      (rawWeight > 1 && mod.p !== 'bloodforged' && mod.p !== 'desecrated' && mod.p !== 'corrupted' && mod.p !== 'alloy')
    ) {
      rawWeights.set(mod, rawWeight);
    }
    if (pool === 'bloodforged' && opts.bloodforgedFaction) {
      const factionTags = [...(mod.tags ?? []), ...Object.keys(mod.w), ...(mod.wk ?? []).map(([tag]) => tag)];
      const declared = factions.filter((f) => factionTags.some((t) => t.split('_').includes(f)));
      if (declared.length && !declared.includes(opts.bloodforgedFaction)) return false;
    }
    if (opts.requiredDesecrationTag) {
      // Three Amanamu dagger mods list Ulaman after the default spawn rule.
      // Only use spawn metadata for older rows without an explicit boss tag.
      const boss = mod.tags?.find(tag => DESECRATION_BOSS_TAGS.includes(tag));
      const matchesBoss = boss
        ? boss === opts.requiredDesecrationTag
        : mod.wk?.some(([k, v]) => k === opts.requiredDesecrationTag && v > 0);
      if (!matchesBoss) return false;
    }
    if (opts.homogenisingTags && !(mod.tags ?? []).some((t) => opts.homogenisingTags!.has(t))) return false;
    return true;
  });
  const highestByFamily = new Map<string, number>();
  for (const mod of eligible) highestByFamily.set(mod.g, Math.max(highestByFamily.get(mod.g) ?? -Infinity, mod.lv));
  for (const mod of eligible) {
    if (mod.t !== 'P' && mod.t !== 'S') continue;
    if (!allowedSides.has(mod.t)) continue;
    if (state.itemLevel < minLv) continue;
    if (minLv > 0 && mod.lv < minLv && mod.lv !== highestByFamily.get(mod.g)) continue;
    if (hasModExclusion(existingExclusions, mod.g, mod.families)) continue;

    const ranks = primaryTierRankMap && mod.p !== 'desecrated' ? primaryTierRankMap : tierRankMap;
    const tierRank = ranks.get(mod.id) ?? 1;
    const rawWeight = rawWeights.get(mod);
    const { weight: baseWeight, confidence } = rawWeight !== undefined
      ? { weight: rawWeight, confidence: 'ggg_exact' as const }
      : pool === 'bloodforged'
      ? { weight: 1000, confidence: 'bloodforged_uniform' as const }
      : resolveCalibratedWeight(mod, tierRank, ctx, recombBaseCategory);
    let effectiveWeight = baseWeight;
    if (catTags && catMult > 1 && (mod.tags ?? []).some((t) => catTags.has(t))) {
      effectiveWeight = Math.round(baseWeight * catMult);
    }
    if (effectiveWeight <= 0) continue;

    candidates.push({
      mod,
      side: mod.t,
      tierRank,
      baseWeight,
      effectiveWeight,
      confidence,
    });
  }

  return buildPoolReport(pool, candidates);
}

type RawCandidate = Omit<CandidateTierProbability, 'probability' | 'subProbability'>;

/** Rebuild groups and all conditional probabilities from the surviving tiers. */
export function buildPoolReport(pool: ItemModPoolId, candidates: RawCandidate[]): PoolProbabilityReport {
  const totalWeight = candidates.reduce((acc, c) => acc + c.effectiveWeight, 0);
  const prefixWeight = candidates.filter((c) => c.side === 'P').reduce((acc, c) => acc + c.effectiveWeight, 0);
  const suffixWeight = candidates.filter((c) => c.side === 'S').reduce((acc, c) => acc + c.effectiveWeight, 0);

  const buildSideGroups = (side: 'P' | 'S'): MotherAffixGroup[] => {
    const byGroup = new Map<string, RawCandidate[]>();
    for (const c of candidates) {
      if (c.side !== side) continue;
      const list = byGroup.get(c.mod.g) ?? [];
      list.push(c);
      byGroup.set(c.mod.g, list);
    }

    const groups: MotherAffixGroup[] = [];
    for (const [groupName, list] of byGroup.entries()) {
      list.sort((a, b) => a.tierRank - b.tierRank || b.mod.lv - a.mod.lv);
      const famWeight = list.reduce((acc, c) => acc + c.effectiveWeight, 0);
      const famProb = totalWeight > 0 ? famWeight / totalWeight : 0;
      const tiers: CandidateTierProbability[] = list.map((c) => ({
        mod: c.mod,
        side,
        tierRank: c.tierRank,
        baseWeight: c.baseWeight,
        effectiveWeight: c.effectiveWeight,
        probability: totalWeight > 0 ? c.effectiveWeight / totalWeight : 0,
        subProbability: famWeight > 0 ? c.effectiveWeight / famWeight : 0,
        confidence: c.confidence,
      }));
      groups.push({
        group: groupName,
        side,
        totalWeight: famWeight,
        motherProbability: famProb,
        confidence: list[0]?.confidence ?? 'unverified_1_0',
        tiers,
      });
    }
    groups.sort((a, b) => b.totalWeight - a.totalWeight || a.group.localeCompare(b.group));
    return groups;
  };

  return {
    pool,
    totalWeight,
    prefixWeight,
    suffixWeight,
    prefixProbability: totalWeight > 0 ? prefixWeight / totalWeight : 0,
    suffixProbability: totalWeight > 0 ? suffixWeight / totalWeight : 0,
    prefixGroups: buildSideGroups('P'),
    suffixGroups: buildSideGroups('S'),
  };
}

/** Picks a single weighted candidate tier from a `PoolProbabilityReport`. */
export function sampleFromPoolReport(
  report: PoolProbabilityReport,
  rng: CraftRng,
): CandidateTierProbability | null {
  if (report.totalWeight <= 0) return null;
  const allTiers: CandidateTierProbability[] = [];
  for (const g of report.prefixGroups) allTiers.push(...g.tiers);
  for (const g of report.suffixGroups) allTiers.push(...g.tiers);
  if (allTiers.length === 0) return null;

  let target = rng() * report.totalWeight;
  for (const cand of allTiers) {
    target -= cand.effectiveWeight;
    if (target <= 0) return cand;
  }
  return allTiers[allTiers.length - 1] ?? null;
}

/**
 * Samples up to `count` (default 3) distinct-family options without family replacement
 * for Well of Souls Abyssal Desecration Reveal.
 */
export function sampleDistinctRevealChoices(
  report: PoolProbabilityReport,
  rng: CraftRng,
  count = 3,
): CandidateTierProbability[] {
  const poolTiers: CandidateTierProbability[] = [];
  for (const g of report.prefixGroups) poolTiers.push(...g.tiers);
  for (const g of report.suffixGroups) poolTiers.push(...g.tiers);

  const chosen: CandidateTierProbability[] = [];
  const usedGroups = new Set<string>();

  for (let i = 0; i < count; i += 1) {
    const remaining = poolTiers.filter((t) => !usedGroups.has(t.mod.g));
    const remWeight = remaining.reduce((acc, t) => acc + t.effectiveWeight, 0);
    if (remWeight <= 0 || remaining.length === 0) break;

    let r = rng() * remWeight;
    let picked = remaining[remaining.length - 1]!;
    for (const t of remaining) {
      r -= t.effectiveWeight;
      if (r <= 0) {
        picked = t;
        break;
      }
    }
    chosen.push(picked);
    usedGroups.add(picked.mod.g);
  }
  return chosen;
}
