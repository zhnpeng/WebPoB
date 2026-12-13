import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EquipmentSlotId, Item } from '@webpob/core';
import {
  baseMatchesEquipmentSlot, createEmptyBuild, getBaseItemStats, instantiateUniqueItem,
  registerBaseItems, registerGemsData, type CompactBaseItemsPayload, type CompactUniquesPayload,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { parseModLine } from '../modParser.js';

const dataRoot = new URL('../../../../apps/web/public/data/', import.meta.url);
const read = (file: string) => JSON.parse(readFileSync(new URL(file, dataRoot), 'utf8'));
const bases = read('poe2-bases.json') as CompactBaseItemsPayload;
const uniques = (read('poe2-uniques.json') as CompactUniquesPayload).uniques;
const shields = uniques.filter(entry => /Tower Shield|Crest Shield|Buckler|Targe|Defender/.test(entry.b));

beforeAll(() => {
  registerBaseItems(bases);
  registerGemsData('poe2', read('poe2-gems.json'));
});

function equipped(item: Item, slot: EquipmentSlotId = 'Weapon 2') {
  const build = createEmptyBuild('poe2');
  build.skills = [];
  build.items = { [item.id]: item };
  build.equipped = { [slot]: item.id };
  return build;
}

function unique(name: string) {
  return instantiateUniqueItem('poe2', uniques.find(entry => entry.en === name)!);
}

describe('PoB2 unique shield innate skills', () => {
  it('ships all 30 upstream shield grants and preserves every explicit variant implicit', () => {
    expect(shields).toHaveLength(30);
    expect(shields.filter(entry => entry.i?.includes('Grants Skill: Raise Shield'))).toHaveLength(18);
    expect(shields.filter(entry => entry.i?.includes('Grants Skill: Parry'))).toHaveLength(12);
    for (const entry of shields) {
      const innate = getBaseItemStats(entry.b, 0, 'poe2')!.implicit!
        .split(/\\n|\r?\n/).find(line => /^Grants Skill: (Raise Shield|Parry)$/.test(line))!;
      expect(innate, entry.en).toBeDefined();
      expect(entry.i, entry.en).toContain(innate);
      expect(instantiateUniqueItem('poe2', entry).implicits.filter(line => line === innate), entry.en).toHaveLength(1);
      for (const variant of entry.variants ?? []) {
        if (variant.i) expect(variant.i, `${entry.en}: ${variant.id}`).toContain(innate);
        expect(instantiateUniqueItem('poe2', entry, 20, variant.id).implicits.filter(line => line === innate)).toHaveLength(1);
      }
    }
  });

  it.each([
    ["Chernobog's Pillar", [['Raise Shield', 20]]],
    ["Calgyra's Arc", [['Parry', 20]]],
    ['Svalinn', [['Raise Shield', 20], ['Cast on Block', 10]]],
  ] as const)('%s grants each innate skill exactly once through PoB XML', (name, expected) => {
    const item = unique(name);
    const build = equipped(item);
    if (name === 'Svalinn') expect(item.implicits).toEqual(['Grants Skill: Raise Shield', 'Grants Skill: Level 10 Cast on Block']);
    for (const candidate of [build, xmlToBuild(buildToPobXml(build))]) {
      const grants = discoverGrantedSkills(candidate);
      expect(grants.map(grant => [grant.skillNameRaw, grant.level])).toEqual(expected);
      expect(grants.every(grant => grant.gem?.name.en === grant.skillNameRaw)).toBe(true);
    }
  });

  it('inherits omitted shield/weapon grants without duplicating a custom skill level', () => {
    const entry = uniques.find(entry => entry.en === "Chernobog's Pillar")!;
    expect(instantiateUniqueItem('poe2', { ...entry, i: [] }).implicits).toEqual(['Grants Skill: Raise Shield']);
    expect(instantiateUniqueItem('poe2', {
      ...entry, i: ['Grants Skill: Level 15 Raise Shield'],
    }).implicits).toEqual(['Grants Skill: Level 15 Raise Shield']);
    expect(instantiateUniqueItem('poe2', {
      ...entry, b: 'Conduit Trap', s: 'Weapon 1', i: ['Grants Skill: Level 15 Conduit'],
    }).implicits).toEqual(['Grants Skill: Level 15 Conduit', 'Grants Skill: Shrapnel Trap']);
    expect(instantiateUniqueItem('poe1', { ...entry, i: [] }).implicits).toEqual([]);
  });

  it('retains Wailing Wall item text but suppresses the unusable skill before and after XML export', () => {
    const build = equipped(unique('The Wailing Wall'));
    expect(parseModLine('Cannot use Shield Skills', 'item', { game: 'poe2' }))
      .toEqual([expect.objectContaining({ name: 'CannotUseShieldSkills', type: 'FLAG', value: true })]);
    expect(parseModLine('Cannot use Shield Skills', 'item', { game: 'poe1' })).toEqual([]);
    for (const candidate of [build, xmlToBuild(buildToPobXml(build))]) {
      const item = candidate.items[candidate.equipped['Weapon 2']!]!;
      expect(item.implicits).toContain('Grants Skill: Raise Shield');
      expect(item.explicits).toContain('Cannot use Shield Skills');
      expect(discoverGrantedSkills(candidate)).toEqual([]);
    }
  });

  it('suppresses all shield skill types and Parry while leaving other grants usable', () => {
    const item = unique('The Wailing Wall');
    item.explicits.push(...['Parry', 'Shield Charge', 'Resonating Shield', 'Magma Barrier', 'Shield Wall', 'Fireball']
      .map(name => `Grants Skill: ${name}`));
    expect(discoverGrantedSkills(equipped(item)).map(grant => grant.skillNameRaw)).toEqual(['Fireball']);
    item.implicits.push('Cannot use Shield Skills');
    item.explicits = ['Grants Skill: Parry'];
    expect(discoverGrantedSkills(equipped(item))).toEqual([]);
  });

  it('applies disabling mods only in their weapon set and selected item variant', () => {
    const build = equipped(unique("Calgyra's Arc"));
    const wall = unique('The Wailing Wall');
    build.items[wall.id] = wall;
    build.equipped['Weapon 2 Swap'] = wall.id;
    expect(discoverGrantedSkills(build).map(grant => grant.skillNameRaw)).toEqual(['Parry']);
    expect(discoverGrantedSkills(build, { includeInactive: true }).map(grant => grant.skillNameRaw)).toEqual(['Parry']);
    build.activeWeaponSet = 2;
    expect(discoverGrantedSkills(build)).toEqual([]);
    wall.selectedVariant = 1;
    wall.explicits = ['{variant:2}Cannot use Shield Skills'];
    expect(discoverGrantedSkills(build).map(grant => grant.skillNameRaw)).toEqual(['Raise Shield']);
    wall.selectedVariant = 2;
    expect(discoverGrantedSkills(build)).toEqual([]);
    // A disabling modifier on another active slot blocks grants from every source in that set.
    build.activeWeaponSet = 1;
    wall.slotType = 'Helmet';
    delete build.equipped['Weapon 2 Swap'];
    build.equipped.Helmet = wall.id;
    expect(discoverGrantedSkills(build)).toEqual([]);
  });
});

describe('PoB2 two-handed ranged trap bases', () => {
  it('ships all 22 traps with upstream ranged two-handed tags', () => {
    const traps = Object.entries(bases.bases).filter(([, base]) => base.t === 'Trap');
    expect(traps).toHaveLength(22);
    for (const [name, base] of traps) {
      expect(base.w?.[5], name).toBe(1);
      expect(base.g, name).toEqual(['ranged', 'trap', 'two_hand_weapon', 'twohand', 'weapon']);
      expect(base.i?.split(/\\n|\r?\n/), name).toContain('Grants Skill: Shrapnel Trap');
    }
  });

  it.each([
    ['Basket Trap', ['Shrapnel Trap']],
    ['Conduit Trap', ['Shrapnel Trap', 'Conduit']],
    ['Urn Trap', ['Shrapnel Trap', 'Release Toxins']],
  ] as const)('%s equips only in main hand and retains its innate skills through PoB XML', (baseName, expected) => {
    const base = getBaseItemStats(baseName, 0, 'poe2')!;
    expect(base.weapon?.twoHanded).toBe(true);
    expect(baseMatchesEquipmentSlot('Weapon 1', base, 'poe2', baseName)).toBe(true);
    expect(baseMatchesEquipmentSlot('Weapon 2', base, 'poe2', baseName)).toBe(false);
    const item: Item = {
      id: 'trap', name: baseName, baseName, rarity: 'RARE', slotType: 'Weapon 1', quality: 0,
      implicits: base.implicit!.split(/\\n|\r?\n/), explicits: [], weaponStats: base.weapon,
    };
    const build = equipped(item, 'Weapon 1');
    for (const candidate of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(discoverGrantedSkills(candidate).map(grant => grant.skillNameRaw)).toEqual(expected);
    }
  });
});
