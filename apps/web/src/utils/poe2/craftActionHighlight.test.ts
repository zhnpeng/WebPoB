import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CompactEssenceEntry, CompactItemModEntry, CraftMetaPayload } from '@webpob/data';
import { createBlankCraftingItem, type CraftDataContext, type CraftedAffixInstance, type CraftingItemState } from '@webpob/craft';
import { computeHoveredAffixHighlights, computePinnedTargetHitOdds, type PinnedModTarget } from './craftActionHighlight';

const meta: CraftMetaPayload = JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-craft-meta.json', import.meta.url), 'utf8'));
function mod(g: string, t: 'P' | 'S' = 'P', lv = 70): CompactItemModEntry {
  return { g, t, id: g + lv, lv, p: 'item', s: ['Test'], w: { default: 1 } };
}
const pool = [{ ...mod('A'), tags: ['life'] }, mod('B'), mod('C'), mod('D'), mod('FireResistance', 'S')];
function context(mods = pool): CraftDataContext {
  const essences: CompactEssenceEntry[] = (['perfect', 'corrupted', 'lesser'] as const).map(tier =>
    ({ tier, id: tier, en: tier, type: 'Life', lv: 1, mods: { Ring: 'A70' } }));
  return {
    mods, bases: {}, modById: new Map(mods.map(m => [m.id, m])), essences, essenceById: new Map(essences.map(e => [e.id, e])),
    meta: { ...meta, familyWeights: {}, modWeights: {}, defaultNormalWeight: 1000 },
  };
}
const ctx = context();
function affix(group: string, side: 'P' | 'S', level = 1): CraftedAffixInstance {
  return { uid: group, modId: group, group, side, level, pool: 'item', rolls: [], enLines: [], zhLines: [], zhTwLines: [] };
}
function item(overrides: Partial<CraftingItemState> = {}): CraftingItemState {
  return { ...createBlankCraftingItem('Test', ctx, { rarity: 'RARE' }), itemClass: 'Ring', ...overrides };
}
const currency = (id: string) => ({ kind: 'currency' as const, id });
const pin = (group: string, side: 'P' | 'S' = 'P'): PinnedModTarget => ({ side, group });
const bone = { kind: 'bone', id: 'PreservedCollarbone' } as const;
const exalt = currency('ExaltedOrb');
const sin = 'OmenofSinistralExaltation';
const greater = 'OmenofGreaterExaltation';
const necro = 'OmenofSinistralNecromancy';
const echo = 'OmenofAbyssalEchoes';

describe('Affix hover', () => {
  const state = item({
    prefixes: [affix('A', 'P', 7), affix('B', 'P', 7), { ...affix('C', 'P'), isFractured: true }],
    suffixes: [{ ...affix('ColdResistance', 'S'), isDesecrated: true }, affix('Y', 'S', 70)],
  });
  it.each(['ChaosOrb', 'GreaterChaosOrb', 'PerfectChaosOrb'])('uses side before level, preserving all ties on %s', id => {
    const action = currency(id);
    const labels = computeHoveredAffixHighlights(state, action, ['OmenofSinistralErasure', 'OmenofWhittling'], ctx);
    expect(labels.A).toMatchObject({ kind: 'target_remove', labelEn: 'Whittling target', labelZh: '消减目标', labelZhTw: '消減目標' });
    expect(labels.B).toEqual(labels.A);
    expect([labels.C, labels.ColdResistance, labels.Y].map(l => l?.kind)).toEqual(['protected', 'protected', 'protected']);
    const any = computeHoveredAffixHighlights(state, action, [], ctx);
    expect(any.A?.kind).toBe('maybe_remove');
    expect(any.C?.kind).toBe('protected');
    expect(computeHoveredAffixHighlights(state, action, ['OmenofDextralErasure'], ctx).A?.kind).toBe('protected');
  });

  it('protects fractured and opposite affixes and targets only desecrated modifiers with Light', () => {
    const action = currency('OrbofAnnulment');
    const light = computeHoveredAffixHighlights(state, action, ['OmenofLight'], ctx);
    expect(light.ColdResistance?.kind).toBe('target_remove');
    expect(light.Y?.kind).toBe('protected');
    expect(computeHoveredAffixHighlights(state, action, ['OmenofDextralAnnulment'], ctx).A?.kind).toBe('protected');
    // Already fractured or desecrated items cannot use Fracturing Orb.
    expect(computeHoveredAffixHighlights(state, currency('FracturingOrb'), [], ctx)).toEqual({});
    const alreadyFractured = item({
      prefixes: [affix('A', 'P', 7), affix('B', 'P', 7), { ...affix('C', 'P'), isFractured: true }],
      suffixes: [affix('Y', 'S', 70)],
    });
    expect(computeHoveredAffixHighlights(alreadyFractured, currency('FracturingOrb'), [], ctx)).toEqual({});
    const tooFew = item({ prefixes: [affix('A', 'P', 7), affix('B', 'P', 7)], suffixes: [affix('Y', 'S', 70)] });
    expect(computeHoveredAffixHighlights(tooFew, currency('FracturingOrb'), [], ctx)).toEqual({});
    const cleanFourMod = item({
      prefixes: [affix('A', 'P', 7), affix('B', 'P', 7), affix('C', 'P', 10)],
      suffixes: [affix('Y', 'S', 70)],
    });
    const fracture = computeHoveredAffixHighlights(cleanFourMod, currency('FracturingOrb'), [], ctx);
    expect(Object.keys(fracture)).toEqual(['A', 'B', 'C', 'Y']);
    expect(fracture.A).toMatchObject({ kind: 'fracture_candidate', labelZh: '1/4 分裂候选' });
  });

  it('respects collision, side and fracture exclusions for essence and alloy replacements', () => {
    const data = context([...pool, { ...mod('A'), p: 'alloy', id: 'alloy' }]);
    for (const action of [{ kind: 'essence', id: 'perfect' }, { kind: 'essence', id: 'corrupted' },
      { kind: 'alloy', modId: 'alloy' }] as const) {
      const labels = computeHoveredAffixHighlights(state, action, ['OmenofSinistralCrystallisation'], data);
      expect(labels.A?.kind).toBe('maybe_remove');
      expect(labels.B?.kind).toBe('protected');
      expect(labels.C?.kind).toBe('protected');
      expect(computeHoveredAffixHighlights(state, action, ['OmenofDextralCrystallisation'], data).A?.kind).toBe('protected');
    }
  });

  it('selects convertible elemental resistance and delegates mark eligibility to the crafting engine', () => {
    const flux = { kind: 'flux', id: 'BlazingFlux' } as const;
    expect(Object.keys(computeHoveredAffixHighlights(state, flux, [], ctx))).toEqual(['ColdResistance']);
    const conflict = { ...state, suffixes: [...state.suffixes, affix('FireResistance', 'S')] };
    expect(computeHoveredAffixHighlights(conflict, flux, [], ctx)).toEqual({});
    const mark = { kind: 'mark', id: 'ConquerorsReforgeJewelleryLow' } as const;
    expect(computeHoveredAffixHighlights(state, mark, [], ctx)).toEqual({});
    expect(computeHoveredAffixHighlights(item({ prefixes: [affix('A', 'P')] }), mark, [], ctx).A?.kind).toBe('mark_eligible');
  });
});

describe('Next-step odds', () => {
  it('accounts for tier filters, exact modId pins, absolute ranks and duplicate targets without double counting', () => {
    const data = context([...pool, mod('A', 'P', 3)]);
    const targets = [{ ...pin('A'), maxTierRank: 1 }, pin('A'), pin('B')];
    const result = computePinnedTargetHitOdds(item(), exalt, [], targets, data);
    expect(result.perTarget.map(t => t.hitProbability)).toEqual([1 / 6, 2 / 6, 1 / 6]);
    expect(result).toMatchObject({ hitProbability: 0.5, avgAttempts: 2, draws: 1 });
    expect(computePinnedTargetHitOdds(item(), currency('PerfectExaltedOrb'), [], [pin('A')], data).hitProbability).toBe(0.2);
    // Exact T2 modId pin matches ONLY A3 (1/6), not T1+T2 (2/6), matching CraftAutoRollBar.
    const exactT2 = computePinnedTargetHitOdds(item(), exalt, [], [{ side: 'P', group: 'A', modId: 'A3', maxTierRank: 2 }], data);
    expect(exactT2.hitProbability).toBeCloseTo(1 / 6, 12);
    const hasT1 = item({ prefixes: [{ ...affix('A', 'P', 70), modId: 'A70', tierRank: 1 }] });
    expect(computePinnedTargetHitOdds(hasT1, exalt, [], [{ side: 'P', group: 'A', modId: 'A3', maxTierRank: 2 }], data).alreadyPresent).toBe(false);
    const hasT2 = item({ prefixes: [{ ...affix('A', 'P', 3), modId: 'A3', tierRank: 2 }] });
    expect(computePinnedTargetHitOdds(hasT2, exalt, [], [{ side: 'P', group: 'A', modId: 'A3', maxTierRank: 2 }], data).alreadyPresent).toBe(true);
  });

  it('combines catalytic weighting, direction, family exclusion and greater exaltation', () => {
    const state = item({ catalystId: 'FleshCatalyst', catalystQuality: 10 });
    const odds = computePinnedTargetHitOdds(state, exalt, [sin, greater, 'OmenofCatalysingExaltation'], [pin('A'), pin('B')], ctx);
    expect(odds.draws).toBe(2);
    expect(odds.perTarget[0]?.hitProbability).toBeCloseTo(2 / 5 + 3 / 5 * 2 / 4);
    expect(odds.hitProbability).toBeCloseTo(1 - 2 / 5 * 1 / 4);
    const blocked = computePinnedTargetHitOdds(item({ prefixes: [affix('A', 'P')] }), exalt, [sin], [pin('A')], ctx);
    expect(blocked).toMatchObject({ blocked: true, alreadyPresent: true, avgAttempts: null, hitProbability: 0 });
    expect(computePinnedTargetHitOdds(state, exalt, [sin, 'OmenofDextralExaltation'], [pin('A')], ctx).draws).toBe(0);
  });

  it('recomputes tag restrictions and open slots between slams', () => {
    const data = context([{ ...mod('A'), at: ['deny'] }, { ...mod('B'), wk: [['deny', 0], ['default', 1]] }, mod('C')]);
    expect(computePinnedTargetHitOdds(item(), exalt, [greater], [pin('B')], data).hitProbability).toBeCloseTo(1 / 3 + 1 / 6);
    const state = item({ prefixes: [affix('x', 'P'), affix('y', 'P')] });
    expect(computePinnedTargetHitOdds(state, exalt, [greater], [pin('FireResistance', 'S')], ctx).hitProbability).toBe(1);
  });

  it('handles large jewel pools without counting a rolled family twice', () => {
    const mods = Array.from({ length: 120 }, (_, i) =>
      ({ ...mod('J' + i, i < 60 ? 'P' : 'S'), p: 'jewel' as const }));
    const result = computePinnedTargetHitOdds(item({ itemClass: 'Jewel', rarity: 'NORMAL' }),
      currency('OrbofAlchemy'), [], [pin('J0'), pin('J60', 'S')], context(mods));
    // Four draws must fill exactly two prefix and two suffix slots.
    expect(result.perTarget[0]?.hitProbability).toBeCloseTo(2 / 60, 12);
    expect(result.hitProbability).toBeCloseTo(1 - (58 / 60) ** 2, 12);
  });

  it('applies magic and rare capacities, coronation direction and four alchemy draws after clearing magic affixes', () => {
    const normal = item({ rarity: 'NORMAL' });
    const magic = item({ rarity: 'MAGIC', prefixes: [affix('A', 'P')] });
    const fire = [pin('FireResistance', 'S')];
    expect(computePinnedTargetHitOdds(normal, currency('GreaterOrbofTransmutation'), [], fire, ctx).hitProbability).toBe(0.2);
    expect(computePinnedTargetHitOdds(magic, currency('OrbofAugmentation'), [], fire, ctx).hitProbability).toBe(1);
    expect(computePinnedTargetHitOdds(magic, currency('RegalOrb'), ['OmenofDextralCoronation'], fire, ctx).hitProbability).toBe(1);
    const odds = computePinnedTargetHitOdds(magic, currency('OrbofAlchemy'), ['OmenofSinistralAlchemy'], [pin('A')], ctx);
    expect(odds.draws).toBe(4);
    expect(odds.hitProbability).toBeCloseTo(0.75, 12);
  });

  it('averages the actual chaos removal branches and handles deterministic essence upgrades', () => {
    const state = item({ prefixes: [affix('A', 'P'), affix('B', 'P', 50)] });
    const action = currency('ChaosOrb');
    expect(computePinnedTargetHitOdds(state, action, [], [pin('A')], ctx).hitProbability).toBe(1 / 8);
    expect(computePinnedTargetHitOdds(state, action, ['OmenofWhittling'], [pin('A')], ctx).hitProbability).toBe(1 / 4);
    expect(computePinnedTargetHitOdds(state, { kind: 'essence', id: 'perfect' }, [], [pin('A')], ctx).hitProbability).toBe(1);
    expect(computePinnedTargetHitOdds(item({ rarity: 'MAGIC' }), { kind: 'essence', id: 'lesser' }, [], [pin('A')], ctx).avgAttempts).toBe(1);
  });

  it('keeps the selected side for all three choices and a fresh Echoes trio', () => {
    const first = computePinnedTargetHitOdds(item(), bone, [necro], [pin('A')], ctx);
    expect(first.draws).toBe(3);
    expect(first.hitProbability).toBeCloseTo(0.75, 12);
    const odds = computePinnedTargetHitOdds(item(), bone, [echo], [pin('A')], ctx);
    expect(odds.draws).toBe(6);
    expect(odds.hitProbability).toBeCloseTo(4 / 5 * (1 - 0.25 ** 2));
    expect(computePinnedTargetHitOdds(item(), bone, ['OmenofDextralNecromancy'], [pin('A')], ctx).blocked).toBe(true);
    const pending = item({ pendingDesecration: { side: 'P', minLevel: 0, boneId: bone.id, rerollsRemaining: 0 } });
    expect(computePinnedTargetHitOdds(pending, { kind: 'reveal' }, [echo], [pin('A')], ctx).hitProbability).toBeCloseTo(1 - 0.25 ** 2);
  });

  it.each([['Liege', 'amanamu_mod'], ['Sovereign', 'ulaman_mod'], ['Blackblooded', 'kurgal_mod']])(
    'restricts %s reveals to its own boss pool', (name, tag) => {
      const data = context([...pool, { ...mod('Boss'), p: 'desecrated', tags: [tag] }]);
      const result = computePinnedTargetHitOdds(item(), bone, ['Omenofthe' + name], [pin('Boss'), pin('A')], data);
      expect(result.perTarget.map(t => t.hitProbability)).toEqual([1, 0]);
    });
});
