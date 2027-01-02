import { setImmediate } from 'node:timers/promises';
import { beforeAll, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { getGemById, getLocalizedBaseName } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { runCalcSetup } from './calcSetup.js';
import { runCalcDefence } from './calcDefence.js';
import { prepareTriggerActivation } from './calcOffence.js';
import { calculateBuild } from './engine.js';
import { registerOracleData } from './oracleTestFixtures.js';
import { localizedCase, localizedCases, locales, pasteBuild, registerLocalizedItems } from './localizedOracleFixtures.js';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

function itemContract(item: Item) {
  return {
    baseName: item.baseName, sockets: item.sockets, rarity: item.rarity, quality: item.quality,
    unique: item.rarity === 'UNIQUE' ? item.name : undefined,
    implicits: item.implicits, explicits: item.explicits, mods: item.modLines,
    grants: item.grantedSkills, mirrored: item.mirrored, runes: item.runes, corrupted: item.corrupted,
  };
}

// Rare names are user text. Compare their actual source locations and IDs using
// the paired clipboard names, without filtering numerical fields or source rows.
function compareSources(value: unknown, names: Map<string, Item>, game: Build['game'], key = ''): unknown {
  if (Array.isArray(value)) return value.map(v => compareSources(v, names, game));
  if (key === 'sourceLabel' && value && typeof value === 'object' && 'en' in value) {
    const item = names.get(String(value.en));
    if (item) {
      const zhTw = getLocalizedBaseName(item.baseName, 'zh-TW', game);
      const tw = zhTw !== item.baseName ? { zhTw } : {};
      expect(value).toEqual({ en: value.en, zh: value.en, ...tw });
      return { en: item.name, zh: getLocalizedBaseName(item.baseName, 'zh-CN', game), ...tw };
    }
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, compareSources(v, names, game, k)]));
  }
  if (typeof value !== 'string') return value;
  const itemGrant = (key === 'grantKey' || key === 'id') && /^(grant:)?item:/.test(value);
  if (!itemGrant && key !== 'source' && key !== 'sourceId') return value;
  let text = value;
  for (const [name, item] of names) text = text.replaceAll(name, key === 'sourceId' || itemGrant ? item.name.toLowerCase() : item.name);
  return text;
}

function replay(build: Build, reference: Build) {
  const names = new Map<string, Item>();
  expect(build.equipped).toEqual(reference.equipped);
  expect(build.tree.socketedJewels).toEqual(reference.tree.socketedJewels);
  expect(Object.keys(build.items)).toEqual(Object.keys(reference.items));
  for (const [id, item] of Object.entries(build.items)) {
    const control = reference.items[id]!;
    expect(itemContract(item), id).toEqual(itemContract(control));
    if (item.name !== control.name) names.set(item.name, control);
  }

  const setup = runCalcSetup(build);
  const activation = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
  expect(Object.keys(activation.byKey).length).toBeGreaterThan(0);
  const output = calculateBuild(build);
  expect(output.defence.mitigationBreakdown!.multiHitSteps!.length).toBeGreaterThan(0);

  // PoB XML can serialize custom lines in English. Check the exact source text
  // first, then use its paired canonical form for cross-language comparison.
  const custom = output.coverage!.details!.entries.filter(e => e.category === 'custom');
  expect(custom.map(e => e.original)).toEqual(build.config.customMods?.split('\n').filter(Boolean) ?? []);
  for (const line of custom) line.original = line.canonical;
  return {
    output: compareSources(output, names, build.game),
    activation,
    weaponSet: build.activeWeaponSet,
    groups: build.skills.map(g => [g.id, g.slot, g.enabled, g.weaponSets,
      g.gems.map(i => [i.gemId, i.enabled, i.enableGlobalSlots, i.statSetIndex])]),
    main: build.mainSkillGroupId,
  };
}

for (const entry of localizedCases) {
  const variants = entry.sample.locales.en.amuletInstead ? ['default', 'amulet'] : ['default'];
  if (entry.id.endsWith('_rotation_parry')) variants.push('swap');
  if (entry.id.endsWith('_storm_caster_wand')) variants.push('discharge');
  for (const variant of variants) {
    it(entry.id + ' / ' + variant + ' preserves all calculations and events across language and XML', async () => {
      const make = (lang: typeof locales[number]) => {
        const build = pasteBuild(entry, lang, variant === 'amulet');
        if (variant === 'swap') build.activeWeaponSet = 2;
        if (variant === 'discharge') build.mainSkillGroupId = build.skills[1]!.id;
        return build;
      };
      const reference = make('en');
      if (entry.step.variant) {
        const xml = xmlToBuild(entry.xml);
        for (const [id, item] of Object.entries(reference.items)) {
          expect(itemContract(item), id).toEqual(itemContract(xml.items[id]!));
          if (entry.sample.fixedMods) expect(item.rawText).toBeUndefined();
        }
      }
      const expected = replay(reference, reference);
      for (const lang of locales) {
        await setImmediate();
        const build = make(lang);
        const before = replay(build, reference);
        expect(before, lang).toEqual(expected);
        const restored = xmlToBuild(buildToPobXml(build));
        expect(replay(restored, reference), lang + ' first XML import').toEqual(before);
        expect(replay(xmlToBuild(buildToPobXml(restored)), reference), lang + ' second XML import').toEqual(before);
      }
    }, 60_000);
  }
}

it.each(locales)('tracks weapon, slot and attack activation in %s', locale => {
  const sample = 'poe1_loc_weapon_trigger_rotation';
  const make = (suffix: string) => pasteBuild(localizedCase(sample + suffix), locale);
  const active = make('');
  expect(active.items[active.equipped['Weapon 1']!]?.name).toBe('Mjölner');
  expect(active.skills[0]!.gems.map(g => g.gemId)).toEqual(['poe1_spark']);
  const lua = localizedCase(sample).step.expected;
  expect(lua.ManaCost).toBe(0);
  expect(lua.SkillTriggerRate).toBeGreaterThan(0);
  const activeOut = calculateBuild(active);
  expect(activeOut.offence.manaCost).toBe(0);
  expect(activeOut.offence.triggerRate).toBeCloseTo(lua.SkillTriggerRate!, 2);
  for (const state of ['_wrong_slot', '_attack_off']) {
    const build = make(state);
    expect(calculateBuild(build).offence.triggerRate ?? 0).toBe(0);
    build.skills[0]!.slot = 'Weapon 1';
    build.skills[1]!.enabled = true;
    expect(calculateBuild(build).offence.triggerRate).toBeCloseTo(lua.SkillTriggerRate!, 2);
  }
  const swapped = make('_swap');
  const setup = runCalcSetup(swapped);
  const activation = prepareTriggerActivation(swapped, setup, runCalcDefence(swapped, setup));
  expect(Object.values(activation.byKey)).toContainEqual(expect.objectContaining({ reason: 'wrong_set', usable: false }));
  swapped.activeWeaponSet = 1;
  expect(calculateBuild(swapped).offence.triggerRate).toBeCloseTo(lua.SkillTriggerRate!, 2);
});

it.each(locales)('keeps Gluttony case-sensitive and caps trap placement and Spider stacks in %s', locale => {
  const id = 'poe1_loc_automation_disgorged';
  for (const [suffix, count] of [['', 1], ['_active', 8], ['_case', 1]] as const) {
    const row = localizedCase(id + suffix);
    expect(row.step.expected.ProjectileCount).toBe(count);
    expect(calculateBuild(pasteBuild(row, locale)).offence.projectileCount).toBe(count);
  }
  for (const suffix of ['_automation', '_manual']) {
    const row = localizedCase(id + suffix);
    expect(row.step.expected.SkillTriggerRate).toBe(suffix === '_manual' ? 0 : 3.030303);
    const bladefallOut = calculateBuild(pasteBuild(row, locale)).offence;
    expect(bladefallOut.mainSkillName.en).toBe('Bladefall of Trarthus');
    expect(bladefallOut.triggerRate ?? 0).toBeCloseTo(row.step.expected.SkillTriggerRate!, 2);
  }
  const trap = (suffix: string) => pasteBuild(localizedCase('poe1_loc_invention_web' + suffix), locale);
  const base = calculateBuild(trap('')).offence.averageHit;
  for (const [suffix, multiplier] of [['', 1], ['_2s', 1.4], ['_5s', 2], ['_10s', 2]] as const) {
    const { offence } = calculateBuild(trap(suffix));
    expect(offence.areaOfEffectMod ?? 1).toBeCloseTo(multiplier, 6);
    expect(offence.averageHit / base).toBeCloseTo(multiplier, 4);
  }
  const removed = trap('_web12');
  removed.skills[1]!.enabled = false;
  const restored = xmlToBuild(buildToPobXml(removed));
  expect(runCalcSetup(restored).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
  for (const [suffix, stacks] of [['', 0], ['_web3', 3], ['_web12', 4]] as const) {
    const { auraEnemyDb } = runCalcSetup(trap(suffix));
    expect(auraEnemyDb.getEvalContext().multipliers.SpiderWeb).toBe(stacks);
    expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(5 * stacks);
  }
});

it.each(locales)('attributes totem regeneration to its helmet and preserves numeric inputs in %s', locale => {
  const make = (suffix: string) => pasteBuild(localizedCase('poe1_loc_rejuvenation_totem' + suffix), locale);
  const db = runCalcSetup(make('')).db;
  expect(db.sum('BASE', 'LifeRegen')).toBeGreaterThan(0);
  expect(db.sum('BASE', 'ManaRegen')).toBeCloseTo(0.15 * db.sum('BASE', 'LifeRegen'), 4);
  for (const suffix of ['_bare', '_disabled']) {
    const b = make(suffix);
    b.config.rawInputs = { ...b.config.rawInputs, RejuvenationTotemManaRegen: true };
    expect(runCalcSetup(b).db.sum('BASE', 'ManaRegen')).toBe(0);
  }
  for (const value of [0, 3]) {
    const b = make('');
    const fields = Object.fromEntries(['MomentumSwiftnessStacks', 'steelWards', 'multiplierCritRecently',
      'sacrificedRageCount', 'voltaxicBurstSpellsQueued'].map(key => [key, value]));
    b.config.rawInputs = { ...b.config.rawInputs, ...fields };
    const restored = xmlToBuild(buildToPobXml(b));
    expect(restored.config.rawInputs).toMatchObject(fields);
    expect(xmlToBuild(buildToPobXml(restored)).config.rawInputs).toMatchObject(fields);
  }
});

it.each(locales)('isolates Pounce grants, companion sources and conquered sockets in %s', locale => {
  for (const suffix of ['', '_mark_off', '_no_companion', '_swap']) {
    const b = pasteBuild(localizedCase('poe2_loc_vorana_multigrant' + suffix), locale);
    const group = b.skills[1]!;
    const gem = group.gems[0]!;
    expect(getGemById('poe2', gem.gemId)?.grants?.map(g => g.effectId)).toEqual([
      'WolfPouncePlayer', 'WolfPounceMarkPlayer', 'WolfPounceSummonWolfPlayer', 'SupportWolfPouncePlayer',
    ]);
    expect(group.weaponSets).toEqual([1]);
    expect(gem.enableGlobalSlots?.[2]).toBe(!['_mark_off', '_swap'].includes(suffix));
    expect(b.activeWeaponSet).toBe(suffix === '_swap' ? 2 : 1);
    expect(calculateBuild(b).offence.mainSkillName.en).toBe('Spark');
    const setup = runCalcSetup(b);
    expect(setup.auraEnemyDb.sum('INC', 'DamageTaken')).toBe(suffix ? 0 : 24);
    expect(setup.db.flag('BlackScytheTraining')).toBe(true);
    delete b.tree.socketedJewels![47055];
    expect(runCalcSetup(b).db.flag('BlackScytheTraining')).toBe(false);
  }
  for (const [suffix, tribute, mana, life] of [
    ['', 26, 40, 48], ['_full', 26, 0, 96], ['_swap', 26, 40, 48], ['_empty', 0, 40, 40],
  ] as const) {
    const b = pasteBuild(localizedCase('poe2_loc_tecrod_set_cost' + suffix), locale);
    expect(b.activeWeaponSet).toBe(suffix === '_swap' ? 2 : 1);
    expect(b.skills[1]!.weaponSets).toEqual([2]);
    expect(b.tree.allocatedNodeIds).toContain(56349);
    expect(Boolean(b.tree.socketedJewels?.[47055])).toBe(tribute > 0);
    expect(runCalcSetup(b).db.sum('BASE', 'Tribute')).toBe(tribute);
    expect(calculateBuild(b).offence).toMatchObject({ mainSkillName: { en: 'Bone Cage' }, manaCost: mana, lifeCost: life });
  }
});

it.each(locales)('counts only equipped items for Vivinsect with both jewels allocated in %s', locale => {
  const id = 'poe1_loc_dominus_cluster_vivinsect';
  for (const [suffix, count, corrupted] of [
    ['', 2, 0], ['_ring', 1, 0], ['_mask', 1, 0], ['_neither', 0, 0], ['_corrupted', 1, 1],
  ] as const) {
    const entry = localizedCase(id + suffix);
    const build = pasteBuild(entry, locale);
    expect(build.tree.socketedJewels).toMatchObject({ 26196: 'imp_item_1', 21984: 'imp_item_4' });
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext().multipliers).toMatchObject({ NonCorruptedItem: count, CorruptedItem: corrupted });
    expect(db.rawMods('LightningPenetration')).toContainEqual(expect.objectContaining({
      source: 'Cluster Notable (21984): Storm Drinker', value: 8,
    }));
    expect(db.rawMods('FireResist')).toContainEqual(expect.objectContaining({
      source: 'Cluster Notable (21984): Prismatic Heart', value: 10,
    }));
    const { defence, offence } = calculateBuild(build);
    expect(offence.manaCost).toBe(29 - 2 * corrupted);
    expect(defence.lifeRegen).toBe(build.equipped['Ring 1'] ? 15 * count : 0);
    if (build.equipped.Helmet) {
      for (const [key, value] of [['Life', 35], ['Mana', 35], ['EnergyShield', 35],
        ['FireResist', -35], ['ColdResist', -35], ['LightningResist', -35]] as const) {
        expect(db.rawMods(key)).toContainEqual(expect.objectContaining({ sourceSlot: 'Helmet', type: 'INC', value }));
      }
      expect(defence).toMatchObject({ chaosResist: 0, fireResist: -7, coldResist: -7, lightningResist: -7 });
    }
  }
});
