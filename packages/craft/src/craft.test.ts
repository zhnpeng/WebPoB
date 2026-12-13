import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import {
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
  getAffixCapacities,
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

describe('@webpob/craft — PoE 2 1.0 Crafting Engine & Official Data Contract', () => {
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

  it('honors Dusk Ring implicit (-1 Prefix, +1 Suffix) and lossless Ctrl+C fractured paste round-trip', () => {
    if (ctx.bases['Dusk Ring']) {
      const dusk = createBlankCraftingItem('Dusk Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
      const caps = getAffixCapacities(dusk);
      expect(caps.maxPrefixes).toBeLessThanOrEqual(3);
      expect(caps.maxSuffixes).toBeGreaterThanOrEqual(3);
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
