import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import { resolveItemEffectiveStats } from '@webpob/calc';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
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
});
