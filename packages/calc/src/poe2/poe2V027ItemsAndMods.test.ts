import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag } from '@webpob/core';
import { createEmptyBuild, registerBaseItems, registerGemsData, type CompactBaseItemsPayload } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { evaluatePoe2Guard } from './poe2GuardAndFlasks.js';
import { slamAftershock } from './poe2Sync2535AftershockAndTriggers.js';

const parse = (line: string) => parseModLine(line, 'Item', { game: 'poe2' });

describe('PoE 2 equipment and recovery', () => {
  it('The Vertex removes equipment requirements independently of skill gems', () => {
    const db = new ModDB();
    db.addMods(parse('Equipment has no Attribute Requirements'));
    expect(db.more('GlobalItemAttributeRequirements')).toBe(0);
    expect(db.more('GlobalGemAttributeRequirements')).toBe(1);
    expect(db.flag('NoAttributeRequirements')).toBe(false);
    db.addMods(parse('Skill Gems have no Attribute Requirements'));
    expect(db.more('GlobalGemAttributeRequirements')).toBe(0);

    // End-to-end setupConfigAndCharges verification: The Vertex zeroes all equipment attribute requirements.
    registerBaseItems(
      JSON.parse(
        readFileSync(new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8'),
      ) as CompactBaseItemsPayload,
    );
    const build = createEmptyBuild('poe2');
    build.items.chest = {
      id: 'chest',
      name: 'Abyssal Cuirass',
      baseName: 'Abyssal Cuirass',
      rarity: 'NORMAL',
      slotType: 'Body Armour',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    build.items.vertex = {
      id: 'vertex',
      name: 'The Vertex',
      baseName: 'Tribal Mask',
      rarity: 'UNIQUE',
      slotType: 'Helmet',
      quality: 0,
      implicits: [],
      explicits: ['Equipment has no Attribute Requirements'],
    };
    build.equipped['Body Armour'] = 'chest';
    const baseSetup = runCalcSetup(build);
    expect(baseSetup.db.getEvalContext().stats['StrRequirementsOnBody Armour']).toBeGreaterThan(0);
    build.equipped.Helmet = 'vertex';
    const vertexSetup = runCalcSetup(build);
    expect(vertexSetup.db.getEvalContext().stats.GlobalItemAttributeRequirements).toBe(0);
    expect(vertexSetup.db.getEvalContext().stats.GlobalWeaponAttributeRequirements).toBe(0);
    expect(vertexSetup.db.getEvalContext().stats['StrRequirementsOnBody Armour']).toBe(0);
    expect(vertexSetup.db.more('GlobalGemAttributeRequirements')).toBe(1);
  });

  it('Belly of the Beast replaces gradual recovery and leaves only one Guard grant', () => {
    const build = createEmptyBuild('poe2');
    build.items.f = { id: 'f', rarity: 'NORMAL', name: 'Ultimate Life Flask', baseName: 'Ultimate Life Flask',
      slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] };
    build.equipped['Flask 1'] = 'f';
    build.activeFlaskSlots = { 'Flask 1': true };
    const db = new ModDB();
    const evaluate = () => evaluatePoe2Guard(build, db, 1000, 0);
    expect(evaluate().lifeFlaskRecovery).toEqual({ instant: 0, overTime: 920 });
    db.addMods(parse('Life Recovery from Flasks is instant'));
    expect(evaluate().lifeFlaskRecovery).toEqual({ instant: 920, overTime: 0 });
    db.addMods(parse('Excess Life Recovery added as Guard for 20 seconds'));
    db.addMods(parse('50% increased Flask Duration'));
    expect(evaluate().guardPool).toBe(920);
    build.activeFlaskSlots['Flask 1'] = false;
    expect(evaluate().lifeFlaskRecovery).toEqual({ instant: 0, overTime: 0 });
  });

  it('resolves the levelled Abyssal Pact grant from a staff', () => {
    registerGemsData('poe2', JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8')));
    const build = createEmptyBuild('poe2');
    const grant = 'Grants Skill: Level 11 Abyssal Pact';
    build.items.w = { id: 'w', name: 'Test', baseName: 'Wyrmbone Staff', rarity: 'UNIQUE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [grant] };
    build.equipped['Weapon 1'] = 'w';
    expect(parse(grant)).toMatchObject([{ name: 'GrantedSkill', value: 'Abyssal Pact' }]);
    expect(discoverGrantedSkills(build)).toContainEqual(expect.objectContaining({ skillIdAttr: 'AbyssalPactPlayer', level: 11 }));
  });

  it('suppresses only the local sceptre Spirit contribution', () => {
    expect(parse('Has No Spirit')).toMatchObject([{ name: 'LocalHasNoSpirit', localItem: true }]);
    expect(resolveItemEffectiveStats({ id: 's', name: 'Test', baseName: 'Sceptre', rarity: 'UNIQUE',
      slotType: 'Weapon 1', spiritBase: 100, quality: 0, implicits: ['+20 to Spirit'],
      explicits: ['Has No Spirit', '20% increased Spirit', '+12 to Strength'] }, 'poe2'))
      .toMatchObject({ globalImplicits: [], globalExplicits: ['+12 to Strength'] });
  });
});

describe('PoE 2 modifier scopes', () => {
  it.each([
    ['Has 4 Augment Sockets', { name: 'SocketCount', value: 4, localItem: true }],
    ['100% increased Reservation Efficiency of Totem Skills', { name: 'ReservationEfficiency', value: 100, keywordFlags: KeywordFlag.Totem }],
    ['15% increased Mana Cost Efficiency of Curses', { name: 'ManaCostEfficiency', value: 15, keywordFlags: KeywordFlag.Curse }],
    ['35% increased Cost Efficiency of Skills used by Totems', { name: 'CostEfficiency', value: 35, keywordFlags: KeywordFlag.Totem }],
    ['12% increased Mana Cost Efficiency of Skills used by Totems', { name: 'ManaCostEfficiency', value: 12, keywordFlags: KeywordFlag.Totem }],
    ['Unaffected by Bleeding', { name: 'SelfBleedEffect', type: 'MORE', value: -100 }],
    ['+1 to Trap Limit', { name: 'ActiveTrapLimit', value: 1, keywordFlags: KeywordFlag.Trap }],
    ['50% increased Damage with Shield Skills', { name: 'Damage', tags: [{ type: 'SkillType', skillType: 'ShieldSkill' }] }],
    ['3% increased Damage with Shield Skills per 2% Chance to Block Attack Damage', { name: 'Damage', value: 3,
      tags: [{ type: 'SkillType', skillType: 'ShieldSkill' }, { type: 'PerStat', stat: 'BlockChance', div: 2 }] }],
    ['11% increased Mana Cost Efficiency of Channelling Skills', { name: 'ManaCostEfficiency', value: 11, tags: [{ skillType: 'Channel' }] }],
    ['+1% to Maximum Elemental Resistances while you have a Totem', { name: 'ElementalResistMax', tags: [{ type: 'Condition', var: 'HaveTotem' }] }],
    ['10% Global chance to Blind Enemies on Hit', { name: 'BlindChance', value: 10 }],
    ['Minions revive 40% slower', { name: 'MinionRevivalSpeed', type: 'INC', value: -40 }],
    ['Attacks fire 3 additional Projectiles', { name: 'ProjectileCount', flags: ModFlag.Attack, value: 3 }],
    ['20% reduced Reservation Efficiency of Skills which create Undead Minions',
      { name: 'ReservationEfficiency', value: -20, tags: [{ skillType: 'CreatesUndeadMinion' }] }],
  ] as const)('%s', (line, expected) => expect(parse(line)).toMatchObject([expected]));

  it.each(['', 'maximum '])('calculates gains and losses from %spools', prefix => {
    const db = new ModDB();
    db.setStat('Mana', 500);
    db.setStat('EnergyShield', 1000);
    db.addMods(parse('Lose 2% of ' + prefix + 'Mana on Kill'));
    db.addMods(parse('Recover 4% of ' + prefix + 'Energy Shield on Kill'));
    db.addMods(parse('Lose 1% of ' + prefix + 'Energy Shield on Kill'));
    expect(db.sum('BASE', 'ManaOnKill')).toBe(-10);
    expect(db.sum('BASE', 'EnergyShieldOnKill')).toBe(30);
  });

  it('Earthquake aftershock cap uses SkillLimit independently of cooldown uses', () => {
    const db = new ModDB();
    db.addMods(parse('Skills have +1 to Limit'));
    for (const [name, value] of [['ActiveEarthquakeLimit', 2], ['AdditionalCooldownUses', 9], ['DetonationTime', 2]] as const) {
      db.addMod({ name, value, type: 'BASE', flags: 0, keywordFlags: 0, source: 'Skill' });
    }
    expect(slamAftershock(db, 0, 0, true, 2, 1, 0).cap).toBe(1.5);
  });
});
