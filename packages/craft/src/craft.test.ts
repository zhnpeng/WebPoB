import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodePobCodeToXml, encodeBuildToPobCode, parseItemText, xmlToBuild } from '@webpob/codec';
import {
  createSamplePoe2Build,
  registerBaseItems,
  registerCraftMeta,
  registerItemMods,
  type CompactBaseItemsPayload,
  type CompactEssenceEntry,
  type CompactItemModsPayload,
  type CraftMetaPayload,
} from '@webpob/data';
import {
  applyCraftAction,
  buildCraftDataContext,
  computePoolProbabilities,
  createBlankCraftingItem,
  createSeededRng,
  exportCraftingItemToCore,
  getActiveItemTags,
  getAffixCapacities,
  getCatalystMaxQuality,
  getEligibleMarkTargets,
  importCoreItemToCrafting,
  inferSlotTypeFromItemClass,
  instantiateRolledMod,
  resolveDesecrationTargetGroup,
  resolveEssenceModIdForItem,
  resolvePrimaryModPool,
  resolveRecombBaseCategory,
  toggleActiveOmen,
  validateCraftAction,
  type CraftDataContext,
  type CraftingItemState,
} from './index.js';

let ctx: CraftDataContext;

beforeAll(() => {
  const dataDir = new URL('../../../apps/web/public/data/', import.meta.url);
  const bases = JSON.parse(
    fs.readFileSync(new URL('poe2-bases.json', dataDir), 'utf8'),
  ) as CompactBaseItemsPayload;
  const itemMods = JSON.parse(
    fs.readFileSync(new URL('poe2-item-mods.json', dataDir), 'utf8'),
  ) as CompactItemModsPayload;
  const craftMeta = JSON.parse(
    fs.readFileSync(new URL('poe2-craft-meta.json', dataDir), 'utf8'),
  ) as CraftMetaPayload;

  registerBaseItems(bases);
  registerItemMods(itemMods);
  registerCraftMeta(craftMeta);

  const built = buildCraftDataContext();
  if (!built) throw new Error('Failed to build CraftDataContext');
  ctx = built;
});

describe('PoE 2 Well of Souls combined reveals (#54)', () => {
  const rare = (name: string) => createBlankCraftingItem(name, ctx, { rarity: 'RARE', itemLevel: 82 });
  const tiers = (report: ReturnType<typeof computePoolProbabilities>) =>
    [...report.prefixGroups, ...report.suffixGroups].flatMap((g) => g.tiers);

  it.each([
    ['Crude Bow', 'PreservedJawbone', 'item'],
    ['Rusted Cuirass', 'PreservedRib', 'item'],
    ['Gold Ring', 'PreservedCollarbone', 'item'],
    ['Rawhide Belt', 'PreservedCollarbone', 'item'],
    ['Sapphire', 'PreservedCranium', 'jewel'],
  ])('combines both sources on %s with %s while preserving absolute ranks and weights', (name, id, pool) => {
    const item = rare(name);
    const normal = computePoolProbabilities(item, ctx);
    const abyss = computePoolProbabilities(item, ctx, { pool: 'desecrated', desecratedExclusiveOnly: true });
    const combined = computePoolProbabilities(item, ctx, { pool: 'desecrated' });
    expect(normal.pool).toBe(pool);
    expect(normal.totalWeight).toBeGreaterThan(0);
    expect(abyss.totalWeight).toBeGreaterThan(0);
    expect(combined.totalWeight).toBe(normal.totalWeight + abyss.totalWeight);
    const byId = new Map(tiers(combined).map((t) => [t.mod.id, t]));
    for (const t of [...tiers(normal), ...tiers(abyss)]) {
      const actual = byId.get(t.mod.id)!;
      expect([actual.tierRank, actual.baseWeight, actual.confidence]).toEqual([t.tierRank, t.baseWeight, t.confidence]);
      expect(actual.mod.lv).toBeLessThanOrEqual(item.itemLevel);
      expect(actual.probability).toBeCloseTo(t.baseWeight / combined.totalWeight, 10);
    }
    expect(tiers(abyss).every((t) => t.mod.p === 'desecrated' && t.baseWeight === 1000 &&
      t.confidence === 'desecrated_uniform')).toBe(true);

    // Aim at the midpoint of one tier from each source on its eligible side.
    for (const source of [pool, 'desecrated']) {
      const target = tiers(combined).find((t) => t.mod.p === source)!;
      const prepared = applyCraftAction(item, { kind: 'bone', id }, [], ctx, () => target.side === 'P' ? 0 : 0.999);
      expect(prepared.nextState.pendingDesecration?.side).toBe(target.side);
      const side = tiers(combined).filter((t) => t.side === target.side);
      const prior = side.slice(0, side.indexOf(target)).reduce((sum, t) => sum + t.effectiveWeight, 0);
      const weight = target.side === 'P' ? combined.prefixWeight : combined.suffixWeight;
      const reveal = applyCraftAction(prepared.nextState, { kind: 'reveal' }, [], ctx,
        () => (prior + target.effectiveWeight / 2) / weight);
      const choices = reveal.nextState.pendingDesecration!.revealedChoices!;
      expect(new Set(choices.map((aff) => aff.group)).size).toBe(3);
      expect(choices[0]).toMatchObject({ modId: target.mod.id, isDesecrated: true, pool: source });
    }
  });

  it.each([['Crude Bow', 'AncientJawbone'], ['Rawhide Belt', 'AncientCollarbone']])(
    'applies the Ancient cutoff and best eligible tier fallback to %s', (name, id) => {
      const item = { ...rare(name), itemLevel: 45 };
      const prepared = applyCraftAction(item, { kind: 'bone', id }, [], ctx, () => 0);
      const minLevel = prepared.nextState.pendingDesecration!.minLevel;
      expect(minLevel).toBe(40);
      const full = tiers(computePoolProbabilities(item, ctx, { pool: 'desecrated' }));
      const ancient = tiers(computePoolProbabilities(item, ctx, { pool: 'desecrated', minLevel }));
      const expected = full.filter(({ mod }) => mod.lv >= 40 ||
        !full.some((t) => t.mod.g === mod.g && t.mod.lv > mod.lv));
      expect(new Set(ancient.map((t) => t.mod.id))).toEqual(new Set(expected.map((t) => t.mod.id)));
      expect(ancient.some((t) => t.mod.p === 'item' && t.mod.lv < 40)).toBe(true);
      expect(ancient.every((t) => t.mod.lv <= 45)).toBe(true);
      expect(ancient.length).toBeLessThan(full.length);
    });

  it.each([
    ['OmenoftheLiege', 'amanamu_mod'],
    ['OmenoftheSovereign', 'ulaman_mod'],
    ['OmenoftheBlackblooded', 'kurgal_mod'],
  ])('limits %s to the matching Lich', (omen, tag) => {
    const item = rare('Gold Ring');
    const bone = applyCraftAction(item, { kind: 'bone', id: 'PreservedCollarbone' }, [omen], ctx, () => 0);
    expect(bone.nextState.pendingDesecration?.desecrationTag).toBe(tag);
    const pool = tiers(computePoolProbabilities(item, ctx, { pool: 'desecrated', requiredDesecrationTag: tag }));
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.every(({ mod }) => mod.p === 'desecrated' && mod.tags?.includes(tag))).toBe(true);
    const reveal = applyCraftAction(bone.nextState, { kind: 'reveal' }, [], ctx, () => 0);
    expect(reveal.nextState.pendingDesecration!.revealedChoices!.every((a) => a.pool === 'desecrated' &&
      pool.some((t) => t.mod.id === a.modId))).toBe(true);
  });

  it.each([['OmenofSinistralNecromancy', 'P'], ['OmenofDextralNecromancy', 'S']] as const)(
    'keeps both sources on the side selected by %s and excludes occupied families', (omen, side) => {
      const item = rare('Rawhide Belt');
      const pool = computePoolProbabilities(item, ctx, { pool: 'desecrated', allowedSides: [side] });
      expect(new Set(tiers(pool).map((t) => t.mod.p))).toEqual(new Set(['item', 'desecrated']));
      expect(tiers(pool).every((t) => t.side === side)).toBe(true);
      const family = side === 'P' ? 'IncreasedLife' : 'ManaRegeneration';
      const occupied = tiers(pool).find((t) => t.mod.g === family && t.mod.p === 'item')!;
      (side === 'P' ? item.prefixes : item.suffixes).push(instantiateRolledMod(occupied.mod, side, () => 0));
      expect(tiers(computePoolProbabilities(item, ctx, { pool: 'desecrated' })).some((t) => t.mod.g === family)).toBe(false);
      const bone = applyCraftAction(item, { kind: 'bone', id: 'PreservedCollarbone' }, [omen], ctx, () => 0.5);
      const reveal = applyCraftAction(bone.nextState, { kind: 'reveal' }, [], ctx, () => 0);
      const choices = reveal.nextState.pendingDesecration!.revealedChoices!;
      expect(choices.every((a) => a.side === side && a.group !== family)).toBe(true);
      expect(new Set(choices.map((a) => a.group)).size).toBe(3);
    });

  it('retains Desecrated slot rules and export tags for a base roll after Abyssal Echoes', () => {
    const item = rare('Gold Ring');
    const bone = { kind: 'bone', id: 'PreservedCollarbone' } as const;
    const prepared = applyCraftAction(item, bone, [], ctx, () => 0);
    const reveal = applyCraftAction(prepared.nextState, { kind: 'reveal' }, ['OmenofAbyssalEchoes'], ctx, () => 0.8);
    const reroll = applyCraftAction(reveal.nextState, { kind: 'reroll_reveal' }, [], ctx, () => 0);
    const choices = reroll.nextState.pendingDesecration!.revealedChoices!;
    expect(choices.every((a) => a.isDesecrated)).toBe(true);
    expect(new Set(choices.map((a) => a.group)).size).toBe(3);
    const choiceIndex = choices.findIndex((a) => a.pool === 'item');
    expect(choiceIndex).toBeGreaterThanOrEqual(0);
    const pick = applyCraftAction(reroll.nextState, { kind: 'pick_reveal', choiceIndex }, [], ctx, () => 0);
    expect(pick.addedAffixes).toMatchObject([{ pool: 'item', isDesecrated: true }]);
    const next = pick.nextState;
    expect(exportCraftingItemToCore(next).explicits[0]).toContain('{desecrated}');
    expect(validateCraftAction(next, bone, [], ctx).reasonCode).toBe('already_desecrated');
    expect(validateCraftAction(next, { kind: 'currency', id: 'FracturingOrb' }, [], ctx).reasonCode)
      .toBe('desecrated_blocks_fracture');
    const annul = applyCraftAction(next, { kind: 'currency', id: 'OrbofAnnulment' }, ['OmenofLight'], ctx, () => 0);
    expect(annul.removedAffixes).toEqual(pick.addedAffixes);
    expect(validateCraftAction(annul.nextState, bone, [], ctx).valid).toBe(true);
  });

  it('fills the Putrefaction queue from both pools without repeating families', () => {
    const rng = createSeededRng(54);
    let state = applyCraftAction(rare('Gold Ring'), { kind: 'bone', id: 'PreservedCollarbone' },
      ['OmenofPutrefaction'], ctx, rng).nextState;
    expect(state.corrupted).toBe(true);
    let pickedDesecrated = false;
    for (let i = 0; i < 6; i++) {
      const reveal = applyCraftAction(state, { kind: 'reveal' }, [], ctx, rng);
      const choices = reveal.nextState.pendingDesecration!.revealedChoices!;
      expect(new Set(choices.map((a) => a.group)).size).toBe(3);
      const desecratedIdx = !pickedDesecrated ? choices.findIndex((a) => a.pool === 'desecrated') : -1;
      const choiceIndex = desecratedIdx >= 0 ? desecratedIdx : 0;
      if (choices[choiceIndex]!.pool === 'desecrated') pickedDesecrated = true;
      state = applyCraftAction(reveal.nextState, { kind: 'pick_reveal', choiceIndex }, [], ctx, rng).nextState;
    }
    const affixes = [...state.prefixes, ...state.suffixes];
    expect(new Set(affixes.map((a) => a.group)).size).toBe(6);
    expect(new Set(affixes.map((a) => a.pool))).toEqual(new Set(['item', 'desecrated']));
    expect(affixes.every((a) => a.isDesecrated)).toBe(true);
    expect(state.pendingDesecration).toBeUndefined();
  });
});

describe('@webpob/craft — PoE 2 1.0 Crafting Engine & Official Data Contract', () => {
  it.each([
    ['AlloyMaximumRunicWard1', 'Gold Ring', true],
    ['AlloyMaximumRunicWard1', 'Grasping Mail', false],
    ['AlloySpellLevelManaHybrid1', 'Attuned Wand', true],
    ['AlloySpellLevelManaHybrid1', 'Twig Focus', false],
    ['AlloyEffectOfSocketedAugments1', 'Attuned Wand', true],
    ['AlloyEffectOfSocketedAugments1', 'Crude Bow', true],
    ['AlloyEffectOfSocketedAugments1', 'Gold Ring', false],
    ['AlloyEffectOfSocketedAugments1', 'Crude Claw', false],
    ['AlloyFlaskChargesPerSecond1', 'Gold Ring', false],
  ] as const)('checks shipped %s on a Rare %s (eligible = %s)', (modId, baseName, eligible) => {
    expect(ctx.bases[baseName]).toBeDefined();
    expect(ctx.modById.get(modId)?.p).toBe('alloy');
    const item = createBlankCraftingItem(baseName, ctx, { rarity: 'RARE', itemLevel: 82 });
    if (baseName === 'Grasping Mail') {
      expect(item.itemClass).toBe('Body Armour');
      expect(getActiveItemTags(item, ctx).has('ring')).toBe(true);
    }
    const prefix = computePoolProbabilities(item, ctx).prefixGroups[0]!.tiers[0]!.mod;
    item.prefixes.push(instantiateRolledMod(prefix, 'P', () => 0.5));
    const action = { kind: 'alloy', modId } as const;
    const check = validateCraftAction(item, action, [], ctx);
    expect(check.valid).toBe(eligible);
    if (!eligible) {
      expect(check.reasonCode).toBe('alloy_target');
      return;
    }
    const result = applyCraftAction(item, action, [], ctx, () => 0.5);
    expect(result.ok).toBe(true);
    expect(result.removedAffixes).toEqual(item.prefixes);
    expect(result.addedAffixes).toMatchObject([{ modId, pool: 'alloy', isCrafted: true }]);
  });

  it('enforces first-match-wins 0-weight exclusions so pure STR armour never rolls Energy Shield %', () => {
    const strBody = createBlankCraftingItem('Rusted Cuirass', ctx, {
      itemLevel: 82,
      rarity: 'RARE',
    });
    const report = computePoolProbabilities(strBody, ctx);
    const prefixFamilies = new Set(report.prefixGroups.map((g) => g.group));
    expect(prefixFamilies.has('LocalPhysicalDamageReductionRatingPercent')).toBe(true);
    expect(prefixFamilies.has('LocalIncreasedEnergyShieldPercent')).toBe(false);
    expect(prefixFamilies.has('LocalIncreasedEvasionRatingPercent')).toBe(false);
  });

  it('dynamically applies addsTags when rolling elemental spell gem prefixes on a PoE 2 1.0 Wand, blocking other elements', () => {
    const wand = createBlankCraftingItem('Attuned Wand', ctx, {
      itemLevel: 82,
      rarity: 'RARE',
    });
    const beforeReport = computePoolProbabilities(wand, ctx);
    expect(
      beforeReport.prefixGroups.some(
        (g) => g.group === 'GlobalIncreaseColdSpellSkillGemLevelWeapon',
      ),
    ).toBe(true);
    expect(
      beforeReport.prefixGroups.some(
        (g) => g.group === 'GlobalIncreaseLightningSpellSkillGemLevelWeapon',
      ),
    ).toBe(true);

    const fireSpellMod = ctx.modById.get('GlobalFireSpellGemsLevelWeaponPrefix1')!;
    expect(fireSpellMod).toBeDefined();
    expect(fireSpellMod.at).toContain('no_cold_spell_mods');
    expect(fireSpellMod.at).toContain('no_lightning_spell_mods');

    const rng = createSeededRng(42);
    wand.prefixes.push(instantiateRolledMod(fireSpellMod, 'P', rng, { tierRank: 4 }));

    const afterReport = computePoolProbabilities(wand, ctx);
    expect(
      afterReport.prefixGroups.some(
        (g) => g.group === 'GlobalIncreaseColdSpellSkillGemLevelWeapon',
      ),
    ).toBe(false);
    expect(
      afterReport.prefixGroups.some(
        (g) => g.group === 'GlobalIncreaseLightningSpellSkillGemLevelWeapon',
      ),
    ).toBe(false);
  });

  it('applies calibrated Prohibited Library / PoE2DB weights and confidence badges', () => {
    const amulet = createBlankCraftingItem('Crimson Amulet', ctx, {
      itemLevel: 82,
      rarity: 'RARE',
    });
    const report = computePoolProbabilities(amulet, ctx);
    const strGroup = report.suffixGroups.find((g) => g.group === 'Strength');
    const chaosResGroup = report.suffixGroups.find((g) => g.group === 'ChaosResistance');
    const spellLvlGroup = report.suffixGroups.find((g) => g.group === 'GlobalIncreaseSpellSkillGemLevel');

    expect(strGroup).toBeDefined();
    expect(strGroup!.tiers[0]!.effectiveWeight).toBe(1000);
    expect(strGroup!.confidence).toBe('recomb_verified');

    expect(chaosResGroup).toBeDefined();
    expect(chaosResGroup!.tiers[0]!.effectiveWeight).toBe(250);
    expect(chaosResGroup!.confidence).toBe('recomb_verified');

    if (spellLvlGroup) {
      expect(spellLvlGroup.tiers[0]!.effectiveWeight).toBeLessThanOrEqual(250);
      expect(spellLvlGroup.confidence).toBe('recomb_verified');
    }

    // Verify per-slot overrides from Prohibited Library Krakenbul W+I sheet:
    // 1. Talisman has 600 Strength weight and 400 Intelligence weight (vs 1000 on Amulet/Armour)
    const talismanBase = Object.entries(ctx.bases).find(([, b]) => b.itemClass === 'Talisman')?.[0];
    if (talismanBase) {
      const talisman = createBlankCraftingItem(talismanBase, ctx, { itemLevel: 82, rarity: 'RARE' });
      const talReport = computePoolProbabilities(talisman, ctx);
      const talStr = talReport.suffixGroups.find((g) => g.group === 'Strength');
      const talInt = talReport.suffixGroups.find((g) => g.group === 'Intelligence');
      expect(talStr?.tiers[0]?.effectiveWeight).toBe(600);
      expect(talInt?.tiers[0]?.effectiveWeight).toBe(400);
    }

    // 2. PoE 2 1.0 Wand +Lightning Spell Skill Level T1 is 50 weight & Spell Crit Chance T1 is 125 weight
    const wand = createBlankCraftingItem('Attuned Wand', ctx, { itemLevel: 82, rarity: 'RARE' });
    const wandReport = computePoolProbabilities(wand, ctx);
    const wandLightningGem = wandReport.prefixGroups.find(
      (g) => g.group === 'GlobalIncreaseLightningSpellSkillGemLevelWeapon',
    );
    expect(wandLightningGem?.tiers[0]?.effectiveWeight).toBe(50);
    expect(wandLightningGem?.confidence).toBe('recomb_verified');

    const wandSpellCrit = wandReport.suffixGroups.find(
      (g) => g.group === 'SpellCriticalStrikeChance',
    );
    expect(wandSpellCrit?.tiers[0]?.effectiveWeight).toBe(125);
    expect(wandSpellCrit?.confidence).toBe('recomb_verified');
  });

  it('enforces Minimum Modifier Level cutoffs on Greater (44/35) and Perfect (70/50) currencies', () => {
    const rng = createSeededRng(1001);
    const normalRing = createBlankCraftingItem('Ruby Ring', ctx, { itemLevel: 82 });

    const resPerfectTrans = applyCraftAction(
      normalRing,
      { kind: 'currency', id: 'PerfectOrbofTransmutation' },
      [],
      ctx,
      rng,
    );
    expect(resPerfectTrans.ok).toBe(true);
    expect(resPerfectTrans.nextState.rarity).toBe('MAGIC');
    expect(resPerfectTrans.addedAffixes).toHaveLength(1);
    expect(resPerfectTrans.addedAffixes[0]!.level).toBeGreaterThanOrEqual(70);

    const resGreaterAug = applyCraftAction(
      resPerfectTrans.nextState,
      { kind: 'currency', id: 'GreaterOrbofAugmentation' },
      [],
      ctx,
      rng,
    );
    expect(resGreaterAug.ok).toBe(true);
    expect(resGreaterAug.addedAffixes[0]!.level).toBeGreaterThanOrEqual(44);

    const resPerfectRegal = applyCraftAction(
      resGreaterAug.nextState,
      { kind: 'currency', id: 'PerfectRegalOrb' },
      [],
      ctx,
      rng,
    );
    expect(resPerfectRegal.ok).toBe(true);
    expect(resPerfectRegal.nextState.rarity).toBe('RARE');
    expect(resPerfectRegal.addedAffixes[0]!.level).toBeGreaterThanOrEqual(50);
  });

  it('supports orthogonal Omen stacking (Sinistral + Greater + Catalysing Exaltation) and Catalyst consumption', () => {
    const rng = createSeededRng(2026);
    let activeOmens: string[] = [];
    activeOmens = toggleActiveOmen(activeOmens, 'OmenofSinistralExaltation', ctx);
    activeOmens = toggleActiveOmen(activeOmens, 'OmenofGreaterExaltation', ctx);
    activeOmens = toggleActiveOmen(activeOmens, 'OmenofCatalysingExaltation', ctx);
    expect(activeOmens).toHaveLength(3);

    // Toggling Dextral replaces Sinistral in `exalt-side` while preserving Greater & Catalysing
    const swapped = toggleActiveOmen(activeOmens, 'OmenofDextralExaltation', ctx);
    expect(swapped).toContain('OmenofDextralExaltation');
    expect(swapped).not.toContain('OmenofSinistralExaltation');
    expect(swapped).toHaveLength(3);

    let ring = createBlankCraftingItem('Ruby Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
    expect(validateCraftAction(ring, { kind: 'currency', id: 'ExaltedOrb' }, activeOmens, ctx)).toMatchObject({
      reasonCode: 'omen_needs_catalyst',
      reasonZhTw: '催化喜悅之兆要求戒指或項鍊上擁有催化劑品質。',
    });
    const catRes = applyCraftAction(ring, { kind: 'catalyst', id: 'FleshCatalyst', amount: 20 }, [], ctx, rng);
    expect(catRes.ok).toBe(true);
    ring = catRes.nextState;
    expect(ring.catalystQuality).toBe(20);

    // Verify 20% Flesh Catalyst boosts `life` mod weights by 3.0x (1 + 20 * 0.1)
    const boostedPool = computePoolProbabilities(ring, ctx, {
      allowedSides: ['P'],
      catalystMatchTags: ['life'],
      catalystMultiplier: 3,
    });
    const lifeGroup = boostedPool.prefixGroups.find((g) => g.group === 'IncreasedLife')!;
    expect(lifeGroup.tiers[0]!.effectiveWeight).toBe(3000);

    // Execute triple-omen Exalted Orb -> adds 2 Prefixes & consumes Catalyst quality + all 3 Omens
    const exaltRes = applyCraftAction(
      ring,
      { kind: 'currency', id: 'ExaltedOrb' },
      activeOmens,
      ctx,
      rng,
    );
    expect(exaltRes.ok).toBe(true);
    expect(exaltRes.addedAffixes).toHaveLength(2);
    expect(exaltRes.nextState.prefixes).toHaveLength(2);
    expect(exaltRes.nextState.suffixes).toHaveLength(0);
    expect(exaltRes.nextState.catalystQuality).toBe(0);
    expect(exaltRes.remainingOmenIds).toHaveLength(0);
  });

  it('executes Omen of Whittling + Chaos Orb to surgically remove lowest-level non-fractured mod', () => {
    const rng = createSeededRng(77);
    const helm = createBlankCraftingItem('IronGreathelm' in ctx.bases ? 'IronGreathelm' : 'Rusted Greathelm', ctx, {
      itemLevel: 82,
      rarity: 'RARE',
    });
    const highLife = instantiateRolledMod(ctx.modById.get('IncreasedLife9')!, 'P', rng, { tierRank: 2 });
    const lowFrac = instantiateRolledMod(ctx.modById.get('Strength1')!, 'S', rng, {
      tierRank: 8,
      isFractured: true,
    });
    const lowFireRes = instantiateRolledMod(ctx.modById.get('FireResist1') ?? ctx.mods.find((m) => m.g === 'FireResistance' && m.lv <= 15)!, 'S', rng, {
      tierRank: 8,
    });
    helm.prefixes.push(highLife);
    helm.suffixes.push(lowFrac, lowFireRes);

    const res = applyCraftAction(
      helm,
      { kind: 'currency', id: 'PerfectChaosOrb' },
      ['OmenofWhittling'],
      ctx,
      rng,
    );
    expect(res.ok).toBe(true);
    // Fractured Lv.1 Strength1 MUST remain untouched; lowFireRes (lowest non-fractured) MUST be removed!
    expect(res.removedAffixes[0]!.uid).toBe(lowFireRes.uid);
    expect(res.nextState.suffixes.some((s) => s.uid === lowFrac.uid && s.isFractured)).toBe(true);
    expect(res.addedAffixes[0]!.level).toBeGreaterThanOrEqual(50);
  });

  it('handles Greater & Perfect Essences, Abyssal Desecration 3-choice Reveal, and Void Flux tier retention', () => {
    const rng = createSeededRng(999);
    // 1. Magic -> Rare via Greater Essence of the Body
    let belt = createBlankCraftingItem('Rawhide Belt', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    const essRes = applyCraftAction(
      belt,
      { kind: 'essence', id: 'CurrencyGreaterEssenceLife' },
      [],
      ctx,
      rng,
    );
    expect(essRes.ok).toBe(true);
    belt = essRes.nextState;
    expect(belt.rarity).toBe('RARE');
    expect(belt.prefixes[0]!.group).toBe('IncreasedLife');

    // 2. Add T1 Fire Resistance and convert to T1 Chaos Resistance via Void Flux
    const topFireMod = ctx.mods
      .filter((m) => m.p === 'item' && m.g === 'FireResistance' && m.lv <= 82)
      .sort((a, b) => b.lv - a.lv)[0]!;
    belt.suffixes.push(instantiateRolledMod(topFireMod, 'S', rng, { tierRank: 1 }));
    const fluxRes = applyCraftAction(belt, { kind: 'flux', id: 'VoidFlux' }, [], ctx, rng);
    expect(fluxRes.ok).toBe(true);
    belt = fluxRes.nextState;
    expect(belt.suffixes[0]!.group).toBe('ChaosResistance');
    expect(belt.suffixes[0]!.tierRank).toBe(1);

    // 3. Desecrate Belt with Ancient Collarbone + Reveal 3 distinct options with Abyssal Echoes reroll
    const boneRes = applyCraftAction(
      belt,
      { kind: 'bone', id: 'AncientCollarbone' },
      ['OmenofDextralNecromancy'],
      ctx,
      rng,
    );
    expect(boneRes.ok).toBe(true);
    belt = boneRes.nextState;
    expect(belt.pendingDesecration?.side).toBe('S');

    // Other currencies blocked while pending reveal
    expect(validateCraftAction(belt, { kind: 'currency', id: 'ExaltedOrb' }, [], ctx).valid).toBe(false);

    const revealRes = applyCraftAction(
      belt,
      { kind: 'reveal' },
      ['OmenofAbyssalEchoes'],
      ctx,
      rng,
    );
    expect(revealRes.ok).toBe(true);
    belt = revealRes.nextState;
    const choices = belt.pendingDesecration!.revealedChoices!;
    expect(choices.length).toBe(3);
    expect(new Set(choices.map((c) => c.group)).size).toBe(3);
    expect(belt.pendingDesecration!.rerollsRemaining).toBe(1);

    const rerollRes = applyCraftAction(belt, { kind: 'reroll_reveal' }, [], ctx, rng);
    expect(rerollRes.ok).toBe(true);
    belt = rerollRes.nextState;
    expect(belt.pendingDesecration!.rerollsRemaining).toBe(0);

    const pickRes = applyCraftAction(belt, { kind: 'pick_reveal', choiceIndex: 0 }, [], ctx, rng);
    expect(pickRes.ok).toBe(true);
    belt = pickRes.nextState;
    expect(belt.pendingDesecration).toBeUndefined();
    expect(belt.suffixes.some((s) => s.isDesecrated)).toBe(true);

    // Omen of Light removes ONLY the Desecrated modifier!
    const lightAnnul = applyCraftAction(
      belt,
      { kind: 'currency', id: 'OrbofAnnulment' },
      ['OmenofLight'],
      ctx,
      rng,
    );
    expect(lightAnnul.ok).toBe(true);
    expect(lightAnnul.removedAffixes[0]!.isDesecrated).toBe(true);
    expect(lightAnnul.nextState.suffixes.some((s) => s.isDesecrated)).toBe(false);
  });

  it('honors Dusk Ring (+1 Prefix, -1 Suffix), Gloam Ring (-1 Prefix, +1 Suffix) and lossless Ctrl+C fractured paste round-trip', () => {
    if (ctx.bases['Dusk Ring']) {
      const dusk = createBlankCraftingItem('Dusk Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
      expect(dusk.implicits).toEqual(['+1 Prefix Modifier allowed', '-1 Suffix Modifier allowed']);
      const caps = getAffixCapacities(dusk);
      expect(caps.maxPrefixes).toBe(4);
      expect(caps.maxSuffixes).toBe(2);
    }
    if (ctx.bases['Gloam Ring']) {
      const gloam = createBlankCraftingItem('Gloam Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
      expect(gloam.implicits).toEqual(['-1 Prefix Modifier allowed', '+1 Suffix Modifier allowed']);
      const caps = getAffixCapacities(gloam);
      expect(caps.maxPrefixes).toBe(2);
      expect(caps.maxSuffixes).toBe(4);
    }

    const rawInGamePaste = `Rarity: Rare
Doom Loop
Ruby Ring
--------
Item Level: 84
--------
+22% to Fire Resistance (implicit)
--------
+115 to maximum Life (fractured)
+32 to Strength
+25% to Chaos Resistance (desecrated)`;

    const parsed = parseItemText(rawInGamePaste, 'paste-test', 'poe2', { preserveCraftTags: true });
    expect(parsed).not.toBeNull();
    expect(parsed!.itemLevel).toBe(84);
    expect(parsed!.explicits.some((l) => l.startsWith('{fractured}'))).toBe(true);
    expect(parsed!.explicits.some((l) => l.startsWith('{desecrated}'))).toBe(true);

    const imported = importCoreItemToCrafting(parsed!, ctx);
    expect(imported.itemLevel).toBe(84);
    expect(imported.prefixes.some((p) => p.isFractured)).toBe(true);
    expect(imported.suffixes.some((s) => s.isDesecrated)).toBe(true);

    const exported = exportCraftingItemToCore(imported);
    expect(exported.localStatsPrecomputed).toBe(false);
    expect(exported.itemLevel).toBe(84);
    expect(exported.explicits.some((l) => l.includes('{fractured}'))).toBe(true);
    expect(exported.explicits.some((l) => l.includes('{desecrated}'))).toBe(true);
  });

  /* ========================= PoE 2 1.0 Dedicated Regression Tests ========================= */

  it('supports PoE 2 1.0 Trap bases (Basket Trap / Bladed Trap) mod pools, TrapTool Essence lookup, and Jawbone desecration', () => {
    const rng = createSeededRng(10101);
    const trap = createBlankCraftingItem('Basket Trap', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(trap.itemClass).toBe('Trap');
    expect(trap.slotType).toBe('Weapon 1');
    expect(resolvePrimaryModPool(trap.itemClass)).toBe('item');
    expect(resolveRecombBaseCategory(trap, ctx)).toBe('TRAP');
    expect(resolveDesecrationTargetGroup(trap.itemClass)).toBe('weapon');

    const pool = computePoolProbabilities(trap, ctx, { ignoreSlotCapacity: true });
    expect(pool.totalWeight).toBeGreaterThan(0);
    // Must spawn trap-specific modifiers
    const allTrapMods = [...pool.prefixGroups, ...pool.suffixGroups].flatMap((g) => g.tiers.map((t) => t.mod));
    expect(
      allTrapMods.some((m) => (m.w && m.w['trap']! > 0) || m.wk?.some(([k, v]) => k === 'trap' && v > 0)),
    ).toBe(true);

    // Essence of Abrasion maps `Trap` -> `TrapTool`
    const abrasion = ctx.essenceById.get('CurrencyGreaterEssencePhysical')!;
    expect(resolveEssenceModIdForItem(abrasion, 'Trap')).toBe('LocalAddedPhysicalDamageTwoHand7');
    const essRes = applyCraftAction(
      trap,
      { kind: 'essence', id: 'CurrencyGreaterEssencePhysical' },
      [],
      ctx,
      rng,
    );
    expect(essRes.ok).toBe(true);
    expect(essRes.nextState.rarity).toBe('RARE');
    expect(essRes.addedAffixes[0]?.modId).toBe('LocalAddedPhysicalDamageTwoHand7');

    // Bladed Trap craftability & Jawbone desecration check
    const bladedTrap = createBlankCraftingItem('Bladed Trap', ctx, { itemLevel: 82, rarity: 'RARE' });
    const boneCheck = validateCraftAction(bladedTrap, { kind: 'bone', id: 'PreservedJawbone' }, [], ctx);
    expect(boneCheck.valid).toBe(true);
  });

  it('supports PoE 2 1.0 Two Hand Sword (Claymore / Twilight Longsword) and One Hand Sword (Kopis) pools & Essences', () => {
    const rng = createSeededRng(10202);
    const claymore = createBlankCraftingItem('Claymore', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(claymore.itemClass).toBe('Two Hand Sword');
    expect(claymore.slotType).toBe('Weapon 1');
    expect(resolveRecombBaseCategory(claymore, ctx)).toBe('TWO HAND SWORD');
    expect(resolveDesecrationTargetGroup(claymore.itemClass)).toBe('weapon');

    const clayPool = computePoolProbabilities(claymore, ctx, { ignoreSlotCapacity: true });
    expect(clayPool.prefixGroups.length).toBeGreaterThan(5);
    expect(clayPool.suffixGroups.length).toBeGreaterThan(5);

    const clayEss = applyCraftAction(
      claymore,
      { kind: 'essence', id: 'CurrencyGreaterEssencePhysical' },
      [],
      ctx,
      rng,
    );
    expect(clayEss.ok).toBe(true);
    expect(clayEss.addedAffixes[0]?.modId).toBe('LocalAddedPhysicalDamageTwoHand7');

    const twilight = createBlankCraftingItem('Twilight Longsword', ctx, { itemLevel: 82, rarity: 'NORMAL' });
    const twilightTrans = applyCraftAction(
      twilight,
      { kind: 'currency', id: 'OrbofTransmutation' },
      [],
      ctx,
      rng,
    );
    expect(twilightTrans.ok).toBe(true);

    const kopis = createBlankCraftingItem('Kopis', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(kopis.itemClass).toBe('One Hand Sword');
    expect(kopis.slotType).toBe('Weapon 1');
    expect(resolveRecombBaseCategory(kopis, ctx)).toBe('ONE HAND SWORD');

    const kopisEss = applyCraftAction(
      kopis,
      { kind: 'essence', id: 'CurrencyGreaterEssencePhysical' },
      [],
      ctx,
      rng,
    );
    expect(kopisEss.ok).toBe(true);
    expect(kopisEss.addedAffixes[0]?.modId).toBe('LocalAddedPhysicalDamage7');
  });

  it('resolves Quarterstaff <-> Warstaff Essences, mod pools, WARSTAFF recomb category, and Jawbone desecration', () => {
    const rng = createSeededRng(10303);
    const qs = createBlankCraftingItem('Graceful Quarterstaff', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(qs.itemClass).toBe('Quarterstaff');
    expect(qs.slotType).toBe('Weapon 1');
    expect(resolveRecombBaseCategory(qs, ctx)).toBe('WARSTAFF');
    expect(resolveDesecrationTargetGroup(qs.itemClass)).toBe('weapon');

    const qsPool = computePoolProbabilities(qs, ctx, { ignoreSlotCapacity: true });
    expect(qsPool.totalWeight).toBeGreaterThan(0);

    const abrasion = ctx.essenceById.get('CurrencyGreaterEssencePhysical')!;
    expect(resolveEssenceModIdForItem(abrasion, 'Quarterstaff')).toBe('LocalAddedPhysicalDamageTwoHand7');

    const essRes = applyCraftAction(
      qs,
      { kind: 'essence', id: 'CurrencyGreaterEssencePhysical' },
      [],
      ctx,
      rng,
    );
    expect(essRes.ok).toBe(true);
    expect(essRes.nextState.rarity).toBe('RARE');
    expect(essRes.addedAffixes[0]?.modId).toBe('LocalAddedPhysicalDamageTwoHand7');

    // Bidirectional Warstaff -> Quarterstaff synthetic fallback check
    const syntheticQsEss: CompactEssenceEntry = {
      id: 'SyntheticQsEssence',
      en: 'Synthetic Quarterstaff Essence',
      type: 'Synthetic',
      lv: 1,
      mods: { Quarterstaff: 'LocalAddedPhysicalDamageTwoHand7' },
    };
    expect(resolveEssenceModIdForItem(syntheticQsEss, 'Warstaff')).toBe('LocalAddedPhysicalDamageTwoHand7');
  });

  it('resolves split PoE 2 1.0 Shield subTypes (TowerShield, CrestShield, Targe, Buckler) accurately for Essences & Recomb slots', () => {
    const rng = createSeededRng(10404);
    const syntheticSplitEssence: CompactEssenceEntry = {
      id: 'SyntheticShieldSplit',
      en: 'Synthetic Shield Split',
      type: 'Synthetic',
      lv: 1,
      mods: {
        TowerShield: 'ModTower',
        CrestShield: 'ModCrest',
        Targe: 'ModTarge',
        Buckler: 'ModBuckler',
      },
    };

    const cases: Array<{
      baseName: string;
      expectedEssKey: string;
      expectedRecomb: string;
      expectedDefGroup: string;
    }> = [
      {
        baseName: 'Blacksteel Tower Shield',
        expectedEssKey: 'ModTower',
        expectedRecomb: 'SHIELD (STR)',
        expectedDefGroup: 'LocalPhysicalDamageReductionRatingPercent',
      },
      {
        baseName: 'Blacksteel Crest Shield',
        expectedEssKey: 'ModCrest',
        expectedRecomb: 'SHIELD (STR/INT)',
        expectedDefGroup: 'LocalIncreasedArmourAndEnergyShield',
      },
      {
        baseName: 'Aureate Targe',
        expectedEssKey: 'ModTarge',
        expectedRecomb: 'SHIELD (STR/DEX)',
        expectedDefGroup: 'LocalIncreasedArmourAndEvasion',
      },
      {
        baseName: 'Aegis Buckler',
        expectedEssKey: 'ModBuckler',
        expectedRecomb: 'BUCKLER',
        expectedDefGroup: 'LocalIncreasedEvasionRatingPercent',
      },
    ];

    for (const c of cases) {
      const shield = createBlankCraftingItem(c.baseName, ctx, { itemLevel: 82, rarity: 'MAGIC' });
      const baseEntry = ctx.bases[c.baseName]!;
      expect(shield.slotType).toBe('Weapon 2');
      expect(resolveRecombBaseCategory(shield, ctx)).toBe(c.expectedRecomb);
      expect(
        resolveEssenceModIdForItem(
          syntheticSplitEssence,
          shield.itemClass,
          shield.subType,
          baseEntry.tags ?? baseEntry.craftTags,
        ),
      ).toBe(c.expectedEssKey);

      // Apply real PoE 2 1.0 Greater Essence of Enhancement -> verifies subType-adapted defence mod
      const defRes = applyCraftAction(
        shield,
        { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' },
        [],
        ctx,
        rng,
      );
      expect(defRes.ok).toBe(true);
      expect(defRes.addedAffixes[0]?.group).toBe(c.expectedDefGroup);
    }
  });

  it('supports PoE 2 1.0 Talisman, Dagger, Flail, and Flask craftability & slot inference', () => {
    const rng = createSeededRng(10505);
    const basesToTest: Array<{ baseName: string; expectedSlot: string; expectedPool: string }> = [
      { baseName: 'Ashbark Talisman', expectedSlot: 'Weapon 1', expectedPool: 'item' },
      { baseName: 'Skinning Knife', expectedSlot: 'Weapon 1', expectedPool: 'item' },
      { baseName: 'Abyssal Flail', expectedSlot: 'Weapon 1', expectedPool: 'item' },
      { baseName: 'Lesser Life Flask', expectedSlot: 'Flask 1', expectedPool: 'flask' },
      { baseName: 'Lesser Mana Flask', expectedSlot: 'Flask 2', expectedPool: 'flask' },
    ];

    for (const itemSpec of basesToTest) {
      const item = createBlankCraftingItem(itemSpec.baseName, ctx, { itemLevel: 82, rarity: 'NORMAL' });
      expect(item.slotType).toBe(itemSpec.expectedSlot);
      expect(resolvePrimaryModPool(item.itemClass)).toBe(itemSpec.expectedPool);

      const trans = applyCraftAction(item, { kind: 'currency', id: 'OrbofTransmutation' }, [], ctx, rng);
      expect(trans.ok).toBe(true);
      expect(trans.nextState.rarity).toBe('MAGIC');
      expect(trans.addedAffixes).toHaveLength(1);

      const aug = applyCraftAction(trans.nextState, { kind: 'currency', id: 'OrbofAugmentation' }, [], ctx, rng);
      expect(aug.ok).toBe(true);
      expect(aug.addedAffixes).toHaveLength(1);
    }

    // Verify generic Flask, Transcendent Limb, and Prospero's Coin slot inference
    expect(inferSlotTypeFromItemClass('Flask', 'Ultimate Mana Flask')).toBe('Flask 2');
    expect(inferSlotTypeFromItemClass('Flask', 'Ultimate Life Flask')).toBe('Flask 1');
    expect(inferSlotTypeFromItemClass('Transcendent Limb')).toBe('Any');
    expect(inferSlotTypeFromItemClass("Prospero's Coin")).toBe('Any');

    // Verify specific shield sub-type does not cross-inherit another shield sub-type's essence mod
    const towerOnlyEssence = {
      id: 'SyntheticTowerOnly',
      en: 'Synthetic',
      zh: '合成',
      zhTw: '合成',
      type: 'Defences',
      tier: 'greater' as const,
      lv: 60,
      mods: { TowerShield: 'IncreasedLife5' },
    };
    expect(resolveEssenceModIdForItem(towerOnlyEssence, 'Shield', 'Evasion', ['dex_shield'])).toBeUndefined();
    expect(resolveEssenceModIdForItem(towerOnlyEssence, 'Shield', 'Armour', ['str_shield'])).toBe('IncreasedLife5');
  });
});

// Small independent pools keep mechanics regressions deterministic and expose
// eligibility failures without relying on the changing official data corpus.
describe('PoE 2 1.0 crafting mechanism regressions (F01–F09, P1-1, P2-1)', () => {
  function mod(id: string, side: 'P' | 'S' = 'P', group = id, level = 1,
    pool: import('@webpob/data').ItemModPoolId = 'item'): import('@webpob/data').CompactItemModEntry {
    return { id, p: pool, t: side, g: group, lv: level, s: ['+(10-20) to maximum Life'],
      sz: ['+(10-20) 最大生命'], stw: ['+(10-20) 最大生命'], w: { default: 1000 } };
  }
  function fixture(extra: import('@webpob/data').CompactItemModEntry[] = []) {
    const mods = [
      ...['P', 'S'].flatMap((side) => Array.from({ length: 5 }, (_, i) => mod(`${side}${i}`, side as 'P' | 'S'))),
      ...['P', 'S'].flatMap((side) => Array.from({ length: 4 }, (_, i) => mod(`d${side}${i}`, side as 'P' | 'S', `d${side}${i}`, 1, 'desecrated'))),
      mod('blood', 'S', 'Blood', 1, 'bloodforged'), mod('alloy', 'P', 'Alloy', 1, 'alloy'),
      { ...mod('implicit', 'P', 'Corruption', 1, 'corrupted'), t: 'C' as const },
      ...['Fire', 'Cold', 'Lightning', 'Chaos'].map((res) => mod(res, 'S', `${res}Resistance`)),
      ...extra,
    ];
    const omen = (id: string, operation: import('@webpob/data').CraftOmenDef['operation'],
      fields: Partial<import('@webpob/data').CraftOmenDef> = {}): import('@webpob/data').CraftOmenDef => ({
      id, operation, group: 'equipment', exclusiveGroup: id, en: id, zh: '预兆', zhTw: '預兆',
      descEn: '', descZh: '', descZhTw: '', ...fields,
    });
    const mark = (id: string, kind: import('@webpob/data').CraftMarkDef['kind'],
      fields: Partial<import('@webpob/data').CraftMarkDef> = {}): import('@webpob/data').CraftMarkDef => ({
      id, kind, minLevel: 0, targetGroup: 'jewellery', en: id, zh: '印记', zhTw: '印記',
      descEn: '', descZh: '', descZhTw: '', ...fields,
    });
    const testCtx: CraftDataContext = { ...ctx, mods, modById: new Map(mods.map((m) => [m.id, m])),
      bases: {
        Test: { itemClass: 'Ring', tags: ['ring'], socketLimit: 1, implicit: '+(1-10) to maximum Life' },
        Jewel: { itemClass: 'Jewel', tags: ['jewel'] },
        Transformed: { itemClass: 'Ring', tags: ['ring'], subType: 'New', socketLimit: 2, implicit: '+(5-10) to Strength' },
      },
      meta: { ...ctx.meta, defaultNormalWeight: 1000, familyWeights: {}, modWeights: {},
        verisiumTransforms: { Test: ['Transformed', 'Missing'] },
        marks: [mark('forge', 'forgemark'), mark('forge35', 'forgemark', { minLevel: 35 }), mark('forge50', 'forgemark', { minLevel: 50 }),
          mark('upgrade', 'upgrading_forgemark', { maxItemLevel: 35 }),
          mark('bloodmark', 'bloodmark', { sideRestriction: 'S', bloodforgedFaction: 'karui' }),
          mark('weaponmark', 'forgemark', { targetGroup: 'weapon' }),
          mark('jewelmark', 'forgemark', { targetGroup: 'jewel' }),
          mark('beltmark', 'forgemark', { targetGroup: 'amulet_belt' })],
        catalysts: [
          { id: 'ordinaryCat', qualityTag: 'life', matchTags: ['life'], en: 'Catalyst', zh: '催化剂', zhTw: '催化劑' },
          { id: 'refinedCat', qualityTag: 'life', matchTags: ['life'], targetCategory: 'jewel', en: 'Refined Catalyst', zh: '精炼催化剂', zhTw: '精煉催化劑' },
        ],
        bones: [
          { id: 'bone', targetGroup: 'accessory', minLevel: 0, en: 'Bone', zh: '骸骨', zhTw: '骸骨', descEn: '', descZh: '', descZhTw: '' },
          { id: 'PreservedCranium', targetGroup: 'jewel', minLevel: 0, en: 'Cranium', zh: '颅骨', zhTw: '顱骨', descEn: '', descZh: '', descZhTw: '' },
        ],
        omens: [
          ...ctx.meta.omens,
          omen('OmenofSinistralAlchemy', 'alchemy', { alchemyMaxSide: 'P' }),
          omen('OmenofDextralAlchemy', 'alchemy', { alchemyMaxSide: 'S' }),
          omen('OmenofSinistralCoronation', 'regal', { addSide: 'P' }),
          omen('OmenofDextralCoronation', 'regal', { addSide: 'S' }),
          omen('OmenofGreaterAnnulment', 'annul', { removeCount: 2 }),
          omen('OmenoftheBlessed', 'divine', { rerollImplicitsOnly: true }),
          omen('OmenofSanctification', 'divine', { sanctify: true }),
          omen('OmenofPutrefaction', 'desecrate', { putrefyCorrupt: true }),
          omen('OmenofCorruption', 'vaal', { removeDoNothing: true }),
        ].filter((o, i, all) => !all.slice(i + 1).some((a) => a.id === o.id)),
        currencies: [...ctx.meta.currencies, { id: 'testVaal', tier: 'normal', operation: 'vaal', minLevel: 0,
          en: 'Vaal Orb', zh: '瓦尔宝珠', zhTw: '瓦爾寶珠', descEn: '', descZh: '', descZhTw: '' }],
      },
    };
    const item = createBlankCraftingItem('Test', testCtx, { rarity: 'RARE', itemLevel: 82 });
    function add(id: string, flags: Partial<import('./types.js').CraftedAffixInstance> = {}) {
      const def = testCtx.modById.get(id)!;
      const affix = { ...instantiateRolledMod(def, def.t === 'S' ? 'S' : 'P', () => 0.5), ...flags };
      (affix.side === 'P' ? item.prefixes : item.suffixes).push(affix);
      return affix;
    }
    return { testCtx, item, add };
  }
  const currency = (id: string) => ({ kind: 'currency', id } as const);

  it('excludes intersecting modifier families across prefix and suffix rolls', () => {
    const first = { ...mod('spell'), families: ['spell', 'skill-level'] };
    const conflict = { ...mod('projectile', 'S'), families: ['skill-level', 'projectile'] };
    const allowed = { ...mod('attack', 'S'), families: ['attack-speed'] };
    const { testCtx, item, add } = fixture([first, conflict, allowed]);
    const held = add(first.id);
    testCtx.mods = [first, conflict, allowed];
    expect(computePoolProbabilities(item, testCtx).suffixGroups.map(g => g.group)).toEqual(['attack']);
    expect(computePoolProbabilities(item, testCtx, { excludeUid: held.uid }).suffixGroups.map(g => g.group))
      .toEqual(expect.arrayContaining(['projectile', 'attack']));
  });

  it('blocks same-family corruption on both new and historical items', () => {
    const cold = {
      ...mod('cold-implicit', 'P', 'ColdSkill', 1, 'corrupted'),
      t: 'C' as const, s: ['+1 to Level of all Cold Spell Skills'], families: ['skill-level'],
    };
    const chaos = { ...cold, id: 'chaos-implicit', g: 'ChaosSkill', s: ['+1 to Level of all Chaos Spell Skills'] };
    const life = { ...cold, id: 'life-implicit', g: 'Life', s: ['+25 to maximum Life'], families: ['life'] };
    const hybrid = { ...cold, id: 'hybrid-implicit', g: 'Hybrid', families: ['skill-level', 'life'] };
    const { testCtx, item } = fixture([cold, chaos, life, hybrid]);
    const blank = { ...item, rarity: 'NORMAL' as const, socketCount: 0, socketLimit: 0, baseSocketMax: 0 };
    const action = { kind: 'double_corrupt' as const };
    testCtx.mods = [cold, chaos];
    expect(validateCraftAction(blank, action, ['OmenofCorruption'], testCtx).valid).toBe(false);
    testCtx.mods = [hybrid, cold, chaos, life];
    const crafted = applyCraftAction(blank, action, ['OmenofCorruption'], testCtx, () => 0);
    expect(crafted.nextState.corruptedImplicits).toEqual([cold.s[0], life.s[0]]);
    const legacy = { ...blank, corrupted: true, corruptedImplicits: cold.s, corruptedImplicitGroups: [cold.g] };
    const upgraded = applyCraftAction(legacy, action, ['OmenofCorruption'], testCtx, () => 0);
    expect(upgraded.nextState.corruptedImplicits).toEqual([cold.s[0], life.s[0]]);
  });

  it('P1-1 resolves shared Flask/Charm modifiers and ranks them in both pools', () => {
    const shared = { ...mod('shared', 'S', 'Shared', 1, 'flask'), pools: ['flask', 'charm'] as const };
    const { testCtx, item } = fixture([{ ...shared, pools: [...shared.pools] }]);
    for (const pool of ['flask', 'charm'] as const) {
      item.itemClass = pool === 'charm' ? 'Charm' : 'Flask';
      const tiers = computePoolProbabilities(item, testCtx, { pool }).suffixGroups.flatMap((g) => g.tiers);
      expect(tiers.map((t) => t.mod.id)).toContain('shared');
      expect(tiers[0]?.tierRank).toBe(1);
      const blank = { ...item, rarity: 'NORMAL' as const };
      const crafted = applyCraftAction(blank, currency('OrbofTransmutation'), [], testCtx, () => 0);
      expect(crafted.ok).toBe(true); expect(crafted.addedAffixes[0]?.pool).toBe(pool);
    }
  });

  it('P2-1 removes dynamic addsTags together with the excluded affix', () => {
    const blocker = { ...mod('blocker'), at: ['no_cold'] };
    const cold = { ...mod('cold'), wk: [['no_cold', 0], ['default', 1000]] as Array<[string, number]> };
    const { testCtx, item, add } = fixture([blocker, cold]);
    const old = add('blocker');
    expect(computePoolProbabilities(item, testCtx).prefixGroups.some((g) => g.group === 'cold')).toBe(false);
    const report = computePoolProbabilities(item, testCtx, { excludeUid: old.uid });
    expect(report.prefixGroups.some((g) => g.group === 'cold')).toBe(true);
    expect(report.prefixGroups.some((g) => g.group === 'blocker')).toBe(true);
    expect(item.prefixes[0]?.addsTags).toEqual(['no_cold']);
  });

  it('F03 retains highest eligible low-only families, tied tiers and ordinary zero-minimum behavior', () => {
    const { testCtx, item } = fixture([mod('low', 'P', 'Low', 1), mod('bestLow', 'P', 'Low', 20),
      mod('tiedLow', 'P', 'Low', 20), mod('future', 'P', 'Low', 90),
      mod('mid', 'S', 'Tiered', 10), mod('high', 'S', 'Tiered', 60)]);
    const ids = (minLevel: number) => [...computePoolProbabilities(item, testCtx, { minLevel }).prefixGroups,
      ...computePoolProbabilities(item, testCtx, { minLevel }).suffixGroups].flatMap((g) => g.tiers.map((t) => t.mod.id));
    expect(ids(35)).toEqual(expect.arrayContaining(['bestLow', 'tiedLow', 'high']));
    expect(ids(35)).not.toEqual(expect.arrayContaining(['low']));
    expect(ids(35)).not.toContain('mid'); expect(ids(35)).not.toContain('future');
    expect(ids(0)).toEqual(expect.arrayContaining(['low', 'bestLow', 'tiedLow', 'mid', 'high']));
    item.itemLevel = 34;
    expect(computePoolProbabilities(item, testCtx, { minLevel: 35 }).totalWeight).toBe(0);
    expect(validateCraftAction(item, currency('GreaterExaltedOrb'), [], testCtx).valid).toBe(false);
  });

  it('F03 applies faction eligibility before the minimum-level family exception', () => {
    const { testCtx, item } = fixture([
      { ...mod('karui', 'S', 'Faction', 20, 'bloodforged'), tags: ['karui_mod'] },
      { ...mod('vampire', 'S', 'Faction', 30, 'bloodforged'), tags: ['vampire_mod'] },
    ]);
    const report = computePoolProbabilities(item, testCtx, { pool: 'bloodforged', minLevel: 35, bloodforgedFaction: 'karui' });
    expect(report.suffixGroups.flatMap((g) => g.tiers.map((t) => t.mod.id))).toEqual(expect.arrayContaining(['karui', 'blood']));
    expect(report.suffixGroups.flatMap((g) => g.tiers.map((t) => t.mod.id))).not.toContain('vampire');
    expect(report.suffixGroups.every((g) => g.confidence === 'bloodforged_uniform')).toBe(true);
  });

  it.each(['destroyed', 'corrupted', 'sanctified'] as const)('blocks incompatible modifying actions on %s items without consuming anything', (flag) => {
    const { testCtx, item, add } = fixture(); add('P0'); item[flag] = true;
    const actions: import('./types.js').CraftActionPayload[] = [currency('ExaltedOrb'), { kind: 'bone', id: 'bone' },
      { kind: 'socket_rune', runeName: "Thrud's Might" }, { kind: 'unsocket_rune', index: 0 }, { kind: 'vaal_infuser' },
      { kind: 'mark', id: 'forge', targetUid: item.prefixes[0]!.uid }, { kind: 'reforge_marks' }, { kind: 'alloy', modId: 'alloy' },
      { kind: 'verisium', targetBaseName: 'Transformed' }, { kind: 'catalyst', id: 'ordinaryCat' }, { kind: 'flux', id: 'VoidFlux' },
      { kind: 'essence', id: 'CurrencyCorruptedEssenceAbyss' }, { kind: 'reveal' }, { kind: 'reroll_reveal' }, { kind: 'pick_reveal', choiceIndex: 0 }];
    for (const action of actions) {
      if (flag === 'corrupted' && (action.kind === 'socket_rune' || action.kind === 'unsocket_rune')) continue;
      const result = applyCraftAction(item, action, ['OmenofGreaterAnnulment'], testCtx, () => 0);
      expect(result.ok).toBe(false); expect(result.nextState).toBe(item); expect(result.consumedMaterials).toEqual({});
      expect(result.validation.reasonCode).toBe(flag);
    }
  });

  it('F02 requires four modifiers and forbids existing fractures or forgemarks', () => {
    const { testCtx, item, add } = fixture();
    add('P0'); add('P1'); add('S0');
    const action = currency('FracturingOrb');
    expect(validateCraftAction(item, action, [], testCtx).reasonCode).toBe('fracture_count');
    add('S1');
    const result = applyCraftAction(item, action, [], testCtx, () => 0.999);
    expect(result.ok).toBe(true);
    expect([...result.nextState.prefixes, ...result.nextState.suffixes].filter((a) => a.isFractured)).toHaveLength(1);
    item.prefixes[0]!.forgemark = { markId: 'forge', kind: 'forgemark', minLevel: 0 };
    expect(validateCraftAction(item, action, [], testCtx).valid).toBe(false);
    delete item.prefixes[0]!.forgemark; item.prefixes[0]!.isFractured = true;
    expect(validateCraftAction(item, action, [], testCtx).valid).toBe(false);
  });

  it('B7 blocks Fracturing Orb even with four ordinary modifiers alongside a Desecrated one', () => {
    const { testCtx, item, add } = fixture();
    add('P0'); add('P1'); add('S0'); add('S1'); add('dS0', { isDesecrated: true });
    const result = applyCraftAction(item, currency('FracturingOrb'), [], testCtx, () => 0);
    expect(result.ok).toBe(false);
    expect(result.validation).toMatchObject({
      reasonCode: 'desecrated_blocks_fracture',
      reasonEn: 'Fracturing Orb cannot be used on items with a Desecrated modifier.',
      reasonZh: '破溃宝珠不能用于带有深渊亵渎词缀的物品。',
      reasonZhTw: '破裂石不能用於帶有深淵褻瀆詞綴的物品。',
    });
  });

  it.each([undefined, 'OmenofSinistralNecromancy', 'OmenofDextralNecromancy'])('F04 desecrates full items respecting eligible replacement sides (%s)', (omen) => {
    const { testCtx, item, add } = fixture();
    for (let i = 0; i < 3; i += 1) { add(`P${i}`, { isFractured: i === 0 }); add(`S${i}`); }
    const result = applyCraftAction(item, { kind: 'bone', id: 'bone' }, omen ? [omen] : [], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.removedAffixes).toHaveLength(1);
    expect(result.removedAffixes[0]?.isFractured).not.toBe(true);
    expect(result.nextState.pendingDesecration?.side).toBe(result.removedAffixes[0]?.side);
    if (omen) expect(result.nextState.pendingDesecration?.side).toBe(omen.includes('Sinistral') ? 'P' : 'S');
    expect(item.prefixes).toHaveLength(3); expect(item.suffixes).toHaveLength(3);
  });

  it('F04 refuses a full side with no removable modifier', () => {
    const { testCtx, item, add } = fixture();
    for (let i = 0; i < 3; i++) add(`P${i}`, { isFractured: true });
    expect(validateCraftAction(item, { kind: 'bone', id: 'bone' }, ['OmenofSinistralNecromancy'], testCtx).valid).toBe(false);
  });

  it('F05 Essence creates an identified Abyssal Mark and Bone deterministically consumes it for top-half reveal', () => {
    const { testCtx, item, add } = fixture([
      mod('desLow', 'S', 'DesTiered', 1, 'desecrated'), mod('desMid', 'S', 'DesTiered', 20, 'desecrated'),
      mod('desHigh', 'S', 'DesTiered', 40, 'desecrated'), mod('desBest', 'S', 'DesTiered', 60, 'desecrated'),
    ]);
    add('P0'); add('S0');
    const essence = applyCraftAction(item, { kind: 'essence', id: 'CurrencyCorruptedEssenceAbyss' }, [], testCtx, () => 0);
    expect(essence.ok).toBe(true); expect(essence.addedAffixes[0]?.isMarkOfAbyssalLord).toBe(true);
    const marked = essence.addedAffixes[0]!;
    const bone = applyCraftAction(essence.nextState, { kind: 'bone', id: 'bone' }, ['OmenofSinistralNecromancy'], testCtx, () => 0.999);
    expect(bone.removedAffixes.map((a) => a.uid)).toEqual([marked.uid]);
    expect(bone.nextState.pendingDesecration).toMatchObject({ side: 'S', upgradedFromMark: true });
    // Restrict this reveal to the tiered family, then choose the bottom of its allowed half.
    const tierOnly = { ...testCtx, mods: testCtx.mods.filter((m) => m.g === 'DesTiered') };
    const reveal = applyCraftAction(bone.nextState, { kind: 'reveal' }, [], tierOnly, () => 0.999);
    expect(reveal.nextState.pendingDesecration?.revealedChoices?.[0]?.level).toBeGreaterThanOrEqual(40);
  });

  it('F05 escalates Jewel Unstable Desecration risk and logs destruction in three languages', () => {
    const { testCtx } = fixture();
    const item = createBlankCraftingItem('Jewel', testCtx, { rarity: 'RARE', itemLevel: 82 });
    const first = applyCraftAction(item, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0);
    expect(first.nextState.unstableDesecrationCount).toBe(1); expect(first.nextState.destroyed).not.toBe(true);
    const repeat = { ...item, unstableDesecrationCount: 1 };
    const fail = applyCraftAction(repeat, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0.24);
    expect(fail.nextState.unstableDesecrationCount).toBe(2); expect(fail.nextState.destroyed).toBe(true);
    expect(fail.logEn).toContain('destroyed'); expect(fail.logZh).toContain('摧毁'); expect(fail.logZhTw).toContain('摧毀');
    const survive = applyCraftAction(repeat, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0.25);
    expect(survive.nextState.destroyed).not.toBe(true);
    expect(applyCraftAction({ ...item, unstableDesecrationCount: 9 }, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0.74).nextState.destroyed).toBe(true);
    expect(applyCraftAction({ ...item, unstableDesecrationCount: 9 }, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0.75).nextState.destroyed).not.toBe(true);
  });

  it('F05 allows repeat Jewel desecration after picking the first modifier', () => {
    const { testCtx } = fixture();
    const item = createBlankCraftingItem('Jewel', testCtx, { rarity: 'RARE' });
    const bone = applyCraftAction(item, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0);
    const reveal = applyCraftAction(bone.nextState, { kind: 'reveal' }, [], testCtx, () => 0);
    const pick = applyCraftAction(reveal.nextState, { kind: 'pick_reveal', choiceIndex: 0 }, [], testCtx, () => 0);
    expect(pick.nextState.prefixes.some((a) => a.isDesecrated)).toBe(true);
    const repeat = applyCraftAction(pick.nextState, { kind: 'bone', id: 'PreservedCranium' }, [], testCtx, () => 0.999);
    expect(repeat.ok).toBe(true); expect(repeat.nextState.unstableDesecrationCount).toBe(2);
    expect(repeat.nextState.pendingDesecration).toBeDefined();
  });

  it.each(['OmenofSinistralAlchemy', 'OmenofDextralAlchemy'])('Alchemy discards Magic affixes and rolls four fresh directed mods (%s)', (omen) => {
    const { testCtx, item, add } = fixture(); item.rarity = 'MAGIC'; const old = add('P4'); add('S4');
    const result = applyCraftAction(item, currency('OrbofAlchemy'), [omen], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.nextState.rarity).toBe('RARE');
    expect(result.removedAffixes).toHaveLength(2); expect(result.addedAffixes).toHaveLength(4);
    expect(result.nextState.prefixes).toHaveLength(omen.includes('Sinistral') ? 3 : 1);
    expect(result.nextState.suffixes).toHaveLength(omen.includes('Sinistral') ? 1 : 3);
    expect(result.addedAffixes.every((a) => a.uid !== old.uid)).toBe(true);
    expect(result.remainingOmenIds).toEqual([]);
  });

  it.each(['OmenofSinistralCoronation', 'OmenofDextralCoronation'])('F08 directs the Regal affix (%s)', (omen) => {
    const { testCtx, item, add } = fixture(); item.rarity = 'MAGIC'; add('P4'); add('S4');
    const result = applyCraftAction(item, currency('RegalOrb'), [omen], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.addedAffixes[0]?.side).toBe(omen.includes('Sinistral') ? 'P' : 'S');
    expect(result.validation.consumedOmenIds).toEqual([omen]);
  });

  it('Flux selects randomly among multiple non-fractured resistance sources', () => {
    const { testCtx, item, add } = fixture(); const fire = add('Fire'); const cold = add('Cold'); add('Lightning', { isFractured: true });
    for (const [roll, uid] of [[0, fire.uid], [0.999, cold.uid]] as const) {
      const result = applyCraftAction(item, { kind: 'flux', id: 'VoidFlux' }, [], testCtx, () => roll);
      expect(result.ok).toBe(true); expect(result.removedAffixes[0]?.uid).toBe(uid);
      expect(result.addedAffixes[0]?.group).toBe('ChaosResistance');
      expect(result.nextState.suffixes.some((a) => a.isFractured)).toBe(true);
    }
    expect(validateCraftAction(item, { kind: 'flux', id: 'VoidFlux' }, [], { ...testCtx, mods: testCtx.mods.filter((m) => m.g !== 'ChaosResistance') }).valid).toBe(false);
  });

  it('F07 separates refined Jewel catalysts from Ring/Amulet catalysts', () => {
    const { testCtx, item } = fixture(); const jewel = createBlankCraftingItem('Jewel', testCtx, { rarity: 'RARE' });
    expect(applyCraftAction(jewel, { kind: 'catalyst', id: 'refinedCat' }, [], testCtx, () => 0).nextState.catalystQuality).toBe(20);
    expect(validateCraftAction(jewel, { kind: 'catalyst', id: 'ordinaryCat' }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction(item, { kind: 'catalyst', id: 'refinedCat' }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction(item, { kind: 'catalyst', id: 'ordinaryCat' }, [], testCtx).valid).toBe(true);
    expect(validateCraftAction({ ...item, itemClass: 'Belt' }, { kind: 'catalyst', id: 'ordinaryCat' }, [], testCtx).valid).toBe(false);
  });

  it('F08 Greater Annulment removes sequential eligible mods under side and Light constraints', () => {
    const { testCtx, item, add } = fixture(); add('P0', { isFractured: true }); add('P1'); add('P2'); add('S0');
    const result = applyCraftAction(item, currency('OrbofAnnulment'), ['OmenofGreaterAnnulment', 'OmenofSinistralAnnulment'], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.removedAffixes).toHaveLength(2);
    expect(result.removedAffixes.every((a) => a.side === 'P' && !a.isFractured)).toBe(true);
    const desItem = fixture(); desItem.add('dP0', { isDesecrated: true }); desItem.add('P0'); desItem.add('dS0', { isDesecrated: true });
    const light = applyCraftAction(desItem.item, currency('OrbofAnnulment'), ['OmenofGreaterAnnulment', 'OmenofLight'], desItem.testCtx, () => 0);
    expect(light.removedAffixes).toHaveLength(2); expect(light.removedAffixes.every((a) => a.isDesecrated)).toBe(true);
  });

  it('F08 Greater Annulment requires two eligible removals under active restrictions', () => {
    const { testCtx, item, add } = fixture(); add('P0'); add('S0');
    const result = applyCraftAction(item, currency('OrbofAnnulment'), ['OmenofGreaterAnnulment', 'OmenofSinistralAnnulment'], testCtx, () => 0);
    expect(result.ok).toBe(false); expect(result.nextState).toBe(item); expect(result.consumedMaterials).toEqual({});
  });

  it('F08 Blessed rerolls only implicit numeric ranges while Sanctification scales every explicit and locks the item', () => {
    const { testCtx, item, add } = fixture(); const ordinary = add('P0'); add('S0', { isFractured: true });
    item.implicits = ['+1 to maximum Life'];
    const blessed = applyCraftAction(item, currency('DivineOrb'), ['OmenoftheBlessed'], testCtx, () => 0.999);
    expect(blessed.ok).toBe(true); expect(blessed.nextState.implicits).toEqual(['+10 to maximum Life']);
    expect(blessed.nextState.prefixes).toEqual(item.prefixes); expect(blessed.nextState.suffixes).toEqual(item.suffixes);
    const sanctified = applyCraftAction(item, currency('DivineOrb'), ['OmenofSanctification'], testCtx, () => 0);
    expect(sanctified.ok).toBe(true); expect(sanctified.nextState.sanctified).toBe(true);
    for (const affix of [...sanctified.nextState.prefixes, ...sanctified.nextState.suffixes]) {
      expect(affix.sanctifiedMultiplier).toBe(0.78); expect(affix.rolls).toEqual([12]);
      expect(affix.enLines[0]).toContain('+12'); expect(affix.zhLines[0]).toContain('+12');
    }
    expect(ordinary.rolls).toEqual([15]);
    expect(validateCraftAction(sanctified.nextState, currency('DivineOrb'), [], testCtx).reasonCode).toBe('sanctified');
    expect(validateCraftAction({ ...item, rarity: 'MAGIC' }, currency('DivineOrb'), ['OmenofSanctification'], testCtx).valid).toBe(false);
  });

  it('F08 Blessed rerolls corrupted implicit ranges and preserves unrelated implicit lines', () => {
    const { testCtx, item, add } = fixture(); add('P0');
    item.implicits = ['+2 to Strength', '+1 to maximum Life'];
    item.corruptedImplicits = ['+10 to maximum Life'];
    const result = applyCraftAction(item, currency('DivineOrb'), ['OmenoftheBlessed'], testCtx, () => 0.999);
    expect(result.ok).toBe(true); expect(result.nextState.implicits).toEqual(['+2 to Strength', '+10 to maximum Life']);
    expect(result.nextState.corruptedImplicits).toEqual(['+20 to maximum Life']);
    expect(result.nextState.prefixes).toEqual(item.prefixes);
  });

  it('F08 Putrefaction replaces all non-fractured affixes and allows the full corrupted reveal queue', () => {
    const { testCtx, item, add } = fixture(); const fractured = add('P0', { isFractured: true });
    add('dP0', { isDesecrated: true }); add('S0', { forgemark: { markId: 'forge', kind: 'forgemark', minLevel: 0 } });
    const result = applyCraftAction(item, { kind: 'bone', id: 'bone' }, ['OmenofPutrefaction'], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.nextState.corrupted).toBe(true); expect(result.removedAffixes).toHaveLength(2);
    expect(result.nextState.prefixes[0]?.uid).toBe(fractured.uid);
    expect(1 + (result.nextState.pendingDesecrations?.length ?? 0)).toBe(5);
    let next = result.nextState; let picks = 0;
    while (next.pendingDesecration && picks < 8) {
      const reveal = applyCraftAction(next, { kind: 'reveal' }, [], testCtx, () => 0);
      expect(reveal.ok).toBe(true); expect(reveal.nextState.pendingDesecration?.revealedChoices?.length).toBeGreaterThan(0);
      const pick = applyCraftAction(reveal.nextState, { kind: 'pick_reveal', choiceIndex: 0 }, [], testCtx, () => 0);
      expect(pick.ok).toBe(true); next = pick.nextState; picks++;
    }
    expect(picks).toBe(5); expect(next.pendingDesecration).toBeUndefined();
    expect(next.prefixes.length + next.suffixes.length).toBe(6);
    expect(validateCraftAction(next, currency('DivineOrb'), [], testCtx).reasonCode).toBe('corrupted');
  });

  it('F08 prunes Putrefaction queue entries invalidated by a previously chosen shared family', () => {
    const { testCtx, item } = fixture();
    testCtx.mods = [mod('sharedP', 'P', 'Shared', 1, 'desecrated'), mod('sharedS', 'S', 'Shared', 1, 'desecrated')];
    const putrefy = applyCraftAction(item, { kind: 'bone', id: 'bone' }, ['OmenofPutrefaction'], testCtx, () => 0);
    const reveal = applyCraftAction(putrefy.nextState, { kind: 'reveal' }, [], testCtx, () => 0);
    const pick = applyCraftAction(reveal.nextState, { kind: 'pick_reveal', choiceIndex: 0 }, [], testCtx, () => 0);
    expect(pick.ok).toBe(true); expect(pick.nextState.pendingDesecration).toBeUndefined();
    expect(pick.nextState.pendingDesecrations).toBeUndefined();
  });

  it('F01 applies multiple Forgemarks before reforging distinct ordinary Fractured affixes using tier fallback', () => {
    const { testCtx, item, add } = fixture(); const first = add('P0'); const second = add('S0');
    const one = applyCraftAction(item, { kind: 'mark', id: 'forge35', targetUid: first.uid }, [], testCtx, () => 0);
    const two = applyCraftAction(one.nextState, { kind: 'mark', id: 'forge50', targetUid: second.uid }, [], testCtx, () => 0);
    expect(two.ok).toBe(true); expect(two.nextState.prefixes[0]?.forgemark?.minLevel).toBe(35);
    expect(item.prefixes[0]?.forgemark).toBeUndefined();
    const reforge = applyCraftAction(two.nextState, { kind: 'reforge_marks' }, [], testCtx, () => 0);
    expect(reforge.ok).toBe(true); expect(reforge.addedAffixes).toHaveLength(2);
    expect(reforge.nextState.rarity).toBe('RARE');
    expect(reforge.addedAffixes.every((a) => a.isFractured && !a.forgemark && a.pool === 'item')).toBe(true);
    expect(new Set(reforge.addedAffixes.map((a) => a.group)).size).toBe(2);
    expect(validateCraftAction(reforge.nextState, { kind: 'mark', id: 'forge', targetUid: reforge.addedAffixes[0]!.uid }, [], testCtx).valid).toBe(false);
  });

  it('F01 allows Magic and Desecrated targets while enforcing rarity, class, side, level and lock rules', () => {
    const { testCtx, item, add } = fixture(); const aff = add('P0'); const action = { kind: 'mark', id: 'forge', targetUid: aff.uid } as const;
    expect(validateCraftAction({ ...item, rarity: 'NORMAL' }, action, [], testCtx)).toMatchObject({
      valid: false, reasonEn: 'Marks require a Magic or Rare item.',
      reasonZh: '印记只能用于魔法或稀有物品。', reasonZhTw: '印記只能用於魔法或稀有物品。',
    });
    expect(validateCraftAction({ ...item, rarity: 'MAGIC' }, action, [], testCtx).valid).toBe(true);
    expect(validateCraftAction({ ...item, prefixes: [{ ...aff, isDesecrated: true }] }, action, [], testCtx).valid).toBe(true);
    for (const id of ['missing', 'weaponmark', 'jewelmark', 'beltmark', 'bloodmark']) expect(validateCraftAction(item, { ...action, id }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction(item, { ...action, targetUid: 'missing' }, [], testCtx).valid).toBe(false);
    for (const flags of [{ isFractured: true }, { forgemark: { markId: 'forge', kind: 'forgemark' as const, minLevel: 0 } }]) {
      expect(validateCraftAction({ ...item, prefixes: [{ ...aff, ...flags }] }, action, [], testCtx).valid).toBe(false);
    }
    expect(validateCraftAction({ ...item, itemLevel: 34 }, { ...action, id: 'forge35' }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction(item, { kind: 'reforge_marks' }, [], testCtx).valid).toBe(false);
  });

  it.each(['forge', 'bloodmark'])('B1 keeps Magic rarity through %s, bench, Annulment and Perfect Augmentation', (id) => {
    const { testCtx, item, add } = fixture([mod('highPrefix', 'P', 'High', 75)]);
    item.rarity = 'MAGIC';
    const prefix = add('P0');
    const suffix = add('S0');
    const marked = applyCraftAction(item, { kind: 'mark', id, targetUid: suffix.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    const bench = applyCraftAction(marked.nextState, { kind: 'reforge_marks' }, [], testCtx, () => 0);
    expect(bench.nextState.rarity).toBe('MAGIC');
    expect(bench.addedAffixes[0]).toMatchObject({ side: 'S', isFractured: true, pool: id === 'forge' ? 'item' : 'bloodforged' });
    const annul = applyCraftAction(bench.nextState, currency('OrbofAnnulment'), [], testCtx, () => 0.99);
    expect(annul.removedAffixes[0]?.uid).toBe(prefix.uid);
    const aug = applyCraftAction(annul.nextState, currency('PerfectOrbofAugmentation'), [], testCtx, () => 0);
    expect(aug.ok).toBe(true);
    expect(aug.nextState.rarity).toBe('MAGIC');
    expect(aug.nextState.suffixes).toEqual(bench.addedAffixes);
  });

  it.each(['forge', 'bloodmark'])('B2–B3 %s clears Desecration immediately so a Bone can replace the mark on a full Rare', (id) => {
    const { testCtx, item, add } = fixture();
    add('P0'); add('P1'); add('P2'); add('S0'); add('S1');
    const target = add('dS0', { isDesecrated: true });
    const bone = { kind: 'bone', id: 'bone' } as const;
    expect(validateCraftAction(item, bone, [], testCtx).valid).toBe(false);
    const marked = applyCraftAction(item, { kind: 'mark', id, targetUid: target.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    expect(marked.nextState.suffixes[2]?.isDesecrated).not.toBe(true);
    expect(target.isDesecrated).toBe(true);
    const replaced = applyCraftAction(marked.nextState, bone, [], testCtx, () => 0.99);
    expect(replaced.removedAffixes[0]).toMatchObject({ uid: target.uid, forgemark: { markId: id } });
    expect(replaced.nextState.pendingDesecration?.side).toBe('S');
  });

  it.each(['forge', 'bloodmark'])('B3 Whittling treats an unrevealed %s as level zero with or without Erasure', (id) => {
    const { testCtx, item, add } = fixture();
    add('P0'); add('S0');
    const target = add('Fire', { level: 80 });
    const marked = applyCraftAction(item, { kind: 'mark', id, targetUid: target.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    for (const omens of [['OmenofWhittling'], ['OmenofWhittling', 'OmenofDextralErasure']]) {
      const chaos = applyCraftAction(marked.nextState, currency('ChaosOrb'), omens, testCtx, () => 0);
      expect(chaos.removedAffixes[0]?.uid).toBe(target.uid);
      expect(chaos.addedAffixes).toHaveLength(1);
    }
    const otherSide = applyCraftAction(marked.nextState, currency('ChaosOrb'), ['OmenofWhittling', 'OmenofSinistralErasure'], testCtx, () => 0);
    expect(otherSide.removedAffixes[0]?.side).toBe('P');
  });

  it('B3 Annulment, Alloys and high Essences can remove an unrevealed mark', () => {
    const { testCtx, item, add } = fixture([ctx.modById.get('EssenceIncreasedManaPercent1')!, ctx.modById.get('EssenceBreach')!]);
    const target = add('S0');
    const marked = applyCraftAction(item, { kind: 'mark', id: 'bloodmark', targetUid: target.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    for (const action of [currency('OrbofAnnulment'), { kind: 'alloy', modId: 'alloy' },
      { kind: 'essence', id: 'CurrencyPerfectEssenceMana' }, { kind: 'essence', id: 'CurrencyCorruptedEssenceBreach' }] as const) {
      const result = applyCraftAction(marked.nextState, action, [], testCtx, () => 0);
      expect(result.removedAffixes[0]?.uid).toBe(target.uid);
    }
  });

  it('rejects either representation of unfractured Bloodforged affixes and enforces suffix-only Bloodmarks', () => {
    const { testCtx, item, add } = fixture();
    const forge = testCtx.meta.marks!.find((m) => m.id === 'forge')!;
    const flagged = add('S0', { isBloodforged: true });
    const pooled = add('blood', { isBloodforged: false });
    for (const aff of [flagged, pooled]) {
      expect(validateCraftAction(item, { kind: 'mark', id: forge.id, targetUid: aff.uid }, [], testCtx).reasonCode).toBe('invalid_mark_affix');
    }
    expect(getEligibleMarkTargets(item, forge)).toEqual([]);
    expect(getEligibleMarkTargets(item, forge, testCtx)).toEqual([]);
    const prefix = add('P0');
    const bloodmark = testCtx.meta.marks!.find((m) => m.id === 'bloodmark')!;
    delete bloodmark.sideRestriction;
    expect(validateCraftAction(item, { kind: 'mark', id: bloodmark.id, targetUid: prefix.uid }, [], testCtx).reasonCode).toBe('invalid_mark_affix');
    expect(getEligibleMarkTargets(item, bloodmark)).toEqual([]);
  });

  it('filters crafted and top-tier upgrade targets and checks the replacement pool when data is available', () => {
    const { testCtx, item, add } = fixture([mod('higher', 'P', 'P0', 20)]);
    const upgrade = testCtx.meta.marks!.find((m) => m.id === 'upgrade')!;
    item.itemLevel = 35;
    const low = add('P0');
    const best = add('S0');
    expect(getEligibleMarkTargets(item, upgrade)).toEqual([low, best]);
    expect(getEligibleMarkTargets(item, upgrade, testCtx)).toEqual([low]);
    low.isCrafted = true;
    expect(getEligibleMarkTargets(item, upgrade)).toEqual([best]);
    expect(getEligibleMarkTargets(item, upgrade, testCtx)).toEqual([]);
    const forge = testCtx.meta.marks!.find((m) => m.id === 'forge')!;
    expect(getEligibleMarkTargets(item, forge, { ...testCtx, mods: [] })).toEqual([]);
  });

  it('F01 upgrading Forgemark picks the next higher eligible tier and rolls fresh values', () => {
    const { testCtx, item, add } = fixture([mod('tierLow', 'P', 'Upgrade', 1), mod('tierNext', 'P', 'Upgrade', 20), mod('tierBest', 'P', 'Upgrade', 30)]);
    item.itemLevel = 35; const old = add('tierLow');
    const marked = applyCraftAction(item, { kind: 'mark', id: 'upgrade', targetUid: old.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    const reforge = applyCraftAction(marked.nextState, { kind: 'reforge_marks' }, [], testCtx, () => 0);
    expect(reforge.addedAffixes[0]).toMatchObject({ modId: 'tierNext', tierRank: 2, isFractured: true, rolls: [10] });
    expect(validateCraftAction({ ...item, itemLevel: 36 }, { kind: 'mark', id: 'upgrade', targetUid: old.uid }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction({ ...item, prefixes: [{ ...old, modId: 'tierBest', level: 30 }] }, { kind: 'mark', id: 'upgrade', targetUid: old.uid }, [], testCtx).valid).toBe(false);
  });

  it.each(['item', 'essence'] as const)('B4 upgrades a level 7 Magic %s modifier to its next natural tier above item level', (pool) => {
    const { testCtx, item, add } = fixture([
      mod('low', 'P', 'Upgrade', 7, pool), mod('next', 'P', 'Upgrade', 41), mod('best', 'P', 'Upgrade', 70),
    ]);
    item.itemLevel = 7;
    item.rarity = 'MAGIC';
    const target = add('low');
    const action = { kind: 'mark', id: 'upgrade', targetUid: target.uid } as const;
    const marked = applyCraftAction(item, action, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    const bench = applyCraftAction(marked.nextState, { kind: 'reforge_marks' }, [], testCtx, () => 0);
    expect(bench.nextState.rarity).toBe('MAGIC');
    expect(bench.addedAffixes[0]).toMatchObject({ modId: 'next', level: 41, isFractured: true });
    target.isCrafted = true;
    expect(validateCraftAction(item, action, [], testCtx).reasonCode).toBe('no_upgrade');
  });

  it('B2–B4 upgrading marks retain Desecration and level until the bench fractures the new tier', () => {
    const { testCtx, item, add } = fixture([mod('higher', 'S', 'dS0', 41, 'desecrated')]);
    item.itemLevel = 35;
    const target = add('dS0', { level: 30, isDesecrated: true });
    const lower = add('S0');
    const marked = applyCraftAction(item, { kind: 'mark', id: 'upgrade', targetUid: target.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    expect(marked.nextState.suffixes[0]?.isDesecrated).toBe(true);
    const chaos = applyCraftAction(marked.nextState, currency('ChaosOrb'), ['OmenofWhittling'], testCtx, () => 0);
    expect(chaos.removedAffixes[0]?.uid).toBe(lower.uid);
    const bench = applyCraftAction(marked.nextState, { kind: 'reforge_marks' }, [], testCtx, () => 0);
    expect(bench.addedAffixes[0]).toMatchObject({ modId: 'higher', isFractured: true });
    expect(bench.addedAffixes[0]?.isDesecrated).not.toBe(true);
  });

  it('F01 Bloodmark replaces one suffix with a Fractured Bloodforged modifier and enforces one mark', () => {
    const { testCtx, item, add } = fixture(); const first = add('S0'); const second = add('S1');
    const marked = applyCraftAction(item, { kind: 'mark', id: 'bloodmark', targetUid: first.uid }, [], testCtx, () => 0);
    expect(marked.ok).toBe(true);
    expect(validateCraftAction(marked.nextState, { kind: 'mark', id: 'bloodmark', targetUid: second.uid }, [], testCtx).valid).toBe(false);
    const secondCheck = validateCraftAction(marked.nextState, { kind: 'mark', id: 'bloodmark', targetUid: second.uid }, [], testCtx);
    expect(secondCheck.reasonZh).toContain('鲜血印记');
    expect(secondCheck.reasonZhTw).toContain('鮮血印記');
    const result = applyCraftAction(marked.nextState, { kind: 'reforge_marks' }, [], testCtx, () => 0);
    expect(result.addedAffixes[0]).toMatchObject({ side: 'S', pool: 'bloodforged', isBloodforged: true, isFractured: true });
  });

  it('F01 rejects jointly impossible reforge pools atomically and avoids dead-end random choices', () => {
    const { testCtx, item, add } = fixture();
    for (const id of ['P0', 'P1']) add(id, { forgemark: { markId: 'forge', kind: 'forgemark', minLevel: 0 } });
    const impossible = { ...testCtx, mods: [mod('only')] };
    const rejected = applyCraftAction(item, { kind: 'reforge_marks' }, [], impossible, () => 0);
    expect(rejected.ok).toBe(false); expect(rejected.nextState).toBe(item);
    const result = applyCraftAction(item, { kind: 'reforge_marks' }, [], { ...testCtx, mods: [mod('only'), mod('other')] }, () => 0);
    expect(result.ok).toBe(true); expect(new Set(result.addedAffixes.map((a) => a.group)).size).toBe(2);
  });

  it.each([['Crimson Amulet', 40], ['Breach Ring', 60]] as const)('B5 Breach Essence adds a permanent crafted fracture and raises %s quality to %i', (base, cap) => {
    const item = createBlankCraftingItem(base, ctx, { itemLevel: 82, rarity: 'RARE' });
    const life = ctx.modById.get('IncreasedLife5')!;
    item.prefixes.push(instantiateRolledMod(life, 'P', () => 0));
    expect(getCatalystMaxQuality(item)).toBe(cap - 20);
    const breach = applyCraftAction(item, { kind: 'essence', id: 'CurrencyCorruptedEssenceBreach' }, [], ctx, () => 0);
    const affix = breach.addedAffixes[0]!;
    expect(affix).toMatchObject({ side: 'P', isCrafted: true, isFractured: true, enLines: ['+20% to Maximum Quality'] });
    expect(getCatalystMaxQuality(breach.nextState)).toBe(cap);
    const mark = { kind: 'mark', id: 'ConquerorsReforgeJewelleryLow', targetUid: affix.uid } as const;
    expect(validateCraftAction(breach.nextState, mark, [], ctx).reasonCode).toBe('already_fractured');
    for (const id of ['OrbofAnnulment', 'ChaosOrb']) {
      expect(validateCraftAction(breach.nextState, currency(id), [], ctx).reasonCode).toBe('no_removable');
    }
    const catalyst = { kind: 'catalyst', id: 'FleshCatalyst', amount: 34 } as const;
    const partial = applyCraftAction(breach.nextState, catalyst, [], ctx, () => 0);
    expect(partial.nextState.catalystQuality).toBe(34);
    const full = applyCraftAction(partial.nextState, catalyst, [], ctx, () => 0);
    expect(full.nextState.catalystQuality).toBe(cap);
    expect(validateCraftAction(full.nextState, catalyst, [], ctx).reasonCode).toBe('quality_cap');
  });

  it('B5 counts each quality implicit and active explicit once, ignoring replacement marks', () => {
    const { item, add } = fixture();
    item.implicits = ['+20% to Maximum Quality', '+20% to maximum quality'];
    const group = add('P0', { group: 'LocalMaximumQuality' });
    const text = add('S0', { enLines: ['Maximum Quality', 'Maximum Quality'] });
    expect(getCatalystMaxQuality(item)).toBe(100);
    group.forgemark = { kind: 'forgemark', markId: 'forge', minLevel: 0 };
    text.forgemark = { kind: 'bloodmark', markId: 'bloodmark', minLevel: 0 };
    expect(getCatalystMaxQuality(item)).toBe(60);
    group.forgemark = { kind: 'upgrading_forgemark', markId: 'upgrade', minLevel: 0 };
    expect(getCatalystMaxQuality(item)).toBe(80);
  });

  it('Alloy must replace the ordinary affix in its group, even with other removable affixes', () => {
    const { testCtx, item, add } = fixture([mod('ordinary', 'P', 'Alloy')]);
    add('P0');
    const match = add('ordinary');
    add('S0');
    const action = { kind: 'alloy', modId: 'alloy' } as const;
    for (const roll of [0, 0.5, 0.99]) {
      const result = applyCraftAction(item, action, [], testCtx, () => roll);
      expect(result.ok).toBe(true);
      expect(result.removedAffixes).toEqual([match]);
      expect(result.addedAffixes).toMatchObject([{ group: 'Alloy', isCrafted: true }]);
    }
    expect(validateCraftAction(item, action, ['OmenofDextralCrystallisation'], testCtx).reasonCode).toBe('alloy_target');
    match.isFractured = true;
    expect(validateCraftAction(item, action, [], testCtx).reasonCode).toBe('alloy_target');
  });

  it('B6 at the crafted cap Alloy must replace a removable crafted modifier on the permitted side', () => {
    const { testCtx, item, add } = fixture();
    add('P0');
    const crafted = add('S0', { isCrafted: true });
    const action = { kind: 'alloy', modId: 'alloy' } as const;
    expect(validateCraftAction(item, action, ['OmenofSinistralCrystallisation'], testCtx).reasonCode).toBe('crafted_cap');
    const result = applyCraftAction(item, action, [], testCtx, () => 0);
    expect(result.ok).toBe(true);
    expect(result.removedAffixes[0]?.uid).toBe(crafted.uid);
    expect(result.addedAffixes[0]).toMatchObject({ pool: 'alloy', isCrafted: true });
    crafted.isFractured = true;
    expect(validateCraftAction(item, action, [], testCtx).reasonCode).toBe('crafted_cap');
  });

  it("B6 Astrid's Creativity allows a second crafted modifier but prevents a third", () => {
    const { testCtx, item, add } = fixture([mod('another', 'P', 'Another', 1, 'alloy')]);
    item.itemClass = 'Bow';
    item.socketCount = item.socketLimit = 2;
    add('P0', { isCrafted: true, isFractured: true });
    add('S0'); add('S1');
    const socketed = applyCraftAction(item, { kind: 'socket_rune', runeName: "Astrid's Creativity" }, [], testCtx);
    expect(socketed.ok).toBe(true);
    const first = applyCraftAction(socketed.nextState, { kind: 'alloy', modId: 'alloy' }, [], testCtx, () => 0);
    expect(first.nextState.prefixes.filter((a) => a.isCrafted)).toHaveLength(2);
    expect(validateCraftAction(first.nextState, { kind: 'unsocket_rune', index: 0 }, [], testCtx).reasonCode).toBe('crafted_cap_exceeded');
    const action = { kind: 'alloy', modId: 'another' } as const;
    expect(validateCraftAction(first.nextState, action, ['OmenofDextralCrystallisation'], testCtx).reasonCode).toBe('crafted_cap');
    const second = applyCraftAction(first.nextState, action, [], testCtx, () => 0.99);
    expect(second.removedAffixes[0]?.modId).toBe('alloy');
    expect(second.nextState.prefixes.filter((a) => a.isCrafted)).toHaveLength(2);
  });

  it.each(['OmenofSinistralCrystallisation', 'OmenofDextralCrystallisation'])('F06 Alloy respects crystallisation removal sides (%s)', (omen) => {
    const { testCtx, item, add } = fixture(); add('P0', { isFractured: true }); add('P1'); add('S0');
    const result = applyCraftAction(item, { kind: 'alloy', modId: 'alloy' }, [omen], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.removedAffixes[0]?.side).toBe(omen.includes('Sinistral') ? 'P' : 'S');
    expect(result.addedAffixes[0]?.pool).toBe('alloy'); expect(result.remainingOmenIds).toEqual([]);
    const repeat = applyCraftAction(result.nextState, { kind: 'alloy', modId: 'alloy' }, [], testCtx, () => 0.99);
    expect(repeat.ok).toBe(true);
    expect(repeat.removedAffixes).toEqual(result.addedAffixes);
    expect(repeat.nextState.prefixes.filter((a) => a.isCrafted)).toHaveLength(1);
  });

  it('F06 Alloy removes blocker tags before checking eligibility and rejects wrong pools and Magic items', () => {
    const alloy = { ...mod('blockedAlloy', 'P', 'Alloy', 1, 'alloy'), wk: [['block', 0], ['default', 1000]] as Array<[string, number]> };
    const { testCtx, item, add } = fixture([{ ...mod('blocker'), at: ['block'] }, alloy]); add('blocker');
    expect(applyCraftAction(item, { kind: 'alloy', modId: 'blockedAlloy' }, [], testCtx, () => 0).ok).toBe(true);
    expect(validateCraftAction(item, { kind: 'alloy', modId: 'P0' }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction({ ...item, rarity: 'MAGIC' }, { kind: 'alloy', modId: 'alloy' }, [], testCtx).valid).toBe(false);
  });

  it('F06 Verisium uses only registered transformations and preserves affixes and item level', () => {
    const { testCtx, item, add } = fixture(); add('P0'); add('S0', { isFractured: true });
    const result = applyCraftAction(item, { kind: 'verisium', targetBaseName: 'Transformed' }, [], testCtx, () => 0);
    expect(result.ok).toBe(true); expect(result.nextState).toMatchObject({ baseName: 'Transformed', subType: 'New', socketLimit: 0, itemLevel: 82 });
    expect(result.nextState.implicits).toEqual(['+(5-10) to Strength']);
    expect(result.nextState.prefixes).toEqual(item.prefixes); expect(result.nextState.suffixes).toEqual(item.suffixes);
    expect(validateCraftAction(item, { kind: 'verisium', targetBaseName: 'Missing' }, [], testCtx).valid).toBe(false);
    expect(validateCraftAction(item, { kind: 'verisium', targetBaseName: 'Jewel' }, [], testCtx).valid).toBe(false);
  });

  it('F09 Vaal covers nothing, implicit, reroll, extra socket and omen removal of nothing', () => {
    const { testCtx, item, add } = fixture(); add('P0'); add('S0');
    item.socketCount = item.socketLimit = item.baseSocketMax = 1;
    const outcomes = [0, 0.25, 0.5, 0.999].map((roll) => applyCraftAction(item, currency('testVaal'), [], testCtx, () => roll));
    expect(outcomes.every((r) => r.ok && r.nextState.corrupted)).toBe(true);
    expect(outcomes[0]?.logZh).toContain('无变化');
    expect(outcomes[0]?.logZhTw).toContain('無變化');
    expect(outcomes[1]?.logZh).toContain('新增腐化基底词缀');
    expect(outcomes[1]?.logZhTw).toContain('新增腐化固定詞綴');
    expect(outcomes[2]?.logZh).toContain('重掷词缀');
    expect(outcomes[2]?.logZhTw).toContain('重擲詞綴');
    expect(outcomes[3]?.logZh).toContain('+1 镶嵌孔');
    expect(outcomes[3]?.logZhTw).toContain('+1 鑲嵌孔');
    expect(outcomes[0]?.nextState.prefixes).toEqual(item.prefixes);
    expect(outcomes[1]?.nextState.corruptedImplicits).toHaveLength(1);
    expect(outcomes[2]?.removedAffixes.length).toBeGreaterThanOrEqual(1);
    expect(outcomes[2]?.removedAffixes.length).toBeLessThanOrEqual(2);
    expect(outcomes[3]?.nextState.socketCount).toBe(2);
    const guaranteed = applyCraftAction(item, currency('testVaal'), ['OmenofCorruption'], testCtx, () => 0);
    expect(guaranteed.nextState.corruptedImplicits).toHaveLength(1);
    const noOutcomes = { ...testCtx, mods: [] };
    expect(validateCraftAction({ ...item, rarity: 'NORMAL', prefixes: [], suffixes: [], socketLimit: 0, baseSocketMax: 0, socketCount: 0 }, currency('testVaal'), ['OmenofCorruption'], noOutcomes).valid).toBe(false);
  });

  it('F09 Vaal rerolls choose only victims with viable replacement pools', () => {
    const { testCtx, item, add } = fixture(); add('P0'); add('P1');
    testCtx.mods = [testCtx.modById.get('P0')!];
    item.socketLimit = 0; item.socketCount = 0;
    let draws = 0;
    const result = applyCraftAction(item, currency('testVaal'), ['OmenofCorruption'], testCtx, () => draws++ === 1 ? 0 : 0.999);
    expect(result.ok).toBe(true); expect(result.removedAffixes.map((a) => a.modId)).toEqual(['P0']);
    expect(result.addedAffixes).toHaveLength(1);
  });

  it('F09 enforces weapon/armour/caster/flask qualityTarget restrictions', () => {
    const { testCtx, item } = fixture();
    const quality = testCtx.meta.currencies.find((c) => c.operation === 'quality')!;
    for (const [target, goodClass, badClass] of [
      ['weapon', 'Bow', 'Helmet'], ['armour', 'Helmet', 'Bow'], ['caster', 'Wand', 'Boots'], ['flask', 'Life Flask', 'Bow'],
    ] as const) {
      const custom = { ...testCtx, meta: { ...testCtx.meta, currencies: [{ ...quality, id: 'q', qualityTarget: target }] } };
      expect(validateCraftAction({ ...item, itemClass: goodClass }, currency('q'), [], custom).valid).toBe(true);
      expect(validateCraftAction({ ...item, itemClass: badClass }, currency('q'), [], custom).valid).toBe(false);
    }
  });

  it('bridge suppresses replaced mark stats and preserves markers without structured metadata', () => {
    const { testCtx, item, add } = fixture(); add('S0', { forgemark: { markId: 'bloodmark', kind: 'bloodmark', minLevel: 0 } });
    item.corruptedImplicits = ['+5 to Strength'];
    const exported = exportCraftingItemToCore(item);
    expect(exported.explicits).toEqual(['{forgemark:bloodmark}{forgemarkside:S}Has an unrevealed Bloodmark']);
    delete exported.craftState;
    const imported = importCoreItemToCrafting(exported, testCtx);
    expect(imported.suffixes[0]?.forgemark?.kind).toBe('bloodmark');
    const again = exportCraftingItemToCore(imported);
    expect(again.implicits.filter((l) => l === '{enchant}+5 to Strength')).toHaveLength(1);
  });

  it('bridge preserves Bloodforged flags, sanctification, corrupted implicits, pending marks and compound affixes', () => {
    const { testCtx, item, add } = fixture();
    add('blood', { isBloodforged: true, isFractured: true, sanctifiedMultiplier: 1.1 });
    add('P0', { forgemark: { markId: 'forge', kind: 'forgemark', minLevel: 0 } });
    item.sanctified = true; item.corrupted = true; item.corruptedImplicits = ['+5 to Strength'];
    const core = exportCraftingItemToCore(item);
    expect(core.implicits).toContain('{enchant}+5 to Strength'); expect(core.sanctified).toBe(true);
    expect(core.explicits.some((l) => l.includes('{bloodforged}'))).toBe(true);
    const imported = importCoreItemToCrafting(core, testCtx);
    expect(imported.sanctified).toBe(true); expect(imported.corruptedImplicits).toEqual(['+5 to Strength']);
    expect(imported.implicits).toEqual(item.implicits); expect(imported.prefixes).toEqual(item.prefixes); expect(imported.suffixes).toEqual(item.suffixes);
    imported.prefixes[0]!.forgemark!.minLevel = 35;
    expect(item.prefixes[0]?.forgemark?.minLevel).toBe(0);
  });

  it('review regressions: destroyed export clears stats, Flux ignores forgemarks, Belt mark routing, refined catalyst & 0-socket round-trip, and Delirium essence', () => {
    const ctx = buildCraftDataContext()!;
    // P1 #2: Destroyed Jewel must export zero combat stats/sockets
    const jewel = createBlankCraftingItem('Ruby', ctx, { itemLevel: 82, rarity: 'RARE' });
    const jewelPool = computePoolProbabilities(jewel, ctx, { allowedSides: ['P'] });
    const jewelMod = jewelPool.prefixGroups[0]!.tiers[0]!.mod;
    jewel.prefixes.push(instantiateRolledMod(jewelMod, 'P', () => 0.5));
    jewel.destroyed = true;
    const destroyedCore = exportCraftingItemToCore(jewel);
    expect(destroyedCore.explicits).toEqual([]);
    expect(destroyedCore.implicits).toEqual([]);
    expect(destroyedCore.socketCount).toBe(0);
    expect(destroyedCore.corrupted).toBe(true);

    // P1 #4: Resistance Flux must exclude forgemarked resistance modifiers
    const amulet = createBlankCraftingItem('Crimson Amulet', ctx, { itemLevel: 82, rarity: 'RARE' });
    const fireRes = ctx.mods.find((m) => m.p === 'item' && m.g === 'FireResistance' && m.t === 'S')!;
    const fireAff = instantiateRolledMod(fireRes, 'S', () => 0.5);
    amulet.suffixes.push(fireAff);
    const marked = applyCraftAction(amulet, { kind: 'mark', id: 'ConquerorsReforgeJewelleryLow', targetUid: fireAff.uid }, [], ctx, () => 0);
    expect(marked.ok).toBe(true);
    expect(validateCraftAction(marked.nextState, { kind: 'flux', id: 'VoidFlux' }, [], ctx).valid).toBe(false);

    // P2 #6: Belt accepts Armour/Belt marks (and Amulet/Belt Vampire bloodmark) and rejects Jewellery-only marks
    const belt = createBlankCraftingItem('Rawhide Belt', ctx, { itemLevel: 82, rarity: 'RARE' });
    const beltLife = ctx.mods.find((m) => m.p === 'item' && m.g === 'IncreasedLife' && m.t === 'P')!;
    const beltRes = ctx.mods.find((m) => m.p === 'item' && m.g === 'FireResistance' && m.t === 'S')!;
    const beltP = instantiateRolledMod(beltLife, 'P', () => 0.5);
    const beltS = instantiateRolledMod(beltRes, 'S', () => 0.5);
    belt.prefixes.push(beltP);
    belt.suffixes.push(beltS);
    expect(validateCraftAction(belt, { kind: 'mark', id: 'ConquerorsReforgeArmourLow', targetUid: beltP.uid }, [], ctx).valid).toBe(true);
    expect(validateCraftAction(belt, { kind: 'mark', id: 'ConquerorsReforgeJewelleryLow', targetUid: beltP.uid }, [], ctx).valid).toBe(false);
    expect(validateCraftAction(belt, { kind: 'mark', id: 'ConquerorsReforgeEzomyte', targetUid: beltS.uid }, [], ctx).valid).toBe(false);
    expect(validateCraftAction(belt, { kind: 'mark', id: 'ConquerorsReforgeVampireJewellery', targetUid: beltS.uid }, [], ctx).valid).toBe(true);

    // P2 #7: Refined Jewel Catalyst round-trips cleanly without collapsing into Jewellery Catalyst
    const catJewel = createBlankCraftingItem('Ruby', ctx, { itemLevel: 82, rarity: 'RARE' });
    const catApplied = applyCraftAction(catJewel, { kind: 'catalyst', id: 'CurrencyJewelQualityLife', amount: 20 }, [], ctx, () => 0);
    expect(catApplied.ok).toBe(true);
    const catReimported = importCoreItemToCrafting(exportCraftingItemToCore(catApplied.nextState), ctx);
    expect(catReimported.catalystId).toBe('CurrencyJewelQualityLife');
    expect(catReimported.catalystQuality).toBe(20);

    // P2 #8: Explicit 0 sockets survives bridge round-trip without reverting to socketLimit
    const sledge = createBlankCraftingItem('Aberrant Sledge', ctx, { itemLevel: 82, rarity: 'NORMAL' });
    sledge.socketCount = 0;
    const sledgeReimported = importCoreItemToCrafting(exportCraftingItemToCore(sledge), ctx);
    expect(sledgeReimported.socketCount).toBe(0);

    // P2 #10: Essence of Delirium resolves EssenceGrantedPassive cleanly on Rare Body Armour
    const chest = createBlankCraftingItem('Rusted Cuirass', ctx, { itemLevel: 82, rarity: 'RARE' });
    chest.prefixes.push(instantiateRolledMod(beltLife, 'P', () => 0.5));
    const delCheck = validateCraftAction(chest, { kind: 'essence', id: 'CurrencyCorruptedEssenceDelirium' }, [], ctx);
    expect(delCheck.valid).toBe(true);
    const delRes = applyCraftAction(chest, { kind: 'essence', id: 'CurrencyCorruptedEssenceDelirium' }, [], ctx, () => 0);
    expect(delRes.ok).toBe(true);
    expect(delRes.addedAffixes[0]?.modId).toBe('EssenceGrantedPassive');

    // Honest quality currency consumption: fills to 20% and deducts exact missing quality points
    const bow0 = createBlankCraftingItem('Warmonger Bow', ctx, { itemLevel: 82, rarity: 'NORMAL' });
    const qFull = applyCraftAction(bow0, { kind: 'currency', id: 'CurrencyWeaponQuality' }, [], ctx, () => 0);
    expect(qFull.ok).toBe(true);
    expect(qFull.nextState.quality).toBe(20);
    expect(qFull.consumedMaterials.CurrencyWeaponQuality).toBe(20);
    expect(validateCraftAction(bow0, { kind: 'currency', id: 'CurrencyArmourQuality' }, [], ctx).valid).toBe(false);

    const bow12 = { ...bow0, quality: 12 };
    const qPartial = applyCraftAction(bow12, { kind: 'currency', id: 'CurrencyWeaponQuality' }, [], ctx, () => 0);
    expect(qPartial.ok).toBe(true);
    expect(qPartial.nextState.quality).toBe(20);
    expect(qPartial.consumedMaterials.CurrencyWeaponQuality).toBe(8);

    const armour0 = createBlankCraftingItem('Rusted Cuirass', ctx, { itemLevel: 82, rarity: 'NORMAL' });
    const qArmour = applyCraftAction(armour0, { kind: 'currency', id: 'CurrencyArmourQuality' }, [], ctx, () => 0);
    expect(qArmour.ok).toBe(true);
    expect(qArmour.nextState.quality).toBe(20);
    expect(qArmour.consumedMaterials.CurrencyArmourQuality).toBe(20);
  });

  it('populates baseNameZhTw and nameZhTw via toTraditionalZh fallback when baseZh exists without baseZhTw', () => {
    const rare = createBlankCraftingItem('Rusted Cuirass', ctx, { itemLevel: 82, rarity: 'RARE' });
    const exported = exportCraftingItemToCore(rare);
    if (exported.baseNameZh) {
      expect(exported.baseNameZhTw).toBeTruthy();
      expect(exported.nameZhTw).toBeTruthy();
    }
  });

  /* ========================= Round 2 Crafting & Equipment Modifier Audit Regressions ========================= */

  function parseAuditRing() {
    return parseItemText([
      'Rarity: RARE',
      'Audit Loop',
      'Gold Ring',
      'ItemLevel: 84',
      'Implicits: 1',
      '15% increased Rarity of Items found',
      '{fractured}+70 to maximum Life',
      '{desecrated}+1 to maximum number of Elemental Infusions',
      '{crafted}+42 to maximum Runic Ward',
      '{fractured}{bloodforged}+1 to Level of all Wind Skill Gems',
      '{forgemark:ConquerorsReforgeMaraketh}{forgemarkside:S}Has an unrevealed Bloodmark',
    ].join('\n'), 'audit-p0-1', 'poe2')!;
  }

  it.each(['plain', 'simulator'])('keeps the Maraketh Bloodmark suffix across repeated shares after %s import', (path) => {
    const parsed = parseAuditRing();
    const ring = path === 'plain' ? parsed : exportCraftingItemToCore(importCoreItemToCrafting(parsed, ctx));
    let build = createSamplePoe2Build();
    build.items[ring.id] = ring;
    build.equipped['Ring 1'] = ring.id;
    for (let pass = 1; pass <= 2; pass++) {
      build = xmlToBuild(decodePobCodeToXml(encodeBuildToPobCode(build)));
      const restored = build.items[build.equipped['Ring 1']!]!;
      const imported = importCoreItemToCrafting(restored, ctx);
      expect(imported.suffixes, `share ${pass}`).toContainEqual(expect.objectContaining({
        side: 'S',
        forgemark: expect.objectContaining({ markId: 'ConquerorsReforgeMaraketh', bloodforgedFaction: 'maraketh' }),
      }));
    }
  });

  it('imports Bloodforged and Forgemark metadata when the original text is unavailable', () => {
    const parsed = parseAuditRing();
    const imported = importCoreItemToCrafting({ ...parsed, rawText: undefined }, ctx);
    expect(imported.suffixes.find(a => a.forgemark)).toMatchObject({
      side: 'S', forgemark: { markId: 'ConquerorsReforgeMaraketh', bloodforgedFaction: 'maraketh' },
    });
    const custom = importCoreItemToCrafting({
      ...parsed, rawText: undefined, explicits: ['+15 to Spirit'],
      modLines: [{ line: '+15 to Spirit', bucket: 'explicit', bloodforged: true }],
    }, ctx);
    expect([...custom.prefixes, ...custom.suffixes][0]?.isBloodforged).toBe(true);
  });

  it('P0-1 & P2-2: preserves fractured, desecrated, crafted, bloodforged and forgemark provenance across plain parseItemText imports', () => {
    // Default parseItemText strips inline tags from item.explicits while preserving modLines & rawText
    const parsed = parseAuditRing();
    expect(parsed.explicits.every((l) => !/\{(?:fractured|desecrated|crafted|bloodforged|forgemark:)/i.test(l))).toBe(true);

    const imported = importCoreItemToCrafting(parsed, ctx);
    const all = [...imported.prefixes, ...imported.suffixes];
    expect(all.find((a) => a.group === 'IncreasedLife')).toMatchObject({ isFractured: true });
    expect(all.find((a) => a.modId === 'GenesisTreeRingMaximumElementalInfusion')).toMatchObject({
      pool: 'desecrated',
      isDesecrated: true,
    });
    expect(all.find((a) => a.modId === 'AlloyMaximumRunicWard1')).toMatchObject({ isCrafted: true });
    expect(all.find((a) => a.modId === 'ConquerorsMarakethRingWindSkillLevel1')).toMatchObject({
      pool: 'bloodforged',
      isBloodforged: true,
      isFractured: true,
    });
    expect(imported.suffixes.find((a) => a.forgemark?.markId === 'ConquerorsReforgeMaraketh')).toMatchObject({
      forgemark: { markId: 'ConquerorsReforgeMaraketh', kind: 'bloodmark', bloodforgedFaction: 'maraketh' },
    });

    // Rare Workbench may only emit {fractured} without {bloodforged} or rawText — bloodforged mod still resolves cleanly
    const workbenchItem = {
      id: 'wb-bf',
      name: 'Blood Loop',
      baseName: 'Gold Ring',
      rarity: 'RARE' as const,
      slotType: 'Ring 1' as const,
      quality: 0,
      itemLevel: 82,
      implicits: [],
      explicits: ['+1 to Level of all Wind Skill Gems'],
      modLines: [{ line: '+1 to Level of all Wind Skill Gems', bucket: 'explicit' as const, fractured: true }],
    };
    const wbImported = importCoreItemToCrafting(workbenchItem, ctx);
    expect(wbImported.suffixes[0]).toMatchObject({
      modId: 'ConquerorsMarakethRingWindSkillLevel1',
      pool: 'bloodforged',
      isBloodforged: true,
      isFractured: true,
    });
  });

  it('P0-2: unescapes literal \\\\n implicits and resolves default {variant:1} on multi-line & variant bases', () => {
    const cases = [
      { base: 'Dusk Ring', maxP: 4, maxS: 2, expectedImplicits: ['+1 Prefix Modifier allowed', '-1 Suffix Modifier allowed'] },
      { base: 'Penumbra Ring', maxP: 5, maxS: 1, expectedImplicits: ['+2 Prefix Modifiers allowed', '-2 Suffix Modifiers allowed'] },
      { base: 'Lament Amulet', maxP: 2, maxS: 3, expectedImplicits: ['-1 Prefix Modifier allowed', 'Grants Skill: Level (1-20) Arctic Armour'] },
      { base: 'Absent Amulet', maxP: 2, maxS: 2, expectedImplicits: ['-1 Prefix Modifier allowed', '-1 Suffix Modifier allowed', 'Grants Skill: Level (1-20) Cast on Elemental Ailment'] },
      { base: 'Portent Amulet', maxP: 3, maxS: 2, expectedImplicits: ['-1 Suffix Modifier allowed', 'Grants Skill: Level (1-20) Wolf Pack'] },
    ] as const;

    for (const tc of cases) {
      const item = createBlankCraftingItem(tc.base, ctx, { itemLevel: 82, rarity: 'RARE' });
      expect(item.implicits, tc.base).toEqual(tc.expectedImplicits);
      const caps = getAffixCapacities(item);
      expect(caps.maxPrefixes, tc.base).toBe(tc.maxP);
      expect(caps.maxSuffixes, tc.base).toBe(tc.maxS);
    }

    // Global invariant: zero registered bases retain raw literal `\n` or unstripped `{variant:...}`
    for (const baseName of Object.keys(ctx.bases)) {
      const blank = createBlankCraftingItem(baseName, ctx);
      for (const imp of blank.implicits) {
        expect(imp, baseName).not.toContain('\\n');
        expect(imp, baseName).not.toMatch(/\{variant:/i);
      }
    }
  });

  it('P0-5: supports Breach Desecration pools on accessories without leaking into regular Abyssal reveals and resolves on import', () => {
    const ring = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
    const amulet = createBlankCraftingItem('Crimson Amulet', ctx, { itemLevel: 82, rarity: 'RARE' });
    const belt = createBlankCraftingItem('Rawhide Belt', ctx, { itemLevel: 82, rarity: 'RARE' });
    const bow = createBlankCraftingItem('Warmonger Bow', ctx, { itemLevel: 82, rarity: 'RARE' });

    const flatten = (item: CraftingItemState, opts: Parameters<typeof computePoolProbabilities>[2]) => {
      const r = computePoolProbabilities(item, ctx, opts);
      return [...r.prefixGroups, ...r.suffixGroups].flatMap((g) => g.tiers.map((t) => t.mod));
    };

    const ringBreach = flatten(ring, { pool: 'desecrated', requiredDesecrationTag: 'breach_desecration', ignoreSlotCapacity: true });
    const amuletBreach = flatten(amulet, { pool: 'desecrated', requiredDesecrationTag: 'breach_desecration', ignoreSlotCapacity: true });
    const beltBreach = flatten(belt, { pool: 'desecrated', requiredDesecrationTag: 'breach_desecration', ignoreSlotCapacity: true });
    const bowBreach = flatten(bow, { pool: 'desecrated', requiredDesecrationTag: 'breach_desecration', ignoreSlotCapacity: true });

    expect(ringBreach).toHaveLength(16);
    expect(amuletBreach).toHaveLength(4);
    expect(beltBreach).toHaveLength(16);
    expect(new Set([...ringBreach, ...amuletBreach, ...beltBreach].map((m) => m.id)).size).toBe(36);
    expect(bowBreach).toHaveLength(0);

    // Regular Abyssal Bone reveals must NOT leak Breach Desecration mods
    for (const item of [ring, amulet, belt]) {
      const regular = flatten(item, { pool: 'desecrated', ignoreSlotCapacity: true });
      expect(regular.some((m) => m.id.startsWith('GenesisTree'))).toBe(false);
      const combined = flatten(item, { pool: 'desecrated', includeBreachDesecration: true, ignoreSlotCapacity: true });
      expect(combined.some((m) => m.id.startsWith('GenesisTree'))).toBe(true);
    }

    // Importing Ring/Amulet/Belt with Breach Desecration lines resolves real GenesisTree* IDs instead of ImportedMod
    const importCases = [
      { base: 'Gold Ring', slot: 'Ring 1' as const, line: '+1 to maximum number of Elemental Infusions', expectedId: 'GenesisTreeRingMaximumElementalInfusion' },
      { base: 'Crimson Amulet', slot: 'Amulet' as const, line: 'Sealed Skills have +1 to maximum Seals', expectedId: 'GenesisTreeAdditionalMaximumSeals' },
      { base: 'Rawhide Belt', slot: 'Belt' as const, line: 'Sealed Skills have 30% increased Seal gain frequency', expectedId: 'GenesisTreeBeltSealGainFrequency' },
    ];
    for (const tc of importCases) {
      const imported = importCoreItemToCrafting(
        {
          id: `breach-${tc.base}`,
          name: 'Breach Item',
          baseName: tc.base,
          rarity: 'RARE',
          slotType: tc.slot,
          quality: 0,
          itemLevel: 82,
          implicits: [],
          explicits: [tc.line],
          modLines: [{ line: tc.line, bucket: 'explicit', desecrated: true }],
        },
        ctx,
      );
      const all = [...imported.prefixes, ...imported.suffixes];
      expect(all[0], tc.base).toMatchObject({ modId: tc.expectedId, pool: 'desecrated', isDesecrated: true });
    }
  });

  it('P0-11: rejects alchemy/regal/exalt/chaos/fracture on Magic-max Flask/Charm classes and allows Glassblower Bauble on Charm', () => {
    const blockedCurrencies = ['OrbofAlchemy', 'RegalOrb', 'ExaltedOrb', 'ChaosOrb', 'FracturingOrb'];
    for (const itemClass of ['Life Flask', 'Mana Flask', 'Flask', 'Charm'] as const) {
      const baseItem: CraftingItemState = {
        ...createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' }),
        itemClass,
        quality: 0,
      };
      for (const curId of blockedCurrencies) {
        const res = validateCraftAction(baseItem, currency(curId), [], ctx);
        expect(res.valid, `${itemClass} + ${curId}`).toBe(false);
        expect(res.reasonCode, `${itemClass} + ${curId}`).toBe('magic_max_class');
        expect(res.reasonEn).toBeTruthy();
        expect(res.reasonZh).toBeTruthy();
        expect(res.reasonZhTw).toBeTruthy();
      }
      // Glassblower's Bauble works on all Flask classes AND Charm
      const qRes = applyCraftAction(baseItem, currency('CurrencyFlaskQuality'), [], ctx, () => 0);
      expect(qRes.ok, `${itemClass} + Glassblower`).toBe(true);
      expect(qRes.nextState.quality).toBe(20);
    }
  });

  it('P0-12: Verisium transform updates baseTypeId, jewel sockets, socket limits, unescapes implicits, and normalizes sockets', () => {
    // 1. Real transform updating baseTypeId: Arced Blade -> Runeforged Arced Blade
    const arced = createBlankCraftingItem('Arced Blade', ctx, { itemLevel: 82, rarity: 'RARE' });
    const arcedRes = applyCraftAction(arced, { kind: 'verisium', targetBaseName: 'Runeforged Arced Blade' }, [], ctx, () => 0);
    expect(arcedRes.ok).toBe(true);
    expect(arcedRes.nextState.baseTypeId).toBe(ctx.bases['Runeforged Arced Blade']!.baseTypeId);

    // 2. Real transform with literal \\n implicit: Grasping Mail -> Runeforged Grasping Mail
    const mail = createBlankCraftingItem('Grasping Mail', ctx, { itemLevel: 82, rarity: 'RARE' });
    const mailRes = applyCraftAction(mail, { kind: 'verisium', targetBaseName: 'Runeforged Grasping Mail' }, [], ctx, () => 0);
    expect(mailRes.ok).toBe(true);
    expect(mailRes.nextState.implicits).toEqual(['Can roll Ring Modifiers', 'Catalysts can be applied to this item']);

    // 3. Real transform with Has 3 Sockets + literal \\n: Kalguuran Forgehammer -> Runeforged Kalguuran Forgehammer
    const hammer = createBlankCraftingItem('Kalguuran Forgehammer', ctx, { itemLevel: 82, rarity: 'RARE' });
    const hammerRes = applyCraftAction(hammer, { kind: 'verisium', targetBaseName: 'Runeforged Kalguuran Forgehammer' }, [], ctx, () => 0);
    expect(hammerRes.ok).toBe(true);
    expect(hammerRes.nextState.implicits).toEqual(['Has 3 Sockets', '+(100-150) to maximum Runic Ward']);
    expect(hammerRes.nextState).toMatchObject({ socketLimit: 3, baseSocketMax: 3 });

    // 4. Synthetic transform to Bejewelled target clamps excess sockets/runes and updates jewelSocketLimit/Count & baseTypeId
    const customCtx: CraftDataContext = {
      ...ctx,
      bases: {
        ...ctx.bases,
        'Bejewelled Target': {
          ...ctx.bases['Montante (Bejewelled)']!,
          baseTypeId: 'Metadata/Test/BejewelledTarget',
          jewelSocketLimit: 1,
          implicit: 'Bejewelled\\n+1 Prefix Modifier allowed',
        },
      },
      meta: {
        ...ctx.meta,
        verisiumTransforms: { ...ctx.meta.verisiumTransforms, Montante: ['Bejewelled Target'] },
      },
    };
    const montante = createBlankCraftingItem('Montante', customCtx, { itemLevel: 82, rarity: 'RARE' });
    montante.socketCount = 2;
    montante.runes = ['Iron Rune', 'Desert Rune'];
    const transformed = applyCraftAction(montante, { kind: 'verisium', targetBaseName: 'Bejewelled Target' }, [], customCtx, () => 0);
    expect(transformed.ok).toBe(true);
    expect(transformed.nextState).toMatchObject({
      baseName: 'Bejewelled Target',
      baseTypeId: 'Metadata/Test/BejewelledTarget',
      socketLimit: 1,
      baseSocketMax: 1,
      socketCount: 1,
      jewelSocketLimit: 1,
      jewelSocketCount: 1,
      runes: ['Iron Rune'],
      implicits: ['Bejewelled', '+1 Prefix Modifier allowed'],
      prefixLimitBonus: 1,
    });
  });

  it('P1-7: allows Jewellery Catalysts on Grasping Mail variants and parses Refined Breach Ring (+25%) dynamically', () => {
    for (const baseName of [
      'Grasping Mail',
      'Runeforged Grasping Mail',
      'Runemastered Grasping Mail',
      "Runefather's Grasping Mail",
    ]) {
      const mail = createBlankCraftingItem(baseName, ctx, { itemLevel: 82, rarity: 'RARE' });
      const lifeMod = ctx.modById.get('IncreasedLife5')!;
      mail.prefixes.push(instantiateRolledMod(lifeMod, 'P', () => 0, { explicitRolls: [100] }));
      const catRes = applyCraftAction(mail, { kind: 'catalyst', id: 'FleshCatalyst', amount: 20 }, [], ctx, () => 0);
      expect(catRes.ok, baseName).toBe(true);
      expect(catRes.nextState.catalystQuality).toBe(20);
      const exported = exportCraftingItemToCore(catRes.nextState);
      expect(exported.explicits[0], baseName).toBe('+120 to maximum Life');
      delete exported.craftState;
      const reimported = importCoreItemToCrafting(exported, ctx);
      expect(reimported.catalystId, baseName).toBe('FleshCatalyst');
      expect(reimported.catalystQuality, baseName).toBe(20);
      expect(reimported.prefixes[0]?.rolls, baseName).toEqual([100]);
    }

    // Explicit "Catalysts can be applied" mod on a non-jewellery item also unlocks Jewellery Catalysts
    const chest = createBlankCraftingItem('Rusted Cuirass', ctx, { itemLevel: 82, rarity: 'RARE' });
    chest.prefixes.push({
      uid: 'cat-allow',
      modId: 'CustomCatAllow',
      pool: 'item',
      side: 'P',
      group: 'CustomCatAllow',
      level: 1,
      rolls: [],
      enLines: ['Catalysts can be applied to this item'],
      zhLines: ['此物品可使用催化剂'],
      zhTwLines: ['此物品可使用催化劑'],
    });
    expect(validateCraftAction(chest, { kind: 'catalyst', id: 'FleshCatalyst', amount: 20 }, [], ctx).valid).toBe(true);

    // Refined Breach Ring = 45% (20 + 25), Breach Ring = 40% (20 + 20)
    const refined = createBlankCraftingItem('Refined Breach Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
    expect(getCatalystMaxQuality(refined)).toBe(45);
    const cat45 = applyCraftAction(refined, { kind: 'catalyst', id: 'FleshCatalyst', amount: 50 }, [], ctx, () => 0);
    expect(cat45.ok).toBe(true);
    expect(cat45.nextState.catalystQuality).toBe(45);
    expect(validateCraftAction(cat45.nextState, { kind: 'catalyst', id: 'FleshCatalyst', amount: 5 }, [], ctx).reasonCode).toBe('quality_cap');
    const breach = createBlankCraftingItem('Breach Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
    expect(getCatalystMaxQuality(breach)).toBe(40);
  });

  it('P1-13: Essence of Enhancement uses real tri-defence concrete mod and handles Fists of Stone / Focus / Ward-only armours without Armour fallback', () => {
    const rng = createSeededRng(2026);
    for (const baseName of ['Grand Manchettes', 'Grand Visage', 'Garment']) {
      for (const [essId, expectedModId] of [
        ['CurrencyLesserEssenceDefences', 'LocalIncreasedArmourAndEvasionAndEnergyShield2'],
        ['CurrencyEssenceDefences', 'LocalIncreasedArmourAndEvasionAndEnergyShield4'],
        ['CurrencyGreaterEssenceDefences', 'LocalIncreasedArmourAndEvasionAndEnergyShield5'],
      ] as const) {
        const item = createBlankCraftingItem(baseName, ctx, { itemLevel: 82, rarity: 'MAGIC' });
        const res = applyCraftAction(item, { kind: 'essence', id: essId }, [], ctx, rng);
        expect(res.ok, `${baseName} + ${essId}`).toBe(true);
        expect(res.addedAffixes[0], `${baseName} + ${essId}`).toMatchObject({
          modId: expectedModId,
          group: 'LocalArmourAndEvasionAndEnergyShield',
          side: 'P',
        });
        expect(res.addedAffixes[0]?.group).not.toBe('EssenceDisplayDefences');
      }

      // Must conflict with existing natural tri-defence prefix
      const existingTri = createBlankCraftingItem(baseName, ctx, { itemLevel: 82, rarity: 'MAGIC' });
      existingTri.prefixes.push(instantiateRolledMod(ctx.modById.get('LocalIncreasedArmourAndEvasionAndEnergyShield8')!, 'P', rng));
      expect(
        validateCraftAction(existingTri, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], ctx).reasonCode,
      ).toBe('essence_group_conflict');
    }

    // Fists of Stone (dex_int_armour) resolves to Evasion/Energy Shield, NOT Armour
    const fists = createBlankCraftingItem('Fists of Stone', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    const fistsRes = applyCraftAction(fists, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], ctx, rng);
    expect(fistsRes.ok).toBe(true);
    expect(fistsRes.addedAffixes[0]?.group).toBe('LocalIncreasedEvasionAndEnergyShield');
    expect(fistsRes.addedAffixes[0]?.enLines[0]).toContain('Evasion and Energy Shield');

    // Focus (int_armour) resolves to Energy Shield, NOT Armour
    const focus = createBlankCraftingItem('Antler Focus', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    const focusRes = applyCraftAction(focus, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], ctx, rng);
    expect(focusRes.ok).toBe(true);
    expect(focusRes.addedAffixes[0]?.group).toBe('LocalIncreasedEnergyShieldPercent');

    // Pure Ward-only armour (subType: 'Ward', no AR/EV/ES tags) and defence-less Golden Plate reject cleanly instead of falling back to Armour
    const wardOnlyCtx: CraftDataContext = {
      ...ctx,
      bases: {
        ...ctx.bases,
        'Synthetic Ward Gloves': {
          itemClass: 'Gloves',
          itemType: 'Gloves',
          subType: 'Ward',
          tags: ['armour', 'gloves', 'ward_armour'],
          craftTags: ['armour', 'gloves', 'ward_armour'],
        },
      },
    };
    const wardGloves = createBlankCraftingItem('Synthetic Ward Gloves', wardOnlyCtx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(
      validateCraftAction(wardGloves, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], wardOnlyCtx).reasonCode,
    ).toBe('wrong_essence_slot');
    const goldenPlate = createBlankCraftingItem('Golden Plate', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    expect(
      validateCraftAction(goldenPlate, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' }, [], ctx).reasonCode,
    ).toBe('wrong_essence_slot');
  });
});
