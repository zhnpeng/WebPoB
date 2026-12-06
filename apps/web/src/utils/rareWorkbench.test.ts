import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as data from '@webpob/data';
import type { Item, Locale } from '@webpob/core';
import type { BaseItemStatsEntry, CraftModFamily, CraftModPoolId } from '@webpob/data';
import {
  buildCraftedRareItem,
  createActiveAffixFromFamily,
  filterBasesForWorkbenchSlot,
  getCraftPoolLabel,
  getDefaultSlotsForBase,
  getExplicitPoolsForGame,
  getFallbackFamiliesForSlot,
  loadEquippedItemIntoWorkbench,
  serializeWorkbenchAffix,
  setSlotAffix,
  switchAffixTier,
} from './rareWorkbench';
import { RareWorkbenchPanel } from '../components/RareWorkbenchPanel';
import { useWebPobStore } from '../store/useWebPobStore';
import * as webStore from '../store/useWebPobStore';

const life: CraftModFamily = {
  id: 'base:prefix:life',
  pool: 'base',
  kind: 'prefix',
  group: 'life',
  weightKeys: ['belt'],
  modTags: ['life'],
  tiers: [
    {
      id: 'life1',
      tier: 1,
      ilvl: 84,
      template: '+(100-110) to maximum Life',
      affix: 'Healthy',
    },
    {
      id: 'life2',
      tier: 2,
      ilvl: 64,
      template: '+(80-90) to maximum Life',
      affix: 'Strong',
    },
    {
      id: 'life3',
      tier: 3,
      ilvl: 44,
      template: '+(60-70) to maximum Life',
      affix: 'Stout',
    },
  ],
};
const belt: BaseItemStatsEntry = {
  itemType: 'Belt',
  implicit: '+(25-40) to maximum Life',
};
const item: Item = {
  id: 'source',
  name: 'Test Belt',
  baseName: 'Leather Belt',
  slotType: 'Belt',
  rarity: 'RARE',
  quality: 12,
  catalyst: 'Fertile',
  catalystQuality: 15,
  sockets: 'S S',
  runes: ['Iron Rune', 'Iron Rune'],
  implicits: ['+30 to maximum Life'],
  explicits: ['+105 to maximum Life', 'Special modifier with no craft family'],
};
afterEach(() => vi.restoreAllMocks());

describe('workbench pools and localization', () => {
  it('offers game-specific explicit pools with corruption kept separate', () => {
    expect(getExplicitPoolsForGame('poe2')).toEqual(['base', 'abyss', 'breach', 'essence']);
    expect(getExplicitPoolsForGame('poe1')).toEqual(['base', 'crafted', 'essence', 'influence']);
  });
  it.each<[CraftModPoolId | 'all', string, string, string]>([
    ['all', 'All Pools', '全部词缀池', '全部詞綴池'],
    ['base', 'Base', '基础词缀', '基礎詞綴'],
    ['abyss', 'Abyss', '深渊词缀', '深淵詞綴'],
    ['breach', 'Breach', '裂隙词缀', '裂隙詞綴'],
    ['essence', 'Essence', '精华词缀', '精華詞綴'],
    ['crafted', 'Crafted', '工艺台词缀', '工藝台詞綴'],
    ['influence', 'Influence', '势力词缀', '勢力詞綴'],
    ['corrupted', 'Corrupted', '腐化基底', '腐化基底'],
  ])('localizes %s in all three locales for both games', (pool, en, cn, tw) => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const [locale, label] of [
        ['en', en],
        ['zh-CN', cn],
        ['zh-TW', tw],
      ] as [Locale, string][]) {
        expect(getCraftPoolLabel(pool, locale, game)).toBe(label);
      }
    }
  });
});

describe('structured slots and tier selection', () => {
  it('defaults to T1 at 50% and preserves roll and crafted marking when selecting T3', () => {
    const active = createActiveAffixFromFamily(life);
    expect(active).toMatchObject({
      familyId: life.id,
      pool: 'base',
      group: 'life',
      tierId: 'life1',
      tierNumber: 1,
      ilvl: 84,
      roll: 50,
      crafted: false,
    });
    const next = switchAffixTier({ ...active, roll: 76, crafted: true }, life, 'life3');
    expect(next).toMatchObject({
      tierId: 'life3',
      tierNumber: 3,
      ilvl: 44,
      template: '+(60-70) to maximum Life',
      affixName: 'Stout',
      roll: 76,
      crafted: true,
    });
    expect(active.tierId).toBe('life1');
    expect(switchAffixTier(active, life, 'missing')).toBe(active);
  });
  it('clamps rolls, defaults invalid tier indexes, and marks craft-pool affixes', () => {
    expect(createActiveAffixFromFamily(life, 50, 120)).toMatchObject({
      tierNumber: 1,
      roll: 100,
    });
    expect(createActiveAffixFromFamily({ ...life, pool: 'crafted' }, 0, -1)).toMatchObject({
      roll: 0,
      crafted: true,
    });
    expect(createActiveAffixFromFamily(life, 0, NaN).roll).toBe(50);
  });
  it('keeps exactly three immutable slots, clearing without shifting other positions', () => {
    const original = [null, createActiveAffixFromFamily(life), null];
    const next = setSlotAffix(original, 2, createActiveAffixFromFamily(life, 2));
    expect(next).toHaveLength(3);
    expect(original[2]).toBeNull();
    expect(setSlotAffix(next, 1, null)).toEqual([null, null, next[2]]);
    expect(setSlotAffix([], 0, original[1]!)).toEqual([original[1], null, null]);
    expect(setSlotAffix(next, 3, null)).toEqual(next);
    expect(setSlotAffix(next, -1, null)).toEqual(next);
  });
  it('converts the legacy pool to usable explicit families', () => {
    const families = getFallbackFamiliesForSlot('Belt', 'prefix');
    expect(families.length).toBeGreaterThan(0);
    expect(families.every((family) => family.kind === 'prefix' && family.pool === 'base')).toBe(
      true,
    );
    expect(serializeWorkbenchAffix(createActiveAffixFromFamily(families[0]!))).toBe(
      '+85 to maximum Life',
    );
    expect(
      getFallbackFamiliesForSlot('Weapon 1', 'suffix').some((family) => family.id === 'ws_aspd'),
    ).toBe(true);
  });
});

describe('crafted serialization', () => {
  it('emits every line of multi-stat crafted affixes with its own crafted marker', () => {
    const affix = createActiveAffixFromFamily({
      ...life,
      pool: 'crafted',
      tiers: [
        {
          id: 'hybrid',
          tier: 1,
          ilvl: 1,
          template: '+(10-20) to maximum Life\n+(30-40) to maximum Mana',
        },
      ],
    });
    expect(serializeWorkbenchAffix(affix)).toBe(
      '{crafted}+15 to maximum Life\n{crafted}+35 to maximum Mana',
    );
    const result = buildCraftedRareItem({
      baseName: 'Leather Belt',
      slot: 'Belt',
      quality: 20,
      affixes: [affix],
      preservedCustomExplicits: ['Special modifier'],
      sockets: 'S S',
      runes: ['Iron Rune', 'Iron Rune'],
    });
    expect(result.explicits).toEqual([
      '{crafted}+15 to maximum Life',
      '{crafted}+35 to maximum Mana',
      'Special modifier',
    ]);
    expect(result.sockets).toBe('S S');
    expect(result.runes).toEqual(['Iron Rune', 'Iron Rune']);
    expect(result.name.startsWith('Crafted ')).toBe(true);
  });
  it('replaces native base implicits with corruption and retains non-base enchantments', () => {
    const result = buildCraftedRareItem({
      baseName: 'Leather Belt',
      baseEntry: belt,
      slot: 'Belt',
      quality: 20,
      affixes: [],
      preservedImplicits: ['+30 to maximum Life', 'Enchant: Special modifier'],
      corruptedImplicit: {
        familyId: 'corrupted:res',
        tierId: 'c1',
        group: 'res',
        template: '+(10-20)% to Fire Resistance',
        tags: [],
        roll: 100,
      },
    });
    expect(result.corrupted).toBe(true);
    expect(result.implicits).toEqual(['Enchant: Special modifier', '+20% to Fire Resistance']);
  });
  it('distinguishes intentionally empty loaded implicits from default fresh implicits', () => {
    const common = {
      baseName: 'Leather Belt',
      baseEntry: belt,
      slot: 'Belt' as const,
      quality: 20,
      affixes: [],
    };
    expect(buildCraftedRareItem(common).implicits).toEqual([belt.implicit]);
    expect(buildCraftedRareItem({ ...common, preservedImplicits: [] }).implicits).toEqual([]);
  });
});

describe('loading equipped items without losing stats', () => {
  it('hydrates official affixes and preserves unmatched lines, sockets, duplicate runes, quality and catalysts', () => {
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    const match = vi
      .spyOn(data, 'matchItemModLineToCraftFamily')
      .mockImplementation((line) =>
        line === '+105 to maximum Life'
          ? { family: life, tier: life.tiers[0]!, roll: 50, crafted: false }
          : null,
      );
    const loaded = loadEquippedItemIntoWorkbench(item, 'poe2', 'Belt', belt);
    expect(loaded.prefixes).toHaveLength(3);
    expect(loaded.suffixes).toEqual([null, null, null]);
    expect(loaded.prefixes[0]).toMatchObject({
      familyId: life.id,
      tierId: 'life1',
      roll: 50,
    });
    expect(loaded.preservedCustomExplicits).toEqual(['Special modifier with no craft family']);
    expect(loaded).toMatchObject({
      quality: 12,
      catalyst: 'Fertile',
      catalystQuality: 15,
      preservedSockets: 'S S',
      preservedRunes: ['Iron Rune', 'Iron Rune'],
      sourceItemName: 'Test Belt',
    });
    expect(loaded.preservedImplicits).toEqual(item.implicits);
    expect(match).toHaveBeenCalledWith('+105 to maximum Life', {
      game: 'poe2',
      slot: 'Belt',
      baseEntry: belt,
    });
    expect(loaded.preservedRunes).not.toBe(item.runes);
  });
  it('loads legacy fallback matches before official data is available', () => {
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(false);
    vi.spyOn(data, 'matchItemModLineToCraftFamily').mockReturnValue(null);
    const loaded = loadEquippedItemIntoWorkbench(
      {
        ...item,
        explicits: [
          '+85 to maximum Life',
          '{crafted}+45% to Fire Resistance',
          '+99999 to maximum Life',
        ],
      },
      'poe1',
      'Belt',
    );
    expect(loaded.prefixes[0]?.defId).toBe('xp_life');
    expect(loaded.suffixes[0]).toMatchObject({
      defId: 'xs_fire_res',
      crafted: true,
    });
    expect(loaded.preservedCustomExplicits).toEqual(['+99999 to maximum Life']);
  });
  it('preserves duplicate groups and overflow instead of dropping or overwriting mods', () => {
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'matchItemModLineToCraftFamily').mockImplementation((line) => ({
      family: {
        ...life,
        id: line,
        group: line === '+106 to maximum Life' ? '+105 to maximum Life' : line,
      },
      tier: life.tiers[0]!,
      roll: 50,
      crafted: false,
    }));
    const loaded = loadEquippedItemIntoWorkbench(
      {
        ...item,
        explicits: [
          '+105 to maximum Life',
          '+106 to maximum Life',
          '+107 to maximum Life',
          '+108 to maximum Life',
          '+109 to maximum Life',
        ],
      },
      'poe2',
      'Belt',
    );
    expect(loaded.prefixes.filter(Boolean)).toHaveLength(3);
    expect(loaded.preservedCustomExplicits).toEqual([
      '+106 to maximum Life',
      '+109 to maximum Life',
    ]);
  });
  it('claims multi-line hybrids once and keeps independent rolls exact across crafting and tier changes', () => {
    const hybrid: CraftModFamily = {
      ...life,
      tiers: [
        {
          id: 'hybrid1',
          tier: 1,
          ilvl: 84,
          template: '+(100-110) to maximum Life\n+(40-50) to maximum Mana',
        },
        {
          id: 'hybrid2',
          tier: 2,
          ilvl: 60,
          template: '+(80-90) to maximum Life\n+(20-30) to maximum Mana',
        },
      ],
    };
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'matchItemModLineToCraftFamily').mockReturnValue({
      family: hybrid,
      tier: hybrid.tiers[0]!,
      roll: 50,
      crafted: false,
    });
    const source = {
      ...item,
      catalyst: '',
      explicits: ['+105 to maximum Life', '+49 to maximum Mana'],
    };
    const loaded = loadEquippedItemIntoWorkbench(source, 'poe2', 'Belt');
    expect(loaded.prefixes.filter(Boolean)).toHaveLength(1);
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(
      buildCraftedRareItem({
        baseName: item.baseName,
        slot: 'Belt',
        quality: 0,
        affixes: [loaded.prefixes[0]!],
      }).explicits,
    ).toEqual(source.explicits);
    expect(
      buildCraftedRareItem({
        baseName: item.baseName,
        slot: 'Belt',
        quality: 0,
        affixes: [switchAffixTier(loaded.prefixes[0]!, hybrid, 'hybrid2')],
      }).explicits,
    ).toEqual(['+85 to maximum Life', '+25 to maximum Mana']);
    const incomplete = loadEquippedItemIntoWorkbench(
      { ...source, explicits: ['+105 to maximum Life'] },
      'poe2',
      'Belt',
    );
    expect(incomplete.prefixes.filter(Boolean)).toHaveLength(0);
    expect(incomplete.preservedCustomExplicits).toEqual(['+105 to maximum Life']);
  });
  it('recognizes corruption only on corrupted items and preserves other implicits', () => {
    const corrupted: CraftModFamily = {
      ...life,
      id: 'corrupt',
      pool: 'corrupted',
      kind: 'corrupted',
    };
    const matcher = vi
      .spyOn(data, 'matchItemModLineToCraftFamily')
      .mockImplementation((line, opts) =>
        opts.kind === 'corrupted' && line === '+105 to maximum Life'
          ? {
              family: corrupted,
              tier: life.tiers[0]!,
              roll: 50,
              crafted: false,
            }
          : null,
      );
    const source = {
      ...item,
      corrupted: true,
      explicits: [],
      implicits: ['Enchant: extra', '+105 to maximum Life'],
    };
    const loaded = loadEquippedItemIntoWorkbench(source, 'poe2', 'Belt');
    expect(loaded.corruptedImplicit).toMatchObject({
      familyId: 'corrupt',
      roll: 50,
    });
    expect(loaded.preservedImplicits).toEqual(['Enchant: extra']);
    matcher.mockClear();
    expect(
      loadEquippedItemIntoWorkbench({ ...source, corrupted: false }, 'poe2', 'Belt')
        .preservedImplicits,
    ).toEqual(source.implicits);
    expect(matcher).not.toHaveBeenCalled();
  });
});

describe('slot-specific bilingual base search', () => {
  const bases = [
    { name: 'Leather Belt', entry: belt },
    { name: 'Gold Ring', entry: { itemType: 'Ring' } },
    { name: 'Iron Hat', entry: { itemType: 'Helmet', armour: { armour: 10 } } },
    {
      name: 'Iron Boots',
      entry: { itemType: 'Boots', armour: { armour: 10 } },
    },
  ];
  it('uses exact slot metadata and searches localized and English labels case-insensitively', () => {
    const label = (name: string) => (name === 'Leather Belt' ? '皮革腰带' : name);
    for (const query of ['', 'leATHER', '腰带'])
      expect(
        filterBasesForWorkbenchSlot(bases, 'Belt', 'poe2', query, 'zh-CN', label).map(
          (base) => base.name,
        ),
      ).toEqual(['Leather Belt']);
    expect(
      filterBasesForWorkbenchSlot(bases, 'Helmet', 'poe1', '', 'en', (name) => name).map(
        (base) => base.name,
      ),
    ).toEqual(['Iron Hat']);
    expect(filterBasesForWorkbenchSlot(bases, 'Belt', 'poe2', 'Ring', 'en', label)).toEqual([]);
    expect(
      filterBasesForWorkbenchSlot(bases, 'Belt', 'poe2', '腰帶', 'zh-TW', () => '皮革腰帶'),
    ).toHaveLength(1);
  });
  it('falls back only for legacy entries without slot metadata', () => {
    const legacy = [
      { name: 'Legacy Ring', entry: {} },
      { name: 'Legacy Armour', entry: { armour: { armour: 10 } } },
    ];
    expect(filterBasesForWorkbenchSlot(legacy, 'Belt', 'poe1', '', 'en', (name) => name)).toEqual([
      legacy[0],
    ]);
    expect(filterBasesForWorkbenchSlot(bases, 'Gloves', 'poe2', '', 'en', (name) => name)).toEqual(
      [],
    );
  });
});

describe('workbench rendering contract', () => {
  it.each(['poe1', 'poe2'] as const)(
    'renders six fixed slots, separate corruption and game pools for %s',
    (game) => {
      const previous = useWebPobStore.getState();
      vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
        ...previous,
        build: data.getSampleBuild(game),
        locale: 'en',
      });
      const html = renderToStaticMarkup(
        createElement(RareWorkbenchPanel, {
          selectedSlot: 'Belt',
          allBases: [
            { name: 'Leather Belt', entry: belt },
            { name: 'Gold Ring', entry: { itemType: 'Ring' } },
          ],
          onEquipped: () => {},
          equippedItem: item,
          compact: true,
        }),
      );
      expect(html.match(/data-testid="workbench-prefix-slot-[012]"/g)).toHaveLength(3);
      expect(html.match(/data-testid="workbench-suffix-slot-[012]"/g)).toHaveLength(3);
      for (const id of [
        'rare-workbench',
        'workbench-prefix-list',
        'workbench-suffix-list',
        'workbench-equip-btn',
        'workbench-corrupted-slot',
        'workbench-load-equipped-btn',
      ]) {
        expect(html).toContain(`data-testid="${id}"`);
      }
      expect(html).toContain('(1 bases)');
      expect(html).not.toContain('xl:grid-cols-2');
      expect(html).toContain(game === 'poe1' ? 'value="crafted"' : 'value="abyss"');
      expect(html).not.toContain(game === 'poe1' ? 'value="abyss"' : 'value="crafted"');
      expect(html).not.toContain('value="corrupted"');
    },
  );
  it('shows official tier choices on the right of filled slots', () => {
    const previous = useWebPobStore.getState();
    vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
      ...previous,
      build: data.getSampleBuild('poe2'),
      locale: 'en',
    });
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'queryCraftModFamilies').mockImplementation(({ kind }) =>
      kind === 'prefix' ? [{ ...life, id: 'xp_life' }] : [],
    );
    const html = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Belt',
        allBases: [{ name: 'Leather Belt', entry: belt }],
        onEquipped: () => {},
      }),
    );
    expect(html).toContain('data-testid="workbench-slot-tier-prefix-0"');
    expect(html).toContain('value="life3"');
    expect(html).toContain('T3 · (60-70) (Lv.44)');
    expect(html).toContain('xl:grid-cols-2');
  });
  it('hydrates official base-specific T1 defaults via getDefaultSlotsForBase so tier selectors are ready immediately', () => {
    const bootsBase: BaseItemStatsEntry = {
      itemType: 'Boots',
      craftTags: ['boots', 'armour', 'dex_armour'],
      armour: { evasion: 180 },
    };
    const moveSpeed: CraftModFamily = {
      id: 'base:prefix:MovementVelocity',
      pool: 'base',
      kind: 'prefix',
      group: 'MovementVelocity',
      weightKeys: ['boots'],
      modTags: ['speed'],
      tiers: [
        { id: 'ms1', tier: 1, ilvl: 82, template: '(30-35)% increased Movement Speed' },
        { id: 'ms2', tier: 2, ilvl: 65, template: '(20-25)% increased Movement Speed' },
      ],
    };
    const bootLife: CraftModFamily = {
      ...life,
      id: 'base:prefix:IncreasedLife',
      group: 'IncreasedLife',
      weightKeys: ['boots'],
    };
    const bootFire: CraftModFamily = {
      id: 'base:suffix:FireResistance',
      pool: 'base',
      kind: 'suffix',
      group: 'FireResistance',
      weightKeys: ['boots'],
      modTags: ['resistance', 'elemental'],
      tiers: [
        { id: 'fr1', tier: 1, ilvl: 82, template: '+(42-48)% to Fire Resistance' },
      ],
    };
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'queryCraftModFamilies').mockImplementation(({ kind }) =>
      kind === 'prefix' ? [moveSpeed, bootLife] : kind === 'suffix' ? [bootFire] : [],
    );

    const defaults = getDefaultSlotsForBase('poe2', 'Boots', bootsBase);
    expect(defaults.prefixes[0]?.familyId).toBe('base:prefix:MovementVelocity');
    expect(defaults.prefixes[0]?.tierNumber).toBe(1);
    expect(defaults.prefixes[1]?.familyId).toBe('base:prefix:IncreasedLife');
    expect(defaults.prefixes[2]).toBeNull();
    expect(defaults.suffixes[0]?.familyId).toBe('base:suffix:FireResistance');
    expect(defaults.suffixes[1]).toBeNull();
  });
  it('honors a collapsed initial state without removing the bench root', () => {
    const html = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Belt',
        allBases: [{ name: 'Leather Belt', entry: belt }],
        onEquipped: () => {},
        defaultOpen: false,
      }),
    );
    expect(html).toContain('data-testid="rare-workbench"');
    expect(html).not.toContain('data-testid="workbench-prefix-list"');
  });
});
