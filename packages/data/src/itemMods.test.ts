import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  filterItemMods,
  getEssencesForGame,
  getItemModById,
  getItemModsForGame,
  registerItemMods,
  evaluateModSpawnTag,
  loadOfficialItemMods,
  type CompactItemModEntry,
  type CompactItemModsPayload,
} from './itemMods.js';
import { baseMatchesEquipmentSlot, getBaseItemStats, registerBaseItems, type CompactBaseItemsPayload } from './baseItems.js';
import { getCraftMetaForGame, loadOfficialCraftMeta, registerCraftMeta, type CraftMetaPayload } from './craftMeta.js';


const currentDir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DATA_DIR = path.resolve(currentDir, '../../../apps/web/public/data');

describe('PoE 2 1.0 crafting data contracts', () => {
  const readData = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA_DIR, file), 'utf8')) as T;

  it('retains every essence class map and trilingual name from 1.0', () => {
    const payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    expect(payload.essences.every(ess => Boolean(ess.en && ess.zh && ess.zhTw && ess.tier))).toBe(true);
    const classes = new Set(payload.essences.flatMap(ess => Object.keys(ess.mods)));
    for (const key of ['TrapTool', 'TowerShield', 'CrestShield', 'Targe', 'Buckler', 'Warstaff', 'One Hand Sword', 'Two Hand Sword', 'One Hand Axe', 'Two Hand Axe', 'Dagger', 'Flail', 'Talisman']) {
      expect(classes.has(key), key).toBe(true);
    }
    const abrasion = payload.essences.find(ess => ess.id === 'CurrencyLesserEssencePhysical')!;
    expect(abrasion.mods.TrapTool).toBe('LocalAddedPhysicalDamageTwoHand2');
    expect(abrasion.mods['Two Hand Sword']).toBe(abrasion.mods.Warstaff);
    const body = payload.essences.find(ess => ess.id === 'CurrencyLesserEssenceLife')!;
    expect(body.mods.TowerShield).toBe('IncreasedLife3');
    expect(body.mods.Buckler).toBe(body.mods.TowerShield);
    expect(payload.mods.some(mod => mod.at?.includes('no_cold_spell_mods'))).toBe(true);
    expect(payload.mods.some(mod => mod.wk?.some(([tag]) => tag === 'trap'))).toBe(true);
    expect(payload.mods.some(mod => mod.wk?.some(([tag]) => tag === 'sword'))).toBe(true);
    for (const mod of payload.mods) {
      if (mod.wk) expect(mod.w).toEqual(Object.fromEntries(mod.wk.filter(([, weight]) => weight > 0)));
      if (mod.sz) expect(mod.sz.join('\n'), mod.id).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
      if (mod.stw) expect(mod.stw.join('\n'), mod.id).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
    }
  });

  it('honors first-match-wins zero exclusions and default spawn weights', () => {
    const mod: CompactItemModEntry = { id: 'Synthetic', p: 'item', t: 'P', lv: 1, g: 'Synthetic', s: ['+1 to maximum Life'], w: { ring: 100, default: 10 }, wk: [['no_life_mods', 0], ['ring', 100], ['default', 10]] };
    expect(evaluateModSpawnTag(mod, ['no_life_mods', 'ring'])).toEqual({ canSpawn: false, matchedTag: 'no_life_mods', rawWeight: 0 });
    expect(evaluateModSpawnTag(mod, new Set(['ring']))).toEqual({ canSpawn: true, matchedTag: 'ring', rawWeight: 100 });
    expect(evaluateModSpawnTag(mod, [])).toEqual({ canSpawn: true, matchedTag: 'default', rawWeight: 10 });
    expect(evaluateModSpawnTag({ ...mod, wk: [['default', 0]], w: {} }, ['ring']).canSpawn).toBe(false);
    expect(evaluateModSpawnTag({ ...mod, wk: undefined }, ['ring']).rawWeight).toBe(100);
  });

  it('exposes current base crafting metadata without losing viewer fields', () => {
    const bases = readData<CompactBaseItemsPayload>('poe2-bases.json');
    const meta = readData<CraftMetaPayload>('poe2-craft-meta.json');
    expect(bases.count).toBe(1831);
    expect(Object.keys(meta.extraBases ?? {})).toHaveLength(18);
    registerBaseItems(bases);
    const trap = getBaseItemStats('Basket Trap', 0, 'poe2')!;
    expect(trap.itemType).toBe('Trap');
    expect(trap.itemClass).toBe('Trap');
    expect(trap.tags).toContain('trap');
    expect(trap.tags).toContain('ezomyte_basetype');
    expect(trap.craftTags).toEqual(['ranged', 'trap', 'two_hand_weapon', 'twohand', 'weapon']);
    expect(getBaseItemStats('Crude Bow', 0, 'poe2')?.socketLimit).toBe(4);
    expect(getBaseItemStats('Aegis Buckler', 0, 'poe2')?.subType).toBe('Evasion');
    expect(meta.extraBases?.['Lesser Life Flask']).toMatchObject({ c: 'Life Flask', sk: 0 });
    expect(meta.extraBases?.['Lesser Mana Flask']).toMatchObject({ c: 'Mana Flask', sk: 0 });
    expect(baseMatchesEquipmentSlot('Flask 1', { itemType: 'Life Flask', itemClass: 'Life Flask' }, 'poe2')).toBe(true);
    expect(baseMatchesEquipmentSlot('Flask 2', { itemType: 'Mana Flask', itemClass: 'Mana Flask' }, 'poe2')).toBe(true);
    expect(bases.bases['Anemic Flask']).toBeUndefined();
    expect(meta.extraBases?.['Anemic Flask']).toBeUndefined();
    expect(bases.bases['Aegis Quarterstaff']?.t).toBe('Quarterstaff');
    expect(bases.bases['Aegis Quarterstaff']?.tg).toContain('warstaff');
  });

  it('accepts legacy aliases and distinct viewer and crafting metadata', () => {
    registerBaseItems({ game: 'poe2', count: 2, bases: {
      'Synthetic Legacy Base': { c: 'Warstaff', tg: ['warstaff'], st: 'Warstaff', rq: [60, 20, 30, 0], sk: 4 },
      'Synthetic Dual Base': { t: 'Quarterstaff', c: 'Warstaff', g: ['viewer'], tg: ['craft'], sk: 0 },
    } });
    expect(getBaseItemStats('Synthetic Legacy Base', 0, 'poe2')).toMatchObject({ itemType: 'Warstaff', itemClass: 'Warstaff', craftTags: ['warstaff'], tags: ['warstaff'], subType: 'Warstaff', socketLimit: 4, req: { level: 60, str: 20, dex: 30, int: 0 } });
    expect(getBaseItemStats('Synthetic Dual Base', 0, 'poe2')).toMatchObject({ itemType: 'Quarterstaff', itemClass: 'Warstaff', craftTags: ['viewer'], tags: ['craft'], socketLimit: 0 });
  });

  it('retains empirical slot weights and complete trilingual crafting catalogs', () => {
    const meta = readData<CraftMetaPayload>('poe2-craft-meta.json');
    expect(meta.patchTarget).toBe('1.0');
    expect(Object.keys(meta.modWeights ?? {})).toHaveLength(1320);
    expect(meta.modWeights?.AddedColdDamage1).toBe(500);
    expect(Object.values(meta.modWeights ?? {}).some(weight => typeof weight === 'object')).toBe(true);
    expect(Object.keys(meta.familyWeights)).toHaveLength(62);
    for (const entries of [meta.currencies, meta.omens, meta.bones, meta.catalysts, meta.fluxes]) {
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.every(entry => Boolean(entry.en && entry.zh && entry.zhTw))).toBe(true);
    }
    expect(registerCraftMeta(meta)).toBe(meta);
    expect(getCraftMetaForGame()).toBe(meta);
  });

  it('keeps PoE 2 crafting datasets out of PoE 1 calls', async () => {
    registerItemMods(readData<CompactItemModsPayload>('poe2-item-mods.json'));
    expect(getItemModsForGame('poe1')).toEqual([]);
    expect(getEssencesForGame('poe1')).toEqual([]);
    expect(getCraftMetaForGame('poe1')).toBeNull();
    expect(await loadOfficialItemMods('poe1')).toBe(0);
    expect(await loadOfficialCraftMeta('poe1')).toBeNull();
  });
  it('ships current PoE 2 equipment mod pools and localized essences', () => {
    const payload = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DATA_DIR, 'poe2-item-mods.json'), 'utf8'),
    ) as CompactItemModsPayload;

    expect(payload.game).toBe('poe2');
    expect(payload.mods).toHaveLength(3752);
    expect(payload.counts.item).toBe(2621);
    expect(payload.counts.alloy).toBe(51);
    expect(payload.essences).toHaveLength(82);

    const registered = registerItemMods(payload);
    expect(registered).toBe(payload.mods.length);
    expect(getItemModsForGame('poe2').length).toBe(payload.mods.length);
    expect(getEssencesForGame('poe2').length).toBe(payload.essences.length);

    // Every major pool present
    for (const pool of ['item', 'corrupted', 'desecrated', 'jewel', 'flask', 'charm'] as const) {
      expect(payload.counts[pool] ?? 0, `pool ${pool}`).toBeGreaterThan(20);
    }

    // Trade2 omits some new 1.0 and disabled stats; retain available translations.
    const zhHits = payload.mods.filter((m) => m.sz && m.sz.some((line, idx) => line !== m.s[idx])).length;
    expect(zhHits / payload.mods.length).toBeGreaterThanOrEqual(0.79);

    // Spot-check lookups & tag filtering
    const str8 = getItemModById('Strength8');
    expect(str8).toBeDefined();
    expect(str8?.t).toBe('S');
    expect(str8?.sz?.[0]).toContain('力量');

    const ringPrefixes = filterItemMods({ pool: 'item', type: 'P', weightTags: ['ring'], maxLevel: 82 });
    expect(ringPrefixes.length).toBeGreaterThan(30);
    expect(ringPrefixes.every((m) => m.t === 'P' && m.lv <= 82 && (m.w.ring ?? 0) > 0)).toBe(true);
  });
});
