import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import {
  getPoe2RunesData, getUniquesForGame, registerBaseItems, registerCraftMeta, registerItemMods,
  registerPoe2RunesData, registerUniques,
} from '@webpob/data';
import {
  applyCraftAction, baseQualityCap, buildCraftDataContext, createBlankCraftingItem, createUniqueCraftingItem,
  getActiveItemTags, inferSlotTypeFromItemClass, resolveDesecrationTargetGroup, resolveEssenceModIdForItem, resolveRecombBaseCategory,
  exportCraftingItemToCore, getApplicableCraftRunes, getReplacementCraftRunes, importCoreItemToCrafting, previewRecombine,
  validateCraftAction, type CraftActionPayload, type CraftDataContext, type CraftingItemState,
} from '../index.js';
import { scaleValues, standardSocketMax } from './uniqueCraft.js';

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

const punch = { kind: 'artificer_max' } as const;
const socket = (runeName: string) => ({ kind: 'socket_rune', runeName } as const);
const replace = (runeName: string) => ({ kind: 'replace_rune', index: 0, runeName } as const);
const remove = { kind: 'unsocket_rune', index: 0 } as const;
const cadigan = "Cadigan's Epiphany";
const options = (item: CraftingItemState) => getApplicableCraftRunes(item.itemClass, item).map(r => r.en);

function rejects(item: CraftingItemState, action: CraftActionPayload) {
  expect(validateCraftAction(item, action, [], ctx).valid).toBe(false);
  const result = applyCraftAction(item, action, [], ctx);
  expect(result.ok).toBe(false);
  expect(result.nextState).toEqual(item);
}

describe('Live edits to equipped simulator items', () => {
  it('discards outdated rolls and removed lines even with the original snapshot attached', () => {
    const core = exportCraftingItemToCore(unique('Astramentis'));
    expect(core.craftState?.uniqueExplicits?.[0]?.line).toBe('+75 to all Attributes');
    core.implicits[0] = '+7 to all Attributes';
    core.explicits[0] = '+100 to all Attributes';
    const updated = importCoreItemToCrafting(core, ctx);
    expect(updated.uniqueImplicits?.[0]?.line).toBe(core.implicits[0]);
    expect(updated.uniqueExplicits?.[0]?.line).toBe(core.explicits[0]);
    expect(importCoreItemToCrafting({ ...core, implicits: [], explicits: [] }, ctx)).toMatchObject({
      uniqueImplicits: [], uniqueExplicits: [],
    });
  });

  it('parses live anoints, catalyst, variant, quality and corruption groups', () => {
    const amulet = craft(unique('Astramentis'), { kind: 'anoint', passiveId: '1', en: 'Power', zh: '力量', zhTw: '力量' });
    const core = exportCraftingItemToCore(craft(amulet, { kind: 'catalyst', id: 'FleshCatalyst' }));
    expect(importCoreItemToCrafting({ ...core, catalyst: 'mana' }, ctx).catalystId).toBe('NeuralCatalyst');
    expect(importCoreItemToCrafting({ ...core, catalystQuality: 0 }, ctx).catalystQuality).toBe(0);
    const updated = importCoreItemToCrafting({ ...core, catalyst: 'mana', catalystQuality: 12,
      quality: 14, selectedVariant: 1, doubleCorrupted: true, corrupted: true,
      implicits: [core.implicits[0]!, 'Allocates New Notable', '{enchant}+10 to Dexterity'] }, ctx);
    expect(updated).toMatchObject({ quality: 14, catalystId: 'NeuralCatalyst', catalystQuality: 12,
      uniqueProperties: { selectedVariant: 1 }, doubleCorrupted: true, anoint: { en: 'New Notable' },
      corruptedImplicits: ['+10 to Dexterity'] });
    const edited = exportCraftingItemToCore(updated);
    edited.implicits = [core.implicits[0]!, '{enchant}+15 to Intelligence'];
    const next = importCoreItemToCrafting(edited, ctx);
    expect(next.anoint).toBeUndefined();
    expect(next.corruptedImplicits).toEqual(['+15 to Intelligence']);
    expect(next.corruptedImplicitGroups).not.toEqual(updated.corruptedImplicitGroups);
    const stripped = { ...edited, craftState: undefined, implicits: [core.implicits[0]!], modLines: edited.modLines?.slice(0, 1) };
    const withoutEnchants = importCoreItemToCrafting(stripped, ctx);
    expect(withoutEnchants.corruptedImplicits).toBeUndefined();
    expect(withoutEnchants.corruptedImplicitGroups).toBeUndefined();
  });

  it('recomputes socket bonuses and locks after edits to the live layout and runes', () => {
    const core = exportCraftingItemToCore(craft(unique('Morior Invictus'), twice));
    expect(importCoreItemToCrafting({ ...core, sockets: 'S S S S S' }, ctx).socketCount).toBe(5);
    expect(importCoreItemToCrafting({ ...core, socketCount: 4 }, ctx).socketCount).toBe(4);
    const next = importCoreItemToCrafting({ ...core, sockets: 'S S S S J', socketCount: 4, jewelSocketCount: 1,
      runes: ['Iron Rune'], corrupted: false, doubleCorrupted: false }, ctx);
    expect(next).toMatchObject({ socketCount: 4, jewelSocketCount: 1, runes: ['Iron Rune'],
      corruptedBonusSockets: 0, corrupted: false, doubleCorrupted: false });
    const locked = craft(craft(createBlankCraftingItem('Warmonger Bow', ctx), punch), socket('Passion of Aldur'));
    const bow = exportCraftingItemToCore(locked);
    expect(importCoreItemToCrafting({ ...bow, runes: ['Iron Rune'] }, ctx).lockedRunes).toBeUndefined();
  });
});

describe('Weapon and shield crafting categories', () => {
  it.each([['Basket Trap', 'Trap'], ['Wildwood Talisman', 'Talisman']] as const)(
    'allows two ordinary sockets on %s and up to two more from corruption', (base, type) => {
      expect(standardSocketMax(base, type)).toBe(2);
      const item = craft(createBlankCraftingItem(base, ctx), punch);
      expect(item.socketCount).toBe(2);
      expect(craft(item, vaal).socketCount).toBe(3);
      expect(craft(item, twice).socketCount).toBe(4);
    },
  );

  it.each([
    ['Shield', 'TowerShield', 'SHIELD (STR)'],
    ['Tower Shield', 'TowerShield', 'SHIELD (STR)'],
    ['Targe', 'Targe', 'SHIELD (STR/DEX)'],
    ['Crest Shield', 'CrestShield', 'SHIELD (STR/INT)'],
    ['Buckler', 'Buckler', 'BUCKLER'],
    ['Quarterstaff', 'Warstaff', 'WARSTAFF'],
  ] as const)('routes %s without relying on legacy subtype fields', (itemClass, key, category) => {
    const staff = itemClass === 'Quarterstaff';
    const item = { ...createBlankCraftingItem('Synthetic', ctx), itemClass,
      subType: itemClass === 'Shield' ? 'Armour' : undefined };
    const essence = { id: 'Test', en: 'Test', lv: 1, type: 'Test', mods: { [key]: 'TestMod' } };
    expect(standardSocketMax(item.baseName, itemClass)).toBe(staff ? 2 : 1);
    expect(inferSlotTypeFromItemClass(itemClass)).toBe(staff ? 'Weapon 1' : 'Weapon 2');
    expect(resolveEssenceModIdForItem(essence, itemClass, item.subType)).toBe('TestMod');
    expect(resolveDesecrationTargetGroup(itemClass)).toBe(staff ? 'weapon' : 'armour');
    expect(resolveRecombBaseCategory(item, ctx)).toBe(category);
    expect(getActiveItemTags(item, ctx)).toContain(staff ? 'warstaff' : 'shield');
  });
});

describe('Unique crafting and sockets', () => {
  it.each([
    ["Atziri's Splendour", 6, "Atziri's Soul Core of Devotion", "Atziri's Soul Core of Vitality", 'Adept Rune'],
    ["Runeseeker's Call", 5, 'Adept Rune', 'Iron Rune', "Guatelitzi's Soul Core of Endurance"],
  ] as const)('honors the augment restriction and six-socket ceiling on %s', (name, max, first, second, disallowed) => {
    const item = unique(name);
    expect(item).toMatchObject({ baseSocketMax: max, socketLimit: max, socketCount: max });
    const choices = options(item);
    expect(choices).toContain(first);
    expect(choices).toContain(second);
    expect(choices).not.toContain(disallowed);
    expect(getApplicableCraftRunes(item.itemClass, item).every(r =>
      max === 6 ? r.kind === 'SoulCore' : /\bRune\b/.test(r.en))).toBe(true);
    rejects(item, socket(disallowed));
    const filled = craft(item, socket(first));
    rejects(filled, replace(disallowed));
    expect(craft(filled, replace(second)).runes).toEqual([second]);
    for (const corrupted of [craft(item, vaal), craft(item, twice), craft(craft(item, vaal), twice)]) {
      expect(corrupted).toMatchObject({ socketCount: 6, corruptedBonusSockets: 6 - max });
      expect(exportCraftingItemToCore(corrupted).sockets).toBe('S S S S S S');
    }
    expect(exportCraftingItemToCore({ ...item, socketCount: 8, jewelSocketCount: 1 }).sockets).toBe('S S S S S J');
  });

  it('uses the impersonated Shield slot on Darkness Enthroned', () => {
    const belt = unique('Darkness Enthroned');
    const rune = 'Ancient Rune of Retaliation';
    expect(options(belt)).toContain(rune);
    expect(craft(belt, socket(rune)).runes).toEqual([rune]);
    rejects(belt, socket("Atziri's Soul Core of Devotion"));
  });

  it('never opens augment sockets on a jewel-only Unique', () => {
    const item = unique('Tabula Rasa');
    expect(item).toMatchObject({ baseSocketMax: 0, socketLimit: 0, socketCount: 0, jewelSocketLimit: 6, jewelSocketCount: 6 });
    expect(options(item)).toEqual([]);
    for (const action of [currency('ArtificersOrb'), punch, socket('Iron Rune')]) rejects(item, action);
    for (const action of [vaal, twice]) {
      const core = exportCraftingItemToCore(craft(item, action));
      expect(core).toMatchObject({ socketCount: 0, jewelSocketCount: 6, sockets: 'J J J J J J' });
      expect(formatItemToPobText(core, 'poe2')).toContain('Sockets: J J J J J J');
    }
  });

  it('converts all augment sockets immediately and restores them on removal or replacement', () => {
    const gloves = craft(createBlankCraftingItem('Burnished Gauntlets', ctx), punch);
    const corrupted = craft(gloves, twice);
    expect(corrupted.socketCount).toBe(3);
    const converted = craft(corrupted, socket(cadigan));
    expect(converted).toMatchObject({ socketCount: 0, jewelSocketCount: 1, runes: [cadigan] });
    expect(options(converted)).toEqual([]);
    rejects(converted, socket('Iron Rune'));
    const core = exportCraftingItemToCore(converted);
    expect(core).toMatchObject({ socketCount: 0, jewelSocketCount: 1, sockets: 'J', runes: [cadigan] });
    const text = formatItemToPobText(core, 'poe2');
    expect(text).toMatch(/^Sockets: J$/m);
    expect(text).toContain('Rune: ' + cadigan);
    const restored = importCoreItemToCrafting(core, ctx);
    const pasted = importCoreItemToCrafting(parseItemText(text, undefined, 'poe2')!, ctx);
    expect(pasted).toMatchObject({ socketCount: 0, jewelSocketCount: 1, runes: [cadigan] });
    expect(craft(pasted, replace('Iron Rune'))).toMatchObject({ socketCount: 1, jewelSocketCount: 0 });
    expect(craft(restored, remove)).toMatchObject({ socketCount: 3, jewelSocketCount: 0, runes: [] });
    expect(craft(restored, replace('Iron Rune'))).toMatchObject({ socketCount: 3, jewelSocketCount: 0, runes: ['Iron Rune'] });
    expect(craft(craft(converted, clear), remove)).toMatchObject({ socketCount: 1, jewelSocketCount: 0 });
    const clean = craft(gloves, socket(cadigan));
    for (const action of [currency('ArtificersOrb'), punch, socket('Iron Rune')]) rejects(clean, action);
    expect(craft(clean, twice)).toMatchObject({ socketCount: 0, jewelSocketCount: 1 });
    const mixed = craft({ ...gloves, jewelSocketCount: 1, jewelSocketLimit: 1 }, socket(cadigan));
    expect(exportCraftingItemToCore(mixed).sockets).toBe('J J');
    expect(craft(mixed, remove)).toMatchObject({ socketCount: 1, jewelSocketCount: 1 });
  });

  it('requires an empty item or a single replacement target for Cadigan', () => {
    const gloves = craft(craft(createBlankCraftingItem('Burnished Gauntlets', ctx), punch), twice);
    rejects(gloves, { ...socket(cadigan), fillAll: true });
    const one = craft(gloves, socket('Iron Rune'));
    expect(options(one)).not.toContain(cadigan);
    expect(getReplacementCraftRunes(one, 0).map(r => r.en)).toContain(cadigan);
    rejects(one, socket(cadigan));
    expect(craft(one, replace(cadigan))).toMatchObject({ socketCount: 0, jewelSocketCount: 1, runes: [cadigan] });
    const two = craft(one, socket('Adept Rune'));
    rejects(two, socket(cadigan));
    rejects(two, replace(cadigan));
    expect(getReplacementCraftRunes(two, 0).map(r => r.en)).not.toContain(cadigan);
  });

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
    const orb = currency('VaalCultivationOrb');
    expect(validateCraftAction(item, orb, [], ctx).valid).toBe(true);
    expect(craft(item, orb)).toMatchObject({ rarity: 'UNIQUE', itemClass: 'Amulet', corrupted: true });
    for (const cur of ctx.meta.currencies.filter(c => !['divine', 'socket', 'quality', 'vaal', 'vaal_cultivate'].includes(c.operation))) {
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
    expect(core.implicits).toContain('{enchant}Allocates Power');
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

  it('P0-9 & P2-7: preserves sanctified & cultivated+sanctified multipliers across PoB round-trip, emits {enchant}Allocates, and hardens scaleValues', () => {
    // 1. Sanctified non-mutated Unique (Astramentis +100 * 1.2 = +120)
    const astra = unique('Astramentis');
    astra.uniqueExplicits![0] = { ...astra.uniqueExplicits![0]!, range: 1, line: '+100 to all Attributes' };
    const sanctifiedAstra = craft(astra, { kind: 'sanctify' }, 42 / 45);
    expect(sanctifiedAstra.uniqueExplicits?.[0]?.sanctifiedMultiplier).toBe(1.2);
    const astraCore = exportCraftingItemToCore(sanctifiedAstra);
    expect(astraCore.explicits[0]).toBe('+120 to all Attributes');
    expect(astraCore.rawText).toContain('{corruptedRange:1.2}');
    const astraParsed = parseItemText(formatItemToPobText(astraCore, 'poe2'), undefined, 'poe2')!;
    expect(astraParsed.explicits[0]).toBe('+120 to all Attributes');
    expect(astraParsed.modLines?.find((m) => m.line === '+120 to all Attributes')?.corruptedRange).toBe(1.2);
    const astraReimported = importCoreItemToCrafting(astraParsed, ctx);
    expect(astraReimported.uniqueExplicits?.[0]).toMatchObject({ line: '+100 to all Attributes', sanctifiedMultiplier: 1.2 });
    expect(exportCraftingItemToCore(astraReimported).explicits[0]).toBe('+120 to all Attributes');

    // 2. Cultivated + Sanctified Unique (Ligurium Talisman +35 * 1.2 = +42 on non-mutated & mutated lines)
    const ligurium = { ...unique('Ligurium Talisman'), corrupted: true };
    const cultivated = craft(ligurium, currency('VaalCultivationOrb'), 0);
    // Keep slot 0 (+35 to maximum Energy Shield) intact and ensure at least one mutated line exists
    expect(cultivated.uniqueExplicits?.some((m) => m.isMutated)).toBe(true);
    const cleanForSanctify = { ...cultivated, corrupted: false };
    const cultSanctified = craft(cleanForSanctify, { kind: 'sanctify' }, 42 / 45);
    const ligCore = exportCraftingItemToCore(cultSanctified);
    expect(ligCore.rawText).toContain('{corruptedRange:1.2}');
    const ligText = formatItemToPobText(ligCore, 'poe2');
    expect(ligText).toContain('{corruptedRange:1.2}');
    const ligParsed = parseItemText(ligText, undefined, 'poe2')!;
    expect(ligParsed.explicits).toEqual(ligCore.explicits);
    if (ligCore.explicits.includes('+42 to maximum Energy Shield')) {
      expect(ligParsed.explicits).toContain('+42 to maximum Energy Shield');
    }

    // 3. P2-7: Unique anoint emits {enchant}Allocates ... and parses as bucket: 'enchant'
    const anointedAstra = craft(unique('Astramentis'), { kind: 'anoint', passiveId: '1', en: 'Pure Power', zh: '纯粹力量', zhTw: '純粹力量' });
    const anointedCore = exportCraftingItemToCore(anointedAstra);
    expect(anointedCore.implicits).toContain('{enchant}Allocates Pure Power');
    const anointedParsed = parseItemText(formatItemToPobText(anointedCore, 'poe2'), undefined, 'poe2')!;
    expect(anointedParsed.modLines).toContainEqual(expect.objectContaining({ line: 'Allocates Pure Power', bucket: 'enchant' }));

    // 4. scaleValues never scales fixed denominators, thresholds, durations, radii, skill levels, or structural socket/quality caps
    expect(scaleValues('10% increased Damage for each 200 Evasion Rating', 1.2)).toBe('12% increased Damage for each 200 Evasion Rating');
    expect(scaleValues('20% more Damage while above 75% Life', 1.2)).toBe('24% more Damage while above 75% Life');
    expect(scaleValues('30% increased Attack Speed while below 35% Life', 1.2)).toBe('36% increased Attack Speed while below 35% Life');
    expect(scaleValues('Enemies within 4 metres take 15% increased Damage', 1.2)).toBe('Enemies within 4 metres take 18% increased Damage');
    expect(scaleValues('Gain 10 Rage every 4 seconds', 1.2)).toBe('Gain 12 Rage every 4 seconds');
    expect(scaleValues('Grants Skill: Level 14 Perfect Squall', 1.2)).toBe('Grants Skill: Level 14 Perfect Squall');
    expect(scaleValues('Has 4 Augment Sockets', 1.2)).toBe('Has 4 Augment Sockets');
    expect(scaleValues('Maximum Quality is 40%', 1.2)).toBe('Maximum Quality is 40%');
  });

  it('P1-6: recognizes special socket limits on Corona Amulet, Grasping Ring, Stalking Belt, Kalguuran weapons, Bringer of Rain, and Greymake', () => {
    for (const [baseName, expectedMax] of [
      ['Corona Amulet', 1],
      ['Grasping Ring', 1],
      ['Stalking Belt', 1],
      ['Kalguuran Forgehammer', 3],
      ['Kalguuran Shortsword', 2],
      ['Runic Shortsword', 2],
    ] as const) {
      const blank = createBlankCraftingItem(baseName, ctx);
      expect(blank, baseName).toMatchObject({ socketLimit: expectedMax, baseSocketMax: expectedMax, socketCount: 0 });
      const punched = craft(blank, punch);
      expect(punched.socketCount, baseName).toBe(expectedMax);
    }

    for (const uniqueName of ['The Bringer of Rain', 'Greymake'] as const) {
      const item = unique(uniqueName);
      expect(item, uniqueName).toMatchObject({ socketLimit: 4, baseSocketMax: 4 });
      const punched = craft(item, punch);
      expect(punched.socketCount, uniqueName).toBe(4);
    }
  });

  it("P1-8: raises quality cleanly to 40% on Serle's Grit, Windripper, and Legacy of Serle's Grit-socketed maces", () => {
    const serle = unique("Serle's Grit");
    expect(baseQualityCap(serle)).toBe(40);
    const serleMax = craft(serle, currency('CurrencyWeaponQuality'));
    expect(serleMax.quality).toBe(40);
    expect(validateCraftAction(serleMax, currency('CurrencyWeaponQuality'), [], ctx).reasonCode).toBe('quality_cap');

    const windripper = unique('Windripper');
    expect(baseQualityCap(windripper)).toBe(40);
    const windripperMax = craft(windripper, currency('CurrencyWeaponQuality'));
    expect(windripperMax.quality).toBe(40);
    expect(validateCraftAction(windripperMax, currency('CurrencyWeaponQuality'), [], ctx).reasonCode).toBe('quality_cap');

    const mace = craft(craft(createBlankCraftingItem('Kalguuran Forgehammer', ctx), punch), socket("Legacy of Serle's Grit"));
    expect(baseQualityCap(mace)).toBe(40);
    expect(craft(mace, currency('CurrencyWeaponQuality')).quality).toBe(40);
  });
});
