import type { CompactEssenceEntry, CompactItemModEntry, CraftOmenDef } from '@webpob/data';
import {
  buildBaseTierRankMap,
  computePoolProbabilities,
  getAffixCapacities,
  getExistingModCategoryTags,
  getExistingModGroups,
  resolveDesecrationTargetGroup,
  resolveEssenceModIdForItem,
  resolvePrimaryModPool,
  sampleDistinctRevealChoices,
  sampleFromPoolReport,
} from './poolResolver.js';
import { instantiateRolledMod, rerollAffixValues } from './rolls.js';
import type {
  CraftActionPayload,
  CraftDataContext,
  CraftedAffixInstance,
  CraftExecutionResult,
  CraftingItemState,
  CraftRng,
  CraftValidationResult,
} from './types.js';

function cloneItemState(state: CraftingItemState): CraftingItemState {
  return {
    ...state,
    runes: [...state.runes],
    implicits: [...state.implicits],
    prefixes: state.prefixes.map((p) => ({ ...p, rolls: [...p.rolls], enLines: [...p.enLines], zhLines: [...p.zhLines], zhTwLines: [...p.zhTwLines] })),
    suffixes: state.suffixes.map((s) => ({ ...s, rolls: [...s.rolls], enLines: [...s.enLines], zhLines: [...s.zhLines], zhTwLines: [...s.zhTwLines] })),
    ...(state.pendingDesecration
      ? {
          pendingDesecration: {
            ...state.pendingDesecration,
            ...(state.pendingDesecration.revealedChoices
              ? { revealedChoices: state.pendingDesecration.revealedChoices.map((c) => ({ ...c })) }
              : {}),
          },
        }
      : {}),
  };
}

function failValidation(
  code: string,
  en: string,
  zh: string,
  zhTw: string,
): CraftValidationResult {
  return { valid: false, reasonCode: code, reasonEn: en, reasonZh: zh, reasonZhTw: zhTw, consumedOmenIds: [] };
}

/**
 * Toggles an Omen in `activeOmenIds`, automatically replacing any active Omen in the same `exclusiveGroup`
 * while keeping orthogonal Omens (e.g. Sinistral + Greater + Catalysing Exaltation) active together.
 */
export function toggleActiveOmen(
  activeOmenIds: readonly string[],
  omenId: string,
  ctx: CraftDataContext,
): string[] {
  if (activeOmenIds.includes(omenId)) {
    return activeOmenIds.filter((id) => id !== omenId);
  }
  const target = ctx.meta.omens.find((o) => o.id === omenId);
  if (!target) return [...activeOmenIds];
  const filtered = activeOmenIds.filter((id) => {
    const other = ctx.meta.omens.find((o) => o.id === id);
    return other && other.exclusiveGroup !== target.exclusiveGroup;
  });
  return [...filtered, omenId];
}

function getMatchingOmens(
  operation: CraftOmenDef['operation'],
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): CraftOmenDef[] {
  return activeOmenIds
    .map((id) => ctx.meta.omens.find((o) => o.id === id))
    .filter((o): o is CraftOmenDef => Boolean(o && o.operation === operation));
}

function inferExclusiveModSide(mod: CompactItemModEntry): 'P' | 'S' {
  if (mod.t === 'P' || mod.t === 'S') return mod.t;
  if (mod.a?.toLowerCase().startsWith('of ')) return 'S';
  const line = (mod.s[0] ?? '').toLowerCase();
  if (
    line.includes('level of all') ||
    line.includes('onslaught') ||
    line.includes('recouped as') ||
    line.includes('strength') ||
    line.includes('dexterity') ||
    line.includes('intelligence') ||
    line.includes('critical') ||
    line.includes('mana cost efficiency') ||
    line.includes('mana regeneration') ||
    line.includes('gold dropped') ||
    line.includes('stun threshold')
  ) {
    return 'S';
  }
  return 'P';
}

export function resolveEssenceConcreteMod(
  essence: CompactEssenceEntry,
  state: CraftingItemState,
  ctx: CraftDataContext,
  rng?: CraftRng,
  excludeUid?: string,
): { mod: CompactItemModEntry; side: 'P' | 'S' } | null {
  if (essence.id === 'CurrencyCorruptedEssenceAbyss') {
    const synthetic: CompactItemModEntry = {
      id: 'EssenceMarkOfTheAbyssalLord',
      p: 'essence',
      t: 'S',
      lv: 65,
      g: 'MarkOfTheAbyssalLord',
      s: ['Has the Mark of the Abyssal Lord'],
      sz: ['拥有深渊领主的印记'],
      stw: ['擁有深淵領主的印記'],
      w: {},
    };
    return { mod: synthetic, side: 'S' };
  }

  const baseEntry = ctx.bases[state.baseName];
  const baseTags = baseEntry?.tags ?? baseEntry?.craftTags;
  const modId = resolveEssenceModIdForItem(
    essence,
    state.itemClass,
    state.subType ?? baseEntry?.subType,
    baseTags,
  );
  if (!modId) return null;

  const rawMod = ctx.modById.get(modId);
  if (!rawMod) return null;

  // Handle EssenceDisplayDefences1..4 -> adapt to base armour/evasion/ES subType
  if (rawMod.id.startsWith('EssenceDisplayDefences') && !rawMod.id.endsWith('Amulet')) {
    const rangeMatch = rawMod.s[0]?.match(/\((\d+-\d+)\)/);
    const rangeToken = rangeMatch ? `(${rangeMatch[1]})` : '(50-60)';
    const st = state.subType ?? baseEntry?.subType ?? 'Armour';
    const defMap: Record<string, { group: string; en: string; zh: string; tw: string }> = {
      Armour: {
        group: 'LocalPhysicalDamageReductionRatingPercent',
        en: `${rangeToken}% increased Armour`,
        zh: `该装备的护甲提高 ${rangeToken}%`,
        tw: `該裝備的護甲增加 ${rangeToken}%`,
      },
      Evasion: {
        group: 'LocalIncreasedEvasionRatingPercent',
        en: `${rangeToken}% increased Evasion Rating`,
        zh: `该装备的闪避值提高 ${rangeToken}%`,
        tw: `該裝備的閃避值增加 ${rangeToken}%`,
      },
      'Energy Shield': {
        group: 'LocalIncreasedEnergyShieldPercent',
        en: `${rangeToken}% increased Energy Shield`,
        zh: `该装备的能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的能量護盾增加 ${rangeToken}%`,
      },
      'Armour/Evasion': {
        group: 'LocalIncreasedArmourAndEvasion',
        en: `${rangeToken}% increased Armour and Evasion`,
        zh: `该装备的护甲与闪避提高 ${rangeToken}%`,
        tw: `該裝備的護甲與閃避增加 ${rangeToken}%`,
      },
      'Armour/Energy Shield': {
        group: 'LocalIncreasedArmourAndEnergyShield',
        en: `${rangeToken}% increased Armour and Energy Shield`,
        zh: `该装备的护甲与能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的護甲與能量護盾增加 ${rangeToken}%`,
      },
      'Evasion/Energy Shield': {
        group: 'LocalIncreasedEvasionAndEnergyShield',
        en: `${rangeToken}% increased Evasion and Energy Shield`,
        zh: `该装备的闪避与能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的閃避與能量護盾增加 ${rangeToken}%`,
      },
    };
    const resolved = defMap[st] ?? {
      group: 'EssenceDisplayDefences',
      en: `${rangeToken}% increased Armour, Evasion and Energy Shield`,
      zh: `该装备的护甲、闪避与能量护盾提高 ${rangeToken}%`,
      tw: `該裝備的護甲、閃避與能量護盾增加 ${rangeToken}%`,
    };
    return {
      mod: {
        ...rawMod,
        t: 'P',
        g: resolved.group,
        s: [resolved.en],
        sz: [resolved.zh],
        stw: [resolved.tw],
      },
      side: 'P',
    };
  }

  // Handle EssenceDisplayAttributes1..4 -> random non-conflicting flat Attribute
  if (rawMod.g === 'EssenceDisplayAttributes') {
    const rangeMatch = rawMod.s[0]?.match(/\((\d+-\d+)\)/);
    const rangeToken = rangeMatch ? `(${rangeMatch[1]})` : '(20-25)';
    const existing = getExistingModGroups(state, excludeUid);
    const choices = [
      { group: 'Strength', en: `+${rangeToken} to Strength`, zh: `+${rangeToken} 力量`, tw: `+${rangeToken} 力量`, tag: 'attribute' },
      { group: 'Dexterity', en: `+${rangeToken} to Dexterity`, zh: `+${rangeToken} 敏捷`, tw: `+${rangeToken} 敏捷`, tag: 'attribute' },
      { group: 'Intelligence', en: `+${rangeToken} to Intelligence`, zh: `+${rangeToken} 智慧`, tw: `+${rangeToken} 智慧`, tag: 'attribute' },
    ].filter((c) => !existing.has(c.group));
    if (choices.length === 0) return null;
    const pickIdx = rng ? Math.floor(rng() * choices.length) : 0;
    const chosen = choices[pickIdx] ?? choices[0]!;
    return {
      mod: {
        ...rawMod,
        t: 'S',
        g: chosen.group,
        s: [chosen.en],
        sz: [chosen.zh],
        stw: [chosen.tw],
        tags: ['attribute'],
      },
      side: 'S',
    };
  }

  // Handle EssenceDisplayAttributes5 -> % increased Strength / Dexterity / Intelligence
  if (rawMod.g === 'EssenceDisplayAttributesIncrease') {
    const rangeMatch = rawMod.s[0]?.match(/\((\d+-\d+)\)/);
    const rangeToken = rangeMatch ? `(${rangeMatch[1]})` : '(7-10)';
    const existing = getExistingModGroups(state, excludeUid);
    const choices = [
      { group: 'PercentageStrength', en: `${rangeToken}% increased Strength`, zh: `力量提高 ${rangeToken}%`, tw: `力量增加 ${rangeToken}%` },
      { group: 'PercentageDexterity', en: `${rangeToken}% increased Dexterity`, zh: `敏捷提高 ${rangeToken}%`, tw: `敏捷增加 ${rangeToken}%` },
      { group: 'PercentageIntelligence', en: `${rangeToken}% increased Intelligence`, zh: `智慧提高 ${rangeToken}%`, tw: `智慧增加 ${rangeToken}%` },
    ].filter((c) => !existing.has(c.group));
    if (choices.length === 0) return null;
    const pickIdx = rng ? Math.floor(rng() * choices.length) : 0;
    const chosen = choices[pickIdx] ?? choices[0]!;
    return {
      mod: {
        ...rawMod,
        t: 'S',
        g: chosen.group,
        s: [chosen.en],
        sz: [chosen.zh],
        stw: [chosen.tw],
        tags: ['attribute'],
      },
      side: 'S',
    };
  }

  return { mod: rawMod, side: inferExclusiveModSide(rawMod) };
}

function getRemovableAffixes(
  state: CraftingItemState,
  opts?: { side?: 'P' | 'S'; desecratedOnly?: boolean; lowestLevelOnly?: boolean },
): CraftedAffixInstance[] {
  let list = [...state.prefixes, ...state.suffixes].filter((a) => !a.isFractured);
  if (opts?.side) list = list.filter((a) => a.side === opts.side);
  if (opts?.desecratedOnly) list = list.filter((a) => Boolean(a.isDesecrated));
  if (opts?.lowestLevelOnly && list.length > 0) {
    const minLv = Math.min(...list.map((a) => a.level));
    list = list.filter((a) => a.level === minLv);
  }
  return list;
}

/**
 * Validates whether a `CraftActionPayload` can be legally executed on `state` given `activeOmenIds`.
 */
export function validateCraftAction(
  state: CraftingItemState,
  action: CraftActionPayload,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): CraftValidationResult {
  if (state.corrupted) {
    return failValidation('corrupted', 'Corrupted items cannot be modified.', '已腐化的装备无法继续修改。', '已腐化的裝備無法繼續修改。');
  }

  // Block other actions while an unrevealed Desecrated modifier is waiting to be revealed
  if (
    state.pendingDesecration &&
    action.kind !== 'reveal' &&
    action.kind !== 'reroll_reveal' &&
    action.kind !== 'pick_reveal'
  ) {
    return failValidation(
      'pending_reveal',
      'Reveal the pending Desecrated modifier at the Well of Souls first.',
      '请先在灵魂之井揭露当前待揭露的亵渎词缀。',
      '請先在靈魂之井揭露當前待揭露的褻瀆詞綴。',
    );
  }

  const caps = getAffixCapacities(state);

  if (action.kind === 'reveal') {
    if (!state.pendingDesecration || state.pendingDesecration.revealedChoices) {
      return failValidation('no_pending_reveal', 'No unrevealed Desecrated modifier.', '当前没有待揭露的亵渎词缀。', '當前沒有待揭露的褻瀆詞綴。');
    }
    const omens = getMatchingOmens('reveal', activeOmenIds, ctx);
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }

  if (action.kind === 'reroll_reveal') {
    if (!state.pendingDesecration?.revealedChoices || state.pendingDesecration.rerollsRemaining <= 0) {
      return failValidation('no_reroll', 'No Abyssal Echoes reroll available.', '当前没有可用的深渊回响重抽次数。', '當前沒有可用的深淵迴響重抽次數。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'pick_reveal') {
    const choices = state.pendingDesecration?.revealedChoices;
    if (!choices || !choices[action.choiceIndex]) {
      return failValidation('invalid_choice', 'Invalid reveal choice.', '无效的揭露选项。', '無效的揭露選項。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'catalyst') {
    const cat = ctx.meta.catalysts.find((c) => c.id === action.id);
    if (!cat) return failValidation('unknown_catalyst', 'Unknown Catalyst.', '未知的催化剂。', '未知的催化劑。');
    if (state.itemClass !== 'Ring' && state.itemClass !== 'Amulet') {
      return failValidation('catalyst_target', 'Catalysts can only be used on Rings or Amulets.', '普通催化剂只能用于戒指或项链。', '普通催化劑只能用於戒指或項鍊。');
    }
    const maxCap = state.implicits.some((l) => /Maximum Quality/i.test(l)) ? 40 : 20;
    if (state.catalystId === cat.id && state.catalystQuality >= maxCap) {
      return failValidation('quality_cap', 'Catalyst Quality is already at maximum.', '该类型催化剂品质已达上限。', '該類型催化劑品質已達上限。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'flux') {
    const flux = ctx.meta.fluxes.find((f) => f.id === action.id);
    if (!flux) return failValidation('unknown_flux', 'Unknown Flux.', '未知的溶剂。', '未知的溶劑。');
    if (state.rarity === 'NORMAL') {
      return failValidation('magic_or_rare', 'Can only be used on Magic or Rare items.', '只能用于魔法或稀有物品。', '只能用於魔法或稀有物品。');
    }
    const targetGroupMap = {
      fire: 'FireResistance',
      cold: 'ColdResistance',
      lightning: 'LightningResistance',
      chaos: 'ChaosResistance',
    } as const;
    const targetGroup = targetGroupMap[flux.targetResist];
    const sourceGroups = new Set(['FireResistance', 'ColdResistance', 'LightningResistance']);
    sourceGroups.delete(targetGroup);

    const convertible = [...state.prefixes, ...state.suffixes].filter(
      (a) => !a.isFractured && sourceGroups.has(a.group),
    );
    if (convertible.length === 0) {
      return failValidation('no_flux_target', 'No convertible elemental resistance modifiers found.', '当前装备没有可转换的非分裂元素抗性词缀。', '當前裝備沒有可轉換的非分裂元素抗性詞綴。');
    }
    if (convertible.length > 1) {
      return failValidation('multi_flux_conflict', 'Cannot convert multiple resistance modifiers into the same resistance family.', '存在多条待转元素抗性词缀，无法同时转换为同一种抗性。', '存在多條待轉元素抗性詞綴，無法同時轉換為同一種抗性。');
    }
    if (getExistingModGroups(state).has(targetGroup)) {
      return failValidation('flux_family_conflict', 'Target resistance modifier already exists on this item.', '装备上已存在目标抗性词缀，无法重复转换。', '裝備上已存在目標抗性詞綴，無法重複轉換。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'bone') {
    const bone = ctx.meta.bones.find((b) => b.id === action.id);
    if (!bone) return failValidation('unknown_bone', 'Unknown Abyssal Bone.', '未知的深渊骸骨。', '未知的深淵骸骨。');
    if (state.rarity !== 'RARE') {
      return failValidation('rare_only', 'Desecration requires a Rare item.', '深渊亵渎只能用于稀有物品。', '深淵褻瀆只能用於稀有物品。');
    }
    const desGroup = resolveDesecrationTargetGroup(state.itemClass);
    if (desGroup !== bone.targetGroup) {
      return failValidation('wrong_bone_target', 'This bone cannot be used on this item class.', '该骸骨不能用于当前装备分类。', '該骸骨不能用於當前裝備分類。');
    }
    if (bone.maxItemLevel && state.itemLevel > bone.maxItemLevel) {
      return failValidation(
        'ilvl_too_high',
        `Gnawed bones only work up to Item Level ${bone.maxItemLevel}.`,
        `啃噬骸骨最高仅可用于物品等级 ${bone.maxItemLevel} 的装备。`,
        `啃噬骸骨最高僅可用於物品等級 ${bone.maxItemLevel} 的裝備。`,
      );
    }
    if ([...state.prefixes, ...state.suffixes].some((a) => a.isDesecrated)) {
      return failValidation('already_desecrated', 'Item already has a Desecrated modifier.', '当前装备已拥有一条亵渎词缀（上限 1 条）。', '當前裝備已擁有一條褻瀆詞綴（上限 1 條）。');
    }
    const omens = getMatchingOmens('desecrate', activeOmenIds, ctx);
    for (const omen of omens) {
      if (omen.targetGroups && (!desGroup || !omen.targetGroups.includes(desGroup))) {
        return failValidation('omen_target_mismatch', `${omen.en} can only be used on weapons or jewellery.`, `${omen.zh}只能用于武器或饰品。`, `${omen.zhTw}只能用於武器或飾品。`);
      }
    }
    const forcedSide = omens.find((o) => o.addSide)?.addSide;
    const bossTag = omens.find((o) => o.desecrationTag)?.desecrationTag;
    const report = computePoolProbabilities(state, ctx, {
      pool: 'desecrated',
      allowedSides: forcedSide ? [forcedSide] : ['P', 'S'],
      minLevel: bone.minLevel,
      requiredDesecrationTag: bossTag,
    });
    if (report.totalWeight <= 0) {
      return failValidation('no_desecration_pool', 'No open slot or eligible Desecrated modifiers at this Item Level.', '当前空位或物品等级下没有可用的亵渎词缀。', '當前空位或物品等級下沒有可用的褻瀆詞綴。');
    }
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }

  if (action.kind === 'essence') {
    const essence = ctx.essenceById.get(action.id);
    if (!essence) return failValidation('unknown_essence', 'Unknown Essence.', '未知的精髓。', '未知的精髓。');
    const isHighReplace = essence.tier === 'perfect' || essence.tier === 'corrupted';

    if (!isHighReplace) {
      if (state.rarity !== 'MAGIC') {
        return failValidation('magic_only', 'Lesser, Normal, and Greater Essences can only be used on Magic items.', '次级、普通与高阶精髓只能用于魔法物品（升级为稀有）。', '次級、普通與高階精髓只能用於魔法物品（升級為稀有）。');
      }
      const resolved = resolveEssenceConcreteMod(essence, state, ctx);
      if (!resolved) {
        return failValidation('wrong_essence_slot', 'This Essence does not apply to the current item class or conflicts with existing attributes.', '该精髓不适用于当前装备分类，或词缀已存在冲突。', '該精髓不適用於當前裝備分類，或詞綴已存在衝突。');
      }
      if (getExistingModGroups(state).has(resolved.mod.g)) {
        return failValidation('essence_group_conflict', 'Item already has a modifier from the same family.', '当前装备已存在同族互斥词缀。', '當前裝備已存在同族互斥詞綴。');
      }
      const nextRareCaps = getAffixCapacities({ ...state, rarity: 'RARE' });
      const curCount = resolved.side === 'P' ? state.prefixes.length : state.suffixes.length;
      const maxCount = resolved.side === 'P' ? nextRareCaps.maxPrefixes : nextRareCaps.maxSuffixes;
      if (curCount >= maxCount) {
        return failValidation('no_side_space', 'No open slot on the required affix side.', '目标前/后缀位置已满。', '目標前/後綴位置已滿。');
      }
      return { valid: true, consumedOmenIds: [] };
    }

    // Perfect / Corrupted Essence on Rare item
    if (state.rarity !== 'RARE') {
      return failValidation('rare_only', 'Perfect and Corrupted Essences can only be used on Rare items.', '完美与腐化精髓只能用于稀有物品。', '完美與腐化精髓只能用於稀有物品。');
    }
    const craftedCount = [...state.prefixes, ...state.suffixes].filter((a) => a.isCrafted).length;
    if (craftedCount >= caps.maxCrafted) {
      return failValidation('crafted_cap', 'Item has reached its Perfect/Essence modifier limit.', '当前装备的高阶精髓/工艺词缀数量已达上限。', '當前裝備的高階精髓/工藝詞綴數量已達上限。');
    }
    const omens = getMatchingOmens('perfect_essence', activeOmenIds, ctx);
    const removeSide = omens.find((o) => o.removeSide)?.removeSide;
    const removable = getRemovableAffixes(state, { side: removeSide }).filter((cand) => {
      const resolved = resolveEssenceConcreteMod(essence, state, ctx, undefined, cand.uid);
      if (!resolved) return false;
      if (getExistingModGroups(state, cand.uid).has(resolved.mod.g)) return false;
      const pAfter = state.prefixes.filter((p) => p.uid !== cand.uid).length;
      const sAfter = state.suffixes.filter((s) => s.uid !== cand.uid).length;
      return resolved.side === 'P' ? pAfter < caps.maxPrefixes : sAfter < caps.maxSuffixes;
    });
    if (removable.length === 0) {
      return failValidation('no_valid_essence_swap', 'No removable modifier allows adding this Essence modifier without conflict.', '当前装备分类不支持该精髓，或在预兆与词缀位限制下无法置换。', '當前裝備分類不支援該精髓，或在預兆與詞綴位限制下無法置換。');
    }
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }

  if (action.kind !== 'currency') {
    return failValidation('unsupported_action', 'Unsupported crafting action.', '暂不支持该工艺操作。', '暫不支援該工藝操作。');
  }

  // Standard & Tiered Currencies
  const cur = ctx.meta.currencies.find((c) => c.id === action.id);
  if (!cur) return failValidation('unknown_currency', 'Unknown Currency.', '未知的通货。', '未知的通貨。');

  switch (cur.operation) {
    case 'transmute': {
      if (state.rarity !== 'NORMAL') {
        return failValidation('normal_only', 'Can only be used on Normal items.', '只能用于普通（白装）物品。', '只能用於普通（白裝）物品。');
      }
      const magicPreview = { ...state, rarity: 'MAGIC' as const };
      const report = computePoolProbabilities(magicPreview, ctx, { minLevel: cur.minLevel });
      if (report.totalWeight <= 0) {
        return failValidation('no_eligible_mod', `No eligible modifiers at Item Level ${state.itemLevel} (min level ${cur.minLevel}).`, `当前物等 ${state.itemLevel} 下没有满足最低等级 ${cur.minLevel} 的可用词缀。`, `當前物等 ${state.itemLevel} 下沒有滿足最低等級 ${cur.minLevel} 的可用詞綴。`);
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'augment': {
      if (state.rarity !== 'MAGIC') {
        return failValidation('magic_only', 'Can only be used on Magic items.', '只能用于魔法（蓝装）物品。', '只能用於魔法（藍裝）物品。');
      }
      const report = computePoolProbabilities(state, ctx, { minLevel: cur.minLevel });
      if (report.totalWeight <= 0) {
        return failValidation('no_space_or_mod', 'Magic item has no open affix slot or no eligible modifiers at this level.', '魔法物品词缀已满，或当前物等无满足条件的词缀。', '魔法物品詞綴已滿，或當前物等無滿足條件的詞綴。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'regal': {
      if (state.rarity !== 'MAGIC') {
        return failValidation('magic_only', 'Can only be used on Magic items.', '只能用于魔法（蓝装）物品。', '只能用於魔法（藍裝）物品。');
      }
      const omens = getMatchingOmens('regal', activeOmenIds, ctx);
      const homog = omens.some((o) => o.homogenising);
      const rarePreview = { ...state, rarity: 'RARE' as const };
      const report = computePoolProbabilities(rarePreview, ctx, {
        minLevel: cur.minLevel,
        ...(homog ? { homogenisingTags: getExistingModCategoryTags(state) } : {}),
      });
      if (report.totalWeight <= 0) {
        return failValidation('no_eligible_mod', 'No eligible modifiers can be added.', '当前条件下没有可添加的词缀。', '當前條件下沒有可添加的詞綴。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'exalt': {
      if (state.rarity !== 'RARE') {
        return failValidation('rare_only', 'Can only be used on Rare items.', '只能用于稀有（黄装）物品。', '只能用於稀有（黃裝）物品。');
      }
      const omens = getMatchingOmens('exalt', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.addSide);
      const countOmen = omens.find((o) => (o.addCount ?? 1) > 1);
      const catOmen = omens.find((o) => o.catalystWeightPerPct);
      const homog = omens.some((o) => o.homogenising);

      if (catOmen && state.catalystQuality <= 0) {
        return failValidation('omen_needs_catalyst', 'Omen of Catalysing Exaltation requires Catalyst Quality on the item.', '催化崇高之兆要求戒指或项链上拥有催化剂品质。', '催化崇高之兆要求戒指或項鍊上擁有催化劑品質。');
      }
      const neededSlots = countOmen?.addCount ?? 1;
      const openP = Math.max(0, caps.maxPrefixes - state.prefixes.length);
      const openS = Math.max(0, caps.maxSuffixes - state.suffixes.length);
      const availSlots = sideOmen ? (sideOmen.addSide === 'P' ? openP : openS) : openP + openS;
      if (availSlots < neededSlots) {
        return failValidation('no_open_slot', neededSlots > 1 ? 'Greater Exaltation requires at least 2 open affix slots.' : 'No open affix slot available.', neededSlots > 1 ? '强效崇高之兆需要至少 2 个可用词缀空位。' : '当前物品没有空余的词缀位置。', neededSlots > 1 ? '強效崇高之兆需要至少 2 個可用詞綴空位。' : '當前物品沒有空餘的詞綴位置。');
      }
      const catDef = state.catalystId ? ctx.meta.catalysts.find((c) => c.id === state.catalystId) : undefined;
      const report = computePoolProbabilities(state, ctx, {
        allowedSides: sideOmen ? [sideOmen.addSide!] : ['P', 'S'],
        minLevel: cur.minLevel,
        ...(catOmen && catDef ? { catalystMatchTags: catDef.matchTags, catalystMultiplier: 1 + state.catalystQuality * (catOmen.catalystWeightPerPct ?? 0.1) } : {}),
        ...(homog ? { homogenisingTags: getExistingModCategoryTags(state) } : {}),
      });
      if (report.totalWeight <= 0) {
        return failValidation('no_eligible_mod', 'No eligible modifiers match the active Omen / Item Level constraints.', '当前物等或激活预兆限制下没有可生成的词缀。', '當前物等或激活預兆限制下沒有可生成的詞綴。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'chaos': {
      if (state.rarity !== 'RARE') {
        return failValidation('rare_only', 'Can only be used on Rare items.', '只能用于稀有（黄装）物品。', '只能用於稀有（黃裝）物品。');
      }
      const omens = getMatchingOmens('chaos', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const whittling = omens.some((o) => o.removeLowestLevel);
      const removable = getRemovableAffixes(state, {
        side: sideOmen?.removeSide,
        lowestLevelOnly: whittling,
      }).filter((cand) => {
        const rep = computePoolProbabilities(state, ctx, { minLevel: cur.minLevel, excludeUid: cand.uid });
        return rep.totalWeight > 0;
      });
      if (removable.length === 0) {
        return failValidation('no_removable', 'No removable modifier under current Omen / Item Level rules.', '当前预兆或物等限制下没有可移除并重掷的非分裂词缀。', '當前預兆或物等限制下沒有可移除並重擲的非分裂詞綴。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'alchemy': {
      if (state.rarity !== 'NORMAL') {
        return failValidation('normal_only', 'Orb of Alchemy can only be used on Normal items.', '点金石只能用于普通（白装）物品。', '點金石只能用於普通（白裝）物品。');
      }
      const rareCaps = getAffixCapacities({ ...state, rarity: 'RARE' });
      if (rareCaps.maxPrefixes + rareCaps.maxSuffixes < 4) {
        return failValidation('alchemy_cap', 'Base item cannot hold 4 modifiers.', '当前底材词缀容量不足 4 条。', '當前基底詞綴容量不足 4 條。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'annul': {
      if (state.rarity === 'NORMAL') {
        return failValidation('magic_or_rare', 'Can only be used on Magic or Rare items.', '只能用于魔法或稀有物品。', '只能用於魔法或稀有物品。');
      }
      const omens = getMatchingOmens('annul', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const lightOmen = omens.some((o) => o.desecratedOnly);
      const removable = getRemovableAffixes(state, {
        side: sideOmen?.removeSide,
        desecratedOnly: lightOmen,
      });
      if (removable.length === 0) {
        return failValidation('no_removable', 'No removable modifier matches the active Omen.', '没有可被剥离的非分裂词缀（请检查激活的预兆）。', '沒有可被剝離的非分裂詞綴（請檢查激活的預兆）。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'divine': {
      const rerollable = [...state.prefixes, ...state.suffixes].filter((a) => !a.isFractured);
      if (rerollable.length === 0) {
        return failValidation('no_affix', 'No non-fractured explicit modifiers to reroll.', '没有可重掷数值的非分裂词缀。', '沒有可重擲數值的非分裂詞綴。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'fracture': {
      if (state.rarity !== 'RARE') {
        return failValidation('rare_only', 'Fracturing Orb requires a Rare item.', '破裂石只能用于稀有物品。', '破裂石只能用於稀有物品。');
      }
      const all = [...state.prefixes, ...state.suffixes];
      if (all.some((a) => a.isFractured)) {
        return failValidation('already_fractured', 'Item already has a Fractured modifier.', '当前物品已经有一条分裂锁定词缀。', '當前物品已經有一條分裂鎖定詞綴。');
      }
      if (all.length < 4) {
        return failValidation('fracture_count', 'Fracturing Orb requires at least 4 explicit modifiers.', '破裂石要求稀有物品至少拥有 4 条外延词缀。', '破裂石要求稀有物品至少擁有 4 條外延詞綴。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'socket': {
      if (state.socketLimit <= 0 || state.socketCount >= state.socketLimit) {
        return failValidation('socket_cap', 'Item is already at its socket limit.', '当前物品镶嵌孔数已达上限。', '當前物品鑲嵌孔數已達上限。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'quality': {
      if (state.itemClass === 'Ring' || state.itemClass === 'Amulet' || state.itemClass === 'Belt' || state.itemClass === 'Jewel') {
        return failValidation('no_base_quality', 'Use Catalysts for Rings and Amulets.', '饰品请使用催化剂提升品质。', '飾品請使用催化劑提升品質。');
      }
      if (state.quality >= 20) {
        return failValidation('quality_cap', 'Quality is already at 20%.', '基础品质已达 20%。', '基礎品質已達 20%。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    default:
      return failValidation('unsupported_currency', 'Unsupported currency operation.', '暂不支持该通货操作。', '暫不支援該通貨操作。');
  }
}

function appendAffixToState(next: CraftingItemState, inst: CraftedAffixInstance): void {
  if (inst.side === 'P') next.prefixes.push(inst);
  else next.suffixes.push(inst);
}

function removeAffixFromState(next: CraftingItemState, uid: string): CraftedAffixInstance | undefined {
  const pIdx = next.prefixes.findIndex((p) => p.uid === uid);
  if (pIdx >= 0) return next.prefixes.splice(pIdx, 1)[0];
  const sIdx = next.suffixes.findIndex((s) => s.uid === uid);
  if (sIdx >= 0) return next.suffixes.splice(sIdx, 1)[0];
  return undefined;
}

/**
 * Executes a validated crafting action deterministically using `rng`.
 */
export function applyCraftAction(
  state: CraftingItemState,
  action: CraftActionPayload,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
  rng: CraftRng = Math.random,
): CraftExecutionResult {
  const validation = validateCraftAction(state, action, activeOmenIds, ctx);
  if (!validation.valid) {
    return {
      ok: false,
      nextState: state,
      validation,
      remainingOmenIds: [...activeOmenIds],
      logEn: validation.reasonEn ?? 'Invalid action',
      logZh: validation.reasonZh ?? '操作无效',
      logZhTw: validation.reasonZhTw ?? '操作無效',
      addedAffixes: [],
      removedAffixes: [],
      consumedMaterials: {},
    };
  }

  const next = cloneItemState(state);
  const consumedSet = new Set(validation.consumedOmenIds);
  const remainingOmenIds = activeOmenIds.filter((id) => !consumedSet.has(id));
  const consumedMaterials: Record<string, number> = {};
  for (const oid of validation.consumedOmenIds) {
    consumedMaterials[oid] = (consumedMaterials[oid] ?? 0) + 1;
  }

  const addedAffixes: CraftedAffixInstance[] = [];
  const removedAffixes: CraftedAffixInstance[] = [];

  if (action.kind === 'reveal') {
    const pending = next.pendingDesecration!;
    const report = computePoolProbabilities(
      { ...next, pendingDesecration: undefined },
      ctx,
      {
        pool: 'desecrated',
        allowedSides: [pending.side],
        minLevel: pending.minLevel,
        requiredDesecrationTag: pending.desecrationTag,
      },
    );
    const drawn = sampleDistinctRevealChoices(report, rng, 3).map((cand) =>
      instantiateRolledMod(cand.mod, cand.side, rng, { tierRank: cand.tierRank, isDesecrated: true }),
    );
    const echoActive = validation.consumedOmenIds.includes('OmenofAbyssalEchoes');
    next.pendingDesecration = {
      ...pending,
      revealedChoices: drawn,
      rerollsRemaining: echoActive ? 1 : 0,
    };
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `Well of Souls revealed ${drawn.length} Desecrated choices.`,
      logZh: `灵魂之井揭露了 ${drawn.length} 条候选亵渎词缀。`,
      logZhTw: `靈魂之井揭露了 ${drawn.length} 條候選褻瀆詞綴。`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'reroll_reveal') {
    const pending = next.pendingDesecration!;
    const report = computePoolProbabilities(
      { ...next, pendingDesecration: undefined },
      ctx,
      {
        pool: 'desecrated',
        allowedSides: [pending.side],
        minLevel: pending.minLevel,
        requiredDesecrationTag: pending.desecrationTag,
      },
    );
    const drawn = sampleDistinctRevealChoices(report, rng, 3).map((cand) =>
      instantiateRolledMod(cand.mod, cand.side, rng, { tierRank: cand.tierRank, isDesecrated: true }),
    );
    next.pendingDesecration = {
      ...pending,
      revealedChoices: drawn,
      rerollsRemaining: Math.max(0, pending.rerollsRemaining - 1),
    };
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: 'Rerolled Desecrated choices via Omen of Abyssal Echoes.',
      logZh: '触发深渊回响之兆，重新抽取了三条亵渎候选词缀。',
      logZhTw: '觸發深淵迴響之兆，重新抽取了三條褻瀆候選詞綴。',
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'pick_reveal') {
    const chosen = next.pendingDesecration!.revealedChoices![action.choiceIndex]!;
    delete next.pendingDesecration;
    appendAffixToState(next, chosen);
    addedAffixes.push(chosen);
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `Selected Desecrated modifier: ${chosen.enLines.join(' / ')}`,
      logZh: `选定亵渎词缀：${chosen.zhLines.join(' / ')}`,
      logZhTw: `選定褻瀆詞綴：${chosen.zhTwLines.join(' / ')}`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'catalyst') {
    const cat = ctx.meta.catalysts.find((c) => c.id === action.id)!;
    const maxCap = next.implicits.some((l) => /Maximum Quality/i.test(l)) ? 40 : 20;
    const step = action.amount ?? 20;
    if (next.catalystId !== cat.id) {
      next.catalystId = cat.id;
      next.catalystTag = cat.qualityTag;
      next.catalystQuality = Math.min(maxCap, step);
    } else {
      next.catalystQuality = Math.min(maxCap, next.catalystQuality + step);
    }
    const unitsUsed = Math.max(1, Math.ceil(step / 5));
    consumedMaterials[cat.id] = unitsUsed;
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `Applied ${cat.en} -> ${next.catalystQuality}% (${cat.qualityTag}).`,
      logZh: `使用${cat.zh}，催化品质提升至 ${next.catalystQuality}%。`,
      logZhTw: `使用${cat.zhTw}，催化品質提升至 ${next.catalystQuality}%。`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'flux') {
    const flux = ctx.meta.fluxes.find((f) => f.id === action.id)!;
    consumedMaterials[flux.id] = 1;
    const targetGroupMap = {
      fire: 'FireResistance',
      cold: 'ColdResistance',
      lightning: 'LightningResistance',
      chaos: 'ChaosResistance',
    } as const;
    const targetGroup = targetGroupMap[flux.targetResist];
    const sourceGroups = new Set(['FireResistance', 'ColdResistance', 'LightningResistance']);
    sourceGroups.delete(targetGroup);

    const oldAffix = [...next.prefixes, ...next.suffixes].find(
      (a) => !a.isFractured && sourceGroups.has(a.group),
    )!;
    removeAffixFromState(next, oldAffix.uid);
    removedAffixes.push(oldAffix);

    const baseEntry = ctx.bases[next.baseName];
    const baseTagList = baseEntry?.tags ?? baseEntry?.craftTags ?? [];
    const pool = resolvePrimaryModPool(next.itemClass, baseTagList);
    const baseTags = new Set<string>(baseTagList);
    baseTags.add('default');
    const tierMap = buildBaseTierRankMap(pool, baseTags, ctx);
    const targetTiers = ctx.mods
      .filter((m) => m.p === pool && m.g === targetGroup && m.lv <= next.itemLevel)
      .sort((a, b) => (tierMap.get(a.id) ?? 99) - (tierMap.get(b.id) ?? 99));
    const desiredRank = oldAffix.tierRank ?? 1;
    const chosenMod =
      targetTiers.find((m) => (tierMap.get(m.id) ?? 1) >= desiredRank) ??
      targetTiers[targetTiers.length - 1] ??
      ctx.mods.find((m) => m.p === pool && m.g === targetGroup)!;
    const newInst = instantiateRolledMod(chosenMod, 'S', rng, {
      tierRank: tierMap.get(chosenMod.id) ?? 1,
    });
    appendAffixToState(next, newInst);
    addedAffixes.push(newInst);

    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `${flux.en}: converted ${oldAffix.enLines[0]} -> ${newInst.enLines[0]}`,
      logZh: `${flux.zh}：将「${oldAffix.zhLines[0]}」转换为「${newInst.zhLines[0]}」`,
      logZhTw: `${flux.zhTw}：將「${oldAffix.zhTwLines[0]}」轉換為「${newInst.zhTwLines[0]}」`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'bone') {
    const bone = ctx.meta.bones.find((b) => b.id === action.id)!;
    consumedMaterials[bone.id] = 1;
    const omens = getMatchingOmens('desecrate', activeOmenIds, ctx);
    const forcedSide = omens.find((o) => o.addSide)?.addSide;
    const bossTag = omens.find((o) => o.desecrationTag)?.desecrationTag;
    const report = computePoolProbabilities(next, ctx, {
      pool: 'desecrated',
      allowedSides: forcedSide ? [forcedSide] : ['P', 'S'],
      minLevel: bone.minLevel,
      requiredDesecrationTag: bossTag,
    });
    let side: 'P' | 'S' = 'P';
    if (forcedSide) {
      side = forcedSide;
    } else if (report.prefixWeight > 0 && report.suffixWeight > 0) {
      side = rng() < report.prefixProbability ? 'P' : 'S';
    } else {
      side = report.prefixWeight > 0 ? 'P' : 'S';
    }
    next.pendingDesecration = {
      boneId: bone.id,
      side,
      minLevel: bone.minLevel,
      ...(bossTag ? { desecrationTag: bossTag } : {}),
      rerollsRemaining: 0,
    };
    const sideZh = side === 'P' ? '前缀' : '后缀';
    const sideTw = side === 'P' ? '前綴' : '後綴';
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `${bone.en}: added unrevealed Desecrated ${side === 'P' ? 'Prefix' : 'Suffix'}. Click Reveal to pick 1 of 3.`,
      logZh: `${bone.zh}：添加了待揭露的深渊${sideZh}，请点击「揭露词缀」进行三选一。`,
      logZhTw: `${bone.zhTw}：添加了待揭露的深淵${sideTw}，請點擊「揭露詞綴」進行三選一。`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'essence') {
    const essence = ctx.essenceById.get(action.id)!;
    consumedMaterials[essence.id] = 1;
    const isHighReplace = essence.tier === 'perfect' || essence.tier === 'corrupted';
    if (!isHighReplace) {
      next.rarity = 'RARE';
      const resolved = resolveEssenceConcreteMod(essence, next, ctx, rng)!;
      const inst = instantiateRolledMod(resolved.mod, resolved.side, rng, { tierRank: 1 });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${essence.en}: upgraded to Rare & added ${inst.enLines.join(' / ')}`,
        logZh: `${essence.zh ?? essence.en}：升级为稀有并添加「${inst.zhLines.join(' / ')}」`,
        logZhTw: `${essence.zhTw ?? essence.en}：升級為稀有並添加「${inst.zhTwLines.join(' / ')}」`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }

    const omens = getMatchingOmens('perfect_essence', activeOmenIds, ctx);
    const removeSide = omens.find((o) => o.removeSide)?.removeSide;
    const caps = getAffixCapacities(next);
    const candidates = getRemovableAffixes(next, { side: removeSide }).filter((cand) => {
      const resolved = resolveEssenceConcreteMod(essence, next, ctx, undefined, cand.uid);
      if (!resolved) return false;
      if (getExistingModGroups(next, cand.uid).has(resolved.mod.g)) return false;
      const pAfter = next.prefixes.filter((p) => p.uid !== cand.uid).length;
      const sAfter = next.suffixes.filter((s) => s.uid !== cand.uid).length;
      return resolved.side === 'P' ? pAfter < caps.maxPrefixes : sAfter < caps.maxSuffixes;
    });
    const victim = candidates[Math.floor(rng() * candidates.length)]!;
    removeAffixFromState(next, victim.uid);
    removedAffixes.push(victim);

    const resolved = resolveEssenceConcreteMod(essence, next, ctx, rng)!;
    const inst = instantiateRolledMod(resolved.mod, resolved.side, rng, {
      tierRank: 1,
      isCrafted: true,
    });
    appendAffixToState(next, inst);
    addedAffixes.push(inst);

    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `${essence.en}: removed ${victim.enLines[0]} -> added ${inst.enLines[0]}`,
      logZh: `${essence.zh ?? essence.en}：移除「${victim.zhLines[0]}」，添加「${inst.zhLines[0]}」`,
      logZhTw: `${essence.zhTw ?? essence.en}：移除「${victim.zhTwLines[0]}」，添加「${inst.zhTwLines[0]}」`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind !== 'currency') {
    return {
      ok: false,
      nextState: state,
      validation: failValidation('unsupported_action', 'Unsupported crafting action.', '暂不支持该工艺操作。', '暫不支援該工藝操作。'),
      remainingOmenIds: [...activeOmenIds],
      logEn: 'Unsupported crafting action.',
      logZh: '暂不支持该工艺操作。',
      logZhTw: '暫不支援該工藝操作。',
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  // Standard & Tiered Currencies
  const cur = ctx.meta.currencies.find((c) => c.id === action.id)!;
  consumedMaterials[cur.id] = 1;

  switch (cur.operation) {
    case 'transmute': {
      next.rarity = 'MAGIC';
      const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'augment': {
      const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'regal': {
      const omens = getMatchingOmens('regal', activeOmenIds, ctx);
      const homog = omens.some((o) => o.homogenising);
      const existingTags = homog ? getExistingModCategoryTags(next) : undefined;
      next.rarity = 'RARE';
      const report = computePoolProbabilities(next, ctx, {
        minLevel: cur.minLevel,
        ...(existingTags ? { homogenisingTags: existingTags } : {}),
      });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'exalt': {
      const omens = getMatchingOmens('exalt', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.addSide);
      const countOmen = omens.find((o) => (o.addCount ?? 1) > 1);
      const catOmen = omens.find((o) => o.catalystWeightPerPct);
      const homog = omens.some((o) => o.homogenising);
      const catDef = next.catalystId ? ctx.meta.catalysts.find((c) => c.id === next.catalystId) : undefined;
      const catMult =
        catOmen && catDef && next.catalystQuality > 0
          ? 1 + next.catalystQuality * (catOmen.catalystWeightPerPct ?? 0.1)
          : 1;

      const slams = countOmen?.addCount ?? 1;
      for (let i = 0; i < slams; i += 1) {
        const homogTags = homog ? getExistingModCategoryTags(next) : undefined;
        const report = computePoolProbabilities(next, ctx, {
          allowedSides: sideOmen ? [sideOmen.addSide!] : ['P', 'S'],
          minLevel: cur.minLevel,
          ...(catMult > 1 && catDef ? { catalystMatchTags: catDef.matchTags, catalystMultiplier: catMult } : {}),
          ...(homogTags ? { homogenisingTags: homogTags } : {}),
        });
        const picked = sampleFromPoolReport(report, rng);
        if (!picked) break;
        const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
        appendAffixToState(next, inst);
        addedAffixes.push(inst);
      }
      if (catOmen) {
        next.catalystQuality = 0;
        delete next.catalystId;
        delete next.catalystTag;
      }
      break;
    }
    case 'chaos': {
      const omens = getMatchingOmens('chaos', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const whittling = omens.some((o) => o.removeLowestLevel);
      const removable = getRemovableAffixes(next, {
        side: sideOmen?.removeSide,
        lowestLevelOnly: whittling,
      }).filter((cand) => {
        const rep = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel, excludeUid: cand.uid });
        return rep.totalWeight > 0;
      });
      const victim = removable[Math.floor(rng() * removable.length)]!;
      removeAffixFromState(next, victim.uid);
      removedAffixes.push(victim);

      const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'alchemy': {
      next.rarity = 'RARE';
      for (let i = 0; i < 4; i += 1) {
        const report = computePoolProbabilities(next, ctx, { minLevel: 0 });
        const picked = sampleFromPoolReport(report, rng);
        if (!picked) break;
        const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
        appendAffixToState(next, inst);
        addedAffixes.push(inst);
      }
      break;
    }
    case 'annul': {
      const omens = getMatchingOmens('annul', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const lightOmen = omens.some((o) => o.desecratedOnly);
      const removable = getRemovableAffixes(next, {
        side: sideOmen?.removeSide,
        desecratedOnly: lightOmen,
      });
      const victim = removable[Math.floor(rng() * removable.length)]!;
      removeAffixFromState(next, victim.uid);
      removedAffixes.push(victim);
      break;
    }
    case 'divine': {
      next.prefixes = next.prefixes.map((p) => rerollAffixValues(p, ctx.modById.get(p.modId), rng));
      next.suffixes = next.suffixes.map((s) => rerollAffixValues(s, ctx.modById.get(s.modId), rng));
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en}: rerolled values of non-fractured modifiers.`,
        logZh: `${cur.zh}：重置了所有非分裂外延词缀的数值。`,
        logZhTw: `${cur.zhTw}：重置了所有非分裂外延詞綴的數值。`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
    case 'fracture': {
      const all = [...next.prefixes, ...next.suffixes];
      const pick = all[Math.floor(rng() * all.length)]!;
      pick.isFractured = true;
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en}: fractured "${pick.enLines[0]}"!`,
        logZh: `${cur.zh}：成功分裂锁定「${pick.zhLines[0]}」！`,
        logZhTw: `${cur.zhTw}：成功分裂鎖定「${pick.zhTwLines[0]}」！`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
    case 'socket': {
      next.socketCount = Math.min(next.socketLimit, next.socketCount + 1);
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en}: sockets increased to ${next.socketCount}/${next.socketLimit}.`,
        logZh: `${cur.zh}：镶嵌孔提升至 ${next.socketCount}/${next.socketLimit}。`,
        logZhTw: `${cur.zhTw}：鑲嵌孔提升至 ${next.socketCount}/${next.socketLimit}。`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
    case 'quality': {
      next.quality = 20;
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en}: base Quality set to 20%.`,
        logZh: `${cur.zh}：基础品质已提升至 20%。`,
        logZhTw: `${cur.zhTw}：基礎品質已提升至 20%。`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
  }

  const addTextEn = addedAffixes.map((a) => a.enLines[0]).join('; ');
  const addTextZh = addedAffixes.map((a) => a.zhLines[0]).join('；');
  const addTextTw = addedAffixes.map((a) => a.zhTwLines[0]).join('；');
  const remTextEn = removedAffixes.map((a) => a.enLines[0]).join('; ');
  const remTextZh = removedAffixes.map((a) => a.zhLines[0]).join('；');
  const remTextTw = removedAffixes.map((a) => a.zhTwLines[0]).join('；');

  const logEn =
    removedAffixes.length > 0 && addedAffixes.length > 0
      ? `${cur.en}: removed "${remTextEn}" -> added "${addTextEn}"`
      : addedAffixes.length > 0
        ? `${cur.en}: added "${addTextEn}"`
        : `${cur.en}: removed "${remTextEn}"`;
  const logZh =
    removedAffixes.length > 0 && addedAffixes.length > 0
      ? `${cur.zh}：移除「${remTextZh}」→ 添加「${addTextZh}」`
      : addedAffixes.length > 0
        ? `${cur.zh}：添加「${addTextZh}」`
        : `${cur.zh}：移除「${remTextZh}」`;
  const logZhTw =
    removedAffixes.length > 0 && addedAffixes.length > 0
      ? `${cur.zhTw}：移除「${remTextTw}」→ 添加「${addTextTw}」`
      : addedAffixes.length > 0
        ? `${cur.zhTw}：添加「${addTextTw}」`
        : `${cur.zhTw}：移除「${remTextTw}」`;

  return {
    ok: true,
    nextState: next,
    validation,
    remainingOmenIds,
    logEn,
    logZh,
    logZhTw,
    addedAffixes,
    removedAffixes,
    consumedMaterials,
  };
}
