import { describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { ModFlag, type GameId, type Item } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { countAffinityTags } from './poe2Sync2854Affinity.js';

function setup(itemsBySlot: Record<string, Item>, game: GameId = 'poe2') {
  const build = createEmptyBuild(game);
  build.items = Object.fromEntries(Object.values(itemsBySlot).map(item => [item.id, item]));
  build.equipped = Object.fromEntries(Object.entries(itemsBySlot).map(([slot, item]) => [slot, item.id]));
  return runCalcSetup(build).db;
}

const parse = (id: string, ...lines: string[]) => parseItemText(lines.join('\n'), id, 'poe2')!;
const touch = parse('touch', 'Rarity: Unique', "Kalandra's Touch", 'Ring', 'Reflects opposite Ring', 'Mirrored');
const speedRing = parse('speed', 'Rarity: Rare', 'Speed Ring', 'Iron Ring',
  '{tags:speed}10% increased Cast Speed', '{tags:cold}+20% to Cold Resistance', 'Corrupted');

// Upstream CalcSetup.lua and TestItemParse_spec.lua at 1c42e596.
describe('PoE 2 #3104 equipment multipliers', () => {
  it.each(['Ring 1', 'Ring 2'] as const)('reflects the other ring from %s', slot => {
    const otherSlot = slot === 'Ring 1' ? 'Ring 2' : 'Ring 1';
    const db = setup({ [slot]: touch, [otherSlot]: speedRing });
    const { multipliers, conditions } = db.getEvalContext();
    expect(multipliers).toMatchObject({
      AffinityItemspeed: 2, AffinityItemcold: 2, ColdResistModItem: 2, EquippedItemWithColdResist: 2,
      CorruptedItem: 2, NonCorruptedItem: 0, UniqueItem: 1, RareItem: 1,
    });
    expect(conditions).toMatchObject({ [`UniqueItemIn${slot}`]: true, [`RareItemIn${otherSlot}`]: true });
    expect(conditions[`RareItemIn${slot}`]).toBeUndefined();
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(20);
    const speedMods = db.entriesByPrefix('Speed').find(([name]) => name === 'Speed')?.[1] ?? [];
    const castSpeedSources = speedMods.filter(mod => mod.type === 'INC' && mod.flags === ModFlag.Spell)
      .map(mod => [mod.source, mod.value]);
    expect(castSpeedSources).toHaveLength(2);
    expect(castSpeedSources).toEqual(expect.arrayContaining([
      [`Item (${otherSlot}): Speed Ring`, 10],
      [`Item (${slot}): Kalandra's Touch → Speed Ring`, 10],
    ]));
  });

  it.each([1, 2])('counts %i mirrors without an eligible opposite ring as uncorrupted items', count => {
    const itemsBySlot: Record<string, Item> = { 'Ring 1': touch };
    if (count === 2) itemsBySlot['Ring 2'] = { ...touch, id: 'touch-2' };
    const db = setup(itemsBySlot);
    const { multipliers } = db.getEvalContext();
    expect(multipliers.AffinityItemspeed ?? 0).toBe(0);
    expect(multipliers).toMatchObject({ NonCorruptedItem: count, CorruptedItem: 0, ColdResistModItem: 0 });
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(0);
  });

  it('uses the active variants of the reflected ring for all resistance counters', () => {
    const varied = {
      ...speedRing, selectedVariant: 1, variantAlts: [3],
      explicits: [
        '{variant:1}+12% to Fire and Lightning Resistances',
        '{variant:2}+15% to Cold Resistance',
        '{variant:3}+19% to Chaos Resistance',
        '+4% to maximum Cold Resistance',
      ],
      modLines: undefined,
    };
    const { multipliers } = setup({ 'Ring 1': varied, 'Ring 2': touch }).getEvalContext();
    for (const [element, count] of [['Fire', 2], ['Cold', 0], ['Lightning', 2], ['Chaos', 2]] as const) {
      expect(multipliers[`EquippedItemWith${element}Resist`]).toBe(count);
      expect(multipliers[`${element}ResistModItem`]).toBe(count);
    }
  });

  it('includes corruption enchants and excludes runes, buffs, requirements and bonded mods', () => {
    const enchant = '{enchant}{tags:defences,energy_shield}20% increased maximum Energy Shield';
    const belt = parse('belt', 'Rarity: Rare', 'Enchanted Belt', 'Rawhide Belt', 'Implicits: 2', enchant,
      '{enchant}{rune}{tags:fire}+20% to Fire Resistance', 'Corrupted');
    const flat: Item = {
      ...belt, selectedVariant: 1, modLines: undefined, implicits: [
        enchant, '{enchant}{rune}{tags:fire}+20% to Fire Resistance',
        '{buff}{tags:buff_tag}10% increased Attack Speed',
        '{classRequirement}{tags:class_tag}10% increased Attack Speed',
        '{bonded}{tags:bonded_tag}10% increased Attack Speed',
        '{tags:bonded_prefix}Bonded: 10% increased Attack Speed',
        '{variant:2}{enchant}{tags:inactive}+12% to Chaos Resistance',
      ],
    };
    const structured: Item = {
      ...belt, implicits: [], explicits: [], modLines: [
        { line: '20% increased maximum Energy Shield', bucket: 'enchant', modTags: ['defences', 'energy_shield'] },
        { line: '+20% to Fire Resistance', bucket: 'rune', modTags: ['fire'] },
        { line: '10% increased Attack Speed', bucket: 'buff', modTags: ['buff_tag'] },
        { line: '10% increased Attack Speed', bucket: 'classRequirement', modTags: ['class_tag'] },
        { line: '10% increased Attack Speed', bucket: 'implicit', bonded: true, modTags: ['bonded_tag'] },
      ],
    };
    for (const item of [belt, flat, structured]) {
      expect(countAffinityTags([item])).toEqual(new Map([['defences', 1], ['energy_shield', 1]]));
      expect(setup({ Belt: item }).getEvalContext().multipliers).toMatchObject({
        AffinityItemdefences: 1, AffinityItemenergy_shield: 1, FireResistModItem: 0, ChaosResistModItem: 0,
      });
    }
  });

  it('counts all four Transcendent Limb slots and applies each modifier once', () => {
    const db = setup({
      'Arm 1': parse('caster', 'Rarity: Normal', 'Caster Arm', 'Implicits: 2',
        '{tags:caster_speed,caster,speed}10% increased Cast Speed', '{tags:cold}+20% to Cold Resistance', 'Corrupted'),
      'Arm 2': parse('curse', 'Rarity: Normal', 'Decrepifying Arm', 'Implicits: 1',
        '{tags:caster,curse}15% increased Curse Magnitudes'),
      'Leg 1': parse('sprint', 'Rarity: Normal', 'Sprinters Leg', 'Implicits: 1',
        '{tags:speed}8% increased Movement Speed while Sprinting'),
      'Leg 2': parse('evasive', 'Rarity: Normal', 'Evasive Leg', 'Implicits: 1',
        '{tags:defences,evasion}25% increased Evasion Rating'),
    });
    expect(db.getEvalContext().multipliers).toMatchObject({
      AffinityItemcaster_speed: 1, AffinityItemcaster: 2, AffinityItemspeed: 2, AffinityItemcurse: 1,
      AffinityItemdefences: 1, AffinityItemevasion: 1, EquippedItemWithColdResist: 1, ColdResistModItem: 1,
      CorruptedItem: 1, NonCorruptedItem: 3, NormalItem: 4,
    });
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(10);
    expect(db.sum('INC', 'CurseEffect')).toBe(15);
  });

  it('counts legacy PoE 2 limb slots and keeps PoE 1 outside PoE 2 affinity setup', () => {
    const items = {
      Arm: parse('arm', 'Rarity: Normal', 'Caster Arm', 'Implicits: 1', '{tags:speed}10% increased Cast Speed'),
      Leg: parse('leg', 'Rarity: Normal', 'Sprinters Leg', 'Implicits: 1', '{tags:speed}8% increased Movement Speed while Sprinting'),
    };
    const poe2 = setup(items);
    expect(poe2.getEvalContext().multipliers).toMatchObject({ AffinityItemspeed: 2, NormalItem: 2, NonCorruptedItem: 2 });
    expect(poe2.sum('INC', 'Speed', ModFlag.Spell)).toBe(10);
    expect(setup(items, 'poe1').getEvalContext().multipliers.AffinityItemspeed).toBeUndefined();
  });
});
