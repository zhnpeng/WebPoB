import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, EquipmentSlotId, Item, SkillGroup, WeaponSetId } from '@webpob/core';
import {
  createEmptyBuild, getBaseItemStats, getGemById, instantiateUniqueItem,
  registerBaseItems, registerGemsData,
  type CompactBaseItemsPayload, type CompactGemsPayload, type CompactUniquesPayload,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { evaluateSpiritReservations, meetsPoe2SkillWeaponRequirement, spiritSkillAvailability } from './spiritReservation.js';

const root = new URL('../../../../apps/web/public/data/', import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(new URL(name, root), 'utf8'));
const bases = read('poe2-bases.json') as CompactBaseItemsPayload;
const uniques = read('poe2-uniques.json') as CompactUniquesPayload;

beforeAll(() => {
  registerBaseItems(bases);
  registerGemsData('poe2', read('poe2-gems.json') as CompactGemsPayload);
});

function item(id: string, baseName: string, slotType: EquipmentSlotId): Item {
  return {
    id, name: baseName, baseName, rarity: 'RARE', slotType, quality: 0, implicits: [], explicits: [],
    weaponStats: getBaseItemStats(baseName, 0, 'poe2')?.weapon,
  };
}

function build(): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.tree.treeVersion = '1.0';
  b.config.customMods = '+200 to Spirit\n+1500 to maximum Mana';
  b.skills[0]!.gems[0]!.level = 20;
  // A bow satisfies both Herald of Ice and Projected Mirage requirements.
  const bow = item('test_bow', 'Shortbow', 'Weapon 1');
  b.items[bow.id] = bow;
  b.equipped['Weapon 1'] = bow.id;
  return b;
}

function equipAmulet(b: Build, baseName: string, skill: string): Item {
  const amulet = item('item_craft_breach', baseName, 'Amulet');
  const lines = bases.bases[baseName]!.i!.split(/\\n|\n/);
  const selected = lines.find(line => line.endsWith(` ${skill}`))!;
  expect(selected, `${baseName}: ${skill}`).toBeDefined();
  amulet.variant = Number(selected.match(/\{variant:(\d+)\}/)![1]);
  amulet.selectedVariant = amulet.variant;
  amulet.implicits = [
    ...lines.filter(line => !line.startsWith('{variant:')),
    selected.replace(/\{variant:\d+\}/, '').replace('(1-20)', '20'),
  ];
  b.items[amulet.id] = amulet;
  b.equipped.Amulet = amulet.id;
  return amulet;
}

function linkGrant(b: Build): SkillGroup {
  const grant = discoverGrantedSkills(b).find(candidate => candidate.slot === 'Amulet')!;
  expect(grant?.gem).toBeDefined();
  expect(grant.sourceTag).toBe(`Item:Amulet:${b.items[b.equipped.Amulet!]!.name}`);
  const group: SkillGroup = {
    id: 'breach_grant', label: grant.skillNameRaw, slot: grant.slot, source: grant.sourceTag,
    enabled: true, weaponSets: grant.weaponSets,
    gems: [{
      instanceId: 'breach_gem', gemId: grant.gem!.id, nameSpec: grant.skillNameRaw,
      enabled: true, fromItem: true, level: grant.level, quality: 0,
    }],
  };
  b.skills = [...b.skills.filter(group => group.id !== 'breach_grant'), group];
  return group;
}

const examples = [
  ['Lament Amulet', 'Herald of Ice'], ['Absent Amulet', 'Archmage'],
  ['Portent Amulet', 'Projected Mirage'], ['Absent Amulet', 'Trinity'],
] as const;

function expectFreeActive(b: Build, group: SkillGroup): void {
  const gem = group.gems[0]!;
  const def = getGemById('poe2', gem.gemId)!;
  expect(spiritSkillAvailability(b, group, gem, def)).toBeUndefined();
  expect(meetsPoe2SkillWeaponRequirement(b, group, gem, def, b.activeWeaponSet)).toBe(true);
  const reservation = calculateBuild(b).defence.spiritReservations!.find(entry => entry.groupId === group.id)!;
  expect(reservation).toMatchObject({ activeInWeaponSet: true, baseFlat: 0, reserved: 0, inactiveReason: 'no_reservation' });
}

describe('PoE 2 Breach amulet item grants', () => {
  it.each(examples)('%s discovers and activates free %s through its slot source', (baseName, skill) => {
    const b = build();
    equipAmulet(b, baseName, skill);
    const group = linkGrant(b);
    expect(group.gems[0]!.level).toBe(20);
    expectFreeActive(b, group);
    expect(discoverGrantedSkills(b).find(grant => grant.slot === 'Amulet')?.alreadyLinkedGroupId).toBe(group.id);
    // Imported groups can carry only the source tag without fromItem metadata.
    delete group.gems[0]!.fromItem;
    expectFreeActive(b, group);
  });

  it('recalculates damage and reservation when changing the selected Spirit skill', () => {
    const b = build();
    const baseline = calculateBuild(b).offence.totalDps;
    equipAmulet(b, 'Absent Amulet', 'Archmage');
    const archmage = linkGrant(b);
    expectFreeActive(b, archmage);
    const boosted = calculateBuild(b).offence.totalDps;
    expect(boosted).toBeGreaterThan(baseline);

    equipAmulet(b, 'Lament Amulet', 'Herald of Ice');
    const herald = linkGrant(b);
    expectFreeActive(b, herald);
    const switched = calculateBuild(b);
    expect(switched.defence.spiritReserved).toBe(0);
    expect(switched.defence.spiritReservations!.map(entry => entry.gemId)).toEqual([herald.gems[0]!.gemId]);
    expect(switched.offence.totalDps).toBeCloseTo(baseline, 6);

    equipAmulet(b, 'Absent Amulet', 'Archmage');
    linkGrant(b);
    expect(calculateBuild(b).offence.totalDps).toBeCloseTo(boosted, 6);
  });

  it('honors explicit paid and free reservation overrides on item grants', () => {
    const b = build();
    equipAmulet(b, 'Absent Amulet', 'Archmage');
    const group = linkGrant(b);
    group.gems[0]!.noReservation = false;
    let result = evaluateSpiritReservations(b, new ModDB(), 200);
    expect(result.entries[0]).toMatchObject({ baseFlat: 100, reserved: 100, activeInWeaponSet: true });
    group.gems[0]!.noReservation = true;
    result = evaluateSpiritReservations(b, new ModDB(), 200);
    expect(result.entries[0]).toMatchObject({ baseFlat: 0, reserved: 0, activeInWeaponSet: true });
    group.gems[0]!.noReservation = false;
    group.gems[0]!.spiritReservationOverride = 0;
    expect(evaluateSpiritReservations(b, new ModDB(), 200).entries[0])
      .toMatchObject({ baseFlat: 0, reserved: 0, activeInWeaponSet: true });
  });

  it('retains support Spirit costs when the amulet grants the base skill for free', () => {
    const b = build();
    equipAmulet(b, 'Lament Amulet', 'Herald of Ice');
    const group = linkGrant(b);
    group.gems.push({ instanceId: 'clarity', gemId: 'poe2_claritysupport', enabled: true, level: 1, quality: 0 });
    const result = evaluateSpiritReservations(b, new ModDB(), 200);
    expect(result.entries[0]).toMatchObject({ baseFlat: 10, reserved: 10, activeInWeaponSet: true });
    expect(result.total).toBe(10);
  });

  it('rejects missing, unequipped, wrong item IDs and incompatible weapons', () => {
    const b = build();
    equipAmulet(b, 'Lament Amulet', 'Herald of Ice');
    const group = linkGrant(b);
    const gem = group.gems[0]!;
    const def = getGemById('poe2', gem.gemId)!;
    group.source = 'Item:999:Unrelated item';
    expect(meetsPoe2SkillWeaponRequirement(b, group, gem, def, 1)).toBe(false);
    group.source = 'Item:Amulet:Lament Amulet';
    delete b.equipped.Amulet;
    expect(spiritSkillAvailability(b, group, gem, def)).toBe('weapon_requirement');
    b.equipped.Amulet = 'missing_item';
    expect(meetsPoe2SkillWeaponRequirement(b, group, gem, def, 1)).toBe(false);
    b.equipped.Amulet = 'item_craft_breach';
    delete b.equipped['Weapon 1'];
    expect(spiritSkillAvailability(b, group, gem, def)).toBe('weapon_requirement');
  });

  it.each(['1', 'item_1'])('keeps numeric PoB source matching for equipped item ID %s', id => {
    const b = build();
    const amulet = equipAmulet(b, 'Absent Amulet', 'Archmage');
    delete b.items[amulet.id];
    amulet.id = id;
    b.items[id] = amulet;
    b.equipped.Amulet = id;
    const group = linkGrant(b);
    group.source = 'Item:1:Absent Amulet';
    expectFreeActive(b, group);
  });

  it.each([1, 2, 3] as WeaponSetId[])('rejects item grants from inactive weapon slots in set %s', activeSet => {
    const b = build();
    const gem = { instanceId: 'buff', gemId: 'poe2_archmage', enabled: true, fromItem: true, level: 20, quality: 0 };
    const def = getGemById('poe2', gem.gemId)!;
    const slots = ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'] as const;
    b.activeWeaponSet = activeSet;
    b.skills[0]!.weaponSets = [activeSet];
    for (const [index, slot] of slots.entries()) {
      const weapon = item(`weapon_${index + 1}`, 'Shortbow', slot);
      b.items[weapon.id] = weapon;
      b.equipped[slot] = weapon.id;
      const group: SkillGroup = { id: slot, enabled: true, label: slot, slot, source: `Item:${slot}:Shortbow`, gems: [gem] };
      expect(meetsPoe2SkillWeaponRequirement(b, group, gem, def, activeSet)).toBe(index + 1 === activeSet);
      expect(spiritSkillAvailability(b, group, gem, def)).toBe(index + 1 === activeSet ? undefined : 'inactive_weapon_set');
      group.source = `Item:${index + 1}:Shortbow`;
      expect(meetsPoe2SkillWeaponRequirement(b, group, gem, def, activeSet)).toBe(index + 1 === activeSet);
    }
  });
});

describe('PoB2 XML preserves Rite variants and free Breach amulet skills', () => {
  it.each(examples)('round-trips %s with %s and the selected Bear spirit', (baseName, skill) => {
    const b = build();
    equipAmulet(b, baseName, skill);
    linkGrant(b);
    const rite = instantiateUniqueItem('poe2', uniques.uniques.find(entry => entry.en === 'Rite of Passage')!, 0, 'bear');
    b.items[rite.id] = rite;
    b.equipped['Charm 1'] = rite.id;
    const xml = buildToPobXml(b);
    expect(xml).toMatch(/<Item id="\d+" variant="4">/);
    const imported = xmlToBuild(xml);
    const importedRite = imported.items[imported.equipped['Charm 1']!]!;
    expect(importedRite).toMatchObject({ slotType: 'Charm 1', variant: 4 });
    expect(importedRite.explicits).toEqual(['Possessed by Spirit Of The Bear for 15 seconds on use']);
    const amulet = imported.items[imported.equipped.Amulet!]!;
    expect(amulet.baseName).toBe(baseName);
    expect(amulet.implicits).toContain(`Grants Skill: Level 20 ${skill}`);
    expect(amulet.variant).toBe(b.items[b.equipped.Amulet!]!.variant);
    const group = imported.skills.find(group => group.source?.startsWith('Item:'))!;
    expect(group).toBeDefined();
    expectFreeActive(imported, group);
    expect(calculateBuild(imported).offence.totalDps).toBeCloseTo(calculateBuild(b).offence.totalDps, 6);
  });
});
