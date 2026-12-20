import {
  isCraftedModLine,
  isDesecratedModLine,
  isFracturedModLine,
  stripItemModTags,
  type EquipmentSlotId,
  type Item,
  type ItemModLine,
} from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import {
  evaluateModSpawnTag,
  getBaseItemStats,
  modBelongsToPool,
  getEssencesForGame,
  getItemModsForGame,
  getCraftMetaForGame,
  listBaseItemsForGame,
  lookupBaseNameZh,
  lookupBaseNameZhTw,
  type CompactItemModEntry,
} from '@webpob/data';
import { localizeStatLine, normalizeStatLineToEn, toTraditionalZh } from '@webpob/i18n';
import {
  buildBaseTierRankMap,
  parseImplicitAffixBonuses,
  resolvePrimaryModPool,
} from './poolResolver.js';
import { instantiateRolledMod, makeAffixUid, stripPoe2Markup } from './rolls.js';
import type { CraftDataContext, CraftedAffixInstance, CraftingItemState } from './types.js';

/** Optional bridge metadata keeps compound rolls and pending crafting state lossless.
 * Core consumers continue using the ordinary Item lines and corruption flag. */
export type CraftedCoreItem = Item & {
  sanctified?: boolean;
  catalystId?: string;
  corruptedImplicits?: string[];
  craftState?: Pick<CraftingItemState, 'implicits' | 'prefixes' | 'suffixes' | 'pendingDesecration' | 'pendingDesecrations'
    | 'unstableDesecrationCount' | 'destroyed' | 'anoint' | 'lockedRunes'>;
};

function copyAnoint(anoint: NonNullable<CraftingItemState['anoint']>) {
  return { ...anoint, ...(anoint.oils ? { oils: [...anoint.oils] } : {}) };
}

function copyAffix(affix: CraftedAffixInstance): CraftedAffixInstance {
  return { ...affix, rolls: [...affix.rolls], enLines: [...affix.enLines], zhLines: [...affix.zhLines], zhTwLines: [...affix.zhTwLines],
    addsTags: affix.addsTags ? [...affix.addsTags] : undefined, modTags: affix.modTags ? [...affix.modTags] : undefined,
    forgemark: affix.forgemark ? { ...affix.forgemark } : undefined };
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

  return {
    bases: basesMap,
    mods,
    modById: new Map(mods.map((m) => [m.id, m])),
    essences,
    essenceById: new Map(essences.map((e) => [e.id, e])),
    meta,
  };
}

export function inferSlotTypeFromItemClass(
  itemClass: string,
  baseName?: string,
): EquipmentSlotId | 'Any' {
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
    case 'Shield':
    case 'Buckler':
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
    rarity?: 'NORMAL' | 'MAGIC' | 'RARE';
    slotType?: EquipmentSlotId | 'Any';
    quality?: number;
  },
): CraftingItemState {
  const base = ctx.bases[baseName];
  const itemClass = base?.itemClass ?? base?.itemType ?? 'Body Armour';
  const implicits = base?.implicit
    ? base.implicit.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [];
  const { prefixBonus, suffixBonus } = parseImplicitAffixBonuses(implicits);
  const reqLevel = base?.req?.level ?? 1;
  const defaultIlvl = Math.max(opts?.itemLevel ?? 82, reqLevel);
  const socketLimit = base?.socketLimit ?? 0;
  const tags = new Set(base?.tags ?? base?.craftTags ?? []);
  const subType = base?.subType ?? (tags.has('str_int_shield') ? 'Armour/Energy Shield'
    : tags.has('str_dex_shield') ? 'Armour/Evasion' : tags.has('dex_shield') ? 'Evasion' : tags.has('str_shield') ? 'Armour' : undefined);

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
    socketCount: socketLimit,
    runes: [],
    implicits,
    prefixes: [],
    suffixes: [],
    prefixLimitBonus: prefixBonus,
    suffixLimitBonus: suffixBonus,
    craftedLimitBonus: 0,
  };
}

function buildTemplateRegex(templateLine: string): { re: RegExp; bounds: Array<[number, number]> } {
  const bounds: Array<[number, number]> = [];
  const escaped = templateLine
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\\\)/g, (_m, a: string, b: string) => {
      const lo = Math.min(Number(a), Number(b));
      const hi = Math.max(Number(a), Number(b));
      bounds.push([lo, hi]);
      return '(-?\\d+(?:\\.\\d+)?)';
    });
  return { re: new RegExp(`^${escaped}$`, 'i'), bounds };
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
  state: Pick<CraftingItemState, 'catalystId' | 'catalystTag' | 'catalystQuality' | 'itemClass'>,
  ctx?: CraftDataContext,
): { matchTags: readonly string[]; mult: number } {
  if (!state.catalystQuality || state.catalystQuality <= 0) return { matchTags: [], mult: 1 };
  const isJewel = state.itemClass === 'Jewel';
  const metaCats = ctx?.meta.catalysts ?? getCraftMetaForGame('poe2')?.catalysts ?? [];
  const cat =
    (state.catalystId
      ? metaCats.find((c) => c.id === state.catalystId && (c.targetCategory === 'jewel') === isJewel)
      : undefined) ??
    (state.catalystTag
      ? metaCats.find(
          (c) =>
            (c.targetCategory === 'jewel') === isJewel &&
            c.qualityTag.toLowerCase() === state.catalystTag!.toLowerCase(),
        )
      : undefined);
  const matchTags = cat?.matchTags ?? (state.catalystTag ? [state.catalystTag] : []);
  return {
    matchTags,
    mult: matchTags.length > 0 ? 1 + state.catalystQuality / 100 : 1,
  };
}

function unscaleValueInBounds(scaledVal: number, lo: number, hi: number, mult: number): number | null {
  if (mult === 1) return scaledVal >= lo - 1e-6 && scaledVal <= hi + 1e-6 ? scaledVal : null;
  const minScaled = Math.trunc(lo * mult + Math.sign(lo) * 1e-9);
  const maxScaled = Math.trunc(hi * mult + Math.sign(hi) * 1e-9);
  if (scaledVal < Math.min(minScaled, maxScaled) - 1e-6 || scaledVal > Math.max(minScaled, maxScaled) + 1e-6) {
    return null;
  }
  const approx = scaledVal / mult;
  const candidate = Number.isInteger(lo) && Number.isInteger(hi)
    ? Math.max(lo, Math.min(hi, Math.ceil(approx - 1e-9)))
    : Math.max(lo, Math.min(hi, Number(approx.toFixed(2))));
  return candidate;
}

function matchSingleLineToMod(
  cleanEnLine: string,
  candidates: readonly CompactItemModEntry[],
  catalystScale?: { matchTags: readonly string[]; mult: number },
): { mod: CompactItemModEntry; rolls: number[] } | null {
  let fallbackShapeMatch: { mod: CompactItemModEntry; rolls: number[] } | null = null;
  if (catalystScale && catalystScale.mult !== 1) {
    for (const mod of candidates) {
      if (mod.s.length !== 1) continue;
      if (!mod.tags?.some((tag) => catalystScale.matchTags.includes(tag))) continue;
      const tpl = mod.s[0]!;
      const hasRange = /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(tpl);
      if (!hasRange) {
        const scaledTpl = scaleStatLineByCatalyst(tpl, catalystScale.mult);
        if (scaledTpl.toLowerCase() === cleanEnLine.toLowerCase()) {
          return { mod, rolls: [] };
        }
        continue;
      }
      const { re, bounds } = buildTemplateRegex(tpl);
      const m = cleanEnLine.match(re);
      if (!m) continue;
      const nums = m.slice(1).map((x) => Number(x));
      const recovered: number[] = [];
      let allRecovered = true;
      for (let idx = 0; idx < nums.length; idx++) {
        const b = bounds[idx];
        const raw = b ? unscaleValueInBounds(nums[idx]!, b[0], b[1], catalystScale.mult) : nums[idx]!;
        if (raw === null) {
          allRecovered = false;
          break;
        }
        recovered.push(raw);
      }
      if (allRecovered) return { mod, rolls: recovered };
    }
  }
  for (const mod of candidates) {
    if (mod.s.length !== 1) continue;
    const { re, bounds } = buildTemplateRegex(mod.s[0]!);
    const m = cleanEnLine.match(re);
    if (!m) continue;
    const nums = m.slice(1).map((x) => Number(x));
    const inBounds = nums.every((val, idx) => {
      const b = bounds[idx];
      return b ? val >= b[0] - 1e-6 && val <= b[1] + 1e-6 : true;
    });
    if (inBounds) {
      return { mod, rolls: nums };
    }
    fallbackShapeMatch = { mod, rolls: nums };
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
): CraftingItemState {
  const baseName = ctx.bases[item.baseName] ? item.baseName : Object.keys(ctx.bases)[0] ?? item.baseName;
  const blank = createBlankCraftingItem(baseName, ctx, {
    itemLevel: item.itemLevel ?? Math.max(82, item.levelReq ?? 1),
    rarity: item.rarity === 'UNIQUE' ? 'RARE' : item.rarity,
    slotType: item.slotType,
    quality: item.quality ?? 0,
  });

  blank.name = item.name || blank.name;
  if (item.implicits.length > 0) {
    blank.implicits = item.implicits.map((l) => stripItemModTags(l)).filter(Boolean);
    const bonuses = parseImplicitAffixBonuses(blank.implicits);
    blank.prefixLimitBonus = bonuses.prefixBonus;
    blank.suffixLimitBonus = bonuses.suffixBonus;
  }
  if (item.socketCount !== undefined) {
    blank.socketCount = item.socketCount;
    blank.socketLimit = Math.max(blank.socketLimit, item.socketCount);
  }
  if (item.runes && item.runes.length > 0) {
    blank.runes = [...item.runes];
  }
  const extended = item as CraftedCoreItem;
  if (item.catalyst && item.catalystQuality) {
    const lower = item.catalyst.toLowerCase();
    const isJewel = blank.itemClass === 'Jewel';
    const matchedCat =
      (extended.catalystId
        ? ctx.meta.catalysts.find((c) => c.id === extended.catalystId && (c.targetCategory === 'jewel') === isJewel)
        : undefined) ??
      ctx.meta.catalysts.find(
        (c) => (c.targetCategory === 'jewel') === isJewel &&
          (c.qualityTag.toLowerCase() === lower || c.en.toLowerCase().includes(lower)),
      ) ??
      ctx.meta.catalysts.find(
        (c) => c.qualityTag.toLowerCase() === lower || c.en.toLowerCase().includes(lower),
      );
    if (matchedCat) {
      blank.catalystId = matchedCat.id;
      blank.catalystTag = matchedCat.qualityTag;
      blank.catalystQuality = item.catalystQuality;
    }
  }
  if (extended.sanctified) blank.sanctified = true;
  if (extended.corruptedImplicits) {
    blank.corruptedImplicits = [...extended.corruptedImplicits];
    // Item.implicits includes all combat stats; keep the crafting categories separate.
    for (const line of extended.corruptedImplicits) {
      const index = blank.implicits.lastIndexOf(line);
      if (index >= 0) blank.implicits.splice(index, 1);
    }
  }
  if (item.corrupted) {
    blank.corrupted = true;
  }

  const baseEntry = ctx.bases[baseName];
  const baseTagList = baseEntry?.tags ?? baseEntry?.craftTags ?? [];
  const pool = resolvePrimaryModPool(blank.itemClass, baseTagList);
  const baseTags = new Set<string>(baseTagList);
  baseTags.add('default');
  const tierRankMap = buildBaseTierRankMap(pool, baseTags, ctx);
  const eligibleBaseMods = ctx.mods.filter(
    (m) =>
      (modBelongsToPool(m, pool) || ['desecrated', 'essence', 'alloy', 'bloodforged'].includes(m.p)) &&
      (!modBelongsToPool(m, pool) || evaluateModSpawnTag(m, baseTags).canSpawn),
  );

  const parsedExplicits = item.explicits
    .map((rawExp) => {
      const isFractured = isFracturedModLine(rawExp);
      const isCrafted = isCraftedModLine(rawExp);
      const isDesecrated = isDesecratedModLine(rawExp);
      const isBloodforged = /\{bloodforged\}/i.test(rawExp);
      const markId = rawExp.match(/\{forgemark:([^}]+)\}/i)?.[1];
      const mark = ctx.meta.marks?.find((m) => m.id === markId);
      const markedSide = rawExp.match(/\{forgemarkside:([PS])\}/)?.[1] as 'P' | 'S' | undefined;
      const cleanEn = normalizeStatLineToEn(stripItemModTags(rawExp), 'poe2');
      return { rawExp, cleanEn, isFractured, isCrafted, isDesecrated, isBloodforged, mark, markedSide };
    })
    .filter((entry) => Boolean(entry.cleanEn));

  const importCatScale = resolveCatalystMatchTags(blank, ctx);
  const consumed = new Set<number>();
  const compoundCandidates = eligibleBaseMods.filter((m) => m.s.length > 1);
  for (const mod of compoundCandidates) {
    const modMatchesCat =
      importCatScale.mult !== 1 &&
      Boolean(mod.tags?.some((tag) => importCatScale.matchTags.includes(tag)));
    const matchedIndices: number[] = [];
    const matchedRolls: number[] = [];
    let allMatched = true;
    for (const template of mod.s) {
      const hasRange = /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(template);
      const { re, bounds } = buildTemplateRegex(template);
      const scaledStatic = modMatchesCat && !hasRange ? scaleStatLineByCatalyst(template, importCatScale.mult) : undefined;
      let bestIdx = -1;
      let bestNums: number[] = [];
      for (let idx = 0; idx < parsedExplicits.length; idx++) {
        if (consumed.has(idx) || matchedIndices.includes(idx)) continue;
        const cleanEn = parsedExplicits[idx]!.cleanEn;
        if (scaledStatic && scaledStatic.toLowerCase() === cleanEn.toLowerCase()) {
          bestIdx = idx;
          bestNums = [];
          break;
        }
        const m = cleanEn.match(re);
        if (!m) continue;
        const nums = m.slice(1).map((x) => Number(x));
        if (modMatchesCat && hasRange) {
          const recovered: number[] = [];
          let ok = true;
          for (let nIdx = 0; nIdx < nums.length; nIdx++) {
            const b = bounds[nIdx];
            const raw = b ? unscaleValueInBounds(nums[nIdx]!, b[0], b[1], importCatScale.mult) : nums[nIdx]!;
            if (raw === null) {
              ok = false;
              break;
            }
            recovered.push(raw);
          }
          if (ok) {
            bestIdx = idx;
            bestNums = recovered;
            break;
          }
        }
        // Require every numeric roll of a compound mod to lie strictly within the tier's
        // bounds so separate single-line affixes are never collapsed into an illegal hybrid.
        const inBounds = nums.every((val, nIdx) => {
          const b = bounds[nIdx];
          return b ? val >= b[0] - 1e-6 && val <= b[1] + 1e-6 : true;
        });
        if (!inBounds) continue;
        bestIdx = idx;
        bestNums = nums;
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
    const inst = instantiateRolledMod(mod, side, Math.random, {
      tierRank: tierRankMap.get(mod.id),
      isFractured: firstEntry.isFractured,
      isCrafted: matchedEntries.some((e) => e.isCrafted),
      isDesecrated: firstEntry.isDesecrated || mod.p === 'desecrated',
      explicitRolls: matchedRolls,
    });
    if (modBelongsToPool(mod, pool)) inst.pool = pool;
    if (firstEntry.isBloodforged) inst.isBloodforged = true;
    const mark = firstEntry.mark;
    if (mark) inst.forgemark = { markId: mark.id, kind: mark.kind, minLevel: mark.minLevel, bloodforgedFaction: mark.bloodforgedFaction };
    if (side === 'P') blank.prefixes.push(inst);
    else blank.suffixes.push(inst);
  }

  for (let idx = 0; idx < parsedExplicits.length; idx++) {
    if (consumed.has(idx)) continue;
    const { cleanEn, isFractured, isCrafted, isDesecrated, isBloodforged, mark, markedSide } = parsedExplicits[idx]!;

    const matched = matchSingleLineToMod(cleanEn, eligibleBaseMods, importCatScale);
    if (matched) {
      const side: 'P' | 'S' = matched.mod.t === 'S' ? 'S' : 'P';
      const inst = instantiateRolledMod(matched.mod, side, Math.random, {
        tierRank: tierRankMap.get(matched.mod.id),
        isFractured,
        isCrafted,
        isDesecrated: isDesecrated || matched.mod.p === 'desecrated',
        explicitRolls: matched.rolls,
      });
      if (modBelongsToPool(matched.mod, pool)) inst.pool = pool;
      if (isBloodforged) inst.isBloodforged = true;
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
        ...(cleanEn === 'Has the Mark of the Abyssal Lord' ? { isMarkOfAbyssalLord: true } : {}),
        ...(mark ? { forgemark: { markId: mark.id, kind: mark.kind, minLevel: mark.minLevel, bloodforgedFaction: mark.bloodforgedFaction } } : {}),
      };
      if (side === 'P') blank.prefixes.push(customInst);
      else blank.suffixes.push(customInst);
    }
  }

  if (!extended.craftState) {
    const remainingImplicits: string[] = [];
    for (const line of blank.implicits) {
      const m = stripItemModTags(line).match(/^Allocates\s+(.+)$/i);
      if (m && !blank.anoint) {
        const name = m[1]!.trim();
        blank.anoint = { passiveId: '', en: name, zh: name, zhTw: name };
      } else {
        remainingImplicits.push(line);
      }
    }
    blank.implicits = remainingImplicits;
    const locked = blank.runes.filter((r) => /(Passion|Breath|Ire|Betrayal) of Aldur/i.test(r));
    if (locked.length > 0) blank.lockedRunes = locked;
  }

  if (extended.craftState) {
    const saved = extended.craftState;
    blank.implicits = [...saved.implicits];
    blank.prefixes = saved.prefixes.map(copyAffix); blank.suffixes = saved.suffixes.map(copyAffix);
    const copyPending = (p: NonNullable<CraftingItemState['pendingDesecration']>) => ({ ...p, revealedChoices: p.revealedChoices?.map(copyAffix) });
    blank.pendingDesecration = saved.pendingDesecration ? copyPending(saved.pendingDesecration) : undefined;
    blank.pendingDesecrations = saved.pendingDesecrations?.map(copyPending);
    blank.unstableDesecrationCount = saved.unstableDesecrationCount; blank.destroyed = saved.destroyed;
    blank.anoint = saved.anoint ? copyAnoint(saved.anoint) : undefined;
    blank.lockedRunes = saved.lockedRunes ? [...saved.lockedRunes] : undefined;
    const bonuses = parseImplicitAffixBonuses(blank.implicits);
    blank.prefixLimitBonus = bonuses.prefixBonus; blank.suffixLimitBonus = bonuses.suffixBonus;
  }

  if (blank.prefixes.length + blank.suffixes.length > 0 && blank.rarity === 'NORMAL') {
    blank.rarity = blank.prefixes.length <= 1 && blank.suffixes.length <= 1 ? 'MAGIC' : 'RARE';
  }

  return blank;
}

/**
 * Exports a `CraftingItemState` to a `@webpob/core` `Item` with `localStatsPrecomputed: false`
 * so `@webpob/calc` (`resolveItemEffectiveStats` & `calculateBuildInWorker`) and PoB2 XML export
 * compute exact local defences, weapon DPS, runes, quality, and character stat deltas.
 */
export function exportCraftingItemToCore(state: CraftingItemState): CraftedCoreItem {
  const extraBase = getCraftMetaForGame('poe2')?.extraBases?.[state.baseName];
  const baseZh = lookupBaseNameZh(state.baseName, 'poe2') ?? extraBase?.zh;
  const baseZhTw =
    lookupBaseNameZhTw(state.baseName, 'poe2') ??
    extraBase?.zhTw ??
    (baseZh ? toTraditionalZh(baseZh) : undefined);

  const explicits: string[] = [];
  const modLines: ItemModLine[] = [];
  const { matchTags: exportCatTags, mult: exportCatMult } = resolveCatalystMatchTags(state);
  const allPoe2Mods = exportCatMult !== 1 ? getItemModsForGame('poe2') : [];
  if (!state.destroyed) {
    for (const aff of [...state.prefixes, ...state.suffixes]) {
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
      const shouldScale =
        !isReplacementMark &&
        exportCatMult !== 1 &&
        affTags.some((tag) => exportCatTags.includes(tag));
      for (const rawLine of rawLines) {
        const effectiveLine = shouldScale ? scaleStatLineByCatalyst(rawLine, exportCatMult) : rawLine;
        explicits.push(`${prefixTag}${effectiveLine}`);
        if (!isReplacementMark) {
          modLines.push({
            line: effectiveLine,
            bucket: 'explicit',
            ...(aff.isFractured ? { fractured: true } : {}),
            ...(aff.isCrafted ? { crafted: true } : {}),
            ...(aff.isDesecrated ? { desecrated: true } : {}),
            ...(shouldScale ? { unscalable: true } : {}),
            ...(affTags.length > 0 ? { modTags: [...affTags] } : {}),
          });
        }
      }
    }
  }

  const effectiveSocketCount = state.destroyed ? 0 : state.socketCount;
  const socketsStr =
    effectiveSocketCount > 0 ? Array.from({ length: effectiveSocketCount }, () => 'S').join(' ') : undefined;
  const maxLevelReq = state.destroyed
    ? 1
    : Math.max(
        1,
        ...([...state.prefixes, ...state.suffixes].map((a) => Math.floor(a.level * 0.8))),
      );

  const item: CraftedCoreItem = {
    id: state.id,
    name: state.rarity === 'RARE' ? state.name || `Crafted ${state.baseName}` : state.baseName,
    ...(baseZh && state.rarity === 'RARE' ? { nameZh: `精制 ${baseZh}` } : {}),
    ...(baseZhTw && state.rarity === 'RARE' ? { nameZhTw: `精製 ${baseZhTw}` } : {}),
    baseName: state.baseName,
    ...(baseZh ? { baseNameZh: baseZh } : {}),
    ...(baseZhTw ? { baseNameZhTw: baseZhTw } : {}),
    rarity: state.rarity,
    slotType: state.slotType,
    quality: state.destroyed ? 0 : state.quality,
    itemLevel: state.itemLevel,
    levelReq: maxLevelReq,
    socketCount: effectiveSocketCount,
    ...(socketsStr ? { sockets: socketsStr } : {}),
    ...(!state.destroyed && state.runes.length > 0
      ? {
          runes: [...state.runes],
          filledSocketCount: Math.min(effectiveSocketCount, state.runes.length),
        }
      : {}),
    ...(!state.destroyed && state.catalystTag && state.catalystQuality > 0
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
            ? state.implicits.filter((line) => !/^Allocates\s+/i.test(stripItemModTags(line)))
            : state.implicits),
          ...(state.anoint ? [`Allocates ${state.anoint.en}`] : []),
          ...(state.corruptedImplicits ?? []),
        ],
    ...(!state.destroyed && state.corruptedImplicits ? { corruptedImplicits: [...state.corruptedImplicits] } : {}),
    ...(state.sanctified ? { sanctified: true } : {}),
    craftState: { implicits: [...state.implicits], prefixes: state.prefixes.map(copyAffix), suffixes: state.suffixes.map(copyAffix),
      pendingDesecration: state.pendingDesecration ? { ...state.pendingDesecration, revealedChoices: state.pendingDesecration.revealedChoices?.map(copyAffix) } : undefined,
      pendingDesecrations: state.pendingDesecrations?.map((p) => ({ ...p, revealedChoices: p.revealedChoices?.map(copyAffix) })),
      unstableDesecrationCount: state.unstableDesecrationCount, destroyed: state.destroyed,
      ...(state.anoint ? { anoint: copyAnoint(state.anoint) } : {}),
      ...(state.lockedRunes?.length ? { lockedRunes: [...state.lockedRunes] } : {}) },
    explicits,
    ...(modLines.length > 0 ? { modLines } : {}),
    ...(state.corrupted || state.destroyed ? { corrupted: true } : {}),
    localStatsPrecomputed: false,
  };
  const base = state.itemClass === 'Jewel' ? getBaseItemStats(state.baseName, 0, 'poe2') : undefined;
  if (state.baseName.startsWith('Time-Lost ') || base?.tags?.includes('radius_jewel') || base?.craftTags?.includes('radius_jewel')) {
    // Seed the header even when a source tag such as {fractured} precedes the upgrade.
    const radius = explicits.map(line => stripItemModTags(line).match(/^Upgrades Radius to (Medium|Large|Very Large)$/i)?.[1])
      .find(Boolean) ?? 'Small';
    item.rawText = formatItemToPobText({ ...item, rawText: `Radius: ${radius}` }, 'poe2');
  }
  return item;
}
