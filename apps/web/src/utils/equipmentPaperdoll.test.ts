import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import { createEmptyBuild, registerBaseItems, registerUniques, type CompactBaseItemsPayload, type CompactUniquesPayload } from '@webpob/data';
import { importBuildFromCode } from '@webpob/codec';
import { registerOfficialItemTemplates } from '@webpob/i18n';
import { ItemIcon } from '../components/ItemIcon';
import { buildPaperdollHoverPreviewModel, EquipmentPaperdoll } from '../components/EquipmentPaperdoll';
import { markItemIconSheetErrorForTests, resetItemIconCatalogCacheForTests, resolveItemIcon, setItemIconCatalogForTests, type EquipmentPaperdollProps, type ItemIconCatalog } from './itemIcons';

const readData = <T,>(file: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'));
const catalogs = { poe1: readData<ItemIconCatalog>('item-icons/poe1.json'), poe2: readData<ItemIconCatalog>('item-icons/poe2.json') };
beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerBaseItems(readData<CompactBaseItemsPayload>(`${game}-bases.json`));
    registerUniques(readData<CompactUniquesPayload>(`${game}-uniques.json`));
  }
  registerOfficialItemTemplates(readData('i18n-item-templates.json'));
});
afterEach(resetItemIconCatalogCacheForTests);

const makeItem = (baseName: string, overrides: Partial<Item> = {}): Item => ({
  id: baseName, name: baseName, baseName, rarity: 'RARE', slotType: 'Any', quality: 0, implicits: [], explicits: [], ...overrides,
});

describe('paperdoll quality stats', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} prepends quality and catalyst quality in %s`, (locale) => {
      const ring = makeItem('Synthetic Ring', { quality: 20, catalyst: "Esh's", catalystQuality: 20 });
      const stats = buildPaperdollHoverPreviewModel(ring, game, locale).stats;
      expect(stats.slice(0, 2)).toEqual(locale === 'en' ? ['Quality: +20%', 'Quality (Lightning Modifiers): +20%'] : locale === 'zh-CN'
        ? ['品质: +20%', '品质（闪电词缀）: +20%'] : ['品質: +20%', '品質（閃電詞綴）: +20%']);
      if (locale !== 'en') {
        for (const catalyst of ["Esh's", 'Unknown future catalyst']) {
          for (const line of buildPaperdollHoverPreviewModel({ ...ring, catalyst }, game, locale).stats) {
            expect(line).toMatch(/[\u3400-\u9fff]/);
            expect(line).not.toMatch(/[a-z]/);
          }
        }
      }
      expect(buildPaperdollHoverPreviewModel({ ...ring, quality: 0, catalystQuality: 0 }, game, locale).stats).toEqual([]);
    });
  }
});

function scenario(game: GameId, locale: Locale): EquipmentPaperdollProps {
  const build = createEmptyBuild(game);
  build.tree.treeVersion = game === 'poe1' ? '3_30' : '0_5';
  build.activeWeaponSet = game === 'poe2' ? 2 : 1;
  const equipmentSlots: EquipmentSlotId[] = ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Ring 1', 'Amulet', 'Ring 2', 'Belt', 'Flask 1', 'Flask 2',
    ...(game === 'poe1' ? ['Flask 3', 'Flask 4', 'Flask 5', 'Ring 3', 'Graft 1', 'Graft 2'] as const : ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const)];
  const equip = (slot: EquipmentSlotId, item: Item) => { build.items[item.id] = item; build.equipped[slot] = item.id; };
  const weapon = makeItem(game === 'poe1' ? 'Vaal Axe' : 'Crude Bow', {
    nameZh: '测试武器', nameZhTw: '測試武器', baseNameZh: '测试武器', baseNameZhTw: '測試武器',
    weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5, weaponType: game === 'poe1' ? 'Axe' : 'Bow', twoHanded: true },
    runes: game === 'poe2' ? ['Iron Rune', 'Desert Rune'] : undefined,
  });
  equip(game === 'poe1' ? 'Weapon 1' : 'Weapon 1 Swap', weapon);
  equip('Belt', makeItem(game === 'poe1' ? 'Heavy Belt' : 'Utility Belt', { name: game === 'poe1' ? 'Mageblood' : 'Ingenuity', rarity: 'UNIQUE', corrupted: true }));
  equip('Body Armour', makeItem(game === 'poe1' ? 'Vaal Regalia' : 'Silk Robe', { nameZh: '测试胸甲', nameZhTw: '測試胸甲', armourStats: { energyShield: 100 } }));
  for (const slot of equipmentSlots.filter(slot => slot.startsWith('Flask '))) {
    equip(slot, makeItem(game === 'poe1' ? 'Quicksilver Flask' : 'Ultimate Life Flask', { id: slot, rarity: 'MAGIC', nameZh: '药剂', nameZhTw: '藥劑' }));
  }
  if (game === 'poe2') for (const slot of equipmentSlots.filter(slot => slot.startsWith('Charm '))) {
    equip(slot, makeItem('Grounding Charm', { id: slot, rarity: 'MAGIC', nameZh: '接地咒符', nameZhTw: '接地咒符' }));
  }
  build.activeFlaskSlots = { 'Flask 1': true, 'Flask 2': false };
  const jewel = makeItem(game === 'poe1' ? 'Large Cluster Jewel' : 'Ruby', { nameZh: '珠宝', nameZhTw: '珠寶' });
  return {
    build, locale, equipmentSlots, selectedSlot: 'Belt', selectedJewelSocketId: null,
    disabledSlots: game === 'poe1' ? { 'Body Armour': 'Blocked by a unique modifier' } : undefined,
    jewelEntries: [{ nodeId: 123, label: 'Jewel socket 123', allocated: true, depth: 0, item: jewel }, { nodeId: 65552, label: 'Cluster Jewel', allocated: false, depth: 1, item: jewel }],
    onSelectSlot: () => {}, onSelectJewelSocket: () => {}, onSwitchWeaponSet: () => {}, onToggleFlaskActive: () => {},
  };
}

function buttonMarkup(html: string, testId: string): string {
  const start = html.indexOf(`data-testid="${testId}"`);
  expect(start, testId).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf('</button>', start));
}

describe('paperdoll first-render regression across both games and all locales', () => {
  for (const game of ['poe1', 'poe2'] as const) for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
    it(`${game} ${locale}: synchronously renders equipment, active weapon set, supplies and jewels`, () => {
      setItemIconCatalogForTests(game, catalogs[game]);
      const props = scenario(game, locale);
      const html = renderToStaticMarkup(createElement(EquipmentPaperdoll, props));
      expect(html).toContain('data-testid="equipment-paperdoll"');
      expect(html).toContain('data-testid="paperdoll-collapse-toggle" aria-expanded="true"');
      expect(buttonMarkup(html, `paperdoll-weapon-set-${props.build.activeWeaponSet}`)).toContain('aria-pressed="true"');
      const mainSlot = game === 'poe1' ? 'Weapon 1' : 'Weapon 1 Swap';
      const offSlot = game === 'poe1' ? 'Weapon 2' : 'Weapon 2 Swap';
      expect(buttonMarkup(html, `paperdoll-slot-${mainSlot}`)).toContain('data-icon-state="artwork"');
      expect(buttonMarkup(html, `paperdoll-slot-${offSlot}`)).toContain('opacity-30 grayscale');
      expect(buttonMarkup(html, 'paperdoll-slot-Belt')).toContain('data-icon-match="unique"');
      expect(buttonMarkup(html, 'paperdoll-slot-Belt')).toContain('ring-amber-400/90');
      expect(buttonMarkup(html, 'paperdoll-slot-Belt')).toContain('bg-red-500');
      expect(buttonMarkup(html, 'paperdoll-slot-Helmet')).toContain('data-icon-state="empty"');
      expect(buttonMarkup(html, 'paperdoll-slot-Flask 1')).toContain('data-active="true"');
      expect(buttonMarkup(html, 'paperdoll-slot-Flask 2')).toContain('data-active="false"');
      expect(buttonMarkup(html, 'paperdoll-flask-toggle-Flask 1')).toContain('aria-pressed="true"');
      expect(buttonMarkup(html, 'paperdoll-jewel-123')).toContain('data-icon-match="base"');
      expect(buttonMarkup(html, 'paperdoll-jewel-65552')).toContain('opacity-40');
      expect(html).not.toContain('<img');
      expect(html).toContain('grid-cols-5');
      expect(html).toContain('min-w-0');
      const inactiveMain = game === 'poe1' ? 'Weapon 1 Swap' : 'Weapon 1';
      expect(html).not.toContain(`data-testid="paperdoll-slot-${inactiveMain}"`);
      for (const slot of props.equipmentSlots.filter(slot => !slot.startsWith('Weapon '))) expect(html).toContain(`data-testid="paperdoll-slot-${slot}"`);
      if (game === 'poe1') expect(buttonMarkup(html, 'paperdoll-slot-Body Armour')).toContain('border-rose-500/70');
      else {
        expect(buttonMarkup(html, 'paperdoll-slot-Weapon 1 Swap')).toContain('×2');
        const charmSlots = props.equipmentSlots.filter(slot => slot.startsWith('Charm '));
        expect(charmSlots).toHaveLength(6);
        for (const slot of charmSlots) {
          expect(buttonMarkup(html, `paperdoll-slot-${slot}`)).toContain('data-icon-state="artwork"');
        }
      }
      if (locale !== 'en') {
        const visible = html.replace(/<[^>]*>/g, '');
        expect(visible).not.toMatch(/[A-HJ-Z][a-z]+|\[[^\]]+\|/);
        const labels = [...html.matchAll(/(?:aria-label|title)="([^"]*)"/g)].map(match => match[1]!).join(' ');
        expect(labels).not.toMatch(/Equipment|Weapon|Flask|Charm|Jewel|Mageblood|Ingenuity|Blocked|Disabled|\[[^\]]+\|/);
      }
    });
  }

  it('highlights the selected jewel instead of the previously selected equipment', () => {
    setItemIconCatalogForTests('poe1', catalogs.poe1);
    const props = scenario('poe1', 'en');
    props.selectedJewelSocketId = 65552;
    const html = renderToStaticMarkup(createElement(EquipmentPaperdoll, props));
    expect(buttonMarkup(html, 'paperdoll-jewel-65552')).toContain('ring-emerald-400/85');
    expect(buttonMarkup(html, 'paperdoll-slot-Belt')).not.toContain('ring-amber-400/90');
  });

  it('clears parent equipment slot selection when inspecting an item sub-socket', () => {
    setItemIconCatalogForTests('poe1', catalogs.poe1);
    const props = scenario('poe1', 'en');
    props.selectedSubSocketKey = 'Belt Abyssal Socket 1';
    const html = renderToStaticMarkup(createElement(EquipmentPaperdoll, props));
    expect(buttonMarkup(html, 'paperdoll-slot-Belt')).toContain('aria-pressed="false"');
    expect(buttonMarkup(html, 'paperdoll-slot-Belt')).not.toContain('ring-amber-400/90');
  });

  it('computes effective local weapon/armour stats in hover preview for both PoE 2 (Soul Nock) and PoE 1', () => {
    const ninjaPoe2 = JSON.parse(
      readFileSync(new URL('../../../../fixtures/ninja/poe2-builds.json', import.meta.url), 'utf8'),
    ) as { builds: Array<{ id: string; pobCode: string }> };
    const deadeye = ninjaPoe2.builds.find(b => b.id === 'poe2-deadeye-ice-shot')!;
    const { build: poe2Build } = importBuildFromCode(deadeye.pobCode);
    const soulNock = Object.values(poe2Build.items).find(it => it.name === 'Soul Nock')!;
    expect(soulNock).toBeDefined();

    const enPreview = buildPaperdollHoverPreviewModel(soulNock, 'poe2', 'en');
    expect(enPreview.stats).toContain('Physical Damage: 452–715');
    expect(enPreview.stats).toContain('Critical Strike Chance: 10%');

    const cnPreview = buildPaperdollHoverPreviewModel(soulNock, 'poe2', 'zh-CN');
    expect(cnPreview.stats).toContain('物理伤害: 452–715');
    expect(cnPreview.stats).toContain('暴击率: 10%');

    // PoE 1 weapon with base stats + local modifiers + quality
    const poe1Weapon = makeItem('Vaal Axe', {
      quality: 20,
      weaponStats: {
        physicalMin: 100,
        physicalMax: 200,
        attacksPerSecond: 1.2,
        critChance: 5,
        weaponType: 'Axe',
        twoHanded: true,
      },
      explicits: ['100% increased Physical Damage', 'Adds 20 to 40 Physical Damage', '20% increased Attack Speed'],
      localStatsPrecomputed: false,
    });
    const poe1Preview = buildPaperdollHoverPreviewModel(poe1Weapon, 'poe1', 'en');
    expect(poe1Preview.stats).toContain('Physical Damage: 298–514');
    expect(poe1Preview.stats).toContain('Attacks per Second: 1.38');

    // Chaos-only added weapon damage displays as Chaos Damage rather than Elemental Damage
    const chaosWeapon = makeItem('Imbued Wand', {
      weaponStats: {
        physicalMin: 29,
        physicalMax: 53,
        attacksPerSecond: 1.5,
        critChance: 8,
        weaponType: 'Wand',
        twoHanded: false,
      },
      explicits: ['Adds 78 to 127 Chaos Damage'],
      localStatsPrecomputed: false,
    });
    expect(buildPaperdollHoverPreviewModel(chaosWeapon, 'poe1', 'en').stats).toContain('Chaos Damage: 78–127');
    expect(buildPaperdollHoverPreviewModel(chaosWeapon, 'poe1', 'en').stats.some(s => s.startsWith('Elemental Damage:'))).toBe(false);
    expect(buildPaperdollHoverPreviewModel(chaosWeapon, 'poe1', 'zh-CN').stats).toContain('混沌伤害: 78–127');
    expect(buildPaperdollHoverPreviewModel(chaosWeapon, 'poe1', 'zh-TW').stats).toContain('混沌傷害: 78–127');
  });

  it('localizes Morior Invictus, Grim Cry, and Wrath Stride without English leaks in zh-CN/zh-TW while preserving CJK uppercase abbreviations', () => {
    const ninjaPoe2 = JSON.parse(
      readFileSync(new URL('../../../../fixtures/ninja/poe2-builds.json', import.meta.url), 'utf8'),
    ) as { builds: Array<{ id: string; pobCode: string }> };
    const targets: Item[] = [];
    for (const id of ['poe2-bloodmage-crit-detonate-dead', 'poe2-titan-earthshatter', 'poe2-oracle-spell-totem']) {
      const entry = ninjaPoe2.builds.find(b => b.id === id)!;
      const { build } = importBuildFromCode(entry.pobCode);
      for (const item of Object.values(build.items)) {
        if (['Morior Invictus', 'Grim Cry', 'Wrath Stride'].includes(item.name)) {
          targets.push(item);
        }
      }
    }
    expect(targets.length).toBeGreaterThanOrEqual(4);

    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      for (const item of targets) {
        const model = buildPaperdollHoverPreviewModel(item, 'poe2', locale);
        expect(model.entries.length).toBeGreaterThan(0);
        for (const line of [...model.stats, ...model.entries]) {
          expect(line, `${item.name} (${locale}): ${line}`).toMatch(/[\u3400-\u9fff]/);
          expect(line, `${item.name} (${locale}): ${line}`).not.toMatch(/[a-z]/);
        }
      }

      // Preserve CJK stat lines containing uppercase abbreviations (ES, DPS) while omitting truly unknown English lines cleanly
      const mixedItem = makeItem('Vaal Regalia', {
        explicits: [
          '护甲与 ES 提高 40%',
          '总 DPS 提高 15%',
          'Experimental future untranslated modifier line',
        ],
      });
      const mixedModel = buildPaperdollHoverPreviewModel(mixedItem, 'poe1', locale);
      expect(mixedModel.entries.some(line => line.includes('ES'))).toBe(true);
      expect(mixedModel.entries.some(line => line.includes('DPS'))).toBe(true);
      expect(mixedModel.entries.some(line => /Experimental/i.test(line))).toBe(false);
      expect(mixedModel.omittedCount).toBe(1);
      expect(mixedModel.omittedNotice).toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('does not mirror a two-handed weapon over an equipped off-hand', () => {
    const props = scenario('poe1', 'en');
    props.build.items.shield = makeItem('Pinnacle Tower Shield', { id: 'shield' });
    props.build.equipped['Weapon 2'] = 'shield';
    const html = renderToStaticMarkup(createElement(EquipmentPaperdoll, props));
    expect(buttonMarkup(html, 'paperdoll-slot-Weapon 2')).not.toContain('opacity-30 grayscale');
  });
});

describe('ItemIcon synchronous hydration and graceful failures', () => {
  it.each(['Greater Gemling Torso', 'Solar Shield', "Greater Skeletal Warrior's Leg", 'Greater Flayed Visage'])('renders unsupported Viscera minion item %s as a clean silhouette', baseName => {
    setItemIconCatalogForTests('poe1', catalogs.poe1);
    const html = renderToStaticMarkup(createElement(ItemIcon, { game: 'poe1', item: makeItem(baseName, { rarity: 'NORMAL' }), decorative: true }));
    expect(html).toContain('data-icon-state="fallback"');
    expect(html).toContain('data-icon-match="none"');
    expect(html).toContain('<svg');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('background-image');
  });

  it.each(['poe1', 'poe2'] as const)('%s mounts with artwork when its catalog is already cached', game => {
    setItemIconCatalogForTests(game, catalogs[game]);
    const item = makeItem(game === 'poe1' ? 'Heavy Belt' : 'Utility Belt');
    const resolved = resolveItemIcon(catalogs[game], game, item)!;
    const html = renderToStaticMarkup(createElement(ItemIcon, { game, item, variant: 'slot', width: 68, height: 116, decorative: true }));
    expect(html).toContain('data-icon-state="artwork"');
    expect(html).toContain('data-icon-match="base"');
    expect(html).toContain('width:68px;height:116px');
    const scale = Math.min(62 / resolved.width, 110 / resolved.height, 1.3);
    expect(html).toContain(`width:${resolved.width * scale}px;height:${resolved.height * scale}px`);
    expect(html).toContain(`background-size:${resolved.sheetWidth * scale}px ${resolved.sheetHeight * scale}px`);
    expect(html).toContain(`background-position:${-resolved.x * scale}px ${-resolved.y * scale}px`);
    expect(html).not.toContain('<svg');
  });

  it('renders empty, unknown, unloaded and sheet-error states without broken images', () => {
    const item = makeItem('Heavy Belt');
    const render = (value?: Item | null) => renderToStaticMarkup(createElement(ItemIcon, { game: 'poe1', item: value, slotHint: 'Belt', decorative: true }));
    expect(render()).toContain('data-icon-state="empty"');
    expect(render(item)).toContain('data-icon-state="fallback"');
    setItemIconCatalogForTests('poe1', catalogs.poe1);
    expect(render(item)).toContain('data-icon-state="artwork"');
    markItemIconSheetErrorForTests(resolveItemIcon(catalogs.poe1, 'poe1', item)!.sheetUrl);
    const html = render(item);
    expect(html).toContain('data-icon-state="fallback"');
    expect(html).toContain('data-icon-match="none"');
    expect(html).toContain('<svg');
    expect(html).not.toContain('background-image');
    expect(html).not.toContain('<img');
    expect(render(makeItem('Unknown base'))).toContain('data-icon-state="fallback"');
  });

  it.each(['UNIQUE', 'RARE', 'MAGIC', 'NORMAL'] as const)('keeps %s rarity framing around an unknown item silhouette', rarity => {
    const html = renderToStaticMarkup(createElement(ItemIcon, { game: 'poe2', item: makeItem('Unknown', { rarity }), label: 'Localized item' }));
    expect(html).toContain(`data-rarity="${rarity}"`);
    expect(html).toContain('aria-label="Localized item"');
    expect(html).toContain('data-icon-state="fallback"');
    expect(html).toContain('opacity-85');
  });
});

describe('native Set III paperdoll isolation', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders empty Set III without borrowing Set II artwork in %s', locale => {
    const props = scenario('poe2', locale);
    props.build.activeWeaponSet = 3;
    const html = renderToStaticMarkup(createElement(EquipmentPaperdoll, props));
    expect(buttonMarkup(html, 'paperdoll-weapon-set-3')).toContain('aria-pressed="true"');
    expect(buttonMarkup(html, 'paperdoll-slot-Weapon 1 Set 3')).toContain('data-icon-state="empty"');
    expect(buttonMarkup(html, 'paperdoll-slot-Weapon 2 Set 3')).toContain('data-icon-state="empty"');
    expect(html).not.toContain('data-testid="paperdoll-slot-Weapon 1 Swap"');
    expect(html).not.toContain('data-testid="paperdoll-slot-Weapon 1"');
    props.build.equipped['Weapon 1 Set 3'] = props.build.equipped['Weapon 1 Swap'];
    const equipped = renderToStaticMarkup(createElement(EquipmentPaperdoll, props));
    expect(buttonMarkup(equipped, 'paperdoll-slot-Weapon 2 Set 3')).toContain('opacity-30 grayscale');
  });
});
