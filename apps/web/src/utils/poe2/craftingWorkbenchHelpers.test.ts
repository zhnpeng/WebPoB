import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  applyCraftAction, buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  createFormulaStarterItem, exportCraftingItemToCore, extractTargetsFromItemState, instantiateRolledMod, POE2_CRAFT_FORMULA_RECIPES,
  type CraftDataContext, type CraftingItemState,
} from '@webpob/craft';
import { resolveItemEffectiveStats } from '@webpob/calc/localItem';
import { computePinnedTargetHitOdds } from './craftActionHighlight';
import { craftingCurrencies } from './craftingGuide';
import {
  affixRollRanges, computeUnavailableModGroups, getCompactOmenTag, groupCraftCurrencies, groupCraftOmens,
  hasPoe1OnlyItemMarkers, isLikelyPoe2ItemClipboardText, isOmenRelevantToItem, listAffixTierOptions,
  readQuickCraftPaste, switchAffixTier, unavailableModReason, updateAffixRollValues, workbenchPoolPreview,
} from './craftingWorkbenchHelpers';

let ctx: CraftDataContext;
let ring: CraftingItemState;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL('../../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  ctx = buildCraftDataContext()!;
  ring = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'RARE', itemLevel: 82 });
});

function roll(group: string, index = 0) {
  const report = computePoolProbabilities(ring, ctx);
  const tier = [...report.prefixGroups, ...report.suffixGroups].find(g => g.group === group)!.tiers[index]!;
  return instantiateRolledMod(tier.mod, tier.side, () => 0, { tierRank: tier.tierRank });
}

describe('crafting material shelves', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('groups each material exactly once in %s', locale => {
    const currencies = craftingCurrencies(ctx);
    const groups = groupCraftCurrencies(currencies, locale);
    expect(groups.map(g => g.id)).toEqual(['upgrade', 'sculpt', 'finish']);
    const ids = groups.flatMap(g => g.items.map(c => c.id));
    expect(ids.sort()).toEqual(currencies.map(c => c.id).sort());
    expect(new Set(ids).size).toBe(ids.length);
    expect(groups[0].items.some(c => c.operation === 'alchemy')).toBe(true);
    expect(groups[2].items.some(c => c.operation === 'socket')).toBe(true);
    const omens = groupCraftOmens(ctx.meta.omens, locale);
    expect(omens.map(g => g.id)).toEqual(['exalt', 'chaos_annul', 'desecrate', 'other']);
    const items = omens.flatMap(g => g.items);
    expect(items.map(o => o.id).sort()).toEqual(ctx.meta.omens.map(o => o.id).sort());
    expect(new Set(items.map(o => o.id)).size).toBe(items.length);
    const tags = items.map(o => getCompactOmenTag(o, locale));
    expect(new Set(tags).size).toBe(items.length);
    for (const tag of tags) {
      expect(tag).toMatch(/^[^\[\]|]{2,5}$/);
      if (locale !== 'en') expect(tag).not.toMatch(/[a-z]/i);
    }
  });

  it('checks the trigger, available side and pending reveal', () => {
    const relevant = (id: string, item: CraftingItemState) =>
      isOmenRelevantToItem(ctx.meta.omens.find(o => o.id === id)!, item, ctx);
    expect(relevant('OmenofSinistralAlchemy', { ...ring, rarity: 'NORMAL' })).toBe(true);
    expect(relevant('OmenofSinistralAlchemy', ring)).toBe(false);
    expect(relevant('OmenofSinistralAlchemy', { ...ring, rarity: 'MAGIC' })).toBe(true);
    expect(relevant('OmenofDextralCoronation', { ...ring, rarity: 'MAGIC' })).toBe(true);
    expect(relevant('OmenofDextralCoronation', ring)).toBe(false);
    expect(relevant('OmenofSinistralExaltation', ring)).toBe(true);
    expect(relevant('OmenofLight', ring)).toBe(false);
    expect(relevant('OmenofLight', { ...ring, prefixes: [{ ...roll('IncreasedLife'), isDesecrated: true }] })).toBe(true);
    const pending = { ...ring, pendingDesecration: { boneId: 'bone', side: 'P' as const, minLevel: 0, rerollsRemaining: 0 } };
    expect(relevant('OmenofLight', pending)).toBe(false);
    expect(relevant('OmenofAbyssalEchoes', pending)).toBe(true);
    expect(relevant('OmenofRecombination', pending)).toBe(false);
    expect(relevant('OmenofRecombination', ring)).toBe(true);
  });

  it('recognizes clipboard headers only at the start of item text', () => {
    for (const header of ['Item Class: Rings', 'Rarity: Normal', '稀有度：普通', '物品类别: 戒指', '物品種類：戒指', '物品稀有度: 魔法']) {
      expect(isLikelyPoe2ItemClipboardText('  ' + header + '\r\nGold Ring\r\n--------')).toBe(true);
    }
    for (const text of ['', 'hello', 'Try Rarity: Rare', 'https://example.test/item?Rarity:Rare', 'Split', 'Shaper Item']) {
      expect(isLikelyPoe2ItemClipboardText(text)).toBe(false);
      expect(readQuickCraftPaste(text, 'en', ctx)).toBeNull();
    }
  });
});

describe('inline affix editing', () => {
  it('preserves flags and identity, shows the current over-level tier and clamps multiple ranges', () => {
    const affix = { ...roll('PhysicalDamage', 1), isFractured: true, isDesecrated: true, isCrafted: true };
    const item = { ...ring, prefixes: [affix] };
    const options = listAffixTierOptions(affix, item, ctx);
    expect(options.map(t => t.tierRank)).toEqual(options.map((_, index) => index + 1));
    const top = options[0]!;
    const changed = switchAffixTier(item, affix.uid, top.mod, top.tierRank, ctx);
    const updated = changed.prefixes[0]!;
    expect(updated).toMatchObject({ modId: top.mod.id, tierRank: 1, uid: affix.uid, pool: affix.pool,
      isFractured: true, isDesecrated: true, isCrafted: true, rolls: [16, 27] });
    expect(item.prefixes[0]).toBe(affix);
    expect(affix.modId).not.toBe(updated.modId);
    const legacy = listAffixTierOptions(updated, { ...changed, itemLevel: 1 }, ctx);
    expect(legacy[0]?.mod.id).toBe(updated.modId);
    expect(legacy.slice(1).every(t => t.mod.lv <= 1)).toBe(true);
    const clamped = updateAffixRollValues(changed, affix.uid, [-20, 999], ctx).prefixes[0]!;
    expect(clamped.rolls).toEqual([12, 32]);
    expect(clamped.isFractured && clamped.isDesecrated).toBe(true);
    for (const lines of [clamped.enLines, clamped.zhLines, clamped.zhTwLines]) {
      expect(lines.join(' ')).toMatch(/12.*32/);
      expect(lines.join(' ')).not.toMatch(/[\[\]|]/);
    }
    expect(clamped.zhLines.join('')).toMatch(/物理/);
    expect(clamped.zhTwLines.join('')).toMatch(/物理/);
  });

  it('keeps a concrete Essence attribute when several attributes share a template ID', () => {
    const { report } = workbenchPoolPreview(ring, ctx, 'essence', 'S', 0, []);
    const tier = report.suffixGroups.find(group => group.group === 'Dexterity')!.tiers
      .find(t => t.mod.id === 'EssenceDisplayAttributes1')!;
    const affix = instantiateRolledMod(tier.mod, 'S', () => 0, { isCrafted: true });
    const next = updateAffixRollValues({ ...ring, suffixes: [affix] }, affix.uid, [999], ctx).suffixes[0]!;
    expect(next.rolls[0]).toBeGreaterThan(affix.rolls[0]!);
    expect(next.enLines[0]).toContain('Dexterity');
    expect(next.zhLines[0]).toContain('敏捷');
  });

  it('respects decimal precision and leaves a missing UID alone', () => {
    const affix = roll('LifeRegeneration');
    const item = { ...ring, suffixes: [affix] };
    expect(affixRollRanges(ctx.modById.get(affix.modId)!)[0]?.step).toBe(0.1);
    expect(updateAffixRollValues(item, affix.uid, [15.67], ctx).suffixes[0]?.rolls).toEqual([15.7]);
    expect(updateAffixRollValues(item, 'missing', [11], ctx)).toBe(item);
  });
});

describe('unavailable families', () => {
  it('shows identical Alloy actions and reasons in the combined Essence catalogue and Alloy tab', () => {
    const recipe = POE2_CRAFT_FORMULA_RECIPES.find(r => r.id === 'gloves-melee-plus2-eldra-endgame')!;
    const gloves = createFormulaStarterItem(recipe, ctx);
    expect(gloves.suffixes).toHaveLength(3);
    const empty = createBlankCraftingItem('Sirenscale Gloves', ctx, { itemLevel: 82, rarity: 'NORMAL' });
    const prefixOnly = { ...gloves, suffixes: [] };
    for (const [item, omens, expected] of [
      [empty, [], 'alloy_blocked'],
      [prefixOnly, ['OmenofDextralCrystallisation'], 'omen_blocked'],
      [gloves, [], 'available'],
    ] as const) {
      const entries = (mode: 'essence' | 'alloy') => {
        const { report, blocked } = workbenchPoolPreview(item, ctx, mode, 'ALL', 0, omens, undefined, true);
        const available = [...report.prefixGroups, ...report.suffixGroups].flatMap(group =>
          group.tiers.filter(t => t.mod.p === 'alloy').map(t => ({ id: t.mod.id, reason: 'available' })));
        const unavailable = blocked.flatMap(group => group.tiers.filter(t => t.mod.p === 'alloy').map(t => ({
          id: t.mod.id, reason: group.reason,
          messages: (['en', 'zh-CN', 'zh-TW'] as const).map(locale => unavailableModReason(group, locale)),
        })));
        return [...available, ...unavailable].sort((a, b) => a.id.localeCompare(b.id));
      };
      const alloys = entries('alloy');
      expect(alloys).toHaveLength(7);
      expect(alloys.every(a => a.reason === expected)).toBe(true);
      expect(entries('essence')).toEqual(alloys);
    }
  });

  it('separates occupied families, full sides, required levels and cutoff exclusions', () => {
    const item = { ...ring, prefixes: [roll('IncreasedLife'), roll('IncreasedMana'), roll('SpellDamage')] };
    const blocked = computeUnavailableModGroups(item, ctx, 'normal', 'ALL', 0, []);
    expect(blocked.find(g => g.group === 'IncreasedLife')?.reason).toBe('occupied');
    expect(blocked.find(g => g.group === 'MinionLife')?.reason).toBe('side_full');
    expect(blocked.every(g => g.side === 'P')).toBe(true);
    const low = { ...ring, itemLevel: 10 };
    const level = computeUnavailableModGroups(low, ctx, 'normal', 'S', 0, []).find(g => g.group === 'ChaosResistance')!;
    expect(level).toMatchObject({ reason: 'ilvl_too_low', requiredIlvl: 16 });
    expect(unavailableModReason(level, 'zh-CN')).toContain('iLvl 16');
    const cutoff = computeUnavailableModGroups(low, ctx, 'normal', 'P', 35, []);
    expect(cutoff.find(g => g.group === 'IncreasedLife')?.reason).toBe('min_level_cutoff');
    expect(computeUnavailableModGroups(ring, ctx, 'normal', 'P', 70, []).some(g => g.group === 'IncreasedLife')).toBe(false);
  });

  it('distinguishes the crafted limit from a boss restriction and never lists an available family twice', () => {
    const item = { ...ring, prefixes: [{ ...roll('IncreasedLife'), isCrafted: true }] };
    const crafted = computeUnavailableModGroups(item, ctx, 'essence', 'ALL', 0, []);
    expect(crafted.some(g => g.reason === 'crafted_limit')).toBe(true);
    const { report, blocked } = workbenchPoolPreview(ring, ctx, 'desecrated', 'ALL', 0, ['OmenoftheLiege'], undefined, true);
    expect(blocked.some(g => g.reason === 'desecrate_blocked')).toBe(true);
    const groups = [...report.prefixGroups, ...report.suffixGroups, ...blocked];
    expect(new Set(groups.map(g => g.side + g.group)).size).toBe(groups.length);
  });

  it('keeps legal Bloodmark, Corrupted Essence, and Alloy replacements available on full-suffix Sirenscale Gloves and blocks illegal Bloodmark states', () => {
    const glovesRecipe = POE2_CRAFT_FORMULA_RECIPES.find(r => r.id === 'gloves-melee-plus2-eldra-endgame')!;
    const gloves = createFormulaStarterItem(glovesRecipe, ctx);
    const blood = workbenchPoolPreview(gloves, ctx, 'bloodforged', 'ALL', 0, [], undefined, true);
    expect(blood.blocked.some(g => g.group === 'ModType:13028')).toBe(false);
    expect(blood.report.suffixGroups.some(g => g.group === 'ModType:13028')).toBe(true);

    // Zero suffixes (`invalid_mark_affix`) and one fractured suffix (`already_fractured`) must expose
    // ZERO available Bloodforged families and classify all four (including ModType:13028) as blocked.
    const noSuffixGloves: CraftingItemState = { ...gloves, suffixes: [] };
    const noSuffixBlood = workbenchPoolPreview(noSuffixGloves, ctx, 'bloodforged', 'ALL', 0, [], undefined, true);
    expect(noSuffixBlood.report.suffixGroups).toHaveLength(0);
    expect(noSuffixBlood.blocked.some(g => g.group === 'ModType:13028' && g.reason === 'bloodmark_blocked')).toBe(true);

    const fracturedSuffixGloves: CraftingItemState = {
      ...gloves,
      suffixes: [{ ...gloves.suffixes[0]!, isFractured: true }],
    };
    const fracturedBlood = workbenchPoolPreview(fracturedSuffixGloves, ctx, 'bloodforged', 'ALL', 0, [], undefined, true);
    expect(fracturedBlood.report.suffixGroups).toHaveLength(0);
    expect(fracturedBlood.blocked.some(g => g.group === 'ModType:13028' && g.reason === 'bloodmark_blocked')).toBe(true);
    expect(unavailableModReason(fracturedBlood.blocked[0]!, 'en')).toContain('Bloodmark');
    expect(unavailableModReason(fracturedBlood.blocked[0]!, 'zh-CN')).toContain('鲜血印记');

    // One unfractured suffix remains legally markable.
    const oneSuffixGloves: CraftingItemState = { ...gloves, suffixes: [gloves.suffixes[0]!] };
    const oneSuffixBlood = workbenchPoolPreview(oneSuffixGloves, ctx, 'bloodforged', 'ALL', 0, [], undefined, true);
    expect(oneSuffixBlood.report.suffixGroups.some(g => g.group === 'ModType:13028')).toBe(true);

    const ess = workbenchPoolPreview(gloves, ctx, 'essence', 'ALL', 0, [], undefined, true);
    expect(ess.blocked.some(g => g.tiers.some(t => t.mod.id === 'EssenceGlovesDoubleSocketEffect1' || t.mod.id === 'AlloyAttackAreaOfEffect1'))).toBe(false);

    const alloyBefore = workbenchPoolPreview(gloves, ctx, 'alloy', 'ALL', 0, [], undefined, true);
    expect(alloyBefore.blocked.some(g => g.tiers.some(t => t.mod.id === 'AlloyAttackAreaOfEffect1'))).toBe(false);

    // Empty Normal, Magic, and Rare Sirenscale Gloves with no active Omens must report `alloy_blocked`,
    // never `omen_blocked`; an active Crystallisation omen blocking an otherwise-legal Rare reports `omen_blocked`.
    for (const rarity of ['NORMAL', 'MAGIC', 'RARE'] as const) {
      const emptyGloves = createBlankCraftingItem('Sirenscale Gloves', ctx, { itemLevel: 82, rarity });
      const emptyAlloy = workbenchPoolPreview(emptyGloves, ctx, 'alloy', 'ALL', 0, [], undefined, true);
      expect([...emptyAlloy.report.prefixGroups, ...emptyAlloy.report.suffixGroups], rarity).toHaveLength(0);
      expect(emptyAlloy.blocked.length, rarity).toBeGreaterThan(0);
      expect(emptyAlloy.blocked.every(g => g.reason === 'alloy_blocked'), rarity).toBe(true);
      expect(unavailableModReason(emptyAlloy.blocked[0]!, 'en')).toContain('Rare');
      expect(unavailableModReason(emptyAlloy.blocked[0]!, 'zh-CN')).toContain('稀有');
      expect(unavailableModReason(emptyAlloy.blocked[0]!, 'zh-TW')).toContain('稀有');
    }
    const prefixOnlyGloves: CraftingItemState = { ...gloves, suffixes: [] };
    const omenBlockedAlloy = workbenchPoolPreview(
      prefixOnlyGloves, ctx, 'alloy', 'ALL', 0, ['OmenofDextralCrystallisation'], undefined, true,
    );
    expect(omenBlockedAlloy.blocked.some(g => g.reason === 'omen_blocked')).toBe(true);

    const applied = applyCraftAction(gloves, { kind: 'alloy', modId: 'AlloyAttackAreaOfEffect1' }, [], ctx, () => 0.5);
    expect(applied.ok).toBe(true);
    const alloyAfter = workbenchPoolPreview(applied.nextState, ctx, 'alloy', 'ALL', 0, [], undefined, true);
    expect(alloyAfter.blocked.some(g => g.tiers.some(t => t.mod.id === 'AlloyDamagingAilmentDuration1'))).toBe(false);
    expect([...alloyAfter.report.prefixGroups, ...alloyAfter.report.suffixGroups].some(g =>
      g.tiers.some(t => t.mod.id === 'AlloyDamagingAilmentDuration1'))).toBe(true);
  });

  it('matches actual engine legality in isOmenRelevantToItem for Alchemy, Light, and Recombination', () => {
    const omen = (id: string) => ctx.meta.omens.find(o => o.id === id)!;
    const magicRing = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(isOmenRelevantToItem(omen('OmenofSinistralAlchemy'), magicRing, ctx)).toBe(true);
    expect(isOmenRelevantToItem(omen('OmenofDextralAlchemy'), magicRing, ctx)).toBe(true);

    const pendingRing: CraftingItemState = {
      ...ring,
      pendingDesecration: { boneId: 'PreservedCollarbone', side: 'S', minLevel: 0, rerollsRemaining: 0 },
    };
    expect(isOmenRelevantToItem(omen('OmenofLight'), pendingRing, ctx)).toBe(false);
    expect(isOmenRelevantToItem(omen('OmenofRecombination'), pendingRing, ctx)).toBe(false);
    expect(isOmenRelevantToItem(omen('OmenofRecombination'), { ...ring, destroyed: true }, ctx)).toBe(false);
    expect(isOmenRelevantToItem(omen('OmenofRecombination'), { ...ring, corrupted: true }, ctx)).toBe(false);
    expect(isOmenRelevantToItem(omen('OmenofRecombination'), { ...ring, rarity: 'UNIQUE' }, ctx)).toBe(false);
    expect(isOmenRelevantToItem(omen('OmenofRecombination'), ring, ctx)).toBe(true);
  });

  it('ranks Greater Enhancement as T1, Normal as T2 (56-67%), and Lesser as T3 across execution, badge, reverse goal, editor, and pinned odds', () => {
    const focus = createBlankCraftingItem('Tasalian Focus', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    const expected = [
      ['CurrencyGreaterEssenceDefences', 'EssenceDisplayDefences3', 1],
      ['CurrencyEssenceDefences', 'EssenceDisplayDefences2', 2],
      ['CurrencyLesserEssenceDefences', 'EssenceDisplayDefences1', 3],
    ] as const;
    for (const [essId, modId, rank] of expected) {
      const upgraded = applyCraftAction(focus, { kind: 'essence', id: essId }, [], ctx, () => 0.5);
      expect(upgraded.ok, essId).toBe(true);
      const esAffix = upgraded.nextState.prefixes.find(a => a.group === 'LocalIncreasedEnergyShieldPercent')!;
      expect(esAffix.modId, essId).toBe(modId);
      expect(esAffix.tierRank, essId).toBe(rank);
      const options = listAffixTierOptions(esAffix, upgraded.nextState, ctx);
      expect(options.find(o => o.mod.id === modId)?.tierRank, essId).toBe(rank);
      expect(extractTargetsFromItemState(upgraded.nextState, ctx).find(t => t.group === 'LocalIncreasedEnergyShieldPercent')).toMatchObject({
        maxTierRank: rank,
        sourcePool: 'essence',
      });
    }
    // Pinned odds for T1 ES must hit on Greater (1.0) and miss on Normal/Lesser (0).
    const pinT1 = [{ side: 'P' as const, group: 'LocalIncreasedEnergyShieldPercent', maxTierRank: 1 }];
    expect(computePinnedTargetHitOdds(focus, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], pinT1, ctx).hitProbability).toBe(1);
    expect(computePinnedTargetHitOdds(focus, { kind: 'essence', id: 'CurrencyEssenceDefences' }, [], pinT1, ctx).hitProbability).toBe(0);
    expect(computePinnedTargetHitOdds(focus, { kind: 'essence', id: 'CurrencyLesserEssenceDefences' }, [], pinT1, ctx).hitProbability).toBe(0);

    const upgraded = applyCraftAction(focus, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], ctx, () => 0.5);
    const esAffix = upgraded.nextState.prefixes.find(a => a.group === 'LocalIncreasedEnergyShieldPercent')!;
    const options = listAffixTierOptions(esAffix, upgraded.nextState, ctx);
    expect(options[0]?.mod.id).toBe('EssenceDisplayDefences3');
    expect(options[1]?.mod.id).toBe('EssenceDisplayDefences2');
    expect(options[1]?.mod.s[0]).toContain('56-67');
    expect(options.at(-1)?.mod.id).toBe('EssenceDisplayDefences1');
    const toLesser = switchAffixTier(upgraded.nextState, esAffix.uid, options.at(-1)!.mod, options.at(-1)!.tierRank, ctx);
    expect(toLesser.prefixes.find(a => a.uid === esAffix.uid)?.tierRank).toBe(3);
    const backToGreater = switchAffixTier(toLesser, esAffix.uid, options[0]!.mod, options[0]!.tierRank, ctx);
    expect(backToGreater.prefixes.find(a => a.uid === esAffix.uid)?.tierRank).toBe(1);

    // Multi-tier Attribute Essences also rank Greater T1 / Normal T2 / Lesser T3.
    const magicRing = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    for (const [essId, rank] of [
      ['CurrencyGreaterEssenceAttribute', 1],
      ['CurrencyEssenceAttribute', 2],
      ['CurrencyLesserEssenceAttribute', 3],
    ] as const) {
      const res = applyCraftAction(magicRing, { kind: 'essence', id: essId }, [], ctx, () => 0);
      expect(res.ok, essId).toBe(true);
      expect(res.addedAffixes[0]?.tierRank, essId).toBe(rank);
    }
  });

  it('rejects all PoE 1 influence/codec aliases in paste detection without rejecting PoE 2 items, and recomputes bow/trap weapon DPS after roll edits', () => {
    const poe1Aliases = [
      'Shaper Item', 'Elder Item', 'Crusader Item', 'Hunter Item', 'Redeemer Item', 'Warlord Item',
      'Searing Exarch Item', 'Eater of Worlds Item', 'Synthesised Item', 'Split',
      '塑界者物品', '塑界之物', '塑界物品',
      '裂界者物品', '裂界之物', '尊师物品', '尊師物品',
      '圣战者物品', '聖戰者物品', '圣战物品', '聖戰物品', '圣战军王物品', '聖戰軍王物品',
      '狩猎者物品', '狩獵者物品', '狩猎物品', '狩獵物品',
      '救赎者物品', '救贖者物品', '救赎物品', '救贖物品',
      '督军物品', '督軍物品', '总督军物品', '總督軍物品',
      '炙阳物品', '炙陽物品', '炽阳物品', '熾陽物品', '焚界者物品', '焚界物品', '炙灼主教物品',
      '灭界物品', '滅界物品', '吞噬天地物品', '灭世物品', '滅世物品', '吞噬者物品',
      '追忆物品', '追憶物品', '忆境物品', '憶境物品',
      '已分化', '已分裂',
      'Sockets: R G B', 'Sockets: R-G-B', '插槽: R-G-B', '插槽：W W',
      'Item Class: Cluster Jewels', '物品类别: 星团珠宝', '物品類別：星團珠寶',
      'Cluster Jewel Skill: Added Small Passive Skills grant: +12% to Fire Damage',
      'Memory Strands: 50', 'Foulborn Unique', 'Foil Unique (Voidborn)',
      '{exarch}+1% to maximum Lightning Resistance',
      '{eater}+1% to maximum Cold Resistance',
      '{synthesised}+1 to Maximum Frenzy Charges',
    ];
    for (const marker of poe1Aliases) {
      const sample = marker.startsWith('Item Class') || marker.startsWith('物品')
        ? `${marker}\nRarity: Rare\nGold Ring`
        : `Rarity: Rare\nDoom Band\nGold Ring\n--------\nItem Level: 84\n--------\n+35 to maximum Life\n--------\n${marker}`;
      expect(hasPoe1OnlyItemMarkers(sample), marker).toBe(true);
      expect(isLikelyPoe2ItemClipboardText(sample), marker).toBe(false);
      expect(readQuickCraftPaste(sample, 'en', ctx), marker).toMatchObject({ item: null, error: expect.stringContaining('PoE 1') });
    }
    const validPoe2Samples = [
      'Rarity: Rare\nDoom Band\nGold Ring\n--------\nSockets: S S\n--------\nItem Level: 82\n--------\n+35 to maximum Life\n--------\nFractured Item',
      '稀有度: 稀有\n黄金戒指\n--------\n插槽: S S\n--------\n破溃物品',
      '稀有度: 稀有\n黃金戒指\n--------\n分裂物品',
      'Rarity: Rare\nTasalian Focus\n--------\nSockets: J\n--------\n{fractured}+1 to Level of all Spell Skills',
      'Rarity: Rare\nFine Belt\n--------\n{bloodforged}Grants Skill: Level 20 Purity of Fire',
      'Rarity: Rare\nVile Robe\n--------\n{desecrated}+50 to Spirit',
      'Rarity: Rare\nGold Ring\n--------\nCorrupted',
      'Rarity: Rare\nGold Ring\n--------\nTwice Corrupted',
      'Rarity: Rare\nGold Ring\n--------\nSanctified',
    ];
    for (const sample of validPoe2Samples) {
      expect(hasPoe1OnlyItemMarkers(sample), sample).toBe(false);
      expect(isLikelyPoe2ItemClipboardText(sample), sample).toBe(true);
    }

    for (const id of ['weapon-bow-budget-phys-liege', 'weapon-trap-phys-cooldown-10']) {
      const recipe = POE2_CRAFT_FORMULA_RECIPES.find(r => r.id === id)!;
      const starter = createFormulaStarterItem(recipe, ctx);
      const physAffix = starter.prefixes.find(a => a.group === 'LocalPhysicalDamagePercent')!;
      const beforeStats = resolveItemEffectiveStats(exportCraftingItemToCore(starter), 'poe2').weaponStats;
      const edited = updateAffixRollValues(starter, physAffix.uid, [169], ctx);
      const afterStats = resolveItemEffectiveStats(exportCraftingItemToCore(edited), 'poe2').weaponStats;
      expect(beforeStats?.physicalMax, id).toBeGreaterThan(0);
      expect(afterStats?.physicalMax, id).toBeGreaterThan(beforeStats!.physicalMax);
    }
  });
});
