import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Mod } from '@webpob/core';
import { ModDB } from './modDb.js';
import { applyPoe2SelfChillSlowPotency } from './calcDefence.js';
import { parseModLines } from './modParser.js';
import { splitModDBIntoActorBuses } from './actorBusRuntime.js';
import { applyPoe1VersatileCombatantCaps } from './reservationAndPoolKeystones.js';
import {
  equipmentSlot, equipmentSpirit, fireOnly, fromMechanic, hasRawSourceMod, hasSourceMod,
  itemOrigin, passiveLineKey, sourceIds, treeOwnsStat,
} from './modProvenance.js';

const base = (name: string, value: number, sourceId?: string): Mod => ({
  name, type: 'BASE', value, source: 'Translated', flags: 0, keywordFlags: 0, sourceId,
});

describe('modifier provenance', () => {
  it('distinguishes raw ownership from active grants and rejects a different ID with the same label', () => {
    const sourceId = sourceIds.tree('poe1', '3_30', 47, 1, 'Impact');
    expect(sourceId).not.toBe(sourceIds.tree('poe1', '3_30', 47, 2, 'Impact'));
    const db = new ModDB();
    db.addMod({ ...base('Damage', 20, 'other'), source: 'Tree: Impact' });
    expect(hasRawSourceMod(db, 'Damage', 'Impact')).toBe(false);
    db.addMod({ ...base('Damage', 10, sourceId), tags: [{ type: 'Condition', var: 'Near' }] });
    expect(hasRawSourceMod(db, 'Damage', 'Impact', 'BASE', 10)).toBe(true);
    expect(hasSourceMod(db, 'Damage', 'Impact')).toBe(false);
    db.setCondition('Near', true);
    expect(hasSourceMod(db, 'Damage', 'Impact')).toBe(true);
    expect(fromMechanic({ source: 'Tree: Impact' }, 'Impact')).toBe(true);
    expect(fromMechanic({ source: 'Tree: Impactful' }, 'Impact')).toBe(false);
  });

  it('preserves the physical slot, line and target through scaling, child scopes and actor routing', () => {
    const db = new ModDB();
    const origin = itemOrigin('poe2', 'Weapon 2 Swap', 'Shield');
    const line = { ...base('FireResist', -15), ...origin, type: 'OVERRIDE' as const, sourceLine: 3, target: 'enemy' as const };
    db.addMod(line);
    const { enemyDb } = splitModDBIntoActorBuses(db.createChild().clone(), { game: 'poe2' });
    expect(enemyDb.override('FireResist')).toBe(-15);
    expect(enemyDb.calcStat('FireResist').sources[0]).toMatchObject({ ...origin, sourceLine: 3 });
    expect(equipmentSlot(line)).toBe('Weapon 2 Swap');
    expect(itemOrigin('poe2', 'Weapon 2 Set 3', 'Shield').sourceWeaponSet).toBe(3);
    expect(equipmentSlot({ source: 'Item (Weapon 2 Swap): Shield' })).not.toBe('Weapon 2');
    expect(equipmentSpirit({ source: 'Item (Body Armour Jewel Socket 1): Jewel' })).toBe(false);
    expect(equipmentSpirit({ ...base('Spirit', 10), ...itemOrigin('poe2', 'Helmet', 'Helmet') })).toBe(true);
  });

  it('retains the parent line for each family of item modifiers', () => {
    const mods = parseModLines(['+10% to all Elemental Resistances', '+10% to Fire Resistance'],
      'Item (Gloves): Test', { game: 'poe1' });
    expect(mods.map(mod => mod.sourceLine)).toEqual([0, 0, 0, 1]);
    const db = new ModDB();
    db.addMods(mods);
    expect(fireOnly(db, 'Resist')).toBe(10);
  });

  it('pairs identical resistances only across siblings of one line and counts repeated rolls', () => {
    const db = new ModDB();
    for (const [name, line] of [['FireResist', 0], ['FireResist', 0], ['ColdResist', 0], ['LightningResist', 0],
      ['FireResist', 1], ['ColdResist', 2], ['LightningResist', 2]] as const) {
      db.addMod({ ...base(name, 5, 'item:1'), sourceLine: line });
    }
    db.addMod(base('FireResist', -60, sourceIds.campaign));
    db.addMod(base('FireResist', 75, sourceIds.base));
    expect(fireOnly(db, 'Resist')).toBe(10);
    db.addMod({ ...base('FireResist', 2, 'other'), source: 'Base' });
    expect(fireOnly(db, 'Resist')).toBe(12);
  });

  it('adjusts only negative Chill and is idempotent under relabeling', () => {
    const db = new ModDB();
    for (const value of [-20, 10]) db.addMod({ ...base('ActionSpeed', value, sourceIds.chill), type: 'INC' });
    db.addMod({ ...base('ActionSpeed', -50, 'other'), type: 'INC', source: 'Chill' });
    db.addMod({ ...base('SlowPotencyOnSelf', -50), type: 'INC' });
    applyPoe2SelfChillSlowPotency(db);
    applyPoe2SelfChillSlowPotency(db);
    expect(db.sum('INC', 'ActionSpeed')).toBe(-50);
  });

  it.each([['3_24', -25, '3_30', -10], ['3_30', -10, '3_24', -25]] as const)(
    'never mutates shared Versatile Combatant records when switching from %s', (version, original, next, expected) => {
      const parent = new ModDB();
      applyPoe1VersatileCombatantCaps(parent, version);
      for (const db of [parent.createChild(), parent.clone()]) {
        applyPoe1VersatileCombatantCaps(db, next);
        applyPoe1VersatileCombatantCaps(db, next);
        for (const name of ['BlockChanceMax', 'SpellBlockChanceMax']) {
          expect(db.sum('BASE', name)).toBe(expected);
          expect(parent.sum('BASE', name)).toBe(original);
        }
      }
      const compiled = new ModDB();
      compiled.addMod(base('BlockChanceMax', original, sourceIds.tree('poe1', version, 50679, undefined, 'Versatile Combatant')));
      applyPoe1VersatileCombatantCaps(compiled, version);
      expect(compiled.sum('BASE', 'BlockChanceMax')).toBe(original);
    });
});

describe('passive scope and ownership', () => {
  it('checks Normal rarity on the active body slot, including removal and disabled slots', () => {
    const db = new ModDB();
    const lines = ['20% increased Strength', '15% increased maximum Life', 'regenerate 3% of maximum Life per second',
      '+75% to Fire Resistance', '30% increased Spirit'].map(text => 'Body Armour grants ' + text);
    const mods = parseModLines(lines, 'Tree: Smith', { game: 'poe2' });
    expect(mods).toHaveLength(5);
    db.addMods(mods);
    for (const rarity of [undefined, 'MAGIC', 'RARE', 'UNIQUE', 'NORMAL', undefined]) {
      db.setEvalContext({ ...db.getEvalContext(), items: rarity ? { 'Body Armour': { rarity } } : {} });
      expect(mods.map(mod => db.sum(mod.type === 'BASE' ? 'BASE' : 'INC', mod.name))).toEqual(rarity === 'NORMAL' ? [20, 15, 3, 75, 30] : [0, 0, 0, 0, 0]);
    }
  });

  it('requires Blind, Staff, an attack and an existing bleed independently', () => {
    const db = new ModDB();
    db.addMods(parseModLines(['50% increased Critical Strike Chance against Blinded Enemies',
      '40% increased Critical Strike Chance while wielding a Staff', '+30% to Critical Strike Multiplier while wielding a Staff',
      'Damage with Weapons Penetrates 5% Elemental Resistances', 'Bleeding you inflict is Aggravated'], 'Tree', { game: 'poe1' }));
    expect(db.sum('INC', 'CritChance')).toBe(0);
    expect(db.sum('BASE', 'CritMultiplier')).toBe(0);
    db.setCondition('EnemyBlinded', true);
    expect(db.sum('INC', 'CritChance')).toBe(50);
    db.setCondition('UsingStaff', true);
    expect(db.sum('INC', 'CritChance')).toBe(90);
    expect(db.sum('BASE', 'CritMultiplier')).toBe(30);
    expect(db.sum('BASE', 'FirePenetration', ModFlag.Spell)).toBe(0);
    expect(db.sum('BASE', 'FirePenetration', ModFlag.Attack)).toBe(5);
    expect(db.flag('AggravatedBleed')).toBe(false);
    db.setCondition('EnemyBleeding', true);
    expect(db.flag('AggravatedBleed')).toBe(true);
    expect(db.sum('BASE', 'BleedChance')).toBe(0);
  });

  it('caps minion presence independently of allies and gates ballista bonuses by skill type', () => {
    const db = new ModDB();
    db.addMods(parseModLines(['5% increased Life and Mana Regeneration Rate for each Minion in your Presence, up to a maximum of 40%',
      '30% increased Ballista Critical Damage Bonus'], 'Tree', { game: 'poe2' }));
    db.setCondition('AllyInPresence', true);
    for (const count of [0, 1, 8, 9]) {
      db.setMultiplier('MinionPresenceCount', count);
      for (const name of ['LifeRegen', 'ManaRegen']) expect(db.sum('INC', name)).toBe(Math.min(40, count * 5));
    }
    expect(db.sum('INC', 'CritDamageBonusInc', 0, KeywordFlag.Totem)).toBe(0);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { TotemsAreBallistae: true } });
    expect(db.sum('INC', 'CritDamageBonusInc', 0, KeywordFlag.Totem)).toBe(30);
  });
});

it('matches raw tree semantics without claiming another actor, version, variant or same-name item', () => {
  const db = new ModDB();
  const id = sourceIds.tree('poe2', '1_0', 18348, 4, 'Altered Flesh');
  const line: Mod = { ...base('ColdDamageTakenAsFire', 20, id), sourceNodeId: 18348,
    tags: [{ type: 'Condition', var: 'Near' }] };
  db.addMods([
    { ...line, sourceId: sourceIds.item('poe2', 'Amulet', 'Altered Flesh') },
    { ...line, sourceId: sourceIds.tree('poe2', '0_5', 18348, 4, 'Altered Flesh') },
    { ...line, sourceId: sourceIds.tree('poe2', '1_0', 18348, 5, 'Altered Flesh') },
    { ...line, target: 'enemy' }, { ...line, actor: 'minion' }, { ...line, sourceNodeId: 2 },
  ]);
  const owns = () => treeOwnsStat(db, 'ColdTakenAsFire', id, 18348, 'BASE');
  expect(owns()).toBe(false);
  db.addMod(line);
  expect(owns()).toBe(true);
  expect(db.sum('BASE', line.name)).toBe(0);
  db.setCondition('Near', true);
  expect(owns()).toBe(true);
  expect(db.sum('BASE', line.name)).toBeGreaterThan(0);
  expect(passiveLineKey(line)).toBe(passiveLineKey({ ...line, name: 'ColdTakenAsFire',
    tags: [{ var: 'Near', type: 'Condition' }] }));
  expect(passiveLineKey(line)).not.toBe(passiveLineKey({ ...line, tags: [] }));
});
