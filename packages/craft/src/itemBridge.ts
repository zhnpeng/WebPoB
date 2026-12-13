import {
  isCraftedModLine,
  isDesecratedModLine,
  isFracturedModLine,
  stripItemModTags,
  type EquipmentSlotId,
  type Item,
} from '@webpob/core';
import {
  evaluateModSpawnTag,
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

  return {
    id: `craft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: `Crafted ${baseName}`,
    baseName,
    itemClass,
    ...(base?.subType ? { subType: base.subType } : {}),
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

function matchSingleLineToMod(
  cleanEnLine: string,
  candidates: readonly CompactItemModEntry[],
): { mod: CompactItemModEntry; rolls: number[] } | null {
  let fallbackShapeMatch: { mod: CompactItemModEntry; rolls: number[] } | null = null;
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
  if (item.catalyst && item.catalystQuality) {
    const lower = item.catalyst.toLowerCase();
    const matchedCat = ctx.meta.catalysts.find(
      (c) => c.qualityTag.toLowerCase() === lower || c.en.toLowerCase().includes(lower),
    );
    if (matchedCat) {
      blank.catalystId = matchedCat.id;
      blank.catalystTag = matchedCat.qualityTag;
      blank.catalystQuality = item.catalystQuality;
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
      (m.p === pool || m.p === 'desecrated' || m.p === 'essence' || m.p === 'alloy') &&
      (m.p !== pool || evaluateModSpawnTag(m, baseTags).canSpawn),
  );

  for (const rawExp of item.explicits) {
    const isFractured = isFracturedModLine(rawExp);
    const isCrafted = isCraftedModLine(rawExp);
    const isDesecrated = isDesecratedModLine(rawExp);
    const cleanEn = normalizeStatLineToEn(stripItemModTags(rawExp), 'poe2');
    if (!cleanEn) continue;

    const matched = matchSingleLineToMod(cleanEn, eligibleBaseMods);
    if (matched) {
      const side: 'P' | 'S' = matched.mod.t === 'S' ? 'S' : 'P';
      const inst = instantiateRolledMod(matched.mod, side, Math.random, {
        tierRank: tierRankMap.get(matched.mod.id),
        isFractured,
        isCrafted,
        isDesecrated: isDesecrated || matched.mod.p === 'desecrated',
        explicitRolls: matched.rolls,
      });
      if (side === 'P') blank.prefixes.push(inst);
      else blank.suffixes.push(inst);
    } else {
      // Preserve custom/compound explicit lines faithfully even if unmatched to a single-line mod ID
      const side: 'P' | 'S' = blank.prefixes.length <= blank.suffixes.length ? 'P' : 'S';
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
      };
      if (side === 'P') blank.prefixes.push(customInst);
      else blank.suffixes.push(customInst);
    }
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
export function exportCraftingItemToCore(state: CraftingItemState): Item {
  const extraBase = getCraftMetaForGame('poe2')?.extraBases?.[state.baseName];
  const baseZh = lookupBaseNameZh(state.baseName, 'poe2') ?? extraBase?.zh;
  const baseZhTw = lookupBaseNameZhTw(state.baseName, 'poe2') ?? extraBase?.zhTw;

  const explicits: string[] = [];
  for (const aff of [...state.prefixes, ...state.suffixes]) {
    let prefixTag = '';
    if (aff.isFractured) prefixTag += '{fractured}';
    if (aff.isCrafted) prefixTag += '{crafted}';
    if (aff.isDesecrated) prefixTag += '{desecrated}';
    for (const line of aff.enLines) {
      explicits.push(`${prefixTag}${line}`);
    }
  }

  const socketsStr =
    state.socketCount > 0 ? Array.from({ length: state.socketCount }, () => 'S').join(' ') : undefined;
  const maxLevelReq = Math.max(
    1,
    ...([...state.prefixes, ...state.suffixes].map((a) => Math.floor(a.level * 0.8))),
  );

  return {
    id: state.id,
    name: state.rarity === 'RARE' ? state.name || `Crafted ${state.baseName}` : state.baseName,
    ...(baseZh && state.rarity === 'RARE' ? { nameZh: `精制 ${baseZh}` } : {}),
    ...(baseZhTw && state.rarity === 'RARE' ? { nameZhTw: `精製 ${baseZhTw}` } : {}),
    baseName: state.baseName,
    ...(baseZh ? { baseNameZh: baseZh } : {}),
    ...(baseZhTw ? { baseNameZhTw: baseZhTw } : {}),
    rarity: state.rarity,
    slotType: state.slotType,
    quality: state.quality,
    itemLevel: state.itemLevel,
    levelReq: maxLevelReq,
    ...(socketsStr ? { sockets: socketsStr, socketCount: state.socketCount } : {}),
    ...(state.runes.length > 0
      ? {
          runes: [...state.runes],
          filledSocketCount: Math.min(state.socketCount, state.runes.length),
        }
      : {}),
    ...(state.catalystTag && state.catalystQuality > 0
      ? { catalyst: state.catalystTag, catalystQuality: state.catalystQuality }
      : {}),
    implicits: [...state.implicits],
    explicits,
    ...(state.corrupted ? { corrupted: true } : {}),
    localStatsPrecomputed: false,
  };
}
