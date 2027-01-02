import { describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import type { Item } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { POE2_AFFINITIES } from '@webpob/i18n';
import { countBuildEquippedPoe2AffinityTags, runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { filterPoe2LimitedJewels } from './jewelAndTreePoe2.js';

const parse = (line: string) => parseModLine(line, 'Affinity test', { game: 'poe2' });
const item = (id: string, baseName: string, ...lines: string[]) =>
  parseItemText(['Rarity: RARE', id, baseName, 'Implicits: 0', ...lines].join('\n'), id, 'poe2')!;

const demand = parseItemText([
  'Rarity: UNIQUE', "Pale Sovereign's Demand", 'Diamond', 'Limited to: 1', 'Implicits: 0',
  'Grants Greater Fulmination Affinity',
].join('\n'), 'demand', 'poe2')!;

function setup(items: Record<string, Item>, weaponSet: 1 | 2 = 1) {
  const build = createEmptyBuild('poe2');
  build.activeWeaponSet = weaponSet;
  build.items = Object.fromEntries(Object.values(items).map(item => [item.id, item]));
  build.equipped = Object.fromEntries(Object.entries(items).map(([slot, item]) => [slot, item.id]));
  return runCalcSetup(build).db;
}

describe("Pale Sovereign's Demand", () => {
  it.each(POE2_AFFINITIES)('expands $en in all four import forms', affinity => {
    const { en, zhCn, zhTw, tier, tag, variant, bonusesEn } = affinity;
    const clientTier = { lesser: 'Lesser', moderate: 'Medium', greater: 'Greater' }[tier];
    const clientVariant = variant - { lesser: 0, moderate: 19, greater: 78 }[tier];
    const english = parse(`Grants ${en}`);
    expect(english.length).toBeGreaterThan(0);
    for (const mod of english) {
      const threshold = mod.tags?.find(predicate => predicate.type === 'MultiplierThreshold' && predicate.var === `AffinityItem${tag}`);
      expect(threshold).toMatchObject({ type: 'MultiplierThreshold', var: `AffinityItem${tag}` });
      if (threshold?.type !== 'MultiplierThreshold') throw new Error(`Missing threshold for ${en}`);
      expect(bonusesEn[threshold.threshold! - 1]?.trim()).toBeTruthy();
    }
    for (const line of [
      `赋予${zhCn}`, `賦予${zhTw}`, `获得 [Affinity${clientTier}::${clientVariant}|${en}]`,
    ]) {
      expect(parse(line), line).toEqual(english);
    }
  });

  it('counts each equipped item once and excludes flasks, charms and jewels', () => {
    const ring = item('ring', 'Gold Ring', '{tags:fire}+12% to Fire Resistance', '{tags:fire}10% increased Fire Damage');
    const flask = item('flask', 'Lesser Life Flask', '{tags:fire}10% increased Charges Gained');
    const charm = item('charm', 'Ruby Charm', '{tags:fire}10% increased Charges Gained');
    const jewel = item('jewel', 'Diamond', '{tags:fire}10% increased Fire Damage');
    const db = setup({ 'Ring 1': ring, 'Flask 1': flask, 'Charm 1': charm, 'Jewel 1': jewel });
    expect(db.getEvalContext().multipliers.AffinityItemfire).toBe(1);
    const fireDamage = db.sum('INC', 'FireDamage');
    const fireResist = db.sum('BASE', 'FireResist');
    db.addMods(parse('Grants Lesser Molten Affinity'));
    expect(db.sum('INC', 'FireDamage') - fireDamage).toBe(10);
    expect(db.sum('BASE', 'FireResist')).toBe(fireResist);
  });

  it('honors active variants, enchant buckets and metadata-only tags', () => {
    const ring: Item = {
      ...item('ring', 'Gold Ring'),
      implicits: [],
      explicits: [],
      selectedVariant: 1,
      modLines: [
        { bucket: 'enchant', line: '{variant:1}Active enchant', modTags: ['fire', 'fire'] },
        { bucket: 'implicit', line: '{variant:2}Inactive implicit', modTags: ['cold'] },
        { bucket: 'explicit', line: '+12% to Lightning Resistance', modTags: ['resistance'] },
        { bucket: 'rune', line: 'Rune', modTags: ['chaos'] },
      ],
    };
    const belt: Item = {
      ...item('belt', 'Rawhide Belt'),
      modLines: undefined,
      rawText: '{variant:1}{tags:fire,life}Active line\n{variant:2}{tags:cold}Inactive line\n{rune}{tags:chaos}Rune',
      selectedVariant: 1,
    };
    const { multipliers } = setup({ 'Ring 1': ring, Belt: belt }).getEvalContext();
    expect(multipliers).toMatchObject({ AffinityItemfire: 2, AffinityItemlife: 1, AffinityItemresistance: 1 });
    for (const tag of ['cold', 'lightning', 'chaos']) expect(multipliers[`AffinityItem${tag}`] ?? 0).toBe(0);
  });

  it("counts the opposite ring again when reflected by Kalandra's Touch", () => {
    const ring = item('ring', 'Gold Ring', '{tags:fire}+12% to Fire Resistance');
    const mirror = parseItemText("Rarity: UNIQUE\nKalandra's Touch\nRing\nReflects opposite Ring", 'mirror', 'poe2')!;
    expect(setup({ 'Ring 1': ring, 'Ring 2': mirror }).getEvalContext().multipliers.AffinityItemfire).toBe(2);
  });

  it('opens Fulmination tier 5 only in the weapon set with five tagged items', () => {
    const gear = {
      Helmet: item('helm', 'Rusted Greathelm', '{tags:lightning}+8% to Lightning Resistance'),
      Gloves: item('gloves', 'Stocky Mitts', '{tags:lightning}+8% to Lightning Resistance'),
      Boots: item('boots', 'Rough Greaves', '{tags:lightning}+8% to Lightning Resistance'),
      'Weapon 1': item('wand one', 'Attuned Wand', '{tags:lightning}+8% to Lightning Resistance'),
      'Weapon 1 Swap': item('wand two', 'Attuned Wand', '{tags:lightning}+8% to Lightning Resistance'),
      'Weapon 2 Swap': item('focus two', 'Sacred Focus', '{tags:lightning}+8% to Lightning Resistance'),
    };
    for (const set of [1, 2] as const) {
      const db = setup(gear, set);
      db.addMods(parse(demand.explicits[0]!));
      expect(db.getEvalContext().multipliers.AffinityItemlightning).toBe(set === 1 ? 4 : 5);
      expect(db.sum('BASE', 'DamageGainAsLightning')).toBe(10);
      expect(db.flag('IgnoreLightningResistance')).toBe(set === 2);
      expect(db.flag('IgnoreFireResistance')).toBe(false);
    }
  });

  it('keeps the lowest socket across localized jewel names', () => {
    expect(filterPoe2LimitedJewels([
      { nodeId: 90, jewel: demand },
      { nodeId: 10, jewel: { ...demand, name: '蒼白君主的號令', rawText: undefined } },
      { nodeId: 30, jewel: { ...demand, name: "Conqueror's Demand", rawText: undefined } },
    ]).map(entry => entry.nodeId)).toEqual([10]);
  });

  it('keeps Monument at thresholds 1, 2 and 4 with no totem limit increase', () => {
    const mods = parse('Grants Moderate Monument Affinity');
    const thresholds = mods.flatMap(mod => mod.tags ?? [])
      .flatMap(tag => tag.type === 'MultiplierThreshold' && tag.var === 'AffinityItemattack' ? [tag.threshold] : []);
    expect([...new Set(thresholds)]).toEqual([1, 2, 4]);
    expect(mods.some(mod => mod.name === 'ActiveTotemLimit')).toBe(false);
  });

  it('preserves the allies-only scope of Influence tier 5', () => {
    const aura = parse('Grants Greater Influence Affinity').find(mod => mod.name === 'ExtraAura');
    expect(aura).toMatchObject({
      type: 'LIST',
      tags: [{ type: 'MultiplierThreshold', var: 'AffinityItemaura', threshold: 5 }],
    });
    expect(JSON.parse(String(aura?.value))).toMatchObject({
      mod: { name: 'ElementalResistMax', type: 'BASE', value: 2 },
      onlyAllies: true,
    });
  });

  it('caps Arctic tier 5 on enemies chilled by the character', () => {
    const damageTaken = parse('Grants Moderate Arctic Affinity').find(mod => mod.name === 'DamageTaken');
    expect(damageTaken).toMatchObject({ target: 'enemy', type: 'INC', value: 2 });
    const db = new ModDB();
    db.addMod(damageTaken!);
    db.setMultiplier('ChilledByYouSeconds', 8);
    db.setMultiplier('AffinityItemcold', 5);
    expect(db.sum('INC', 'DamageTaken')).toBe(0);
    db.setCondition('ChilledByYou', true);
    expect(db.sum('INC', 'DamageTaken')).toBe(10);
  });

  it('uses the upstream resource gain modes for Vitae recovery on kill', () => {
    const db = new ModDB();
    db.addMods(parse('Grants Greater Vitae Affinity'));
    db.setStat('Life', 500);
    db.setCondition('AverageResourceGain', true);
    db.setMultiplier('AffinityItemlife', 5);
    expect(db.sum('BASE', 'LifeOnKill')).toBe(0);
    db.setMultiplier('AffinityItemlife', 6);
    expect(db.sum('BASE', 'LifeOnKill')).toBe(10);
    db.setCondition('AverageResourceGain', false);
    db.setCondition('MaxResourceGain', true);
    expect(db.sum('BASE', 'LifeOnKill')).toBe(500);
  });

  it('counts an amulet granted to minions by Necromantic Talisman', () => {
    const build = createEmptyBuild('poe2');
    const version = 'issue80-necromantic-talisman';
    registerTreeData({
      game: 'poe2',
      version,
      classStartNodeIds: { Sorceress: 1 },
      nodes: {
        1: { id: 1, x: 0, y: 0, kind: 'start', name: { en: 'Sorceress', zh: '女巫' }, adjacent: [39935], stats: [] },
        39935: { id: 39935, x: 1, y: 0, kind: 'keystone', name: { en: 'Necromantic Talisman', zh: '死灵护符' }, adjacent: [1], stats: [] },
      },
    });
    const amulet = item('amulet', 'Gold Amulet', '{tags:chaos}+12% to Chaos Resistance');
    build.items = { [amulet.id]: amulet };
    build.equipped = { Amulet: amulet.id };
    build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [1, 39935] };
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext().multipliers.AffinityItemchaos).toBe(1);
    expect(db.sum('BASE', 'ChaosResist')).toBe(0);
  });

  it('infers untagged affix tags even when another affix on the same item carries explicit {tags:...}', () => {
    const version = 'issue80-mixed-tagged-untagged';
    registerTreeData({
      game: 'poe2',
      version,
      classStartNodeIds: { Sorceress: 1 },
      nodes: {
        1: { id: 1, x: 0, y: 0, kind: 'start', name: { en: 'Sorceress', zh: '女巫' }, adjacent: [2], stats: [] },
        2: { id: 2, x: 1, y: 0, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, adjacent: [1], stats: [] },
      },
    });
    const jewel = parseItemText([
      'Rarity: UNIQUE', "Pale Sovereign's Demand", 'Diamond', 'Limited to: 1', 'Implicits: 0',
      'Grants Lesser Molten Affinity', 'Grants Lesser Vitae Affinity',
    ].join('\n'), 'demand_mixed', 'poe2')!;

    for (const withTaggedLife of [false, true]) {
      const ring = item(
        'legacy_ring',
        'Gold Ring',
        '+12% to Fire Resistance',
        ...(withTaggedLife ? ['{tags:life}+20 to maximum Life'] : []),
      );
      const build = createEmptyBuild('poe2');
      build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [1, 2], socketedJewels: { 2: jewel.id } };
      build.items = { [ring.id]: ring, [jewel.id]: jewel };
      build.equipped = { 'Ring 1': ring.id };
      const { db } = runCalcSetup(build);
      const { multipliers } = db.getEvalContext();
      expect(multipliers.AffinityItemfire).toBe(1);
      expect(multipliers.AffinityItemresistance).toBe(1);
      expect(multipliers.AffinityItemlife ?? 0).toBe(withTaggedLife ? 1 : 0);
      expect(db.sum('INC', 'FireDamage')).toBe(10);
    }
  });

  it('recovers compound {tags:a}{tags:b} prefixes from rawText on persisted draft JSON items with stale single-tag modLines', () => {
    const version = 'issue80-persisted-draft-compound-tags';
    registerTreeData({
      game: 'poe2',
      version,
      classStartNodeIds: { Sorceress: 1 },
      nodes: {
        1: { id: 1, x: 0, y: 0, kind: 'start', name: { en: 'Sorceress', zh: '女巫' }, adjacent: [2], stats: [] },
        2: { id: 2, x: 1, y: 0, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, adjacent: [1], stats: [] },
      },
    });
    const jewel = parseItemText([
      'Rarity: UNIQUE', "Pale Sovereign's Demand", 'Diamond', 'Limited to: 1', 'Implicits: 0',
      'Grants Lesser Assault Affinity', 'Grants Lesser Vitae Affinity',
    ].join('\n'), 'demand_persisted', 'poe2')!;

    for (const rawAffix of [
      '{tags:life}{tags:attack}+20 to maximum Life',
      '{tags:life}{tags:attack}{range:0.5}+(15-25) to maximum Life',
    ]) {
      const fresh = parseItemText([
        'Rarity: RARE', 'Saved Draft Band', 'Gold Ring', 'Implicits: 0', rawAffix,
      ].join('\n'), 'saved_draft_ring', 'poe2')!;
      // Simulate a pre-03265549 persisted localStorage draft where modLines only captured the first tag.
      const legacyPersistedRing = JSON.parse(JSON.stringify({
        ...fresh,
        modLines: [{ bucket: 'explicit', line: '+20 to maximum Life', modTags: ['life'] }],
      })) as typeof fresh;

      const build = createEmptyBuild('poe2');
      build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [1, 2], socketedJewels: { 2: jewel.id } };
      build.items = { [legacyPersistedRing.id]: legacyPersistedRing, [jewel.id]: jewel };
      build.equipped = { 'Ring 1': legacyPersistedRing.id };

      const { db } = runCalcSetup(build);
      const { multipliers } = db.getEvalContext();
      expect(multipliers.AffinityItemlife).toBe(1);
      expect(multipliers.AffinityItemattack).toBe(1);
      expect(db.sum('INC', 'Damage', 1 /* ModFlag.Attack */)).toBe(8);
    }

    // Excluded same-shape rune line must NOT consume an active ranged affix's compound tags
    const runeAndRangeRaw = [
      'Rarity: RARE', 'Rune & Range Armor', 'Iron Cuirass', 'Implicits: 1',
      '{rune}+15 to maximum Life',
      '{tags:life}{tags:attack}{range:0.5}+(15-25) to maximum Life',
    ].join('\n');
    const runeAndRangeParsed = parseItemText(runeAndRangeRaw, 'rune_and_range', 'poe2')!;
    const runeAndRangeLegacy = JSON.parse(JSON.stringify({
      ...runeAndRangeParsed,
      implicits: ['+15 to maximum Life'],
      explicits: ['+20 to maximum Life'],
      modLines: [
        { bucket: 'rune', line: '+15 to maximum Life', modTags: [] },
        { bucket: 'explicit', line: '+20 to maximum Life', modTags: ['life'] },
      ],
    })) as typeof runeAndRangeParsed;
    const runeBuild = createEmptyBuild('poe2');
    runeBuild.tree = { ...runeBuild.tree, treeVersion: version, allocatedNodeIds: [1, 2], socketedJewels: { 2: jewel.id } };
    runeBuild.items = { [runeAndRangeLegacy.id]: runeAndRangeLegacy, [jewel.id]: jewel };
    runeBuild.equipped = { 'Body Armour': runeAndRangeLegacy.id };
    const runeDb = runCalcSetup(runeBuild).db;
    expect(runeDb.getEvalContext().multipliers.AffinityItemattack).toBe(1);
    expect(runeDb.sum('INC', 'Damage', 1 /* ModFlag.Attack */)).toBe(8);

    // Disabled (`{disabled}`) and inactive `{base:2}` / `{group:1}{variant:2}` raw lines must NEVER donate tags to an active affix
    for (const inactiveRawLine of [
      '{disabled}{tags:life}{tags:attack}+20 to maximum Life',
      '{base:2}{tags:life}{tags:attack}+20 to maximum Life',
      '{group:1}{variant:2}{tags:life}{tags:attack}+20 to maximum Life',
    ]) {
      const filteredRaw = [
        'Rarity: RARE',
        'Filtered Ring',
        'Gold Ring',
        'Base Variant: Base 1',
        'Base Variant: Base 2',
        'Selected Base Variant: 1',
        'Selected Variant Group: 1=1',
        'Implicits: 0',
        inactiveRawLine,
        '{group:1}{variant:1}{tags:life}+20 to maximum Life',
      ].join('\n');
      const filteredParsed = parseItemText(filteredRaw, 'filtered_ring', 'poe2')!;
      const filteredLegacy = JSON.parse(JSON.stringify({
        ...filteredParsed,
        explicits: ['+20 to maximum Life'],
        modLines: [{ bucket: 'explicit', line: '+20 to maximum Life', modTags: ['life'] }],
      })) as typeof filteredParsed;
      const filteredBuild = createEmptyBuild('poe2');
      filteredBuild.tree = { ...filteredBuild.tree, treeVersion: version, allocatedNodeIds: [1, 2], socketedJewels: { 2: jewel.id } };
      filteredBuild.items = { [filteredLegacy.id]: filteredLegacy, [jewel.id]: jewel };
      filteredBuild.equipped = { 'Ring 1': filteredLegacy.id };
      const filteredDb = runCalcSetup(filteredBuild).db;
      expect(filteredDb.getEvalContext().multipliers.AffinityItemlife).toBe(1);
      expect(filteredDb.getEvalContext().multipliers.AffinityItemattack ?? 0).toBe(0);
      expect(filteredDb.sum('INC', 'Damage', 1 /* ModFlag.Attack */)).toBe(0);
    }
  });

  it('recomputes countBuildEquippedPoe2AffinityTags freshly across in-place Kalandra swaps and Prospero unlocks via nodeOverrides or weapon-set node 1053', () => {
    const version = 'issue80-affinity-count-freshness';
    registerTreeData({
      game: 'poe2',
      version,
      classStartNodeIds: { Sorceress: 1 },
      nodes: {
        1: { id: 1, x: 0, y: 0, kind: 'start', name: { en: 'Sorceress', zh: '女巫' }, adjacent: [2, 1053], stats: [] },
        2: { id: 2, x: 1, y: 0, kind: 'notable', name: { en: 'Override Host', zh: '覆写点' }, adjacent: [1], stats: [] },
        1053: { id: 1053, x: 2, y: 0, kind: 'notable', name: { en: "Prospero's Blade", zh: '普罗斯佩罗之刃' }, adjacent: [1], stats: ["You can equip up to 2 Prospero's Coins"] },
      },
    });
    const kalandra = parseItemText([
      'Rarity: UNIQUE', "Kalandra's Touch", 'Ring', 'Implicits: 0', 'Reflects your other Ring',
    ].join('\n'), 'kalandra', 'poe2')!;
    const fireRing = item('ring_slot', 'Gold Ring', '{tags:fire}+12% to Fire Resistance');
    const coldRing = item('ring_slot', 'Sapphire Ring', '{tags:cold}+12% to Cold Resistance');
    const fireCoin = parseItemText([
      'Rarity: UNIQUE', 'Coin', "Prospero's Coin", 'Implicits: 0', '{tags:fire}+10% to Fire Resistance',
    ].join('\n'), 'fire_coin', 'poe2')!;

    const build = createEmptyBuild('poe2');
    build.activeWeaponSet = 1;
    build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [1, 2], weaponSet1NodeIds: [] };
    build.items = { [kalandra.id]: kalandra, [fireRing.id]: fireRing, [fireCoin.id]: fireCoin };
    build.equipped = { 'Ring 1': fireRing.id, 'Ring 2': kalandra.id, "Prospero's Coin 1": fireCoin.id };

    expect(countBuildEquippedPoe2AffinityTags(build).fire).toBe(2);
    expect(countBuildEquippedPoe2AffinityTags(build).cold ?? 0).toBe(0);

    // Replace the mirrored ring in-place inside build.items (keeping build.equipped & build.items refs).
    build.items[fireRing.id] = coldRing;
    const afterSwap = countBuildEquippedPoe2AffinityTags(build);
    expect(afterSwap.fire ?? 0).toBe(0);
    expect(afterSwap.cold).toBe(2);

    // Unlock Prospero's Coin semantically via build.tree.nodeOverrides in-place.
    build.tree.nodeOverrides = { 2: { stats: ["You can equip up to 2 Prospero's Coins"] } };
    expect(countBuildEquippedPoe2AffinityTags(build).fire).toBe(1);

    // Clear nodeOverrides and unlock via active weapon-set node 1053 in-place.
    delete build.tree.nodeOverrides;
    expect(countBuildEquippedPoe2AffinityTags(build).fire ?? 0).toBe(0);
    build.tree.weaponSet1NodeIds!.push(1053);
    expect(countBuildEquippedPoe2AffinityTags(build).fire).toBe(1);
  });
});
