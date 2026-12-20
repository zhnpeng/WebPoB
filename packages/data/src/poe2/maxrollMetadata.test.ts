import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCraftModTemplateById, registerCraftMods, type CompactCraftModsPayload } from '../craftMods.js';
import {
  formatPoe2StatMapToModLines,
  getPoe2MetadataIndex,
  registerPoe2MetadataIndex,
  resolvePoe2MetadataBaseName,
  substituteCraftModTemplate,
  type CompactPoe2MetadataIndex,
} from './maxrollMetadata.js';

const read = (name: string) => readFileSync(new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8');
const rawIndex = read('poe2-metadata-index.json');
const index: CompactPoe2MetadataIndex = JSON.parse(rawIndex);
const craft: CompactCraftModsPayload = JSON.parse(read('poe2-craft-mods.json'));

beforeEach(() => {
  registerPoe2MetadataIndex(index);
  registerCraftMods(craft);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('official PoE 2 metadata index', () => {
  it('contains compact, sorted, clean GGG paths and hundreds of stat translations', () => {
    expect(index.game).toBe('poe2');
    expect(index.version).toBe('1.0.0.1');
    expect(Object.keys(index.bases).length).toBeGreaterThan(2000);
    expect(Object.keys(index.singleStats).length).toBeGreaterThan(400);
    expect(Object.keys(index.rangeStats).length).toBeGreaterThan(40);
    expect(Buffer.byteLength(rawIndex)).toBeLessThan(300_000);
    expect(rawIndex).not.toMatch(/\[[^\]]*\|[^\]]*\]/);
    for (const map of [index.bases, index.singleStats, index.rangeStats]) {
      expect(Object.keys(map)).toEqual(Object.keys(map).sort());
    }
    for (const path of Object.keys(index.bases)) expect(path).not.toMatch(/^Metadata\/Items\//);
    for (const [key, template] of Object.entries(index.singleStats)) {
      expect(template, key).not.toMatch(/\{[1-9]\d*\}/);
    }
    for (const [key, template] of Object.entries(index.rangeStats)) {
      expect(key.split('|'), key).toHaveLength(2);
      expect(template, key).toContain('{0}');
      expect(template, key).toContain('{1}');
    }
    expect(getPoe2MetadataIndex()).toBe(index);
    expect(registerPoe2MetadataIndex(index)).toBe(Object.keys(index.bases).length);
  });

  it.each([
    ['Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword3', 'Vampiric Longsword'],
    ['Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword3Endgame', 'Hungering Longsword'],
    ['Weapons/TwoHandWeapons/Talismans/Talisman1', 'Changeling Talisman'],
    ['Weapons/TwoHandWeapons/Talismans/Talisman2', 'Nettle Talisman'],
    ['Armours/BodyArmours/FourBodyStr15', 'Abyssal Cuirass'],
    ['Armours/Helmets/FourHelmetStr1', 'Rusted Greathelm'],
    ['Armours/Boots/FourBootsStr1', 'Rough Greaves'],
    ['Armours/Gloves/FourGlovesStr1', 'Stocky Mitts'],
    ['Rings/FourRing1', 'Iron Ring'],
    ['Amulets/FourAmulet1', 'Crimson Amulet'],
    ['Belts/FourBelt1', 'Rawhide Belt'],
    ['Flasks/FourFlaskLife1', 'Lesser Life Flask'],
    ['Flasks/FourFlaskMana1', 'Lesser Mana Flask'],
    ['Flasks/FourCharm1', 'Thawing Charm'],
    ['Flasks/FourCharm2', 'Staunching Charm'],
    ['SoulCores/RuneCold', 'Glacial Rune'],
    ['SoulCores/RuneLightning', 'Storm Rune'],
    ['SoulCores/TalismanBear', 'Bear Idol'],
  ])('resolves %s, including full paths and case-insensitive fallback', (path, name) => {
    expect(resolvePoe2MetadataBaseName(path)).toBe(name);
    expect(resolvePoe2MetadataBaseName(`Metadata/Items/${path}`)).toBe(name);
    expect(resolvePoe2MetadataBaseName(`  METADATA/ITEMS/${path.toLowerCase()}  `)).toBe(name);
  });

  it('returns undefined for unknown bases and rejects malformed registrations', () => {
    expect(resolvePoe2MetadataBaseName('Weapons/Unknown')).toBeUndefined();
    expect(() => registerPoe2MetadataIndex({ ...index, game: 'poe1' } as unknown as CompactPoe2MetadataIndex)).toThrow();
    expect(() => registerPoe2MetadataIndex({ ...index, bases: [] } as unknown as CompactPoe2MetadataIndex)).toThrow();
    expect(getPoe2MetadataIndex()).toBe(index);
  });
});

describe('craft template lookup and substitution', () => {
  it('finds upstream IDs and invalidates its game-specific lazy cache on registration', () => {
    expect(getCraftModTemplateById('poe2', 'IncreasedLife4')).toBe('+(40-59) to maximum Life');
    expect(getCraftModTemplateById('poe2', 'AddedPhysicalDamage5')).toBe('Adds (5-7) to (9-13) Physical Damage to Attacks');
    expect(getCraftModTemplateById('poe2', 'unknown')).toBeUndefined();
    registerCraftMods({ game: 'poe2', version: 'test', families: [] });
    expect(getCraftModTemplateById('poe2', 'IncreasedLife4')).toBeUndefined();
    registerCraftMods(craft);
    expect(getCraftModTemplateById('poe2', 'IncreasedLife4')).toBeDefined();
    expect(getCraftModTemplateById('poe1', 'IncreasedLife4')).toBeUndefined();
  });

  it.each([
    ['+(1-10) to Life', [-5], '-5 to Life'],
    ['+(1-10) to [MaximumLife|maximum Life]', [42], '+42 to maximum Life'],
    ['Adds (1-3) to (4-8) Physical Damage', [2, 7], 'Adds 2 to 7 Physical Damage'],
    ['+# to Strength\n(-10--1)% to Resistance', [-5, -7], '-5 to Strength\n-7% to Resistance'],
    ['(0.1-0.5)% Life regenerated per second', [0.3], '0.3% Life regenerated per second'],
    ['Level 20 Skill has (10-20)% increased Damage', [15], 'Level 20 Skill has 15% increased Damage'],
    ['Has # sockets', [], 'Has # sockets'],
  ] as [string, number[], string][])('substitutes %s without display markup or dangling plus signs', (template, values, result) => {
    expect(substituteCraftModTemplate(template, values)).toBe(result);
  });
});

describe('Maxroll stat formatting priority', () => {
  it.each([
    ['base_life_leech_from_physical_attack_damage_permyriad', 802, 'Leech 8.02% of Physical Attack Damage as Life'],
    ['base_mana_leech_from_physical_attack_damage_permyriad', 690, 'Leech 6.9% of Physical Attack Damage as Mana'],
    ['base_life_leech_from_elemental_damage_permyriad', 500, 'Leech 5% of Elemental Damage as Life'],
    ['base_mana_leech_from_elemental_attack_damage_permyriad', 125, 'Leech 1.25% of Elemental Attack Damage as Mana'],
    ['local_life_leech_from_physical_damage_permyriad', 801, 'Leeches 8.01% of Physical Damage as Life'],
    ['local_mana_leech_from_physical_damage_permyriad', 1, 'Leeches 0.01% of Physical Damage as Mana'],
    ['base_life_leech_amount_+%', 15, '15% increased amount of Life Leeched'],
  ] as const)('formats %s without a craft tier', (key, raw, expected) => {
    const stats = { [key]: raw };
    expect(formatPoe2StatMapToModLines(stats)).toEqual([expected]);
    expect(formatPoe2StatMapToModLines(undefined, { UnknownMod: stats })).toEqual([expected]);
  });

  it('subtracts consumed craft rolls in raw units before scaling each residual', () => {
    const key = 'base_life_leech_from_physical_attack_damage_permyriad';
    expect(formatPoe2StatMapToModLines({ [key]: 1302 }, { LifeLeech4: { [key]: 802 } })).toEqual([
      'Leech 8.02% of Physical Attack Damage as Life', 'Leech 5% of Physical Attack Damage as Life',
    ]);
  });

  it('scales only permyriad tokens in indexed single and paired templates, including conditional IDs', () => {
    const life = 'base_life_leech_from_physical_attack_damage_permyriad_on_opening_strike';
    const mana = 'base_mana_leech_from_physical_attack_damage_permyriad';
    registerPoe2MetadataIndex({
      ...index,
      singleStats: { [life]: 'Opening Blows Leech {0}% of Physical Attack Damage as Life' },
      rangeStats: { [`base_maximum_mana|${mana}`]: '+{0} to maximum Mana\nLeech {1}% of Physical Attack Damage as Mana' },
    });
    expect(formatPoe2StatMapToModLines({ [life]: 3000, [mana]: 690, base_maximum_mana: 120 })).toEqual([
      '+120 to maximum Mana', 'Leech 6.9% of Physical Attack Damage as Mana',
      'Opening Blows Leech 30% of Physical Attack Damage as Life',
    ]);
  });

  it('uses real craft templates first and consumes stat keys before fallback', () => {
    const stats = { base_maximum_life: 52, 'local_physical_damage_+%': 45 };
    expect(formatPoe2StatMapToModLines(stats, {
      IncreasedLife4: { base_maximum_life: 52 },
      AddedPhysicalDamage5: { attack_maximum_added_physical_damage: 12, attack_minimum_added_physical_damage: 6 },
      LocalIncreasedPhysicalDamagePercent1: { 'local_physical_damage_+%': 45 },
    })).toEqual(['+52 to maximum Life', 'Adds 6 to 12 Physical Damage to Attacks', '45% increased Physical Damage']);
  });

  it.each(['local', 'attack', 'spell'])('formats all five %s damage pairs in minimum-first order', prefix => {
    const suffix = prefix === 'local' ? '' : prefix === 'attack' ? ' to Attacks' : ' to Spells';
    for (const type of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos']) {
      expect(formatPoe2StatMapToModLines({
        [`${prefix}_maximum_added_${type.toLowerCase()}_damage`]: 20,
        [`${prefix}_minimum_added_${type.toLowerCase()}_damage`]: 5,
      })).toEqual([`Adds 5 to 20 ${type} Damage${suffix}`]);
    }
  });

  it('formats charms, flask recovery, static flags, attributes and skill levels', () => {
    expect(formatPoe2StatMapToModLines({
      local_charm_slots: 2,
      'flask_life_to_recover_+%': 30,
      local_flask_use_on_cold_damage_taken: 1,
      additional_intelligence: 25,
      'melee_skill_gem_level_+': 4,
    })).toEqual(['Has 2 Charm Slots', '30% increased Life Recovery from Flasks',
      'Used when you take Cold damage from a Hit', '+25 to Intelligence', '+4 to Level of all Melee Skills']);
    expect(formatPoe2StatMapToModLines({ local_charm_slots: 1 })).toEqual(['Has 1 Charm Slot']);
    expect(formatPoe2StatMapToModLines({ local_flask_use_on_cold_damage_taken: 0 })).toEqual([]);
  });

  it.each([
    ['local_flask_use_on_affected_by_freeze', 'Used when you become Frozen'],
    ['local_flask_use_on_affected_by_shock', 'Used when you become Shocked'],
    ['local_flask_use_on_affected_by_ignite', 'Used when you become Ignited'],
    ['local_flask_use_on_affected_by_bleed', 'Used when you start Bleeding'],
    ['local_flask_use_on_affected_by_poison', 'Used when you become Poisoned'],
    ['local_flask_use_on_stunned', 'Used when you become Stunned'],
    ['local_flask_use_on_fire_damage_taken', 'Used when you take Fire damage from a Hit'],
    ['local_flask_use_on_lightning_damage_taken', 'Used when you take Lightning damage from a Hit'],
    ['local_flask_use_on_chaos_damage_taken', 'Used when you take Chaos damage from a Hit'],
  ])('preserves the canonical charm trigger wording for %s', (key, line) => {
    expect(formatPoe2StatMapToModLines({ [key]: 1 })).toEqual([line]);
  });

  it('falls back for unknown or incomplete mods, combining grouped and top-level stats', () => {
    expect(formatPoe2StatMapToModLines({ additional_intelligence: 15 }, {
      UnknownMod: { attack_maximum_added_physical_damage: 12, attack_minimum_added_physical_damage: 6 },
      AddedPhysicalDamage5: { base_maximum_life: 52 },
    })).toEqual(['Adds 6 to 12 Physical Damage to Attacks', '+52 to maximum Life', '+15 to Intelligence']);
  });

  it('deduplicates exact lines while preserving first occurrence and leaves inputs untouched', () => {
    const stats = { base_maximum_life: 52, base_maximum_energy_shield: 18, local_energy_shield: 18 };
    const mods = { IncreasedLife4: { base_maximum_life: 52 } };
    expect(formatPoe2StatMapToModLines(stats, mods)).toEqual(['+52 to maximum Life', '+18 to maximum Energy Shield']);
    expect(stats).toEqual({ base_maximum_life: 52, base_maximum_energy_shield: 18, local_energy_shield: 18 });
    expect(mods).toEqual({ IncreasedLife4: { base_maximum_life: 52 } });
  });

  it('splits multi-line Tier 1 templates and removes markup with clean negative rolls', () => {
    const tier = { ...craft.families[0]!.tiers[0]!, id: 'SyntheticMulti', template: '+# to [Strength|Strength]\n+# to Intelligence' };
    registerCraftMods({ ...craft, families: [{ ...craft.families[0]!, tiers: [tier] }] });
    expect(formatPoe2StatMapToModLines(undefined, {
      SyntheticMulti: { additional_strength: -5, additional_intelligence: -7 },
    })).toEqual(['-5 to Strength', '-7 to Intelligence']);
    expect(formatPoe2StatMapToModLines({ base_maximum_life: -25 })).toEqual(['-25 to maximum Life']);
  });

  it('ignores absent, unknown, non-finite and incomplete range values', () => {
    expect(formatPoe2StatMapToModLines(undefined)).toEqual([]);
    expect(formatPoe2StatMapToModLines({ unknown: 1, additional_strength: NaN, additional_intelligence: Infinity })).toEqual([]);
    expect(formatPoe2StatMapToModLines({ local_minimum_added_physical_damage: 5 })).toEqual([]);
    expect(formatPoe2StatMapToModLines(undefined, { IncreasedLife4: { base_maximum_life: NaN } })).toEqual([]);
  });
});

describe('versioned metadata loading', () => {
  it('deduplicates pending requests, uses manifest hashes, and caches successful registration', async () => {
    vi.resetModules();
    const resolver = await import('../manifestResolver.js');
    const manifest = { ...JSON.parse(read('manifest.json')), hashes: { 'poe2-metadata-index.json': 'synthetic-hash' } };
    const loadManifest = vi.spyOn(resolver, 'loadDataManifest').mockResolvedValue(manifest);
    const fetchData = vi.spyOn(resolver, 'fetchVersionedDataJson').mockResolvedValue(index);
    const loader = await import('./maxrollMetadata.js');
    expect(loader.getPoe2MetadataIndex()).toBeNull();
    expect(await Promise.all([loader.loadOfficialPoe2MetadataIndex('/custom'), loader.loadOfficialPoe2MetadataIndex('/custom')])).toEqual([index, index]);
    expect(loadManifest).toHaveBeenCalledTimes(1);
    expect(fetchData).toHaveBeenCalledExactlyOnceWith('/custom', 'poe2-metadata-index.json', manifest);
    expect(await loader.loadOfficialPoe2MetadataIndex()).toBe(index);
    expect(fetchData).toHaveBeenCalledTimes(1);
  });

  it('returns null after network or invalid-payload failures and retries cleanly', async () => {
    vi.resetModules();
    const resolver = await import('../manifestResolver.js');
    vi.spyOn(resolver, 'loadDataManifest').mockResolvedValue(null);
    const fetchData = vi.spyOn(resolver, 'fetchVersionedDataJson')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ game: 'poe1' })
      .mockResolvedValueOnce(index);
    const loader = await import('./maxrollMetadata.js');
    expect(await loader.loadOfficialPoe2MetadataIndex()).toBeNull();
    expect(loader.getPoe2MetadataIndex()).toBeNull();
    expect(await loader.loadOfficialPoe2MetadataIndex()).toBeNull();
    expect(await loader.loadOfficialPoe2MetadataIndex()).toBe(index);
    expect(fetchData).toHaveBeenCalledTimes(3);
  });

  it('keeps semantic stat templates accurate for dual resists, curses, corrupted items, ward, and minion/spell order', () => {
    expect(index.singleStats['fire_and_cold_damage_resistance_%']).toBe('+{0}% to Fire and Cold Resistances');
    expect(index.singleStats['fire_and_lightning_damage_resistance_%']).toBe('+{0}% to Fire and Lightning Resistances');
    expect(index.singleStats['immune_to_curses']).toBe('Immune to Curses');
    expect(index.singleStats['all_resistances_%_per_equipped_corrupted_item']).toBe('+{0}% to all Elemental Resistances for each Corrupted Item Equipped');
    expect(index.singleStats['maximum_life_+%_per_equipped_corrupted_item']).toBe('{0}% increased Maximum Life for each Corrupted Item Equipped');
    expect(index.singleStats['recover_X_ward_on_block']).toBe('Recover {0} Runic Ward on Block');
    expect(index.singleStats['local_item_benefit_socketable_as_if_boots']).toBeUndefined();
    expect(index.singleStats['bow_rain_skills_number_of_arrows_+%']).toBeUndefined();
    expect(index.rangeStats['minion_damage_+%|spell_damage_+%']).toBe(
      'Minions deal {0}% increased Damage\n{1}% increased Spell Damage',
    );
  });

  it('preserves identical stat lines from distinct affixes and unconsumed stat residuals', () => {
    const lines = formatPoe2StatMapToModLines(
      { base_maximum_life: 90, 'local_physical_damage_reduction_rating_+%': 40 },
      {
        IncreasedLife4: { base_maximum_life: 45 },
        LocalIncreasedArmourAndLife6: { 'local_physical_damage_reduction_rating_+%': 40, base_maximum_life: 45 },
      },
    );
    expect(lines.filter(line => line === '+45 to maximum Life')).toHaveLength(2);
    expect(lines).toContain('40% increased Armour');

    const withResidual = formatPoe2StatMapToModLines(
      { base_maximum_life: 90 },
      { IncreasedLife4: { base_maximum_life: 45 } },
    );
    expect(withResidual.filter(line => line === '+45 to maximum Life')).toHaveLength(2);
  });
});
