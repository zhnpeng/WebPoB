import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { buildCraftDataContext, exportCraftingItemToCore, type CraftDataContext } from '@webpob/craft';
import {
  getUniquesForGame, registerBaseItems, registerCraftMeta, registerItemMods,
  registerLocaleOverlay, registerPoe2RunesData, registerUniques,
} from '@webpob/data';
import { bootstrapWorkbench, searchCraftUniques } from '../../components/poe2/CraftingSimulatorTab';
import { resolveLocalizedItemDisplay } from '../itemDisplayName';
import { matchesUniqueLibrarySearch } from '../itemSlotRules';
import {
  getUniqueVariantOptions, saveUnique, setDivineRoll, uniqueEntry, uniqueModShape, uniqueRolls,
} from './uniqueWorkbench';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL('../../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  registerPoe2RunesData(read('runes'));
  registerUniques(read('uniques'));
  registerLocaleOverlay('poe2', 'zh-TW', read('i18n-zh-TW'));
  ctx = buildCraftDataContext()!;
});

const charge = 'Gain a random Charge on reaching Maximum Rage, no more than once every 5.72 seconds';
const glory = "+10 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds";
const mutation = 'UniqueMutatedVaalMaximumRagePerGlorySkillUsed';
const runes = ['Perfect Glacial Rune', 'Perfect Storm Rune'];
const resistances = ['+22% to Cold Resistance', '+22% to Lightning Resistance'];
function hateforge(verb = 'Gain') {
  return parseItemText([
    'Rarity: UNIQUE', 'Hateforge', 'Moulded Mitts', 'Quality: 20', 'Sockets: S S',
    ...runes.map(rune => 'Rune: ' + rune), 'Implicits: 2', ...resistances.map(line => '{rune}' + line),
    '318% increased Armour', verb + ' 4 Rage on Hit', charge, '{mutated}' + glory, '+8 to Maximum Rage', 'Corrupted',
  ].join('\n'), undefined, 'poe2')!;
}

describe('Issue 79 – Moulded Mitts uniques', () => {
  it.each([
    ['Hateforge', '仇恨熔炉', '怨恨鍛造'],
    ["Atziri's Acuity", '阿兹里的捷思', '阿茲里的捷思'],
  ])('resolves %s from either client language without guessing from the shared base', (en, cn, tw) => {
    for (const [name, baseName] of [[cn, '铸锻护手'], [tw, '鑄模長手套']] as const) {
      const item = { ...hateforge(), name, baseName, nameZh: undefined, nameZhTw: undefined,
        baseNameZh: undefined, baseNameZhTw: undefined };
      expect(uniqueEntry(item)?.en).toBe(en);
      expect(resolveLocalizedItemDisplay(item, 'en', 'poe2')).toMatchObject({ displayName: en, displayBase: 'Moulded Mitts' });
      expect(resolveLocalizedItemDisplay(item, 'zh-CN', 'poe2')).toMatchObject({ displayName: cn, displayBase: '铸锻护手' });
      expect(resolveLocalizedItemDisplay(item, 'zh-TW', 'poe2')).toMatchObject({ displayName: tw, displayBase: '鑄模長手套' });
    }
  });

  it.each(['zh-CN', 'zh-TW'] as const)('searches official names and cross-script aliases in both %s pickers', locale => {
    const mitts = getUniquesForGame('poe2').filter(u => u.b === 'Moulded Mitts');
    const detached = { ...mitts.find(u => u.en === 'Hateforge')!, zhTw: undefined };
    expect(matchesUniqueLibrarySearch(detached, '怨恨锻造')).toBe(true);
    const names = ['Hateforge', "Atziri's Acuity"];
    for (const query of ['Hateforge', '仇恨熔炉', '怨恨鍛造', '怨恨锻造', '鑄模長手套', '铸模长手套']) {
      const expected = query.endsWith('手套') ? names : ['Hateforge'];
      expect(mitts.filter(u => matchesUniqueLibrarySearch(u, query)).map(u => u.en).sort(), query).toEqual([...expected].sort());
      expect(searchCraftUniques(ctx, locale, query).map(u => u.enName).sort(), query).toEqual([...expected].sort());
    }
  });

  it('keeps the selected templates when opening the equipped item in the simulator', () => {
    const item = hateforge('Grants');
    const { craftState } = bootstrapWorkbench(ctx, { slot: 'Gloves', item }, 'Gloves', undefined, () => '');
    expect(craftState.variantId).toBe('variant-2');
    expect(craftState.uniqueExplicits?.[1]?.template).toBe('Gain (3-6) Rage on Hit');
    expect(craftState.uniqueExplicits?.[3]).toMatchObject({ cultivatedModId: mutation, baselineIndex: 3 });
    const exported = exportCraftingItemToCore(craftState);
    expect(saveUnique(exported).explicits).toEqual(expect.arrayContaining(['318% increased Armour', charge]));
  });

  it.each(['Gain', 'Grants'])('retains the current variant and exact rolls with "%s 4 Rage on Hit"', verb => {
    const item = hateforge(verb);
    expect(uniqueModShape(verb + ' 4 Rage on Hit')).toBe(uniqueModShape('Gain (3-6) Rage on Hit'));
    expect(getUniqueVariantOptions('poe2', item)?.currentVariantId).toBe('variant-2');
    const rows = uniqueRolls(item);
    const explicit = rows.filter(row => !row.implicit);
    expect(explicit[0]?.roll).toBeCloseTo(.18);
    expect(explicit[1]?.roll).toBeCloseTo(1 / 3);
    expect(explicit[2]?.roll).toBeCloseTo((5.72 - 3) / 3);
    expect(explicit[3]).toMatchObject({ cultivatedModId: mutation, baselineIndex: 3 });
    const saved = saveUnique(item, rows);
    expect(saved.runes).toEqual(runes);
    expect(uniqueRolls(saved).filter(row => row.rune).map(row => row.text)).toEqual(resistances);
    expect(saved.modLines?.find(m => m.mutated)).toMatchObject({ cultivatedModId: mutation });
    expect(resolveLocalizedItemDisplay(saved, 'zh-TW', 'poe2')).toMatchObject({
      displayName: '怨恨鍛造', displayBase: '鑄模長手套',
    });
    for (const candidate of [saved, parseItemText(saved.rawText!, undefined, 'poe2')!]) {
      expect(getUniqueVariantOptions('poe2', candidate)?.currentVariantId).toBe('variant-2');
      expect(uniqueRolls(candidate).filter(row => !row.implicit).map(row => row.text)).toEqual([
        '318% increased Armour', expect.stringMatching(/^(Gain|Grants) 4 Rage on Hit$/), charge, glory, '+8 to Maximum Rage',
      ]);
    }
    const rerolled = saveUnique(saved, uniqueRolls(saved).map(row => setDivineRoll(row, .25)));
    expect(rerolled.explicits).toContain(charge.replace('5.72', '3.75'));
    expect(rerolled.explicits).toContain('325% increased Armour');
  });

  it('uses roll bounds when a line is localized and prefers the catalog default on a tie', () => {
    const item = { ...hateforge(), rawText: undefined, modLines: undefined, variant: undefined, selectedVariant: undefined };
    const selected = (...explicits: string[]) => getUniqueVariantOptions('poe2', { ...item, explicits })?.currentVariantId;
    expect(selected('318% increased Armour', '擊中時獲得 4 層盛怒', charge, '{mutated}' + glory, '+8 to Maximum Rage')).toBe('variant-2');
    expect(selected('72% increased Armour', charge, '{mutated}' + glory, '+8 to Maximum Rage')).toBe('variant-1');
    expect(selected(charge, '+8 to Maximum Rage')).toBe('variant-2');
    expect(getUniqueVariantOptions('poe2', { ...hateforge(), selectedVariant: 1 })?.currentVariantId).toBe('variant-2');
  });
});

it('keeps a complete rolled historical variant whose stats are a subset of the current variant', () => {
  const item = parseItemText([
    'Rarity: UNIQUE', "Tetzlapokal's Desire", 'Votive Raiment', 'Implicits: 0',
    '111% increased Energy Shield', '+22 to Strength', '+18% to Chaos Resistance', 'Life Recharges',
  ].join('\n'), undefined, 'poe2')!;
  expect(getUniqueVariantOptions('poe2', item)?.currentVariantId).toBe('variant-1');
});
