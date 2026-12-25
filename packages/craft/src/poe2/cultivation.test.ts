import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { getUniquesForGame, instantiateUniqueItem, registerBaseItems, registerCraftMeta, registerItemMods, registerUniques, type CompactItemModEntry } from '@webpob/data';
import {
  applyCraftAction, buildCraftDataContext, createBlankCraftingItem, createUniqueCraftingItem,
  cultivationPlan, exportCraftingItemToCore, importCoreItemToCrafting, instantiateRolledMod, validateCraftAction,
  type CraftDataContext, type CultivableUnique,
} from '../index.js';

const orb = { kind: 'currency', id: 'VaalCultivationOrb' } as const;
const mutation = (id: string, line: string): CompactItemModEntry => ({
  id, p: 'cultivated' as CompactItemModEntry['p'], t: 'E', lv: 1, g: id, s: [line], w: {},
});
const mods = [
  mutation('UniqueMutatedLife', '+(100-200) to maximum Life'),
  mutation('UniqueMutatedMana', '+(60-80) to maximum Mana'),
  mutation('UniqueMutatedOther', '+(60-80) to Dexterity'),
];
const vaal: CultivableUnique = {
  en: 'Vaal Example', b: 'Gold Ring', s: 'Ring 1',
  e: ['+10 to Strength', '+20 to Intelligence', '10% increased Attack Speed'],
  er: ['+(5-15) to Strength', '+(10-30) to Intelligence', '(8-12)% increased Attack Speed'],
  modTags: { '+10 to Strength': 'attribute,unmutatable' },
  cultivated: { mods: ['UniqueMutatedLife', 'UniqueMutatedMana'] },
};
const plain = { en: 'Another Example', b: 'Iron Ring', s: 'Ring 1', e: ['+8 to Dexterity'] };
let ctx: CraftDataContext;

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL('../../../../apps/web/public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerUniques(read('uniques'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  const base = buildCraftDataContext()!;
  const all = [...base.mods, ...mods];
  ctx = { ...base, mods: all, modById: new Map(all.map(m => [m.id, m])),
    uniques: [{ ...plain, b: 'Gold Amulet', s: 'Amulet' }, vaal, plain] };
});

describe('Vaal Cultivation Orb', () => {
  it.each([1, 2])('replaces %i distinct eligible slots, locks repeat use and restores the catalog', count => {
    const original = { ...createUniqueCraftingItem(vaal, ctx), corrupted: true };
    const result = applyCraftAction(original, orb, [], ctx, () => count === 1 ? 0 : .99);
    const next = result.nextState;
    expect(result.ok).toBe(true);
    expect(result.consumedMaterials).toEqual({ VaalCultivationOrb: 1 });
    expect(next.uniqueExplicits![0]).toEqual(original.uniqueExplicits![0]);
    const changed = next.uniqueExplicits!.filter(m => m.isMutated);
    expect(changed).toHaveLength(count);
    expect(new Set(changed.map(m => m.cultivatedModId)).size).toBe(count);
    expect(changed.every(m => vaal.cultivated!.mods.includes(m.cultivatedModId!))).toBe(true);
    const exported = exportCraftingItemToCore(next);
    const text = formatItemToPobText(exported, 'poe2');
    expect(text.match(/\{mutated\}/g)).toHaveLength(count);
    const imported = importCoreItemToCrafting(parseItemText(text, undefined, 'poe2')!, ctx);
    for (const item of [next, imported]) {
      const repeated = applyCraftAction(item, orb, [], ctx);
      expect(repeated.validation.reasonCode).toBe('already_cultivated');
      expect(repeated.consumedMaterials).toEqual({});
      const clean = applyCraftAction(item, { kind: 'uncorrupt' }, [], ctx).nextState;
      expect(clean.corrupted).toBe(false);
      expect(exportCraftingItemToCore(clean).explicits).toEqual(vaal.e);
    }
    expect(original.uniqueExplicits!.map(m => m.line)).toEqual(vaal.e);
  });

  it('respects catalog indices and raw unmutatable markers', () => {
    const entry = { ...vaal, cultivated: { ...vaal.cultivated!, mutatable: [1] } };
    const data = { ...ctx, uniques: [entry] };
    const item = { ...createUniqueCraftingItem(entry, data), corrupted: true };
    const next = applyCraftAction(item, orb, [], data, () => .99).nextState;
    expect(next.uniqueExplicits?.map(m => !!m.isMutated)).toEqual([false, true, false]);
    item.uniqueExplicits![1]!.line = '{unmutatable}+20 to Intelligence';
    expect(validateCraftAction(item, orb, [], data).valid).toBe(false);
  });

  it('restores a compound mutation as one slot even when the first line also matches a single-line mod', () => {
    const compound = { ...mods[0]!, id: 'UniqueMutatedCompound', s: [mods[0]!.s[0]!, mods[1]!.s[0]!] };
    const entry = { ...vaal, cultivated: { mods: [mods[0]!.id, compound.id] } };
    const data = { ...ctx, mods: [...ctx.mods, compound], uniques: [entry] };
    const text = ['Rarity: UNIQUE', entry.en, entry.b, 'Implicits: 0', entry.e[0],
      '{mutated}+150 to maximum Life', '{mutated}+70 to maximum Mana', entry.e[2], 'Corrupted'].join('\n');
    const imported = importCoreItemToCrafting(parseItemText(text, undefined, 'poe2')!, data);
    expect(imported.uniqueExplicits?.filter(m => m.isMutated).map(m => m.cultivatedModId)).toEqual([compound.id, compound.id]);
    const clean = applyCraftAction(imported, { kind: 'uncorrupt' }, [], data).nextState;
    expect(exportCraftingItemToCore(clean).explicits).toEqual(vaal.e);
  });

  it('preserves unknown legacy stats when clearing an imported mutation with no catalog entry or corruption header', () => {
    const text = ['Rarity: UNIQUE', 'Unknown Example', vaal.b, 'Implicits: 0', '{mutated}+70 to maximum Mana'].join('\n');
    const imported = importCoreItemToCrafting(parseItemText(text, undefined, 'poe2')!, ctx);
    expect(validateCraftAction(imported, orb, [], ctx).reasonCode).toBe('already_cultivated');
    const result = applyCraftAction(imported, { kind: 'uncorrupt' }, [], ctx);
    expect(result.ok).toBe(true);
    expect(result.nextState.uniqueExplicits?.[0]).toMatchObject({ isMutated: false, line: '+70 to maximum Mana' });
    expect(formatItemToPobText(exportCraftingItemToCore(result.nextState), 'poe2')).not.toContain('{mutated}');
  });

  it.each([false, true])('rerolls an uncorrupted Vaal or a corrupted non-Vaal Unique of the same class (%s)', corrupted => {
    const original = { ...createUniqueCraftingItem(corrupted ? plain : vaal, ctx), corrupted, quality: 19 };
    const next = applyCraftAction(original, orb, [], ctx, () => corrupted ? 0 : .99).nextState;
    expect(next).toMatchObject({ rarity: 'UNIQUE', itemClass: 'Ring', corrupted: true, quality: 0,
      uniqueName: corrupted ? vaal.en : plain.en });
    expect(exportCraftingItemToCore(next).explicits).toEqual(corrupted ? vaal.e : plain.e);
    expect(validateCraftAction(original, orb, [], { ...ctx, uniques: [] }).valid).toBe(false);
  });

  it('rejects non-Unique and sanctified targets', () => {
    expect(validateCraftAction(createBlankCraftingItem('Gold Ring', ctx), orb, [], ctx).valid).toBe(false);
    expect(validateCraftAction({ ...createUniqueCraftingItem(vaal, ctx), sanctified: true }, orb, [], ctx).valid).toBe(false);
  });
});

describe('PoE 2 guaranteed modifiers', () => {
  it('applies additive resistance magnitude with a Catalyst and inverse-matches without a simulator snapshot', () => {
    const item = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'RARE' });
    item.prefixes = [instantiateRolledMod(ctx.modById.get('AlloyEffectOfResistanceMods1')!, 'P', () => .99)];
    item.suffixes = ['FireResist6', 'ColdResist6'].map(id =>
      instantiateRolledMod(ctx.modById.get(id)!, 'S', () => 0));
    item.catalystId = 'XophsCatalyst';
    item.catalystTag = 'fire';
    item.catalystQuality = 20;
    const exported = exportCraftingItemToCore(item);
    expect(exported.explicits).toEqual(['30% increased Explicit Resistance Modifier magnitudes',
      '+46% to Fire Resistance', '+40% to Cold Resistance']);
    delete exported.craftState;
    const restored = importCoreItemToCrafting(exported, ctx);
    expect(restored.suffixes.map(m => m.rolls)).toEqual([[31], [31]]);
    expect(exportCraftingItemToCore(restored).explicits.slice(1)).toEqual(exported.explicits.slice(1));
  });

  it.each([0, .99])('uses a real catalog Abyssal mark and retains its reveal flag (%s)', roll => {
    const item = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'RARE' });
    item.suffixes = [instantiateRolledMod(ctx.modById.get('FireResist6')!, 'S', () => 0)];
    const result = applyCraftAction(item, { kind: 'essence', id: 'CurrencyCorruptedEssenceAbyss' }, [], ctx, () => roll);
    expect(result.addedAffixes[0]).toMatchObject({
      modId: roll === 0 ? 'EssenceAbyssSuffix' : 'EssenceAbyssPrefix',
      enLines: ['Bears the Mark of the Abyssal Lord'], zhLines: ['承受深渊领主的印记'], isMarkOfAbyssalLord: true,
    });
  });
});

describe('catalog cultivation variants in the simulator', () => {
  const find = (name: string) => getUniquesForGame('poe2').find(u => u.en === name)!;
  const context = () => ({ ...ctx, uniques: getUniquesForGame('poe2') });

  it('uses each of the 47 variant contracts for new and imported items', () => {
    const data = context();
    let checked = 0;
    for (const entry of data.uniques) for (const v of entry.variants ?? []) {
      if (!v.cultivated) continue;
      checked++;
      const created = createUniqueCraftingItem(entry, data, { variantId: v.id });
      const imported = importCoreItemToCrafting(instantiateUniqueItem('poe2', entry, 0, v.id), data);
      for (const state of [created, imported]) {
        const label = entry.en + ' ' + v.en;
        expect(state.variantId, label).toBe(v.id);
        const plan = cultivationPlan({ ...state, corrupted: true }, data);
        expect(plan.slots?.filter(s => !s.mutated).map(s => s.baselineIndex), label).toEqual(v.cultivated.mutatable ?? []);
        expect(exportCraftingItemToCore(state).variant, label).toBe(v.variant ?? entry.variants!.indexOf(v) + 1);
      }
    }
    expect(checked).toBe(47);
  });

  it("restores the exact Gloves baseline after replacing Atziri's attribute requirement", () => {
    const data = context();
    const entry = find("Atziri's Splendour");
    const gloves = entry.variants!.find(v => v.en === 'Gloves')!;
    const state = { ...createUniqueCraftingItem(entry, data, { variantId: gloves.id }), corrupted: true };
    expect(cultivationPlan(state, data).slots?.map(s => s.index)).toEqual([1, 2, 3, 4, 5]);
    const changed = applyCraftAction(state, orb, [], data, () => .25).nextState;
    expect(changed.uniqueExplicits![2]).toMatchObject({ isMutated: true, baselineIndex: 2 });
    const exported = exportCraftingItemToCore(changed);
    const reimported = importCoreItemToCrafting(parseItemText(exported.rawText!, undefined, 'poe2')!, data);
    for (const candidate of [changed, reimported]) {
      const restored = applyCraftAction(candidate, { kind: 'uncorrupt' }, [], data).nextState;
      expect(exportCraftingItemToCore(restored).explicits).toEqual(gloves.e);
      expect(restored.uniqueExplicits![2]!.line).toBe('Has no Attribute Requirements');
    }
  });

  it('synchronizes the Rare Jewel preset and restores the Magic Jewel baseline', () => {
    const data = context();
    const clean = createUniqueCraftingItem(find('The Adorned'), data);
    const changed = applyCraftAction({ ...clean, corrupted: true }, orb, [], data, () => 0).nextState;
    expect(changed).toMatchObject({ variantId: 'cultivated', uniqueProperties: { variant: 2, selectedVariant: 2 } });
    const restored = applyCraftAction(changed, { kind: 'uncorrupt' }, [], data).nextState;
    expect(restored).toMatchObject({ variantId: '1', uniqueProperties: { variant: 1, selectedVariant: 1 } });
    expect(exportCraftingItemToCore(restored).explicits).toEqual(find('The Adorned').e);
  });

  it('preserves both physical damage ratios from a rolled-only clipboard import', () => {
    const data = context();
    const entry = find("Viper's Pledge");
    const line = 'Adds 29 to 79 Physical Damage';
    const text = ['Rarity: UNIQUE', entry.en, entry.b, 'Implicits: 0', '{mutated}' + line, 'Corrupted'].join('\n');
    const state = importCoreItemToCrafting(parseItemText(text, undefined, 'poe2')!, data);
    const item = exportCraftingItemToCore(state);
    expect(item.rawText).toContain('{range:0,1}Adds (29-47) to (59-79) Physical Damage');
    const imported = importCoreItemToCrafting(parseItemText(item.rawText!, undefined, 'poe2')!, data);
    expect(exportCraftingItemToCore(imported).explicits).toEqual([line]);
  });

  it.each([
    ['Rearguard', 'IncreasedAttackSpeed1'], ['Rearguard', 'LocalEvasionRating1'],
    ["Viper's Pledge", 'LocalPhysicalDamage2'], ["Saitha's Spear", 'GlobalFireGemLevel1'],
  ])('retains the ranged %s %s template and ID through a clipboard round trip', (name, suffix) => {
    const data = context();
    const state = { ...createUniqueCraftingItem(find(name!), data), corrupted: true };
    const choices = cultivationPlan(state, data).mods!;
    const id = 'UniqueMutatedVaal' + suffix;
    const index = choices.findIndex(m => m.id === id);
    const rng = [0, 0, (index + .5) / choices.length, .5];
    const changed = applyCraftAction(state, orb, [], data, () => rng.shift() ?? .5).nextState;
    const core = exportCraftingItemToCore(changed);
    expect(core.rawText).toContain(choices[index]!.s[0]);
    expect(core.rawText).toContain('{range:0.5}');
    const imported = importCoreItemToCrafting(parseItemText(formatItemToPobText(core, 'poe2'), undefined, 'poe2')!, data);
    expect(imported.uniqueExplicits?.find(m => m.isMutated)?.cultivatedModId).toBe(id);
    expect(exportCraftingItemToCore(imported).explicits).toEqual(core.explicits);
  });

  it("cultivates current Atziri's Contempt instead of replacing it while keeping Pre 1.0.0 historical", () => {
    const data = context();
    const entry = find("Atziri's Contempt");
    const currentCore = exportCraftingItemToCore(createUniqueCraftingItem(entry, data));
    const currentState = { ...importCoreItemToCrafting(currentCore, data), corrupted: true };
    const plan = cultivationPlan(currentState, data);
    expect(plan.slots?.map(s => s.index)).toEqual([0, 1, 2, 3, 4]);
    expect(plan.mods).toHaveLength(4);
    expect(plan.replacements).toBeUndefined();
    for (const seed of [0.1, 0.5, 0.99]) {
      const mutated = applyCraftAction(currentState, orb, [], data, () => seed).nextState;
      expect(mutated.uniqueName ?? mutated.name).toBe("Atziri's Contempt");
      expect(mutated.uniqueExplicits?.some(m => m.isMutated)).toBe(true);
    }
    const legacy = entry.legacyVersions![0]!;
    const legacyState = { ...createUniqueCraftingItem(entry, data, { variantId: legacy.id }), corrupted: true };
    expect(cultivationPlan(legacyState, data).replacements?.length).toBeGreaterThan(1);
  });

  it('exposes all 52 default Vaal Uniques and 231 distinct Cultivated modifiers', () => {
    const data = context();
    const vaal = (data.uniques ?? []).filter(u => u.cultivated);
    expect(vaal).toHaveLength(52);
    const seen = new Set<string>();
    for (const entry of vaal) {
      const core = exportCraftingItemToCore(createUniqueCraftingItem(entry, data));
      const state = { ...importCoreItemToCrafting(core, data), corrupted: true };
      const plan = cultivationPlan(state, data);
      expect(plan.slots?.map(s => s.baselineIndex), entry.en).toEqual(entry.cultivated!.mutatable);
      for (const m of plan.mods ?? []) seen.add(m.id);
    }
    expect(seen.size).toBe(231);
  });
});
