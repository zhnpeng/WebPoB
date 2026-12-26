import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import { resolveItemEffectiveStats } from '@webpob/calc';
import { encodeBuildToPobCode, formatItemToPobText, importBuildFromCode, parseItemText } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import {
  applyPoe1CraftAction,
  buildPoe1CraftDataContext,
  createBlankPoe1CraftingItem,
  createSeededRng,
  exportPoe1CraftingItemToCore,
  importCoreItemToPoe1Crafting,
  validatePoe1CraftAction,
  type Poe1CraftDataContext,
} from '@webpob/craft';

let ctx: Poe1CraftDataContext;

function readPoe1Data(name: string) {
  return JSON.parse(
    fs.readFileSync(new URL(`../../../public/data/poe1-${name}.json`, import.meta.url), 'utf8'),
  );
}

beforeAll(() => {
  registerBaseItems(readPoe1Data('bases'));
  registerItemMods(readPoe1Data('item-mods'));
  registerCraftMeta(readPoe1Data('craft-meta'));
  ctx = buildPoe1CraftDataContext()!;
});

describe('PoE 1 Crafting Simulator <-> Codec <-> Calc round-trip parity', () => {
  it('recomputes live local Energy Shield and Physical Damage instead of stale base panel stats', () => {
    const regalia = applyPoe1CraftAction(
      createBlankPoe1CraftingItem('Vaal Regalia', ctx, { itemLevel: 86, rarity: 'RARE' }),
      { kind: 'sandbox_add_mod', modId: 'LocalIncreasedEnergyShield11', side: 'P' },
      ctx,
      () => 0,
    ).nextState;
    const regCore = exportPoe1CraftingItemToCore(regalia);
    expect(regCore.localStatsPrecomputed).toBe(false);
    expect(resolveItemEffectiveStats(regCore, 'poe1').armourStats?.energyShield).toBe(288);
    const regText = formatItemToPobText(regCore, 'poe1');
    expect(regText).not.toContain('Energy Shield: 197');
    expect(resolveItemEffectiveStats(parseItemText(regText, 'reg', 'poe1')!, 'poe1').armourStats?.energyShield).toBe(288);

    const foil = applyPoe1CraftAction(
      createBlankPoe1CraftingItem('Jewelled Foil', ctx, { itemLevel: 86, rarity: 'RARE' }),
      { kind: 'sandbox_add_mod', modId: 'LocalIncreasedPhysicalDamagePercent8', side: 'P' },
      ctx,
      () => 0,
    ).nextState;
    const foilCore = exportPoe1CraftingItemToCore(foil);
    expect(resolveItemEffectiveStats(foilCore, 'poe1').weaponStats).toMatchObject({ physicalMin: 86, physicalMax: 162 });
    const foilText = formatItemToPobText(foilCore, 'poe1');
    expect(foilText).not.toContain('Physical Damage: 32-60');
    expect(resolveItemEffectiveStats(parseItemText(foilText, 'foil', 'poe1')!, 'poe1').weaponStats).toMatchObject({
      physicalMin: 86,
      physicalMax: 162,
    });
  });

  it('preserves Hunter influence and zero-loss Eldritch implicit tiers across 80 sampled PoB text round-trips', () => {
    const hunter = applyPoe1CraftAction(
      createBlankPoe1CraftingItem('Vaal Regalia', ctx, { itemLevel: 86, rarity: 'RARE' }),
      { kind: 'conqueror_exalt', influence: 'hunter' },
      ctx,
      () => 0,
    ).nextState;
    const hunterText = formatItemToPobText(exportPoe1CraftingItemToCore(hunter), 'poe1');
    expect(hunterText).toContain('Hunter Item');
    const reHunter = importCoreItemToPoe1Crafting(parseItemText(hunterText, 'h', 'poe1', { preserveCraftTags: true })!, ctx);
    expect(reHunter.influences).toEqual(['hunter']);

    // Deterministic RNG 0 Vaal Regalia with Exarch T1 + Eater T2 must keep dominance and allow Eldritch Exalt
    let reg = createBlankPoe1CraftingItem('Vaal Regalia', ctx, { itemLevel: 86, rarity: 'RARE' });
    reg = applyPoe1CraftAction(reg, { kind: 'eldritch_implicit', kindType: 'exarch', tier: 1 }, ctx, () => 0).nextState;
    reg = applyPoe1CraftAction(reg, { kind: 'eldritch_implicit', kindType: 'eater', tier: 2 }, ctx, () => 0).nextState;
    const regRe = importCoreItemToPoe1Crafting(
      parseItemText(formatItemToPobText(exportPoe1CraftingItemToCore(reg), 'poe1'), 'e0', 'poe1', { preserveCraftTags: true })!,
      ctx,
    );
    expect(regRe.exarchImplicit?.tier).toBe(1);
    expect(regRe.eaterImplicit?.tier).toBe(2);
    expect(validatePoe1CraftAction(regRe, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid).toBe(true);

    // Stress-test 80 random Exarch/Eater tier combinations across Helmet, Body Armour, Gloves, and Boots
    const rng = createSeededRng(42);
    const bases = ['Hubris Circlet', 'Vaal Regalia', 'Titan Gauntlets', 'Sorcerer Boots'] as const;
    for (let i = 0; i < 80; i++) {
      const baseName = bases[i % bases.length]!;
      const exTier = ((i % 4) + 1) as 1 | 2 | 3 | 4;
      const eaTier = (((i + 1) % 4) + 1) as 1 | 2 | 3 | 4;
      let item = createBlankPoe1CraftingItem(baseName, ctx, { itemLevel: 86, rarity: 'RARE' });
      item = applyPoe1CraftAction(item, { kind: 'eldritch_implicit', kindType: 'exarch', tier: exTier }, ctx, rng).nextState;
      item = applyPoe1CraftAction(item, { kind: 'eldritch_implicit', kindType: 'eater', tier: eaTier }, ctx, rng).nextState;
      const text = formatItemToPobText(exportPoe1CraftingItemToCore(item), 'poe1');
      const reimported = importCoreItemToPoe1Crafting(parseItemText(text, `eld-${i}`, 'poe1', { preserveCraftTags: true })!, ctx);
      expect(reimported.exarchImplicit?.tier, `sample ${i} exarch`).toBe(exTier);
      expect(reimported.exarchImplicit?.modId, `sample ${i} exarch modId`).toBe(item.exarchImplicit?.modId);
      expect(reimported.eaterImplicit?.tier, `sample ${i} eater`).toBe(eaTier);
      expect(reimported.eaterImplicit?.modId, `sample ${i} eater modId`).toBe(item.eaterImplicit?.modId);
    }
  });

  it('keeps native base implicits like Astral Plate as native (never Eater T3) and blocks Conqueror Exalt on Fractured/Synthesised/Mirrored pastes', () => {
    const astral = createBlankPoe1CraftingItem('Astral Plate', ctx, { itemLevel: 86, rarity: 'RARE' });
    const astralText = formatItemToPobText(exportPoe1CraftingItemToCore(astral), 'poe1');
    for (const preserveCraftTags of [false, true]) {
      const parsed = parseItemText(astralText, 'astral', 'poe1', { preserveCraftTags })!;
      const reimported = importCoreItemToPoe1Crafting(parsed, ctx);
      expect(reimported.eaterImplicit, `preserve=${preserveCraftTags}`).toBeUndefined();
      expect(reimported.exarchImplicit, `preserve=${preserveCraftTags}`).toBeUndefined();
      expect(reimported.implicits).toHaveLength(1);
      expect(validatePoe1CraftAction(reimported, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid).toBe(false);
      expect(validatePoe1CraftAction(reimported, { kind: 'conqueror_exalt', influence: 'hunter' }, ctx).valid).toBe(true);
    }

    // Pasting Vaal Regalia ending in Fractured Item, Synthesised Item, or Mirrored must block Hunter Conqueror Exalt.
    for (const trailer of ['Fractured Item', 'Synthesised Item', 'Mirrored'] as const) {
      const paste = [
        'Rarity: RARE',
        'Test Regalia',
        'Vaal Regalia',
        'Item Level: 86',
        'Implicits: 0',
        '+91 to maximum Energy Shield',
        trailer,
      ].join('\n');
      const parsed = parseItemText(paste, trailer, 'poe1', { preserveCraftTags: true })!;
      const state = importCoreItemToPoe1Crafting(parsed, ctx);
      expect(validatePoe1CraftAction(state, { kind: 'conqueror_exalt', influence: 'hunter' }, ctx).valid, trailer).toBe(false);
      expect(applyPoe1CraftAction(state, { kind: 'conqueror_exalt', influence: 'hunter' }, ctx, () => 0).ok, trailer).toBe(false);
      if (trailer === 'Mirrored') {
        expect(validatePoe1CraftAction(state, { kind: 'currency', id: 'chaos' }, ctx).valid).toBe(false);
      }
      if (trailer === 'Synthesised Item') {
        expect(validatePoe1CraftAction(state, { kind: 'eldritch_implicit', kindType: 'exarch', tier: 1 }, ctx).valid).toBe(false);
      }
    }

    // Explicit EN/ZH Eldritch headers take precedence over native base implicits (Astral Plate + Eater of Worlds Item -> Eater T3; Vaal Regalia + 灭界物品 -> Eater).
    const astralEaterPaste = [
      'Rarity: RARE',
      'Eldritch Plate',
      'Astral Plate',
      'Item Level: 86',
      'Implicits: 1',
      '+10% to all Elemental Resistances',
      '+80 to maximum Life',
      'Eater of Worlds Item',
    ].join('\n');
    const astralEater = importCoreItemToPoe1Crafting(parseItemText(astralEaterPaste, 'ae', 'poe1', { preserveCraftTags: true })!, ctx);
    expect(astralEater.eaterImplicit?.tier).toBe(3);
    expect(astralEater.implicits).toEqual([]);
    expect(validatePoe1CraftAction(astralEater, { kind: 'conqueror_exalt', influence: 'hunter' }, ctx).valid).toBe(false);
    expect(validatePoe1CraftAction(astralEater, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid).toBe(true);

    const zhEaterPaste = [
      'Rarity: RARE',
      '灭界法袍',
      'Vaal Regalia',
      'Item Level: 86',
      'Implicits: 1',
      '+10% to all Elemental Resistances',
      '+91 to maximum Energy Shield',
      '灭界物品',
    ].join('\n');
    const zhEater = importCoreItemToPoe1Crafting(parseItemText(zhEaterPaste, 'ze', 'poe1', { preserveCraftTags: true })!, ctx);
    expect(zhEater.eaterImplicit?.tier).toBe(3);
    expect(validatePoe1CraftAction(zhEater, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid).toBe(true);

    // EN/CN/TW Eldritch headers must never become fake explicit prefixes and must survive encodeBuildToPobCode -> importBuildFromCode as canonical English headers.
    const baseBuild = createEmptyBuild('poe1');
    for (const header of ['Eater of Worlds Item', '灭界物品', '滅界物品'] as const) {
      const paste = [
        'Rarity: RARE',
        'Test Eater Vest',
        'Vaal Regalia',
        'Item Level: 86',
        'Implicits: 1',
        '+10% to all Elemental Resistances',
        '+91 to maximum Energy Shield',
        header,
      ].join('\n');
      const parsed = parseItemText(paste, 'eater-code', 'poe1', { preserveCraftTags: true })!;
      expect(parsed.eaterOfWorlds, header).toBe(true);
      expect(parsed.explicits, header).toEqual(['+91 to maximum Energy Shield']);
      expect(formatItemToPobText(parsed, 'poe1'), header).toContain('Eater of Worlds Item');
      const code = encodeBuildToPobCode({
        ...baseBuild,
        items: { ...baseBuild.items, [parsed.id]: parsed },
        equipped: { ...baseBuild.equipped, 'Body Armour': parsed.id },
      });
      const decoded = importBuildFromCode(code).build;
      const roundTrippedItem = decoded.items[decoded.equipped['Body Armour']!]!;
      const reimported = importCoreItemToPoe1Crafting(roundTrippedItem, ctx);
      expect(reimported.eaterImplicit?.tier, header).toBe(3);
      expect(reimported.prefixes, header).toHaveLength(1);
      expect(validatePoe1CraftAction(reimported, { kind: 'conqueror_exalt', influence: 'hunter' }, ctx).valid, header).toBe(false);
      expect(validatePoe1CraftAction(reimported, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid, header).toBe(true);
    }

    for (const header of ['Searing Exarch Item', '炙阳物品', '炽阳物品', '熾陽物品'] as const) {
      const paste = [
        'Rarity: RARE',
        'Test Exarch Vest',
        'Vaal Regalia',
        'Item Level: 86',
        'Implicits: 1',
        '+1% to maximum Lightning Resistance',
        header,
      ].join('\n');
      const parsed = parseItemText(paste, 'exarch-code', 'poe1', { preserveCraftTags: true })!;
      expect(parsed.searingExarch, header).toBe(true);
      expect(parsed.explicits, header).toEqual([]);
      expect(formatItemToPobText(parsed, 'poe1'), header).toContain('Searing Exarch Item');
      const reimportedDirect = importCoreItemToPoe1Crafting(parsed, ctx);
      expect(reimportedDirect.exarchImplicit?.kind, header).toBe('exarch');
      expect(reimportedDirect.prefixes, header).toEqual([]);
      expect(validatePoe1CraftAction(reimportedDirect, { kind: 'eldritch_currency', id: 'eldritch_annul' }, ctx).valid, header).toBe(false);

      const code = encodeBuildToPobCode({
        ...baseBuild,
        items: { ...baseBuild.items, [parsed.id]: parsed },
        equipped: { ...baseBuild.equipped, 'Body Armour': parsed.id },
      });
      const decoded = importBuildFromCode(code).build;
      const reimportedCode = importCoreItemToPoe1Crafting(decoded.items[decoded.equipped['Body Armour']!]!, ctx);
      expect(reimportedCode.exarchImplicit?.kind, header).toBe('exarch');
      expect(reimportedCode.prefixes, header).toEqual([]);
    }

    // Ambiguous untagged Eldritch roll (`{exarch}+1% to maximum Lightning Resistance` matches both T1 and T2) flags tierAmbiguous and blocks ambiguous dominance / Conflict.
    const ambigPaste = [
      'Rarity: RARE',
      'Ambiguous Vest',
      'Vaal Regalia',
      'Item Level: 86',
      'Implicits: 2',
      '{exarch}+1% to maximum Lightning Resistance',
      '{eater}+10% to all Elemental Resistances',
      '+91 to maximum Energy Shield',
      'Searing Exarch Item',
      'Eater of Worlds Item',
    ].join('\n');
    const ambig = importCoreItemToPoe1Crafting(parseItemText(ambigPaste, 'amb1', 'poe1', { preserveCraftTags: true })!, ctx);
    expect(ambig.exarchImplicit?.tierAmbiguous).toBe(true);
    expect(ambig.exarchImplicit?.candidateTiers).toEqual([1, 2]);
    // Eater T3 > Exarch max T2, so dominance IS unambiguous ('S'), whereas Orb of Conflict is blocked due to unknown exact Exarch tier.
    expect(validatePoe1CraftAction(ambig, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid).toBe(true);
    expect(validatePoe1CraftAction(ambig, { kind: 'eldritch_currency', id: 'orb_of_conflict' }, ctx).reasonCode).toBe('ambiguous_eldritch_tier');

    // When Eater is T2 against ambiguous Exarch T1/T2, dominance itself is ambiguous -> Eldritch Exalt must be blocked.
    const ambigDomPaste = [
      'Rarity: RARE',
      'Ambiguous Dominance',
      'Vaal Regalia',
      'Item Level: 86',
      'Implicits: 2',
      '{exarch}+1% to maximum Lightning Resistance',
      '{eater}{eldritch_tier:2}+8% to all Elemental Resistances',
      '+91 to maximum Energy Shield',
      'Searing Exarch Item',
      'Eater of Worlds Item',
    ].join('\n');
    const ambigDom = importCoreItemToPoe1Crafting(parseItemText(ambigDomPaste, 'amb2', 'poe1', { preserveCraftTags: true })!, ctx);
    expect(ambigDom.exarchImplicit?.tierAmbiguous).toBe(true);
    expect(validatePoe1CraftAction(ambigDom, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).reasonCode).toBe('ambiguous_eldritch_tier');
    // Re-exporting an ambiguous implicit must NOT fabricate a confirmed eldritch_tier tag.
    expect(formatItemToPobText(exportPoe1CraftingItemToCore(ambigDom), 'poe1')).not.toContain('{exarch}{eldritch_tier:');
  });
});
