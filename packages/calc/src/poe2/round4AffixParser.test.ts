import { expect, it } from 'vitest';
import { KeywordFlag, ModFlag } from '@webpob/core';
import { cleanModLine } from '../equipmentAndFlasks.js';
import { parseModLine } from '../modParser.js';

const source = 'Item (Helmet): Fixture';
const parse = (text: string) => parseModLine(cleanModLine(text, 'poe2'), source, { game: 'poe2' });

it.each([
  ['25% increased Melee Critical Strike Chance', '25% increased Melee Critical Hit Chance', ModFlag.Attack | ModFlag.Melee],
  ['25% increased Spell Critical Strike Chance', '25% increased Critical Hit Chance for Spells', ModFlag.Spell],
  ['25% increased Global Critical Strike Chance', '25% increased Global Critical Hit Chance', 0],
  ['25% increased Critical Strike Chance', '暴击几率提高 25%', 0],
] as const)('preserves the item scope of %s', (legacy, native, flags) => {
  const result = parse(legacy);
  expect(result).toEqual([{ name: 'CritChance', type: 'INC', value: 25, source, flags, keywordFlags: 0 }]);
  expect(parse(native)).toEqual(result);
});

it.each([
  ['+25% to Critical Strike Multiplier per Power Charge', '25% increased Critical Damage Bonus per Power Charge', 'CritDamageBonusInc', 25],
  ['-7% to Critical Strike Multiplier for Spell Damage', '7% reduced Critical Damage Bonus for Spell Damage', 'CritDamageBonusInc', -7],
  ['25% to Critical Strike Multiplier per 40% Chance to Block Attack Damage', '25% increased Critical Damage Bonus per 40% Chance to Block Attack Damage', 'CritDamageBonusInc', 25],
  ['25% to Critical Strike Multiplier with Lightning Skills', '25% increased Critical Damage Bonus with Lightning Skills', 'CritDamageBonusInc', 25],
  ['Minions have +25% to Critical Strike Multiplier per Grand Spectrum', 'Minions have 25% increased Critical Damage Bonus per Grand Spectrum', 'MinionCritDamageBonusInc', 25],
  ['Nearby Allies have 25% to Critical Strike Multiplier', 'Nearby Allies have 25% increased Critical Damage Bonus', 'AllyCritDamageBonusInc', 25],
  ['Socketed Spells have 25% to Critical Strike Multiplier', 'Socketed Spells have 25% increased Critical Damage Bonus', 'CritDamageBonusInc', 25],
  ['Your Critical Strike Multiplier is 250%', 'Your Critical Damage Bonus is 250%', 'CritDamageBonusOverride', 250],
  ['+1.5% to Critical Strike Chance', '基础暴击率 +1.5%', 'BaseCritChance', 1.5],
] as const)('uses native PoE 2 values, flags and tags for %s', (legacy, native, name, value) => {
  const result = parse(legacy);
  expect(result).toMatchObject([{ name, value }]);
  expect(result).toEqual(parse(native));
});

it('uses only the overcap flag consumed by calcDefence and keeps main-hand spell crit separate', () => {
  for (const word of ['Strike', 'Hit']) {
    expect(parse('Critical ' + word + ' Chance is increased by Overcapped Lightning Resistance'))
      .toEqual([{ name: 'CritIncPerOvercappedLightRes', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source }]);
    expect(parse('Base Spell Critical ' + word + ' Chance of Spells is equal to that of Main Hand Weapon'))
      .toMatchObject([{ name: 'SpellCritChanceFromMainHandWeapon', type: 'FLAG', value: true }]);
  }
  expect(parse('25% increased Critical Strike Chance during Effect')).toMatchObject([
    { name: 'CritChance', tags: [{ type: 'Condition', var: 'UsingFlask' }] },
  ]);
});

it('keeps attack, minion, flask and companion scopes intact', () => {
  for (const pool of ['Life', 'Mana']) {
    const mods = parse('Leeches 1.5% of Physical Damage as ' + pool);
    expect(mods).toMatchObject([{ name: 'PhysicalDamage' + pool + 'Leech', value: 1.5, flags: ModFlag.Attack }]);
    const resource = pool === 'Mana' ? '魔力' : '生命';
    expect(parse('物理伤害的 1.5% 转化为' + resource + '偷取')).toEqual(mods);
    expect(parse('物理傷害的 1.5% 轉化為' + resource + '偷取')).toEqual(mods);
    expect(parse('将物理伤害的 1.5% 转化为' + resource + '偷取')).toMatchObject([{ flags: 0 }]);
  }
  for (const line of ['Minions have 25% increased Critical Strike Chance', 'Minions have 25% increased Critical Hit Chance', '召喚物增加 25% 暴擊率']) {
    expect(parse(line)).toMatchObject([{ name: 'MinionCritChance', type: 'INC', keywordFlags: KeywordFlag.Minion }]);
  }
  for (const line of ['Minions Regenerate 2% of Life per second', '召喚物每秒回復 2% 生命']) {
    expect(parse(line)).toMatchObject([{ name: 'MinionLifeRegenPercent', value: 2, keywordFlags: KeywordFlag.Minion }]);
  }
  for (const line of ['25% increased Reservation Efficiency of Companion Skills', 'Companion Skills have 25% increased Reservation Efficiency']) {
    expect(parse(line)).toMatchObject([{ name: 'ReservationEfficiency', type: 'INC', value: 25, tags: [{ type: 'SkillType', skillType: 'Companion' }] }]);
  }
  for (const line of ['Grants Onslaught during effect', 'Gain Onslaught during Effect']) {
    expect(parse(line)).toMatchObject([{ name: 'Condition:Onslaught', tags: [{ type: 'Condition', var: 'UsingFlask' }] }]);
  }
});

it('preserves the three defences, armour break amount, ailment counter and fitted evasion roll', () => {
  expect(parse('每个镶嵌的插槽全局护甲，闪避与能量护盾提高 20%').map(m => m.name).sort()).toEqual(['Armour', 'EnergyShield', 'Evasion']);
  expect(parse('增加25%護甲值破壞')).toMatchObject([{ name: 'ArmourBreak', type: 'INC', value: 25 }]);
  for (const enemy of ['Enemy', 'the Enemy']) {
    expect(parse('20% increased Damage for each type of Elemental Ailment on ' + enemy)).toEqual([{
      name: 'Damage', type: 'INC', value: 20, flags: ModFlag.Hit | ModFlag.Ailment, keywordFlags: 0, source,
      tags: [{ type: 'Multiplier', var: 'EnemyElementalAilmentCount' }],
    }]);
  }
  for (const value of [5, 7, 8]) {
    expect(parse('获得闪避值的 ' + value + '% 作为额外护甲')).toMatchObject([{ name: 'EvasionAsExtraArmour', type: 'BASE', value }]);
  }
});

it('canonicalizes only the radius wording and keeps the selected class', () => {
  for (const cls of ['Warrior', 'Ranger', 'Sorceress', 'Mercenary', 'Templar', 'Shadow', 'Witch', 'Marauder', 'Duelist', 'Huntress', 'Monk', 'Druid', 'Scion']) {
    const native = "Can Allocate Passive Skills from the " + cls + "'s starting point";
    expect(parse(native.replace('Passive Skills', 'Passives'))).toMatchObject([{ name: 'JewelRadiusRule', type: 'LIST', value: native }]);
    expect(parse(native)).toEqual(parse(native.replace('Passive Skills', 'Passives')));
  }
  expect(parse('Upgrades radius to Very Large')).toEqual(parse('Upgrades Radius to Very Large'));
});
