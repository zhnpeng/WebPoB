import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CompactItemModsPayload } from './itemMods.js';
import type { EquipmentSlotId, GameId } from '@webpob/core';
import {
  BASE_ITEM_STATS, baseMatchesEquipmentSlot, getBaseItemStats, getFallbackCraftTagsForSlot,
  registerBaseItems, type CompactBaseItemsPayload,
} from './baseItems.js';
import {
  getAvailablePoolsForGame, getCraftModsForGame, hasOfficialCraftModsLoaded,
  matchItemModLineToCraftFamily, queryCraftModFamilies, registerCraftMods,
  type CompactCraftModsPayload, type CraftModKind, type CraftModPoolId,
} from './craftMods.js';

const read = <T>(file: string): T => JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../../../apps/web/public/data/${file}`, import.meta.url)), 'utf8'));
const contracts = Object.fromEntries((['poe1', 'poe2'] as const).map(game => [game, {
  mods: read<CompactCraftModsPayload>(`${game}-craft-mods.json`),
  bases: read<CompactBaseItemsPayload>(`${game}-bases.json`),
}])) as Record<GameId, { mods: CompactCraftModsPayload; bases: CompactBaseItemsPayload }>;

beforeEach(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerBaseItems(contracts[game].bases);
    registerCraftMods(contracts[game].mods);
  }
});

function query(game: GameId, slot: EquipmentSlotId, base: string, pool: CraftModPoolId | 'all' = 'all', kind?: CraftModKind) {
  const baseEntry = getBaseItemStats(base, 0, game);
  expect(baseEntry, `missing base ${base}`).toBeDefined();
  return (kind ? [kind] : ['prefix', 'suffix', 'corrupted', 'implicit'] as const)
    .flatMap(k => queryCraftModFamilies({ game, slot, baseEntry, pool, kind: k }));
}

const mainHandSlots = ['Weapon 1', 'Weapon 1 Swap'] as const;
const offHandSlots = ['Weapon 2', 'Weapon 2 Swap'] as const;

describe('upstream base name export', () => {
  it.each(['poe1', 'poe2'] as const)('resolves display names and legacy table keys for %s', async game => {
    // Load the offline sync entrypoint by URL; it is outside the data package's build root.
    const { readBases } = await import(new URL('../../../scripts/sync-data/src/exportCraftMods.ts', import.meta.url).href);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-base-names-'));
    try {
      fs.mkdirSync(path.join(dir, 'Bases'));
      fs.writeFileSync(path.join(dir, 'Bases', 'fixture.lua'), `itemBases["Metadata/Items/TestBow"] = {
  name = "Test Bow",
  type = "Bow",
  tags = { bow = true, ranged = true, },
}
itemBases["Metadata/Items/TestTrap"] = {
  name = "Test Trap",
  type = "TrapTool",
  tags = { trap = true, ranged = true, },
}
itemBases["Metadata/Items/TestQuarterstaff"] = {
  name = "Test Quarterstaff",
  type = "Staff",
  tags = { warstaff = true, },
}
itemBases["Legacy Sword"] = {
  type = "One Handed Sword",
  tags = { sword = true, },
}
`);
      const bases = await readBases(dir, game);
      expect([...bases.keys()]).toEqual(['Test Bow', 'Test Trap', 'Test Quarterstaff', 'Legacy Sword']);
      expect(bases.get('Test Bow')).toMatchObject({ type: 'Bow', tags: { ranged: true } });
      expect(bases.get('Test Trap')?.type).toBe(game === 'poe2' ? 'Trap' : 'TrapTool');
      expect(bases.get('Test Quarterstaff')?.type).toBe(game === 'poe2' ? 'Quarterstaff' : 'Staff');
      expect(bases.get('Legacy Sword')).toMatchObject({ type: 'One Handed Sword' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('upstream craft contracts', () => {
  it.each([
    ['Amulet', 'Crimson Amulet', 'suffix', ['GlobalSpellGemsLevel3', 'GlobalProjectileSkillGemLevel3']],
    ['Weapon 1', 'Gelid Staff', 'corrupted', ['CorruptionGlobalColdSpellGemsLevel1', 'CorruptionGlobalChaosSpellGemsLevel1']],
  ] as const)('preserves exclusion metadata on exact tiers offered for %s (%s)', (slot, base, kind, ids) => {
    const families = query('poe2', slot, base, 'all', kind);
    const first = families.find(f => f.tiers.some(tier => tier.id === ids[0]));
    const second = families.find(f => f.tiers.some(tier => tier.id === ids[1]));
    expect(first?.group).not.toBe(second?.group);
    expect(first?.tiers.find(tier => tier.id === ids[0])?.families).toContain('IncreaseSocketedGemLevel');
    expect(second?.tiers.find(tier => tier.id === ids[1])?.families).toContain('IncreaseSocketedGemLevel');
  });

  it('exposes one family per active Alloy with its exact first-match weight clauses', () => {
    const { mods } = read<CompactItemModsPayload>('poe2-item-mods.json');
    const all = contracts.poe2.mods.families.filter(f => f.pool === 'alloy');
    expect(all).toHaveLength(46);
    expect(getAvailablePoolsForGame('poe1')).not.toContain('alloy');
    expect(getAvailablePoolsForGame('poe2')).toEqual(['base', 'abyss', 'breach', 'essence', 'alloy', 'bloodmarked', 'corrupted']);
    for (const mod of mods.filter(m => m.p === 'alloy')) {
      const family = all.find(f => f.tiers[0]?.id === mod.id);
      if (!Object.keys(mod.w).length) {
        expect(family, mod.id).toBeUndefined();
        continue;
      }
      expect(family?.tiers).toHaveLength(1);
      expect(family?.weightKeys).toEqual(Object.keys(mod.w).sort());
      expect(family?.excludeKeys ?? []).toEqual(mod.wk!.filter(([key, w]) => key !== 'default' && !w).map(([key]) => key).sort());
      expect(family?.tiers[0]).toMatchObject({ ilvl: mod.lv, template: mod.s.join('\n') });
    }
    const ring = query('poe2', 'Ring 1', 'Gold Ring', 'alloy');
    expect(ring.map(f => f.tiers[0]!.id).sort()).toEqual(['AlloyAttackSpeedRing1', 'AlloyEffectOfResistanceMods1', 'AlloyMaximumRunicWard1']);
    expect(ring.find(f => f.kind === 'suffix')?.tiers[0]).toMatchObject({ ilvl: 45, template: '(7-9)% increased Attack Speed' });
    expect(ring.every(f => f.excludeKeys?.includes('armour'))).toBe(true);
    const mail = query('poe2', 'Body Armour', 'Grasping Mail', 'alloy');
    expect(mail.length).toBeGreaterThan(0);
    expect(mail.some(f => f.weightKeys.includes('ring'))).toBe(false);
    expect(all.filter(f => f.weightKeys.includes('weapon')).every(f => f.excludeKeys?.includes('claw'))).toBe(true);
  });

  it('offers concrete attribute, Abyss and Delirium Essence outcomes on the right slots', () => {
    const amulet = query('poe2', 'Amulet', 'Gold Amulet', 'essence', 'suffix').flatMap(f => f.tiers);
    for (const name of ['Strength', 'Dexterity', 'Intelligence']) {
      expect(amulet).toContainEqual(expect.objectContaining({
        id: 'EssencePercent' + name + '1', template: '(7-10)% increased ' + name, ilvl: 72,
      }));
    }
    const ring = query('poe2', 'Ring 1', 'Gold Ring', 'essence');
    expect(ring.flatMap(f => f.tiers).some(t => /^EssencePercent|^EssenceGrantedPassive/.test(t.id))).toBe(false);
    expect(ring.filter(f => f.group === 'AbyssTargetMod').map(f => f.kind).sort()).toEqual(['prefix', 'suffix']);
    expect(query('poe2', 'Body Armour', 'Grand Regalia', 'essence', 'prefix')
      .flatMap(f => f.tiers).some(t => t.id === 'EssenceGrantedPassive' && t.ilvl === 1)).toBe(true);
  });

  it.each(['poe1', 'poe2'] as const)('%s loads every expected equipment pool with canonical tiers', game => {
    const payload = contracts[game].mods;
    expect(registerCraftMods(payload)).toBeGreaterThan(500);
    expect(hasOfficialCraftModsLoaded(game)).toBe(true);
    expect(new Set(payload.families.map(f => f.id)).size).toBe(payload.families.length);
    expect(payload.version).toBe(game === 'poe1' ? '3_30' : '1_0');
    for (const pool of getAvailablePoolsForGame(game)) {
      expect(payload.families.filter(f => f.pool === pool).length, pool).toBeGreaterThan(0);
    }
    for (const family of getCraftModsForGame(game)) {
      expect(family.weightKeys.length).toBeGreaterThan(0);
      expect(family.weightKeys).not.toContain('default');
      expect(family.weightKeys.join(' ')).not.toMatch(/(?:breach_desecration|ulaman_mod|amanamu_mod|kurgal_mod|_shaper|_elder)/);
      expect(family.tiers.map(t => t.tier)).toEqual(family.tiers.map((_, i) => i + 1));
      expect(family.tiers.map(t => t.ilvl)).toEqual(family.tiers.map(t => t.ilvl).sort((a, b) => b - a));
      for (const tier of family.tiers) {
        expect(tier.template).not.toMatch(/\[[^\]]+\|/);
        expect(tier.template.length).toBeGreaterThan(0);
      }
    }
  });

  it('enriches all existing bases and preserves translated names and base stats', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const base of Object.values(contracts[game].bases.bases)) {
        expect(base.t).toBeTruthy();
        expect(base.g).toEqual([...new Set(base.g)].sort());
        expect(base.g).not.toContain('default');
      }
    }
    expect(contracts.poe1.bases.bases['Vaal Regalia']).toMatchObject({ a: [0, 0, 197, 0], zh: '瓦尔法衣', t: 'Body Armour' });
    expect(getBaseItemStats('Dueling Wand', 0, 'poe2')).toMatchObject({ itemType: 'Wand', craftTags: expect.arrayContaining(['wand']) });
    expect(getBaseItemStats('Wrapped Quarterstaff', 0, 'poe2')?.itemType).toBe('Quarterstaff');
    expect(getBaseItemStats('Ashen Staff', 0, 'poe2')?.itemType).toBe('Staff');
  });

  it('keeps caster Staff and martial Quarterstaff crafting pools separate', () => {
    const caster = query('poe2', 'Weapon 1', 'Ashen Staff', 'base', 'prefix');
    const martial = query('poe2', 'Weapon 1', 'Wrapped Quarterstaff', 'base', 'prefix');
    expect(caster.some(f => f.tiers.some(t => /more Spell Damage/.test(t.template)))).toBe(true);
    expect(caster.some(f => /^LocalIncreasedPhysicalDamage/.test(f.group))).toBe(false);
    expect(martial.some(f => /^LocalIncreasedPhysicalDamage/.test(f.group))).toBe(true);
  });

  it.each(['Bow', 'Crossbow', 'Trap'] as const)('keeps every PoE2 %s ranged and free of melee-only families', type => {
    const bases = Object.entries(contracts.poe2.bases.bases).filter(([, base]) => base.t === type);
    expect(bases).toHaveLength(type === 'Bow' ? 36 : type === 'Crossbow' ? 39 : 22);
    const expectedLevel = type === 'Bow' ? '+4 to Level of all Projectile Skills'
      : type === 'Crossbow' ? '+5 to Level of all Projectile Skills' : '+5 to Level of all Trap Skills';
    for (const [name, base] of bases) {
      expect(base.g, name).toContain('ranged');
      const families = query('poe2', 'Weapon 1', name);
      const groups = families.map(f => f.group);
      for (const forbidden of ['GlobalIncreaseMeleeSkillGemLevelWeapon', 'GlobalIncreaseMeleeSkillGemLevel', 'LocalStunDamageIncrease', 'LocalStunDuration']) {
        expect(groups, name).not.toContain(forbidden);
      }
      expect(families.filter(f => f.pool === 'base' && f.kind === 'suffix')
        .flatMap(f => f.tiers.map(t => t.template)), name).toContain(expectedLevel);
    }
  });

  it.each(['Bow', 'Crossbow'] as const)('normalizes incomplete PoE2 %s tags without mutating the base', itemType => {
    const classTag = itemType.toLowerCase();
    const expectedLevel = `+${itemType === 'Bow' ? 4 : 5} to Level of all Projectile Skills`;
    for (const baseEntry of [
      { itemType, craftTags: ['weapon', 'one_hand_weapon', 'onehand', classTag] },
      { craftTags: [classTag] },
      { itemType },
    ]) {
      const original = JSON.stringify(baseEntry);
      const families = queryCraftModFamilies({ game: 'poe2', slot: 'Weapon 1', baseEntry, kind: 'suffix' });
      for (const forbidden of ['GlobalIncreaseMeleeSkillGemLevelWeapon', 'GlobalIncreaseMeleeSkillGemLevel', 'LocalStunDamageIncrease', 'LocalStunDuration']) {
        expect(families.some(f => f.group === forbidden), forbidden).toBe(false);
      }
      expect(families.flatMap(f => f.tiers.map(t => t.template))).toContain(expectedLevel);
      expect(JSON.stringify(baseEntry)).toBe(original);
      // Exercise each normalized tag independently, including stale 1H exclusions.
      const probes = ['ranged', 'two_hand_weapon', 'twohand', 'weapon', 'one_hand_weapon', 'onehand'];
      registerCraftMods({ game: 'poe2', version: 'test', families: probes.map(tag => ({
        id: `base:suffix:${tag}`, pool: 'base', kind: 'suffix', group: tag,
        weightKeys: [tag], modTags: [], tiers: [{ id: tag, tier: 1, ilvl: 1, template: tag }],
      })) });
      expect(queryCraftModFamilies({ game: 'poe2', slot: 'Weapon 1', baseEntry, kind: 'suffix' }).map(f => f.group).sort())
        .toEqual(['ranged', 'two_hand_weapon', 'twohand', 'weapon']);
      registerCraftMods(contracts.poe2.mods);
    }
  });

  it('preserves generic PoE2 weapon fallback and all PoE1 bow and weapon queries', () => {
    const generic = queryCraftModFamilies({ game: 'poe2', slot: 'Weapon 1', kind: 'suffix' });
    expect(generic.map(f => f.group)).toEqual(expect.arrayContaining([
      'GlobalIncreaseMeleeSkillGemLevel', 'GlobalIncreaseMeleeSkillGemLevelWeapon', 'LocalStunDamageIncrease',
    ]));
    const probes = ['ranged', 'two_hand_weapon', 'twohand', 'weapon', 'one_hand_weapon', 'onehand'];
    registerCraftMods({ game: 'poe1', version: 'test', families: probes.map(tag => ({
      id: `base:suffix:${tag}`, pool: 'base', kind: 'suffix', group: tag,
      weightKeys: [tag], modTags: [], tiers: [{ id: tag, tier: 1, ilvl: 1, template: tag }],
    })) });
    for (const itemType of ['Bow', 'Crossbow', 'One Handed Sword']) {
      const craftTags = ['weapon', 'one_hand_weapon', 'onehand', itemType.toLowerCase()];
      expect(queryCraftModFamilies({ game: 'poe1', slot: 'Weapon 1', kind: 'suffix', baseEntry: { itemType, craftTags } })
        .map(f => f.group).sort()).toEqual(['one_hand_weapon', 'onehand', 'weapon']);
    }
    registerCraftMods(contracts.poe1.mods);
    expect(query('poe1', 'Weapon 1', 'Spine Bow', 'base', 'prefix').map(f => f.group))
      .toContain('LocalPhysicalDamageTwoHanded');
    expect(query('poe1', 'Weapon 1', 'Rusted Sword', 'essence', 'prefix').flatMap(f => f.tiers.map(t => t.id)))
      .toContain('LocalAddedPhysicalDamage7');
  });

  it.each([
    ['Featherweight Boots', 'Boots', 'dex_armour', ['LocalEvasionRating', 'LocalEvasionRatingIncreasePercent', 'LocalEvasionAndStunThreshold']],
    ['Radiant Focus', 'Weapon 2', 'int_armour', ['LocalEnergyShield', 'LocalEnergyShieldPercent', 'LocalIncreasedEnergyShieldAndMana']],
    ['Garment', 'Body Armour', 'str_dex_int_armour', ['LocalArmourAndEvasionAndEnergyShield', 'LocalBaseArmourAndEnergyShield', 'LocalBaseArmourAndEvasionRating', 'LocalBaseEvasionRatingAndEnergyShield']],
  ] as const)('restores the defence prefixes of %s', (name, slot, tag, expectedGroups) => {
    expect(getBaseItemStats(name, 0, 'poe2')?.craftTags).toContain(tag);
    expect(query('poe2', slot, name, 'base', 'prefix').map(f => f.group)).toEqual(expect.arrayContaining([...expectedGroups]));
    expect(contracts.poe2.bases.count).toBe(1861);
    expect(Object.keys(contracts.poe2.bases.bases)).toHaveLength(1861);
  });

  it('uses PoE2 1.0 Focus, Gloves and Quiver eligibility for every shipped base', () => {
    for (const [name, base] of Object.entries(contracts.poe2.bases.bases)) {
      if (base.t === 'Focus') {
        const prefixes = query('poe2', 'Weapon 2', name, 'base', 'prefix').flatMap(f => f.tiers);
        const suffixes = query('poe2', 'Weapon 2', name, 'base', 'suffix').flatMap(f => f.tiers);
        expect(prefixes.map(t => t.template), name).toContain('+1 to Level of all Spell Skills');
        expect(suffixes.some(t => /^GlobalSpellGemsLevel[12]$/.test(t.id)), name).toBe(false);
      } else if (base.t === 'Gloves') {
        const ids = query('poe2', 'Gloves', name, 'base', 'suffix').flatMap(f => f.tiers.map(t => t.id));
        expect(ids.some(id => /^CriticalMultiplier[1-5]$/.test(id)), name).toBe(false);
        expect(ids, name).toEqual(expect.arrayContaining(Array.from({ length: 5 }, (_, i) => `CriticalStrikeChance${i + 1}`)));
      } else if (base.t === 'Quiver') {
        const ids = query('poe2', 'Weapon 2', name, 'base', 'prefix').flatMap(f => f.tiers.map(t => t.id));
        for (const element of ['Fire', 'Cold', 'Lightning']) expect(ids, name).not.toContain(`Added${element}Damage9`);
      }
    }
    // Essence of Hysteria still legitimately grants the otherwise ineligible Gloves tier.
    expect(query('poe2', 'Gloves', 'Linen Wraps', 'essence', 'suffix').flatMap(f => f.tiers.map(t => t.id)))
      .toContain('CriticalMultiplier4');
  });

  it.each([
    ['Dueling Wand', 'Spell', '+3 to Level of all Spell Skills'],
    ['Ashen Staff', 'Spell', '+4 to Level of all Spell Skills'],
    ['Rattling Sceptre', 'Minion', '+4 to Level of all Minion Skills'],
  ])('puts PoE2 1.0 skill levels in prefixes on %s', (name, category, topLevel) => {
    const prefixes = query('poe2', 'Weapon 1', name, 'base', 'prefix').flatMap(f => f.tiers);
    const suffixes = query('poe2', 'Weapon 1', name, 'base', 'suffix').flatMap(f => f.tiers);
    expect(prefixes.map(t => t.template)).toContain(topLevel);
    expect(prefixes.some(t => t.id.includes('Prefix') && t.template.includes(` ${category} Skills`))).toBe(true);
    expect(suffixes.some(t => /to Level of all (?:\w+ )?(?:Spell|Minion) Skills/.test(t.template))).toBe(false);
  });

  it.each([
    ['Dueling Wand', 'EssenceSpellSkillLevel1HPrefix1', '+2 to Level of all Spell Skills'],
    ['Ashen Staff', 'EssenceSpellSkillLevel2HPrefix1', '+3 to Level of all Spell Skills'],
  ])('uses the 1.0 Perfect Sorcery prefix on %s', (name, id, template) => {
    expect(query('poe2', 'Weapon 1', name, 'essence', 'prefix').flatMap(f => f.tiers))
      .toEqual(expect.arrayContaining([expect.objectContaining({ id, template })]));
    expect(query('poe2', 'Weapon 1', name, 'essence', 'suffix').flatMap(f => f.tiers)
      .some(t => /to Level of all Spell Skills/.test(t.template))).toBe(false);
  });

  it('removes disabled 0.5 caster, critical chance and stun-duration base tiers', () => {
    const base = contracts.poe2.mods.families.filter(f => f.pool === 'base');
    const ids = base.flatMap(f => f.tiers.map(t => t.id));
    expect(ids.some(id => /^(?:SpellDamageOn(?:TwoHand)?Weapon|LocalCriticalStrikeChance)/.test(id))).toBe(false);
    expect(ids.some(id => /^Global(?:\w+)?SpellGemsLevel(?:TwoHand)?Weapon\d/.test(id))).toBe(false);
    expect(base.some(f => f.group === 'LocalStunDuration')).toBe(false);
    for (const name of ['Dueling Wand', 'Ashen Staff']) {
      expect(query('poe2', 'Weapon 1', name, 'base', 'prefix').flatMap(f => f.tiers)
        .some(t => /more Spell Damage/.test(t.template))).toBe(true);
    }
  });

  it.each(['Grasping Mail', 'Runeforged Grasping Mail', 'Runemastered Grasping Mail', "Runefather's Grasping Mail"])
    ('preserves intentional ring-mod tags on %s', name => {
      expect(getBaseItemStats(name, 0, 'poe2')?.craftTags)
        .toEqual(expect.arrayContaining(['ring', 'genesis_tree_caster', 'genesis_tree_minion']));
    });

  it('includes both 1.0 Grenade cooldown-use tiers on every Crossbow', () => {
    for (const [name, base] of Object.entries(contracts.poe2.bases.bases)) {
      if (base.t !== 'Crossbow') continue;
      expect(query('poe2', 'Weapon 1', name, 'base', 'suffix').flatMap(f => f.tiers.map(t => t.id)), name)
        .toEqual(expect.arrayContaining(['GrenadeSkillAdditionalCooldownUse1', 'GrenadeSkillAdditionalCooldownUse2']));
    }
  });

  it('exports the 1.0 Anaemia life-loss effect', () => {
    const tier = contracts.poe2.mods.families.flatMap(f => f.tiers).find(t => t.id === 'GenesisTreeAmuletAnaemiaOnHit');
    expect(tier?.template).toBe('Inflict Anaemia on Hit, increasing additional Life Loss from Corrupted Blood by (2-3)%');
  });

  it('gives PoE2 boots Movement Speed, Abyss and corrupted equipment mods', () => {
    const boots = query('poe2', 'Boots', 'Dragonscale Boots');
    expect(boots.some(f => f.pool === 'base' && f.group === 'MovementVelocity')).toBe(true);
    expect(boots.some(f => f.pool === 'abyss')).toBe(true);
    expect(boots.some(f => f.pool === 'corrupted')).toBe(true);
    expect(boots.some(f => /^LocalIncreasedPhysicalDamage$/.test(f.group))).toBe(false);
    expect(boots.some(f => f.pool === 'breach')).toBe(false);
  });

  it.each(['Breach Ring', 'Ruby Ring'])('gives %s all PoE2 pools and renumbers its strongest Strength tier to T1', base => {
    const families = query('poe2', 'Ring 1', base);
    expect(new Set(families.map(f => f.pool))).toEqual(new Set(getAvailablePoolsForGame('poe2')));
    const strength = families.find(f => f.pool === 'base' && f.group === 'Strength')!;
    expect(strength.tiers[0]).toMatchObject({ id: 'Strength8', tier: 1 });
    expect(strength.tiers.some(t => t.id === 'Strength9')).toBe(false);
    expect(families.filter(f => f.pool === 'breach').flatMap(f => f.tiers).some(t => t.id.startsWith('GenesisTreeRing'))).toBe(true);
    expect(families.filter(f => f.pool === 'breach').every(f => f.weightKeys.includes('ring'))).toBe(true);
  });

  it('resolves every Breach slot using exclusion weights, including IDs without a slot prefix', () => {
    const families = contracts.poe2.mods.families.filter(f => f.pool === 'breach');
    for (const f of families) {
      expect(f.weightKeys).toHaveLength(1);
      expect(['amulet', 'ring', 'belt']).toContain(f.weightKeys[0]);
      for (const t of f.tiers) {
        const named = t.id.match(/^GenesisTree(Amulet|Ring|Belt)/)?.[1]?.toLowerCase();
        if (named) expect(f.weightKeys).toEqual([named]);
      }
    }
    expect(families.find(f => f.tiers.some(t => t.id === 'GenesisTreeFireSpellBaseCriticalChance'))?.weightKeys).toEqual(['amulet']);
  });

  it('honors Abyss attribute exclusions on exact helmet bases', () => {
    const id = 'AbyssModHelmKurgalSuffixArcaneSurgeEffect';
    const intBase = { itemType: 'Helmet', craftTags: ['helmet', 'armour', 'int_armour'] };
    const strBase = { itemType: 'Helmet', craftTags: ['helmet', 'armour', 'str_armour'] };
    const opts = { game: 'poe2' as const, slot: 'Helmet' as const, kind: 'suffix' as const, pool: 'abyss' as const };
    expect(queryCraftModFamilies({ ...opts, baseEntry: intBase }).some(f => f.tiers.some(t => t.id === id))).toBe(true);
    expect(queryCraftModFamilies({ ...opts, baseEntry: strBase }).some(f => f.tiers.some(t => t.id === id))).toBe(false);
    expect(queryCraftModFamilies(opts).some(f => f.tiers.some(t => t.id === id))).toBe(true);
  });

  it('gives wands caster mods without requiring weapon damage stats', () => {
    const wand = getBaseItemStats('Dueling Wand', 0, 'poe2')!;
    expect(wand.weapon).toBeUndefined();
    expect(baseMatchesEquipmentSlot('Weapon 1', wand, 'poe2')).toBe(true);
    expect(baseMatchesEquipmentSlot('Weapon 2', wand, 'poe2')).toBe(true);
    const families = query('poe2', 'Weapon 1', 'Dueling Wand', 'base');
    expect(families.some(f => f.tiers.some(t => /Spell Damage/.test(t.template)))).toBe(true);
    expect(families.some(f => f.group === 'MovementVelocity')).toBe(false);
  });

  it('applies zero weights between positive weights without dropping an earlier valid match', () => {
    // IncreasedEnergyShield10 has amulet=1, ring=0, genesis_tree_caster=1.
    // Rings carry genesis_tree_caster too, but their earlier zero still wins.
    expect(query('poe2', 'Ring 1', 'Ruby Ring', 'base').some(f => f.tiers.some(t => t.id === 'IncreasedEnergyShield10'))).toBe(false);
    expect(query('poe2', 'Amulet', 'Amber Amulet', 'base').some(f => f.tiers.some(t => t.id === 'IncreasedEnergyShield10'))).toBe(true);
    // Multiple positive clauses can match one base; they represent one real tier.
    const ids = query('poe2', 'Amulet', 'Amber Amulet', 'base').flatMap(f => f.tiers).map(t => t.id);
    expect(ids.filter(id => id === 'IncreasedEnergyShield10')).toHaveLength(1);
  });

  it('gives Vaal Regalia all PoE1 pools and keeps default-weight life tiers', () => {
    const families = query('poe1', 'Body Armour', 'Vaal Regalia');
    expect(new Set(families.map(f => f.pool))).toEqual(new Set(getAvailablePoolsForGame('poe1')));
    const life = families.find(f => f.pool === 'base' && f.group === 'IncreasedLife')!;
    expect(life.tiers.some(t => t.id === 'IncreasedLife6')).toBe(true);
    expect(life.tiers[0]?.id).toBe('IncreasedLife12');
    expect(query('poe1', 'Weapon 1', 'Imbued Wand', 'base').some(f => f.group === 'IncreasedLife')).toBe(false);
  });

  it('maps Essence tiers to exact weapon classes and includes exclusive zero-weight mods', () => {
    const oneHand = query('poe1', 'Weapon 1', 'Rusted Sword', 'essence', 'prefix');
    const twoHand = query('poe1', 'Weapon 1', 'Corroded Blade', 'essence', 'prefix');
    expect(oneHand.some(f => f.tiers.some(t => /LocalAddedColdDamageTwoHand/.test(t.id)))).toBe(false);
    expect(twoHand.some(f => f.tiers.some(t => /LocalAddedColdDamageTwoHand/.test(t.id)))).toBe(true);
    expect(query('poe2', 'Body Armour', 'Grand Regalia', 'essence').some(f => f.tiers.some(t => t.id.startsWith('Essence')))).toBe(true);
    const life = contracts.poe1.mods.families.find(f => f.pool === 'essence' && f.group === 'IncreasedLife')!;
    expect(life.tiers[0]!.ilvl).toBeGreaterThan(1);
  });

  it.each([
    ['Bandit Hatchet', 'One Hand Axe', 'one_hand_axe', 'axe', false],
    ['Broadsword', 'One Hand Sword', 'one_hand_sword', 'sword', false],
    ['Akoyan Club', 'One Hand Mace', 'one_hand_mace', 'mace', false],
    ['Arched Greataxe', 'Two Hand Axe', 'two_hand_axe', 'axe', true],
    ['Ancient Greatblade', 'Two Hand Sword', 'two_hand_sword', 'sword', true],
    ['Aberrant Sledge', 'Two Hand Mace', 'two_hand_mace', 'mace', true],
  ] as const)('uses the upstream weapon slots and Essence tiers for %s', (name, type, classTag, weaponTag, twoHanded) => {
    const entry = getBaseItemStats(name, 0, 'poe2')!;
    expect(entry.itemType).toBe(type);
    expect(entry.craftTags).toEqual(expect.arrayContaining([classTag, weaponTag]));
    for (const slot of mainHandSlots) expect(baseMatchesEquipmentSlot(slot, entry, 'poe2')).toBe(true);
    for (const slot of offHandSlots) expect(baseMatchesEquipmentSlot(slot, entry, 'poe2')).toBe(!twoHanded);
    const ids = query('poe2', 'Weapon 1', name, 'essence').flatMap(f => f.tiers.map(t => t.id));
    expect(ids).toContain(twoHanded ? 'LocalAddedPhysicalDamageTwoHand7' : 'LocalAddedPhysicalDamage7');
    expect(ids).not.toContain(twoHanded ? 'LocalAddedPhysicalDamage7' : 'LocalAddedPhysicalDamageTwoHand7');
    expect(ids).toContain(twoHanded ? 'EssenceAttackSkillLevel2H1' : 'EssenceAttackSkillLevel1H1');
    expect(ids).not.toContain(twoHanded ? 'EssenceAttackSkillLevel1H1' : 'EssenceAttackSkillLevel2H1');
  });

  it('gives all 22 PoE2 1.0 Trap bases complete base, Abyss, Essence, and Corrupted pools without cross-class leaks', () => {
    const trapNames = Object.entries(contracts.poe2.bases.bases)
      .filter(([, base]) => base.t === 'Trap')
      .map(([name]) => name)
      .sort();
    expect(trapNames).toHaveLength(22);

    for (const trapName of trapNames) {
      const basePrefixes = query('poe2', 'Weapon 1', trapName, 'base', 'prefix');
      const baseSuffixes = query('poe2', 'Weapon 1', trapName, 'base', 'suffix');
      const abyssPrefixes = query('poe2', 'Weapon 1', trapName, 'abyss', 'prefix');
      const abyssSuffixes = query('poe2', 'Weapon 1', trapName, 'abyss', 'suffix');
      const essencePrefixes = query('poe2', 'Weapon 1', trapName, 'essence', 'prefix');
      const essenceSuffixes = query('poe2', 'Weapon 1', trapName, 'essence', 'suffix');
      const corrupted = query('poe2', 'Weapon 1', trapName, 'corrupted', 'corrupted');
      const breach = query('poe2', 'Weapon 1', trapName, 'breach');

      expect(basePrefixes, `${trapName} base prefixes`).toHaveLength(8);
      // 15 ordinary base suffixes + 7 active Destruction Influence suffixes.
      expect(baseSuffixes.filter(f => !f.modTags.includes('destruction')), `${trapName} ordinary base suffixes`).toHaveLength(15);
      expect(baseSuffixes.filter(f => f.modTags.includes('destruction')), `${trapName} destruction base suffixes`).toHaveLength(7);
      expect(abyssPrefixes, `${trapName} abyss prefixes`).toHaveLength(9);
      expect(abyssSuffixes, `${trapName} abyss suffixes`).toHaveLength(9);
      // Essence of the Abyss contributes one prefix and one suffix to wearable Rare equipment.
      expect(essencePrefixes, `${trapName} essence prefixes`).toHaveLength(11);
      expect(essenceSuffixes, `${trapName} essence suffixes`).toHaveLength(6);
      expect(corrupted, `${trapName} corrupted`).toHaveLength(9);
      expect(breach, `${trapName} breach`).toHaveLength(0);

      const allFamilies = [
        ...basePrefixes,
        ...baseSuffixes,
        ...abyssPrefixes,
        ...abyssSuffixes,
        ...essencePrefixes,
        ...essenceSuffixes,
        ...corrupted,
      ];
      const allTierIds = new Set(allFamilies.flatMap(f => f.tiers.map(t => t.id)));
      const allGroups = new Set(allFamilies.map(f => f.group));

      // Official PoE 2 1.0.0.1 Trap martial 2H/ranged & Trap-exclusive mods
      for (const expectedTier of [
        'LocalAddedPhysicalDamageTwoHand9',
        'LocalAddedFireDamageTwoHand10',
        'LocalAddedColdDamageTwoHand10',
        'LocalAddedLightningDamageTwoHand10',
        'WeaponElementalDamageOnTwohandWeapon6',
        'LocalIncreasedPhysicalDamagePercent8',
        'LocalIncreasedAccuracy10',
        'GlobalTrapSkillGemLevelWeapon5',
        'TrapCooldownRecoveryWeapon3',
        'TrapGlobalLimit2',
        'Dexterity8',
        'Intelligence8',
        'LocalIncreasedAttackSpeed5',
        'AbyssModTrapUlamanPrefixTrapSurpassingRearmChance',
        'AbyssModTrapUlamanPrefixDamagingAilmentMagnitude',
        'AbyssModTrapAmanamuPrefixImpaleEffect',
        'AbyssModTrapAmanamuPrefixAdditionalImpaleExtractionSurpassingChance',
        'AbyssModTrapKurgalPrefixAdditionalTrapCooldown',
        'AbyssModTrapKurgalPrefixHazardAreaOfEffect',
        'AbyssModTrapUlamanSuffixTrapLimit',
        'AbyssModTrapUlamanSuffixAmbushingSkillCriticalHitChance',
        'AbyssModTrapAmanamuSuffixMaximumImpales',
        'AbyssModTrapAmanamuSuffixAmbushingSkillImmobilisationBuildup',
        'AbyssModTrapKurgalSuffixHazardImmobilisationBuildup',
        'AbyssModTrapKurgalSuffixTrapCooldownRecoveryRate',
        'EssenceDamageasExtraPhysical2H',
        'EssenceAttackSkillLevel2H1',
        'LocalAddedFireDamageTwoHand7',
        'LocalIncreasedAttackSpeed4',
        'EssenceOnslaughtonKill1',
      ]) {
        expect(allTierIds.has(expectedTier), `${trapName} missing ${expectedTier}`).toBe(true);
      }

      // Zero-weight, 1H-only, melee-only, caster-only, bow/crossbow-only, armour/shield leaks must never appear
      for (const forbiddenTier of [
        'GlobalTrapSkillGemLevelWeapon1',
        'LocalAddedPhysicalDamage9',
        'LocalAddedFireDamage10_',
        'LocalAddedColdDamage10__',
        'LocalAddedLightningDamage10',
        'WeaponElementalDamage6_',
        'EssenceAttackSkillLevel1H1',
        'EssenceDamageasExtraPhysical1',
        'LocalIncreasedAttackSpeed8',
        'LocalIncreasedAttackSpeed7',
        'GlobalMeleeSkillGemLevelWeapon5',
        'GlobalProjectileSkillGemLevelTwoHandWeapon5',
        'AdditionalAmmo1',
        'CorruptionAdditionalArrows1',
        'SpellDamageOnWeapon6',
        'IncreasedCastSpeed5',
        'AbyssModStaffUlamanPrefixMagnitudeOfDamagingAilments',
      ]) {
        expect(allTierIds.has(forbiddenTier), `${trapName} leaked ${forbiddenTier}`).toBe(false);
      }

      for (const forbiddenGroup of [
        'GlobalIncreaseMeleeSkillGemLevel',
        'StunDamageIncrease',
        'Strength',
        'IncreasedLife',
        'IncreasedMana',
        'ManaRegeneration',
        'MovementVelocity',
        'LocalIncreasedArmour',
        'BaseBlockChance',
        'WeaponSpellDamage',
      ]) {
        expect(allGroups.has(forbiddenGroup), `${trapName} leaked group ${forbiddenGroup}`).toBe(false);
      }
    }
  });

  it('keeps existing PoE2 weapon classes intact and free of Trap-only mods', () => {
    const samples: Array<[string, string]> = [
      ['Broadsword', 'One Hand Sword'],
      ['Ancient Greatblade', 'Two Hand Sword'],
      ['Glass Shank', 'Dagger'],
      ['Adherent Bow', 'Bow'],
      ['Wrapped Quarterstaff', 'Quarterstaff'],
      ['Dueling Wand', 'Wand'],
      ['Makeshift Crossbow', 'Crossbow'],
      ['Ashen Staff', 'Staff'],
    ];
    for (const [name, expectedType] of samples) {
      const entry = getBaseItemStats(name, 0, 'poe2')!;
      expect(entry.itemType).toBe(expectedType);
      const all = query('poe2', 'Weapon 1', name);
      expect(all.filter(f => f.pool === 'base' && f.kind === 'prefix').length, `${name} base prefix`).toBeGreaterThan(0);
      expect(all.filter(f => f.pool === 'base' && f.kind === 'suffix').length, `${name} base suffix`).toBeGreaterThan(0);
      expect(all.filter(f => f.pool === 'essence').length, `${name} essence`).toBeGreaterThan(0);
      const tierIds = all.flatMap(f => f.tiers.map(t => t.id));
      expect(tierIds.some(id => /^GlobalTrapSkillGemLevelWeapon|^TrapCooldownRecoveryWeapon|^TrapGlobalLimit|^AbyssModTrap/.test(id)), name).toBe(false);
    }
    // Staff keeps its own Abyss DamagingAilmentEffect tier without picking up the Trap tier
    const staffAbyss = query('poe2', 'Weapon 1', 'Ashen Staff', 'abyss', 'prefix')
      .flatMap(f => f.tiers.map(t => t.id));
    expect(staffAbyss).toContain('AbyssModStaffUlamanPrefixMagnitudeOfDamagingAilments');
    expect(staffAbyss).not.toContain('AbyssModTrapUlamanPrefixDamagingAilmentMagnitude');
  });

  it('matches PoE2 1.0 Trap explicit and Abyss lines on Basket Trap', () => {
    const opts = {
      game: 'poe2' as const,
      slot: 'Weapon 1' as const,
      baseEntry: getBaseItemStats('Basket Trap', 0, 'poe2'),
    };
    expect(matchItemModLineToCraftFamily('+5 to Level of all Trap Skills', opts)).toMatchObject({
      family: { pool: 'base', group: 'GlobalIncreaseTrapSkillGemLevelWeapon' },
      tier: { id: 'GlobalTrapSkillGemLevelWeapon5' },
    });
    expect(matchItemModLineToCraftFamily('35% increased Cooldown Recovery Rate for throwing Traps', opts)).toMatchObject({
      family: { pool: 'base', group: 'TrapCooldownRecoveryWeapon' },
      tier: { id: 'TrapCooldownRecoveryWeapon3' },
      roll: 50,
    });
    expect(matchItemModLineToCraftFamily('+2 to Trap Limit', opts)).toMatchObject({
      family: { pool: 'base', group: 'TrapGlobalLimit' },
      tier: { id: 'TrapGlobalLimit2' },
    });
    expect(matchItemModLineToCraftFamily('{desecrated}Traps have 20% Surpassing Chance to Rearm', opts)).toMatchObject({
      family: { pool: 'abyss', group: 'TrapRearmChance' },
      tier: { id: 'AbyssModTrapUlamanPrefixTrapSurpassingRearmChance' },
      roll: 50,
    });
  });

  it('uses tier eligibility and explicit empty exclusion overrides without mutating the registry', () => {
    registerCraftMods({ game: 'poe2', version: 'test', families: [{
      id: 'base:suffix:Example', pool: 'base', kind: 'suffix', group: 'Example',
      weightKeys: ['ring', 'belt'], modTags: [], tiers: [
        { id: 'BeltTop', tier: 1, ilvl: 80, template: '+(30-40) to Strength', wk: ['belt'] },
        { id: 'RingTop', tier: 2, ilvl: 60, template: '+(20-29) to Strength', ek: ['int_armour'] },
        { id: 'Unrestricted', tier: 3, ilvl: 20, template: '+(10-19) to Strength', ek: [] },
      ],
    }] });
    const result = queryCraftModFamilies({ game: 'poe2', slot: 'Ring 1', kind: 'suffix', baseEntry: { craftTags: ['ring', 'int_armour'] } });
    expect(result[0]?.tiers).toEqual([expect.objectContaining({ id: 'Unrestricted', tier: 1 })]);
    expect(getCraftModsForGame('poe2')[0]?.tiers[2]?.tier).toBe(3);
    expect(queryCraftModFamilies({ game: 'poe2', slot: 'Boots', kind: 'suffix' })).toEqual([]);
  });
});

describe('matching imported item lines', () => {
  it('infers a 56 percent Life roll from an 80–89 range', () => {
    registerCraftMods({ game: 'poe2', version: 'test', families: [{
      id: 'base:prefix:Life', pool: 'base', kind: 'prefix', group: 'Life', weightKeys: ['boots'], modTags: ['life'], tiers: [
        { id: 'LifeHigh', tier: 1, ilvl: 60, template: '+(90-99) to maximum Life' },
        { id: 'LifeMiddle', tier: 2, ilvl: 40, template: '+(80-89) to maximum Life' },
        { id: 'LifeLow', tier: 3, ilvl: 20, template: '+(70-79) to maximum Life' },
      ],
    }] });
    const match = matchItemModLineToCraftFamily('+85 to maximum Life', { game: 'poe2', slot: 'Boots' })!;
    expect(match.tier.id).toBe('LifeMiddle');
    expect(match.roll).toBeCloseTo(55.5556, 3);
  });
  it('matches real PoE2 ranges and numeric rolls and strips PoB annotations', () => {
    const opts = { game: 'poe2' as const, slot: 'Boots' as const, baseEntry: getBaseItemStats('Dragonscale Boots', 0, 'poe2') };
    const match = matchItemModLineToCraftFamily('{fractured}{tags:resource,mana}{range:0.5}{variant:1}+85 to maximum Mana', opts)!;
    expect(match.family.pool).toBe('base');
    expect(match.tier.id).toBe('IncreasedMana7');
    expect(match.roll).toBeCloseTo(55.5556, 3);
    expect(match.crafted).toBe(false);
    expect(matchItemModLineToCraftFamily('+(80-89) to maximum Mana', opts)?.roll).toBe(50);
    expect(matchItemModLineToCraftFamily('+92 to maximum Life', opts)?.tier.id).toBe('IncreasedLife6');
    expect(matchItemModLineToCraftFamily('30% increased Movement Speed', opts)?.tier.id).toBe('MovementVelocity5');
    expect(matchItemModLineToCraftFamily('30% increased Movement Speed', opts)?.roll).toBe(50);
  });

  it('matches PoE1 life and prefers crafted Fire Resistance over a base tier', () => {
    const opts = { game: 'poe1' as const, slot: 'Body Armour' as const, baseEntry: getBaseItemStats('Vaal Regalia', 0, 'poe1') };
    expect(matchItemModLineToCraftFamily('+92 to maximum Life', opts)?.tier.id).toBe('IncreasedLife6');
    const crafted = matchItemModLineToCraftFamily('{crafted}+32% to Fire Resistance', opts)!;
    expect(crafted).toMatchObject({ crafted: true, roll: 50, family: { pool: 'crafted' } });
    expect(crafted.tier.template).toBe('+(29-35)% to Fire Resistance');
    expect(matchItemModLineToCraftFamily('+32% to Fire Resistance', opts)?.family.pool).toBe('base');
  });

  it('prefers desecrated and corrupted pools and rejects unknown unique text', () => {
    const opts = { game: 'poe2' as const, slot: 'Ring 1' as const, baseEntry: getBaseItemStats('Ruby Ring', 0, 'poe2') };
    const family = query('poe2', 'Ring 1', 'Ruby Ring', 'breach')[0]!;
    const match = matchItemModLineToCraftFamily(`{desecrated}${family.tiers[0]!.template}`, opts);
    expect(['abyss', 'breach']).toContain(match?.family.pool);
    const corrupted = query('poe2', 'Ring 1', 'Ruby Ring', 'corrupted')[0]!;
    expect(matchItemModLineToCraftFamily(corrupted.tiers[0]!.template, { ...opts, kind: 'corrupted' })?.family.pool).toBe('corrupted');
    expect(matchItemModLineToCraftFamily('Your dreams become a thousand dancing penguins', opts)).toBeNull();
  });

  it('matches both stat lines of a real Sceptre hybrid', () => {
    const opts = { game: 'poe2', slot: 'Weapon 1', baseEntry: getBaseItemStats('Rattling Sceptre', 0, 'poe2') } as const;
    const spirit = '37% increased Spirit';
    const mana = '+44 to maximum Mana';
    expect(matchItemModLineToCraftFamily(spirit + '\n' + mana, opts)).toMatchObject({
      family: { group: 'LocalIncreasedSpiritAndMana' },
      tier: { id: 'LocalIncreasedSpiritAndMana7' },
    });
    expect(matchItemModLineToCraftFamily(spirit + ' ' + mana, opts)).toBeNull();
    expect(matchItemModLineToCraftFamily(spirit, opts)?.family.group).not.toBe('LocalIncreasedSpiritAndMana');
    expect(matchItemModLineToCraftFamily('37% increased\nSpirit +44 to maximum Mana', opts)).toBeNull();
  });

  it('matches the Abyss Infusion sentence wrapped or on one line', () => {
    const opts = { game: 'poe2', slot: 'Weapon 2', baseEntry: getBaseItemStats('Antler Focus', 0, 'poe2') } as const;
    const first = '20% chance when collecting an Elemental Infusion to gain an';
    const second = 'additional Elemental Infusion of the same type';
    for (const separator of ['\n', ' ']) {
      expect(matchItemModLineToCraftFamily(first + separator + second, opts)).toMatchObject({
        family: { pool: 'abyss' },
        tier: { id: 'AbyssModFocusKurgalSuffixChanceForAdditionalInfusion' },
        roll: 50,
      });
    }
  });

  it('matches the desecrated Low Life attack damage prefix on a Sapphire Ring', () => {
    const opts = { game: 'poe2', slot: 'Ring 1', baseEntry: getBaseItemStats('Sapphire Ring', 0, 'poe2') } as const;
    expect(matchItemModLineToCraftFamily('{desecrated}20% increased Attack Damage while on Low Life', opts)).toMatchObject({
      family: { pool: 'abyss' },
      tier: { id: 'AbyssModRingAmuletUlamanPrefixAttackDamageWhileLowLife' },
      roll: 50,
    });
  });

  it('handles multiline damage, signed ranges, fixed numbers and boosted catalyst rolls', () => {
    registerCraftMods({ game: 'poe2', version: 'test', families: [{
      id: 'base:prefix:Damage', pool: 'base', kind: 'prefix', group: 'Damage', weightKeys: ['ring'], modTags: [], tiers: [
        { id: 'Top', tier: 1, ilvl: 80, template: 'Adds (10-20) to (30-40) Fire Damage\n-(-10--5)% to Cold Resistance' },
        { id: 'Low', tier: 2, ilvl: 20, template: 'Adds (1-9) to (10-20) Fire Damage\n-(-20--15)% to Cold Resistance' },
      ],
    }] });
    const opts = { game: 'poe2' as const, slot: 'Ring 1' as const };
    expect(matchItemModLineToCraftFamily('Adds 15 to 35 Fire Damage\n-7.5% to Cold Resistance', opts)).toMatchObject({ tier: { id: 'Top' }, roll: 50 });
    expect(matchItemModLineToCraftFamily('Adds 24 to 48 Fire Damage\n-3% to Cold Resistance', opts)).toMatchObject({ tier: { id: 'Top' }, roll: 100 });
  });
});

describe('equipment slot selection', () => {
  it('isolates all upstream Coin prefixes and special suffixes to Prospero Coin slots', () => {
    const families = contracts.poe2.mods.families.filter(f => f.weightKeys.includes('prosperos_coin'));
    expect(families.reduce((count, f) => count + f.tiers.length, 0)).toBe(329);
    expect(new Set(families.map(f => f.kind))).toEqual(new Set(['prefix', 'suffix']));
    expect(families.some(f => f.tiers.some(t => t.affix === "- Smith's Masterwork"))).toBe(true);
    for (const family of families) expect(family.weightKeys).toEqual(['prosperos_coin']);
    expect(query('poe2', "Prospero's Coin 1", "Prospero's Coin", 'base')).toHaveLength(families.length);
    for (const [slot, base] of [['Ring 1', 'Gold Ring'], ['Amulet', 'Gold Amulet'], ['Helmet', 'Ancestral Tiara'], ['Weapon 1', 'Crude Bow']] as const) {
      expect(query('poe2', slot, base).some(f => f.weightKeys.includes('prosperos_coin'))).toBe(false);
      expect(baseMatchesEquipmentSlot("Prospero's Coin 1", getBaseItemStats(base, 0, 'poe2')!, 'poe2')).toBe(false);
    }
    expect(getFallbackCraftTagsForSlot("Prospero's Coin 2", 'poe2')).toEqual(['prosperos_coin']);
  });
  it.each(['poe1', 'poe2'] as const)('maps all shipped %s bases with supported equipment slots', game => {
    const slots: EquipmentSlotId[] = [
      ...mainHandSlots, ...offHandSlots, 'Helmet', 'Body Armour', 'Gloves', 'Boots',
      'Amulet', 'Ring 1', 'Belt', 'Flask 1', 'Flask 2', 'Charm 1', 'Graft 1', "Prospero's Coin 1",
    ];
    for (const [name, base] of Object.entries(contracts[game].bases.bases)) {
      // Transcendent Limbs and passive tree Jewels do not map to EquipmentSlotId.
      if (!base.t || base.t === 'Transcendent Limb' || base.t === 'Jewel') continue;
      const entry = getBaseItemStats(name, 0, game)!;
      expect(slots.some(slot => baseMatchesEquipmentSlot(slot, entry, game, name)), name).toBe(true);
    }
  });

  it.each([
    ['Adherent Bow', true], ['Alloy Crossbow', true], ['Aegis Quarterstaff', true],
    ['Ashen Staff', true], ['Alpha Talisman', true], ['Aged Tower Shield', false],
    ['Aegis Buckler', false], ['Antler Focus', false], ['Blunt Quiver', false],
  ] as const)('uses the correct PoE2 weapon sets for %s', (name, mainHand) => {
    const entry = getBaseItemStats(name, 0, 'poe2')!;
    for (const slot of mainHandSlots) expect(baseMatchesEquipmentSlot(slot, entry, 'poe2')).toBe(mainHand);
    for (const slot of offHandSlots) expect(baseMatchesEquipmentSlot(slot, entry, 'poe2')).toBe(!mainHand);
  });

  it.each(['poe1', 'poe2'] as const)('separates armour and jewellery slots in %s', game => {
    const slots: EquipmentSlotId[] = ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt'];
    for (const slot of slots) {
      const type = slot.startsWith('Ring ') ? 'Ring' : slot;
      for (const other of slots) expect(baseMatchesEquipmentSlot(other, { itemType: type }, game)).toBe(other === slot || (slot.startsWith('Ring ') && other.startsWith('Ring ')));
      expect(baseMatchesEquipmentSlot(slot, { craftTags: [type.toLowerCase().replace(/ /g, '_')] }, game)).toBe(true);
    }
  });

  it('separates mainhand, offhand and two-handed weapon classes', () => {
    for (const type of ['Shield', 'Buckler', 'Focus', 'Quiver']) {
      expect(baseMatchesEquipmentSlot('Weapon 1', { itemType: type }, 'poe2')).toBe(false);
      expect(baseMatchesEquipmentSlot('Weapon 2 Swap', { itemType: type }, 'poe2')).toBe(true);
    }
    for (const type of ['Wand', 'Sceptre', 'Dagger', 'Rune Dagger', 'Claw', 'Flail', 'Spear', 'One Handed Sword', 'Thrusting One Handed Sword']) {
      expect(baseMatchesEquipmentSlot('Weapon 1 Swap', { itemType: type }, 'poe2')).toBe(true);
      expect(baseMatchesEquipmentSlot('Weapon 2', { itemType: type }, 'poe2')).toBe(true);
    }
    for (const type of ['Staff', 'Warstaff', 'Quarterstaff', 'Bow', 'Crossbow', 'Talisman', 'Two Handed Mace']) {
      expect(baseMatchesEquipmentSlot('Weapon 1', { itemType: type }, 'poe2')).toBe(true);
      expect(baseMatchesEquipmentSlot('Weapon 2', { itemType: type }, 'poe2')).toBe(false);
    }
    expect(baseMatchesEquipmentSlot('Weapon 1', { itemType: 'Flask' }, 'poe2')).toBe(false);
  });

  it('recognizes offline base names and provides useful fallback tags', () => {
    expect(baseMatchesEquipmentSlot('Body Armour', BASE_ITEM_STATS['Vaal Regalia']!, 'poe1', 'Vaal Regalia')).toBe(true);
    expect(baseMatchesEquipmentSlot('Helmet', BASE_ITEM_STATS['Vaal Regalia']!, 'poe1', 'Vaal Regalia')).toBe(false);
    expect(baseMatchesEquipmentSlot('Boots', BASE_ITEM_STATS['Sorcerer Boots']!, 'poe1', 'Sorcerer Boots')).toBe(true);
    expect(baseMatchesEquipmentSlot('Weapon 2', BASE_ITEM_STATS['Spine Bow']!, 'poe1')).toBe(false);
    expect(getFallbackCraftTagsForSlot('Boots', 'poe2')).toEqual(['boots', 'armour']);
    expect(getFallbackCraftTagsForSlot('Weapon 2', 'poe2')).toContain('focus');
    expect(getFallbackCraftTagsForSlot('Weapon 1', 'poe1')).not.toContain('focus');
    expect(getFallbackCraftTagsForSlot('Flask 1', 'poe1')).toEqual(['flask', 'life_flask', 'mana_flask', 'utility_flask']);
    expect(getFallbackCraftTagsForSlot('Charm 1', 'poe2')).toEqual(['charm']);
    expect(getFallbackCraftTagsForSlot('Jewel' as EquipmentSlotId, 'poe1')).toEqual(['jewel']);
  });
});

describe('Round 1 crafting & modifier audit regressions', () => {
  it('recovers all 6 PoE2 AbyssModArmourJewellery suffixes on Armour and Jewellery with boss modTags', () => {
    const expected = [
      ['AbyssModArmourJewelleryAmanamuSuffixFireChaosResistance', 'amanamu_mod'],
      ['AbyssModArmourJewelleryKurgalSuffixColdChaosResistance', 'kurgal_mod'],
      ['AbyssModArmourJewelleryUlamanSuffixLightningChaosResistance', 'ulaman_mod'],
      ['AbyssModArmourJewelleryUlamanSuffixStrengthAndDexterity', 'ulaman_mod'],
      ['AbyssModArmourJewelleryAmanamuSuffixStrengthAndIntelligence', 'amanamu_mod'],
      ['AbyssModArmourJewelleryKurgalSuffixDexterityAndIntelligence', 'kurgal_mod'],
    ] as const;
    for (const [slot, base] of [
      ['Body Armour', 'Grand Regalia'],
      ['Ring 1', 'Gold Ring'],
      ['Amulet', 'Gold Amulet'],
      ['Belt', 'Heavy Belt'],
    ] as const) {
      const suffixes = query('poe2', slot, base, 'abyss', 'suffix');
      for (const [id, bossTag] of expected) {
        const fam = suffixes.find(f => f.tiers.some(t => t.id === id));
        expect(fam, `${base} missing ${id}`).toBeDefined();
        expect(fam!.modTags, `${id} boss tag`).toContain(bossTag);
      }
    }
    const weaponAbyss = query('poe2', 'Weapon 1', 'Broadsword', 'abyss', 'suffix').flatMap(f => f.tiers.map(t => t.id));
    for (const [id] of expected) expect(weaponAbyss).not.toContain(id);
  });

  it('syncs all 329 PoE2 1.0.1 Prospero Coin mods including the 10 new mods and updated Back Stab range', () => {
    const coinTiers = query('poe2', "Prospero's Coin 1", "Prospero's Coin", 'base').flatMap(f => f.tiers);
    expect(coinTiers).toHaveLength(329);
    const byId = new Map(coinTiers.map(t => [t.id, t]));
    expect(byId.get('AssassinCoinBackStabs1')?.template).toContain('(40-50)%');
    for (const id of [
      'AssassinCoinWarcallersBellow2',
      'AssassinCoinPerfectCrime1',
      'AssassinCoinMaligarosPerfection1',
      'AssassinCoinIzarosPrototype1',
      'AssassinCoinLeaveNoTrace1',
      'AssassinCoinPyromanticPact1',
      'AssassinCoinPriceofPower1',
      'AssassinCoinTheLesserHarmDamage1',
      'AssassinCoinForceofWill1',
      'AssassinCoinVarashtasIntuition1',
    ]) {
      expect(byId.has(id), `missing coin mod ${id}`).toBe(true);
    }
  });

  it('exports PoE2 11 Jewel Corrupted implicits and 8 SpecialCorrupted implicits without leaking onto normal helmets', () => {
    const jewelCorrupted = queryCraftModFamilies({
      game: 'poe2', slot: 'Helmet', baseEntry: getBaseItemStats('Ruby', 0, 'poe2'), kind: 'corrupted', pool: 'corrupted',
    }).flatMap(f => f.tiers);
    expect(jewelCorrupted.filter(t => /^CorruptionJewel/.test(t.id))).toHaveLength(11);

    const specialCorrupted = queryCraftModFamilies({
      game: 'poe2', slot: 'Helmet', baseEntry: { itemType: 'Helmet', craftTags: ['special_corrupted'] }, kind: 'corrupted', pool: 'corrupted',
    });
    expect(specialCorrupted.flatMap(f => f.tiers).filter(t => /^SpecialCorruption/.test(t.id))).toHaveLength(8);
    expect(specialCorrupted.every(f => f.modTags.includes('special_corrupted'))).toBe(true);

    const normalHelmetCorrupted = query('poe2', 'Helmet', 'Ancestral Tiara', 'corrupted', 'corrupted').flatMap(f => f.tiers.map(t => t.id));
    expect(normalHelmetCorrupted.some(id => /^SpecialCorruption|^CorruptionJewel/.test(id))).toBe(false);
  });

  it('exports the 7 active PoE2 Destruction Influence suffixes and excludes Mana on martial weapons', () => {
    const activeIds = [
      'DestructionInfluencePhysicalModifierEffect',
      'DestructionInfluenceFireModifierEffect',
      'DestructionInfluenceLightningModifierEffect',
      'DestructionInfluenceColdModifierEffect',
      'DestructionInfluenceElementalModifierEffect',
      'DestructionInfluenceChaosModifierEffect',
      'DestructionInfluenceManaModifierEffect',
    ];
    for (const caster of ['Dueling Wand', 'Ashen Staff', 'Rattling Sceptre']) {
      const ids = query('poe2', 'Weapon 1', caster, 'base', 'suffix').flatMap(f => f.tiers.map(t => t.id));
      for (const id of activeIds) expect(ids, `${caster} missing ${id}`).toContain(id);
    }
    for (const martial of ['Broadsword', 'Ancient Greatblade', 'Makeshift Crossbow', 'Wrapped Quarterstaff', 'Glass Shank']) {
      const ids = query('poe2', 'Weapon 1', martial, 'base', 'suffix').flatMap(f => f.tiers.map(t => t.id));
      for (const id of activeIds.slice(0, 6)) expect(ids, `${martial} missing ${id}`).toContain(id);
      expect(ids, `${martial} leaked Mana Destruction`).not.toContain('DestructionInfluenceManaModifierEffect');
    }
    const allPoe2Ids = contracts.poe2.mods.families.flatMap(f => f.tiers.map(t => t.id));
    expect(allPoe2Ids).not.toContain('DestructionInfluenceSpeedModifierEffect');
    expect(allPoe2Ids).not.toContain('DestructionInfluenceCriticalModifierEffect');
  });

  it('exports disjoint PoE2 Jewel, Abyss-Jewel, Flask and Charm pools without polluting wearable equipment', () => {
    const rubyBase = queryCraftModFamilies({ game: 'poe2', slot: 'Jewel' as EquipmentSlotId, baseEntry: getBaseItemStats('Ruby', 0, 'poe2'), kind: 'prefix', pool: 'base' });
    const rubyAbyss = [
      ...queryCraftModFamilies({ game: 'poe2', slot: 'Jewel' as EquipmentSlotId, baseEntry: getBaseItemStats('Ruby', 0, 'poe2'), kind: 'prefix', pool: 'abyss' }),
      ...queryCraftModFamilies({ game: 'poe2', slot: 'Jewel' as EquipmentSlotId, baseEntry: getBaseItemStats('Ruby', 0, 'poe2'), kind: 'suffix', pool: 'abyss' }),
    ];
    expect(rubyBase.length).toBeGreaterThan(20);
    expect(rubyAbyss.flatMap(f => f.tiers).length).toBe(30);

    const lifeFlask = [
      ...queryCraftModFamilies({ game: 'poe2', slot: 'Flask 1', baseEntry: { itemType: 'Life Flask', craftTags: ['flask', 'life_flask'] }, kind: 'prefix', pool: 'base' }),
      ...queryCraftModFamilies({ game: 'poe2', slot: 'Flask 1', baseEntry: { itemType: 'Life Flask', craftTags: ['flask', 'life_flask'] }, kind: 'suffix', pool: 'base' }),
    ];
    expect(lifeFlask.length).toBeGreaterThan(10);

    const charm = [
      ...query('poe2', 'Charm 1', 'Thawing Charm', 'base', 'prefix'),
      ...query('poe2', 'Charm 1', 'Thawing Charm', 'base', 'suffix'),
    ];
    expect(charm.flatMap(f => f.tiers).length).toBe(51);
    expect(charm.flatMap(f => f.tiers).some(t => /Life Flask|Mana Flask/.test(t.template))).toBe(false);

    const ringIds = query('poe2', 'Ring 1', 'Gold Ring').flatMap(f => f.tiers.map(t => t.id));
    expect(ringIds.some(id => /^Jewel|^Flask|^Charm|^AbyssModJewel/.test(id))).toBe(false);
  });

  it('routes PoE1 1H vs 2H, Rune Dagger vs Dagger, and Staff vs Warstaff influences cleanly including Maven Elevated mods', () => {
    const sword1h = query('poe1', 'Weapon 1', 'Jewelled Foil', 'influence').flatMap(f => f.tiers.map(t => t.id));
    const sword2h = query('poe1', 'Weapon 1', 'Exquisite Blade', 'influence').flatMap(f => f.tiers.map(t => t.id));
    expect(sword2h).toContain('SupportedByCastOnCritUber2');
    expect(sword1h).not.toContain('SupportedByCastOnCritUber2');
    expect(sword1h).toContain('WeaponElementalDamageSupportedUber2');
    expect(sword2h).not.toContain('WeaponElementalDamageSupportedUber2');

    const runeDagger = query('poe1', 'Weapon 1', 'Imperial Skean', 'influence', 'prefix').flatMap(f => f.tiers);
    const attackDagger = query('poe1', 'Weapon 1', 'Ambusher', 'influence', 'prefix').flatMap(f => f.tiers);
    expect(runeDagger.some(t => t.template === 'Socketed Skills deal 40% more Spell Damage')).toBe(true);
    expect(runeDagger.some(t => t.template === 'Socketed Skills deal 20% more Spell Damage')).toBe(false);
    expect(attackDagger.some(t => /more Spell Damage/.test(t.template))).toBe(false);

    for (const rod of ['Capacity Rod', 'Potentiality Rod', 'Eventuality Rod']) {
      const tags = getBaseItemStats(rod, 0, 'poe1')?.craftTags ?? [];
      expect(tags, rod).toContain('warstaff');
      expect(tags, rod).toContain('inf_warstaff');
      expect(tags, rod).not.toContain('inf_staff');
      const rodInf = query('poe1', 'Weapon 1', rod, 'influence', 'prefix').flatMap(f => f.tiers);
      expect(rodInf.length, rod).toBeGreaterThan(20);
      expect(rodInf.some(t => t.template === 'Socketed Skills deal 20% more Spell Damage'), rod).toBe(false);
    }

    const bodyInf = query('poe1', 'Body Armour', 'Vaal Regalia', 'influence');
    const elevated = bodyInf.filter(f => f.modTags.includes('elevated'));
    expect(elevated.length).toBeGreaterThan(20);
    expect(elevated.some(f => f.modTags.includes('shaper') || f.modTags.includes('elder'))).toBe(true);
  });

  it('enforces PoE1 Cannot roll Caster Modifiers and Heist Elemental Ring damage restrictions', () => {
    for (const wand of ['Kinetic Wand', 'Blasting Wand', 'Somatic Wand']) {
      expect(getBaseItemStats(wand, 0, 'poe1')?.craftTags).toContain('no_caster_mods');
      const families = query('poe1', 'Weapon 1', wand, 'base');
      expect(families.length).toBeGreaterThan(10);
      expect(families.some(f => f.modTags.includes('caster')), wand).toBe(false);
    }
    expect(query('poe1', 'Weapon 1', 'Imbued Wand', 'base').some(f => f.modTags.includes('caster'))).toBe(true);

    const cryonic = query('poe1', 'Ring 1', 'Cryonic Ring', 'base');
    expect(getBaseItemStats('Cryonic Ring', 0, 'poe1')?.craftTags).toContain('only_cold_damage_mods');
    expect(cryonic.some(f => f.modTags.includes('cold'))).toBe(true);
    expect(cryonic.some(f => f.modTags.some(t => ['fire', 'lightning', 'chaos', 'physical'].includes(t)))).toBe(false);
  });

  it('exports all new PoE1 craft pools (veiled, delve, incursion, eldritch, synthesised, flasks, tinctures, jewels)', () => {
    const bodyVeiled = query('poe1', 'Body Armour', 'Vaal Regalia', 'veiled');
    expect(bodyVeiled.flatMap(f => f.tiers).some(t => t.id === 'JunMasterVeiledMaximumCurse')).toBe(true);
    expect(matchItemModLineToCraftFamily('{veiled}You can apply an additional Curse', {
      game: 'poe1', slot: 'Body Armour', baseEntry: getBaseItemStats('Vaal Regalia', 0, 'poe1'),
    })?.family.pool).toBe('veiled');

    const bodyDelve = query('poe1', 'Body Armour', 'Vaal Regalia', 'delve');
    expect(bodyDelve.length).toBeGreaterThan(5);
    expect(contracts.poe1.mods.families.some(f => f.pool === 'delve' && f.kind === 'implicit')).toBe(true);

    const bodyIncursion = query('poe1', 'Body Armour', 'Vaal Regalia', 'incursion');
    expect(bodyIncursion.some(f => f.modTags.includes('incursion'))).toBe(true);
    expect(bodyIncursion.some(f => f.modTags.includes('breach') && f.tiers.some(t => /Global Defences/.test(t.template)))).toBe(true);
    expect(bodyIncursion.some(f => f.modTags.includes('bestiary'))).toBe(true);
    expect(bodyIncursion.some(f => f.modTags.includes('recombinator'))).toBe(true);

    const bootsExarch = query('poe1', 'Boots', 'Sorcerer Boots', 'eldritch_exarch', 'implicit');
    const bootsEater = query('poe1', 'Boots', 'Sorcerer Boots', 'eldritch_eater', 'implicit');
    expect(bootsExarch.length).toBeGreaterThan(50);
    expect(bootsEater.length).toBeGreaterThan(50);
    expect(query('poe1', 'Amulet', 'Onyx Amulet', 'eldritch_exarch', 'implicit')).toHaveLength(0);

    const ringSynth = query('poe1', 'Ring 1', 'Sapphire Ring', 'synthesised', 'implicit');
    expect(ringSynth.length).toBeGreaterThan(100);
    // Flasks cannot be Synthesised; Belt Flask Synthesis implicits belong on Belts.
    expect(query('poe1', 'Flask 1', 'Quicksilver Flask', 'synthesised', 'implicit')).toHaveLength(0);
    const beltSynth = query('poe1', 'Belt', 'Leather Belt', 'synthesised', 'implicit');
    expect(beltSynth.map(f => f.group)).toContain('BeltIncreasedFlaskChargesGained');
    // EnergyShield Synthesis implicits must NOT be trapped on Shield only, and UnwaveringStance must NOT be trapped on Ring only.
    const bodySynth = query('poe1', 'Body Armour', 'Vaal Regalia', 'synthesised', 'implicit');
    expect(bodySynth.map(f => f.group)).toEqual(expect.arrayContaining(['LocalEnergyShield', 'LocalEnergyShieldPercent', 'UnwaveringStance']));
    expect(bodySynth.flatMap(f => f.tiers.map(t => t.id))).not.toContain('SynthesisImplicitGlobalArmourTwoHand3');

    // PoE 1 Flasks (including Master663-667), Tinctures, Normal/Abyss/Cluster Jewels
    const quicksilver = query('poe1', 'Flask 1', 'Quicksilver Flask');
    expect(quicksilver.filter(f => f.pool === 'base').length).toBeGreaterThan(15);
    expect(quicksilver.filter(f => f.pool === 'crafted').flatMap(f => f.tiers.map(t => t.id)))
      .toEqual(expect.arrayContaining(['Master663', 'Master664', 'Master665', 'Master666', 'Master667']));
    expect(query('poe1', 'Flask 1', 'Prismatic Tincture', 'base').length).toBeGreaterThan(10);

    const crimson = query('poe1', 'Jewel' as EquipmentSlotId, 'Crimson Jewel', 'base');
    const murderous = query('poe1', 'Jewel' as EquipmentSlotId, 'Murderous Eye Jewel', 'base');
    const largeCluster = query('poe1', 'Jewel' as EquipmentSlotId, 'Large Cluster Jewel', 'base');
    expect(crimson.length).toBeGreaterThan(30);
    expect(murderous.length).toBeGreaterThan(30);
    expect(largeCluster.length).toBeGreaterThan(50);
    // Cluster Jewels cannot roll normal-jewel Delve or Synthesised implicits.
    expect(query('poe1', 'Jewel' as EquipmentSlotId, 'Large Cluster Jewel', 'delve')).toHaveLength(0);
    expect(query('poe1', 'Jewel' as EquipmentSlotId, 'Large Cluster Jewel', 'synthesised', 'implicit')).toHaveLength(0);
    // Ensure zero Jewel/Abyss/Cluster/Flask leak onto wearable equipment
    const swordBase = query('poe1', 'Weapon 1', 'Jewelled Foil', 'base').flatMap(f => f.tiers.map(t => t.id));
    expect(swordBase.some(id => /Jewel$|AfflictionNotable|^Flask/.test(id))).toBe(false);
  });

  it('includes all 48 PoE1 Flask bases and 17 Jewel bases with official CN names and slot matching', () => {
    const flasks = Object.entries(contracts.poe1.bases.bases).filter(([, b]) => b.t === 'Flask');
    const jewels = Object.entries(contracts.poe1.bases.bases).filter(([, b]) => b.t === 'Jewel');
    expect(flasks).toHaveLength(48);
    expect(jewels).toHaveLength(17);
    for (const [name, base] of [...flasks, ...jewels]) {
      expect(base.zh, `${name} missing zh`).toMatch(/[\u3400-\u9fff]/);
    }
    for (const flask of ['Quicksilver Flask', 'Granite Flask', 'Jade Flask', 'Diamond Flask', 'Divine Life Flask']) {
      const entry = getBaseItemStats(flask, 0, 'poe1')!;
      expect(entry, flask).toBeDefined();
      expect(baseMatchesEquipmentSlot('Flask 1', entry, 'poe1', flask)).toBe(true);
    }
    expect(baseMatchesEquipmentSlot('Flask 1', getBaseItemStats('Prismatic Tincture', 0, 'poe1')!, 'poe1')).toBe(true);
    for (const jewel of ['Crimson Jewel', 'Viridian Jewel', 'Cobalt Jewel', 'Murderous Eye Jewel', 'Large Cluster Jewel']) {
      const entry = getBaseItemStats(jewel, 0, 'poe1')!;
      expect(entry, jewel).toBeDefined();
      expect(baseMatchesEquipmentSlot('Jewel' as EquipmentSlotId, entry, 'poe1', jewel)).toBe(true);
    }
  });

  it('enriches poe1-uniques.json with roll ranges (ir/er), modTags, variants and legacyVersions', () => {
    const uniques = read<{ count: number; uniques: Array<{ en: string; b: string; i?: string[]; ir?: string[]; e: string[]; er?: string[]; modTags?: Record<string, string>; variants?: Array<{ id: string; en: string; e: string[]; er?: string[] }>; legacyVersions?: Array<{ id: string; en: string; e: string[] }> }> }>('poe1-uniques.json');
    expect(uniques.count).toBe(1304);
    const byEn = new Map(uniques.uniques.map(u => [u.en, u]));

    expect(byEn.get('Mageblood')).toMatchObject({
      ir: expect.arrayContaining([expect.stringContaining('(25-35)')]),
      er: expect.arrayContaining([expect.stringContaining('(2-4) Magic Utility Flasks')]),
      modTags: expect.objectContaining({ '+(30-50) to Dexterity': 'attribute' }),
    });
    expect(byEn.get("Ventor's Gamble")?.variants?.map(v => v.en)).toEqual(['Pre 3.25.0', 'Current']);
    expect(byEn.get("Ventor's Gamble")?.er).toEqual(expect.arrayContaining(['+(0-60) to maximum Life']));
    expect(byEn.get("Atziri's Splendour")?.variants).toHaveLength(18);
    expect(byEn.get('Impresence')?.variants).toHaveLength(5);
    expect(byEn.get("Aul's Uprising")?.variants).toHaveLength(17);
    expect(byEn.get('Vessel of Vinktar')?.variants).toHaveLength(18);
    expect(byEn.get('Voices')?.variants).toHaveLength(4);
    expect(byEn.get("Atziri's Acuity")?.legacyVersions?.length).toBeGreaterThan(0);

    for (const u of uniques.uniques) {
      for (const v of [...(u.variants ?? []), ...(u.legacyVersions ?? [])]) {
        expect(v.e.length, `${u.en}/${v.id}`).toBeGreaterThan(0);
      }
    }
  });
});
