import { expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Mod } from '@webpob/core';
import { parseModLine } from '../modParser.js';

const source = 'Item:Fixture';
const parse = (text: string) => parseModLine(text, source, { game: 'poe1' });
const mod = (name: string, type: Mod['type'], value: Mod['value'], tags?: Mod['tags'], flags = 0, keywordFlags = 0): Mod =>
  ({ name, type, value, flags, keywordFlags, source, ...(tags ? { tags } : {}) });
const condition = (variable: string) => ({ type: 'Condition' as const, var: variable });
const multiplier = (variable: string) => ({ type: 'Multiplier' as const, var: variable });

it.each<[string, Mod[]]>([
  ['Gain Arcane Surge when you deal a Critical Strike', [mod('Condition:ArcaneSurge', 'FLAG', true, [condition('CritRecently')])]],
  ['Regenerate 12.5 Life per second for each Uncorrupted Item Equipped', [mod('LifeRegen', 'BASE', 12.5, [multiplier('NonCorruptedItem')])]],
  ['Shocks Enemies within 3.5 metres during Effect, causing 10% increased Damage taken', [mod('ShockOverride', 'BASE', 10, [condition('UsingFlask')])]],
  ['10% Global chance to Blind Enemies on hit', [mod('BlindChance', 'BASE', 10)]],
  ['Chaos Resistance is Zero', [mod('ChaosResist', 'OVERRIDE', 0)]],
  ['35% increased Global maximum Energy Shield and reduced Lightning Resistance', [mod('EnergyShield', 'INC', 35), mod('LightningResist', 'INC', -35)]],
  ['35% increased maximum Life and reduced Fire Resistance', [mod('Life', 'INC', 35), mod('FireResist', 'INC', -35)]],
  ['35% increased maximum Mana and reduced Cold Resistance', [mod('Mana', 'INC', 35), mod('ColdResist', 'INC', -35)]],
  ["+25% to Critical Strike Multiplier if you've dealt a Non-Critical Strike Recently", [mod('CritMultiplier', 'BASE', 25, [condition('NonCritRecently')])]],
  ['Bow Attacks Sacrifice a random Damageable Minion to fire 2 additional Arrows', [mod('ProjectileCount', 'BASE', 2, [
    condition('SacrificeMinionOnAttack'), condition('HaveDamageableMinion'),
    { type: 'SkillType', skillType: 'Triggered', neg: true }, { type: 'SkillType', skillType: 'SummonsTotem', neg: true },
  ], 0, KeywordFlag.Arrow)]],
  ['-10 Physical Damage taken from Projectile Attacks', [mod('PhysicalDamageTakenFromProjectileAttacks', 'BASE', -10)]],
  ['175% increased Skeleton Duration', [mod('Duration', 'INC', 175, [{ type: 'SkillName', skillName: 'Summon Skeletons', includeTransfigured: true }])]],
  ['Regenerate 100.5 Life per second if you have at least 1000 Maximum Energy Shield', [mod('LifeRegen', 'BASE', 100.5, [{ type: 'StatThreshold', stat: 'EnergyShield', threshold: 1000 }])]],
  ['100% more Damage with Arrow Hits at Close Range', [mod('Damage', 'MORE', 100, [condition('AtCloseRange')], ModFlag.Hit, KeywordFlag.Arrow)]],
  ['+100 to Maximum Charges', [mod('FlaskCharges', 'BASE', 100)]],
  ['Bow Knockback at Close Range', [mod('EnemyKnockbackChance', 'BASE', 100, [condition('AtCloseRange')], ModFlag.Bow)]],
  ['100% of Physical Damage from Hits with this Weapon is Converted to a random Element', [mod('PhysicalDamageConvertToRandom', 'BASE', 100, [condition('{Hand}Attack')])]],
  ['Cannot Leech when on Low Life', [mod('CannotLeechLife', 'FLAG', true, [condition('LowLife')]), mod('CannotLeechMana', 'FLAG', true, [condition('LowLife')])]],
  ['Hits with this Weapon Shock Enemies as though dealing 175% more Damage', [mod('ShockAsThoughDealing', 'MORE', 175, [condition('{Hand}Attack'), { type: 'SkillType', skillType: 'Attack' }], ModFlag.Hit)]],
  ['+30% to Rarity of Items Dropped by Slain Shocked Enemies', [mod('LootRarity', 'BASE', 30, [{ type: 'ActorCondition', actor: 'enemy', var: 'Shocked' }])]],
  ['Socketed Gems Cost and Reserve Life instead of Mana', [mod('SocketedSupportedBy', 'LIST', 'SupportBloodMagicUniquePrismGuardian (Lv.1)', [{ type: 'SocketedIn', slotName: '{SlotName}' }])]],
  ['攻击伤害的暴击伤害加成 25%', [mod('CritMultiplier', 'BASE', 25, undefined, ModFlag.Attack)]],
  ['你的暴击伤害加成为 250%', [mod('CritMultiplierOverride', 'OVERRIDE', 250)]],
  ['Minions have 25% increased Critical Hit Chance', [mod('MinionCritChance', 'INC', 25, undefined, 0, KeywordFlag.Minion)]],
  ['效果期间获得猛攻', [mod('GrantedSkill', 'LIST', 'Onslaught', [condition('UsingFlask')])]],
])('keeps the complete PoE 1 signature for %s', (text, expected) => {
  expect(parse(text)).toEqual(expected);
});

it.each(['Fire', 'Cold', 'Lightning', 'Physical', 'Chaos'])('limits avoidance to %s hits', type => {
  expect(parse('10% chance to Avoid ' + type + ' Damage from Hits')).toEqual([mod('Avoid' + type + 'DamageChance', 'BASE', 10)]);
});

it.each([['Uses both hand slots', 'Weapon'], ["Can't use other Rings", 'Ring']])('disables only the opposite slot for %s', (text, category) => {
  expect(parse(text)).toEqual([1, 2].map(num => mod('CanNotUseItem', 'FLAG', true, [
    { type: 'DisablesItem', slotName: category + ' ' + (3 - num) }, { type: 'SlotNumber', num },
  ])));
});

it.each([
  ['20% chance to Trigger Level 15 Shade Form when you Use a Socketed Skill', 'Shade Form', 15, 20],
  ['Triggers Level 15 Manifest Dancing Dervishes on Rampage', 'Manifest Dancing Dervishes', 15, 100],
  ['Trigger Level 12 Lightning Bolt when you deal a Critical Strike', 'Lightning Bolt', 12, 100],
] as const)('separates the granted skill, level and trigger chance for %s', (text, skillName, level, chance) => {
  const tags = [{ type: 'SkillName' as const, skillName }];
  expect(parse(text)).toEqual([mod('GrantedSkill', 'LIST', skillName), mod('GrantedSkillLevel', 'BASE', level, tags), mod('TriggerChance', 'BASE', chance, tags)]);
});

it('keeps ally auras and on-kill explosions separate from player stats', () => {
  for (const [effect, inner] of [['30% increased Item Rarity', mod('LootRarity', 'INC', 30)], ['Culling Strike', mod('CullPercent', 'MAX', 10)]] as const) {
    const aura = parse('Allies within 4.5 metres have ' + effect);
    expect(aura.map(m => m.name)).toEqual(['ExtraAura']);
    expect(JSON.parse(String(aura[0]!.value))).toEqual({ onlyAllies: true, radius: 4.5, mod: inner });
  }
  const explosion = parse('Enemies you Kill have a 10% chance to Explode, dealing a quarter of their maximum Life as Chaos Damage');
  expect(explosion[0]).toEqual(mod('ExplodeChance', 'BASE', 10));
  expect(JSON.parse(String(explosion[1]!.value))).toEqual({ type: 'Chaos', amount: 25, chance: 0.1 });
  expect(explosion[2]).toEqual(mod('CanExplode', 'FLAG', true));
  const radius = 'Passive Skills in Radius can be Allocated without being connected to your tree';
  expect(parse(radius)).toEqual([mod('JewelRadiusRule', 'LIST', radius)]);
});

it('retains both independent Vivinsect counters in all three languages', () => {
  for (const line of ['Regenerate 15 Life per second for each Uncorrupted Item Equipped', '每件未腐化装备每秒再生 15 生命', '每件未汙染裝備每秒回復 15 生命']) {
    expect(parse(line)).toEqual([mod('LifeRegen', 'BASE', 15, [multiplier('NonCorruptedItem')])]);
  }
  for (const line of ['-2 to Total Mana Cost of Skills for each Corrupted Item Equipped', '每件已腐化装备使技能总魔力消耗 -2', '每件已汙染裝備使技能總魔力消耗 -2']) {
    expect(parse(line)).toEqual([mod('ManaCost', 'BASE', -2, [multiplier('CorruptedItem')])]);
  }
});

it('does not promote incomplete clauses to unconditional effects', () => {
  expect(parse('Chaos Resistance is Zero while')).toEqual([]);
  expect(parse('Regenerate 15 Life per second for each Uncorrupted Item')).toEqual([]);
  expect(parse('35% increased maximum Mana and reduced Fire Resistance')).toEqual([]);
});
