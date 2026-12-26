import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import { DEFAULT_CRAFT_PRICES, exportCraftingItemToCore, buildCraftDataContext, createBlankCraftingItem, solveCraftingRoutes, type CraftDataContext } from '@webpob/craft';
import { computeCraftConsumptionSummary, getRoutePlannerEditableMaterials, alloyCurrencyName, buildMaterialInspectorDetail, craftingCurrencies, essencePoolPreview } from '../../utils/poe2/craftingGuide';
import { craftAttributeShortfalls, craftResistanceDeltas, craftWeaponDps, createGuidedBase, filterCraftBases, indexCraftBases } from './CraftingSimulatorTab';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL('../../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  ctx = buildCraftDataContext()!;
});

describe('PoE 2 simulator material browser', () => {
  it.each([
    ['en', 'Swift Alloy', 'Vaal Cultivation Orb', 'replaced entirely'],
    ['zh-CN', '迅捷合金', '瓦尔培育宝珠', '整件物品将被替换'],
    ['zh-TW', '迅捷合金', '瓦爾栽培寶珠', '整件物品將被替換'],
  ] as const)('shows Alloy names and a clear replacement warning in %s', (locale, alloy, orb, warning) => {
    expect(alloyCurrencyName('AlloyAttackSpeedRing1', locale)).toBe(alloy);
    for (const currency of ctx.meta.alloyCurrencies!) {
      const name = locale === 'en' ? currency.en : locale === 'zh-CN' ? currency.zh : currency.zhTw;
      for (const id of currency.mods) expect(alloyCurrencyName(id, locale), id).toBe(name);
    }
    const currencies = craftingCurrencies(ctx).filter(c => c.id === 'VaalCultivationOrb');
    expect(currencies).toHaveLength(1);
    expect(currencies[0]?.operation).toBe('vaal_cultivate');
    const ring = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'UNIQUE' });
    const detail = buildMaterialInspectorDetail({ kind: 'currency', id: 'VaalCultivationOrb' }, ring, [], ctx, locale);
    expect(detail?.name).toBe(orb);
    expect(detail?.proTip).toContain(warning);
    const names = ctx.mods.filter(m => m.p === 'alloy' && Object.keys(m.w).length)
      .map(m => alloyCurrencyName(m.id, locale));
    expect(new Set(names).size).toBe(13);
    if (locale !== 'en') expect(names.join(' ') + detail?.description + detail?.proTip).not.toMatch(/[A-Za-z]/);
  });

  it('lists shared and exclusive Essence effects alongside eligible Alloys with side and level filters', () => {
    const ring = createBlankCraftingItem('Gold Ring', ctx);
    const { report } = essencePoolPreview(ring, ctx, 'ALL', 0);
    const ids = [...report.prefixGroups, ...report.suffixGroups].flatMap(g => g.tiers.map(t => t.mod.id));
    expect(ids).toEqual(expect.arrayContaining(['EssenceBreach', 'FireResist6', 'AlloyAttackSpeedRing1', 'AlloyEffectOfResistanceMods1']));
    expect(ids).not.toContain('AlloyCastSpeedGloves1');
    const limited = essencePoolPreview(ring, ctx, 'S', 50).report;
    expect(limited.prefixGroups).toEqual([]);
    expect(limited.suffixGroups.flatMap(g => g.tiers).every(t => t.mod.lv >= 50)).toBe(true);
  });

  it('exposes all three concrete Attribute choices for Essence of the Infinite and Perfect Essence of the Infinite (P1-5)', () => {
    const ring = createBlankCraftingItem('Gold Ring', ctx);
    const ringGroups = essencePoolPreview(ring, ctx, 'S', 0).report.suffixGroups;
    for (const group of ['Strength', 'Dexterity', 'Intelligence']) {
      const found = ringGroups.find(g => g.group === group);
      expect(found, group).toBeDefined();
      expect(found!.tiers.map(t => t.mod.id)).toEqual(
        expect.arrayContaining(['EssenceDisplayAttributes1', 'EssenceDisplayAttributes2', 'EssenceDisplayAttributes3']),
      );
    }

    const amulet = createBlankCraftingItem('Gold Amulet', ctx);
    const amuletGroups = essencePoolPreview(amulet, ctx, 'S', 0).report.suffixGroups;
    for (const group of ['PercentageStrength', 'PercentageDexterity', 'PercentageIntelligence']) {
      const found = amuletGroups.find(g => g.group === group);
      expect(found, group).toBeDefined();
      expect(found!.tiers.map(t => t.mod.id)).toContain('EssenceDisplayAttributes5');
    }
  });

  it('filters out uncraftable Transcendent Limb bases and the placeholder FourRingBase Ring from Crafting Simulator base selector (P1-11)', () => {
    const index = indexCraftBases(ctx, 'en');
    expect(index.some(entry => entry.result.itemClass === 'Transcendent Limb')).toBe(false);
    expect(index.some(entry => ['Calm Leg', 'Caster Arm', 'Combat Arm'].includes(entry.result.enName))).toBe(false);
    expect(index.some(entry => entry.result.enName === 'Ring')).toBe(false);
    expect(index.some(entry => entry.result.enName === 'Gold Ring')).toBe(true);
    expect(filterCraftBases(index, 'Calm Leg', () => true)).toEqual([]);
    expect(filterCraftBases(index, '', cls => cls === 'Ring').some(r => r.enName === 'Ring')).toBe(false);
  });
});

describe('PoE 2 workbench previews', () => {
  it('uses active equipment requirements and the simulated defensive attributes', () => {
    const item = exportCraftingItemToCore(createBlankCraftingItem('Gold Ring', ctx));
    const build = {
      activeWeaponSet: 1 as const,
      equipped: { 'Ring 1': 'a', 'Weapon 1': 'b', 'Weapon 1 Swap': 'c' },
      items: { a: item, b: { ...item, baseName: 'Wand' }, c: { ...item, baseName: 'Mace' } },
    };
    expect(craftAttributeShortfalls(build, { str: 55, dex: 20, int: 30 }, {
      'Gold Ring': { req: { str: 60, dex: 20 } }, Wand: { requirements: { int: 100 } }, Mace: { req: { str: 200 } },
    })).toEqual([{ attr: 'str', deficit: 5 }, { attr: 'int', deficit: 70 }]);
  });

  it('checks each actual resistance cap after equipping', () => {
    const before = { fireResist: 75, coldResist: 0, lightningResist: 0, chaosResist: -5,
      fireMaxResist: 75, coldMaxResist: 75, lightningMaxResist: 75, chaosMaxResist: 75 };
    const rows = craftResistanceDeltas(before, { ...before, fireResist: 77, fireMaxResist: 78,
      coldResist: 75, coldMaxResist: 75, lightningResist: 72, lightningMaxResist: 75, chaosResist: -15, chaosMaxResist: 75 });
    expect(rows.filter(row => row.uncapped).map(row => row.type)).toEqual(['fire', 'lightning', 'chaos']);
    expect(rows.map(row => row.delta)).toEqual([2, 75, 72, -10]);
  });

  it('separates chaos from the elemental weapon ranges and totals before rounding', () => {
    expect(craftWeaponDps({ weaponType: 'Crossbow', twoHanded: true, critChance: 5, reloadTime: 1,
      physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.5,
      elementalDamage: { Fire: [1, 3], Cold: [2, 4], Lightning: [1, 9], Chaos: [2, 6] },
    })).toEqual({ physical: 22.5, elemental: 15, chaos: 6, total: 43.5 });
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('offers localized pricing for high-impact materials in %s', locale => {
    const materials = new Map(getRoutePlannerEditableMaterials('Ring', ctx, locale).map(m => [m.id, m.label]));
    for (const id of ['FracturingOrb', 'DivineOrb', 'ChaosOrb', 'ExaltedOrb', 'OrbofAlchemy', 'CurrencyCorrupt',
      'ArchitectsOrb', 'VaalCultivationOrb', 'PerfectOrbofTransmutation', 'PerfectOrbofAugmentation', 'essence:corrupted']) {
      expect(materials.get(id)).toMatch(locale === 'en' ? /[a-z]/i : /[\u3400-\u9fff]/);
      expect(materials.get(id)).not.toBe(id);
    }
  });

  it('sorts spend by extended cost using solver fallbacks and custom prices', () => {
    const catalyst = ctx.meta.catalysts[0]!.id;
    const prices = { ...DEFAULT_CRAFT_PRICES, divineToExalt: 60,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, ChaosOrb: 5, DivineOrb: 60 } };
    const result = computeCraftConsumptionSummary({ [catalyst]: 5, ChaosOrb: 10, DivineOrb: 1 }, prices, ctx);
    expect(result.totalEx).toBe(120);
    expect(result.totalDiv).toBe(2);
    expect(result.breakdown.map(row => row.costEx)).toEqual([60, 50, 10]);
    expect(computeCraftConsumptionSummary({ ChaosOrb: 10 }, { ...prices, divineToExalt: 0 }, ctx).totalDiv).toBe(0);
  });

  it('honors calc-resolved attrReqDex and local reduced attribute requirements without false shortfalls', () => {
    const bow = exportCraftingItemToCore(createBlankCraftingItem('Warmonger Bow', ctx));
    const build = {
      activeWeaponSet: 1 as const,
      equipped: { 'Weapon 1': 'w1' },
      items: { w1: { ...bow, explicits: ['20% reduced Attribute Requirements'] } },
    };
    expect(craftAttributeShortfalls(build, { str: 0, dex: 140, int: 0, attrReqStr: 0, attrReqDex: 130, attrReqInt: 0 }, {
      'Warmonger Bow': { req: { dex: 163 } },
    })).toEqual([]);
    expect(craftAttributeShortfalls(build, { str: 0, dex: 140, int: 0 }, {
      'Warmonger Bow': { req: { dex: 163 } },
    })).toEqual([]);
  });

  it('createGuidedBase preserves Serle and Thrud craft-rule runes for 4-suffix and destruction pre-fracture goals', () => {
    const start = createBlankCraftingItem('Warmonger Bow', ctx, { itemLevel: 82, rarity: 'RARE' });
    start.socketCount = 2;
    start.runes = ["Serle's Triumph", "Thrud's Might"];
    const goal = {
      baseName: 'Warmonger Bow',
      itemLevel: 82,
      startingItem: start,
      targets: [
        { side: 'S' as const, group: 'LocalIncreasedAttackSpeed', maxTierRank: 2 },
        { side: 'S' as const, group: 'LocalCriticalStrikeChance', maxTierRank: 2 },
        { side: 'S' as const, group: 'LocalCriticalStrikeMultiplier', maxTierRank: 2 },
        { side: 'S' as const, group: 'DestructionInfluenceElementalModifierEffect', maxTierRank: 2 },
      ],
    };
    const solved = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
    expect(solved.feasible).toBe(true);
    const preFrac = solved.routes.find(r => r.strategyId === 'pre_fractured') ?? solved.routes[0]!;
    const guided = createGuidedBase(goal, preFrac, ctx);
    expect(guided).not.toBeNull();
    expect(guided!.runes).toEqual(["Serle's Triumph", "Thrud's Might"]);
  });
});
