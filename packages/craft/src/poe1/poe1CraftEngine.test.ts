import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  registerBaseItems, registerCraftMeta, registerItemMods,
  type CompactBaseItemsPayload, type CompactItemModsPayload, type CraftMetaPayload,
} from '@webpob/data';
import { createSeededRng } from '../types.js';
import {
  applyPoe1CraftAction, buildPoe1CraftDataContext, computePoe1PoolProbabilities,
  createBlankPoe1CraftingItem, exportPoe1CraftingItemToCore, importCoreItemToPoe1Crafting,
  listPoe1BenchCrafts, validatePoe1CraftAction,
} from './engine.js';
import type {
  Poe1CraftActionPayload as Action, Poe1CraftingItemState as State, Poe1CurrencyId,
  Poe1InfluenceType, Poe1PoolQueryOptions,
} from './types.js';

function read<T>(name: string): T {
  return JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe1-' + name + '.json', import.meta.url), 'utf8'));
}
const bases = read<CompactBaseItemsPayload>('bases');
const data = read<CompactItemModsPayload>('item-mods');
registerBaseItems(bases);
registerItemMods(data);
registerCraftMeta(read<CraftMetaPayload>('craft-meta'));
const ctx = buildPoe1CraftDataContext()!;
const blank = (name = 'Coral Ring', rarity: State['rarity'] = 'RARE') =>
  createBlankPoe1CraftingItem(name, ctx, { rarity });
const all = (s: State) => [...s.prefixes, ...s.suffixes];
const execute = (s: State, action: Action, rng = createSeededRng(1)) => {
  const result = applyPoe1CraftAction(s, action, ctx, rng);
  expect(result.ok, JSON.stringify(action) + ' ' + result.validation.reasonEn).toBe(true);
  return result.nextState;
};
const orb = (s: State, id: Poe1CurrencyId, rng = createSeededRng(1)) => execute(s, { kind: 'currency', id }, rng);
const sandbox = (s: State, modId: string) =>
  execute(s, { kind: 'sandbox_add_mod', modId, side: ctx.modById.get(modId)!.t as 'P' | 'S' });
function bench(s: State, line: string) {
  const m = listPoe1BenchCrafts(s, ctx).find(m => m.s.includes(line));
  expect(m, line).toBeDefined();
  return execute(s, { kind: 'bench_craft', modId: m!.id });
}
function tiers(s: State, opts?: Poe1PoolQueryOptions) {
  const report = computePoe1PoolProbabilities(s, ctx, opts);
  return [...report.prefixGroups, ...report.suffixGroups].flatMap(g => g.tiers);
}
function locked() {
  return bench(sandbox(sandbox(blank(), 'IncreasedLife1'), 'Strength1'), 'Prefixes Cannot Be Changed');
}
function eldritch(s: State, kindType: 'exarch' | 'eater', tier: 1 | 2 | 3 | 4) {
  return execute(s, { kind: 'eldritch_implicit', tier, kindType }, () => 0);
}

describe('PoE 1 catalog and weighted rolls', () => {
  it('loads every base, the full essence map and every shared pool membership', () => {
    expect(Object.keys(ctx.bases)).toHaveLength(bases.count);
    expect(ctx.bases['Vaal Regalia']).toMatchObject({ subType: 'Energy Shield', socketLimit: 6, req: { level: 68 } });
    expect(ctx.bases['Coral Ring']!.tags).toContain('inf_ring');
    expect(ctx.modById.size).toBe(data.mods.length);
    expect(ctx.essences).toHaveLength(105);
    expect(new Set(ctx.essences.map(e => e.lv)).size).toBe(8);
    expect(ctx.essences.every(e => e.zh && e.zhTw && Object.values(e.mods).every(id => ctx.modById.has(id)))).toBe(true);
    expect(ctx.meta.currencies).toHaveLength(18);
    expect(ctx.meta.modWeights).toEqual({});
    expect(data.counts).toMatchObject({ total: data.mods.length, essences: data.essences.length });
    for (const [pool, count] of Object.entries(data.counts)) {
      if (pool === 'total' || pool === 'essences') continue;
      expect(data.mods.filter(m => (m.pools ?? [m.p]).some(p => p === pool))).toHaveLength(count);
    }
  });

  it('keeps numeric ranges aligned in all translations', () => {
    const ranges = (s: string) => (s.match(/\(-?[\d.]+--?[\d.]+\)/g) ?? []).join();
    const bad = data.mods.filter(m => m.s.some((line, i) => [m.sz?.[i], m.stw?.[i]]
      .some(text => !text || !/[\u3400-\u9fff]/.test(text) || ranges(text) !== ranges(line) || /\[[^\]]+\]/.test(text))));
    expect(bad.map(m => m.id).slice(0, 5)).toEqual([]);
  });

  it('uses 1000:400 GGG weights, ordered exclusions, normalized groups and level cutoffs', () => {
    const ring = blank();
    const report = computePoe1PoolProbabilities(ring, ctx);
    const groups = [...report.prefixGroups, ...report.suffixGroups];
    expect(groups.reduce((p, g) => p + g.motherProbability, 0)).toBeCloseTo(1);
    expect(report.prefixProbability + report.suffixProbability).toBeCloseTo(1);
    const t = tiers(ring);
    const str = t.find(t => t.mod.id === 'Strength1')!;
    const attributes = t.find(t => t.mod.id === 'AllAttributes1')!;
    expect(str).toMatchObject({ baseWeight: 1000, effectiveWeight: 1000, confidence: 'ggg_exact' });
    expect(attributes.baseWeight).toBe(400);
    expect(str.probability / attributes.probability).toBeCloseTo(2.5);
    expect(ctx.modById.get('IncreasedLife8')!.w.default).toBe(1000);
    expect(t.some(t => t.mod.id === 'IncreasedLife8')).toBe(false);
    expect(tiers({ ...ring, itemLevel: 1 }).every(t => t.mod.lv <= 1)).toBe(true);
    const occupied = sandbox(ring, 'Strength1');
    expect(tiers(occupied).some(t => t.mod.g === 'Strength')).toBe(false);
    expect(tiers({ ...occupied, rarity: 'MAGIC' }).every(t => t.side === 'P')).toBe(true);
  });

  it.each(['shaper', 'elder', 'crusader', 'warlord', 'hunter', 'redeemer'] as Poe1InfluenceType[])('activates only %s spawn tags', inf => {
    const suffix = { shaper: 'shaper', elder: 'elder', crusader: 'crusader', warlord: 'adjudicator', hunter: 'basilisk', redeemer: 'eyrie' }[inf];
    const s = execute(blank(), { kind: 'set_influences', influences: [inf] });
    const influenced = tiers(s, { pool: 'influence' });
    expect(influenced.length).toBeGreaterThan(0);
    expect(influenced.every(t => t.mod.w['ring_' + suffix] === t.baseWeight)).toBe(true);
    expect(tiers(s).some(t => t.mod.p === 'influence')).toBe(true);
    expect(tiers(blank(), { pool: 'influence' })).toHaveLength(0);
  });

  it('rejects repeated influences and a third influence, and supports dual influence', () => {
    const s = execute(blank(), { kind: 'set_influences', influences: ['shaper', 'elder'] });
    expect(s.influences).toHaveLength(2);
    for (const influences of [['shaper', 'shaper'], ['hunter', 'elder', 'redeemer']] as Poe1InfluenceType[][]) {
      expect(validatePoe1CraftAction(s, { kind: 'set_influences', influences }, ctx).valid).toBe(false);
    }
  });

  it('routes jewel, flask and tincture rolls separately and caps rare jewels at four', () => {
    for (const name of ['Cobalt Jewel', 'Searching Eye Jewel', 'Large Cluster Jewel', 'Granite Flask']) {
      expect(tiers(blank(name)).length, name).toBeGreaterThan(0);
      expect(tiers(blank(name)).some(t => t.mod.p === 'item')).toBe(false);
    }
    const tincture = Object.keys(ctx.bases).find(n => ctx.bases[n]?.itemType === 'Tincture')!;
    expect(tiers(blank(tincture)).some(t => t.mod.p === 'tincture')).toBe(true);
    const jewel = orb(blank('Cobalt Jewel', 'NORMAL'), 'alchemy');
    expect(jewel.prefixes).toHaveLength(2);
    expect(jewel.suffixes).toHaveLength(2);
    expect(tiers(jewel)).toHaveLength(0);
  });
});

describe('PoE 1 currency and bench', () => {
  it('transmutes, augments, alters, regals, exalts, annuls and scours immutably', () => {
    const start = blank('Coral Ring', 'NORMAL');
    const magic = orb(start, 'transmute', () => 0);
    expect(all(start)).toHaveLength(0);
    expect(magic.rarity).toBe('MAGIC');
    expect(all(magic)).toHaveLength(1);
    const augmented = orb(magic, 'augment');
    expect(augmented.prefixes).toHaveLength(1);
    expect(augmented.suffixes).toHaveLength(1);
    const rerolled = orb(augmented, 'alteration', () => 0.9);
    const rare = orb(rerolled, 'regal');
    expect(rare.rarity).toBe('RARE');
    expect(all(rare)).toHaveLength(3);
    expect(all(orb(orb(rare, 'exalt'), 'annul'))).toHaveLength(3);
    expect(orb(rare, 'scour').rarity).toBe('NORMAL');
    expect(applyPoe1CraftAction(augmented, { kind: 'currency', id: 'augment' }, ctx))
      .toMatchObject({ ok: false, nextState: augmented, consumedMaterials: {} });
  });

  it('rerolls explicit and base implicit ranges without changing tiers', () => {
    const ring = sandbox(blank(), 'IncreasedLife1');
    const result = orb(orb(ring, 'divine', () => 0), 'blessed', () => 0.999);
    expect(result.prefixes[0]).toMatchObject({ modId: 'IncreasedLife1', rolls: [10], enLines: ['+10 to maximum Life'] });
    expect(result.implicits).toEqual(['+30 to maximum Life']);
  });

  it('preserves a fracture through alteration, chaos, scouring and fossil rolling', () => {
    const rare = orb(blank('Coral Ring', 'NORMAL'), 'alchemy', () => 0);
    expect(all(rare)).toHaveLength(4);
    const s = orb(rare, 'fracture', () => 0);
    const a = all(s).find(a => a.isFractured)!;
    expect(all(orb(s, 'chaos'))).toContainEqual(a);
    const magic = orb(s, 'scour');
    expect(magic.rarity).toBe('MAGIC');
    expect(all(orb(magic, 'alteration'))).toContainEqual(a);
    expect(all(execute(s, { kind: 'fossil', fossilIds: ['Pristine'] }))).toContainEqual(a);
    expect(validatePoe1CraftAction(s, { kind: 'currency', id: 'fracture' }, ctx).valid).toBe(false);
    expect(validatePoe1CraftAction(s, { kind: 'set_influences', influences: ['hunter'] }, ctx).valid).toBe(false);
  });

  it('protects prefixes on scour, chaos, annul, divine, Harvest and Veiled Orb', () => {
    const s = locked();
    const prefix = s.prefixes[0]!;
    const scoured = orb(s, 'scour');
    expect(all(scoured)).toEqual([prefix]);
    expect(scoured.rarity).toBe('MAGIC');
    const chaos = orb(s, 'chaos');
    expect(all(chaos).length).toBeGreaterThanOrEqual(4);
    expect(all(chaos).some(a => a.isCrafted)).toBe(false);
    for (const id of ['annul', 'divine', 'veiled_orb', 'chaos'] as const) {
      expect(orb(s, id).prefixes).toContainEqual(prefix);
    }
    for (const mode of ['reforge', 'reforge_more_likely', 'augment'] as const) {
      const result = execute(s, { kind: 'harvest', mode, tag: 'fire' });
      expect(result.prefixes).toContainEqual(prefix);
      expect(all(result).some(a => a.modTags?.includes('fire'))).toBe(true);
      if (mode === 'augment') expect(all(result)).toHaveLength(all(s).length);
    }
  });

  it('protects suffixes and removes the prefix lock', () => {
    const s = bench(sandbox(blank(), 'Strength1'), 'Suffixes Cannot Be Changed');
    expect(all(orb(s, 'scour'))).toEqual(s.suffixes);
  });

  it.each(['attack', 'caster'])('excludes %s from exalt and protects it against annul', tag => {
    const mod = tag === 'attack' ? 'AddedPhysicalDamage1' : 'IncreasedCastSpeed1';
    const s = bench(sandbox(blank(tag === 'caster' ? 'Prophecy Wand' : 'Coral Ring'), mod), tag === 'attack' ? 'Cannot roll Attack Modifiers' : 'Cannot roll Caster Modifiers');
    expect(tiers(s).some(t => t.mod.tags?.includes(tag))).toBe(false);
    expect(tiers(s, { respectMetamods: false }).some(t => t.mod.tags?.includes(tag))).toBe(true);
    expect(all(orb(s, 'exalt')).filter(a => a.modTags?.includes(tag))).toHaveLength(1);
    expect(all(orb(s, 'annul', () => 0)).map(a => a.modId)).toEqual([mod]);
  });

  it('allows one craft normally or three including multimod and strips all crafted affixes', () => {
    expect(listPoe1BenchCrafts(locked(), ctx)).toHaveLength(0);
    let multi = bench(blank(), 'Can have up to 3 Crafted Modifiers');
    for (let n = 0; n < 2; n++) {
      const m = listPoe1BenchCrafts(multi, ctx)[0]!;
      multi = execute(multi, { kind: 'bench_craft', modId: m.id });
      expect(listPoe1BenchCrafts(multi, ctx).some(x => x.g === m.g)).toBe(false);
    }
    expect(all(multi)).toHaveLength(3);
    expect(listPoe1BenchCrafts(multi, ctx)).toHaveLength(0);
    expect(all(execute(multi, { kind: 'remove_crafted' }))).toHaveLength(0);
  });

  it('offers three distinct families on a single side and requires choosing one', () => {
    const s = orb(locked(), 'veiled_orb');
    const { choices, side } = s.pendingVeiled!;
    expect(new Set(choices.map(c => c.group)).size).toBe(3);
    expect(choices.every(c => c.side === side && c.pool === 'veiled')).toBe(true);
    expect(validatePoe1CraftAction(s, { kind: 'currency', id: 'exalt' }, ctx).valid).toBe(false);
    const unveiled = execute(s, { kind: 'pick_veiled', choiceIndex: 1 });
    expect(unveiled.pendingVeiled).toBeUndefined();
    expect(all(unveiled).find(a => a.isVeiled)).toEqual(choices[1]);
  });

  it('covers all four Vaal outcomes and prevents subsequent crafting', () => {
    const s = sandbox(blank(), 'Strength1');
    for (const n of [0, 1, 2, 3]) {
      const result = orb(s, 'vaal', () => n / 4);
      expect(result.corrupted).toBe(true);
      if (n === 0) expect(all(result)).toEqual(all(s));
      if (n === 1) expect(result.corruptedImplicits?.length).toBeGreaterThan(0);
      if (n === 2) expect(all(result).length).toBeGreaterThanOrEqual(4);
      if (n === 3) expect(result.quality).toBeGreaterThan(s.quality);
      expect(validatePoe1CraftAction(result, { kind: 'currency', id: 'chaos' }, ctx).valid).toBe(false);
    }
  });
});

describe('PoE 1 special crafting', () => {
  it('forces the exact essence ID, ignores locks and preserves a non-conflicting fracture', () => {
    const s = locked();
    const item = execute(s, { kind: 'sandbox_toggle_fracture', uid: s.suffixes[0]!.uid });
    const essence = ctx.essences.find(e => e.en === 'Deafening Essence of Greed')!;
    const result = execute(item, { kind: 'essence', id: essence.id });
    expect(all(result).find(a => a.isEssence)?.modId).toBe(essence.mods.Ring);
    expect(all(result)).toContainEqual(item.suffixes[0]);
    expect(all(result)).not.toContainEqual(s.prefixes[0]);
    expect(all(result).length).toBeGreaterThanOrEqual(4);
  });

  it('boosts life tenfold, blocks defences, includes Delve and validates resonator size and uniqueness', () => {
    const armour = blank('Vaal Regalia');
    const original = tiers(armour), modified = tiers(armour, { fossilIds: ['Pristine'] });
    const life = original.find(t => t.mod.id === 'IncreasedLife1')!;
    expect(modified.find(t => t.mod.id === life.mod.id)?.effectiveWeight).toBe(life.baseWeight * 10);
    expect(original.some(t => t.mod.tags?.includes('defences'))).toBe(true);
    expect(modified.some(t => t.mod.tags?.includes('defences'))).toBe(false);
    expect(modified.some(t => t.mod.p === 'delve')).toBe(true);
    expect(original.some(t => t.mod.p === 'delve')).toBe(false);
    for (const fossilIds of [[], ['Pristine', 'Pristine'], ['Pristine', 'Dense', 'Jagged', 'Frigid', 'Deft']]) {
      expect(validatePoe1CraftAction(armour, { kind: 'fossil', fossilIds }, ctx).valid).toBe(false);
    }
    const s = locked();
    const result = execute(s, { kind: 'fossil', fossilIds: ['Dense', 'Frigid'] });
    expect(all(result).some(a => a.modTags?.includes('life') || a.isCrafted)).toBe(false);
  });

  it('applies a real Lesser Ember, replaces its tier and rejects equal dominance in all locales', () => {
    const lesser = eldritch(blank('Titan Gauntlets'), 'exarch', 1);
    expect(lesser.exarchImplicit?.enLines).toEqual(['8% increased Attack Speed']);
    const greater = eldritch(lesser, 'exarch', 2);
    expect(greater.exarchImplicit?.enLines).toEqual(['9% increased Attack Speed']);
    const tied = eldritch(greater, 'eater', 2);
    const invalid = validatePoe1CraftAction(tied, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx);
    expect(invalid.valid).toBe(false);
    expect([invalid.reasonEn, invalid.reasonZh, invalid.reasonZhTw].every(Boolean)).toBe(true);
    expect(validatePoe1CraftAction(tied, { kind: 'set_influences', influences: ['elder'] }, ctx).valid).toBe(false);
    expect(validatePoe1CraftAction(blank(), { kind: 'eldritch_implicit', kindType: 'eater', tier: 1 }, ctx).valid).toBe(false);
  });

  it.each(['exarch', 'eater'] as const)('limits %s dominant currencies to the correct side', kind => {
    const s = eldritch(eldritch(blank('Vaal Regalia'), 'exarch', 1), kind, 3);
    const exalt = execute(s, { kind: 'eldritch_currency', id: 'eldritch_exalt' });
    expect(all(exalt)[0]!.side).toBe(kind === 'exarch' ? 'P' : 'S');
    const chaos = execute(exalt, { kind: 'eldritch_currency', id: 'eldritch_chaos' });
    expect(all(chaos).every(a => a.side === all(exalt)[0]!.side)).toBe(true);
    expect(all(execute(exalt, { kind: 'eldritch_currency', id: 'eldritch_annul' }))).toHaveLength(0);
  });

  it('conflict upgrades the same family through T6, downgrades and removes the other implicit', () => {
    const s = eldritch(eldritch(blank('Titan Gauntlets'), 'exarch', 4), 'eater', 2);
    const conflict = (item: State) => execute(item, { kind: 'eldritch_currency', id: 'orb_of_conflict' }, () => 0);
    const upgraded = conflict(conflict(s));
    expect(upgraded.exarchImplicit).toMatchObject({ tier: 6, group: s.exarchImplicit!.group, enLines: ['13% increased Attack Speed'] });
    expect(upgraded.eaterImplicit).toBeUndefined();
    const lower = execute(s, { kind: 'eldritch_currency', id: 'orb_of_conflict' }, () => 0.45);
    expect(lower.eaterImplicit?.tier).toBe(3);
  });

  it('exports clean calc lines, provenance and a lossless serializable crafting snapshot', () => {
    const ring = locked();
    const s = execute(ring, { kind: 'sandbox_toggle_fracture', uid: ring.prefixes[0]!.uid });
    const core = exportPoe1CraftingItemToCore(s);
    expect(core.explicits).toEqual(all(s).flatMap(a => a.enLines));
    expect(core.modLines!.some(m => m.fractured && m.line.includes('maximum Life'))).toBe(true);
    expect(core.modLines!.some(m => m.crafted)).toBe(true);
    expect(importCoreItemToPoe1Crafting(JSON.parse(JSON.stringify(core)), ctx)).toEqual(s);
    const gloves = eldritch(eldritch(blank('Titan Gauntlets'), 'exarch', 2), 'eater', 1);
    const exported = exportPoe1CraftingItemToCore(gloves);
    expect(exported.implicits).toEqual([...gloves.exarchImplicit!.enLines, ...gloves.eaterImplicit!.enLines]);
    expect(exported.armourStats?.armour).toBeGreaterThan(0);
    expect(importCoreItemToPoe1Crafting(exported, ctx)).toEqual(gloves);
    const influenced = execute(blank(), { kind: 'set_influences', influences: ['elder'] });
    expect(exportPoe1CraftingItemToCore(influenced)).toMatchObject({ influences: ['elder'] });
    expect(exportPoe1CraftingItemToCore(orb(s, 'vaal', () => 0)).corrupted).toBe(true);
  });

  it('recognizes imported ranges and inline markers while preserving unknown lines and sockets', () => {
    const s = importCoreItemToPoe1Crafting({
      id: 'a', name: 'Ring', baseName: 'Coral Ring', rarity: 'RARE', slotType: 'Ring 1', sockets: 'R',
      quality: 0, implicits: ['+25 to maximum Life'],
      explicits: ['{fractured}+18 to maximum Life', '{crafted}Prefixes Cannot Be Changed', 'Legacy modifier'],
    }, ctx);
    expect(s.prefixes[0]).toMatchObject({ isFractured: true, modId: 'IncreasedLife1', rolls: [18] });
    expect(s.suffixes[0]?.isCrafted).toBe(true);
    const item = exportPoe1CraftingItemToCore(s);
    expect(item.sockets).toBe('R');
    expect(item.explicits).toContain('Legacy modifier');
  });
});

describe('PoE 1 round trips and conditional spawn rules', () => {
  it('applies the ordered wand multiplier and a dynamic zero-weight exclusion', () => {
    const wand = blank('Prophecy Wand');
    const t = tiers(wand).find(t => t.mod.id === 'LocalAddedFireDamage1')!;
    expect(t).toMatchObject({ baseWeight: 500, effectiveWeight: 250 });
    const s = sandbox(wand, t.mod.id);
    expect(s.prefixes[0]?.addsTags).toContain('has_attack_mod');
    const testMod = { ...t.mod, g: 'Other', wk: [['has_attack_mod', 0], ['default', 1000]] as [string, number][] };
    const testCtx = { ...ctx, mods: [testMod] };
    expect(computePoe1PoolProbabilities(wand, testCtx).totalWeight).toBe(500);
    expect(computePoe1PoolProbabilities(s, testCtx).totalWeight).toBe(0);
  });

  it('retains a conditional implicit when Conflict downgrades it into a zero-weight tier', () => {
    const gloves = eldritch(blank('Titan Gauntlets'), 'eater', 2);
    const item = execute(gloves, { kind: 'eldritch_implicit', kindType: 'exarch', tier: 2 }, () => 0.04);
    expect(item.exarchImplicit?.modId).toBe('IncreasedAttackSpeedEldritchImplicitUniquePresence2');
    const changed = execute(item, { kind: 'eldritch_currency', id: 'orb_of_conflict' }, () => 0.9);
    expect(changed.exarchImplicit?.modId).toBe('IncreasedAttackSpeedEldritchImplicitUniquePresence1');
    expect(changed.eaterImplicit?.tier).toBe(3);
  });

  it('reimports modified core lines and preserves the original order of mixed sides', () => {
    const item = exportPoe1CraftingItemToCore(locked());
    item.explicits = ['+10 to Strength', '+21 to maximum Life'];
    const result = importCoreItemToPoe1Crafting(item, ctx);
    expect(all(result)).toHaveLength(2);
    expect(result.prefixes[0]?.rolls).toEqual([21]);
    expect(exportPoe1CraftingItemToCore(result).explicits).toEqual(item.explicits);
  });

  it('recovers marked Eldritch implicits without a crafting snapshot', () => {
    const s = importCoreItemToPoe1Crafting({
      id: 'b', name: 'Gloves', baseName: 'Titan Gauntlets', rarity: 'RARE', slotType: 'Gloves',
      quality: 0, implicits: ['{exarch}9% increased Attack Speed'], explicits: [],
    }, ctx);
    expect(s.exarchImplicit).toMatchObject({ tier: 2, modId: 'IncreasedAttackSpeedEldritchImplicit2' });
    expect(s.implicits).toEqual([]);
  });

  it('invalidates baked local stats and preserves Influence and Eldritch metadata on core export/re-import', () => {
    const regalia = execute(blank('Vaal Regalia'), { kind: 'sandbox_add_mod', modId: 'LocalIncreasedEnergyShield11', side: 'P' }, () => 0);
    const regCore = exportPoe1CraftingItemToCore(regalia);
    expect(regCore.localStatsPrecomputed).toBe(false);
    expect(regCore.rawText).toBeUndefined();

    const hunterBody = execute(blank('Vaal Regalia'), { kind: 'set_influences', influences: ['hunter'] });
    const hunterCore = exportPoe1CraftingItemToCore(hunterBody);
    expect(hunterCore.influences).toEqual(['hunter']);
    expect(importCoreItemToPoe1Crafting({ ...hunterCore, poe1CraftState: undefined } as typeof hunterCore, ctx).influences).toEqual(['hunter']);

    const eldritchBody = eldritch(eldritch(blank('Vaal Regalia'), 'exarch', 1), 'eater', 2);
    const eldritchCore = exportPoe1CraftingItemToCore(eldritchBody);
    expect(eldritchCore.modLines?.filter(m => m.bucket === 'implicit')).toEqual([
      expect.objectContaining({ eldritch: 'exarch', eldritchTier: 1, eldritchModId: eldritchBody.exarchImplicit!.modId }),
      expect.objectContaining({ eldritch: 'eater', eldritchTier: 2, eldritchModId: eldritchBody.eaterImplicit!.modId }),
    ]);
    const reEldritch = importCoreItemToPoe1Crafting({ ...eldritchCore, poe1CraftState: undefined } as typeof eldritchCore, ctx);
    expect(reEldritch.exarchImplicit?.tier).toBe(1);
    expect(reEldritch.eaterImplicit?.tier).toBe(2);
    expect(reEldritch.eaterImplicit?.modId).toBe(eldritchBody.eaterImplicit?.modId);
    expect(validatePoe1CraftAction(reEldritch, { kind: 'eldritch_currency', id: 'eldritch_exalt' }, ctx).valid).toBe(true);
  });

  it('enforces bench count-lock filtering, influence dependency locks, Conqueror Exalts and PoE 1 crafting legality gates', () => {
    const ring = blank('Coral Ring');
    // Unsupported count-lock crafts like Master730 are hidden from bench crafts.
    expect(listPoe1BenchCrafts(ring, ctx).some(m => m.id === 'Master730' || m.g === 'ItemGenerationCannotChangePrefixesCount')).toBe(false);

    // Clearing Hunter influence while a Hunter mod is present is blocked; Eldritch is also blocked.
    const hunterBody = execute(
      execute(blank('Vaal Regalia'), { kind: 'set_influences', influences: ['hunter'] }),
      { kind: 'sandbox_add_mod', modId: 'MaximumLifeBodyInfluence2_', side: 'P' },
      () => 0,
    );
    expect(validatePoe1CraftAction(hunterBody, { kind: 'set_influences', influences: [] }, ctx).valid).toBe(false);
    expect(validatePoe1CraftAction(hunterBody, { kind: 'eldritch_implicit', kindType: 'eater', tier: 1 }, ctx).valid).toBe(false);

    // Essence tier gate: Whispering (lv 1) cannot reforge Rare, only upgrades Normal.
    const whisper = ctx.essences.find(e => e.en === 'Whispering Essence of Hatred')!;
    const deafening = ctx.essences.find(e => e.en === 'Deafening Essence of Hatred')!;
    expect(validatePoe1CraftAction(ring, { kind: 'essence', id: whisper.id }, ctx).valid).toBe(false);
    expect(validatePoe1CraftAction(blank('Coral Ring', 'NORMAL'), { kind: 'essence', id: whisper.id }, ctx).valid).toBe(true);
    expect(validatePoe1CraftAction(ring, { kind: 'essence', id: deafening.id }, ctx).valid).toBe(true);

    // Harvest Augment is blocked on Influenced items; allowed on uninfluenced Rare with removable mods.
    expect(validatePoe1CraftAction(hunterBody, { kind: 'harvest', mode: 'augment', tag: 'fire' }, ctx).valid).toBe(false);
    const uninfBody = execute(blank('Vaal Regalia'), { kind: 'sandbox_add_mod', modId: 'IncreasedLife1', side: 'P' }, () => 0);
    expect(validatePoe1CraftAction(uninfBody, { kind: 'harvest', mode: 'augment', tag: 'fire' }, ctx).valid).toBe(true);

    // Flasks are Magic-only: Alchemy/Regal/Chaos/Essence/Harvest/Veiled are rejected.
    const flask = blank('Quicksilver Flask', 'NORMAL');
    expect(validatePoe1CraftAction(flask, { kind: 'currency', id: 'alchemy' }, ctx).valid).toBe(false);
    expect(validatePoe1CraftAction(flask, { kind: 'currency', id: 'transmute' }, ctx).valid).toBe(true);
    const magicFlask = execute(flask, { kind: 'currency', id: 'transmute' }, () => 0);
    expect(magicFlask.rarity).toBe('MAGIC');
    expect(validatePoe1CraftAction(magicFlask, { kind: 'currency', id: 'regal' }, ctx).valid).toBe(false);

    // Veiled Orb cannot be applied twice when an unveiled modifier is already present.
    let vRing = execute(ring, { kind: 'sandbox_add_mod', modId: 'IncreasedLife1', side: 'P' }, () => 0);
    vRing = execute(vRing, { kind: 'sandbox_add_mod', modId: 'Strength1', side: 'S' }, () => 0);
    vRing = execute(vRing, { kind: 'currency', id: 'veiled_orb' }, () => 0);
    vRing = execute(vRing, { kind: 'pick_veiled', choiceIndex: 0 }, () => 0);
    expect(validatePoe1CraftAction(vRing, { kind: 'currency', id: 'veiled_orb' }, ctx).valid).toBe(false);

    // Conqueror Exalted Orb slams influence + weighted Conqueror mod on clean Rare, and rejects already-influenced/Eldritch/Fractured/Synthesised/Mirrored items.
    const slam = applyPoe1CraftAction(blank('Vaal Regalia'), { kind: 'conqueror_exalt', influence: 'hunter' }, ctx, () => 0);
    expect(slam.ok).toBe(true);
    expect(slam.nextState.influences).toEqual(['hunter']);
    expect(slam.addedAffixes).toHaveLength(1);
    expect(slam.addedAffixes[0]?.isInfluence).toBe('hunter');
    expect(slam.consumedMaterials).toEqual({ hunter_exalt: 1 });
    expect(validatePoe1CraftAction(slam.nextState, { kind: 'conqueror_exalt', influence: 'crusader' }, ctx).valid).toBe(false);
    const eldritchClean = eldritch(blank('Vaal Regalia'), 'exarch', 1);
    expect(validatePoe1CraftAction(eldritchClean, { kind: 'conqueror_exalt', influence: 'hunter' }, ctx).valid).toBe(false);

    // Sandbox rejects adding an influence mod when the item lacks that influence, and validates dependencies via modId even if isInfluence is omitted.
    const cleanRegalia = blank('Vaal Regalia');
    expect(validatePoe1CraftAction(cleanRegalia, { kind: 'sandbox_add_mod', modId: 'MaximumLifeBodyInfluence2_', side: 'P' }, ctx).valid).toBe(false);
    const forgedState = structuredClone(hunterBody);
    delete forgedState.prefixes[0]!.isInfluence;
    expect(validatePoe1CraftAction(forgedState, { kind: 'set_influences', influences: [] }, ctx).valid).toBe(false);
    forgedState.influences = [];
    expect(validatePoe1CraftAction(forgedState, { kind: 'eldritch_implicit', kindType: 'exarch', tier: 1 }, ctx).valid).toBe(false);
  });
});
