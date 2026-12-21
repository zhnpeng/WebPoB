import { describe, expect, it } from 'vitest';
import type { CraftDataContext } from '@webpob/craft';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { filterCraftBases, indexCraftBases } from '../../components/poe2/CraftingSimulatorTab';
import { buildPaperdollHoverPreviewModel } from '../../components/EquipmentPaperdoll';
import { selectWorkbenchCatalyst } from '../rareWorkbench';
import { addPoe2RuneToItem, getPoe2RuneSocketCapacity } from './poe2RuneEditor';

describe('PoE 2 workbench and equipment', () => {
  it('uses active socket modifiers and preserves capacity when a rune is added', () => {
    const raw = 'Rarity: UNIQUE\nGreymake\nBrimmed Helm\nVariant: Old\nVariant: Current\nImplicits: 0\n{variant:2}Has 4 Augment Sockets';
    const helm = (variant: number) => parseItemText(raw, 'helm', 'poe2', { variant })!;
    expect([1, 2, 1].map(v => getPoe2RuneSocketCapacity('Helmet', helm(v)).currentSockets)).toEqual([0, 4, 0]);
    expect(addPoe2RuneToItem(helm(2), 'Helmet', 'Desert Rune').sockets).toBe('S S S S');
    expect(getPoe2RuneSocketCapacity('Helmet', { ...helm(2), sockets: 'S S' }).currentSockets).toBe(2);
    expect(getPoe2RuneSocketCapacity('Helmet', { ...helm(2), socketCount: undefined }).currentSockets).toBe(4);
  });

  it('clears the live catalyst quality and drops stale quality on import and export', () => {
    const cleared = selectWorkbenchCatalyst({ catalyst: 'Flesh', catalystQuality: 17 }, '');
    expect(cleared).toEqual({ catalyst: '', catalystQuality: 0 });
    expect(selectWorkbenchCatalyst(cleared, 'Flesh').catalystQuality).toBe(20);
    const item = parseItemText('Rarity: RARE\nTest\nGold Ring\nCatalystQuality: 17\nImplicits: 0\n+10 to Strength', 'r', 'poe2')!;
    expect(item.catalystQuality).toBeUndefined();
    expect(formatItemToPobText({ ...item, catalystQuality: 17 }, 'poe2')).not.toContain('CatalystQuality');
  });

  it.each([['en', 'Fire Damage'], ['zh-CN', '火焰伤害'], ['zh-TW', '火焰傷害']] as const)(
    'labels a single element in %s and groups multiple elements', (locale, label) => {
      const item = parseItemText('Rarity: RARE\nTest\nShort Bow\nPhysical Damage: 1-2\nFire Damage: 3-8\nAttacks per Second: 1.5\nImplicits: 0', 'w', 'poe2')!;
      expect(buildPaperdollHoverPreviewModel(item, 'poe2', locale).stats).toContain(label + ': 3–8');
      item.weaponStats!.elementalDamage!.Cold = [4, 7];
      expect(buildPaperdollHoverPreviewModel(item, 'poe2', 'en').stats).toContain('Elemental Damage: 3–8, 4–7');
    });
});

describe('Craft base search', () => {
  const ctx: CraftDataContext = { meta: {} as CraftDataContext['meta'],
    mods: [], modById: new Map(), essences: [], essenceById: new Map(), bases: {
    'Ruby Ring': { itemType: 'Ring', implicit: '+(20-30)% to Fire Resistance', req: { level: 8 } },
    'Amethyst Ring': { itemType: 'Ring', implicit: '+12% to Chaos Resistance', req: { level: 1 } },
    'Thawing Charm': { itemType: 'Charm', implicit: 'Used when you become Frozen' },
    'Ultimate Life Flask': { itemType: 'Life Flask' },
  } };
  const index = indexCraftBases(ctx, 'en');
  const search = (query: string) => filterCraftBases(index, query, cls => cls === 'Ring').map(r => r.enName);

  it('sorts scoped results alphabetically before limiting', () => {
    expect(search('')).toEqual(['Amethyst Ring', 'Ruby Ring']);
  });

  it.each([
    ['ruby fire resistance', 'Ruby Ring'], ['火焰抗性', 'Ruby Ring'],
    ['immune to freeze', 'Thawing Charm'], ['免疫冰冻', 'Thawing Charm'], ['免疫冰凍', 'Thawing Charm'],
    ['recovers 920', 'Ultimate Life Flask'], ['恢复 920', 'Ultimate Life Flask'], ['恢復 920', 'Ultimate Life Flask'],
  ])('matches %s across categories', (query, name) => expect(search(query)).toEqual([name]));
});
