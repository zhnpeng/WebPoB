import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { registerCraftMods, queryCraftModFamilies, type CraftModFamily } from '@webpob/data';
import {
  buildCraftedRareItem, createActiveAffixFromFamily, getCatalystScaleForTags, getCraftPoolLabel,
  isCatalystSlot, loadEquippedItemIntoWorkbench, matchesWorkbenchPool, POE2_WORKBENCH_CATALYSTS,
  serializeWorkbenchAffix, workbenchCatalystCap, type WorkbenchPool,
} from './rareWorkbench';

const ring = { itemType: 'Ring', craftTags: ['ring'], implicit: '+20% to Maximum Quality' };
function family(pool: WorkbenchPool, id: string, kind: 'prefix' | 'suffix', template: string, modTags: string[] = []): CraftModFamily {
  return { id, pool: pool as CraftModFamily['pool'], kind, group: id, modTags, weightKeys: ['ring'],
    tiers: [{ id, tier: 1, ilvl: 45, template }] };
}
const speed = family('alloy', 'AlloyAttackSpeedRing1', 'suffix', '(7-9)% increased Attack Speed', ['speed', 'attack']);
const magnitude = family('alloy', 'AlloyEffectOfResistanceMods1', 'prefix', '(20-30)% increased Explicit Resistance Modifier magnitudes');
const breach = family('essence', 'EssenceBreach', 'prefix', '+20% to Maximum Quality');
const fire = family('base', 'FireResist6', 'suffix', '+(31-35)% to Fire Resistance', ['fire', 'resistance']);
const cold = family('base', 'ColdResist6', 'suffix', '+(31-35)% to Cold Resistance', ['cold', 'resistance']);
const affix = (family: CraftModFamily, roll = 100) => createActiveAffixFromFamily(family, 0, roll);
const defaults = { game: 'poe2', baseName: 'Breach Ring', baseEntry: ring, slot: 'Ring 1', quality: 0 } as const;

beforeAll(() => {
  registerCraftMods({ game: 'poe2', version: 'test', families: [speed, magnitude, breach, fire, cold] });
});

describe('PoE 2 Rare workbench', () => {
  it.each(['all', 'essence', 'alloy'] as const)('offers Ring attack speed in %s', filter => {
    const choices = queryCraftModFamilies({ game: 'poe2', slot: 'Ring 1', baseEntry: ring, kind: 'suffix', pool: 'all' })
      .filter(f => matchesWorkbenchPool(f.pool, filter));
    expect(choices.map(f => f.id)).toContain(speed.id);
    expect(matchesWorkbenchPool('essence', filter)).toBe(filter !== 'alloy');
    expect(matchesWorkbenchPool('base', filter)).toBe(filter === 'all');
    expect(['en', 'zh-CN', 'zh-TW'].map(locale => getCraftPoolLabel('alloy', locale as 'en' | 'zh-CN' | 'zh-TW', 'poe2')))
      .toEqual(['Alloy', '合金词缀', '合金詞綴']);
  });

  it('offers the thirteen Breach catalysts only on PoE 2 rings and amulets', () => {
    expect(POE2_WORKBENCH_CATALYSTS.filter(c => c.id)).toHaveLength(13);
    expect(getCatalystScaleForTags(['minion'], 'Necrotic', 40)).toBe(1.4);
    expect(isCatalystSlot('Belt', 'poe2')).toBe(false);
    expect(isCatalystSlot('Belt', 'poe1')).toBe(true);
    expect(isCatalystSlot('Amulet', 'poe2')).toBe(true);
    const belt = buildCraftedRareItem({ ...defaults, slot: 'Belt', affixes: [affix(speed)], catalyst: 'Skittering', catalystQuality: 20 });
    expect(belt.explicits).toEqual(['9% increased Attack Speed']);
  });

  it('caps a Breach Ring at 40%, or 60% with Essence of the Breach, then truncates once', () => {
    const opts = { ...defaults, catalyst: 'Skittering', catalystQuality: 80 };
    const plain = buildCraftedRareItem({ ...opts, affixes: [affix(speed)] });
    expect(plain.catalystQuality).toBe(40);
    expect(plain.explicits).toEqual(['12% increased Attack Speed']);
    const buffed = buildCraftedRareItem({ ...opts, affixes: [affix(speed), affix(breach)] });
    expect(buffed.catalystQuality).toBe(60);
    expect(buffed.explicits).toContain('14% increased Attack Speed');
    expect(workbenchCatalystCap('poe2', [ring.implicit], [ring.implicit, ring.implicit])).toBe(60);
    expect(workbenchCatalystCap('poe1', [ring.implicit], [ring.implicit])).toBe(20);
  });

  it.each(['Gold Ring', 'Gold Amulet', 'Breach Ring'])('marks baked %s resistances without a Catalyst', baseName => {
    const itemType = baseName.endsWith('Ring') ? 'Ring' : 'Amulet';
    const implicit = baseName === 'Breach Ring' ? ring.implicit : '(6-15)% increased Rarity of Items found';
    for (const crafted of [false, true]) {
      const item = buildCraftedRareItem({ ...defaults, baseName, slot: itemType === 'Ring' ? 'Ring 1' : 'Amulet',
        baseEntry: { itemType, implicit }, affixes: [{ ...affix(magnitude), crafted }, affix(fire, 0)] });
      expect(item.explicits).toEqual([(crafted ? '{crafted}' : '') + '30% increased Explicit Resistance Modifier magnitudes',
        '+40% to Fire Resistance']);
      expect(item.modLines).toMatchObject([
        { bucket: 'explicit', line: '30% increased Explicit Resistance Modifier magnitudes', crafted, unscalable: true },
        { bucket: 'explicit', line: '+40% to Fire Resistance', unscalable: true },
      ]);
      expect(item.catalyst).toBeUndefined();
      expect(item.catalystQuality).toBeUndefined();
    }
  });

  it('adds resistance magnitude to matching Catalyst quality and recovers raw rolls from the baked lines', () => {
    const built = buildCraftedRareItem({ ...defaults, catalyst: "Xoph's", catalystQuality: 20,
      affixes: [affix(magnitude), affix(fire, 0), affix(cold, 0), affix(speed)] });
    expect(built.explicits).toEqual(['30% increased Explicit Resistance Modifier magnitudes', '+46% to Fire Resistance',
      '+40% to Cold Resistance', '9% increased Attack Speed']);
    const parsed = parseItemText(formatItemToPobText(built, 'poe2'), undefined, 'poe2')!;
    for (const item of [built, parsed]) {
      const loaded = loadEquippedItemIntoWorkbench(item, 'poe2', 'Ring 1', ring);
      expect(loaded.preservedCustomExplicits).toEqual([]);
      expect(loaded.suffixes.map(a => serializeWorkbenchAffix(a!))).toEqual([
        '+31% to Fire Resistance', '+31% to Cold Resistance', '9% increased Attack Speed']);
      const affixes = [...loaded.prefixes, ...loaded.suffixes].filter(a => a !== null);
      expect(buildCraftedRareItem({ ...defaults, ...loaded, affixes }).explicits).toEqual(built.explicits);
    }
  });
});
