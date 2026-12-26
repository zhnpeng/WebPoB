import {
  isCraftedModLine,
  isDesecratedModLine,
  isFracturedModLine,
  isShieldItemType,
  stripItemModTags,
  type EquipmentSlotId,
  type Item,
  type ItemModLine,
} from '@webpob/core';
import { canonicalizePoe2Catalyst, formatItemToPobText } from '@webpob/codec';
import {
  evaluateModSpawnTag,
  getBaseItemStats,
  getUniquesForGame,
  instantiateUniqueItem,
  type CompactUniqueEntry,
  getBaseNameByTypeId,
  modBelongsToPool,
  getEssencesForGame,
  getItemModsForGame,
  getCraftMetaForGame,
  listBaseItemsForGame,
  lookupBaseNameZh,
  lookupBaseNameZhTw,
  resolvePoe2RuneNameToEn,
  type CompactItemModEntry,
} from '@webpob/data';
import { localizeStatLine, normalizeStatLineToEn, toTraditionalZh } from '@webpob/i18n';
import {
  buildBaseTierRankMap,
  parseBaseImplicitLines,
  parseImplicitAffixBonuses,
  resolveDesecrationTargetGroup,
  resolveEssenceModIdForItem,
  resolvePrimaryModPool,
} from './poolResolver.js';
import { applyRollsToTemplateLines, instantiateRolledMod, makeAffixUid, stripPoe2Markup } from './rolls.js';
import { cultivatedModifiers, cultivationSlots, isCultivatedLine, resolveUniqueVariant, uniqueVariantOptions } from './poe2/cultivation.js';
import { convertsSockets, effectiveUniqueMod, hasUniqueRange, inferRolls, MAX_SOCKETS, normalizeCraftSockets, standardSocketMax, statShape, uniqueMods } from './poe2/uniqueCraft.js';
import { hasCatalystAllowMod } from './operations.js';
import type { CraftDataContext, CraftedAffixInstance, CraftingItemState, UniqueModProvenance } from './types.js';

/** Optional bridge metadata keeps compound rolls and pending crafting state lossless.
 * Core consumers continue using the ordinary Item lines and corruption flag. */
export type CraftedCoreItem = Item & {
  sanctified?: boolean;
  catalystId?: string;
  corruptedImplicits?: string[];
  craftState?: CraftingItemState;
};

// Core editors can spread an equipped Item, retaining an obsolete simulator snapshot.
function matchesCraftSnapshot(item: CraftedCoreItem, original: CraftedCoreItem): boolean {
  const keys = [
    'rarity', 'name', 'baseName', 'baseTypeId', 'itemLevel', 'quality', 'catalyst', 'catalystId', 'catalystQuality',
    'corrupted', 'doubleCorrupted', 'sanctified', 'sockets', 'socketCount', 'jewelSocketCount', 'filledSocketCount',
    'runes', 'implicits', 'explicits', 'modLines', 'corruptedImplicits', 'variant', 'selectedVariant', 'variantAlts',
    'league', 'spiritBase', 'charmSlots', 'grantedSkills', 'levelReq', 'baseNameZh', 'baseNameZhTw', 'nameZh', 'nameZhTw',
  ] as const;
  return keys.every(key => JSON.stringify(item[key]) === JSON.stringify(original[key]));
}

/** Builds a `CraftDataContext` from `@webpob/data` registries. */
export function buildCraftDataContext(): CraftDataContext | null {
  const meta = getCraftMetaForGame('poe2');
  const mods = getItemModsForGame('poe2');
  const essences = getEssencesForGame('poe2');
  if (!meta || mods.length === 0) return null;

  const basesMap: CraftDataContext['bases'] = {};
  for (const { name, entry } of listBaseItemsForGame('poe2')) {
    basesMap[name] = entry;
  }
  if (meta.extraBases) {
    for (const [name, compact] of Object.entries(meta.extraBases)) {
      if (basesMap[name]) continue;
      const [level, str, dex, int] = compact.rq ?? [0, 0, 0, 0];
      basesMap[name] = {
        itemClass: compact.c,
        itemType: compact.c,
        ...(compact.st ? { subType: compact.st } : {}),
        tags: compact.tg,
        craftTags: compact.tg,
        ...(compact.rq ? { req: { level, str, dex, int } } : {}),
        ...(compact.sk !== undefined ? { socketLimit: compact.sk } : {}),
        ...(compact.i ? { implicit: compact.i } : {}),
      };
    }
  }

  const frozenMods = Object.freeze(mods.slice()) as CompactItemModEntry[];
  return {
    bases: basesMap,
    mods: frozenMods,
    modById: new Map(frozenMods.map((m) => [m.id, m])),
    essences,
    essenceById: new Map(essences.map((e) => [e.id, e])),
    meta,
  };
}

export function inferSlotTypeFromItemClass(
  itemClass: string,
  baseName?: string,
): EquipmentSlotId | 'Any' {
  if (isShieldItemType(itemClass)) return 'Weapon 2';
  switch (itemClass) {
    case 'Helmet':
      return 'Helmet';
    case 'Body Armour':
      return 'Body Armour';
    case 'Gloves':
      return 'Gloves';
    case 'Boots':
      return 'Boots';
    case 'Amulet':
      return 'Amulet';
    case 'Ring':
      return 'Ring 1';
    case 'Belt':
      return 'Belt';
    case 'Focus':
    case 'Quiver':
      return 'Weapon 2';
    case 'Life Flask':
      return 'Flask 1';
    case 'Mana Flask':
      return 'Flask 2';
    case 'Flask':
      return baseName && /mana/i.test(baseName) ? 'Flask 2' : 'Flask 1';
    case 'Charm':
      return 'Charm 1';
    case 'Jewel':
    case 'Transcendent Limb':
    case "Prospero's Coin":
      return 'Any';
    case 'Trap':
    case 'Quarterstaff':
    case 'Warstaff':
    case 'One Hand Sword':
    case 'Two Hand Sword':
    case 'One Hand Axe':
    case 'Two Hand Axe':
    case 'Dagger':
    case 'Claw':
    case 'Flail':
    case 'Talisman':
    default:
      return 'Weapon 1';
  }
}

/** Creates a fresh Normal (or specified rarity) `CraftingItemState` from an official PoE 2 base name. */
export function createBlankCraftingItem(
  baseName: string,
  ctx: CraftDataContext,
  opts?: {
    itemLevel?: number;
    rarity?: CraftingItemState['rarity'];
    slotType?: EquipmentSlotId | 'Any';
    quality?: number;
  },
): CraftingItemState {
  const base = ctx.bases[baseName];
  const itemClass = base?.itemClass ?? base?.itemType ?? 'Body Armour';
  const implicits = parseBaseImplicitLines(base?.implicit);
  const { prefixBonus, suffixBonus } = parseImplicitAffixBonuses(implicits);
  const reqLevel = base?.req?.level ?? 1;
  const defaultIlvl = Math.max(opts?.itemLevel ?? 82, reqLevel);
  const socketLimit = standardSocketMax(baseName, itemClass, base, implicits);
  const tags = new Set(base?.tags ?? base?.craftTags ?? []);
  const subType = base?.subType ?? (
    tags.has('str_dex_int_armour') ? 'Armour/Evasion/Energy Shield'
    : tags.has('str_int_shield') || tags.has('str_int_armour') ? 'Armour/Energy Shield'
    : tags.has('str_dex_shield') || tags.has('str_dex_armour') ? 'Armour/Evasion'
    : tags.has('dex_int_armour') ? 'Evasion/Energy Shield'
    : tags.has('dex_shield') || tags.has('dex_armour') ? 'Evasion'
    : tags.has('str_shield') || tags.has('str_armour') ? 'Armour'
    : tags.has('int_armour') ? 'Energy Shield'
    : undefined
  );

  return {
    id: `craft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: `Crafted ${baseName}`,
    baseName,
    itemClass,
    ...(subType ? { subType } : {}),
    slotType: opts?.slotType ?? inferSlotTypeFromItemClass(itemClass, baseName),
    itemLevel: Math.min(100, Math.max(1, defaultIlvl)),
    rarity: opts?.rarity ?? 'NORMAL',
    quality: opts?.quality ?? 0,
    catalystQuality: 0,
    socketLimit,
    baseSocketMax: socketLimit,
    socketCount: 0,
    jewelSocketLimit: base?.jewelSocketLimit ?? 0,
    jewelSocketCount: base?.jewelSocketLimit ?? 0,
    ...(base?.baseTypeId ? { baseTypeId: base.baseTypeId } : {}),
    runes: [],
    implicits,
    prefixes: [],
    suffixes: [],
    prefixLimitBonus: prefixBonus,
    suffixLimitBonus: suffixBonus,
    craftedLimitBonus: 0,
  };
}

const TEMPLATE_RANGE_RE = /([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;

interface TemplateRangeSpec {
  sign: string;
  lo: number;
  hi: number;
  decimals: number;
}

function decimalsOfNumStr(numStr: string): number {
  const dot = numStr.indexOf('.');
  return dot === -1 ? 0 : numStr.length - dot - 1;
}

function formatRollForVerification(val: number, sign: string, decimals: number): string {
  const formatted = decimals <= 0 ? String(Math.round(val)) : val.toFixed(decimals).replace(/\.?0+$/, '');
  if (sign === '+') return val >= 0 ? `+${formatted}` : formatted;
  if (sign === '-') return val >= 0 ? `-${formatted}` : formatted;
  return formatted;
}

function buildTemplateRegex(
  templateLine: string,
  catalystMult = 1,
): { re: RegExp; bounds: TemplateRangeSpec[] } {
  const cleaned = stripPoe2Markup(templateLine);
  const bounds: TemplateRangeSpec[] = [];
  const sentinelized = cleaned.replace(
    TEMPLATE_RANGE_RE,
    (_m, sign: string, a: string, b: string) => {
      const idx = bounds.length;
      const numA = Number(a);
      const numB = Number(b);
      bounds.push({
        sign,
        lo: Math.min(numA, numB),
        hi: Math.max(numA, numB),
        decimals: Math.max(decimalsOfNumStr(a), decimalsOfNumStr(b)),
      });
      const alpha = String.fromCharCode(65 + (idx % 26)) + String.fromCharCode(65 + Math.floor(idx / 26));
      return `__RNG${alpha}__`;
    },
  );
  const prepared = catalystMult !== 1
    ? scaleStatLineByCatalyst(sentinelized, catalystMult)
    : sentinelized;
  const escaped = prepared
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/__RNG[A-Z]{2}__/g, '([+-]?\\d+(?:\\.\\d+)?)');
  return { re: new RegExp(`^${escaped}$`, 'i'), bounds };
}

/** The Alloy grants increased magnitude, additive with Catalyst Quality.
 * Only explicit resistance stats benefit. The Alloy itself never does. */
export function explicitResistanceMagnitude(lines: readonly string[]) {
  return lines.reduce((total, line) => total + Number(line.match(/(\d+)% increased Explicit Resistance Modifier magnitudes/i)?.[1] ?? 0), 0);
}

export function resistanceScaleBonus(tags: readonly string[], line: string, magnitude: number) {
  if (!magnitude || /Explicit Resistance Modifier magnitudes/i.test(line)) return 0;
  return tags.some(tag => /(?:^|_)resistance$/.test(tag)) || /% to (?:[\w ]+ )?Resistances?\b/i.test(stripPoe2Markup(line))
    ? magnitude / 100 : 0;
}

function scaleStatLineByCatalyst(line: string, mult: number): string {
  if (mult === 1) return line;
  return line.replace(
    /([+-]?)(\d+(?:\.\d+)?)/g,
    (full, sign: string, numStr: string, offset: number, src: string) => {
      const before = src.slice(Math.max(0, offset - 20), offset);
      const after = src.slice(offset + full.length, offset + full.length + 14);
      if (
        /\b(?:per|every|up to|for|within|over|last|past|at least|at most|maximum of)\s+$/i.test(before) ||
        /^\s*(?:seconds?|metres?|meters?|stacks?|times?|enemies|allies)\b/i.test(after)
      ) {
        return full;
      }
      const dec = numStr.includes('.') ? numStr.length - numStr.indexOf('.') - 1 : 0;
      const factor = Math.pow(10, dec);
      const raw = Number(numStr) * (sign === '-' ? -1 : 1);
      const scaled = Math.trunc(raw * mult * factor + Math.sign(raw) * 1e-9) / factor;
      const absStr = dec > 0 ? Math.abs(scaled).toFixed(dec).replace(/\.?0+$/, '') : String(Math.abs(scaled));
      if (scaled < 0) return `-${absStr}`;
      return sign === '+' && scaled > 0 ? `+${absStr}` : absStr;
    },
  );
}

function resolveCatalystMatchTags(
  state: Pick<CraftingItemState, 'rarity' | 'catalystId' | 'catalystTag' | 'catalystQuality' | 'itemClass'> &
    Partial<Pick<CraftingItemState, 'implicits' | 'uniqueImplicits' | 'uniqueExplicits' | 'prefixes' | 'suffixes'>>,
  ctx?: CraftDataContext,
): { matchTags: readonly string[]; mult: number } {
  if (!state.catalystQuality || state.catalystQuality <= 0) return { matchTags: [], mult: 1 };
  const isJewel = state.itemClass === 'Jewel';
  const isJewellery = state.itemClass === 'Amulet' || state.itemClass === 'Ring' || hasCatalystAllowMod(state);
  if (state.rarity !== 'UNIQUE' && !isJewel && !isJewellery) return { matchTags: [], mult: 1 };
  const metaCats = ctx?.meta.catalysts ?? getCraftMetaForGame('poe2')?.catalysts ?? [];
  if (state.catalystId) {
    const cat = metaCats.find((c) => c.id === state.catalystId && (c.targetCategory === 'jewel') === isJewel);
    if (!cat) return { matchTags: [], mult: 1 };
    return {
      matchTags: cat.matchTags,
      mult: cat.matchTags.length > 0 ? 1 + state.catalystQuality / 100 : 1,
    };
  }
  if (!state.catalystTag || /^refined\b/i.test(state.catalystTag.trim())) {
    return { matchTags: [], mult: 1 };
  }
  const cat = metaCats.find(
    (c) =>
      (c.targetCategory === 'jewel') === isJewel &&
      c.qualityTag.toLowerCase() === state.catalystTag!.toLowerCase(),
  );
  const matchTags = cat?.matchTags ?? [state.catalystTag];
  return {
    matchTags,
    mult: matchTags.length > 0 ? 1 + state.catalystQuality / 100 : 1,
  };
}

function unscaleBoundForwardVerified(
  observedToken: string,
  bound: TemplateRangeSpec,
  mult: number,
): number | null {
  const observedNum = Number(observedToken);
  if (!Number.isFinite(observedNum)) return null;
  const negDisplay = bound.sign === '-' && bound.lo >= 0;
  const targetVal = negDisplay ? -observedNum : observedNum;
  if (mult === 1) {
    return targetVal >= bound.lo - 1e-6 && targetVal <= bound.hi + 1e-6 ? targetVal : null;
  }
  const scaledLo = Math.min(bound.lo * mult, bound.hi * mult) - 2;
  const scaledHi = Math.max(bound.lo * mult, bound.hi * mult) + 2;
  if (targetVal < scaledLo || targetVal > scaledHi) return null;
  const factor = Math.pow(10, bound.decimals);
  const loSteps = Math.round(bound.lo * factor);
  const hiSteps = Math.round(bound.hi * factor);
  const estSteps = Math.round((targetVal / mult) * factor);
  const seen = new Set<number>();
  const tryCandidate = (raw: number): boolean => {
    if (raw < bound.lo - 1e-9 || raw > bound.hi + 1e-9) return false;
    const formatted = formatRollForVerification(raw, bound.sign, bound.decimals);
    const forward = scaleStatLineByCatalyst(formatted, mult);
    return forward === observedToken || Math.abs(Number(forward) - observedNum) < 1e-9;
  };
  // Search precision ticks around the inverse first, preferring the closest valid tick
  const candidates: number[] = [];
  const startStep = Math.max(loSteps, estSteps - 4);
  const endStep = Math.min(hiSteps, estSteps + 4);
  for (let k = startStep; k <= endStep; k++) {
    if (!seen.has(k)) {
      seen.add(k);
      candidates.push(k / factor);
    }
  }
  // When a decimal range rolls an exact integer (e.g. 3 in (2.1-3)), trailing zeros strip to
  // 0 decimals before scaling, so check nearby integer values inside [lo, hi] as well.
  if (bound.decimals > 0) {
    const approxMin = Math.floor(Math.min(targetVal / mult, (targetVal - 1) / mult)) - 1;
    const approxMax = Math.ceil(Math.max(targetVal / mult, (targetVal + 1) / mult)) + 1;
    const intLo = Math.max(Math.ceil(bound.lo - 1e-9), approxMin);
    const intHi = Math.min(Math.floor(bound.hi + 1e-9), approxMax);
    for (let iv = intLo; iv <= intHi; iv++) {
      const k = Math.round(iv * factor);
      if (k >= loSteps && k <= hiSteps && !seen.has(k)) {
        seen.add(k);
        candidates.push(iv);
      }
    }
  }
  const observedIsInt = !observedToken.includes('.');
  candidates.sort((a, b) => {
    if (observedIsInt && Number.isInteger(a) !== Number.isInteger(b)) {
      return Number.isInteger(a) ? -1 : 1;
    }
    return Math.abs(a - targetVal / mult) - Math.abs(b - targetVal / mult);
  });
  for (const raw of candidates) {
    if (tryCandidate(raw)) return raw;
  }
  return null;
}

function matchTemplateLine(
  cleanEnLine: string,
  templateLine: string,
  catalystMult = 1,
): { rolls: number[]; inBounds: boolean } | null {
  const { re, bounds } = buildTemplateRegex(templateLine, catalystMult);
  const m = cleanEnLine.match(re);
  if (!m) return null;
  if (bounds.length === 0) return { rolls: [], inBounds: true };
  const tokens = m.slice(1);
  if (catalystMult !== 1) {
    const recovered: number[] = [];
    for (let idx = 0; idx < bounds.length; idx++) {
      const raw = unscaleBoundForwardVerified(tokens[idx]!, bounds[idx]!, catalystMult);
      if (raw === null) return null;
      recovered.push(raw);
    }
    const rendered = applyRollsToTemplateLines([templateLine], recovered)[0] ?? '';
    const forwardLine = scaleStatLineByCatalyst(rendered, catalystMult);
    if (forwardLine.toLowerCase() !== cleanEnLine.toLowerCase()) return null;
    return { rolls: recovered, inBounds: true };
  }
  const rolls = tokens.map((tok, idx) => {
    const num = Number(tok);
    const b = bounds[idx]!;
    return b.sign === '-' && b.lo >= 0 ? -num : num;
  });
  const inBounds = rolls.every((val, idx) => {
    const b = bounds[idx]!;
    return val >= b.lo - 1e-6 && val <= b.hi + 1e-6;
  });
  return { rolls, inBounds };
}

function matchSingleLineToMod(
  cleanEnLine: string,
  candidates: readonly CompactItemModEntry[],
  catalystScale: { matchTags: readonly string[]; mult: number },
  magnitude: number,
): { mod: CompactItemModEntry; rolls: number[] } | null {
  let fallbackShapeMatch: { mod: CompactItemModEntry; rolls: number[] } | null = null;
  if (catalystScale.mult !== 1 || magnitude > 0) {
    for (const mod of candidates) {
      if (mod.s.length !== 1) continue;
      const scale = (mod.tags?.some(tag => catalystScale.matchTags.includes(tag)) ? catalystScale.mult : 1)
        + resistanceScaleBonus(mod.tags ?? [], mod.s[0]!, magnitude);
      if (scale === 1) continue;
      const hit = matchTemplateLine(cleanEnLine, mod.s[0]!, scale);
      if (hit?.inBounds) return { mod, rolls: hit.rolls };
    }
  }
  for (const mod of candidates) {
    if (mod.s.length !== 1) continue;
    const hit = matchTemplateLine(cleanEnLine, mod.s[0]!, 1);
    if (!hit) continue;
    if (hit.inBounds) {
      return { mod, rolls: hit.rolls };
    }
    fallbackShapeMatch ??= { mod, rolls: hit.rolls };
  }
  return fallbackShapeMatch;
}

/**
 * Converts an existing `@webpob/core` `Item` (from an equipped build slot or `parseItemText`)
 * into a live `CraftingItemState` so users can continue crafting their actual character gear.
 */
export function importCoreItemToCrafting(
  item: Item,
  ctx: CraftDataContext,
  catalogEntry?: CompactUniqueEntry,
  variantId?: string,
): CraftingItemState {
  const matches = item.rarity === 'UNIQUE' && !catalogEntry ? (ctx.uniques ?? getUniquesForGame('poe2')).filter(u => u.en === item.name) : [];
  const parent = catalogEntry ?? matches.find(u => u.b === item.baseName) ?? matches[0];
  const selection = parent && uniqueVariantOptions(parent, item);
  const activeId = variantId ?? selection?.currentVariantId;
  const entry = parent && resolveUniqueVariant(parent, activeId);
  const extended = item as CraftedCoreItem;
  const saved = extended.craftState;
  // Older partial snapshots cannot establish that the live fields still match.
  const original = saved?.baseName && Array.isArray(saved.runes) ? exportCraftingItemToCore(saved) : undefined;
  const changedBase = original && original.baseName !== item.baseName && original.baseTypeId === item.baseTypeId;
  const baseTypeId = changedBase ? ctx.bases[item.baseName]?.baseTypeId
    : item.baseTypeId ?? getBaseItemStats(item.baseName, 0, 'poe2', item)?.baseTypeId;
  const variant = getBaseNameByTypeId('poe2', baseTypeId);
  const key = variant && ctx.bases[variant] ? variant : item.baseName;
  const baseName = item.rarity === 'UNIQUE' || ctx.bases[key] ? key : Object.keys(ctx.bases)[0] ?? key;
  let blank = createBlankCraftingItem(baseName, ctx, {
    itemLevel: item.itemLevel ?? Math.max(82, item.levelReq ?? 1),
    rarity: item.rarity,
    slotType: item.slotType,
    quality: item.quality ?? 0,
  });

  if (saved && original && matchesCraftSnapshot(extended, original)) {
    return { ...original.craftState!, id: blank.id, slotType: item.slotType };
  }

  blank.name = item.name || blank.name;
  if (item.rarity === 'UNIQUE') {
    if (!ctx.bases[baseName]) {
      // Some catalog-only bases lack a separate crafting record.
      const slot = entry?.s ?? item.slotType;
      blank.itemClass = slot.startsWith('Ring') ? 'Ring' : slot.startsWith('Charm') ? 'Charm'
        : slot.startsWith('Flask') ? (/Mana/i.test(baseName) ? 'Mana Flask' : 'Life Flask')
        : slot.startsWith('Weapon') ? item.weaponStats?.weaponType ?? (/Wand/i.test(baseName) ? 'Wand' : 'Sceptre')
        : slot;
      blank.socketLimit = blank.baseSocketMax = standardSocketMax(baseName, blank.itemClass);
    }
    blank.variantId = activeId;
    blank.uniqueName = item.name;
    blank.uniqueNameZh = item.nameZh ?? entry?.zh;
    blank.uniqueNameZhTw = item.nameZhTw ?? entry?.zhTw;
    const { variant, selectedVariant, variantAlts, league, spiritBase, charmSlots, grantedSkills, levelReq, baseNameZh, baseNameZhTw } = item;
    const historical = parent?.legacyVersions?.some(v => v.id === activeId);
    const variants = parent?.variants ?? [];
    const curated = variants.find(v => v.id === activeId);
    // Other Uniques can have independent live selections pending an editor refresh.
    const activeNumber = curated?.cultivated ? curated.variant ?? variants.indexOf(curated) + 1 : undefined;
    blank.uniqueProperties = { variant: historical ? undefined : activeNumber ?? variant,
      selectedVariant: historical ? undefined : activeNumber ?? selectedVariant,
      variantAlts, league, spiritBase, charmSlots, grantedSkills, levelReq,
      baseNameZh: baseNameZh ?? entry?.bz, baseNameZhTw: baseNameZhTw ?? entry?.bzTw };
    const inherent = entry?.sk?.match(/S/g)?.length ?? 0;
    if (inherent) blank.socketLimit = blank.baseSocketMax = Math.min(MAX_SOCKETS, inherent);
  }
  const allSocketLines = [
    ...(item.implicits.length ? item.implicits : item.rarity === 'UNIQUE' && entry?.i?.length ? entry.i : blank.implicits),
    ...(item.explicits.length ? item.explicits : item.rarity === 'UNIQUE' && entry?.e?.length ? entry.e : []),
  ];
  const modSocketLimit = standardSocketMax(baseName, blank.itemClass, ctx.bases[baseName], allSocketLines);
  blank.socketLimit = blank.baseSocketMax = Math.min(
    MAX_SOCKETS,
    Math.max(blank.baseSocketMax ?? blank.socketLimit, modSocketLimit),
  );
  if (baseTypeId) blank.baseTypeId = baseTypeId;
  // Editors can update just the layout or just the counters. Prefer the changed representation.
  const layoutChanged = original && original.sockets !== item.sockets;
  const sockets = item.sockets ?? (!original && item.socketCount === undefined ? entry?.sk : undefined);
  const jewels = sockets?.match(/J/gi)?.length ?? 0;
  const runeCount = sockets?.match(/S/gi)?.length ?? 0;
  blank.runes = item.runes?.map(name => resolvePoe2RuneNameToEn(name)) ?? [];
  const converting = blank.runes.some(convertsSockets);
  if (item.jewelSocketCount !== undefined || sockets || item.socketCount !== undefined || layoutChanged) {
    blank.jewelSocketCount = Math.min(MAX_SOCKETS, layoutChanged ? jewels : item.jewelSocketCount ?? jewels);
    blank.jewelSocketLimit = converting
      ? Math.max(blank.jewelSocketLimit ?? 0, blank.jewelSocketCount - 1)
      : blank.jewelSocketCount;
  }
  const augments = layoutChanged || (!original && jewels) ? runeCount : item.socketCount ?? runeCount;
  blank.socketCount = Math.max(converting ? 0 : blank.runes.length, augments);
  blank.doubleCorrupted = item.doubleCorrupted;
  blank.corrupted = item.corrupted || item.doubleCorrupted;
  blank = normalizeCraftSockets(blank);
  blank.corruptedBonusSockets = blank.corrupted
    ? Math.max(0, Math.min(item.doubleCorrupted ? 2 : 1, blank.socketCount - blank.socketLimit)) : 0;
  if (item.catalyst && item.catalystQuality !== undefined) {
    const lower = item.catalyst.toLowerCase().replace(/\s+modifiers$/i, '').trim();
    const canonLower = canonicalizePoe2Catalyst(item.catalyst).toLowerCase().trim();
    const tradLower = toTraditionalZh(lower);
    const isJewel = blank.itemClass === 'Jewel';
    const isJewellery = blank.itemClass === 'Amulet' || blank.itemClass === 'Ring';
    const isRefinedName = /^refined\b/.test(lower);
    const matchesExactCatalystAlias = (c: CraftDataContext['meta']['catalysts'][number]): boolean => {
      const enLower = c.en.toLowerCase().trim();
      const stem = enLower.replace(/\s+catalyst$/i, '').trim();
      const plainStem = stem.replace(/'s\b/g, '').trim();
      const canonicalTag = canonicalizePoe2Catalyst(c.qualityTag).toLowerCase().trim();
      const aliases = new Set<string>([
        c.id.toLowerCase(),
        c.qualityTag.toLowerCase(),
        canonicalTag,
        enLower,
        stem,
        plainStem,
      ]);
      if (isJewel) {
        const bare = stem.replace(/^refined\s+/i, '').trim();
        aliases.add(bare);
        aliases.add(bare.replace(/'s\b/g, '').trim());
        aliases.add(`${bare} catalyst`);
      }
      if (c.zh) {
        const zhLower = c.zh.toLowerCase().trim();
        aliases.add(zhLower);
        aliases.add(toTraditionalZh(zhLower));
      }
      if (c.zhTw) {
        const twLower = c.zhTw.toLowerCase().trim();
        aliases.add(twLower);
        aliases.add(toTraditionalZh(twLower));
      }
      return aliases.has(lower) || aliases.has(canonLower) || aliases.has(tradLower);
    };
    const allowsCatalyst =
      isJewellery ||
      [...blank.implicits, ...(item.implicits ?? []), ...(item.explicits ?? [])].some((line) =>
        /Catalysts can be applied/i.test(line),
      );
    const eligible = (blank.rarity === 'UNIQUE' || isJewel || allowsCatalyst) && (!isRefinedName || isJewel);
    const matchedCat = eligible && ctx.meta.catalysts.find(
      c => (c.targetCategory === 'jewel') === isJewel && matchesExactCatalystAlias(c),
    );
    if (matchedCat) {
      blank.catalystId = matchedCat.id;
      blank.catalystTag = matchedCat.qualityTag;
      blank.catalystQuality = item.catalystQuality;
    }
  }
  if (extended.sanctified) blank.sanctified = true;
  const enchants: string[] = [];
  const native: string[] = [];
  const explicitEntries: Array<{ raw: string; meta?: ItemModLine }> = [];
  const structured = item.modLines?.slice() ?? [];
  for (const [isExplicitBucket, lines] of [[false, item.implicits], [true, item.explicits]] as const) {
    for (const raw of lines) {
      const line = stripItemModTags(raw);
      let index = structured.findIndex(
        (m) => stripItemModTags(m.line) === line && (m.bucket === 'explicit') === isExplicitBucket,
      );
      if (index < 0) index = structured.findIndex((m) => stripItemModTags(m.line) === line);
      const meta = index >= 0 ? structured.splice(index, 1)[0] : undefined;
      if (blank.runes.length && (/\{rune\}/i.test(raw) || meta?.bucket === 'rune')) continue;
      const allocation = line.match(/^Allocates\s+(.+)$/i);
      if (allocation && (!isExplicitBucket || meta?.bucket === 'enchant')) {
        const en = allocation[1]!.trim();
        blank.anoint = { passiveId: en, en, zh: en, zhTw: en };
      } else if (/\{enchant\}/i.test(raw) || meta?.bucket === 'enchant') enchants.push(line);
      else if (isExplicitBucket) explicitEntries.push({ raw, meta });
      else native.push(raw);
    }
  }
  const explicit = explicitEntries.map((entry) => entry.raw);
  if (item.implicits.length || saved) {
    blank.implicits = native.map(stripItemModTags);
    const bonuses = parseImplicitAffixBonuses(blank.implicits);
    blank.prefixLimitBonus = bonuses.prefixBonus;
    blank.suffixLimitBonus = bonuses.suffixBonus;
  }
  const corrupted =
    enchants.length > 0 || extended.craftState || !item.corrupted || item.modLines?.length
      ? enchants
      : (extended.corruptedImplicits ?? []).filter(c =>
          item.implicits.some(imp => stripItemModTags(imp) === stripItemModTags(c)),
        );
  if (corrupted.length) {
    blank.corruptedImplicits = corrupted.map(stripItemModTags);
    blank.corruptedImplicitGroups = blank.corruptedImplicits.map(line =>
      ctx.mods.find(m => m.p === 'corrupted' && m.s.some(s => statShape(s) === statShape(line)))?.g ?? statShape(line));
  }
  if (item.rarity === 'UNIQUE') {
    const catalyst = resolveCatalystMatchTags(blank, ctx);
    blank.uniqueImplicits = uniqueMods(item, entry, 'implicit',
      item.implicits.length || extended.craftState ? native : entry?.i ?? blank.implicits, catalyst);
    blank.uniqueExplicits = uniqueMods(item, entry, 'explicit',
      item.explicits.length || extended.craftState ? explicit : entry?.e ?? [], catalyst);
    if (blank.uniqueExplicits.some(isCultivatedLine)) {
      const choices = cultivatedModifiers(entry, ctx.mods);
      for (const slot of cultivationSlots(entry, blank.uniqueExplicits, choices)) {
        if (!slot.mod) continue;
        for (let j = 0; j < slot.length; j++) {
          const row = blank.uniqueExplicits[slot.index + j]!;
          row.cultivatedModId = slot.mod.id;
          row.baselineIndex = slot.baselineIndex;
          // Rolled-only clipboard imports lack the original range. Reconstruct
          // it after disambiguating the modifier, keeping independent endpoints.
          if (!row.unscalable && !hasUniqueRange(row.template)) {
            const template = stripPoe2Markup(slot.mod.s[j]!);
            const ratios = inferRolls(template, row.line);
            if (ratios) {
              row.template = template;
              row.range = ratios[0];
              row.ranges = ratios.length > 1 ? ratios : undefined;
            }
          }
        }
      }
    }
    blank.implicits = blank.uniqueImplicits.map(m => m.line);
    blank.lockedRunes = blank.runes.filter(r => / of Aldur$/i.test(r));
    return blank;
  }

  const baseEntry = ctx.bases[baseName];
  const baseTagList = baseEntry?.tags ?? baseEntry?.craftTags ?? [];
  const pool = resolvePrimaryModPool(blank.itemClass, baseTagList);
  const baseTags = new Set<string>(baseTagList);
  baseTags.add('default');
  if (blank.runes.some((r) => /Thrud's Might/i.test(r))) baseTags.add('destruction');
  if (blank.implicits.some((imp) => /Can roll Ring Modifiers/i.test(imp))) baseTags.add('ring');
  const desGroup = resolveDesecrationTargetGroup(blank.itemClass);
  const desecrationTags = new Set<string>(baseTags);
  if (blank.itemClass === 'One Hand Sword' || blank.itemClass === 'Two Hand Sword') {
    desecrationTags.add('sword');
    desecrationTags.add(blank.itemClass === 'One Hand Sword' ? 'one_hand_weapon' : 'two_hand_weapon');
  }
  if (blank.itemClass === 'TrapTool') desecrationTags.add('trap');
  if (desGroup === 'weapon' || desGroup === 'accessory') {
    desecrationTags.add('amanamu_mod');
    desecrationTags.add('ulaman_mod');
    desecrationTags.add('kurgal_mod');
  }
  if (desGroup === 'accessory') {
    desecrationTags.add('breach_desecration');
  }
  const tierRankMap = buildBaseTierRankMap(pool, baseTags, ctx);
  const essenceEligibleIds = new Set<string>();
  for (const ess of ctx.essences) {
    const modId = resolveEssenceModIdForItem(ess, blank.itemClass, blank.subType, baseTags);
    if (modId) essenceEligibleIds.add(modId);
  }
  const eligibleBaseMods = ctx.mods.filter(
    (m) =>
      essenceEligibleIds.has(m.id) ||
      (m.p === 'desecrated'
        ? evaluateModSpawnTag(m, desecrationTags).canSpawn
        : (modBelongsToPool(m, pool) || m.p === 'alloy' || m.p === 'bloodforged') &&
          evaluateModSpawnTag(m, baseTags).canSpawn),
  );
  const naturalBaseMods = eligibleBaseMods.filter((m) => modBelongsToPool(m, pool) && evaluateModSpawnTag(m, baseTags).canSpawn);
  const essenceAndAlloyMods = eligibleBaseMods.filter((m) => essenceEligibleIds.has(m.id) || m.p === 'alloy');
  const desecratedBaseMods = eligibleBaseMods.filter((m) => m.p === 'desecrated');
  const bloodforgedBaseMods = eligibleBaseMods.filter((m) => m.p === 'bloodforged');
  const orderedNaturalFirst = [
    ...naturalBaseMods,
    ...eligibleBaseMods.filter((m) => !naturalBaseMods.includes(m)),
  ];

  const rawExplicitLines: string[] = [];
  if (item.rawText) {
    const rawLines = item.rawText.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
    const impIdx = rawLines.findIndex((l) => /^Implicits\s*[:：]\s*\d+$/i.test(l));
    if (impIdx >= 0) {
      const impCount = Number(rawLines[impIdx]!.match(/(\d+)$/)?.[1] ?? 0);
      rawExplicitLines.push(...rawLines.slice(impIdx + 1 + impCount));
    } else {
      rawExplicitLines.push(...rawLines);
    }
  }
  const consumeRawExplicitFallback = (cleanEn: string): string | undefined => {
    const targetLower = cleanEn.toLowerCase();
    const idx = rawExplicitLines.findIndex((rawLine) => {
      const stripped = normalizeStatLineToEn(
        stripItemModTags(rawLine).replace(
          /\s*[（(]\s*(?:fractured|crafted|desecrated|mutated|bloodforged|implicit|enchant|rune)\s*[）)]/gi,
          '',
        ),
        'poe2',
      );
      return stripped.toLowerCase() === targetLower;
    });
    if (idx >= 0) return rawExplicitLines.splice(idx, 1)[0];
    const shape = statShape(cleanEn);
    const shapeIdx = rawExplicitLines.findIndex(
      (rawLine) =>
        /\{(?:bloodforged|forgemark:|forgemarkside:|fractured|desecrated|crafted)\b/i.test(rawLine) &&
        statShape(rawLine) === shape,
    );
    return shapeIdx >= 0 ? rawExplicitLines.splice(shapeIdx, 1)[0] : undefined;
  };

  const parsedExplicits = explicitEntries
    .map(({ raw: rawExp, meta }) => {
      const cleanEn = normalizeStatLineToEn(stripItemModTags(rawExp), 'poe2');
      const rawFallback = cleanEn ? consumeRawExplicitFallback(cleanEn) : undefined;
      const isFractured =
        isFracturedModLine(rawExp) ||
        Boolean(meta?.fractured) ||
        (!meta && Boolean(rawFallback && isFracturedModLine(rawFallback)));
      const isCrafted =
        isCraftedModLine(rawExp) ||
        Boolean(meta?.crafted) ||
        (!meta && Boolean(rawFallback && isCraftedModLine(rawFallback)));
      const isDesecrated =
        isDesecratedModLine(rawExp) ||
        Boolean(meta?.desecrated) ||
        (!meta && Boolean(rawFallback && isDesecratedModLine(rawFallback)));
      const isBloodforged =
        /\{bloodforged\}/i.test(rawExp) ||
        Boolean(meta?.bloodforged) ||
        Boolean(rawFallback && /\{bloodforged\}/i.test(rawFallback)) ||
        Boolean(meta?.modTags?.some((t) => /^conquerors_.*_mod$/i.test(t)));
      const markId =
        rawExp.match(/\{forgemark:([^}\s]+)\}/i)?.[1] ??
        meta?.forgemarkId ??
        rawFallback?.match(/\{forgemark:([^}\s]+)\}/i)?.[1];
      const mark = ctx.meta.marks?.find((m) => m.id === markId);
      const markedSide = (
        rawExp.match(/\{forgemarkside:([PS])\}/i)?.[1] ??
        meta?.forgemarkSide ??
        rawFallback?.match(/\{forgemarkside:([PS])\}/i)?.[1]
      )?.toUpperCase() as ItemModLine['forgemarkSide'];
      return { rawExp, cleanEn, isFractured, isCrafted, isDesecrated, isBloodforged, mark, markedSide };
    })
    .filter((entry) => Boolean(entry.cleanEn));

  const importCatScale = resolveCatalystMatchTags(blank, ctx);
  const magnitude = explicitResistanceMagnitude(parsedExplicits.map(entry => entry.cleanEn));
  const consumed = new Set<number>();
  const compoundCandidates = orderedNaturalFirst.filter((m) => m.s.length > 1);
  for (const mod of compoundCandidates) {
    const modMatchesCat =
      importCatScale.mult !== 1 &&
      Boolean(mod.tags?.some((tag) => importCatScale.matchTags.includes(tag)));
    const matchedIndices: number[] = [];
    const matchedRolls: number[] = [];
    let allMatched = true;
    for (const template of mod.s) {
      const scale = (modMatchesCat ? importCatScale.mult : 1) + resistanceScaleBonus(mod.tags ?? [], template, magnitude);
      let bestIdx = -1;
      let bestNums: number[] = [];
      for (let idx = 0; idx < parsedExplicits.length; idx++) {
        if (consumed.has(idx) || matchedIndices.includes(idx)) continue;
        const cleanEn = parsedExplicits[idx]!.cleanEn;
        const hit =
          (scale !== 1 ? matchTemplateLine(cleanEn, template, scale) : null) ??
          matchTemplateLine(cleanEn, template, 1);
        if (!hit || !hit.inBounds) continue;
        bestIdx = idx;
        bestNums = hit.rolls;
        break;
      }
      if (bestIdx === -1) {
        allMatched = false;
        break;
      }
      matchedIndices.push(bestIdx);
      matchedRolls.push(...bestNums);
    }
    if (!allMatched) continue;
    const matchedEntries = matchedIndices.map((idx) => parsedExplicits[idx]!);
    const firstEntry = matchedEntries[0]!;
    if (
      matchedEntries.some(
        (e) =>
          e.isFractured !== firstEntry.isFractured ||
          e.isDesecrated !== firstEntry.isDesecrated ||
          e.isBloodforged !== firstEntry.isBloodforged ||
          e.mark?.id !== firstEntry.mark?.id,
      )
    ) {
      continue;
    }
    for (const idx of matchedIndices) consumed.add(idx);
    const side: 'P' | 'S' = mod.t === 'S' ? 'S' : 'P';
    const isEssenceExclusive = essenceEligibleIds.has(mod.id) && !evaluateModSpawnTag(mod, baseTags).canSpawn;
    const inst = instantiateRolledMod(mod, side, Math.random, {
      tierRank: tierRankMap.get(mod.id),
      isFractured: firstEntry.isFractured,
      isCrafted: matchedEntries.some((e) => e.isCrafted) || isEssenceExclusive || mod.p === 'alloy',
      isDesecrated: firstEntry.isDesecrated || mod.p === 'desecrated',
      explicitRolls: matchedRolls,
    });
    if (modBelongsToPool(mod, pool)) inst.pool = pool;
    if (firstEntry.isBloodforged || mod.p === 'bloodforged') {
      inst.isBloodforged = true;
      inst.pool = 'bloodforged';
    }
    const mark = firstEntry.mark;
    if (mark) inst.forgemark = { markId: mark.id, kind: mark.kind, minLevel: mark.minLevel, bloodforgedFaction: mark.bloodforgedFaction };
    if (side === 'P') blank.prefixes.push(inst);
    else blank.suffixes.push(inst);
  }

  for (let idx = 0; idx < parsedExplicits.length; idx++) {
    if (consumed.has(idx)) continue;
    const { cleanEn, isFractured, isCrafted, isDesecrated, isBloodforged, mark, markedSide } = parsedExplicits[idx]!;
    const preferredPool = isDesecrated
      ? [...desecratedBaseMods, ...orderedNaturalFirst.filter((m) => m.p !== 'desecrated')]
      : isBloodforged
        ? [...bloodforgedBaseMods, ...orderedNaturalFirst.filter((m) => m.p !== 'bloodforged')]
        : isCrafted
          ? [...essenceAndAlloyMods, ...orderedNaturalFirst.filter((m) => !essenceAndAlloyMods.includes(m))]
          : orderedNaturalFirst;

    const matched = matchSingleLineToMod(cleanEn, preferredPool, importCatScale, magnitude);
    if (matched) {
      const side: 'P' | 'S' = matched.mod.t === 'S' ? 'S' : 'P';
      const isEssenceExclusive = essenceEligibleIds.has(matched.mod.id) && !evaluateModSpawnTag(matched.mod, baseTags).canSpawn;
      const inst = instantiateRolledMod(matched.mod, side, Math.random, {
        tierRank: tierRankMap.get(matched.mod.id),
        isFractured,
        isCrafted: isCrafted || isEssenceExclusive || matched.mod.p === 'alloy',
        isDesecrated: isDesecrated || matched.mod.p === 'desecrated',
        explicitRolls: matched.rolls,
      });
      if (modBelongsToPool(matched.mod, pool)) inst.pool = pool;
      if (isBloodforged || matched.mod.p === 'bloodforged') {
        inst.isBloodforged = true;
        inst.pool = 'bloodforged';
      }
      if (mark) inst.forgemark = { markId: mark.id, kind: mark.kind, minLevel: mark.minLevel, bloodforgedFaction: mark.bloodforgedFaction };
      if (side === 'P') blank.prefixes.push(inst);
      else blank.suffixes.push(inst);
    } else {
      // Preserve custom/compound explicit lines faithfully even if unmatched to a single-line mod ID
      const side: 'P' | 'S' = markedSide ?? mark?.sideRestriction ?? (blank.prefixes.length <= blank.suffixes.length ? 'P' : 'S');
      const zh = stripPoe2Markup(localizeStatLine(cleanEn, 'zh-CN', 'poe2'));
      const tw = stripPoe2Markup(localizeStatLine(cleanEn, 'zh-TW', 'poe2'));
      const customInst: CraftedAffixInstance = {
        uid: makeAffixUid('imported'),
        modId: 'ImportedMod',
        pool,
        side,
        group: `Imported_${cleanEn.slice(0, 24)}`,
        level: 1,
        rolls: [],
        enLines: [cleanEn],
        zhLines: [zh],
        zhTwLines: [/[a-zA-Z]{4,}/.test(tw) ? toTraditionalZh(zh) : tw],
        ...(isFractured ? { isFractured: true } : {}),
        ...(isCrafted ? { isCrafted: true } : {}),
        ...(isDesecrated ? { isDesecrated: true } : {}),
        ...(isBloodforged ? { isBloodforged: true } : {}),
        ...(/^(?:Has|Bears) the Mark of the Abyssal Lord$/.test(cleanEn) ? { isMarkOfAbyssalLord: true } : {}),
        ...(mark ? { forgemark: { markId: mark.id, kind: mark.kind, minLevel: mark.minLevel, bloodforgedFaction: mark.bloodforgedFaction } } : {}),
      };
      if (side === 'P') blank.prefixes.push(customInst);
      else blank.suffixes.push(customInst);
    }
  }

  const locked = blank.runes.filter((r) => /(Passion|Breath|Ire|Betrayal) of Aldur/i.test(r));
  if (locked.length > 0) blank.lockedRunes = locked;

  if (blank.prefixes.length + blank.suffixes.length > 0 && blank.rarity === 'NORMAL') {
    blank.rarity = blank.prefixes.length <= 1 && blank.suffixes.length <= 1 ? 'MAGIC' : 'RARE';
  }

  return blank;
}

export function createUniqueCraftingItem(
  entry: CompactUniqueEntry, ctx: CraftDataContext,
  opts?: { itemLevel?: number; slotType?: EquipmentSlotId | 'Any'; variantId?: string },
): CraftingItemState {
  const { variantId, ...properties } = opts ?? {};
  const item = instantiateUniqueItem('poe2', entry, 0, variantId);
  return importCoreItemToCrafting({ ...item, ...properties }, ctx, entry, variantId);
}

/**
 * Exports a `CraftingItemState` to a `@webpob/core` `Item` with `localStatsPrecomputed: false`
 * so `@webpob/calc` (`resolveItemEffectiveStats` & `calculateBuildInWorker`) and PoB2 XML export
 * compute exact local defences, weapon DPS, runes, quality, and character stat deltas.
 */
export function exportCraftingItemToCore(state: CraftingItemState): CraftedCoreItem {
  state = normalizeCraftSockets(state);
  const extraBase = getCraftMetaForGame('poe2')?.extraBases?.[state.baseName];
  const baseZh = lookupBaseNameZh(state.baseName, 'poe2') ?? extraBase?.zh;
  const baseZhTw =
    lookupBaseNameZhTw(state.baseName, 'poe2') ??
    extraBase?.zhTw ??
    (baseZh ? toTraditionalZh(baseZh) : undefined);

  const explicits: string[] = [];
  const modLines: ItemModLine[] = [];
  const { matchTags: exportCatTags, mult: exportCatMult } = resolveCatalystMatchTags(state);
  let native = state.implicits;
  const hasExportCatalyst = Boolean(!state.destroyed && state.catalystTag && (exportCatTags.length > 0 || state.catalystQuality === 0));
  if (state.rarity === 'UNIQUE' && !state.destroyed) {
    const cat = {
      matchTags: exportCatTags,
      mult: exportCatMult,
      name: hasExportCatalyst ? state.catalystTag : undefined,
      quality: hasExportCatalyst ? state.catalystQuality : undefined,
    };
    const implicitMods = state.uniqueImplicits?.map(m => effectiveUniqueMod(m, 'implicit', cat));
    const explicitMods = state.uniqueExplicits?.map(m => effectiveUniqueMod(m, 'explicit', cat)) ?? [];
    native = implicitMods?.map(m => m.line) ?? native;
    explicits.push(...explicitMods.map(m => m.line));
    modLines.push(...implicitMods ?? [], ...explicitMods);
  }
  const affixes = [...state.prefixes, ...state.suffixes];
  const magnitude = explicitResistanceMagnitude(affixes.flatMap(aff =>
    aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark' ? [] : aff.enLines));
  const allPoe2Mods = exportCatMult !== 1 || magnitude ? getItemModsForGame('poe2') : [];
  if (!state.destroyed) {
    for (const aff of affixes) {
      let prefixTag = '';
      if (aff.isFractured) prefixTag += '{fractured}';
      if (aff.isCrafted) prefixTag += '{crafted}';
      if (aff.isDesecrated) prefixTag += '{desecrated}';
      if (aff.isBloodforged) prefixTag += '{bloodforged}';
      if (aff.forgemark) prefixTag += `{forgemark:${aff.forgemark.markId}}{forgemarkside:${aff.side}}`;
      // Replacement marks suppress the former stat until the bench reveals a new one.
      const isReplacementMark = Boolean(aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark');
      const rawLines = isReplacementMark
        ? [aff.forgemark!.kind === 'bloodmark' ? 'Has an unrevealed Bloodmark' : 'Has an unrevealed Forgemark']
        : aff.enLines;
      const affTags =
        aff.modTags && aff.modTags.length > 0
          ? aff.modTags
          : allPoe2Mods.find((m) => m.id === aff.modId)?.tags ?? [];
      const catScale = affTags.some(tag => exportCatTags.includes(tag)) ? exportCatMult : 1;
      for (const rawLine of rawLines) {
        const scale = isReplacementMark ? 1 : catScale + resistanceScaleBonus(affTags, rawLine, magnitude);
        const effectiveLine = scaleStatLineByCatalyst(rawLine, scale);
        explicits.push(`${prefixTag}${effectiveLine}`);
        if (!isReplacementMark) {
          modLines.push({
            line: effectiveLine,
            bucket: 'explicit',
            ...(aff.isFractured ? { fractured: true } : {}),
            ...(aff.isCrafted ? { crafted: true } : {}),
            ...(aff.isDesecrated ? { desecrated: true } : {}),
            ...(scale !== 1 ? { unscalable: true } : {}),
            ...(affTags.length > 0 ? { modTags: [...affTags] } : {}),
          });
        }
      }
    }
  }

  const effectiveSocketCount = state.destroyed ? 0 : state.socketCount;
  const socketsStr = [...Array(effectiveSocketCount).fill('S'), ...Array(state.destroyed ? 0 : state.jewelSocketCount ?? 0).fill('J')].join(' ');
  const maxLevelReq = state.destroyed
    ? 1
    : Math.max(
        1,
        ...([...state.prefixes, ...state.suffixes].map((a) => Math.floor(a.level * 0.8))),
      );

  const props = state.uniqueProperties;
  const item: CraftedCoreItem = {
    id: state.id,
    name: state.rarity === 'RARE' ? state.name || `Crafted ${state.baseName}` : state.baseName,
    ...(baseZh && state.rarity === 'RARE' ? { nameZh: `精制 ${baseZh}` } : {}),
    ...(baseZhTw && state.rarity === 'RARE' ? { nameZhTw: `精製 ${baseZhTw}` } : {}),
    baseName: state.baseName,
    ...(state.baseTypeId ? { baseTypeId: state.baseTypeId } : {}),
    ...(!state.destroyed && (state.jewelSocketCount ?? 0) > 0 ? { jewelSocketCount: state.jewelSocketCount } : {}),
    ...(baseZh ? { baseNameZh: baseZh } : {}),
    ...(baseZhTw ? { baseNameZhTw: baseZhTw } : {}),
    rarity: state.rarity,
    slotType: state.slotType,
    quality: state.destroyed ? 0 : state.quality,
    itemLevel: state.itemLevel,
    levelReq: maxLevelReq,
    ...(state.rarity === 'UNIQUE' ? {
      variant: props?.variant, selectedVariant: props?.selectedVariant, variantAlts: props?.variantAlts?.slice(),
      league: props?.league, spiritBase: props?.spiritBase, charmSlots: props?.charmSlots,
      grantedSkills: props?.grantedSkills?.map(skill => ({ ...skill })),
      name: state.uniqueName ?? state.name, nameZh: state.uniqueNameZh, nameZhTw: state.uniqueNameZhTw,
      baseNameZh: props?.baseNameZh ?? baseZh, baseNameZhTw: props?.baseNameZhTw ?? baseZhTw,
    } : {}),
    socketCount: effectiveSocketCount,
    ...(socketsStr ? { sockets: socketsStr } : {}),
    ...(!state.destroyed && state.runes.length > 0
      ? {
          runes: [...state.runes],
          filledSocketCount: Math.min(effectiveSocketCount, state.runes.length),
        }
      : {}),
    ...(!state.destroyed && state.catalystTag && (exportCatTags.length > 0 || state.catalystQuality === 0)
      ? {
          catalyst: state.catalystTag,
          ...(state.catalystId ? { catalystId: state.catalystId } : {}),
          catalystQuality: state.catalystQuality,
        }
      : {}),
    implicits: state.destroyed
      ? []
      : [
          ...(state.anoint
            ? native.filter((line) => !/^Allocates\s+/i.test(stripItemModTags(line)))
            : native),
          ...(state.anoint ? [`{enchant}Allocates ${state.anoint.en}`] : []),
          ...(state.corruptedImplicits ?? []).map(line => `{enchant}${stripItemModTags(line)}`),
        ],
    ...(!state.destroyed && state.corruptedImplicits ? { corruptedImplicits: [...state.corruptedImplicits] } : {}),
    ...(state.doubleCorrupted ? { doubleCorrupted: true } : {}),
    ...(state.sanctified ? { sanctified: true } : {}),
    craftState: structuredClone(state),
    explicits,
    ...(modLines.length > 0 ? { modLines } : {}),
    ...(state.corrupted || state.doubleCorrupted || state.destroyed ? { corrupted: true } : {}),
    localStatsPrecomputed: false,
  };
  const base = getBaseItemStats(state.baseName, 0, 'poe2', item);
  if (!state.destroyed) {
    if (base?.weapon) item.weaponStats = { ...base.weapon };
    if (base?.armour) item.armourStats = { ...base.armour };
  }
  if (state.rarity === 'UNIQUE' && !state.destroyed) {
    item.levelReq = props?.levelReq ?? base?.req?.level ?? base?.requirements?.level ?? maxLevelReq;
    if (
      state.uniqueExplicits?.some(isCultivatedLine) ||
      modLines.some((m) => m.corruptedRange !== undefined || Boolean((m as UniqueModProvenance).corruptionSource))
    ) {
      item.rawText = formatItemToPobText(item, 'poe2');
    }
  }
  if (state.baseName.startsWith('Time-Lost ') || base?.tags?.includes('radius_jewel') || base?.craftTags?.includes('radius_jewel')) {
    // Seed the header even when a source tag such as {fractured} precedes the upgrade.
    const radius = explicits.map(line => stripItemModTags(line).match(/^Upgrades Radius to (Medium|Large|Very Large)$/i)?.[1])
      .find(Boolean) ?? 'Small';
    item.rawText = formatItemToPobText({ ...item, rawText: `Radius: ${radius}` }, 'poe2');
  }
  return item;
}
