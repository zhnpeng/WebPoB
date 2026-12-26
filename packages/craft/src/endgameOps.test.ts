import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  adviseLiveNextStep, applyCraftAction, buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  exportCraftingItemToCore, getActiveItemTags, getAffixCapacities, getCatalystMaxQuality, getMatchingCatalystQuality,
  importCoreItemToCrafting, instantiateRolledMod, solveCraftingRoutes, validateCraftAction,
  type CraftActionPayload, type CraftDataContext, type CraftingItemState, type RecombineInput,
} from './index.js';
import {
  CRAFT_RUNE_CATALOG, baseQualityCap, convertElementalAffixesForAldurRune,
  createHinekoraRng, executeRecombine, getApplicableCraftRunes,
  previewHinekoraOutcomes, previewRecombine,
} from './endgameOps.js';

let ctx: CraftDataContext;
const readData = (file: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8'));

beforeAll(() => {
  registerBaseItems(readData('bases'));
  registerItemMods(readData('item-mods'));
  registerCraftMeta(readData('craft-meta'));
  ctx = buildCraftDataContext()!;
});

const rare = (base = 'Warmonger Bow') => {
  const item = createBlankCraftingItem(base, ctx, { rarity: 'RARE', itemLevel: 82, quality: 20 });
  item.socketCount = item.socketLimit;
  return item;
};
const socket = (runeName: string) => ({ kind: 'socket_rune', runeName } as const);
const remove = { kind: 'unsocket_rune', index: 0 } as const;
const exalt = { kind: 'currency', id: 'ExaltedOrb' } as const;
const infuse = { kind: 'vaal_infuser' } as const;
const apply = (item: CraftingItemState, action: CraftActionPayload, roll = 0.5) =>
  applyCraftAction(item, action, [], ctx, () => roll);

function fill(item: CraftingItemState, side: 'P' | 'S', count: number) {
  const report = computePoolProbabilities(item, ctx);
  const groups = side === 'P' ? report.prefixGroups : report.suffixGroups;
  for (const group of groups.slice(0, count)) {
    const tier = group.tiers[0]!;
    (side === 'P' ? item.prefixes : item.suffixes).push(instantiateRolledMod(tier.mod, side, () => 0.4, { tierRank: tier.tierRank }));
  }
}

describe('Rune sockets and dynamic pools', () => {
  it('offers the curated trilingual catalog only on compatible bases', () => {
    const data = readData('runes').runes;
    expect(CRAFT_RUNE_CATALOG).toHaveLength(14);
    for (const r of CRAFT_RUNE_CATALOG) {
      expect(data[r.en]).toBeDefined();
      for (const label of [r.zh, r.zhTw, r.effectZh, r.effectZhTw]) expect(label).toMatch(/\p{Script=Han}/u);
    }
    for (const cls of ['Ring', 'Amulet', 'Belt', 'Quiver', 'Jewel', 'Flask', 'Charm']) expect(getApplicableCraftRunes(cls)).toEqual([]);
    for (const cls of ['Wand', 'Staff', 'Sceptre']) expect(getApplicableCraftRunes(cls).map((r) => r.en)).toContain('Passion of Aldur');
    for (const cls of ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Shield', 'Buckler', 'Focus']) {
      expect(getApplicableCraftRunes(cls).map((r) => r.en)).toContain('Perfect Iron Rune');
      expect(getApplicableCraftRunes(cls).map((r) => r.en)).not.toContain("Thrud's Might");
    }
    expect(getApplicableCraftRunes('One Hand Mace')).toHaveLength(14);
  });

  it.each(CRAFT_RUNE_CATALOG.filter(r => r.category !== 'combat'))('resolves $en by ID and name', rune => {
    const aldur = rune.category === 'elemental_convert';
    const item = rare(aldur ? 'Attuned Wand' : 'Akoyan Club');
    if (aldur) {
      const element = rune.id === 'PassionOfAldur' ? 'Cold' : 'Fire';
      const mod = ctx.modById.get(`Global${element}SpellGemsLevelWeaponPrefix4`)!;
      item.prefixes.push(instantiateRolledMod(mod, 'P', () => 0.5));
    }
    const alias = rune.id.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
    for (const name of [rune.id, rune.en, alias]) {
      const incompatible = { ...rare('Gold Ring'), socketCount: 1 };
      expect(apply(incompatible, socket(name)).validation.reasonCode).toBe('rune_class_mismatch');
      const result = apply(item, socket(name));
      expect(result.ok).toBe(true);
      expect(result.consumedMaterials).toEqual({ [rune.id]: 1 });
      const next = result.nextState;
      expect(next.runes).toEqual([rune.en]);
      if (aldur) {
        expect(result.addedAffixes).toHaveLength(1);
        expect(next.lockedRunes).toEqual([rune.en]);
        expect(apply(next, remove).validation.reasonCode).toBe('rune_irreversible');
        expect(convertElementalAffixesForAldurRune(item, name, ctx, () => 0.5)).toEqual(next);
      } else {
        expect(apply({ ...next, socketCount: 2 }, socket(name)).validation.reasonCode).toBe('rune_limit');
        expect(getAffixCapacities(next)).toMatchObject({
          maxCrafted: rune.id === 'AstridsCreativity' ? 2 : 1,
          maxSuffixes: rune.id === 'SerlesTriumph' ? 4 : 3,
        });
        expect(getActiveItemTags(next, ctx).has('destruction')).toBe(rune.id === 'ThrudsMight');
        expect(baseQualityCap(next)).toBe(rune.id === 'LegacyOfSerlesGrit' ? 40 : 20);
        expect(apply({ ...next, runes: [name] }, remove).logEn).toBe(`Removed ${rune.en}.`);
      }
    }
  });

  it.each(["Legacy of Serle's Grit", 'LegacyOfSerlesGrit', 'legacy_of_serles_grit'])('keeps %s socketed above 30%% quality', name => {
    const mace = { ...rare('Akoyan Club'), runes: [name] };
    for (const quality of [31, 40]) {
      const result = apply({ ...mace, quality }, remove);
      expect(result.validation.reasonCode).toBe('quality_cap_exceeded');
      expect(result.nextState.runes).toEqual([name]);
    }
    for (const quality of [20, 30]) {
      expect(apply({ ...mace, quality }, remove).nextState).toMatchObject({ quality, runes: [] });
    }
  });

  it('rejects occupied sockets, duplicate limited runes, invalid indices, pending reveals and incompatible classes', () => {
    const rune = socket("Thrud's Might");
    const item = apply(rare(), rune).nextState;
    expect(apply(item, rune).validation.reasonCode).toBe('rune_limit');
    expect(apply({ ...item, socketCount: 1 }, rune).validation.reasonCode).toBe('no_open_socket');
    expect(apply(item, { ...remove, index: 1 }).validation.reasonCode).toBe('invalid_rune_index');
    expect(apply(rare('Rusted Cuirass'), rune).validation.reasonCode).toBe('rune_class_mismatch');
    item.pendingDesecration = { boneId: 'bone', side: 'P', minLevel: 1, rerollsRemaining: 0 };
    for (const action of [rune, remove, infuse]) expect(apply(item, action).validation.reasonCode).toBe('pending_reveal');
  });

  it("rolls a physical Destruction suffix on a Warmonger Bow and keeps it after removing Thrud's Might", () => {
    const bow = rare();
    const id = 'DestructionInfluencePhysicalModifierEffect';
    expect(computePoolProbabilities(bow, ctx).suffixGroups.some((g) => g.group === id)).toBe(false);
    const socketed = apply(bow, socket("Thrud's Might")).nextState;
    const pool = computePoolProbabilities(socketed, ctx);
    expect(pool.suffixGroups.filter((g) => g.group.startsWith('DestructionInfluence'))).toHaveLength(7);
    const tiers = [...pool.prefixGroups, ...pool.suffixGroups].flatMap((g) => g.tiers);
    const i = tiers.findIndex((t) => t.mod.id === id);
    const roll = tiers.slice(0, i).reduce((sum, t) => sum + t.probability, 0) + tiers[i]!.probability / 2;
    const rolled = apply(socketed, exalt, roll);
    expect(rolled.addedAffixes[0]?.modId).toBe(id);
    const after = apply(rolled.nextState, remove).nextState;
    expect(after.suffixes).toEqual(rolled.addedAffixes);
    expect(getActiveItemTags(after, ctx).has('destruction')).toBe(false);
    expect(computePoolProbabilities(after, ctx).suffixGroups.some((g) => g.group.startsWith('DestructionInfluence'))).toBe(false);
  });

  it("requires Serle's Triumph to keep the fourth suffix", () => {
    const item = rare();
    fill(item, 'S', 3);
    const socketed = apply(item, socket("Serle's Triumph")).nextState;
    expect(getAffixCapacities(socketed).maxSuffixes).toBe(4);
    const rolled = applyCraftAction(socketed, exalt, ['OmenofDextralExaltation'], ctx, () => 0);
    expect(rolled.nextState.suffixes).toHaveLength(4);
    expect(apply(rolled.nextState, remove).validation.reasonCode).toBe('suffix_cap_exceeded');
    expect(apply(socketed, remove).ok).toBe(true);
  });

  it.each(['Cold', 'Lightning'])('converts a %s crossbow prefix at the same tier and locks Passion of Aldur', (element) => {
    const bow = rare('Bombard Crossbow');
    const mod = ctx.modById.get(`LocalAdded${element}DamageTwoHand8`)!;
    const affix = instantiateRolledMod(mod, 'P', () => 0, { isFractured: true, isCrafted: true, isDesecrated: true, tierRank: 3 });
    bow.prefixes.push(affix);
    const converted = apply(bow, socket('Passion of Aldur'));
    expect(converted.nextState.prefixes[0]).toMatchObject({
      uid: affix.uid, group: 'LocalFireDamage', modId: 'LocalAddedFireDamageTwoHand8_', tierRank: 3,
      isFractured: true, isCrafted: true, isDesecrated: true,
    });
    expect(converted.addedAffixes[0]?.enLines[0]).toContain('Fire');
    expect(converted.removedAffixes).toEqual([affix]);
    expect(converted.nextState.lockedRunes).toEqual(['Passion of Aldur']);
    expect(converted.nextState.runes).toEqual(['Passion of Aldur']);
    expect(apply(converted.nextState, remove).validation.reasonCode).toBe('rune_irreversible');
    expect(bow.runes).toEqual([]);
    expect(affix.modId).toBe(mod.id);
  });

  it('keeps a conflicting source affix and never duplicates a group', () => {
    const bow = rare('Bombard Crossbow');
    bow.prefixes = ['Cold', 'Lightning'].map((e) => instantiateRolledMod(ctx.modById.get(`LocalAdded${e}DamageTwoHand5`)!, 'P', () => 0));
    const next = apply(bow, socket('Passion of Aldur')).nextState;
    expect(next.prefixes.map((a) => a.group)).toEqual(['LocalFireDamage', 'LocalLightningDamage']);
    expect(apply(next, socket('Betrayal of Aldur')).nextState.prefixes).toEqual(next.prefixes);
  });

  it('converts a Destruction suffix only while its replacement can spawn', () => {
    const bow = rare();
    const cold = instantiateRolledMod(ctx.modById.get('DestructionInfluenceColdModifierEffect')!, 'S', () => 0);
    bow.suffixes.push(cold);
    const passion = socket('Passion of Aldur');
    expect(apply(bow, passion).nextState.suffixes).toEqual([cold]);
    const enabled = apply(bow, socket("Thrud's Might")).nextState;
    expect(apply(enabled, passion).nextState.suffixes[0]).toMatchObject({
      modId: 'DestructionInfluenceFireModifierEffect', uid: cold.uid, side: 'S',
    });
  });

  it.each([['Betrayal', 'Chaos'], ['Ire', 'Lightning'], ['Breath', 'Cold']])('excludes source blocking tags for %s of Aldur', (rune, element) => {
    const wand = rare('Attuned Wand');
    wand.prefixes.push(instantiateRolledMod(ctx.modById.get('GlobalFireSpellGemsLevelWeaponPrefix4')!, 'P', () => 0));
    const next = apply(wand, socket(`${rune} of Aldur`)).nextState;
    expect(next.prefixes[0]?.modId).toBe(`Global${element}SpellGemsLevelWeaponPrefix4`);
  });
});

describe('Anoint and quality', () => {
  it('isolates anoint oils on both sides of the item bridge', () => {
    const item = rare('Crimson Amulet');
    item.anoint = { passiveId: '1', en: 'Power', zh: '力量', zhTw: '力量', oils: ['a', 'b'] };
    const exported = exportCraftingItemToCore(item);
    const imported = importCoreItemToCrafting(exported, ctx);
    exported.craftState!.anoint!.oils!.push('c');
    expect(item.anoint.oils).toEqual(['a', 'b']);
    expect(imported.anoint?.oils).toEqual(['a', 'b']);
  });

  it('replaces anoint data, copies oils and respects special guards', () => {
    const item = rare('Crimson Amulet');
    const action = { kind: 'anoint' as const, passiveId: '1', en: 'Power', zh: '力量', zhTw: '力量', oils: ['a', 'a', 'b'] };
    const first = apply(item, action);
    expect(first.consumedMaterials).toEqual({ a: 2, b: 1 });
    expect(first.nextState.anoint?.oils).not.toBe(action.oils);
    const second = apply(first.nextState, { ...action, passiveId: '2', oils: undefined });
    expect(second.nextState.anoint).toEqual({ passiveId: '2', en: 'Power', zh: '力量', zhTw: '力量' });
    expect(first.nextState.anoint?.passiveId).toBe('1');
    expect(apply(rare(), action).validation.reasonCode).toBe('amulet_only');
    for (const flag of ['sanctified', 'corrupted', 'destroyed'] as const)
      expect(apply({ ...item, [flag]: true }, action).validation.reasonCode).toBe(flag === 'destroyed' ? flag : `${flag}_no_anoint`);
  });

  it.each([[20, 0.15], [23, 0.15], [24, 0.25], [26, 0.25], [27, 0.35], [29, 0.35]])('applies the corruption threshold at %i quality', (quality, threshold) => {
    const item = { ...rare(), quality };
    const failed = apply(item, infuse, threshold - 0.001);
    expect(failed.nextState.corrupted).toBe(true);
    expect(apply(failed.nextState, exalt).ok).toBe(false);
    const success = apply(item, infuse, threshold);
    expect(success.nextState.corrupted).toBeFalsy();
    expect(success.nextState.quality).toBe(Math.min(30, quality + 1 + Math.floor(threshold * 3)));
    expect(apply(item, infuse, 0.99).nextState.quality).toBe(Math.min(30, quality + 3));
  });

  it('uses a separate cap for normal quality, infusion and catalysts', () => {
    const quality = { kind: 'currency', id: 'CurrencyWeaponQuality' } as const;
    expect(apply(rare(), quality).validation.reasonCode).toBe('quality_cap');
    expect(apply(rare('Gold Ring'), infuse).ok).toBe(false);
    for (const q of [19, 30]) expect(apply({ ...rare(), quality: q }, infuse).ok).toBe(false);
    const mace = apply(rare('Akoyan Club'), socket("Legacy of Serle's Grit")).nextState;
    expect(getCatalystMaxQuality(mace)).toBe(20);
    expect(apply({ ...mace, quality: 39 }, infuse).nextState.quality).toBe(40);
    const full = apply(mace, quality);
    expect(full.nextState.quality).toBe(40);
    expect(full.consumedMaterials.CurrencyWeaponQuality).toBe(20);
    expect(apply(full.nextState, infuse).ok).toBe(false);
    expect(apply(full.nextState, quality).ok).toBe(false);
  });
});

describe("Hinekora's Lock", () => {
  it('replays each seed through the engine with omens and no changes to the original', () => {
    const item = rare();
    fill(item, 'P', 2);
    fill(item, 'S', 2);
    const before = structuredClone(item);
    const omens = ['OmenofDextralExaltation'];
    const outcomes = previewHinekoraOutcomes(item, ctx, 777, omens);
    expect(outcomes).toHaveLength(14);
    expect(previewHinekoraOutcomes(item, ctx, 777, omens)).toEqual(outcomes);
    expect(new Set(outcomes.map((o) => createHinekoraRng(777, o.actionId)())).size).toBe(14);
    for (const o of outcomes) {
      if (o.actionId === 'vaal_cultivate') {
        expect(o.valid, o.actionId).toBe(false);
        expect(o.nextState).toBeUndefined();
        continue;
      }
      expect(o.valid, o.actionId).toBe(true);
      const result = applyCraftAction(item, o.actionPayload, omens, ctx, createHinekoraRng(777, o.actionId));
      expect(o.summaryEn).toBe(result.logEn);
      expect(o.summaryZh).toBe(result.logZh);
      expect(o.summaryZhTw).toBe(result.logZhTw);
      // Engine UIDs are ephemeral. Compare all other fields including rolled values and lines.
      const withoutUid = (s: CraftingItemState) => JSON.parse(JSON.stringify(s, (key, v) => key === 'uid' ? undefined : v));
      expect(withoutUid(o.nextState!)).toEqual(withoutUid(result.nextState));
    }
    expect(outcomes.find((o) => o.actionId === 'exalt')?.nextState?.suffixes).toHaveLength(3);
    expect(outcomes.find((o) => o.actionId === 'fracture')?.risk).toBe('safe');
    expect(outcomes.find((o) => o.actionId === 'annul')?.risk).toBe('high');
    expect(item).toEqual(before);
  });

  it('keeps unsupported actions visible with localized validation errors', () => {
    const item = { ...rare(), corrupted: true };
    for (const o of previewHinekoraOutcomes(item, ctx, 1)) {
      const check = validateCraftAction(item, o.actionPayload, [], ctx);
      expect(o.valid, o.actionId).toBe(check.valid);
      if (check.valid) {
        expect(o.actionId).toBe('double_corrupt');
        expect(o.nextState?.doubleCorrupted).toBe(true);
      } else {
        expect(o.summaryZhTw).toEqual(check.reasonZhTw);
        expect(o.nextState).toBeUndefined();
      }
    }
  });

  it('flags a failed infusion as a brick and a successful infusion as safe', () => {
    const item = { ...rare(), quality: 29, rarity: 'NORMAL' as const };
    const risk = (seed: number) => previewHinekoraOutcomes(item, ctx, seed).find((o) => o.actionId === 'vaal_infuser')?.risk;
    const seeds = Array.from({ length: 20 }, (_, i) => i);
    expect(risk(seeds.find((seed) => createHinekoraRng(seed, 'vaal_infuser')() < 0.35)!)).toBe('brick');
    expect(risk(seeds.find((seed) => createHinekoraRng(seed, 'vaal_infuser')() >= 0.35)!)).toBe('safe');
  });
});

function pair(): RecombineInput {
  const itemA = rare('Gold Ring');
  const itemB = rare('Breach Ring');
  itemB.itemLevel = 79;
  fill(itemA, 'P', 3);
  fill(itemB, 'S', 3);
  return { itemA, itemB, selectedAUids: [itemA.prefixes[0]!.uid], selectedBUids: [itemB.suffixes[0]!.uid] };
}

describe('Recombinator', () => {
  it('rejects a single donor, shared item IDs and overlapping modifier IDs before rolling', () => {
    const input = pair();
    const { itemA, itemB } = input;
    const reject = (bad: RecombineInput) => {
      expect(previewRecombine(bad, ctx)).toMatchObject({ valid: false, successProbability: 0 });
      expect(executeRecombine(bad, ctx, () => { throw new Error('Unexpected RNG'); }).ok).toBe(false);
    };
    reject({ ...input, itemB: { ...itemB, id: itemA.id } });
    itemA.id = '';
    reject({ ...input, itemB: itemA, selectedBUids: [itemA.prefixes[1]!.uid] });
    itemB.suffixes[0]!.uid = input.selectedAUids[0]!;
    reject({ ...input, selectedBUids: [...input.selectedAUids] });
  });

  it('rejects locked items, invalid selections, group conflicts and excess modifiers without rolling', () => {
    const input = pair();
    const { itemA, itemB } = input;
    const invalid = (change: Partial<RecombineInput> = {}) => {
      const bad = { ...input, ...change };
      expect(previewRecombine(bad, ctx)).toMatchObject({ valid: false, successProbability: 0 });
      expect(executeRecombine(bad, ctx, () => { throw new Error('Unexpected RNG'); }).ok).toBe(false);
    };
    invalid({ itemB: rare() });
    for (const flag of ['destroyed', 'corrupted', 'sanctified']) invalid({ itemA: { ...itemA, [flag]: true } });
    invalid({ itemB: { ...itemB, pendingDesecration: { boneId: 'bone', side: 'S', minLevel: 0, rerollsRemaining: 0 } } });
    invalid({ selectedAUids: [] });
    invalid({ selectedBUids: ['unknown'] });
    invalid({ selectedBUids: [...input.selectedBUids, ...input.selectedBUids] });
    invalid({ itemA: { ...itemA, suffixLimitBonus: -3 } });
    invalid({ itemA: { ...itemA, prefixLimitBonus: -3 } });
    const a = itemA.prefixes[0]!;
    const b = itemB.suffixes[0]!;
    a.isFractured = b.isFractured = true;
    invalid();
    a.isFractured = b.isFractured = false;
    a.isCrafted = b.isCrafted = true;
    invalid();
    a.isCrafted = b.isCrafted = false;
    b.group = a.group;
    invalid();
  });

  it('decreases probability for higher levels, rarer weights and additional selections', () => {
    const input = pair();
    const selected = [input.itemA.prefixes[0]!, input.itemB.suffixes[0]!];
    const probability = (weight: number) => previewRecombine(input, {
      ...ctx, meta: { ...ctx.meta, modWeights: Object.fromEntries(selected.map((a) => [a.modId, weight])) },
    }).successProbability;
    for (const aff of selected) aff.level = 42;
    const mid = probability(1000);
    expect(mid).toBeGreaterThan(0.35);
    expect(mid).toBeLessThan(0.55);
    for (const aff of [...input.itemA.prefixes, ...input.itemB.suffixes]) aff.level = 82;
    const high = probability(1000);
    expect(high).toBeLessThan(mid);
    expect(high).toBeLessThan(0.25);
    expect(probability(100)).toBeLessThan(high);
    expect(probability(100)).toBeGreaterThan(0.15);
    input.selectedAUids.push(input.itemA.prefixes[1]!.uid);
    const three = probability(1000);
    expect(three).toBeLessThan(0.12);
    input.selectedBUids.push(input.itemB.suffixes[1]!.uid);
    expect(probability(1000)).toBeLessThan(three);
    expect(probability(1000)).toBeGreaterThan(0.03);
  });

  it('retains only selected rolls on the chosen base and destroys both inputs at the failure boundary', () => {
    const input = pair();
    input.chosenBase = 'B';
    input.itemB.rarity = 'MAGIC';
    input.itemB.suffixes.length = 1;
    input.itemA.prefixes[0]!.isFractured = true;
    const before = structuredClone(input);
    const preview = previewRecombine(input, ctx);
    expect(preview).toMatchObject({ valid: true, prefixCount: 1, suffixCount: 1, selectedCount: 2 });
    const success = executeRecombine(input, ctx, () => 0);
    expect(success.succeeded).toBe(true);
    expect(success.resultItem).toMatchObject({ baseName: 'Breach Ring', itemLevel: 80, rarity: 'RARE' });
    expect(success.resultItem?.prefixes).toEqual([input.itemA.prefixes[0]]);
    expect(success.resultItem?.suffixes).toEqual([input.itemB.suffixes[0]]);
    expect(success.resultItem?.prefixes[0]?.rolls).not.toBe(input.itemA.prefixes[0]?.rolls);
    const failure = executeRecombine(input, ctx, () => preview.successProbability);
    expect(failure).toMatchObject({ ok: true, succeeded: false, logEn: 'Recombination failed — both items were destroyed!' });
    expect(failure.resultItem).toBeUndefined();
    expect(input).toEqual(before);
  });

  it('round-trips anoints and locked Aldur runes through itemBridge without duplicate Allocates lines', () => {
    const amulet = rare('Crimson Amulet');
    amulet.implicits = ['25% increased Life Regeneration rate', 'Allocates Old Notable'];
    const anointed = apply(amulet, { kind: 'anoint', passiveId: '101', en: 'Pure Power', zh: '纯粹力量', zhTw: '純粹力量' }).nextState;
    const exported = exportCraftingItemToCore(anointed);
    expect(exported.implicits.filter((l) => /^(?:\{enchant\})?Allocates\s+/i.test(l))).toEqual(['{enchant}Allocates Pure Power']);
    const parsedAnoint = parseItemText(formatItemToPobText(exported, 'poe2'), undefined, 'poe2')!;
    expect(parsedAnoint.modLines).toContainEqual(expect.objectContaining({ line: 'Allocates Pure Power', bucket: 'enchant' }));
    const reimported = importCoreItemToCrafting(exported, ctx);
    expect(reimported.anoint).toMatchObject({ passiveId: '101', en: 'Pure Power', zh: '纯粹力量', zhTw: '純粹力量' });
    const { craftState: _discardAmulet, ...plainExported } = exported;
    const plainImported = importCoreItemToCrafting(plainExported, ctx);
    expect(plainImported.anoint?.en).toBe('Pure Power');
    expect(plainImported.implicits.some((l) => /^Allocates\s+/i.test(l))).toBe(false);

    const bow = rare('Warmonger Bow');
    bow.socketCount = 1;
    const withAldur = apply(bow, socket('Passion of Aldur')).nextState;
    const exportedBow = exportCraftingItemToCore(withAldur);
    const { craftState: _discardBow, ...plainExportedBow } = exportedBow;
    const reimportedBow = importCoreItemToCrafting(plainExportedBow, ctx);
    expect(reimportedBow.lockedRunes).toEqual(['Passion of Aldur']);
    expect(validateCraftAction(reimportedBow, remove, [], ctx).reasonCode).toBe('rune_irreversible');
  });

  it('applies matching 40% catalyst scaling once in core explicits and preserves +4 across PoB text round-trip (R3-P1-2)', () => {
    const cases = [
      { modId: 'GlobalMeleeSkillGemLevel3', catId: 'ReaverCatalyst', raw: '+3 to Level of all Melee Skills', promoted: '+4 to Level of all Melee Skills' },
      { modId: 'GlobalSpellGemsLevel3', catId: 'SibilantCatalyst', raw: '+3 to Level of all Spell Skills', promoted: '+4 to Level of all Spell Skills' },
      { modId: 'GlobalMinionSpellSkillGemLevel3', catId: 'NecroticCatalyst', raw: '+3 to Level of all Minion Skills', promoted: '+4 to Level of all Minion Skills' },
    ] as const;

    for (const tc of cases) {
      const amulet = rare('Crimson Amulet');
      amulet.suffixes.push(instantiateRolledMod(ctx.modById.get(tc.modId)!, 'S', () => 0, { tierRank: 1 }));
      amulet.prefixes.push(instantiateRolledMod(ctx.modById.get('EssenceBreach')!, 'P', () => 0, { isCrafted: true, isFractured: true }));
      const catalyzed = apply(amulet, { kind: 'catalyst', id: tc.catId, amount: 40 });
      expect(catalyzed.ok).toBe(true);
      // Workbench raw state keeps unscaled +3 roll
      expect(catalyzed.nextState.suffixes[0]!.enLines).toEqual([tc.raw]);

      // Exported core item applies matching 40% catalyst exactly once -> +4
      const exported = exportCraftingItemToCore(catalyzed.nextState);
      expect(exported.explicits).toContain(tc.promoted);
      expect(exported.explicits).not.toContain(tc.raw);

      // PoB text round-trip must keep +4 (neither drop back to +3 nor double-scale to +5)
      const pobText = formatItemToPobText(exported, 'poe2');
      const parsed = parseItemText(pobText, undefined, 'poe2', { preserveCraftTags: true })!;
      expect(parsed.explicits.some((l) => l.includes(tc.promoted))).toBe(true);
      expect(parsed.explicits.some((l) => l.includes('+5 to Level'))).toBe(false);

      // Re-importing plain parsed item (no craftState) recovers raw +3 on the workbench, and re-export yields +4
      const reimported = importCoreItemToCrafting(parsed, ctx);
      const skillAffix = reimported.suffixes.find((a) => a.modId === tc.modId);
      expect(skillAffix?.enLines).toEqual([tc.raw]);
      expect(reimported.catalystId).toBe(tc.catId);
      expect(reimported.catalystQuality).toBe(40);
      expect(exportCraftingItemToCore(reimported).explicits).toContain(tc.promoted);

      // Non-matching 40% FleshCatalyst must leave the +3 skill line unscaled at +3
      const wrongCat = apply(amulet, { kind: 'catalyst', id: 'FleshCatalyst', amount: 40 });
      expect(wrongCat.ok).toBe(true);
      expect(exportCraftingItemToCore(wrongCat.nextState).explicits).toContain(tc.raw);
    }
  });

  it('round-trips decimal rolls, scaled literals, Breach Essence, base-eligible casts and rejects Refined Reaver on jewellery (R4)', () => {
    // 1. 40% Flesh LifeRegeneration2: 2.1 -> 2.9 -> raw 2.1 -> 2.9 AND integer 3 -> 4 -> raw 3 -> 4 (no drift)
    const regenAmulet = rare('Crimson Amulet');
    regenAmulet.prefixes.push(instantiateRolledMod(ctx.modById.get('EssenceBreach')!, 'P', () => 0, { isCrafted: true, isFractured: true }));
    regenAmulet.suffixes.push(instantiateRolledMod(ctx.modById.get('LifeRegeneration2')!, 'S', () => 0, { explicitRolls: [2.1] }));
    const regenCat = apply(regenAmulet, { kind: 'catalyst', id: 'FleshCatalyst', amount: 40 }).nextState;
    const regenExp1 = exportCraftingItemToCore(regenCat);
    expect(regenExp1.explicits).toContain('2.9 Life Regeneration per second');
    const regenParsed = parseItemText(formatItemToPobText(regenExp1, 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const regenImp = importCoreItemToCrafting(regenParsed, ctx);
    expect(regenImp.suffixes[0]).toMatchObject({ modId: 'LifeRegeneration2', rolls: [2.1] });
    expect(exportCraftingItemToCore(regenImp).explicits).toContain('2.9 Life Regeneration per second');

    const regenIntAmulet = rare('Crimson Amulet');
    regenIntAmulet.prefixes.push(instantiateRolledMod(ctx.modById.get('EssenceBreach')!, 'P', () => 0, { isCrafted: true, isFractured: true }));
    regenIntAmulet.suffixes.push(instantiateRolledMod(ctx.modById.get('LifeRegeneration2')!, 'S', () => 0, { explicitRolls: [3] }));
    const regenIntCat = apply(regenIntAmulet, { kind: 'catalyst', id: 'FleshCatalyst', amount: 40 }).nextState;
    const regenIntExp = exportCraftingItemToCore(regenIntCat);
    expect(regenIntExp.explicits).toContain('4 Life Regeneration per second');
    const regenIntParsed = parseItemText(formatItemToPobText(regenIntExp, 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const regenIntImp = importCoreItemToCrafting(regenIntParsed, ctx);
    expect(regenIntImp.suffixes[0]).toMatchObject({ modId: 'LifeRegeneration2', rolls: [3] });
    expect(exportCraftingItemToCore(regenIntImp).explicits).toContain('4 Life Regeneration per second');

    // 2. 40% Xoph AddedFireDamage1 on Gold Ring: 1-3 -> 1-4 -> raw 1-3 -> 1-4 (scaled literal preserved)
    const fireRing = rare('Gold Ring');
    fireRing.prefixes.push(instantiateRolledMod(ctx.modById.get('EssenceBreach')!, 'P', () => 0, { isCrafted: true, isFractured: true }));
    fireRing.prefixes.push(instantiateRolledMod(ctx.modById.get('AddedFireDamage1')!, 'P', () => 0, { explicitRolls: [1] }));
    const fireCat = apply(fireRing, { kind: 'catalyst', id: 'XophsCatalyst', amount: 40 }).nextState;
    const fireExp1 = exportCraftingItemToCore(fireCat);
    expect(fireExp1.explicits).toContain('Adds 1 to 4 Fire damage to Attacks');
    const fireParsed = parseItemText(formatItemToPobText(fireExp1, 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const fireImp = importCoreItemToCrafting(fireParsed, ctx);
    expect(fireImp.prefixes.find((a) => a.modId === 'AddedFireDamage1')?.rolls).toEqual([1]);
    expect(exportCraftingItemToCore(fireImp).explicits).toContain('Adds 1 to 4 Fire damage to Attacks');

    // 3. Plain import of completed fractured +3 Melee + Breach + 40% Reaver preserves EssenceBreach and stays complete (0 Ex)
    const meleeAmulet = rare('Crimson Amulet');
    meleeAmulet.suffixes.push(instantiateRolledMod(ctx.modById.get('GlobalMeleeSkillGemLevel3')!, 'S', () => 0, { isFractured: true, tierRank: 1 }));
    meleeAmulet.prefixes.push(instantiateRolledMod(ctx.modById.get('EssenceBreach')!, 'P', () => 0, { isCrafted: true, isFractured: true }));
    const meleeDone = apply(meleeAmulet, { kind: 'catalyst', id: 'ReaverCatalyst', amount: 40 }).nextState;
    const meleeParsed = parseItemText(formatItemToPobText(exportCraftingItemToCore(meleeDone), 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const meleeImp = importCoreItemToCrafting(meleeParsed, ctx);
    expect(meleeImp.prefixes.some((a) => a.modId === 'EssenceBreach' && a.group === 'LocalMaximumQuality' && a.isFractured && a.isCrafted)).toBe(true);
    const meleeGoal = {
      baseName: 'Crimson Amulet',
      itemLevel: 82,
      targets: [{ side: 'S' as const, group: 'GlobalIncreaseMeleeSkillGemLevel', maxTierRank: 1 }],
      promoteSkillPlusOneViaBreach: true,
      startingItem: meleeImp,
    };
    const meleeCur = solveCraftingRoutes(meleeGoal, ctx).routes.find((r) => r.strategyId === 'current_item_start')!;
    expect(meleeCur.expectedCostEx).toBe(0);
    expect(adviseLiveNextStep(meleeImp, meleeCur, meleeGoal, ctx).goalCompleted).toBe(true);

    // 4. Reject Refined Reaver (jewel-only catalyst) on Ring/Amulet AND any catalyst on non-jewellery/non-jewel bases (R4/R5)
    const fakeAmu = rare('Crimson Amulet');
    fakeAmu.catalystId = 'CurrencyJewelQualityAttack';
    fakeAmu.catalystTag = 'attack';
    fakeAmu.catalystQuality = 40;
    fakeAmu.suffixes.push(instantiateRolledMod(ctx.modById.get('GlobalMeleeSkillGemLevel3')!, 'S', () => 0));
    expect(getMatchingCatalystQuality(fakeAmu, ['attack'], ctx)).toBe(0);
    const fakeExported = exportCraftingItemToCore(fakeAmu);
    expect(fakeExported.catalyst).toBeUndefined();
    expect(fakeExported.catalystQuality).toBeUndefined();
    expect(fakeExported.explicits).toContain('+3 to Level of all Melee Skills');
    const fakeReparsed = parseItemText(formatItemToPobText(fakeExported, 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const fakeReimp = importCoreItemToCrafting(fakeReparsed, ctx);
    expect(fakeReimp.catalystId).toBeUndefined();
    expect(exportCraftingItemToCore(fakeReimp).explicits).toContain('+3 to Level of all Melee Skills');

    const refinedParsed = parseItemText(
      'Rarity: RARE\nTest Amulet\nCrimson Amulet\nCatalyst: Refined Reaver\nCatalystQuality: 40\nItemLevel: 82\nImplicits: 0\n+3 to Level of all Melee Skills',
      undefined,
      'poe2',
      { preserveCraftTags: true },
    )!;
    expect(refinedParsed.catalyst).toBe('Refined Reaver');
    expect(refinedParsed.catalystQuality).toBe(40);
    const refinedImp = importCoreItemToCrafting(refinedParsed, ctx);
    expect(refinedImp.catalystId).toBeUndefined();
    expect(refinedImp.catalystQuality).toBe(0);

    const wandCatParsed = parseItemText(
      'Rarity: RARE\nTest Wand\nAttuned Wand\nCatalyst: Sibilant\nCatalystQuality: 20\nItemLevel: 82\nImplicits: 0\n+3 to Level of all Spell Skills',
      undefined,
      'poe2',
      { preserveCraftTags: true },
    )!;
    expect(wandCatParsed.catalyst).toBe('Sibilant');
    expect(wandCatParsed.catalystQuality).toBe(20);
    const wandCatImp = importCoreItemToCrafting(wandCatParsed, ctx);
    expect(wandCatImp.catalystId).toBeUndefined();
    expect(wandCatImp.catalystQuality).toBe(0);

    // Partial catalyst substrings (e.g. "aver") must NEVER match ReaverCatalyst (R6-P2-3)
    const partialCatParsed = parseItemText(
      'Rarity: RARE\nTest Amulet\nCrimson Amulet\nCatalyst: aver\nCatalystQuality: 40\nItemLevel: 82\nImplicits: 0\n+3 to Level of all Melee Skills',
      undefined,
      'poe2',
      { preserveCraftTags: true },
    )!;
    expect(partialCatParsed.catalyst).toBe('aver');
    const partialCatImp = importCoreItemToCrafting(partialCatParsed, ctx);
    expect(partialCatImp.catalystId).toBeUndefined();
    expect(partialCatImp.catalystQuality).toBe(0);
    expect(exportCraftingItemToCore(partialCatImp).explicits).toContain('+3 to Level of all Melee Skills');

    // 7. Jewel Refined catalysts round-trip cleanly via canonical PoB stems and simplified zhTw aliases (R7-P2-1)
    const ruby = rare('Ruby');
    ruby.prefixes.push(instantiateRolledMod(ctx.modById.get('JewelAttackDamage')!, 'P', () => 0, { explicitRolls: [10] }));
    const rubyCat = apply(ruby, { kind: 'catalyst', id: 'CurrencyJewelQualityAttack', amount: 20 }).nextState;
    const rubyExp1 = exportCraftingItemToCore(rubyCat);
    expect(rubyExp1.explicits).toContain('12% increased Attack Damage');
    const rubyParsed = parseItemText(formatItemToPobText(rubyExp1, 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const rubyImp = importCoreItemToCrafting(rubyParsed, ctx);
    expect(rubyImp.catalystId).toBe('CurrencyJewelQualityAttack');
    expect(rubyImp.catalystQuality).toBe(20);
    expect(rubyImp.prefixes[0]).toMatchObject({ modId: 'JewelAttackDamage', rolls: [10] });
    expect(exportCraftingItemToCore(rubyImp).explicits).toContain('12% increased Attack Damage');

    const rubyZhParsed = parseItemText(
      'Rarity: RARE\nTest Ruby\nRuby\nCatalyst: 精制掠夺催化剂\nCatalystQuality: 20\nItemLevel: 82\nImplicits: 0\n12% increased Attack Damage',
      undefined,
      'poe2',
      { preserveCraftTags: true },
    )!;
    const rubyZhImp = importCoreItemToCrafting(rubyZhParsed, ctx);
    expect(rubyZhImp.catalystId).toBe('CurrencyJewelQualityAttack');
    expect(rubyZhImp.catalystQuality).toBe(20);
    expect(rubyZhImp.prefixes[0]).toMatchObject({ modId: 'JewelAttackDamage', rolls: [10] });

    // 5. Base eligibility: 10% CastSpeedJewellery1 with 20% Sibilant must never match glove-only AlloyCastSpeedGloves1
    const castAmu = rare('Crimson Amulet');
    castAmu.suffixes.push(instantiateRolledMod(ctx.modById.get('CastSpeedJewellery1')!, 'S', () => 0, { explicitRolls: [9] }));
    const castCat = apply(castAmu, { kind: 'catalyst', id: 'SibilantCatalyst', amount: 20 }).nextState;
    const castParsed = parseItemText(formatItemToPobText(exportCraftingItemToCore(castCat), 'poe2'), undefined, 'poe2', { preserveCraftTags: true })!;
    const castImp = importCoreItemToCrafting(castParsed, ctx);
    expect(castImp.suffixes[0]).toMatchObject({ modId: 'CastSpeedJewellery1', rolls: [9] });

    // 6. Out-of-range huge decimal values must stay O(1) bounded during catalyst inversion (R5-P1)
    const hugeParsed = parseItemText(
      'Rarity: RARE\nTest Amulet\nCrimson Amulet\nCatalyst: Flesh\nCatalystQuality: 40\nItemLevel: 82\nImplicits: 0\n9999999 Life Regeneration per second',
      undefined,
      'poe2',
      { preserveCraftTags: true },
    )!;
    const t0 = performance.now();
    importCoreItemToCrafting(hugeParsed, ctx);
    expect(performance.now() - t0).toBeLessThan(25);
  });
});
