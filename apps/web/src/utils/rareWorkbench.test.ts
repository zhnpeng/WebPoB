import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import * as data from '@webpob/data';
import type { EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import { localizeStatLine } from '@webpob/i18n';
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
  localizeWorkbenchPreview,
  matchesLoadEquippedRequest,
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

function loadOfficialWorkbenchFixtures(game: GameId) {
  const read = (name: string) =>
    JSON.parse(readFileSync(fileURLToPath(new URL(
      `../../public/data/${game}-${name}.json`, import.meta.url,
    )), 'utf8'));
  data.registerBaseItems(read('bases'));
  data.registerCraftMods(read('craft-mods'));
}

function buildLoadedItem(item: Item, slot: EquipmentSlotId, game: GameId) {
  const baseEntry = data.getBaseItemStats(item.baseName, 0, game);
  expect(baseEntry?.craftTags?.length).toBeGreaterThan(0);
  const loaded = loadEquippedItemIntoWorkbench(item, game, slot, baseEntry);
  const affixes = [...loaded.prefixes, ...loaded.suffixes].filter((affix) => affix !== null);
  const crafted = buildCraftedRareItem({ ...loaded, slot, baseEntry, affixes });
  return { loaded, affixes, crafted };
}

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
    const loaded = loadEquippedItemIntoWorkbench({ ...item, catalyst: 'Prismatic' }, 'poe2', 'Belt', belt);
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
      catalyst: 'Prismatic',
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
        catalyst: '',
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
        catalyst: '',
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
    vi.spyOn(data, 'queryCraftModFamilies').mockImplementation(({ kind }) =>
      kind === 'prefix' ? [hybrid] : [],
    );
    const source = {
      ...item,
      catalyst: '',
      explicits: ['+105 to maximum Life', '+49 to maximum Mana'],
    };
    const loaded = loadEquippedItemIntoWorkbench(source, 'poe2', 'Belt');
    expect(loaded.prefixes.filter(Boolean)).toHaveLength(1);
    expect(loaded.preservedCustomExplicits).toEqual([]);
    const rerolled = switchAffixTier(loaded.prefixes[0]!, hybrid, 'hybrid2');
    expect(rerolled.roll).toBe(70);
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
        affixes: [rerolled],
      }).explicits,
    ).toEqual(['+87 to maximum Life', '+27 to maximum Mana']);
    const incomplete = loadEquippedItemIntoWorkbench(
      { ...source, explicits: ['+105 to maximum Life'] },
      'poe2',
      'Belt',
    );
    expect(incomplete.prefixes.filter(Boolean)).toHaveLength(0);
    expect(incomplete.preservedCustomExplicits).toEqual(['+105 to maximum Life']);

    const mixedProvenance = ['{fractured}+105 to maximum Life', '+49 to maximum Mana'];
    const mixed = loadEquippedItemIntoWorkbench(
      { ...source, explicits: mixedProvenance },
      'poe2',
      'Belt',
    );
    expect(mixed.prefixes.filter(Boolean)).toHaveLength(0);
    expect(mixed.preservedCustomExplicits).toEqual(mixedProvenance);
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
  it('accepts a load request only for the originally selected slot and item', () => {
    const request = { id: 1, slot: 'Belt', itemId: item.id } as const;
    expect(matchesLoadEquippedRequest(request, 'Belt', item.id)).toBe(true);
    expect(matchesLoadEquippedRequest(request, 'Ring 1', item.id)).toBe(false);
    expect(matchesLoadEquippedRequest(request, 'Belt', 'replacement')).toBe(false);
    expect(matchesLoadEquippedRequest(request, 'Belt', undefined)).toBe(false);
    expect(matchesLoadEquippedRequest(null, 'Belt', item.id)).toBe(false);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)(
    'localizes wrapped sentences and separate hybrid stats in %s',
    (locale) => {
      const wrapped = '(15-25)% chance when collecting an Elemental Infusion to gain an';
      const continuation = 'additional Elemental Infusion of the same type';
      expect(localizeWorkbenchPreview(wrapped + '\n' + continuation, locale)).toBe(
        localizeStatLine(wrapped + ' ' + continuation, locale),
      );
      const spirit = '37% increased Spirit';
      const mana = '+44 to maximum Mana';
      expect(localizeWorkbenchPreview(spirit + '\n' + mana, locale)).toBe(
        [spirit, mana].map((line) => localizeStatLine(line, locale)).join(' / '),
      );
    },
  );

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

describe('loading real craft registry items', () => {
  it('recovers a catalyst-scaled life roll and keeps it exact after PoB export and import', () => {
    loadOfficialWorkbenchFixtures('poe1');
    const parsed = parseItemText([
      'Rarity: RARE',
      'Test Ring',
      'Amethyst Ring',
      'Catalyst: Fertile',
      'CatalystQuality: 20',
      '{tags:life}+88 to maximum Life',
    ].join('\n'));
    expect(parsed?.explicits).toEqual(['+105 to maximum Life']);
    const { loaded, affixes, crafted } = buildLoadedItem(parsed!, 'Ring 1', 'poe1');
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(affixes).toHaveLength(1);
    expect(serializeWorkbenchAffix(affixes[0]!)).toBe('+88 to maximum Life');
    expect(crafted.explicits).toEqual(parsed!.explicits);
    expect(parseItemText(formatItemToPobText(crafted))?.explicits).toEqual(parsed!.explicits);
    expect(crafted.catalyst).toBeUndefined();
    expect(crafted.catalystQuality).toBeUndefined();

    const special = { ...parsed!, explicits: ['+999 to maximum Life'] };
    const custom = buildLoadedItem(special, 'Ring 1', 'poe1');
    expect(custom.affixes).toEqual([]);
    expect(custom.loaded.preservedCustomExplicits).toEqual(special.explicits);
    expect(custom.crafted.explicits).toEqual(special.explicits);
  });

  it('loads the Rattling Sceptre spirit and mana hybrid into one prefix', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const sceptre: Item = {
      id: 'test-sceptre',
      name: 'Test Sceptre',
      baseName: 'Rattling Sceptre',
      slotType: 'Weapon 1',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['37% increased Spirit', '+44 to maximum Mana'],
    };
    const { loaded, affixes, crafted } = buildLoadedItem(sceptre, 'Weapon 1', 'poe2');
    expect(affixes).toHaveLength(1);
    expect(loaded.prefixes[0]?.tierId).toBe('LocalIncreasedSpiritAndMana7');
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(crafted.explicits).toEqual(sceptre.explicits);
  });

  it('loads a desecrated Sapphire Ring prefix with its provenance', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const ring: Item = {
      id: 'test-ring',
      name: 'Test Ring',
      baseName: 'Sapphire Ring',
      slotType: 'Ring 1',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['{desecrated}20% increased Attack Damage while on Low Life'],
    };
    const { loaded, crafted } = buildLoadedItem(ring, 'Ring 1', 'poe2');
    expect(loaded.prefixes[0]).toMatchObject({ pool: 'abyss', desecrated: true });
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(crafted.explicits).toEqual(ring.explicits);

    const fractured = buildLoadedItem({
      ...ring,
      explicits: ['{desecrated}{fractured}{tags:attack}20% increased Attack Damage while on Low Life'],
    }, 'Ring 1', 'poe2');
    expect(fractured.loaded.prefixes[0]).toMatchObject({ fractured: true, desecrated: true });
    expect(fractured.crafted.explicits).toEqual([
      '{desecrated}{fractured}20% increased Attack Damage while on Low Life',
    ]);
  });

  it('recovers crafted/desecrated/fractured provenance through the normal parseItemText import path', () => {
    loadOfficialWorkbenchFixtures('poe1');
    const poe1Parsed = parseItemText([
      'Rarity: RARE',
      'Bench Band',
      'Amethyst Ring',
      'Implicits: 1',
      '+20% to Chaos Resistance',
      '{crafted}+32% to Fire Resistance',
      '{fractured}+75 to maximum Life',
    ].join('\n'), 'poe1-prov', 'poe1');
    expect(poe1Parsed).not.toBeNull();
    // parseItemText strips brace tags from explicits, keeping them in rawText
    expect(poe1Parsed!.explicits).toEqual(['+32% to Fire Resistance', '+75 to maximum Life']);
    const poe1Res = buildLoadedItem(poe1Parsed!, 'Ring 1', 'poe1');
    expect(poe1Res.loaded.preservedCustomExplicits).toEqual([]);
    expect(poe1Res.loaded.suffixes[0]).toMatchObject({ pool: 'crafted', crafted: true });
    expect(poe1Res.loaded.prefixes[0]).toMatchObject({ fractured: true });
    expect(poe1Res.crafted.explicits).toContain('{crafted}+32% to Fire Resistance');
    expect(poe1Res.crafted.explicits).toContain('{fractured}+75 to maximum Life');

    // Re-importing the formatted PoB text still recovers provenance cleanly
    const reimported = parseItemText(formatItemToPobText(poe1Res.crafted, 'poe1'), 'poe1-rt', 'poe1');
    const poe1Rt = buildLoadedItem(reimported!, 'Ring 1', 'poe1');
    expect(poe1Rt.loaded.suffixes[0]).toMatchObject({ pool: 'crafted', crafted: true });
    expect(poe1Rt.loaded.prefixes[0]).toMatchObject({ fractured: true });

    loadOfficialWorkbenchFixtures('poe2');
    const poe2Parsed = parseItemText([
      'Rarity: RARE',
      'Abyss Band',
      'Sapphire Ring',
      'Implicits: 1',
      '+25% to Cold Resistance',
      '{desecrated}20% increased Attack Damage while on Low Life',
      '{fractured}+70 to maximum Life',
    ].join('\n'), 'poe2-prov', 'poe2');
    expect(poe2Parsed).not.toBeNull();
    const poe2Res = buildLoadedItem(poe2Parsed!, 'Ring 1', 'poe2');
    expect(poe2Res.loaded.preservedCustomExplicits).toEqual([]);
    expect(poe2Res.loaded.prefixes[0]).toMatchObject({ pool: 'abyss', desecrated: true });
    expect(poe2Res.loaded.prefixes[1]).toMatchObject({ fractured: true });
    expect(poe2Res.crafted.explicits).toContain('{desecrated}20% increased Attack Damage while on Low Life');
    expect(poe2Res.crafted.explicits).toContain('{fractured}+70 to maximum Life');
  });

  it('hydrates wrapped Antler Focus Abyss Elemental Infusion suffix after parseItemText joins the sentence', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const parsedFocus = parseItemText([
      'Rarity: RARE',
      'Infusion Focus',
      'Antler Focus',
      'Implicits: 0',
      '{desecrated}20% chance when collecting an Elemental Infusion to gain an',
      'additional Elemental Infusion of the same type',
    ].join('\n'), 'poe2-focus', 'poe2');
    expect(parsedFocus).not.toBeNull();
    expect(parsedFocus!.explicits).toEqual([
      '20% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type',
    ]);
    const { loaded, affixes, crafted } = buildLoadedItem(parsedFocus!, 'Weapon 2', 'poe2');
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(affixes).toHaveLength(1);
    expect(loaded.suffixes[0]).toMatchObject({
      pool: 'abyss',
      group: 'ChanceToGainAdditionalInfusion',
      desecrated: true,
    });
    expect(crafted.explicits).toEqual([
      '{desecrated}20% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type',
    ]);
    // Verify Chinese previews have zero English fragments
    expect(localizeWorkbenchPreview(loaded.suffixes[0]!.template, 'zh-CN')).not.toMatch(/[A-Za-z]{3,}/);
    expect(localizeWorkbenchPreview(loaded.suffixes[0]!.template, 'zh-TW')).not.toMatch(/[A-Za-z]{3,}/);
  });

  it('hydrates catalyst-scaled ranged and fixed-value crafted affixes into the crafted pool without double-scaling', () => {
    loadOfficialWorkbenchFixtures('poe1');

    // 1. Legal PoE 1 Ring ranged craft (Master7: +(21-28)% Fire Res) under Prismatic Catalyst 20%
    const ringRanged = parseItemText([
      'Rarity: RARE',
      'Prismatic Bench Ring',
      'Amethyst Ring',
      'Catalyst: Prismatic',
      'CatalystQuality: 20',
      'Implicits: 1',
      '+20% to Chaos Resistance',
      '{crafted}{tags:resistance}+28% to Fire Resistance',
    ].join('\n'), 'poe1-cat-crafted-ring', 'poe1');
    expect(ringRanged?.explicits).toEqual(['+33% to Fire Resistance']);
    const ringRes = buildLoadedItem(ringRanged!, 'Ring 1', 'poe1');
    expect(ringRes.loaded.preservedCustomExplicits).toEqual([]);
    expect(ringRes.loaded.suffixes[0]).toMatchObject({
      pool: 'crafted',
      crafted: true,
      group: 'FireResistance',
    });
    expect(ringRes.crafted.explicits).toEqual(['{crafted}+33% to Fire Resistance']);
    expect(parseItemText(formatItemToPobText(ringRes.crafted, 'poe1'), 'poe1-cat-rt1', 'poe1')?.explicits).toEqual([
      '+33% to Fire Resistance',
    ]);

    // 2. Legal PoE 1 Ring fixed-value craft (-5 Mana Cost) under Fertile Catalyst 20% -> -6
    const ringFixed = parseItemText([
      'Rarity: RARE',
      'Fertile Bench Ring',
      'Amethyst Ring',
      'Catalyst: Fertile',
      'CatalystQuality: 20',
      'Implicits: 1',
      '+20% to Chaos Resistance',
      '{crafted}{tags:mana}Non-Channelling Skills have -5 to Total Mana Cost',
    ].join('\n'), 'poe1-cat-fixed-ring', 'poe1');
    expect(ringFixed?.explicits).toEqual(['Non-Channelling Skills have -6 to Total Mana Cost']);
    const fixedRes = buildLoadedItem(ringFixed!, 'Ring 1', 'poe1');
    expect(fixedRes.loaded.preservedCustomExplicits).toEqual([]);
    expect(fixedRes.loaded.prefixes[0]).toMatchObject({
      pool: 'crafted',
      crafted: true,
    });
    expect(fixedRes.crafted.explicits).toEqual([
      '{crafted}Non-Channelling Skills have -6 to Total Mana Cost',
    ]);
    expect(parseItemText(formatItemToPobText(fixedRes.crafted, 'poe1'), 'poe1-cat-rt2', 'poe1')?.explicits).toEqual([
      'Non-Channelling Skills have -6 to Total Mana Cost',
    ]);

    // 3. Legal PoE 1 Belt ranged craft (Master8: +(29-35)% Fire Res) under Prismatic Catalyst 20% -> +38%
    const beltCraft = parseItemText([
      'Rarity: RARE',
      'Prismatic Bench Belt',
      'Heavy Belt',
      'Catalyst: Prismatic',
      'CatalystQuality: 20',
      'Implicits: 1',
      '+30 to Strength',
      '{crafted}{tags:resistance}+32% to Fire Resistance',
    ].join('\n'), 'poe1-cat-crafted-belt', 'poe1');
    expect(beltCraft?.explicits).toEqual(['+38% to Fire Resistance']);
    const beltRes = buildLoadedItem(beltCraft!, 'Belt', 'poe1');
    expect(beltRes.loaded.preservedCustomExplicits).toEqual([]);
    expect(beltRes.loaded.suffixes[0]).toMatchObject({
      pool: 'crafted',
      crafted: true,
      group: 'FireResistance',
    });
    expect(beltRes.crafted.explicits).toEqual(['{crafted}+38% to Fire Resistance']);
    expect(parseItemText(formatItemToPobText(beltRes.crafted, 'poe1'), 'poe1-cat-rt3', 'poe1')?.explicits).toEqual([
      '+38% to Fire Resistance',
    ]);
  });
});
