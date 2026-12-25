import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import { buildCraftDataContext, createBlankCraftingItem, type CraftDataContext } from '@webpob/craft';
import { alloyCurrencyName, buildMaterialInspectorDetail, craftingCurrencies, essencePoolPreview } from '../../utils/poe2/craftingGuide';
import { filterCraftBases, indexCraftBases } from './CraftingSimulatorTab';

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
