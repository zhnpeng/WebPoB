import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import {
  getPoe2RunesData, getUniquesForGame, registerBaseItems, registerCraftMeta, registerItemMods,
  registerPoe2RunesData, registerUniques,
} from '@webpob/data';
import {
  applyCraftAction, buildCraftDataContext, createBlankCraftingItem, createUniqueCraftingItem,
  exportCraftingItemToCore, getApplicableCraftRunes, importCoreItemToCrafting, previewRecombine,
  validateCraftAction, type CraftActionPayload, type CraftDataContext, type CraftingItemState,
} from '../index.js';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  registerUniques(read('uniques'));
  registerPoe2RunesData(read('runes'));
  ctx = buildCraftDataContext()!;
});

const currency = (id: string) => ({ kind: 'currency', id } as const);
const vaal = currency('CurrencyCorrupt');
const divine = currency('DivineOrb');
const twice = { kind: 'double_corrupt' } as const;
const clear = { kind: 'uncorrupt' } as const;
const unique = (name: string) => createUniqueCraftingItem(getUniquesForGame('poe2').find(u => u.en === name)!, ctx);
function craft(item: CraftingItemState, action: CraftActionPayload, roll = 0.999, omens: string[] = []) {
  const result = applyCraftAction(item, action, omens, ctx, () => roll);
  expect(result.ok, result.logEn).toBe(true);
  return result.nextState;
}

describe('Unique crafting and sockets', () => {
  it.each([
    ['Attuned Wand', 1], ['Ashen Staff', 2], ['Warmonger Bow', 2], ['Rusted Cuirass', 2],
    ['Montante (Bejewelled)', 1], ['Gold Ring', 0], ['Crimson Amulet', 0], ['Fine Belt', 0],
  ] as const)('punches %s from zero to the standard cap', (name, max) => {
    const blank = createBlankCraftingItem(name, ctx);
    expect(blank).toMatchObject({ socketCount: 0, baseSocketMax: max });
    let state = blank;
    for (let i = 1; i <= max; i++) {
      state = craft(state, currency('ArtificersOrb'));
      expect(state.socketCount).toBe(i);
    }
    expect(validateCraftAction(state, currency('ArtificersOrb'), [], ctx).valid).toBe(false);
    const result = applyCraftAction(blank, { kind: 'artificer_max' }, [], ctx);
    expect(result.ok).toBe(max > 0);
    if (max > 0) expect(result.consumedMaterials.ArtificersOrb).toBe(max);
  });

  it('retains every catalog identity and separates S and J sockets', () => {
    for (const entry of getUniquesForGame('poe2')) {
      const item = exportCraftingItemToCore(createUniqueCraftingItem(entry, ctx));
      expect(item, entry.en).toMatchObject({ name: entry.en, rarity: 'UNIQUE', localStatsPrecomputed: false });
      expect(item.socketCount).toBe(entry.sk?.match(/S/g)?.length ?? 0);
      if (entry.sk?.includes('J')) expect(item.jewelSocketCount).toBe(entry.sk.match(/J/g)?.length);
    }
  });

  it.each([['Morior Invictus', 4], ['Darkness Enthroned', 2]] as const)('adds two bonus sockets to %s', (name, max) => {
    const base = unique(name);
    expect(base).toMatchObject({ socketCount: max, baseSocketMax: max });
    const single = craft(base, vaal);
    expect(single).toMatchObject({ corrupted: true, socketCount: max + 1, corruptedBonusSockets: 1 });
    const double = craft(single, twice);
    expect(double).toMatchObject({ doubleCorrupted: true, socketCount: max + 2, corruptedBonusSockets: 2 });
    expect(craft(base, twice)).toMatchObject({ doubleCorrupted: true, socketCount: max + 2 });
    expect(validateCraftAction(double, twice, [], ctx).valid).toBe(false);
    expect(craft(double, clear)).toMatchObject({ corrupted: false, doubleCorrupted: false, socketCount: max });
    const filled = craft(double, { kind: 'socket_rune', runeName: 'Iron Rune', fillAll: true });
    expect(filled.runes).toHaveLength(max + 2);
    expect(craft(filled, clear).socketCount).toBe(max + 2);
    const swapped = craft(filled, { kind: 'replace_rune', index: 1, runeName: 'Desert Rune' });
    expect(swapped.runes.slice(0, 3)).toEqual(['Iron Rune', 'Desert Rune', 'Iron Rune']);
    expect(craft(swapped, { kind: 'unsocket_rune', index: 1 }).runes).toHaveLength(max + 1);
  });

  it('keeps native implicits, distinct corrupted groups, and both enchant tags through export', () => {
    const base = unique('Bonemeld');
    const item = craft(base, twice, 0.4);
    expect(new Set(item.corruptedImplicitGroups).size).toBe(2);
    const core = exportCraftingItemToCore(item);
    expect(core.implicits).toEqual([...base.implicits, ...item.corruptedImplicits!.map(l => '{enchant}' + l)]);
    const text = formatItemToPobText(core, 'poe2');
    expect(text).toContain('Twice Corrupted');
    const pasted = importCoreItemToCrafting(parseItemText(text, undefined, 'poe2')!, ctx);
    expect(pasted.doubleCorrupted).toBe(true);
    expect(pasted.corruptedImplicits).toHaveLength(2);
    expect(craft(pasted, clear).implicits).toEqual(base.implicits);
    const single = craft(base, vaal, 0, ['OmenofCorruption']);
    expect(single.corruptedImplicits).toHaveLength(1);
    expect(craft(single, twice, 0.4).corruptedImplicits).toHaveLength(2);
  });

  it('uses the special pool on Glimpse of Chaos and normal corruption on other rarities', () => {
    const glimpse = craft(unique('Glimpse of Chaos'), twice, 0.3);
    expect(glimpse.corruptedImplicitGroups).toHaveLength(2);
    for (const group of glimpse.corruptedImplicitGroups!) {
      expect(ctx.mods.some(m => m.g === group && m.id.startsWith('SpecialCorruption'))).toBe(true);
    }
    for (const rarity of ['NORMAL', 'MAGIC', 'RARE'] as const) {
      expect(craft(createBlankCraftingItem('Warmonger Bow', ctx, { rarity }), twice)).toMatchObject({
        rarity, corrupted: true, doubleCorrupted: true, socketCount: 2,
      });
    }
  });

  it('keeps official base stats, quality and the infusion lock', () => {
    const item = craft(unique('Morior Invictus'), currency('CurrencyArmourQuality'));
    expect(item.quality).toBe(20);
    const infused = craft(item, { kind: 'vaal_infuser' });
    expect(infused).toMatchObject({ quality: 30, corrupted: true });
    expect(exportCraftingItemToCore(infused).armourStats).toEqual(ctx.bases[item.baseName]!.armour);
  });

  it('excludes all rare-only mutations and recombination', () => {
    const item = unique('Bonemeld');
    for (const cur of ctx.meta.currencies.filter(c => !['divine', 'socket', 'quality', 'vaal'].includes(c.operation))) {
      expect(validateCraftAction(item, currency(cur.id), [], ctx).reasonCode).toBe('unique');
    }
    expect(previewRecombine({ itemA: item, itemB: unique('Bonemeld'), selectedAUids: [], selectedBUids: [] }, ctx).valid).toBe(false);
  });

  it('honors ranged templates, independent rolls, tags, catalysis, anoints and reversible sanctification', () => {
    const entry = { en: 'Test Amulet', zh: '测试项链', zhTw: '測試項鍊', b: 'Gold Amulet', s: 'Amulet',
      i: ['+15 to Strength'], ir: ['+(10-20) to Strength'], e: ['+100 to maximum Life', '-25 to Intelligence', '{unscalable}+10 to Dexterity'],
      er: ['+(90-110) to maximum Life', '-25 to Intelligence', '{unscalable}+10 to Dexterity'],
      modTags: { '+100 to maximum Life': 'resource,life' } };
    const base = createUniqueCraftingItem(entry, ctx);
    const rolled = craft(base, divine, 0);
    expect(rolled.uniqueExplicits?.[0]?.line).toBe('+90 to maximum Life');
    const blessed = craft(rolled, divine, 0.999, ['OmenoftheBlessed']);
    expect(blessed.implicits).toEqual(['+20 to Strength']);
    expect(blessed.uniqueExplicits).toEqual(rolled.uniqueExplicits);
    const oiled = craft(base, { kind: 'anoint', passiveId: '1', en: 'Power', zh: '力量', zhTw: '力量' });
    const item = craft(oiled, { kind: 'catalyst', id: 'FleshCatalyst' });
    const rolls = [0, 0.999];
    const sanctified = applyCraftAction(item, divine, ['OmenofSanctification'], ctx, () => rolls.shift()!).nextState;
    expect(sanctified.sanctified).toBe(true);
    expect(validateCraftAction(sanctified, twice, [], ctx).valid).toBe(false);
    const core = exportCraftingItemToCore(sanctified);
    expect(core.explicits).toEqual(['+94 to maximum Life', '-31 to Intelligence', '+10 to Dexterity']);
    expect(core.implicits).toContain('Allocates Power');
    expect(formatItemToPobText(core, 'poe2')).toContain('{tags:resource,life}');
    const restored = craft(importCoreItemToCrafting(core, ctx), clear);
    expect(restored.anoint).toEqual(item.anoint);
    expect(exportCraftingItemToCore(restored).explicits[0]).toBe('+120 to maximum Life');
    expect(craft(item, { kind: 'sanctify' }, 0).uniqueExplicits?.[0]?.sanctifiedMultiplier).toBe(0.78);
    expect(craft(base, vaal, 0.99).uniqueExplicits?.[0]?.corruptedMultiplier).toBe(1.22);
  });

  it('makes every official augment reachable through a compatible class', () => {
    const classes = new Set(Object.values(ctx.bases).map(b => b.itemClass ?? b.itemType ?? ''));
    const names = new Set<string>();
    for (const itemClass of classes) {
      const subTypes = itemClass === 'Shield' ? ['Armour', 'Evasion', 'Armour/Evasion', 'Armour/Energy Shield'] : [undefined];
      for (const subType of subTypes) {
        const item = { ...createBlankCraftingItem('Warmonger Bow', ctx), itemClass, subType, socketCount: 1, corrupted: true };
        for (const rune of getApplicableCraftRunes(itemClass, item)) {
          if (validateCraftAction(item, { kind: 'socket_rune', runeName: rune.en }, [], ctx).valid) names.add(rune.en);
        }
      }
    }
    expect(Object.keys(getPoe2RunesData()!.runes!).filter(name => !names.has(name))).toEqual([]);
  });

  it('accepts only eligible catalog augments, honoring per-item limits and locks after corruption', () => {
    const item = craft(unique('Morior Invictus'), vaal);
    const options = getApplicableCraftRunes(item.itemClass, item);
    expect(Object.keys(getPoe2RunesData()!.runes!)).toHaveLength(320);
    expect(options.length).toBeGreaterThan(50);
    const runeName = "Amanamu's Gaze";
    expect(options.find(o => o.en === runeName)?.kind).toBe('AbyssalEye');
    const socket = { kind: 'socket_rune', runeName } as const;
    const next = craft(item, socket);
    expect(validateCraftAction(next, socket, [], ctx).reasonCode).toBe('rune_limit');
    expect(validateCraftAction(item, { ...socket, runeName: 'Invalid' }, [], ctx).valid).toBe(false);
    expect(validateCraftAction(item, { ...socket, runeName: 'Soul Core of Zalatl' }, [], ctx).valid).toBe(false);
    const locked = craft(craft(createBlankCraftingItem('Warmonger Bow', ctx), twice), { ...socket, runeName: 'Passion of Aldur' });
    expect(validateCraftAction(locked, { kind: 'replace_rune', index: 0, runeName: 'Iron Rune' }, [], ctx).reasonCode).toBe('rune_irreversible');
  });
});
