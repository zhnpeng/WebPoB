import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import {
  getCraftModTemplateById, getImplicitModById, modBelongsToPool, queryCraftModFamilies,
  registerBaseItems, registerCraftMeta, registerCraftMods, registerItemMods,
  type CompactItemModsPayload, type CraftModPoolId,
} from '@webpob/data';
import {
  applyCraftAction, buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  exportCraftingItemToCore, importCoreItemToCrafting,
  DEFAULT_CRAFT_PRICES, instantiateRolledMod, listAvailableGoalGroups, resolveEssenceModIdForItem,
  validateCraftAction, type CraftDataContext, type CraftingItemState, type PoolQueryOptions,
} from '../index.js';

let ctx: CraftDataContext;
let payload: CompactItemModsPayload;

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  payload = read('item-mods');
  registerItemMods(payload);
  registerCraftMods(read('craft-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

function rare(name: string, itemLevel = 82) {
  return createBlankCraftingItem(name, ctx, { rarity: 'RARE', itemLevel });
}

function tiers(item: CraftingItemState, opts?: PoolQueryOptions) {
  const report = computePoolProbabilities(item, ctx, opts);
  return [...report.prefixGroups, ...report.suffixGroups].flatMap(g => g.tiers);
}

function suffixIds(name: string, pool: CraftModPoolId) {
  const item = rare(name);
  if (item.slotType === 'Any') throw new Error('Missing equipment slot');
  return queryCraftModFamilies({
    game: 'poe2', baseEntry: ctx.bases[name], slot: item.slotType, kind: 'suffix', pool,
  }).flatMap(f => f.tiers.map(t => t.id));
}

function withSuffix(name: string, level = 82) {
  const item = rare(name, level);
  const suffix = tiers(item).find(t => t.side === 'S')!;
  item.suffixes.push(instantiateRolledMod(suffix.mod, 'S', () => 0));
  return item;
}

function checkTemplate(id: string, range: string) {
  const mod = ctx.modById.get(id)!;
  for (const lines of [mod.s, mod.sz, mod.stw]) expect(lines?.[0], id).toContain(`(${range})`);
  expect(getCraftModTemplateById('poe2', id)).toBe(mod.s[0]);
}

describe('PoE 2 1.0.1 crafting catalogs', () => {
  it.each(['Twilight Longsword', 'Montante (Bejewelled)', 'Ornate Longsword'])('crafts %s with separate jewel and augment sockets', baseName => {
    const blank = createBlankCraftingItem(baseName, ctx);
    expect(blank).toMatchObject({ socketCount: 0, jewelSocketCount: 1 });
    const state = applyCraftAction(blank, { kind: 'currency', id: 'ArtificersOrb' }, [], ctx).nextState;
    const expected = { baseName, baseTypeId: ctx.bases[baseName]!.baseTypeId, socketCount: 1, socketLimit: 1,
      jewelSocketCount: 1, jewelSocketLimit: 1, implicits: ['Bejewelled'] };
    expect(state).toMatchObject(expected);
    const core = exportCraftingItemToCore(state);
    expect(core).toMatchObject({ baseTypeId: expected.baseTypeId, socketCount: 1, jewelSocketCount: 1 });
    delete core.craftState;
    expect(importCoreItemToCrafting({ ...core, baseName: baseName.replace(' (Bejewelled)', '') }, ctx)).toMatchObject(expected);
    expect(exportCraftingItemToCore({ ...state, destroyed: true }).jewelSocketCount).toBeUndefined();
  });

  it.each([
    ['Runeforged Shortsword', '47-71', 8],
    ['Runeforged Arced Blade', '46-85', 10],
  ] as const)('imports the high-critical %s clipboard base into crafting', (name, damage, crit) => {
    const item = parseItemText(['Rarity: NORMAL', name, '--------', 'Physical Damage: ' + damage,
      '--------', 'Item Level: 80'].join('\n'), 'sword', 'poe2')!;
    const state = importCoreItemToCrafting(item, ctx);
    expect(state.baseName).toBe(name + ' (#2)');
    expect(ctx.bases[state.baseName]).toMatchObject({ baseTypeId: item.baseTypeId, weapon: { critChance: crit } });
  });

  it('preserves the default Montante base with two available augment sockets', () => {
    expect(createBlankCraftingItem('Montante', ctx)).toMatchObject({
      socketLimit: 2, socketCount: 0, jewelSocketLimit: 0, jewelSocketCount: 0,
      implicits: ['(15-20)% increased Area of Effect for Attacks'],
    });
  });

  it('counts every pool including shared rows and retains unique IDs', () => {
    expect(ctx.meta.patchTarget).toBe('1.0.1');
    expect(payload.counts.total).toBe(ctx.modById.size);
    expect(payload.counts.essences).toBe(ctx.essenceById.size);
    expect(ctx.mods).toHaveLength(ctx.modById.size);
    expect(ctx.essences).toHaveLength(ctx.essenceById.size);
    for (const pool of new Set(ctx.mods.map(m => m.p))) {
      expect(payload.counts[pool], pool).toBe(ctx.mods.filter(m => modBelongsToPool(m, pool)).length);
    }
  });

  it('includes both Amulet life implicits', () => {
    expect(getImplicitModById('poe2', 'AmuletImplicitLifeRegenerationPercent1')).toEqual({
      template: 'Regenerate (1.5-3)% of maximum Life per second', tags: ['life', 'resource', 'life_regen'],
    });
    expect(getImplicitModById('poe2', 'AmuletImplicitIncreasedMaximumLifePercent1')).toEqual({
      template: '(5-7)% increased maximum Life', tags: ['life', 'resource'],
    });
  });
});

describe('Conqueror Essences', () => {
  it.each([
    ['Sanguar', 'EmpoweredSpells', '血兽精华', 20, 30, ['Ashen Staff', 'Acrid Wand'], 'Broadsword'],
    ['Bloodbound', 'CriticalHits', '血誓精华', 21, 27, [
      'Broadsword', 'Ancestral Sword', 'Amphora Trap', 'Bloodletting Dagger', 'Crude Bow', 'Aegis Quarterstaff',
    ], 'Acrid Wand'],
  ] as const)('replaces a Rare modifier with the %s suffix on eligible weapons', (type, effect, expectedZh, min, max, bases, invalid) => {
    const id = `CurrencyConquerors${type}Essence`;
    const modId = `EssenceVampireCorruptedBloodWith${effect}1`;
    const action = { kind: 'essence', id } as const;
    expect(ctx.essenceById.get(id)).toMatchObject({ tier: 'corrupted', lv: 1, type, zh: expectedZh });
    expect(DEFAULT_CRAFT_PRICES.materials[id]).toBe(DEFAULT_CRAFT_PRICES.materials['essence:corrupted']);
    checkTemplate(modId, `${min}-${max}`);
    for (const name of bases) {
      const item = withSuffix(name);
      expect(suffixIds(name, 'essence')).toContain(modId);
      expect(listAvailableGoalGroups(name, 82, ctx)).toContainEqual(expect.objectContaining({
        origin: 'essence', side: 'S', bestModId: modId,
      }));
      expect(validateCraftAction({ ...item, rarity: 'MAGIC' }, action, [], ctx).valid).toBe(false);
      for (const [roll, expected] of [[0, min], [0.999, max]] as const) {
        const result = applyCraftAction(item, action, [], ctx, () => roll);
        expect(result.ok, name).toBe(true);
        expect(result.removedAffixes).toHaveLength(1);
        expect(result.addedAffixes[0]).toMatchObject({
          modId, level: 63, pool: 'essence', side: 'S', isCrafted: true, rolls: [expected],
        });
        const affix = result.addedAffixes[0]!;
        for (const lines of [affix.enLines, affix.zhLines, affix.zhTwLines]) expect(lines[0]).toContain(`${expected}%`);
      }
    }
    expect(validateCraftAction(withSuffix(invalid), action, [], ctx).valid).toBe(false);
    expect(suffixIds(invalid, 'essence')).not.toContain(modId);
  });

  it('maps all fourteen Bloodbound weapon classes including TrapTool and Warstaff aliases', () => {
    const essence = ctx.essenceById.get('CurrencyConquerorsBloodboundEssence')!;
    const classes = ['One Hand Sword', 'One Hand Axe', 'One Hand Mace', 'Two Hand Sword', 'Two Hand Axe',
      'Two Hand Mace', 'Spear', 'Bow', 'Warstaff', 'Dagger', 'Crossbow', 'Flail', 'Talisman', 'TrapTool'];
    expect(Object.keys(essence.mods).sort()).toEqual(classes.sort());
    for (const cls of [...classes, 'Trap', 'Quarterstaff']) {
      expect(resolveEssenceModIdForItem(essence, cls)).toBe('EssenceVampireCorruptedBloodWithCriticalHits1');
    }
  });
});

describe('Bloodvial of Eldra and Sceptres', () => {
  it.each(['Aged Tower Shield', 'Aegis Buckler', 'Antler Focus'])('reforges each eligible Eldra suffix on %s', name => {
    const item = withSuffix(name, 65);
    const expected = ['ConquerorsShieldFociAdditionalTotem1', 'ConquerorsShieldFociCooldownRecovery1',
      'ConquerorsShieldFociReducedCritDamageTaken1'];
    if (name !== 'Antler Focus') expected.push('ConquerorsShieldMaxBlock1');
    expect(suffixIds(name, 'bloodmarked').sort()).toEqual(expected.sort());
    const action = { kind: 'mark', id: 'ConquerorsReforgeEzomyte', targetUid: item.suffixes[0]!.uid } as const;
    expect(validateCraftAction({ ...item, itemLevel: 64 }, action, [], ctx).valid).toBe(false);
    const mark = applyCraftAction(item, action, [], ctx, () => 0);
    expect(mark.ok).toBe(true);
    const rolled = new Set<string>();
    for (let i = 0; i < expected.length; i++) {
      const bench = applyCraftAction(mark.nextState, { kind: 'reforge_marks' }, [], ctx, () => (i + 0.5) / expected.length);
      expect(bench.ok).toBe(true);
      const affix = bench.addedAffixes[0]!;
      expect(affix).toMatchObject({ side: 'S', level: 65, isBloodforged: true, isFractured: true });
      expect(affix.modTags).toContain('conquerors_ezomyte_mod');
      rolled.add(affix.modId);
    }
    expect(rolled).toEqual(new Set(expected));
    expect(tiers(item, { pool: 'bloodforged', bloodforgedFaction: 'karui' })).toHaveLength(0);
  });

  it('gates Puppet Master by item level and exposes both Karui suffixes on Sceptres', () => {
    const name = 'Aromatic Sceptre';
    const puppet = (level: number) => tiers(rare(name, level)).filter(t => t.mod.id.startsWith('PuppetMasterChance'));
    expect(puppet(54)).toHaveLength(0);
    expect(puppet(55).map(t => t.mod.id)).toEqual(['PuppetMasterChance1']);
    expect(puppet(75).map(t => [t.mod.id, t.tierRank])).toEqual([['PuppetMasterChance2', 1], ['PuppetMasterChance1', 2]]);
    checkTemplate('PuppetMasterChance1', '20-35');
    checkTemplate('PuppetMasterChance2', '36-50');
    expect(suffixIds(name, 'base')).toEqual(expect.arrayContaining(['PuppetMasterChance1', 'PuppetMasterChance2']));
    const ids = ['ConquerorsSceptreAlliesGainRage1', 'ConquerorsSceptrePuppetMasterEffect1'];
    const blood = tiers(rare(name), { pool: 'bloodforged', bloodforgedFaction: 'karui' });
    expect(blood.map(t => t.mod.id).sort()).toEqual(ids);
    expect(suffixIds(name, 'bloodmarked').sort()).toEqual(ids);
    const rage = 'ConquerorsSceptreAlliesGainRage1';
    expect(getCraftModTemplateById('poe2', rage)).toContain('3 Rage per second');
    expect(ctx.modById.get(rage)?.s[0]).toBe(getCraftModTemplateById('poe2', rage));
    expect(ctx.modById.get(rage)?.sz?.[0]).toContain('3 点怒火');
    expect(ctx.modById.get(rage)?.stw?.[0]).toContain('3盛怒');
  });
});

describe('Jewellery rolls and calibrated weights', () => {
  it('buffs the four Ring damage types and six Amulet spell damage tiers in both catalogs', () => {
    const ring = tiers(rare('Gold Ring'));
    for (const element of ['Fire', 'Cold', 'Lightning', 'Chaos']) {
      ['12-14', '15-18', '19-23', '24-28', '29-34', '35-40'].forEach((range, index) => {
        const id = `${element}DamagePercent${index + 1}`;
        checkTemplate(id, range);
        expect(ring.find(t => t.mod.id === id)?.baseWeight, id).toBe(750);
      });
    }
    const amulet = tiers(rare('Amber Amulet'));
    ['14-18', '19-23', '24-28', '29-34', '35-41', '42-48'].forEach((range, index) => {
      const id = `SpellDamage${index + 1}`;
      checkTemplate(id, range);
      expect(amulet.some(t => t.mod.id === id)).toBe(true);
    });
  });

  it.each([['Gold Ring', 5], ['Amber Amulet', 6]] as const)('weights all Cast Speed tiers on %s', (name, count) => {
    const cast = tiers(rare(name)).filter(t => t.mod.id.startsWith('CastSpeedJewellery'));
    expect(cast).toHaveLength(count);
    for (const t of cast) expect(t.baseWeight).toBe(1000);
  });

  it.each([
    ['Gold Ring', 7, 800], ['Amber Amulet', 10, 800], ['Rusted Cuirass', 11, 1000],
    ['Rawhide Belt', 9, 1000], ['Ancient Visor', 8, 1000], ['Adherent Leggings', 8, 1000],
  ] as const)('preserves slot-specific Life Regeneration weights on %s', (name, count, weight) => {
    const regen = tiers(rare(name)).filter(t => t.mod.g === 'LifeRegeneration');
    expect(regen).toHaveLength(count);
    for (const t of regen) expect(t.baseWeight, t.mod.id).toBe(weight);
  });
});

it.each([
  ['One Hand Sword', '1HSword'], ['Two Hand Sword', '2HSword'], ['TrapTool', 'Trap'],
])('resolves the correct weapon tags for an unregistered %s base', (itemClass, weapon) => {
  const item = { ...rare('Unregistered Base'), itemClass };
  const pending = applyCraftAction(item, { kind: 'bone', id: 'PreservedJawbone' }, ['OmenoftheLiege'], ctx, () => 0);
  expect(pending.ok).toBe(true);
  const pool = tiers(item, { pool: 'desecrated', requiredDesecrationTag: 'amanamu_mod' });
  expect(pool).toHaveLength(4);
  expect(pool.every(t => t.mod.id.startsWith(`AbyssMod${weapon}Amanamu`))).toBe(true);
});

describe.each([
  ['OmenoftheBlackblooded', 'kurgal_mod', 'Kurgal'],
  ['OmenoftheSovereign', 'ulaman_mod', 'Ulaman'],
  ['OmenoftheLiege', 'amanamu_mod', 'Amanamu'],
])('%s', (omen, tag, boss) => {
  it.each([
    ['Broadsword', '1HSword'], ['Ancestral Sword', '2HSword'],
    ['Amphora Trap', 'Trap'], ['Bloodletting Dagger', 'Dagger'],
  ])('restricts both sides on %s to the correct boss and weapon', (name, weapon) => {
    const item = rare(name);
    const pool = tiers(item, { pool: 'desecrated', requiredDesecrationTag: tag });
    expect(pool).toHaveLength(6);
    for (const { mod } of pool) {
      expect(mod.tags, mod.id).toContain(tag);
      expect(mod.id).toMatch(new RegExp(`^AbyssMod(${weapon}|GenWeapon)${boss}`));
    }
    for (const [side, sideOmen] of [['P', 'OmenofSinistralNecromancy'], ['S', 'OmenofDextralNecromancy']] as const) {
      const bone = applyCraftAction(item, { kind: 'bone', id: 'PreservedJawbone' }, [omen, sideOmen], ctx, () => 0);
      expect(bone.ok).toBe(true);
      expect(bone.validation.consumedOmenIds).toContain(omen);
      expect(bone.nextState.pendingDesecration).toMatchObject({ side, desecrationTag: tag });
      const reveal = applyCraftAction(bone.nextState, { kind: 'reveal' }, [], ctx, () => 0);
      const choices = reveal.nextState.pendingDesecration!.revealedChoices!;
      expect(choices).toHaveLength(3);
      expect(choices.map(a => a.modId).sort()).toEqual(pool.filter(t => t.side === side).map(t => t.mod.id).sort());
    }
  });
});

it('falls back to registered base itemClass when state.itemClass is omitted on Gold Ring, Ruby jewel, and Broadsword', () => {
  const ring = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'RARE', itemLevel: 82 });
  delete (ring as Partial<typeof ring>).itemClass;
  const report = computePoolProbabilities(ring, ctx, { pool: 'item', ignoreSlotCapacity: true });
  const regen = report.suffixGroups.find(g => g.group === 'LifeRegeneration');
  expect(regen).toBeDefined();
  expect(regen!.tiers[0]!.baseWeight).toBe(800);

  const ruby = createBlankCraftingItem('Ruby', ctx, { rarity: 'RARE', itemLevel: 82 });
  ruby.suffixes = [
    { uid: 's1', modId: 'JewelArmourBreakDuration', side: 'S', pool: 'jewel', group: 'ArmourBreakDuration', level: 1, rolls: [15], enLines: ['15%'], zhLines: ['15%'], zhTwLines: ['15%'], isFractured: false, isCrafted: false, isDesecrated: false },
    { uid: 's2', modId: 'JewelBannerDuration', side: 'S', pool: 'jewel', group: 'BannerDuration', level: 1, rolls: [15], enLines: ['15%'], zhLines: ['15%'], zhTwLines: ['15%'], isFractured: false, isCrafted: false, isDesecrated: false },
  ];
  delete (ruby as Partial<typeof ruby>).itemClass;
  const rubyReport = computePoolProbabilities(ruby, ctx);
  expect(rubyReport.suffixGroups).toHaveLength(0);

  const sword = createBlankCraftingItem('Broadsword', ctx, { rarity: 'RARE', itemLevel: 82 });
  delete (sword as Partial<typeof sword>).itemClass;
  const desReport = computePoolProbabilities(sword, ctx, { pool: 'desecrated', requiredDesecrationTag: 'kurgal_mod', ignoreSlotCapacity: true });
  expect(desReport.prefixGroups.length + desReport.suffixGroups.length).toBeGreaterThan(0);
});

it('rejects conflicting Omens in the same exclusiveGroup when passed directly to validateCraftAction', () => {
  const ring = rare('Gold Ring');
  const res = applyCraftAction(
    ring,
    { kind: 'currency', id: 'DivineOrb' },
    ['OmenoftheBlessed', 'OmenofSanctification'],
    ctx,
    () => 0,
  );
  expect(res.ok).toBe(false);
  expect(res.validation.reasonCode).toBe('conflicting_omens');
});
