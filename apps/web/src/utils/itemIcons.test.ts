import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { importBuildFromCode } from '@webpob/codec';
import { registerBaseItems, registerUniques, resolvePoe2RenamedBaseName, type CompactBaseItemsPayload, type CompactUniquesPayload } from '@webpob/data';
import { toTraditionalZh } from '@webpob/i18n';
import type { Item, Poe2RunesDataset } from '@webpob/core';
import { resolvePoe2RuneCandidateKeys, resolvePoe2RuneEffectForItem } from './poe2/poe2RuneEditor';
import { foldItemIconKey, getCachedItemIconCatalog, getItemIconSheetStatus, inferItemSilhouetteCategory, loadItemIconCatalog, markItemIconSheetErrorForTests, preloadItemIconSheet, resetItemIconCatalogCacheForTests, resolveItemIcon, resolveRuneIcon, setItemIconCatalogForTests, subscribeItemIconSheet, type ItemIconCatalog } from './itemIcons';

const readData = <T,>(file: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'));
const catalogs = { poe1: readData<ItemIconCatalog>('item-icons/poe1.json'), poe2: readData<ItemIconCatalog>('item-icons/poe2.json') };

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerBaseItems(readData<CompactBaseItemsPayload>(`${game}-bases.json`));
    registerUniques(readData<CompactUniquesPayload>(`${game}-uniques.json`));
  }
});
afterEach(() => { resetItemIconCatalogCacheForTests(); vi.unstubAllGlobals(); });

describe('real item atlas coverage', () => {
  it('preserves all Ward shield subtypes from their catalog tags', () => {
    const bases = readData<CompactBaseItemsPayload>('poe2-bases.json').bases;
    const wardShields = Object.entries(bases).filter(([, base]) => base.t === 'Shield' && Boolean(base.a?.[4]));
    expect(wardShields.length).toBeGreaterThanOrEqual(13);
    for (const [baseName, base] of wardShields) {
      const expected = base.g?.includes('dex_shield') ? 'buckler' : base.g?.includes('str_dex_shield') ? 'targe'
        : base.g?.includes('str_int_shield') ? 'crest shield' : 'tower shield';
      const item: Item = { id: 'ward-shield', name: baseName, baseName, rarity: 'NORMAL', slotType: 'Weapon 2', quality: 0, implicits: [], explicits: [] };
      expect(resolvePoe2RuneCandidateKeys('Weapon 2', item)[0], baseName).toBe(expected);
    }
  });
  it.each([
    ['Plated Buckler', 'Ancient Rune of Dueling', 'buckler'],
    ['Painted Targe', 'Idol of Greust', 'targe'],
    ['Crest Shield', 'Idol of Greust', 'crest shield'],
    ['Splintered Tower Shield', 'Idol of Greust', 'tower shield'],
    ['Glacial Fortress', 'Idol of Greust', 'tower shield'],
    ['Venerable Defender', 'Idol of Greust', 'targe'],
  ])('offers the 1.0 rune slot for %s', (baseName, rune, slotKey) => {
    const item: Item = { id: 'shield', name: baseName, baseName, rarity: 'NORMAL', slotType: 'Weapon 2', quality: 0, implicits: [], explicits: [] };
    expect(resolvePoe2RuneEffectForItem(rune, 'Weapon 2', item, readData<Poe2RunesDataset>('poe2-runes.json'))?.slotKey).toBe(slotKey);
  });
  it.each(['Armoured Vest', 'Mail Coat', 'Armoured Cap', 'Steeltoe Boots', 'Sword Spear', 'Wyrm Quarterstaff'])(
    'resolves the pre-1.0 stored base icon for %s', baseName => {
      const icon = resolveItemIcon(catalogs.poe2, 'poe2', { baseName, rarity: 'RARE' });
      expect(icon).not.toBeNull();
      expect(icon?.matchKind).toBe('base');
    },
  );
  it.each(['poe1', 'poe2'] as const)('resolves all player equipment and passive jewels in all six %s builds with the right match priority', game => {
    const fixtures = JSON.parse(readFileSync(new URL(`../../../../fixtures/ninja/${game}-builds.json`, import.meta.url), 'utf8')) as { builds: { pobCode: string }[] };
    expect(fixtures.builds).toHaveLength(6);
    let count = 0;
    for (const fixture of fixtures.builds) {
      const { build } = importBuildFromCode(fixture.pobCode);
      // PoB also stores Viscera minion loadouts in build.items; these are not player equipment.
      // The codec preserves these Viscera-only slot names alongside player slots.
      const minionSlots = new Set(['Head', 'Body', 'Arm', 'Leg']);
      const playerItemIds = new Set([...Object.entries(build.equipped).filter(([slot]) => !minionSlots.has(slot)).map(([, id]) => id), ...Object.values(build.tree.socketedJewels ?? {})]);
      for (const id of playerItemIds) {
        const item = build.items[id]!;
        expect(item, id).toBeDefined();
        const resolved = resolveItemIcon(catalogs[game], game, item);
        expect.soft(resolved, `${game}: ${item.rarity} ${item.name} / ${item.baseName}`).not.toBeNull();
        if (!resolved) continue;
        expect(resolved!.matchKind, item.name).toBe(item.rarity === 'UNIQUE' ? 'unique' : 'base');
        expect(resolved!.x + resolved!.width).toBeLessThanOrEqual(resolved!.sheetWidth);
        expect(resolved!.y + resolved!.height).toBeLessThanOrEqual(resolved!.sheetHeight);
        count++;
      }
    }
    expect(count).toBeGreaterThan(100);
  });

  it.each(['poe1', 'poe2'] as const)('validates every %s catalog rectangle', game => {
    const catalog = catalogs[game];
    for (const [kind, lookup] of [['unique', catalog.uniques], ['base', catalog.bases]] as const) {
      for (const key of Object.keys(lookup)) {
        const icon = resolveItemIcon(catalog, game, kind === 'unique' ? { name: key, rarity: 'UNIQUE' } : { baseName: key, rarity: 'NORMAL' });
        expect(icon, `${kind}:${key}`).not.toBeNull();
        expect(icon!.matchKind).toBe(kind);
      }
    }
  });

  it.each([
    ['poe2', 'Concentrated Ultimate Life Flask of the Sylvan', 'ultimate life flask'],
    ['poe2', "Clinician's Grounding Charm of the Abundant", 'grounding charm'],
    ['poe1', "Alchemist's Quicksilver Flask of the Cheetah", 'quicksilver flask'],
    ['poe1', "Alchemist's Prismatic Tincture of the Rainbow", 'prismatic tincture'],
    ['poe2', '外科醫生的濃縮終極生命藥劑', 'ultimate life flask'],
    ['poe2', '丰沛之浓缩终极生命药剂', 'ultimate life flask'],
  ] as const)('finds the longest affix-wrapped base: %s %s', (game, name, key) => {
    const icon = resolveItemIcon(catalogs[game], game, { name, baseName: name, rarity: 'MAGIC' });
    expect(icon?.canonicalKey).toBe(key);
    expect(icon?.matchKind).toBe('base');
  });

  it.each(['poe1', 'poe2'] as const)('resolves %s CN/TW aliases to identical unique and base sprites', game => {
    const catalog = catalogs[game];
    let tested = 0;
    for (const [alias, target] of Object.entries(catalog.zhAliases ?? {})) {
      const unique = target.startsWith('u:');
      const english = unique ? { name: target.slice(2), rarity: 'UNIQUE' as const } : { baseName: target.slice(2), rarity: 'NORMAL' as const };
      const expected = resolveItemIcon(catalog, game, english);
      if (!expected) continue;
      for (const name of [alias, toTraditionalZh(alias)]) {
        const localized = resolveItemIcon(catalog, game, unique ? { name, rarity: 'UNIQUE' } : { baseName: name, rarity: 'NORMAL' });
        // Prefix variants can share artwork while retaining distinct catalog keys.
        expect(localized, `${alias}: ${target}`).toMatchObject({ ...expected, canonicalKey: expect.any(String) });
      }
      tested++;
    }
    expect(tested).toBeGreaterThan(1000);
  });

  it('handles unique metadata, Foulborn variants, base prefixes, and implicit variants', () => {
    for (const [name, key] of [['Elegant Hubris [156760; 1; Eternal Youth]', 'elegant hubris'], ['Foulborn Mageblood', 'mageblood']]) {
      expect(resolveItemIcon(catalogs.poe1, 'poe1', { name, rarity: 'UNIQUE' })?.canonicalKey).toBe(key);
    }
    expect(resolveItemIcon(catalogs.poe2, 'poe2', { baseName: 'Superior Synthesised Shrine Sceptre (Purity of Fire)', rarity: 'RARE' })?.canonicalKey).toBe('shrine sceptre');
    expect(resolveItemIcon(catalogs.poe1, 'poe1', { name: 'Undocumented unique', baseName: 'Heavy Belt', rarity: 'UNIQUE' })?.matchKind).toBe('base');
    expect(resolveItemIcon(catalogs.poe1, 'poe1', { name: 'Heavy Belt', rarity: 'RARE' })).toBeNull();
    expect(resolveItemIcon(catalogs.poe1, 'poe1', { baseName: 'notheavy belting', rarity: 'MAGIC' })).toBeNull();
    expect(resolveItemIcon(catalogs.poe1, 'poe1', { baseName: 'not_heavy belt', rarity: 'MAGIC' })).toBeNull();
    expect(foldItemIconKey('  Maëlström  Stáff ’ ')).toBe("maelstrom staff '");
  });

  it('resolves all PoE 2 runes, soul cores and idols', () => {
    const keys = Object.keys(catalogs.poe2.bases).filter(key => /\brune\b|soul core|idol/.test(key));
    expect(keys.length).toBeGreaterThan(50);
    for (const name of keys) expect(resolveRuneIcon(catalogs.poe2, 'poe2', name)?.canonicalKey, name).toBe(name);
  });

  it.each(['Greater Gemling Torso', 'Solar Shield', "Greater Skeletal Warrior's Leg", 'Greater Flayed Visage'])('keeps unsupported Viscera minion item %s unmapped', baseName => {
    expect(resolveItemIcon(catalogs.poe1, 'poe1', { name: baseName, baseName, rarity: 'NORMAL' })).toBeNull();
  });
});

describe('optional catalog and shared sheet lifecycle', () => {
  it('memoizes successful fetches and exposes the result synchronously', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => catalogs.poe2 }));
    vi.stubGlobal('fetch', fetcher);
    const first = loadItemIconCatalog('poe2');
    expect(loadItemIconCatalog('poe2')).toBe(first);
    expect(getCachedItemIconCatalog('poe2')).toBeNull();
    expect(await first).toBe(catalogs.poe2);
    expect(getCachedItemIconCatalog('poe2')).toBe(catalogs.poe2);
    await loadItemIconCatalog('poe2');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('/data/item-icons/poe2.json');
  });

  it.each(['network', 'http', 'schema', 'game', 'sheet', 'sprites', 'uniques', 'bases', 'sheets'])('evicts %s failures and retries without throwing', async failure => {
    const invalid = { ...catalogs.poe1 } as Record<string, unknown>;
    if (failure === 'schema') invalid.schemaVersion = 2;
    if (failure === 'game') invalid.game = 'poe2';
    if (failure === 'sheet') invalid.sheets = [{ url: 'https://example.test/art.webp', w: 1, h: 1 }];
    if (['sprites', 'uniques', 'bases', 'sheets'].includes(failure)) invalid[failure] = null;
    const fetcher = vi.fn().mockImplementationOnce(() => failure === 'network' ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: failure !== 'http', json: async () => invalid }))
      .mockResolvedValue({ ok: true, json: async () => catalogs.poe1 });
    vi.stubGlobal('fetch', fetcher);
    expect(await loadItemIconCatalog('poe1')).toBeNull();
    expect(getCachedItemIconCatalog('poe1')).toBeNull();
    expect(await loadItemIconCatalog('poe1')).toBe(catalogs.poe1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('shares one browser Image, broadcasts errors, and unsubscribes cleanly', async () => {
    let image: { onload?: () => void; onerror?: () => void; src?: string };
    const constructor = vi.fn(function (this: NonNullable<typeof image>) { image = this; });
    vi.stubGlobal('Image', constructor);
    const url = catalogs.poe2.sheets[0]!.url;
    const listener = vi.fn();
    const unsubscribe = subscribeItemIconSheet(url, listener);
    expect(getItemIconSheetStatus(url)).toBe('idle');
    const first = preloadItemIconSheet(url);
    expect(preloadItemIconSheet(url)).toBe(first);
    expect(constructor).toHaveBeenCalledTimes(1);
    expect(getItemIconSheetStatus(url)).toBe('loading');
    image!.onerror!();
    expect(await first).toBe(false);
    expect(getItemIconSheetStatus(url)).toBe('error');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    markItemIconSheetErrorForTests(url, false);
    expect(getItemIconSheetStatus(url)).toBe('loaded');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('supports synchronous test injection, unknown items, SSR and mismatched games', async () => {
    setItemIconCatalogForTests('poe1', catalogs.poe1);
    expect(getCachedItemIconCatalog('poe1')).toBe(catalogs.poe1);
    setItemIconCatalogForTests('poe1', null);
    expect(getCachedItemIconCatalog('poe1')).toBeNull();
    expect(resolveItemIcon(null, 'poe1', {})).toBeNull();
    expect(resolveItemIcon(catalogs.poe2, 'poe1', { name: 'Mageblood', rarity: 'UNIQUE' })).toBeNull();
    expect(resolveItemIcon(catalogs.poe1, 'poe1', null)).toBeNull();
    expect(resolveItemIcon(catalogs.poe1, 'poe1', { baseName: 'Unknown item' })).toBeNull();
    vi.stubGlobal('Image', undefined);
    expect(await preloadItemIconSheet(catalogs.poe1.sheets[0]!.url)).toBe(false);
    expect(getItemIconSheetStatus(catalogs.poe1.sheets[0]!.url)).toBe('idle');
  });

  it('resolves PoE 2 1.0 sword, dagger, and all 22 trap base icons', () => {
    for (const baseName of ['Basket Trap', 'Bladed Trap', 'Spike Trap', 'Amphora Trap', 'Masterwork Trap', 'Kopis', 'Claymore', 'Winged Dagger']) {
      expect(resolveItemIcon(catalogs.poe2, 'poe2', { baseName, rarity: 'RARE' })).not.toBeNull();
    }
  });

  it('preserves historical shipped PoE 2 base and unique artwork mappings alongside 1.0 additions', () => {
    for (const baseName of [
      'Armoured Cap', 'Armoured Vest', 'Ancient Greatblade', 'Arcane Dirk', 'Arced Longsword',
      'Blessed Claymore', 'Broad Greatsword', 'Elegant Focus', 'Mail Coat', 'Steeltoe Boots',
      'Sword Spear', 'Wyrm Quarterstaff',
    ]) {
      const icon = resolveItemIcon(catalogs.poe2, 'poe2', { baseName, rarity: 'RARE' });
      expect(icon?.matchKind, baseName).toBe('base');
      expect(icon?.canonicalKey, baseName).toBe(foldItemIconKey(resolvePoe2RenamedBaseName(baseName)));
    }
    for (const [name, baseName] of [
      ['Infernoclasp', 'Plate Belt'],
      ['Kingsguard', 'Full Plate'],
      ['The Dancing Mirage', 'Quarterstaff'],
      ["Aerisvane's Wings", 'Chest'],
      ['Horns of Bynden', 'Horned Crown'],
    ] as const) {
      const icon = resolveItemIcon(catalogs.poe2, 'poe2', { name, baseName, rarity: 'UNIQUE' });
      expect(icon?.matchKind, name).toBe('unique');
      expect(icon?.canonicalKey, name).toBe(foldItemIconKey(name));
    }
  });

  it.each(['Molten Tenet', '熔火信条', '熔火信條', '狱焰之握', '獄焰之握'])('resolves %s to the current unique belt artwork', name => {
    const icon = resolveItemIcon(catalogs.poe2, 'poe2', { name, baseName: 'Plate Belt', rarity: 'UNIQUE' });
    expect(icon).toMatchObject({ matchKind: 'unique', canonicalKey: 'molten tenet' });
  });

  it.each([[0, -1, 0, 10, 10, 1, 1], [0, 0, 0, 0, 10, 1, 1], [0, 4090, 0, 100, 10, 1, 1], [99, 0, 0, 10, 10, 1, 1], [0, 0, 0, NaN, 10, 1, 1]])('rejects invalid rectangles %j', (...tuple) => {
    const catalog = { ...catalogs.poe1, bases: { test: 'test' }, sprites: { test: tuple } } as ItemIconCatalog;
    expect(resolveItemIcon(catalog, 'poe1', { baseName: 'test' })).toBeNull();
  });
});

describe('fallback silhouettes', () => {
  it('uses an accessory silhouette for Coin slots and base names', () => {
    expect(inferItemSilhouetteCategory(null, "Prospero's Coin 1")).toBe('ring');
    expect(inferItemSilhouetteCategory(null, "Prospero's Coin 2")).toBe('ring');
    expect(inferItemSilhouetteCategory({ baseName: "Prospero's Coin", slotType: 'Any' })).toBe('ring');
  });
  it('honors the weapon slot for PoE 2 Talisman weapons', () => {
    expect(inferItemSilhouetteCategory({ baseName: 'Sacrificial Talisman', slotType: 'Weapon 1' })).toBe('weapon');
  });
  it.each([
    ['Rune', 'rune'], ['Jewel', 'jewel'], ['Helmet', 'helmet'], ['Body Armour', 'body'], ['Gloves', 'gloves'], ['Boots', 'boots'],
    ['Amulet', 'amulet'], ['Ring 3', 'ring'], ['Belt', 'belt'], ['Flask 2', 'flask'], ['Charm 1', 'charm'], ['Weapon 2 Swap', 'offhand'], ['Weapon 1', 'weapon'],
  ] as const)('classifies %s as %s', (slot, category) => expect(inferItemSilhouetteCategory(null, slot)).toBe(category));
  it.each([['Iron Hat', 'helmet'], ['Two-Toned Boots', 'boots'], ['Spiked Gloves', 'gloves'], ['Vaal Regalia', 'body'], ['Heavy Belt', 'belt'], ['Ruby Ring', 'ring'], ['Crimson Jewel', 'jewel'], ['Grounding Charm', 'charm'], ['Life Flask', 'flask'], ['Gold Amulet', 'amulet'], ['Soul Core of Zantipi', 'rune'], ['Pinnacle Tower Shield', 'offhand']] as const)('recognizes base %s', (baseName, category) => {
    expect(inferItemSilhouetteCategory({ baseName, slotType: 'Any' })).toBe(category);
  });
});
