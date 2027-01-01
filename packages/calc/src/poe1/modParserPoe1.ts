import { KeywordFlag, ModFlag, type Mod, type ModTag, type ModType } from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { parseModCompositional } from '../compositionalModParser.js';
import type { ParseModOptions } from '../modParser.js';
import { parseConditionalSuffix } from '../modTagEval.js';

declare module '../modParser.js' {
  interface ParseModOptions {
    /** Equipment slot for PoE 1 item-local socket modifiers. */
    slotName?: string;
  }
}

export interface ModRule {
  poe1Only?: boolean;
  pattern: RegExp;
  build: (match: RegExpMatchArray, source: string, opts?: ParseModOptions) => Mod[];
}

function mkMod(
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags = 0,
  keywordFlags = 0,
): Mod {
  return { name, type, value, flags, keywordFlags, source };
}

function signedVal(amount: string, kind: string): { type: ModType; value: number } {
  const n = Number(amount);
  const k = kind.toLowerCase();
  if (k === 'reduced') return { type: 'INC', value: -n };
  if (k === 'less') return { type: 'MORE', value: -n };
  if (k === 'more') return { type: 'MORE', value: n };
  return { type: 'INC', value: n };
}

function attrCode(raw: string): 'Str' | 'Dex' | 'Int' {
  const lower = raw.toLowerCase();
  if (lower.startsWith('str')) return 'Str';
  if (lower.startsWith('dex')) return 'Dex';
  return 'Int';
}

function weaponFlags(raw: string): number {
  const lower = raw.toLowerCase();
  if (lower.includes('two handed')) return ModFlag.Attack | ModFlag.Weapon2H | (lower.includes('melee') ? ModFlag.WeaponMelee : 0);
  if (lower.includes('one handed')) return ModFlag.Attack | ModFlag.Weapon1H | (lower.includes('melee') ? ModFlag.WeaponMelee : 0);
  if (lower.includes('mace') && lower.includes('stave')) return ModFlag.Attack | ModFlag.Mace | ModFlag.Staff;
  if (lower.includes('mace') || lower.includes('sceptre')) return ModFlag.Attack | ModFlag.Mace;
  if (lower.includes('axe')) return ModFlag.Attack | ModFlag.Axe;
  if (lower.includes('sword')) return ModFlag.Attack | ModFlag.Sword;
  if (lower.includes('claw')) return ModFlag.Attack | ModFlag.Claw;
  if (lower.includes('dagger')) return ModFlag.Attack | ModFlag.Dagger;
  if (lower.includes('bow')) return ModFlag.Attack | ModFlag.Bow;
  if (lower.includes('wand')) return ModFlag.Attack | ModFlag.Wand;
  if (lower.includes('staff') || lower.includes('stave')) return ModFlag.Attack | ModFlag.Staff;
  if (lower.includes('melee')) return ModFlag.Attack | ModFlag.WeaponMelee;
  return ModFlag.Attack;
}

function weaponAilmentDamage(weapon: string, amount: string, includesHits: boolean, source: string): Mod {
  const weaponMask = weaponFlags(weapon) & ~ModFlag.Attack;
  const flags = weaponMask | (includesHits ? 0 : ModFlag.Ailment);
  const attackKeyword = weaponMask ? 0 : KeywordFlag.Attack;
  const keywordFlags = attackKeyword | (includesHits ? KeywordFlag.Hit | KeywordFlag.Ailment : 0);
  return mkMod('Damage', 'INC', Number(amount), source, flags, keywordFlags);
}

function elementKeywordFlag(raw?: string): number {
  if (!raw) return 0;
  switch (raw.toLowerCase()) {
    case 'fire':
      return KeywordFlag.Fire;
    case 'cold':
      return KeywordFlag.Cold;
    case 'lightning':
      return KeywordFlag.Lightning;
    case 'chaos':
      return KeywordFlag.Chaos;
    case 'physical':
      return KeywordFlag.Physical;
    case 'totem':
    case 'totems':
      return KeywordFlag.Totem;
    case 'trap':
    case 'traps':
      return KeywordFlag.Trap;
    case 'mine':
    case 'mines':
      return KeywordFlag.Mine;
    case 'minion':
    case 'minions':
      return KeywordFlag.Minion;
    case 'aura':
    case 'auras':
      return KeywordFlag.Aura;
    case 'curse':
    case 'curses':
    case 'hex':
      return KeywordFlag.Curse;
    case 'warcry':
      return KeywordFlag.Warcry;
    case 'movement':
      return KeywordFlag.Movement;
    default:
      return 0;
  }
}

function resourceModName(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower === 'energy shield') return 'EnergyShield';
  if (lower === 'life') return 'Life';
  if (lower === 'mana') return 'Mana';
  if (lower === 'armour') return 'Armour';
  if (lower.startsWith('evasion')) return 'Evasion';
  if (lower === 'ward') return 'Ward';
  return raw;
}

function makeSocketedInTag(src: string, slotName?: string): { type: 'SocketedIn'; slotName?: string } {
  const slot = slotName ?? src.match(/^Item \(([^)]+)\)/i)?.[1];
  return slot ? { type: 'SocketedIn', slotName: slot } : { type: 'SocketedIn' };
}

const shieldCrushOrThrow: ModTag = {
  type: 'SkillName', skillNameList: ['Shield Crush', 'Spectral Shield Throw'], includeTransfigured: true,
};

const POE1_AURA_EFFECT_CANONICAL_NAMES: Readonly<Record<string, string>> = {
  anger: 'Anger',
  clarity: 'Clarity',
  determination: 'Determination',
  discipline: 'Discipline',
  grace: 'Grace',
  haste: 'Haste',
  hatred: 'Hatred',
  malevolence: 'Malevolence',
  precision: 'Precision',
  pride: 'Pride',
  'purity of elements': 'Purity of Elements',
  'purity of fire': 'Purity of Fire',
  'purity of ice': 'Purity of Ice',
  'purity of lightning': 'Purity of Lightning',
  vitality: 'Vitality',
  wrath: 'Wrath',
  zealotry: 'Zealotry',
  'petrified blood': 'Petrified Blood',
  'flesh and stone': 'Flesh and Stone',
  'blood and sand': 'Blood and Sand',
  'dread banner': 'Dread Banner',
  'defiance banner': 'Defiance Banner',
  'war banner': 'War Banner',
};

function capFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function dmgModName(raw?: string): string {
  if (!raw) return 'Damage';
  const c = capFirst(raw.trim());
  if (c === 'Physical' || c === 'Fire' || c === 'Cold' || c === 'Lightning' || c === 'Chaos' || c === 'Elemental') {
    return `${c}Damage`;
  }
  return 'Damage';
}

// Slot exclusion is evaluated at collection time, before ordinary stat predicates.
function exclusiveSlots(category: 'Weapon' | 'Ring', source: string): Mod[] {
  return [1, 2].map(num => ({
    ...mkMod('CanNotUseItem', 'FLAG', true, source),
    tags: [
      { type: 'DisablesItem', slotName: category + ' ' + (3 - num) },
      { type: 'SlotNumber', num },
    ],
  }));
}

function triggeredGrant(name: string, level: number, source: string, chance = 100): Mod[] {
  const tags: ModTag[] = [{ type: 'SkillName', skillName: name }];
  return [
    mkMod('GrantedSkill', 'LIST', name, source),
    { ...mkMod('GrantedSkillLevel', 'BASE', level, source), tags },
    { ...mkMod('TriggerChance', 'BASE', chance, source), tags },
  ];
}

/**
 * High-coverage PoE 1 modifier rules aligned with upstream PoB1 `ModParser.lua`.
 * Covers confirmed P0 parser bugfixes, attribute & charge stacking, weapon & conditional
 * combat, defences, block, reservation, flasks, ailments, and endgame tree/cluster/unique mods.
 */
export const POE1_EXTRA_MOD_RULES: ModRule[] = [
  { pattern: /^Gain Arcane Surge when you deal a Critical Strike$/i,
    build: (_, src) => [{ ...mkMod('Condition:ArcaneSurge', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'CritRecently' }] }] },
  { pattern: /^Regenerate (\d+(?:\.\d+)?) Life per second for each Uncorrupted Item Equipped$/i,
    build: (m, src) => [{ ...mkMod('LifeRegen', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'NonCorruptedItem' }] }] },
  { pattern: /^Shocks Enemies within \d+(?:\.\d+)? metres during Effect, causing (\d+)% increased Damage taken$/i,
    build: (m, src) => [{ ...mkMod('ShockOverride', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'UsingFlask' }] }] },
  { pattern: /^(\d+)% Global chance to Blind Enemies on hit$/i,
    build: (m, src) => [mkMod('BlindChance', 'BASE', Number(m[1]), src)] },
  { pattern: /^Chaos Resistance is Zero$/i,
    build: (_, src) => [mkMod('ChaosResist', 'OVERRIDE', 0, src)] },
  { pattern: /^(\d+)% increased Global maximum Energy Shield and reduced Lightning Resistance$/i,
    build: (m, src) => [mkMod('EnergyShield', 'INC', Number(m[1]), src), mkMod('LightningResist', 'INC', -Number(m[1]), src)] },
  { pattern: /^(\d+)% increased maximum Life and reduced Fire Resistance$/i,
    build: (m, src) => [mkMod('Life', 'INC', Number(m[1]), src), mkMod('FireResist', 'INC', -Number(m[1]), src)] },
  { pattern: /^(\d+)% increased maximum Mana and reduced Cold Resistance$/i,
    build: (m, src) => [mkMod('Mana', 'INC', Number(m[1]), src), mkMod('ColdResist', 'INC', -Number(m[1]), src)] },
  { pattern: /^\+?(\d+)% to Critical Strike Multiplier if you've dealt a Non-Critical Strike Recently$/i,
    build: (m, src) => [{ ...mkMod('CritMultiplier', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'NonCritRecently' }] }] },
  { pattern: /^Bow Attacks Sacrifice a random Damageable Minion to fire (\d+) additional Arrows?$/i,
    build: (m, src) => [{ ...mkMod('ProjectileCount', 'BASE', Number(m[1]), src, 0, KeywordFlag.Arrow),
      tags: [{ type: 'Condition', var: 'SacrificeMinionOnAttack' }, { type: 'Condition', var: 'HaveDamageableMinion' },
        { type: 'SkillType', skillType: 'Triggered', neg: true }, { type: 'SkillType', skillType: 'SummonsTotem', neg: true }] }] },
  { pattern: /^Uses both hand slots$/i, build: (_, src) => exclusiveSlots('Weapon', src) },
  { pattern: /^Can't use other Rings$/i, build: (_, src) => exclusiveSlots('Ring', src) },
  { pattern: /^-(\d+) Physical Damage taken from Projectile Attacks$/i,
    build: (m, src) => [mkMod('PhysicalDamageTakenFromProjectileAttacks', 'BASE', -Number(m[1]), src)] },
  { pattern: /^(\d+)% increased Skeleton Duration$/i,
    build: (m, src) => [{ ...mkMod('Duration', 'INC', Number(m[1]), src),
      tags: [{ type: 'SkillName', skillName: 'Summon Skeletons', includeTransfigured: true }] }] },
  { pattern: /^Regenerate (\d+(?:\.\d+)?) Life per second if you have at least (\d+) Maximum Energy Shield$/i,
    build: (m, src) => [{ ...mkMod('LifeRegen', 'BASE', Number(m[1]), src),
      tags: [{ type: 'StatThreshold', stat: 'EnergyShield', threshold: Number(m[2]) }] }] },
  { pattern: /^(\d+)% more Damage with Arrow Hits at Close Range$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'MORE', Number(m[1]), src, ModFlag.Hit, KeywordFlag.Arrow),
      tags: [{ type: 'Condition', var: 'AtCloseRange' }] }] },
  { pattern: /^\+(\d+) to Maximum Charges$/i, build: (m, src) => [mkMod('FlaskCharges', 'BASE', Number(m[1]), src)] },
  { pattern: /^Bow Knockback at Close Range$/i,
    build: (_, src) => [{ ...mkMod('EnemyKnockbackChance', 'BASE', 100, src, ModFlag.Bow),
      tags: [{ type: 'Condition', var: 'AtCloseRange' }] }] },
  { pattern: /^(\d+)% chance to Avoid (Fire|Cold|Lightning|Physical|Chaos) Damage from Hits$/i,
    build: (m, src) => [mkMod('Avoid' + capFirst(m[2]!) + 'DamageChance', 'BASE', Number(m[1]), src)] },
  { pattern: /^(\d+)% of Physical Damage from Hits with this Weapon is Converted to a random Element$/i,
    build: (m, src) => [{ ...mkMod('PhysicalDamageConvertToRandom', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: '{Hand}Attack' }] }] },
  { pattern: /^Cannot Leech when on Low Life$/i,
    build: (_, src) => ['Life', 'Mana'].map(pool => ({ ...mkMod('CannotLeech' + pool, 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'LowLife' }] })) },
  { pattern: /^Hits with this Weapon Shock Enemies as though dealing (\d+)% more Damage$/i,
    build: (m, src) => [{ ...mkMod('ShockAsThoughDealing', 'MORE', Number(m[1]), src, ModFlag.Hit),
      tags: [{ type: 'Condition', var: '{Hand}Attack' }, { type: 'SkillType', skillType: 'Attack' }] }] },
  { pattern: /^(\d+)% chance to Trigger Level (\d+) Shade Form when you Use a Socketed Skill$/i,
    build: (m, src) => triggeredGrant('Shade Form', Number(m[2]), src, Number(m[1])) },
  { pattern: /^Triggers Level (\d+) Manifest Dancing Dervishes on Rampage$/i,
    build: (m, src) => triggeredGrant('Manifest Dancing Dervishes', Number(m[1]), src) },
  { pattern: /^Trigger Level (\d+) Lightning Bolt when you deal a Critical Strike$/i,
    build: (m, src) => triggeredGrant('Lightning Bolt', Number(m[1]), src) },
  { pattern: /^Socketed Gems Cost and Reserve Life instead of Mana$/i,
    build: (_, src, opts) => [{ ...mkMod('SocketedSupportedBy', 'LIST', 'SupportBloodMagicUniquePrismGuardian (Lv.1)', src),
      tags: [{ type: 'SocketedIn', slotName: opts?.slotName ?? '{SlotName}' }] }] },
  { pattern: /^\+(\d+)% to Rarity of Items Dropped by Slain Shocked Enemies$/i,
    build: (m, src) => [{ ...mkMod('LootRarity', 'BASE', Number(m[1]), src),
      tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Shocked' }] }] },
  { pattern: /^Allies within (\d+(?:\.\d+)?) metres have (?:(\d+)% increased Item Rarity|Culling Strike)$/i,
    build: (m, src) => {
      const mod = m[2] ? mkMod('LootRarity', 'INC', Number(m[2]), src) : mkMod('CullPercent', 'MAX', 10, src);
      return [mkMod('ExtraAura', 'LIST', JSON.stringify({ onlyAllies: true, radius: Number(m[1]), mod }), src)];
    } },
  { pattern: /^Enemies you Kill have a (\d+)% chance to Explode, dealing a quarter of their maximum Life as Chaos Damage$/i,
    build: (m, src) => [mkMod('ExplodeChance', 'BASE', Number(m[1]), src),
      mkMod('ExplodeMod', 'LIST', JSON.stringify({ type: 'Chaos', amount: 25, chance: Number(m[1]) / 100 }), src),
      mkMod('CanExplode', 'FLAG', true, src)] },
  { pattern: /^Passive Skills in Radius can be Allocated without being connected to your tree$/i,
    build: (m, src) => [mkMod('JewelRadiusRule', 'LIST', m[0], src)] },
  { pattern: /^(?:Grants|Gain) Onslaught during Effect$/i,
    build: (_, src) => [{ ...mkMod('GrantedSkill', 'LIST', 'Onslaught', src), tags: [{ type: 'Condition', var: 'UsingFlask' }] }] },
  { pattern: /^Socketed Gems are Supported by Level (\d+) Multiple Projectiles(?: Support)?$/i,
    build: (m, src) => [mkMod('SocketedSupportedBy', 'LIST', 'Multiple Projectiles Support (Lv.' + m[1] + ')', src)] },
  { pattern: /^(\d+)% of Damage taken during Effect Recouped as Life$/i,
    build: (m, src) => [{ ...mkMod('LifeRecoup', 'BASE', Number(m[1]), src), tags: [{ type: 'Condition', var: 'UsingFlask' }] }] },
  { pattern: /^Block chance is Lucky$/i,
    build: (_, src) => ['', 'Projectile', 'Spell', 'SpellProjectile'].map(prefix => mkMod(prefix + 'BlockChanceIsLucky', 'FLAG', true, src)) },
  { pattern: /^Minions gain (\d+)% of their Physical Damage as Extra Lightning Damage$/i,
    build: (m, src) => [mkMod('MinionPhysicalDamageGainAsLightning', 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion)] },
  { pattern: /^([A-Za-z' ]+?) has no Reservation$/i,
    build: (m, src) => [mkMod(`NoReservation:${m[1]!.toLowerCase()}`, 'FLAG', true, src)] },
  { pattern: /^Skills Cost no Mana during (?:Flask )?Effect$/i,
    build: (_, src) => [{ ...mkMod('ManaCost', 'MORE', -100, src),
      tags: [{ type: 'Condition', var: 'UsingFlask' }] }] },
  { pattern: /^You have no Intelligence$/i,
    build: (_, src) => [mkMod('Int', 'OVERRIDE', 0, src)] },
  { pattern: /^Intelligence provides no inherent bonus to Maximum Mana$/i,
    build: (_, src) => [mkMod('NoIntManaBonus', 'FLAG', true, src)] },
  { pattern: /^\+(\d+) to maximum Life if there are no Life Modifiers on other Equipped Items$/i,
    build: (m, src, opts) => [{ ...mkMod('Life', 'BASE', Number(m[1]), src),
      tags: [{ type: 'ItemCondition', itemSlot: opts?.slotName ?? 'Body Armour', searchCond: 'life',
        allSlots: true, excludeSelf: true, neg: true }] }] },
  { pattern: /^\+?(\d+)% Chance to Block (Attack|Spell) Damage while (not )?Cursed$/i,
    build: (m, src) => [{ ...mkMod(m[2]!.toLowerCase() === 'attack' ? 'BlockChance' : 'SpellBlockChance', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'Cursed', neg: Boolean(m[3]) }] }] },
  { pattern: /^You are at Maximum Chance to Block Attack Damage if you have not Blocked Recently$/i,
    build: (_, src) => [{ ...mkMod('MaxBlockIfNotBlockedRecently', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'BlockedRecently', neg: true }] }] },
  { pattern: /^Cannot Block$/i,
    build: (_, src) => ['CannotBlockAttacks', 'CannotBlockSpells'].map(name => mkMod(name, 'FLAG', true, src)) },
  { pattern: /^You have Onslaught while not on Low Mana$/i,
    build: (_, src) => [{ ...mkMod('Onslaught', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'LowMana', neg: true }] }] },
  { pattern: /^Ancestral Bond$/i,
    build: (_, src) => ['AncestralBond', 'DealNoDamageYourself'].map(name => mkMod(name, 'FLAG', true, src)) },
  { pattern: /^Deal no Damage when not on Low Life$/i,
    build: (_, src) => ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos'].map(type => ({
      ...mkMod(`DealNo${type}`, 'FLAG', true, src), tags: [{ type: 'Condition' as const, var: 'LowLife', neg: true }],
    })) },
  { pattern: /^Deal no Physical or Elemental Damage$/i,
    build: (_, src) => ['Physical', 'Lightning', 'Cold', 'Fire'].map(type => mkMod(`DealNo${type}`, 'FLAG', true, src)) },
  { pattern: /^(?:Voracious Flame|Cannot deal non-Fire Damage)$/i,
    build: (_, src) => [mkMod('DealNoNonFire', 'FLAG', true, src)] },
  { pattern: /^You have Resolute Technique while you do not have Elemental Overload$/i,
    build: (_, src) => ['HitsCantBeEvaded', 'NeverCrit'].map(name => ({
      ...mkMod(name, 'FLAG', true, src), tags: [{ type: 'Condition' as const, var: 'HaveElementalOverload', neg: true }],
    })) },
  { pattern: /^Counts as Dual Wielding$/i,
    build: (_, src) => [mkMod('CountsAsDualWielding', 'FLAG', true, src)] },
  { pattern: /^You can't deal Damage with Skills yourself$/i,
    build: (_, src) => [mkMod('DealNoDamageYourself', 'FLAG', true, src)] },
  { pattern: /^Exsanguinate Debuffs deal Fire Damage per second instead of Physical Damage per second$/i,
    build: (_, src) => [{ ...mkMod('Condition:ExsanguinateDebuffIsFireDamage', 'FLAG', true, src),
      tags: [{ type: 'SkillName', skillName: 'Exsanguinate', includeTransfigured: true }] }] },
  { pattern: /^Reap Debuffs deal Fire Damage per second instead of Physical Damage per second$/i,
    build: (_, src) => [{ ...mkMod('Condition:ReapDebuffIsFireDamage', 'FLAG', true, src),
      tags: [{ type: 'SkillName', skillName: 'Reap' }] }] },
  {
    pattern: /^Primordial$/i,
    build: (m, src) => parseModCompositional(m[0], src, { game: 'poe1' }),
  },
  {
    pattern: /^(?:\+(\d+) to maximum number of Summoned Golems if you have (\d+) Primordial Items Socketed or Equipped|If you have (\d+) Primordial Jewels, can summon up to (\d+) additional Golems? at a time)$/i,
    build: (m, src) => [{
      ...mkMod('ActiveGolemLimit', 'BASE', Number(m[1] ?? m[4]), src),
      tags: [{ type: 'MultiplierThreshold', var: 'PrimordialItem', threshold: Number(m[2] ?? m[3]) }],
    }],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Golem Damage for each Type of Golem you have Summoned$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{
        ...mkMod('Damage', type, value, src, 0, KeywordFlag.Minion),
        target: 'minion',
        tags: [{ type: 'SkillType', skillType: 'Golem' }, { type: 'Multiplier', var: 'SummonedGolemTypes' }],
      }];
    },
  },
  {
    pattern: /^Can summon up to (\d+) additional Golems? at a time$/i,
    build: (m, src) => [mkMod('ActiveGolemLimit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Shield Crush and Spectral Shield Throw do not gain Added Physical Damage based on Armour or Evasion on Shield$/i,
    build: (_, src) => [{
      ...mkMod('Condition:ShieldThrowCrushNoArmourEvasion', 'FLAG', true, src),
      tags: [shieldCrushOrThrow],
    }],
  },
  {
    pattern: /^Shield Crush and Spectral Shield Throw gains? (\d+) to (\d+) Added (Lightning|Fire|Cold|Chaos) Damage per (\d+) Energy Shield on Shield$/i,
    build: (m, src) => {
      const element = capFirst(m[3]!);
      const tags: ModTag[] = [
        { type: 'Condition', var: 'OffHandAttack' },
        { type: 'PerStat', stat: 'EnergyShieldOnWeapon 2', div: Number(m[4]) },
        shieldCrushOrThrow,
      ];
      return ['Min', 'Max'].map((bound, index) => ({
        ...mkMod(`${element}${bound}`, 'BASE', Number(m[index + 1]), src, ModFlag.Attack), tags,
      }));
    },
  },
  {
    pattern: /^(\d+)% of Shield Crush and Spectral Shield Throw Physical Damage Converted to (Lightning|Fire|Cold|Chaos) Damage$/i,
    build: (m, src) => [{
      ...mkMod(`SkillPhysicalDamageConvertTo${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src),
      tags: [shieldCrushOrThrow],
    }],
  },
  {
    pattern: /^Projectiles gain (\d+)% of Non-Chaos Damage as extra Chaos Damage per Chain$/i,
    build: (m, src) => [{
      ...mkMod('NonChaosDamageGainAsChaos', 'BASE', Number(m[1]), src, ModFlag.Projectile),
      tags: [{ type: 'PerStat', stat: 'Chain', div: 1 }],
    }],
  },
  {
    pattern: /^(?:(Skills|Projectiles) deal )?(\d+)% more Damage for each remaining Chain$/i,
    build: (m, src) => [{
      ...mkMod('Damage', 'MORE', Number(m[2]), src, /^Projectiles$/i.test(m[1] ?? '') ? ModFlag.Projectile : 0),
      tags: [{ type: 'PerStat', stat: 'ChainRemaining', div: 1 }],
    }],
  },
  {
    pattern: /^Minions convert (\d+)% of (Physical|Lightning|Cold|Fire) Damage to (Lightning|Cold|Fire|Chaos) Damage$/i,
    build: (m, src) => [mkMod('Minion' + capFirst(m[2]!) + 'DamageConvertTo' + capFirst(m[3]!), 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Damaging Ailments inflicted by Minions deal damage (\d+)% Faster$/i,
    build: (m, src) => [mkMod('MinionAilmentFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^When you Warcry, you and nearby Allies gain Onslaught for 4 seconds$/i,
    build: (_, src) => ['Onslaught', 'MinionOnslaught'].map(name => ({
      ...mkMod(name, 'FLAG', true, src), tags: [{ type: 'Condition' as const, var: 'UsedWarcryRecently' }],
    })),
  },
  {
    pattern: /^Auras from your Skills which affect Allies also affect Enemies$/i,
    build: (_, src) => [mkMod('AllyAurasAffectEnemies', 'FLAG', true, src)],
  },
  {
    pattern: /^Increases and reductions to Maximum Life also apply to Maximum Rage at (\d+)% Value$/i,
    build: (m, src) => [mkMod('LifeIncAppliesToMaximumRagePct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Take (\d+)% (more|less) damage from (Non-Critical|Critical) Strikes$/i,
    build: (m, src) => [
      mkMod(m[3]!.toLowerCase() === 'critical' ? 'CriticalStrikeDamageTaken' : 'NonCriticalStrikeDamageTaken',
        'MORE', Number(m[1]) * (m[2]!.toLowerCase() === 'less' ? -1 : 1), src),
    ],
  },
  {
    pattern: /^Life Recoup also recovers Mana$/i,
    build: (_, src) => [mkMod('AddLifeRecoupToManaRecoup', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% less recovery from Recoup$/i,
    build: (m, src) => [mkMod('RecoupRecoveryAmount', 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^Minions take (\d+)% less Damage while you have a Zombie$/i,
    build: (m, src) => [{
      ...mkMod('MinionDamageTaken', 'MORE', -Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'HaveZombie' }],
    }],
  },
  {
    pattern: /^Minions deal (\d+)% more Damage while you have a Skeleton$/i,
    build: (m, src) => [{
      ...mkMod('MinionDamage', 'MORE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'HaveSkeleton' }],
    }],
  },
  {
    pattern: /^Minions gain (\d+)% of Non-Chaos Damage as extra Chaos Damage while you have a Spectre$/i,
    build: (m, src) => [{
      ...mkMod('MinionNonChaosDamageGainAsChaos', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'HaveSpectre' }],
    }],
  },
  {
    pattern: /^Maximum number of raised Spectres, Skeletons and Zombies is (\d+)$/i,
    build: (m, src) => ['Spectre', 'Skeleton', 'Zombie']
      .map(kind => mkMod('Active' + kind + 'Limit', 'OVERRIDE', Number(m[1]), src)),
  },
  {
    pattern: /^(.+?) has (\d+)% (less|more) curse effect$/i,
    build: (m, src) => [mkMod(`CurseEffect:${m[1]!.trim().toLowerCase()}`, 'MORE', Number(m[2]) * (m[3]!.toLowerCase() === 'less' ? -1 : 1), src)],
  },
  {
    pattern: /^(\d+)% increased Effect of Non-Curse Auras from your Skills on Enemies$/i,
    build: (m, src) => [
      {
        ...mkMod('DebuffEffect', 'INC', Number(m[1]), src),
        tags: [
          { type: 'SkillType', skillType: 'Aura' },
          { type: 'SkillType', skillType: 'AppliesCurse', neg: true },
        ],
      },
      {
        ...mkMod('AuraEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'SkillName', skillName: 'Death Aura' }],
      },
    ],
  },
  {
    poe1Only: true,
    pattern: /^([\d.]+)% increased Damage while wielding two different Weapon Types$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'WieldingDifferentWeaponTypes' }] }],
  },
  {
    poe1Only: true,
    pattern: /^([\d.]+)% increased (?:Global )?Accuracy Rating while you have (?:an Ally within 6 metres|at least 1 nearby Ally)$/i,
    build: (m, src) => [{ ...mkMod('Accuracy', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'HaveNearbyAlly' }] }],
  },
  {
    poe1Only: true,
    pattern: /^Attack Damage Penetrates ([\d.]+)% Elemental Resistances per Mana Burn, up to a maximum of ([\d.]+)%$/i,
    build: (m, src) => [{ ...mkMod('ElementalPenetration', 'BASE', Number(m[1]), src, ModFlag.Attack),
      tags: [{ type: 'Multiplier' as const, var: 'ManaBurn', limit: Number(m[2]) / Number(m[1]) }] }],
  },
  {
    poe1Only: true,
    pattern: /^Intimidate Enemies for \d+ seconds on Block while holding a Shield$/i,
    build: (_, source) => [{ ...mkMod('Intimidated', 'FLAG', true, source),
      tags: [{ type: 'Condition', var: 'BlockedRecently' }, { type: 'Condition', var: 'UsingShield' }] }],
  },
  {
    poe1Only: true,
    pattern: /^(\d+)% increased Attack Speed per Enemy in Close Range$/i,
    build: (match, source) => [{ ...mkMod('Speed', 'INC', Number(match[1]), source, ModFlag.Attack),
      tags: [{ type: 'Condition', var: 'AtCloseRange' }, { type: 'Multiplier', var: 'NearbyEnemies' }] }],
  },
  {
    poe1Only: true,
    pattern: /^Skills from Equipped (Body Armour|Helmet|Gloves|Boots) are Supported by Level (\d+) (.+)$/i,
    build: (match, source) => [mkMod(`ExtraSupport:${match[1]}:${match[3]}`, 'BASE', Number(match[2]), source)],
  },
  {
    poe1Only: true,
    pattern: /^Tornado Shot fires (an|\d+) additional secondary Projectiles?$/i,
    build: (match, source) => [
      mkMod(
        'tornadoShotSecondaryProjectiles',
        'BASE',
        match[1]!.toLowerCase() === 'an' ? 1 : Number(match[1]),
        source,
      ),
    ],
  },
  {
    pattern: /^Hits that deal Elemental Damage remove Exposure to those Elements and inflict Exposure to other Elements$/i,
    build: (_, source) => [mkMod('ElementalEquilibrium', 'FLAG', true, source)],
  },
  {
    pattern: /^You have Resolute Technique while you do not have Elemental Overload$/i,
    build: (_, source) => [mkMod('ResoluteTechniqueWithoutElementalOverload', 'FLAG', true, source)],
  },
  {
    pattern: /^(\d+)% increased Physical Damage while you have Resolute Technique$/i,
    build: (match, source) => [{ ...mkMod('PhysicalDamage', 'INC', Number(match[1]), source),
      tags: [{ type: 'Condition', var: 'HaveResoluteTechnique' }] }],
  },
  {
    poe1Only: true,
    pattern: /^Minion Life is increased by their Overcapped Fire Resistance$/i,
    build: (_, src) => [mkMod('MinionLifeIncreasedByOvercappedFireResistance', 'FLAG', true, src)],
  },
  {
    poe1Only: true,
    pattern: /^Exposure you inflict applies at least -(\d+)% to the affected Resistance$/i,
    build: (m, src) => [mkMod('ExposureMin', 'OVERRIDE', -Number(m[1]), src)],
  },
  {
    poe1Only: true,
    pattern: /^(\d+)% increased Global Critical Strike Chance if you've Summoned a Totem Recently$/i,
    build: (m, src) => [{ ...mkMod('CritChance', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'SummonedTotemRecently' }] }],
  },
  {
    poe1Only: true,
    pattern: /^(?:You and nearby allies|Nearby allies) (?:gain|deal) (\d+)% increased Damage$/i,
    build: (m, src) => [...(/^You and/i.test(m[0]) ? [mkMod('Damage', 'INC', Number(m[1]), src)] : []),
      mkMod('MinionDamage', 'INC', Number(m[1]), src)],
  },
  {
    poe1Only: true,
    pattern: /^Minions can hear the whispers for 5 seconds after they deal a Critical Strike$/i,
    build: (_, src) => ['Damage', 'Speed'].map((name) => ({ ...mkMod(`Minion${name}`, 'INC', 50, src),
      tags: [{ type: 'Condition' as const, var: 'NeverCrit', neg: true }] })),
  },
  {
    poe1Only: true,
    pattern: /^Minions have (\d+)% increased Critical Strike Chance per Maximum Power Charge you have$/i,
    build: (m, src) => [{ ...mkMod('MinionCritChance', 'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'ParentPowerChargeMax' }] }],
  },
  {
    poe1Only: true,
    pattern: /^Enemies near corpses you Spawned Recently are Chilled and Shocked$/i,
    build: (_, src) => [{ ...mkMod('ShockOverride', 'BASE', 15, src),
      tags: [{ type: 'Condition', var: 'SpawnedCorpseRecently' }] }],
  },
  {
    poe1Only: true,
    pattern: /^(\d+)% increased Aspect of the Avian Buff Effect$/i,
    build: (m, src) => [mkMod('AspectOfTheAvianBuffEffect', 'INC', Number(m[1]), src)],
  },
  {
    poe1Only: true,
    pattern: /^Aspect of the Avian also grants Avian's Might and Avian's Flight to nearby Allies$/i,
    build: (_, src) => [mkMod('AspectOfTheAvianBuffsAffectAllies', 'FLAG', true, src)],
  },
  {
    poe1Only: true,
    pattern: /^Minions' Base Attack Critical Strike Chance is equal to the Critical Strike Chance of your Main Hand Weapon$/i,
    build: (_, src) => [mkMod('MinionAttackCritIsEqualToParentMainHand', 'FLAG', true, src)],
  },
  {
    poe1Only: true,
    pattern: /^\+(\d+) to [Mm]aximum Virulence$/i,
    build: (m, src) => [mkMod('VirulenceStacksMax', 'BASE', Number(m[1]), src)],
  },
  {
    poe1Only: true,
    pattern: /^Nearby allies have \+(\d+)% to Critical Strike Multiplier$/i,
    build: (m, src) => [mkMod('CritMultiplier', 'BASE', Number(m[1]), src),
      mkMod('MinionCritMultiplier', 'BASE', Number(m[1]), src)],
  },
  {
    poe1Only: true,
    pattern: /^Grants Level \d+ Summon Triggerbots$/i,
    build: (_, src) => [mkMod('HaveTriggerBots', 'FLAG', true, src)],
  },
  {
    poe1Only: true,
    pattern: /^Minions explode when reduced to Low Life, dealing 33% of their (?:maximum )?Life as Fire Damage to surrounding Enemies$/i,
    build: (_, src) => [mkMod('MinionInstability', 'FLAG', true, src)],
  },
  {
    poe1Only: true,
    pattern: /^Minions Penetrate (\d+)% of Cursed Enemies' Elemental Resistances$/i,
    build: (m, src) => [{
      ...mkMod('MinionElementalPenetration', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'EnemyCursed' }],
    }],
  },
  {
    poe1Only: true,
    pattern: /^(\d+)% increased Damage for each unlinked Socket in Equipped Two Handed Weapon$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier' as const, var: 'UnlinkedSocketInWeapon 1' },
        { type: 'Condition' as const, var: 'UsingTwoHandedWeapon' }] }],
  },
  {
    pattern: /^(\d+)% more Damage with Hits from Herald Skills$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'MORE', Number(m[1]), src, ModFlag.Hit),
      tags: [{ type: 'SkillType' as const, skillType: 'Herald' }] }],
  },
  {
    pattern: /^(\d+)% chance to deal Double Damage per Grasping Vine$/i,
    build: (m, src) => [{ ...mkMod('DoubleDamageChance', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier' as const, var: 'GraspingVinesCount' }] }],
  },
  {
    pattern: /^Grants Level \d+ Aspect of Solaris(?: Skill)?$/i,
    build: (_, src) => [mkMod('HasAspectOfSolaris', 'FLAG', true, src)],
  },
  {
    pattern: /^Every 10 seconds, gain (\d+)% of Physical Damage as Extra Fire Damage for 4 seconds$/i,
    build: (m, src) => [{ ...mkMod('PhysicalDamageGainAsFire', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'NgamahuFlamesAdvance' }] }],
  },
  {
    pattern: /^Impales you inflict last (\d+) additional Hits while using Pride$/i,
    build: (m, src) => [{ ...mkMod('ImpaleStacksMax', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'AffectedByPride' }] }],
  },
  {
    pattern: /^Socketed Support Gems can also Support Skills from Equipped Body Armour$/i,
    build: (_, src) => [mkMod('AmuletSupportsBodyArmour', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Damage if you(?:'ve| have) Consumed a Corpse Recently$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'ConsumedCorpseRecently' }] }],
  },
  {
    pattern: /^(\d+)% increased Damage with Hits and Ailments against Marked Enemy$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'EnemyMarked' }] }],
  },
  {
    pattern: /^Marked Enemy takes (\d+)% increased Damage$/i,
    build: (m, src) => [{ ...mkMod('EnemyDamageTaken', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'EnemyMarked' }] }],
  },
  {
    pattern: /^Your Critical Strike Chance is Lucky while on Low Life$/i,
    build: (_, src) => [{ ...mkMod('CritChanceIsLucky', 'FLAG', true, src),
      tags: [{ type: 'Condition' as const, var: 'LowLife' }] }],
  },
  {
    poe1Only: true,
    pattern: /^You have (Diamond|Lesser Brutal|Greater Shocking|Massive|Lesser Massive) Shrine Buff( while affected by no Flasks)?$/i,
    build: (m, src) => {
      const tags: ModTag[] | undefined = m[2] ? [{ type: 'Condition' as const, var: 'UsingFlask', neg: true }] : undefined;
      if (m[1] === 'Diamond') {
        return [
          { ...mkMod('DiamondShrineCrit', 'FLAG', true, src), ...(tags ? { tags } : {}) },
          ...(m[2] ? [{ ...mkMod('DiamondShrineWhenNoFlasks', 'FLAG', true, src), tags }] : []),
        ];
      }
      return [{ ...mkMod(`${m[1]!.replace(/ /g, '')}Shrine`, 'FLAG', true, src), ...(tags ? { tags } : {}) }];
    },
  },
  {
    pattern: /^(\d+)% increased Effect of Shrine Buffs on you$/i,
    build: (m, src) => [mkMod('ShrineBuffEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Your Shocks can increase Damage taken by up to a maximum of (\d+)%$/i,
    build: (m, src) => [mkMod('ShockMax', 'BASE', Number(m[1]) - 50, src)],
  },
  {
    pattern: /^Goreblossom has \+(\d+) maximum Bloom$/i,
    build: (m, src) => [mkMod('Multiplier:GoreblossomBloom', 'BASE', Number(m[1]), src),
      mkMod('Multiplier:GoreblossomMaxBlooms', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(Attacks|Retaliation Skills) have (\d+)% Arcane Might(?: while wielding a Wand)?$/i,
    build: (m, src) => {
      const tags: ModTag[] = /^Retaliation/i.test(m[1]!) ? [{ type: 'SkillType', skillType: 'Retaliation' }] : [];
      if (/while wielding a Wand$/i.test(m[0])) tags.push({ type: 'Condition', var: 'UsingWand' });
      return [{ ...mkMod('SpellDamageAppliesToAttacks', 'FLAG', true, src), tags },
        { ...mkMod('ImprovedSpellDamageAppliesToAttacks', 'MAX', Number(m[2]), src), tags }];
    },
  },
  {
    pattern: /^(\d+)% increased Spell Damage for each (\d+) (?:total )?Mana you have spent Recently,\s*up to (\d+)%$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell),
      tags: [{ type: 'Multiplier', var: 'ManaSpentRecently', div: Number(m[2]), limit: Number(m[3]), limitTotal: true } as ModTag] }],
  },
  {
    pattern: /^(\d+)% increased Damage for each (?:time you've Warcried Recently|Warcry used Recently)$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'WarcryUsedRecently' }] }],
  },
  {
    pattern: /^Life Leech effects are not removed (?:at Full Life|when Unreserved Life is Filled)$/i,
    build: (_, src) => [mkMod('CanLeechLifeOnFullLife', 'FLAG', true, src)],
  },
  {
    pattern: /^(Attack )?Skills Cost Life instead of (\d+)% of Mana Cost$/i,
    build: (m, src) => [mkMod('HybridManaAndLifeCost_Life', 'BASE', Number(m[2]), src, m[1] ? ModFlag.Attack : 0)],
  },
  // =========================================================================
  // 1. Confirmed P0 Bugfixes & Keystones
  // =========================================================================
  {
    pattern: /^\+(\d+) to Maximum (Power|Frenzy|Endurance) Charges?$/i,
    build: (m, src) => [mkMod(`Max${capFirst(m[2]!)}Charges`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Strength's Damage bonus applies to Projectile Attack Damage as well as Melee Damage$/i,
    build: (_, src) => [mkMod('IronGrip', 'FLAG', true, src)],
  },
  {
    pattern: /^Removes all Energy Shield$/i,
    build: (_, src) => [mkMod('EnergyShield', 'OVERRIDE', 0, src)],
  },
  {
    pattern: /^Removes all mana$/i,
    build: (_, src) => [mkMod('BloodMagic', 'FLAG', true, src), mkMod('Mana', 'OVERRIDE', 0, src)],
  },
  {
    pattern: /^Dexterity provides no inherent bonus to Evasion Rating$/i,
    build: (_, src) => [mkMod('NoDexEvasionBonus', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% more Attack Damage if Accuracy Rating is higher than Maximum Life$/i,
    build: (m, src) => [
      mkMod('PreciseTechnique', 'FLAG', true, src),
      mkMod('PreciseTechniqueMorePct', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^You can inflict Bleeding on an Enemy up to 8 times$/i,
    build: (_, src) => [mkMod('CrimsonDance', 'FLAG', true, src)],
  },
  {
    pattern: /^Your Bleeding does not deal extra Damage while the Enemy is moving and cannot be Aggravated$/i,
    build: (_, src) => [mkMod('CrimsonDance', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot Evade enemy Attacks$/i,
    build: (_, src) => [mkMod('CannotEvade', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Action Speed$/i,
    build: (m, src) => [mkMod('ActionSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less (?:maximum )?Energy Shield$/i,
    build: (m, src) => [mkMod('EnergyShield', 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less maximum (Life|Mana)$/i,
    build: (m, src) => [mkMod(capFirst(m[2]!), 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less (Armour|Evasion Rating)$/i,
    build: (m, src) => [mkMod(resourceModName(m[2]!), 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less (Attack|Cast) Speed$/i,
    build: (m, src) => [
      mkMod('Speed', 'MORE', -Number(m[1]), src, m[2]!.toLowerCase() === 'attack' ? ModFlag.Attack : ModFlag.Spell),
    ],
  },
  {
    pattern: /^(\d+)% less Movement Speed$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'MORE', -Number(m[1]), src)],
  },

  // =========================================================================
  // 2. Reduced Modifiers (Negative INC)
  // =========================================================================
  {
    pattern: /^(\d+)% reduced Movement Speed$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Attack Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', -Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% reduced Cast Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', -Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^(\d+)% reduced Attack and Cast Speed$/i,
    build: (m, src) => [
      mkMod('Speed', 'INC', -Number(m[1]), src, ModFlag.Attack),
      mkMod('Speed', 'INC', -Number(m[1]), src, ModFlag.Spell),
    ],
  },
  {
    pattern: /^(\d+)% reduced (Mana |Life )?Cost(?: of (Skills|Attacks|Spells))?$/i,
    build: (m, src) => {
      const res = (m[2] ?? '').trim().toLowerCase();
      const name = res === 'mana' ? 'ManaCost' : res === 'life' ? 'LifeCost' : 'Cost';
      const scope = (m[3] ?? '').toLowerCase();
      const flags = scope === 'attacks' ? ModFlag.Attack : scope === 'spells' ? ModFlag.Spell : 0;
      return [mkMod(name, 'INC', -Number(m[1]), src, flags)];
    },
  },
  {
    pattern: /^(\d+)% reduced (?:Global )?(Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}Damage`, 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (Spell|Attack|Projectile|Melee|Area|Minion) Damage$/i,
    build: (m, src) => {
      const k = m[2]!.toLowerCase();
      if (k === 'minion') return [mkMod('MinionDamage', 'INC', -Number(m[1]), src)];
      const flag =
        k === 'spell' ? ModFlag.Spell :
        k === 'attack' ? ModFlag.Attack :
        k === 'projectile' ? ModFlag.Projectile :
        k === 'melee' ? ModFlag.Melee : ModFlag.Area;
      return [mkMod('Damage', 'INC', -Number(m[1]), src, flag)];
    },
  },
  {
    pattern: /^(\d+)% reduced (?:Global )?Damage$/i,
    build: (m, src) => [mkMod('Damage', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:Global )?Critical Strike Chance$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:Skill Effect |Flask Effect )?Duration$/i,
    build: (m, src) => [mkMod('Duration', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced maximum (Life|Mana|Energy Shield)$/i,
    build: (m, src) => [mkMod(resourceModName(m[2]!), 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (Armour|Evasion(?: Rating)?|Energy Shield|Ward)$/i,
    build: (m, src) => [mkMod(resourceModName(m[2]!), 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:Mana )?Reservation(?: of Skills)?$/i,
    build: (m, src) => [mkMod('ManaReserved', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Enemy Stun Threshold(?: with .+)?$/i,
    build: (m, src) => [mkMod('EnemyStunThreshold', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Effect of Curses on you(?: during Effect)?$/i,
    build: (m, src) => [mkMod('CurseEffectOnSelf', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Light Radius$/i,
    build: (m, src) => [mkMod('LightRadius', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Attribute Requirements$/i,
    build: (m, src) => [mkMod('AttributeRequirements', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Elemental Ailment Duration on you$/i,
    build: (m, src) => [mkMod('SelfElementalAilmentDuration', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^The Effect of Chill on you is reversed$/i,
    build: (_, src) => [mkMod('SelfChillEffectIsReversed', 'FLAG', true, src)],
  },
  {
    pattern: /^You are Chilled when you are Poisoned$/i,
    build: (_, src) => [
      { ...mkMod('Condition:Chilled', 'FLAG', true, src), tags: [{ type: 'Condition' as const, var: 'Poisoned' }] },
    ],
  },
  {
    pattern: /^(\d+)% (reduced|increased) Effect of (Chill|Shock|Chill and Shock|Non-Damaging Ailments) on you$/i,
    build: (m, src) => {
      const val = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
      const kind = m[3]!.toLowerCase();
      if (kind === 'chill') return [mkMod('SelfChillEffect', 'INC', val, src)];
      if (kind === 'shock') return [mkMod('SelfShockEffect', 'INC', val, src)];
      return [
        mkMod('SelfChillEffect', 'INC', val, src),
        mkMod('SelfShockEffect', 'INC', val, src),
        mkMod('SelfAilmentEffect', 'INC', val, src),
      ];
    },
  },
  {
    pattern: /^You take (\d+)% reduced Extra Damage from Critical Strikes$/i,
    build: (m, src) => [mkMod('CritExtraDamageTaken', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Area of Effect$/i,
    build: (m, src) => [mkMod('AreaOfEffect', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Accuracy Rating$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:Damage taken|Physical Damage taken|Elemental Damage taken)$/i,
    build: (m, src) => [mkMod('DamageTaken', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [mkMod(attrCode(m[2]!), 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:all )?Attributes$/i,
    build: (m, src) => {
      const v = -Number(m[1]);
      return [
        { ...mkMod('Str', 'INC', v, src), omniDiv: 3 },
        { ...mkMod('Dex', 'INC', v, src), omniDiv: 3 },
        { ...mkMod('Int', 'INC', v, src), omniDiv: 3 },
      ];
    },
  },
  {
    pattern: /^(\d+)% reduced Mana Regeneration Rate$/i,
    build: (m, src) => [mkMod('ManaRegen', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Flask Charges used$/i,
    build: (m, src) => [mkMod('FlaskChargesUsed', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Projectile Speed$/i,
    build: (m, src) => [mkMod('ProjectileSpeed', 'INC', -Number(m[1]), src)],
  },

  // =========================================================================
  // 3. Attributes & Stacking (Per-Charge & Per-Attribute)
  // =========================================================================
  {
    pattern: /^(\d+)% increased (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [mkMod(attrCode(m[2]!), 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (?:all )?Attributes$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      return [
        { ...mkMod('Str', 'INC', v, src), omniDiv: 3 },
        { ...mkMod('Dex', 'INC', v, src), omniDiv: 3 },
        { ...mkMod('Int', 'INC', v, src), omniDiv: 3 },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased (Strength|Dexterity|Intelligence) and (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [
      { ...mkMod(attrCode(m[2]!), 'INC', Number(m[1]), src), omniDiv: 2 },
      { ...mkMod(attrCode(m[3]!), 'INC', Number(m[1]), src), omniDiv: 2 },
    ],
  },
  {
    pattern: /^(\d+)% reduced (Strength|Dexterity|Intelligence) and (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [
      { ...mkMod(attrCode(m[2]!), 'INC', -Number(m[1]), src), omniDiv: 2 },
      { ...mkMod(attrCode(m[3]!), 'INC', -Number(m[1]), src), omniDiv: 2 },
    ],
  },
  {
    pattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to (Spells|Attacks) per (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => {
      const flag = m[4]!.toLowerCase() === 'spells' ? ModFlag.Spell : ModFlag.Attack;
      const charge = capFirst(m[5]!);
      const el = capFirst(m[3]!);
      return [
        mkMod(`FlatMinPer${charge}Charge:${el}`, 'BASE', Number(m[1]), src, flag),
        mkMod(`FlatMaxPer${charge}Charge:${el}`, 'BASE', Number(m[2]), src, flag),
      ];
    },
  },
  {
    pattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage per (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => {
      const charge = capFirst(m[4]!);
      const el = capFirst(m[3]!);
      return [
        mkMod(`FlatMinPer${charge}Charge:${el}`, 'BASE', Number(m[1]), src),
        mkMod(`FlatMaxPer${charge}Charge:${el}`, 'BASE', Number(m[2]), src),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance per (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => [mkMod(`CritChancePer${capFirst(m[2]!)}Charge`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Attack Damage per (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => [mkMod(`DamagePer${capFirst(m[2]!)}Charge`, 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% increased (Area of Effect|Movement Speed|Armour|Evasion Rating|Energy Shield) per (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!).replace(/\s+/g, '')}Per${capFirst(m[3]!)}Charge`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Adds (\d+) to (\d+) (Fire|Cold|Lightning|Physical|Chaos) Damage to (Spells|Attacks) per (\d+) (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => {
      const flag = m[4]!.toLowerCase() === 'spells' ? ModFlag.Spell : ModFlag.Attack;
      const el = capFirst(m[3]!);
      const attr = capFirst(m[6]!);
      return [
        mkMod(`FlatMinPerAttr:${el}:${attr}`, 'BASE', Number(m[1]) / Number(m[5]), src, flag),
        mkMod(`FlatMaxPerAttr:${el}:${attr}`, 'BASE', Number(m[2]) / Number(m[5]), src, flag),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased (Armour|Evasion(?: Rating)?|Melee Physical Damage|Energy Shield|Accuracy Rating|Attack Speed|Cast Speed) per (\d+) (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => {
      const stat = m[2]!.replace(/\s+/g, '');
      const attr = capFirst(m[4]!);
      return [mkMod(`${stat}PerAttr:${attr}`, 'BASE', Number(m[1]) / Number(m[3]), src)];
    },
  },
  {
    pattern: /^\+(\d+)% Chance to Block Attack Damage per (\d+) Strength$/i,
    build: (m, src) => [mkMod('BlockChancePerAttr:Strength', 'BASE', Number(m[1]) / Number(m[2]), src)],
  },
  {
    pattern: /^\+(\d+) to (maximum Life|maximum Mana|maximum Energy Shield|Accuracy Rating|Armour|Evasion Rating) per (\d+) (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => {
      const stat = m[2]!.replace(/^maximum /i, '').replace(/\s+/g, '');
      return [mkMod(`${stat}PerAttr:${capFirst(m[4]!)}`, 'BASE', Number(m[1]) / Number(m[3]), src)];
    },
  },
  {
    pattern: /^Dexterity provides no (?:inherent )?bonus to Evasion Rating$/i,
    build: (_m, src) => [mkMod('NoDexBonusToEvasion', 'FLAG', true, src)],
  },

  // =========================================================================
  // 4. Weapon & Conditional Combat
  // =========================================================================
  {
    pattern: /^(\d+)% (increased|more|less) Attack Speed with (Two Handed Melee Weapons|Two Handed Weapons|One Handed Melee Weapons|One Handed Weapons|Maces or Sceptres|Maces, Sceptres or Staves|Axes?|Swords?|Claws?|Daggers?|Bows?|Wands?|Staves|Staff|Melee Weapons|Weapons)$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]);
      const type: ModType = m[2]!.toLowerCase() === 'increased' ? 'INC' : 'MORE';
      return [mkMod('Speed', type, val, src, weaponFlags(m[3]!))];
    },
  },
  {
    pattern: /^(\d+)% increased (Physical |Elemental |Fire |Cold |Lightning |Chaos )?Damage with (Two Handed Melee Weapons|Two Handed Weapons|One Handed Melee Weapons|One Handed Weapons|Maces or Sceptres|Maces, Sceptres or Staves|Axes?|Swords?|Claws?|Daggers?|Bows?|Wands?|Staves|Staff|Melee Weapons|Weapons)$/i,
    build: (m, src) => [mkMod(dmgModName(m[2]), 'INC', Number(m[1]), src,
      ModFlag.Hit | (weaponFlags(m[3]!) & ~ModFlag.Attack))],
  },
  {
    pattern: /^(Mace or Sceptre|Mace|Sceptre|Axe|Sword|Claw|Dagger|Rune Dagger|Bow|Staff|Warstaff|Wand) Attacks deal (\d+)% increased Damage with (Hits and )?Ailments$/i,
    build: (m, src) => [weaponAilmentDamage(m[1]!, m[2]!, Boolean(m[3]), src)],
  },
  {
    pattern: /^(Mace or Sceptre|Axe|Sword|Claw|Dagger|Bow|Staff|Wand) Attacks deal (\d+)% increased Damage$/i,
    build: (m, src) => [mkMod('Damage', 'INC', Number(m[2]), src, weaponFlags(m[1]!))],
  },
  {
    pattern: /^Attacks with (Two Handed Melee Weapons|Two Handed Weapons|One Handed Melee Weapons|One Handed Weapons|Melee Weapons|Weapons|Maces or Sceptres|Maces, Sceptres or Staves|Maces?|Sceptres?|Axes?|Swords?|Claws?|(?:Rune )?Daggers?|Bows?|Wands?|Staves|Staff|Warstaves|Warstaff) deal (\d+)% increased Damage with (Hits and )?Ailments$/i,
    build: (m, src) => [weaponAilmentDamage(m[1]!, m[2]!, Boolean(m[3]), src)],
  },
  {
    pattern: /^Attacks with (Two Handed Melee Weapons|Two Handed Weapons|One Handed Melee Weapons|One Handed Weapons|Melee Weapons) deal (\d+)% increased Damage$/i,
    build: (m, src) => [mkMod('Damage', 'INC', Number(m[2]), src, weaponFlags(m[1]!))],
  },
  {
    pattern: /^Attack Skills deal (\d+)% increased Damage(?: with (Hits and )?(Ailments)|(?= while))(?: while (Dual Wielding|holding a Shield|wielding a Staff))?$/i,
    build: (m, src) => {
      const flags = m[3] && !m[2] ? ModFlag.Ailment : 0;
      const keywords = KeywordFlag.Attack | (m[2] ? KeywordFlag.Hit | KeywordFlag.Ailment : 0);
      const mod = mkMod('Damage', 'INC', Number(m[1]), src, flags, keywords);
      if (!m[4]) return [mod];
      const cond = m[4].toLowerCase();
      const varName = cond.includes('dual') ? 'DualWielding' : cond.includes('shield') ? 'UsingShield' : 'UsingStaff';
      return [{ ...mod, tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased Attack Speed while (Dual Wielding|holding a Shield|wielding a Staff|Leeching)$/i,
    build: (m, src) => {
      const cond = m[2]!.toLowerCase();
      const varName = cond.includes('dual')
        ? 'DualWielding'
        : cond.includes('shield')
          ? 'UsingShield'
          : cond.includes('staff')
            ? 'UsingStaff'
            : 'Leeching';
      return [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased Cast Speed while (Dual Wielding|holding a Shield|wielding a Staff|Leeching)$/i,
    build: (m, src) => {
      const cond = m[2]!.toLowerCase();
      const varName = cond.includes('dual')
        ? 'DualWielding'
        : cond.includes('shield')
          ? 'UsingShield'
          : cond.includes('staff')
            ? 'UsingStaff'
            : 'Leeching';
      return [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell), tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased Attack and Cast Speed (?:while (Channelling|Dual Wielding|holding a Shield|Leeching)|with (Chaos|Fire|Cold|Lightning|Physical|Elemental) Skills)$/i,
    build: (m, src) => {
      const cond = m[2]?.toLowerCase();
      const kw = m[3] ? elementKeywordFlag(m[3]) : 0;
      const tags: ModTag[] | undefined = cond
        ? [
            {
              type: 'Condition',
              var: cond.includes('dual')
                ? 'DualWielding'
                : cond.includes('shield')
                  ? 'UsingShield'
                  : cond.includes('channel')
                    ? 'Channelling'
                    : 'Leeching',
            },
          ]
        : undefined;
      return [
        { ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack, kw), ...(tags ? { tags } : {}) },
        { ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell, kw), ...(tags ? { tags } : {}) },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased (?:Attack |Global )?Physical(?: Attack)? Damage(?: while (holding a Shield|Dual Wielding|wielding a Staff))?$/i,
    build: (m, src) => {
      const isAtk = /attack|shield|wielding/i.test(m[0]);
      const cond = m[2]?.toLowerCase();
      const tags: ModTag[] | undefined = cond
        ? [
            {
              type: 'Condition',
              var: cond.includes('dual') ? 'DualWielding' : cond.includes('shield') ? 'UsingShield' : 'UsingStaff',
            },
          ]
        : undefined;
      return [{ ...mkMod('PhysicalDamage', 'INC', Number(m[1]), src, isAtk ? ModFlag.Attack : 0), ...(tags ? { tags } : {}) }];
    },
  },
  {
    pattern: /^(\d+)% increased Melee Attack Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack | ModFlag.Melee)],
  },
  {
    pattern: /^(\d+)% increased Life Regeneration rate$/i,
    build: (m, src) => [mkMod('LifeRegen', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Spell Damage while (Dual Wielding|holding a Shield|wielding a Staff|wielding a Wand)$/i,
    build: (m, src) => {
      const cond = m[2]!.toLowerCase();
      const varName = cond.includes('dual')
        ? 'DualWielding'
        : cond.includes('shield')
          ? 'UsingShield'
          : cond.includes('staff')
            ? 'UsingStaff'
            : 'UsingWand';
      return [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell), tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased Damage while (wielding a (?:Wand|Staff|Bow|Sword|Axe|Claw|Dagger|Mace)|holding a Shield|Dual Wielding|Leeching)$/i,
    build: (m, src) => {
      const cond = m[2]!.toLowerCase();
      let varName = 'Leeching';
      if (cond.includes('dual')) varName = 'DualWielding';
      else if (cond.includes('shield')) varName = 'UsingShield';
      else if (cond.startsWith('wielding a ')) varName = `Using${capFirst(cond.slice('wielding a '.length))}`;
      return [{ ...mkMod('Damage', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased Damage if you have Consumed a corpse Recently$/i,
    build: (m, src) => [mkMod('Damage', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Global Accuracy Rating$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Accuracy Rating with (Bows|Wands|Claws|Swords|Axes|Daggers|Staves|Maces or Sceptres|Two Handed Melee Weapons|One Handed Melee Weapons)$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', Number(m[1]), src, weaponFlags(m[2]!))],
  },
  {
    pattern: /^(\d+)% increased Accuracy Rating while (Dual Wielding|holding a Shield|wielding a Staff)$/i,
    build: (m, src) => {
      const cond = m[2]!.toLowerCase();
      const varName = cond.includes('dual') ? 'DualWielding' : cond.includes('shield') ? 'UsingShield' : 'UsingStaff';
      return [{ ...mkMod('Accuracy', 'INC', Number(m[1]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased (Melee|Attack) Critical Strike Chance(?: while (?:Dual Wielding|holding a Shield|wielding a Staff))?$/i,
    build: (m, src) => [
      mkMod('CritChance', 'INC', Number(m[1]), src, m[2]!.toLowerCase() === 'melee' ? ModFlag.Melee : ModFlag.Attack),
    ],
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance for Attacks$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance with (Swords|Axes|Claws|Daggers|Bows|Wands|Staves|Maces or Sceptres|Two Handed Melee Weapons|One Handed Melee Weapons)$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', Number(m[1]), src, weaponFlags(m[2]!))],
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance while (wielding a Staff|Dual Wielding|holding a Shield)$/i,
    build: (m, src) => [{ ...mkMod('CritChance', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition', var: /staff/i.test(m[2]!) ? 'UsingStaff' : /shield/i.test(m[2]!) ? 'UsingShield' : 'DualWielding' }] }],
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance with (Fire|Cold|Lightning|Chaos|Physical|Elemental|Totem|Trap|Mine)s?(?: Skills)?$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', Number(m[1]), src, 0, elementKeywordFlag(m[2]))],
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance against Blinded Enemies$/i,
    build: (m, src) => [{ ...mkMod('CritChance', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: 'EnemyBlinded' }] }],
  },
  {
    pattern: /^Projectile Attack Skills have (\d+)% increased Critical Strike Chance$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Attack | ModFlag.Projectile)],
  },
  {
    pattern: /^Projectile Attack Skills have \+(\d+)% to Critical Strike Multiplier$/i,
    build: (m, src) => [mkMod('CritMultiplier', 'BASE', Number(m[1]), src, ModFlag.Attack | ModFlag.Projectile)],
  },
  {
    pattern: /^\+(\d+)% to (Melee|Attack|Spell) Critical Strike Multiplier(?: while (?:Dual Wielding|holding a Shield|wielding a Staff))?$/i,
    build: (m, src) => {
      const k = m[2]!.toLowerCase();
      const flag = k === 'melee' ? ModFlag.Melee : k === 'spell' ? ModFlag.Spell : ModFlag.Attack;
      return [mkMod('CritMultiplier', 'BASE', Number(m[1]), src, flag)];
    },
  },
  {
    pattern: /^\+(\d+)% to Critical Strike Multiplier (?:with|for) Spell(?: Damage| Skills)?$/i,
    build: (m, src) => [mkMod('CritMultiplier', 'BASE', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^\+(\d+)% to Critical Strike Multiplier (?:with|for) (Fire|Cold|Lightning|Elemental|Chaos|Physical|Totem|Trap|Mine)s?(?: Skills)?$/i,
    build: (m, src) => [mkMod('CritMultiplier', 'BASE', Number(m[1]), src, 0, elementKeywordFlag(m[2]))],
  },
  {
    pattern: /^\+(\d+)% to Critical Strike Multiplier (?:with|for) (Melee|Attack)(?: Skills| Damage)?$/i,
    build: (m, src) => [
      mkMod('CritMultiplier', 'BASE', Number(m[1]), src, m[2]!.toLowerCase() === 'melee' ? ModFlag.Melee : ModFlag.Attack),
    ],
  },
  {
    pattern: /^\+(\d+)% to Critical Strike Multiplier (?:with|for) (Bows?|Claws?|Daggers?|Swords?|Axes?|Maces?|Maces or Sceptres|Staves|Staff|Wands?)(?: Skills)?$/i,
    build: (m, src) => [mkMod('CritMultiplier', 'BASE', Number(m[1]), src, weaponFlags(m[2]!))],
  },
  {
    pattern: /^\+(\d+)% to Critical Strike Multiplier while (wielding a Staff|Dual Wielding|holding a Shield)$/i,
    build: (m, src) => [{ ...mkMod('CritMultiplier', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: /staff/i.test(m[2]!) ? 'UsingStaff' : /shield/i.test(m[2]!) ? 'UsingShield' : 'DualWielding' }] }],
  },
  {
    pattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to (?:Spells and Attacks|Attacks and Spells)$/i,
    build: (m, src) => {
      const el = capFirst(m[3]!);
      return [
        mkMod(`${el}Min`, 'BASE', Number(m[1]), src),
        mkMod(`${el}Max`, 'BASE', Number(m[2]), src),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased (Trap|Mine|Totem|Brand|Channelling|Retaliation) Damage$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const val = Number(m[1]);
      if (kind === 'totem') return [mkMod('Damage', 'INC', val, src, 0, KeywordFlag.Totem)];
      if (kind === 'trap') return [mkMod('Damage', 'INC', val, src, 0, KeywordFlag.Trap)];
      if (kind === 'mine') return [mkMod('Damage', 'INC', val, src, 0, KeywordFlag.Mine)];
      if (kind === 'channelling') {
        return [{ ...mkMod('Damage', 'INC', val, src), tags: [{ type: 'SkillType', skillType: 'Channel' }] }];
      }
      return [{ ...mkMod('Damage', 'INC', val, src), tags: [{ type: 'SkillType', skillType: capFirst(kind) }] }];
    },
  },
  {
    pattern: /^(Retaliation|Channelling|Brand|Totem|Trap|Mine) Skills deal (\d+)% increased Damage$/i,
    build: (m, src) => {
      const kind = m[1]!.toLowerCase();
      const val = Number(m[2]);
      if (kind === 'totem') return [mkMod('Damage', 'INC', val, src, 0, KeywordFlag.Totem)];
      if (kind === 'trap') return [mkMod('Damage', 'INC', val, src, 0, KeywordFlag.Trap)];
      if (kind === 'mine') return [mkMod('Damage', 'INC', val, src, 0, KeywordFlag.Mine)];
      if (kind === 'channelling') {
        return [{ ...mkMod('Damage', 'INC', val, src), tags: [{ type: 'SkillType', skillType: 'Channel' }] }];
      }
      return [{ ...mkMod('Damage', 'INC', val, src), tags: [{ type: 'SkillType', skillType: capFirst(kind) }] }];
    },
  },
  {
    pattern: /^Exerted Attacks deal (\d+)% (increased|more|less) Damage$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const val = kind === 'less' ? -Number(m[1]) : Number(m[1]);
      return [mkMod('ExertIncrease', kind === 'increased' ? 'INC' : 'MORE', val, src, ModFlag.Attack)];
    },
  },
  {
    pattern: /^Minions deal (\d+)% increased Damage while you are affected by a Herald$/i,
    build: (m, src) => [mkMod('MinionDamage', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Minions have (\d+)% increased (Attack|Cast) Speed$/i,
    build: (m, src) => [
      mkMod('MinionSpeed', 'INC', Number(m[1]), src, m[2]!.toLowerCase() === 'attack' ? ModFlag.Attack : ModFlag.Spell),
    ],
  },
  {
    pattern: /^Minions have (\d+)% increased Critical (?:Strike|Hit) Chance$/i,
    build: (m, src) => [mkMod('MinionCritChance', 'INC', Number(m[1]), src, 0, KeywordFlag.Minion)],
  },
  {
    pattern: /^Minions have \+(\d+)% to Critical Strike Multiplier$/i,
    build: (m, src) => [mkMod('MinionCritMultiplier', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions Regenerate (\d+(?:\.\d+)?)% of (?:maximum )?Life per second$/i,
    build: (m, src) => [mkMod('MinionLifeRegenPercent', 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion)],
  },
  {
    pattern: /^Minions have \+(\d+)% to (Chaos|Fire|Cold|Lightning) Resistance$/i,
    build: (m, src) => [mkMod(`Minion${capFirst(m[2]!)}Resist`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions have \+(\d+)% to all Elemental Resistances$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      return [
        mkMod('MinionFireResist', 'BASE', v, src),
        mkMod('MinionColdResist', 'BASE', v, src),
        mkMod('MinionLightningResist', 'BASE', v, src),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Minion Duration$/i,
    build: (m, src) => [mkMod('MinionDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+)% of Wand Physical Damage as Extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => [mkMod(`PhysicalDamageGainAs${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src, ModFlag.Wand)],
  },
  {
    pattern: /^Socketed (?:Gems|Skills) deal Double Damage$/i,
    build: (_, src, opts) => [{ ...mkMod('DoubleDamageChance', 'BASE', 100, src), tags: [makeSocketedInTag(src, opts?.slotName)] }],
  },
  {
    pattern: /^Socketed Vaal (?:Gems|Skills) (?:deal|have) (\d+)% (more|less) Damage$/i,
    build: (m, src, opts) => [
      {
        ...mkMod('Damage', 'MORE', (m[2]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[1]), src),
        tags: [makeSocketedInTag(src, opts?.slotName), { type: 'SkillType' as const, skillType: 'Vaal' }],
      },
    ],
  },
  {
    pattern: /^Socketed (?:Gems|Skills) deal (\d+)% (more|less) (Elemental |Attack |Spell |Physical |Fire |Cold |Lightning |Chaos |Melee |Projectile |Area )?Damage( over Time)?$/i,
    build: (m, src, opts) => {
      const val = (m[2]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[1]);
      const kind = (m[3] ?? '').trim().toLowerCase();
      const isDot = Boolean(m[4]);
      let statName = 'Damage';
      let flag = isDot ? ModFlag.Dot : 0;
      if (
        kind === 'elemental' ||
        kind === 'physical' ||
        kind === 'fire' ||
        kind === 'cold' ||
        kind === 'lightning' ||
        kind === 'chaos'
      ) {
        statName = `${capFirst(kind)}Damage`;
      } else if (kind === 'attack') {
        flag |= ModFlag.Attack;
      } else if (kind === 'spell') {
        flag |= ModFlag.Spell;
      } else if (kind === 'melee') {
        flag |= ModFlag.Melee;
      } else if (kind === 'projectile') {
        flag |= ModFlag.Projectile;
      } else if (kind === 'area') {
        flag |= ModFlag.Area;
      }
      return [{ ...mkMod(statName, 'MORE', val, src, flag), tags: [makeSocketedInTag(src, opts?.slotName)] }];
    },
  },

  // =========================================================================
  // 5. Defences, Block, Suppression, Reservation, Flasks & Recovery
  // =========================================================================
  {
    pattern: /^Dual Wielding does not inherently grant chance to Block Attack Damage$/i,
    build: (_, src) => [mkMod('NoInherentBlock', 'FLAG', true, src)],
  },
  {
    pattern: /^Inherent Block bonus from Dual Wielding is Doubled\b([\s\S]*)$/i,
    build: (m, src) => {
      const remainder = m[1]!.replace(/^[\s.,;]*(?:and\s+)?/i, '').trim();
      const doubled = mkMod('DoubledInherentDualWieldingBlock', 'FLAG', true, src);
      if (!remainder) return [doubled];
      const clauseMods = parsePoe1ExtraModLine(remainder, src);
      return [doubled, ...(clauseMods.length ? clauseMods : parseModCompositional(remainder, src, { game: 'poe1' }))];
    },
  },
  {
    pattern: /^([+-]\d+)% to maximum Chance to Block Attack(?: Damage)? and Spell Damage$/i,
    build: (m, src) => [
      mkMod('BlockChanceMax', 'BASE', Number(m[1]), src),
      mkMod('SpellBlockChanceMax', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^\+?(\d+)% Chance to Block (Attack|Spell) Damage while (holding a Shield|Dual Wielding|wielding a Staff|Dual Wielding or holding a Shield|holding a Shield or Dual Wielding|holding a Staff or Shield)$/i,
    build: (m, src) => {
      const cond = m[3]!.toLowerCase();
      const varName =
        cond.includes('dual') && cond.includes('shield')
          ? 'DualWielding|UsingShield'
          : cond.includes('staff') && cond.includes('shield')
            ? 'UsingStaff|UsingShield'
            : cond.includes('dual')
              ? 'DualWielding'
              : cond.includes('shield')
                ? 'UsingShield'
                : 'UsingStaff';
      return [
        {
          ...mkMod(m[2]!.toLowerCase() === 'spell' ? 'SpellBlockChance' : 'BlockChance', 'BASE', Number(m[1]), src),
          tags: [{ type: 'Condition', var: varName }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% Chance to Block (Attack|Spell) Damage$/i,
    build: (m, src) => [
      mkMod(m[2]!.toLowerCase() === 'spell' ? 'SpellBlockChance' : 'BlockChance', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^\+(\d+)% to maximum Chance to Block (Attack|Spell) Damage$/i,
    build: (m, src) => [
      mkMod(m[2]!.toLowerCase() === 'spell' ? 'SpellBlockChanceMax' : 'BlockChanceMax', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^\+(\d+)% (?:to )?(?:all )?Elemental Resistances while (holding a Shield|Dual Wielding|wielding a Staff)$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const cond = m[2]!.toLowerCase();
      const varName = cond.includes('dual') ? 'DualWielding' : cond.includes('shield') ? 'UsingShield' : 'UsingStaff';
      const tags: ModTag[] = [{ type: 'Condition', var: varName }];
      return [
        { ...mkMod('FireResist', 'BASE', v, src), tags },
        { ...mkMod('ColdResist', 'BASE', v, src), tags },
        { ...mkMod('LightningResist', 'BASE', v, src), tags },
      ];
    },
  },
  {
    pattern: /^\+(\d+)% to all Elemental Resistances and maximum Elemental Resistances while affected by a Non-Vaal Guard Skill$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const tags: ModTag[] = [{ type: 'Condition', var: 'AffectedByNonVaalGuardSkill' }];
      return [
        { ...mkMod('FireResist', 'BASE', v, src), tags },
        { ...mkMod('ColdResist', 'BASE', v, src), tags },
        { ...mkMod('LightningResist', 'BASE', v, src), tags },
        { ...mkMod('FireResistMax', 'BASE', v, src), tags },
        { ...mkMod('ColdResistMax', 'BASE', v, src), tags },
        { ...mkMod('LightningResistMax', 'BASE', v, src), tags },
      ];
    },
  },
  {
    pattern: /^(\d+)% additional Physical Damage Reduction while affected by a Non-Vaal Guard Skill$/i,
    build: (m, src) => [
      {
        ...mkMod('PhysDamageReduction', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'AffectedByNonVaalGuardSkill' }],
      },
    ],
  },
  {
    pattern: /^Banners also grant \+(\d+)% to all Elemental Resistances to you and (?:nearby )?Allies$/i,
    build: (m, src) => [mkMod('BannerBonusAllEleResist', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Defences$/i,
    build: (m, src) => {
      const v = m[2]!.toLowerCase() === 'reduced' ? -Number(m[1]) : Number(m[1]);
      return [
        mkMod('Armour', 'INC', v, src),
        mkMod('Evasion', 'INC', v, src),
        mkMod('EnergyShield', 'INC', v, src),
        mkMod('Ward', 'INC', v, src),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased (Energy Shield|Armour|Evasion(?: Rating)?|Defences|Armour and Evasion|Armour and Energy Shield|Evasion and Energy Shield) from Equipped (Shield|Body Armour|Helmet|Boots|Gloves)$/i,
    build: (m, src) => {
      const slot = m[3]!.replace(/\s+/g, '');
      const stat = m[2]!.replace(/\s+/g, '');
      return [mkMod(`${slot}${stat}Inc`, 'INC', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:(Mana|Life|Spirit) )?Reservation Efficiency(?: of (Skills|Mana|Aura Skills|Herald Skills|Curse Aura Skills|Skills that throw Mines|Mine Skills))?$/i,
    build: (m, src) => {
      const scope = m[4]?.toLowerCase();
      const resource = m[3] ?? (scope === 'mana' ? 'Mana' : '');
      const { type, value } = signedVal(m[1]!, m[2]!);
      const keywords = scope === 'mine skills' || scope === 'skills that throw mines' ? KeywordFlag.Mine : 0;
      const mod = mkMod(`${capFirst(resource)}ReservationEfficiency`, type, value, src, 0, keywords);
      switch (scope) {
        case 'aura skills':
          return [{ ...mod, tags: [{ type: 'SkillType', skillType: 'Aura' }] }];
        case 'herald skills':
          return [{ ...mod, tags: [{ type: 'SkillType', skillType: 'Herald' }] }];
        case 'curse aura skills':
          return [{ ...mod, tags: [{ type: 'SkillType', skillType: 'Aura' }, { type: 'SkillType', skillType: 'Hex' }] }];
        default:
          return [mod];
      }
    },
  },
  {
    pattern: /^(\d+)% of Physical Damage from Hits taken as (Fire|Cold|Lightning|Chaos)(?: Damage)?$/i,
    build: (m, src) => [mkMod(`PhysicalDamageTakenAs${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Area of Effect(?: while wielding a Staff)?$/i,
    build: (m, src) => [mkMod('AreaOfEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Area of Effect of (Aura|Hex|Curse|Brand|Warcry|Banner) Skills$/i,
    build: (m, src) => [mkMod('AreaOfEffect', 'INC', Number(m[1]), src, 0, elementKeywordFlag(m[2]))],
  },
  {
    pattern: /^(Melee|Spell|Warcry|Banner|Retaliation) Skills have (\d+)% increased Area of Effect$/i,
    build: (m, src) => {
      const k = m[1]!.toLowerCase();
      const flag = k === 'melee' ? ModFlag.Melee : k === 'spell' ? ModFlag.Spell : 0;
      return [mkMod('AreaOfEffect', 'INC', Number(m[2]), src, flag, elementKeywordFlag(k))];
    },
  },
  {
    pattern: /^(\d+)% increased (?:Skill Effect )?Duration$/i,
    build: (m, src) => [mkMod('Duration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Energy Shield Recharge Rate$/i,
    build: (m, src) => [mkMod('EnergyShieldRecharge', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% faster start of Energy Shield Recharge$/i,
    build: (m, src) => [mkMod('EnergyShieldRechargeFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Flask Effect Duration$/i,
    build: (m, src) => [mkMod('FlaskDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Flask Charges gained$/i,
    build: (m, src) => [mkMod('FlaskChargesGained', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Charge Recovery$/i,
    build: (m, src) => [mkMod('FlaskChargeRecovery', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Life|Mana) Recovery from Flasks$/i,
    build: (m, src) => [mkMod(`Flask${capFirst(m[2]!)}Recovery`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Flasks applied to you have (\d+)% increased Effect$/i,
    build: (m, src) => [mkMod('FlaskEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased effect$/i,
    build: (m, src) => [mkMod('LocalFlaskEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Tinctures applied to you have (\d+)% increased Effect$/i,
    build: (m, src) => [mkMod('TinctureEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(?:Tinctures applied to you have )?(\d+)% (less|more|reduced|increased) Mana Burn rate$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('ManaBurnRate', type, value, src)];
    },
  },
  {
    pattern: /^The first (\d+) Mana Burn applied to you have no effect$/i,
    build: (m, src) => [mkMod('EffectiveManaBurnStacks', 'BASE', -Number(m[1]), src)],
  },
  {
    pattern: /^Tinctures deactivate when you have (\d+) or more Mana Burn$/i,
    build: (m, src) => [mkMod('MaxManaBurnStacks', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Tinctures have (\d+)% increased Effect while at or above (\d+) stacks of Mana Burn$/i,
    build: (m, src) => [{
      ...mkMod('TinctureEffect', 'INC', Number(m[1]), src),
      tags: [{ type: 'MultiplierThreshold', var: 'ManaBurnAndWeepingWoundsStacks', threshold: Number(m[2]) }],
    }],
  },
  {
    pattern: /^Can['’]t use Flask in Fifth Slot$/i,
    build: (_, src) => [mkMod('CannotUseFlaskInFifthSlot', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:(?:\d+% chance to )?Gain Alchemist['’]s Genius when you use a Flask|Grant Alchemist['’]s Genius when Flasks are used)$/i,
    build: (_, src) => [mkMod('CanHaveAlchemistGenius', 'FLAG', true, src)],
  },
  {
    pattern: /^Socketed (?:Skill )?Gems get a (\d+)% (?:Cost & Reservation|Mana) Multiplier$/i,
    build: (m, src, opts) => [
      { ...mkMod('SocketedCostAndReservationMultiplier', 'BASE', Number(m[1]), src), tags: [makeSocketedInTag(src, opts?.slotName)] },
    ],
  },
  {
    pattern: /^Socketed (?:Skill )?Gems (?:Reserve No Mana|have no Reservation)$/i,
    build: (_, src, opts) => [
      { ...mkMod('SocketedNoReservation', 'FLAG', true, src), tags: [makeSocketedInTag(src, opts?.slotName)] },
    ],
  },
  {
    pattern: /^Gain an? (Endurance|Frenzy|Power) Charge every (\d+(?:\.\d+)?) seconds?$/i,
    build: (m, src) => {
      const seconds = Number(m[2]);
      if (seconds <= 0) return [];
      const charge = capFirst(m[1]!);
      return [
        mkMod(`${charge}ChargeGenerationPerSec`, 'BASE', 1 / seconds, src),
        mkMod(`Condition:CanGain${charge}Charges`, 'FLAG', true, src),
      ];
    },
  },
  {
    // Keep item curse metadata together for the Hit or Block trigger.
    pattern: /^(?:Curse Enemies with|Inflict) ((?:Level \d+ )?(?:Vulnerability|Temporal Chains|Flammability|Frostbite|Conductivity|Elemental Weakness|Despair|Enfeeble|Punishment|Silence|(?:Alchemist|Poacher|Assassin|Sniper|Warlord)['’]s Mark)) on (Hit|Block)(?:,? with (\d+)% (increased|reduced) Effect)?$/i,
    build: (m, src) => {
      const effect = m[3] ? `, with ${m[3]}% ${m[4]!.toLowerCase()} Effect` : '';
      return [mkMod(`CurseOn${capFirst(m[2]!)}`, 'LIST', m[1]! + effect, src)];
    },
  },
  {
    pattern: /^(\d+)% additional Elemental Resistances during Effect$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      return [
        mkMod('FireResist', 'BASE', v, src),
        mkMod('ColdResist', 'BASE', v, src),
        mkMod('LightningResist', 'BASE', v, src),
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:(Mana|Life) )?Cost Efficiency(?: of (Attacks|Spells|Skills|Curse Skills|Link Skills))?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const scope = m[4]?.toLowerCase();
      const flags = scope === 'attacks' ? ModFlag.Attack : scope === 'spells' ? ModFlag.Spell : 0;
      const keywords = scope === 'curse skills' ? KeywordFlag.Curse : 0;
      const mod = mkMod(`${capFirst(m[3] ?? '')}CostEfficiency`, type, value, src, flags, keywords);
      return scope === 'link skills' ? [{ ...mod, tags: [{ type: 'SkillType', skillType: 'Link' }] }] : [mod];
    },
  },
  {
    pattern: /^Non-Channelling Skills have ([+-]?\d+) to Total Mana Cost$/i,
    build: (m, src) => [mkMod('ManaCost', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% of Damage taken Recouped as (Life|Mana|Energy Shield)$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}Recoup`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased total Recovery per second from (Life|Mana|Energy Shield) Leech$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}LeechRate`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Maximum total Mana Recovery per second from Leech$/i,
    build: (m, src) => [mkMod('ManaMaxLeechRateInc', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of (?:Physical )?Attack Damage Leeched as (Life|Mana|Energy Shield)$/i,
    build: (m, src) => [
      mkMod(`${m[2]!.toLowerCase() === 'energy shield' ? 'Es' : capFirst(m[2]!)}Leech`, 'BASE', Number(m[1]), src, ModFlag.Attack),
    ],
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?) Mana per second$/i,
    build: (m, src) => [mkMod('ManaRegen', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+) (Life|Mana|Energy Shield) per Enemy Killed$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}OnKill`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(?:Gain|Grants) (\d+) (Life|Mana|Energy Shield) per Enemy Hit(?: with Attacks)?$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}OnHit`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Recover (\d+)% of (Life|Mana|Energy Shield) on Kill$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}OnKillPercent`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Action Speed$/i,
    build: (m, src) => [mkMod('ActionSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Movement Speed while (Dual Wielding|holding a Shield|wielding a Staff)$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'INC', Number(m[1]), src)],
  },

  // =========================================================================
  // 6. Ailments, DoT Multipliers & Penetration
  // =========================================================================
  {
    pattern: /^\+(\d+)% to Damage over Time Multiplier for (Poison|Bleeding|Ignite|Fire|Cold|Chaos|Physical)$/i,
    build: (m, src) => {
      const k = capFirst(m[2]!);
      const name = k === 'Poison' || k === 'Chaos' ? 'ChaosDotMultiplier' :
                   k === 'Bleeding' || k === 'Physical' ? 'PhysicalDotMultiplier' :
                   k === 'Ignite' || k === 'Fire' ? 'FireDotMultiplier' : 'ColdDotMultiplier';
      return [mkMod(name, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^\+(\d+)% to (Fire|Cold|Chaos|Physical) Damage over Time Multiplier with (Attack|Spell|Bow) Skills$/i,
    build: (m, src) => {
      const kind = m[3]!.toLowerCase();
      const f = ModFlag.Dot | (kind === 'bow' ? ModFlag.Bow : 0);
      const kw = kind === 'spell' ? KeywordFlag.Spell : kind === 'attack' ? KeywordFlag.Attack : 0;
      return [mkMod(`${capFirst(m[2]!)}DotMultiplier`, 'BASE', Number(m[1]), src, f, kw)];
    },
  },
  {
    pattern: /^\+(\d+)% to Damage Over Time Multiplier with (Spell|Attack|Bow) Skills$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const f = ModFlag.Dot | (kind === 'bow' ? ModFlag.Bow : 0);
      const kw = kind === 'spell' ? KeywordFlag.Spell : kind === 'attack' ? KeywordFlag.Attack : 0;
      return [mkMod('DotMultiplier', 'BASE', Number(m[1]), src, f, kw)];
    },
  },
  {
    pattern: /^(\d+)% increased Damage Over Time with (Bow|Spell|Attack) Skills$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const f = ModFlag.Dot | (kind === 'bow' ? ModFlag.Bow : 0);
      const kw = kind === 'spell' ? KeywordFlag.Spell : kind === 'attack' ? KeywordFlag.Attack : 0;
      return [mkMod('DotDamage', 'INC', Number(m[1]), src, f, kw)];
    },
  },
  {
    pattern: /^(\d+)% increased Damage with (Poison|Bleeding|Ailments from Attack Skills)$/i,
    build: (m, src) => [mkMod('DotDamage', 'INC', Number(m[1]), src, ModFlag.Ailment,
      m[2]!.toLowerCase() === 'poison' ? KeywordFlag.Poison :
        m[2]!.toLowerCase() === 'bleeding' ? KeywordFlag.Bleed : KeywordFlag.Attack)],
  },
  {
    pattern: /^(\d+)% increased Damage with Hits and Ailments against Marked Enemy$/i,
    build: (m, src) => [mkMod('Damage', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Attacks have (\d+)% chance to cause Bleeding$/i,
    build: (m, src) => [mkMod('BleedChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^Attacks have (\d+)% chance to Ignite$/i,
    build: (m, src) => [mkMod('IgniteChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% chance to cause Bleeding on Hit$/i,
    build: (m, src) => [mkMod('BleedChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Poison on Hit with (Attacks|Spell Damage|Spells)$/i,
    build: (m, src) => [
      mkMod('PoisonChance', 'BASE', Number(m[1]), src, m[2]!.toLowerCase().startsWith('spell') ? ModFlag.Spell : ModFlag.Attack),
    ],
  },
  {
    pattern: /^(\d+)% chance to Ignite on Hit$/i,
    build: (m, src) => [mkMod('IgniteChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to (Freeze|Shock)$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}Chance`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Freeze, Shock and Ignite$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      return [
        mkMod('FreezeChance', 'BASE', v, src),
        mkMod('ShockChance', 'BASE', v, src),
        mkMod('IgniteChance', 'BASE', v, src),
      ];
    },
  },
  {
    pattern: /^Damage(?: with Weapons)? Penetrates (\d+)% (?:of Enemy )?(Elemental|Fire|Cold|Lightning|Chaos) Resistances?$/i,
    build: (m, src) => {
      const flags = /with Weapons/i.test(m[0]) ? ModFlag.Attack : 0;
      const v = Number(m[1]);
      const el = capFirst(m[2]!);
      if (el === 'Elemental') {
        return [
          mkMod('FirePenetration', 'BASE', v, src, flags),
          mkMod('ColdPenetration', 'BASE', v, src, flags),
          mkMod('LightningPenetration', 'BASE', v, src, flags),
        ];
      }
      return [mkMod(`${el}Penetration`, 'BASE', v, src, flags)];
    },
  },
  {
    pattern: /^(Attack|Spell) Damage Penetrates (\d+)% (?:of Enemy )?(Elemental|Fire|Cold|Lightning|Chaos) Resistances?$/i,
    build: (m, src) => {
      const v = Number(m[2]);
      const flag = m[1]!.toLowerCase() === 'spell' ? ModFlag.Spell : ModFlag.Attack;
      const el = capFirst(m[3]!);
      if (el === 'Elemental') {
        return [
          mkMod('FirePenetration', 'BASE', v, src, flag),
          mkMod('ColdPenetration', 'BASE', v, src, flag),
          mkMod('LightningPenetration', 'BASE', v, src, flag),
        ];
      }
      return [mkMod(`${el}Penetration`, 'BASE', v, src, flag)];
    },
  },
  {
    pattern: /^Hits have (\d+)% chance to ignore Enemy Physical Damage Reduction$/i,
    build: (m, src) => [mkMod('EnemyPhysicalDamageReductionIgnoreChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(Attack )?Hits ignore Enemy Physical Damage Reduction$/i,
    build: (m, src) => [
      mkMod('EnemyPhysicalDamageReductionIgnoreChance', 'BASE', 100, src, m[1] ? ModFlag.Attack : 0),
    ],
  },
  {
    pattern: /^Attacks crush Enemies(?: on Hit)?$/i,
    build: (_, src) => [mkMod('CrushesEnemiesOnHit', 'FLAG', true, src, ModFlag.Attack)],
  },
  {
    pattern: /^Damaging Ailments deal damage (\d+)% Faster$/i,
    build: (m, src) => [mkMod('AilmentFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(Bleeding|Ignite|Poison) you inflict deals Damage (\d+)% Faster$/i,
    build: (m, src) => [mkMod(`${capFirst(m[1]!)}Faster`, 'INC', Number(m[2]), src)],
  },
  {
    pattern: /^(\d+)% increased (Poison|Bleeding|Ignite|Curse|Mine|Trap|Totem) Duration(?: on Enemies)?$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}Duration`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Duration of Elemental Ailments on Enemies$/i,
    build: (m, src) => [mkMod('ElementalAilmentDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Effect of (Non-Damaging Ailments|Chill|Shock|Lightning Ailments|Cold Ailments|Fire Ailments|your Marks?(?: Skills)?|Marks?(?: Skills)?|Herald Buffs on you|Consecrated Ground you create|Arcane Surge on you|Onslaught on you|Buffs granted by your Golems)$/i,
    build: (m, src) => {
      const raw = m[2]!.toLowerCase();
      let statName: string;
      if (raw.includes('mark')) statName = 'MarkEffect';
      else if (raw === 'arcane surge on you') statName = 'ArcaneSurgeEffect';
      else if (raw === 'consecrated ground you create') statName = 'ConsecratedGroundEffect';
      else if (raw === 'buffs granted by your golems') statName = 'GolemBuffEffect';
      else if (raw === 'herald buffs on you') statName = 'HeraldBuffEffect';
      else if (raw === 'onslaught on you') statName = 'OnslaughtEffect';
      else if (raw === 'shock' || raw === 'lightning ailments') statName = 'ShockEffect';
      else if (raw === 'chill' || raw === 'cold ailments') statName = 'ChillEffect';
      else if (raw === 'fire ailments') statName = 'FireAilmentEffect';
      else statName = 'NonDamagingAilmentEffect';
      return [mkMod(statName, 'INC', Number(m[1]), src)];
    },
  },

  // =========================================================================
  // 7. High-Frequency PoE 1 Tree, Utility, Totem/Trap/Mine/Warcry & Misc Rules
  // =========================================================================
  {
    pattern: /^Grants (\d+) Passive Skill Points?$/i,
    build: (m, src) => [mkMod('ExtraPoints', 'BASE', Number(m[1]), src)],
  },
  {
    // Historical passive tree contract stores fractional metres in MeleeWeaponRange.
    pattern: /^\+(0\.\d+) metres to Melee Strike Range$/i,
    build: (m, src) => [mkMod('MeleeWeaponRange', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) (metres? )?to Melee Strike Range$/i,
    build: (m, src) => ['MeleeWeaponRange', 'UnarmedRange'].map(name =>
      mkMod(name + (m[2] ? 'Metre' : ''), 'BASE', Number(m[1]), src)),
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) (metres? )?to Weapon Range$/i,
    build: (m, src) => [mkMod(m[2] ? 'WeaponRangeMetre' : 'WeaponRange', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) (?:(metres? )to )?Weapon Range per 10% Quality$/i,
    build: (m, src) => [mkMod('AlternateQualityLocalWeaponRangePer10Quality', 'BASE', Number(m[1]) * (m[2] ? 10 : 1), src)],
  },
  {
    pattern: /^Rejuvenation Totem also grants Mana Regeneration equal to 15% of its Life Regeneration$/i,
    build: (_, src) => [mkMod('Condition:RejuvenationTotemManaRegen', 'FLAG', true, src)],
  },
  {
    pattern: /^Aspect of the Spider can inflict Spider's Web on Enemies an additional time$/i,
    build: (_, src) => [{ ...mkMod('Multiplier:SpiderWebApplyStackMax', 'BASE', 1, src),
      tags: [{ type: 'SkillName', skillName: 'Aspect of the Spider' }] }],
  },
  {
    pattern: /^With a Searching Eye Jewel socketed, Maim Enemies for \d+ seconds on Hit with Attacks$/i,
    build: (_, src) => [{ ...mkMod('Condition:Maimed', 'FLAG', true, src, ModFlag.Attack), target: 'enemy',
      tags: [{ type: 'Condition', var: 'HaveSearchingEyeJewelIn{SlotName}' }] }],
  },
  {
    pattern: /^(\d+)% increased Projectile Speed$/i,
    build: (m, src) => [mkMod('ProjectileSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Totem Placement speed$/i,
    build: (m, src) => [mkMod('TotemPlacementSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Totem Life$/i,
    build: (m, src) => [mkMod('TotemLife', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Totems gain \+(\d+)% to all Elemental Resistances$/i,
    build: (m, src) => [mkMod('TotemElementalResist', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Attacks used by Totems have (\d+)% increased Attack Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack, KeywordFlag.Totem)],
  },
  {
    pattern: /^Spells Cast by Totems have (\d+)% increased Cast Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell, KeywordFlag.Totem)],
  },
  {
    pattern: /^(\d+)% increased Trap and Mine Throwing Speed$/i,
    build: (m, src) => [
      mkMod('TrapThrowingSpeed', 'INC', Number(m[1]), src, 0, KeywordFlag.Trap),
      mkMod('MineLayingSpeed', 'INC', Number(m[1]), src, 0, KeywordFlag.Mine),
    ],
  },
  {
    pattern: /^(\d+)% increased (Trap|Mine) Throwing Speed$/i,
    build: (m, src) => {
      const isMine = m[2]!.toLowerCase() === 'mine';
      return [
        mkMod(
          isMine ? 'MineLayingSpeed' : 'TrapThrowingSpeed',
          'INC',
          Number(m[1]),
          src,
          0,
          isMine ? KeywordFlag.Mine : KeywordFlag.Trap,
        ),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Trap Trigger Area of Effect$/i,
    build: (m, src) => [mkMod('TrapTriggerAreaOfEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Mines have (\d+)% increased Detonation Speed$/i,
    build: (m, src) => [mkMod('MineDetonationSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Warcry (Buff Effect|Duration|Cooldown Recovery Rate|Speed)$/i,
    build: (m, src) => [mkMod(`Warcry${m[2]!.replace(/\s+/g, '')}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(Banner|Brand|Curse|Mark|Link|Guard|Retaliation) Skills have (\d+)% increased (Duration|Cast Speed|Speed|Cooldown Recovery Rate|Aura Effect|Buff Effect)$/i,
    build: (m, src) => {
      const skillKind = capFirst(m[1]!);
      const statKind = m[3]!.replace(/\s+/g, '');
      if (skillKind === 'Retaliation' && statKind === 'CooldownRecoveryRate') {
        return [
          {
            ...mkMod('CooldownRecovery', 'INC', Number(m[2]), src),
            tags: [{ type: 'SkillType', skillType: 'Retaliation' }],
          },
        ];
      }
      return [mkMod(`${skillKind}${statKind}`, 'INC', Number(m[2]), src)];
    },
  },
  {
    pattern: /^(\d+)% increased Cooldown Recovery Rate (?:of|for) (Movement|Stance|Travel) Skills$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}CooldownRecovery`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Brand Recall has (\d+)% increased Cooldown Recovery Rate$/i,
    build: (m, src) => [mkMod('BrandRecallCooldownRecovery', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Brand Attachment range$/i,
    build: (m, src) => [mkMod('BrandAttachmentRange', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Stun and Block Recovery$/i,
    build: (m, src) => [mkMod('StunRecovery', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Block Recovery$/i,
    build: (m, src) => [mkMod('BlockRecovery', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Stun Duration(?: with .+)? on Enemies$/i,
    build: (m, src) => [mkMod('EnemyStunDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Stun Threshold$/i,
    build: (m, src) => [mkMod('StunThreshold', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Avoid (being Stunned|Elemental Ailments|being Poisoned|Bleeding|being Chilled|being Frozen|being Shocked|being Ignited)$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const kind = m[2]!.toLowerCase();
      if (kind === 'being chilled') return [mkMod('AvoidChill', 'BASE', v, src)];
      if (kind === 'being shock' || kind === 'being shocked') return [mkMod('AvoidShock', 'BASE', v, src)];
      if (kind === 'elemental ailments') return [mkMod('AvoidElementalAilments', 'BASE', v, src)];
      return [mkMod('AvoidAilmentOrStun', 'BASE', v, src)];
    },
  },
  {
    pattern: /^Cannot be Stunned$/i,
    build: (_, src) => [mkMod('StunImmune', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% chance to Ignore Stuns while Casting$/i,
    build: (m, src) => [mkMod('IgnoreStunsWhileCasting', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+) Rage on Melee Hit$/i,
    build: (m, src) => [mkMod('RageOnMeleeHit', 'BASE', Number(m[1]), src),
      mkMod('Condition:CanGainRage', 'FLAG', true, src)],
  },
  {
    pattern: /^Inherent loss of Rage is (\d+)% slower$/i,
    build: (m, src) => [mkMod('RageLossSlower', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Endurance|Frenzy|Power) Charge Duration$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}ChargeDuration`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to maximum number of Summoned (Totems|Golems|Zombies|Skeletons|Spectres|Raging Spirits)$/i,
    build: (m, src) => {
      const singular = m[2]!.replace(/\s+/g, '').replace(/s$/i, '');
      return [mkMod(`Active${singular}Limit`, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^Attack Skills have \+(\d+) to maximum number of Summoned Ballista Totems$/i,
    build: (m, src) => [mkMod('ActiveBallistaTotemsLimit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You can apply an additional Curse$/i,
    build: (_, src) => [
      mkMod('EnemyCurseLimit', 'BASE', 1, src),
      mkMod('WhispersOfDoom', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^\+(\d+) to maximum (Fortification|Valour)$/i,
    build: (m, src) => [mkMod(`Max${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Valour gained|Elusive Effect|Blind Effect|Effect of Blind(?: from Melee Weapons)?|Light Radius|Mirage Archer Duration)$/i,
    build: (m, src) => [
      mkMod(
        /^(?:blind effect|effect of blind(?: from melee weapons)?)$/i.test(m[2]!.trim())
          ? 'EnemyBlindEffect'
          : m[2]!
              .trim()
              .split(/\s+/)
              .map((w) => capFirst(w))
              .join(''),
        'INC',
        Number(m[1]),
        src,
      ),
    ],
  },
  {
    pattern: /^\+?(\d+)% to Item Rarity$/i,
    build: (m, src) => [mkMod('LootRarity', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Rarity|Quantity) of Items found$/i,
    build: (m, src) => [mkMod(`Loot${capFirst(m[2]!)}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to gain (?:a |an )?(Power|Frenzy|Endurance|Power, Frenzy or Endurance) Charge (?:on Kill|on Critical Strike|when you Block|when you are Hit)$/i,
    build: (m, src) => [mkMod('ChargeGainChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to gain Phasing for \d+ seconds on Kill$/i,
    build: (m, src) => [mkMod('PhasingOnKillChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to (?:Blind Enemies on Hit(?: with Attacks)?|Knock Enemies Back on hit|double Stun Duration)$/i,
    build: (m, src) => [mkMod('CombatUtilityChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Retaliation Skills become Usable for (\d+)% longer$/i,
    build: (m, src) => [mkMod('RetaliationUsableDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot take Reflected (Elemental|Physical) Damage$/i,
    build: (m, src) => [mkMod(`${capFirst(m[1]!)}ReflectImmune`, 'FLAG', true, src)],
  },
  {
    pattern: /^Enemies Hindered by you take (\d+)% increased Chaos Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('ChaosDamageTaken', 'INC', Number(m[1]), src),
        target: 'enemy' as const,
        tags: [{ type: 'Condition' as const, var: 'EnemyHindered' }],
      },
    ],
  },
  // Wave 4P: Slayer Headsman on-kill Attack/Cast/Movement Speed
  {
    pattern: /^Gain (\d+)% increased (Attack|Cast|Movement) Speed for \d+ seconds when you Kill a Rare or Unique Enemy$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const val = Number(m[1]);
      const cond = { type: 'Condition' as const, var: 'KilledRareOrUniqueRecently' };
      if (kind === 'movement') {
        return [{ ...mkMod('MovementSpeed', 'INC', val, src), tags: [cond] }];
      }
      return [
        {
          ...mkMod('Speed', 'INC', val, src, kind === 'attack' ? ModFlag.Attack : ModFlag.Spell),
          tags: [cond],
        },
      ];
    },
  },
  {
    pattern: /^Gain (\d+)% increased (Attack|Cast|Movement) Speed for \d+ seconds when you Kill an Enemy$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const val = Number(m[1]);
      const cond = { type: 'Condition' as const, var: 'KilledRecently' };
      if (kind === 'movement') {
        return [{ ...mkMod('MovementSpeed', 'INC', val, src), tags: [cond] }];
      }
      return [
        {
          ...mkMod('Speed', 'INC', val, src, kind === 'attack' ? ModFlag.Attack : ModFlag.Spell),
          tags: [cond],
        },
      ];
    },
  },
  // Wave 4P: Dismembering (Maim on Crit with Attacks) & Badge of the Brotherhood
  {
    pattern: /^(\d+)% chance to Maim Enemies on Critical Strike with Attacks$/i,
    build: (m, src) => [mkMod('MaimChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^Your Maximum Frenzy Charges is equal to your Maximum Power Charges$/i,
    build: (_, src) => [mkMod('MaxFrenzyEqualsMaxPower', 'FLAG', true, src)],
  },
  // Wave 4Q/4R: Eldritch Glove Exposure-on-Hit implicits (PoB 1 ModParser.lua:4393-4395):
  // Emits <El>ExposureChance + Enemy<El>Resist gated by Condition:Enemy<El>Exposure so builds
  // without Exposure enabled in Config (e.g. Elementalist EK Ignite / Vaal Flameblast) never regress.
  {
    pattern: /^Inflict (Fire|Cold|Lightning) Exposure on Hit, applying -(\d+)% to (?:Fire|Cold|Lightning) Resistance$/i,
    build: (m, src) => {
      const el = capFirst(m[1]!);
      return [
        mkMod(`${el}ExposureChance`, 'BASE', 100, src),
        {
          ...mkMod(`Enemy${el}Resist`, 'BASE', -Number(m[2]), `${src} (Exposure)`),
          tags: [{ type: 'Condition' as const, var: `Enemy${el}Exposure` }],
        },
      ];
    },
  },
  // Wave 4Q: Vaal Skill Crit Chance (Soul Catcher / Soul Ripper)
  {
    pattern: /^(\d+)% increased Critical Strike Chance with Vaal Skills(?: during effect)?$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src),
        tags: [{ type: 'SkillType' as const, skillType: 'Vaal' }],
      },
    ],
  },
  // Wave 4Q: Unnerve on Hit, Original Sin & Ralakesh's Impatience
  {
    pattern: /^(\d+)% chance to Unnerve Enemies(?: for \d+ seconds)? on Hit$/i,
    build: (m, src) => [mkMod('UnnerveOnHitChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot deal non-Chaos Damage$/i,
    build: (_, src) => [
      mkMod('DealNoPhysical', 'FLAG', true, src),
      mkMod('DealNoFire', 'FLAG', true, src),
      mkMod('DealNoCold', 'FLAG', true, src),
      mkMod('DealNoLightning', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Ward does not Break during (?:Flask )?Effect$/i,
    build: (_, src) => ['WardNotBreak', 'UnbrokenWard'].map(name => ({
      ...mkMod('Condition:' + name, 'FLAG', true, src),
      tags: [{ type: 'Condition' as const, var: 'UsingFlask' }],
    })),
  },
  {
    pattern: /^You can apply an additional Curse while at maximum Power Charges$/i,
    build: (_, src) => [{
      ...mkMod('EnemyCurseLimit', 'BASE', 1, src),
      tags: [{ type: 'StatThreshold', stat: 'PowerCharges', thresholdVar: 'PowerChargesMax' }],
    }],
  },
  {
    pattern: /^Minimum (Power|Frenzy|Endurance) Charges equal to Maximum while stationary$/i,
    build: (m, src) => [{
      ...mkMod(`Min${capFirst(m[1]!)}ChargesEqualMax`, 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'Stationary' }],
    }],
  },
  ...[['Power', 'Absorption'], ['Frenzy', 'Affliction'], ['Endurance', 'Brutal']].flatMap<ModRule>(([name, alt]) => [
    {
      pattern: new RegExp(`^Gain ${alt} Charges instead of ${name} Charges$`, 'i'),
      build: (_, src) => [mkMod(`${alt}ChargesInsteadOf${name}`, 'FLAG', true, src)],
    },
    {
      pattern: new RegExp(`^Modifiers to Minimum ${name} Charges instead apply to Minimum ${alt} Charges$`, 'i'),
      build: (_, src) => [mkMod(`Minimum${name}ChargesEqualsMinimum${alt}Charges`, 'FLAG', true, src)],
    },
    {
      pattern: new RegExp(`^Maximum ${alt} Charges is equal to Maximum ${name} Charges$`, 'i'),
      build: (_, src) => [mkMod(`Maximum${name}ChargesEqualsMaximum${alt}Charges`, 'FLAG', true, src)],
    },
  ]),
  {
    pattern: /^Count as having maximum (?:number of )?(Frenzy|Power|Endurance) Charges$/i,
    build: (m, src) => [mkMod(`CountAsMax${capFirst(m[1]!)}Charges`, 'FLAG', true, src)],
  },
  // Wave 4S: High-yield PoE 1 Mastery rules (wired directly into engine.ts)
  {
    pattern: /^Impale Damage dealt to Enemies Impaled by you ignores Enemy Physical Damage Reduction$/i,
    build: (_, src) => [mkMod('IgnoreEnemyImpalePhysicalDamageReduction', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% chance on Hitting an Enemy for all Impales on that Enemy to last for an additional Hit$/i,
    build: (m, src) => [mkMod('ImpaleAdditionalHitChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemies permanently take (\d+)% increased Damage for each second they've ever been (Frozen|Chilled) by you, up to a maximum of (\d+)%$/i,
    build: (m, src) => {
      const perSec = Number(m[1]);
      const maxPct = Number(m[3]);
      const varName = m[2]!.toLowerCase() === 'frozen' ? 'FrozenByYouSeconds' : 'ChilledByYouSeconds';
      return [
        {
          ...mkMod('EnemyDamageTaken', 'INC', perSec, src),
          tags: [{ type: 'Multiplier' as const, var: varName, limit: Math.floor(maxPct / Math.max(1, perSec)) }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% chance for Hits to deal (\d+)% of Physical Damage as Extra Damage of a random Element$/i,
    build: (m, src) => {
      const total = (Number(m[1]) * Number(m[2])) / 100;
      const each = total / 3;
      return [
        mkMod('PhysicalDamageGainAsFire', 'BASE', each, src, ModFlag.Hit),
        mkMod('PhysicalDamageGainAsCold', 'BASE', each, src, ModFlag.Hit),
        mkMod('PhysicalDamageGainAsLightning', 'BASE', each, src, ModFlag.Hit),
      ];
    },
  },
  {
    pattern: /^Each Mine applies (\d+)% increased Damage taken to Enemies (?:within \d+ metres|near it), up to (\d+)%$/i,
    build: (m, src) => {
      const perMine = Number(m[1]);
      const maxPct = Number(m[2]);
      return [
        {
          ...mkMod('EnemyDamageTaken', 'INC', perMine, src),
          tags: [{ type: 'Multiplier' as const, var: 'ActiveMines', limit: Math.floor(maxPct / Math.max(1, perMine)) }],
        },
      ];
    },
  },
  {
    pattern: /^Each Mine applies (\d+)% reduced Damage dealt to Enemies (?:within \d+ metres|near it), up to (\d+)%$/i,
    build: (m, src) => {
      const perMine = Number(m[1]);
      const maxPct = Number(m[2]);
      return [
        {
          ...mkMod('EnemyDamageDealt', 'INC', -perMine, src),
          tags: [{ type: 'Multiplier' as const, var: 'ActiveMines', limit: Math.floor(maxPct / Math.max(1, perMine)) }],
        },
      ];
    },
  },
  {
    pattern: /^(?:Modifiers to )?Chance to Avoid being Shocked (?:apply|applies) to all Elemental Ailments$/i,
    build: (_, src) => [mkMod('ShockAvoidAppliesToElementalAilments', 'FLAG', true, src)],
  },
  {
    pattern: /^Melee Hits Fortify$/i,
    build: (_, src) => [mkMod('MeleeHitsFortify', 'FLAG', true, src)],
  },
  {
    pattern: /^Counts as all One Handed Melee Weapon Types$/i,
    build: (_, src) => [mkMod('CountsAsAllOneHandedMeleeWeaponTypes', 'FLAG', true, src)],
  },
  // Wave 4T: PoE 1 Bloodline Notable ModParser Rules (aligned with upstream PoB 1 ModParser.lua:3105-3176)
  // 1. The Unseen Hand & Toad's Price (Ritualist Bloodline)
  {
    pattern: /^\+1 Ring Slot$/i,
    build: (_, src) => [mkMod('AdditionalRingSlot', 'FLAG', true, src)],
  },
  {
    pattern: /^Utility Flasks are Disabled$/i,
    build: (_, src) => [
      mkMod('UtilityFlasksDoNotApplyToPlayer', 'FLAG', true, src),
      mkMod('DisableUtilityFlasks', 'FLAG', true, src),
    ],
  },
  // 2. Conjoined Spire (Abyssal Bloodline)
  {
    pattern: /^(\d+)% less Damage taken while you have a Totem$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTaken', 'MORE', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'HaveTotem' }],
      },
    ],
  },
  {
    pattern: /^Skills used by Totems deal (\d+)% more Damage per maximum number of Summoned Totems$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'MORE', Number(m[1]), src),
        tags: [
          { type: 'PerStat' as const, stat: 'ActiveTotemLimit', div: 1 },
          { type: 'SkillType' as const, skillType: 'Totem' },
        ],
      },
    ],
  },
  {
    pattern: /^Skills used by Totems have (\d+)% more Area of Effect per maximum number of Summoned Totems$/i,
    build: (m, src) => [
      {
        ...mkMod('AreaOfEffect', 'MORE', Number(m[1]), src),
        tags: [
          { type: 'PerStat' as const, stat: 'ActiveTotemLimit', div: 1 },
          { type: 'SkillType' as const, skillType: 'Totem' },
        ],
      },
    ],
  },
  {
    pattern: /^Totems have (\d+)% more Life per maximum number of Summoned Totems$/i,
    build: (m, src) => [
      {
        ...mkMod('TotemLife', 'MORE', Number(m[1]), src),
        tags: [{ type: 'PerStat' as const, stat: 'ActiveTotemLimit', div: 1 }],
      },
    ],
  },
  // 3. Cryogenesis
  {
    pattern: /^You gain Added (Cold|Lightning) Damage instead of Added Damage of other types if (?:Dexterity|Intelligence) exceeds both other Attributes$/i,
    build: (m, src) => [mkMod(`Cryogenesis${capFirst(m[1]!)}`, 'FLAG', true, src)],
  },
  // 4. Bitter Heresy (Profane Ground -> Malediction / Chaotic Might)
  {
    pattern: /^(\d+)% chance to create Profane Ground on Critical Strike,? if Intelligence is (?:among your highest Attributes|your highest Attribute)$/i,
    build: (_, src) => [{
      ...mkMod('Condition:CreateProfaneGround', 'FLAG', true, src),
      tags: [{ type: 'Condition' as const, var: 'IntHighestAttribute' }],
    }],
  },
  {
    pattern: /^You have Consecrated Ground around you while stationary if Strength is (?:among your highest Attributes|your highest Attribute)$/i,
    build: (_, src) => [{
      ...mkMod('ConsecratedGroundWhileStationary', 'FLAG', true, src),
      tags: [{ type: 'Condition' as const, var: 'StrHighestAttribute' }],
    }],
  },
  {
    pattern: /^Create Profane Ground instead of Consecrated Ground$/i,
    build: (_, src) => [mkMod('CreateProfaneGround', 'FLAG', true, src)],
  },
  {
    pattern: /^Profane Ground you create inflicts Malediction on Enemies$/i,
    build: (_, src) => [
      mkMod('ProfaneGroundInflictsMalediction', 'FLAG', true, src),
      {
        ...mkMod('EnemyDamageTaken', 'INC', 10, src),
        tags: [{ type: 'Condition' as const, var: 'EnemyOnConsecratedGround' }],
      },
    ],
  },
  {
    pattern: /^Profane Ground you create also affects you and your Allies, granting Chaotic Might$/i,
    build: (_, src) => [
      mkMod('ProfaneGroundGrantsChaoticMight', 'FLAG', true, src),
      {
        ...mkMod('Condition:ChaoticMight', 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: 'OnConsecratedGround' }],
      },
    ],
  },
  // 5. The Vivid Cat (Mark Effect while Elusive — consumed natively by engine.ts MarkEffect)
  {
    pattern: /^(\d+)% increased Effect of your Marks while Elusive$/i,
    build: (m, src) => [
      {
        ...mkMod('MarkEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'Elusive' }],
      },
    ],
  },
  // Assassin Deathmarked (`10% increased Effect of your Marks per maximum Power Charge`)
  {
    pattern: /^(\d+)% increased Effect of your Marks per maximum (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => {
      const ch = m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1).toLowerCase();
      return [
        {
          ...mkMod('MarkEffect', 'INC', Number(m[1]), src),
          tags: [{ type: 'PerStat' as const, stat: `${ch}ChargesMax`, div: 1 }],
        },
      ];
    },
  },
  // Runegraft of the Bound & Equipped slot bonus scaling (`ModParser.lua:4744-4745`)
  {
    pattern: /^(\d+)% (increased|reduced) (?:Effect of )?Bonuses? gained from Equipped (Gloves|Boots|Quiver|Amulet|Focus)$/i,
    build: (m, src) => {
      const sign = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
      const slot = m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1).toLowerCase();
      return [mkMod(`EffectOfBonusesFrom${slot}`, 'INC', sign * Number(m[1]), src)];
    },
  },
  // 6. Umbral Army (per SRS / Zombie / Skeleton / Spectre / Phantasm)
  {
    pattern: /^(\d+)% increased Attack and Cast Speed per Summoned Raging Spirit$/i,
    build: (m, src) => {
      const val = Number(m[1]);
      const tag = { type: 'PerStat' as const, stat: 'ActiveRagingSpiritLimit', div: 1 };
      return [
        { ...mkMod('Speed', 'INC', val, src, ModFlag.Attack), tags: [tag] },
        { ...mkMod('Speed', 'INC', val, src, ModFlag.Spell), tags: [tag] },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Attack Damage per Raised Zombie$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Attack),
        tags: [{ type: 'PerStat' as const, stat: 'ActiveZombieLimit', div: 1 }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Spell Damage per Summoned Skeleton$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell),
        tags: [{ type: 'PerStat' as const, stat: 'ActiveSkeletonLimit', div: 1 }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Defences per Raised Spectre$/i,
    build: (m, src) => {
      const val = Number(m[1]);
      const tag = { type: 'PerStat' as const, stat: 'ActiveSpectreLimit', div: 1 };
      return [
        { ...mkMod('Armour', 'INC', val, src), tags: [tag] },
        { ...mkMod('Evasion', 'INC', val, src), tags: [tag] },
        { ...mkMod('EnergyShield', 'INC', val, src), tags: [tag] },
        { ...mkMod('Ward', 'INC', val, src), tags: [tag] },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Movement Speed per Summoned Phantasm$/i,
    build: (m, src) => [
      {
        ...mkMod('MovementSpeed', 'INC', Number(m[1]), src),
        tags: [{ type: 'PerStat' as const, stat: 'ActivePhantasmLimit', div: 1 }],
      },
    ],
  },
  // 7. Cannibalised Faith & Oshabi Life-Cost Added Damage
  {
    pattern: /^Spells you cast yourself gain Added Physical Damage equal to (\d+)% of Life Cost, if Life Cost is not higher than the maximum you could spend$/i,
    build: (m, src) => [mkMod('AddedPhysicalDamageFromLifeCostPct', 'BASE', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^Skills gain Added Chaos Damage equal to (\d+)% of Life Cost, if Life Cost is not higher than the maximum you could spend$/i,
    build: (m, src) => [mkMod('AddedChaosDamageFromLifeCostPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Spells Cost \+(\d+)% of Life$/i,
    build: (m, src) => [{ ...mkMod('LifeCostBase', 'BASE', Number(m[1]) / 100, src, ModFlag.Spell),
      tags: [{ type: 'PerStat', stat: 'Life', div: 1 }] }],
  },
  // 8. Enhanced Starlight & small Ward Bloodline nodes
  {
    pattern: /^(\d+)% increased Ward from Equipped Armour Items$/i,
    build: (m, src) => [mkMod('Ward', 'INC', Number(m[1]), src)],
  },
  // 9. Ghastly Gaze of the Lich
  {
    pattern: /^Unholy Might you grant also causes target's Damage to Penetrate (\d+)% Chaos Resistance$/i,
    build: (m, src) => [
      {
        ...mkMod('UnholyMightAlsoChaosPenetration', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'MultiplierThreshold:GhastlyEyeJewel:3' }],
      },
    ],
  },
  {
    pattern: /^Unholy Might you grant also applies (\d+)% increased Effect of Withered$/i,
    build: (m, src) => [
      {
        ...mkMod('UnholyMightAlsoWitherEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'MultiplierThreshold:GhastlyEyeJewel:3' }],
      },
    ],
  },
  // 10. The King's Might
  {
    pattern: /^(Grace|Hatred) has (\d+)% increased Aura Effect while at (Minimum|Maximum) Frenzy Charges$/i,
    build: (m, src) => [
      {
        ...mkMod(`AuraEffect:${capFirst(m[1]!)}`, 'INC', Number(m[2]), src),
        tags: [
          {
            type: 'Condition' as const,
            var: m[3]!.toLowerCase() === 'minimum' ? 'AtMinimumFrenzyCharges' : 'AtMaximumFrenzyCharges',
          },
        ],
      },
    ],
  },
  // 11. The Primal Owl & Unleash Seal Gain Frequency
  {
    pattern: /^Unsealed Spells gain (\d+)% more Damage each time their effects Reoccur$/i,
    build: (m, src) => [mkMod('MaxSealDamage', 'MORE', Number(m[1]), src)],
  },
  {
    pattern: /^Skills Supported by Unleash have (\d+)% increased Seal gain frequency$/i,
    build: (m, src) => [mkMod('UnleashSealGainFrequency', 'INC', Number(m[1]), src)],
  },
  // 12. Precursor's Release (Aul Bloodline)
  {
    pattern: /^Action Speed cannot be modified to below Base Value if you have Equipped Boots with no Socketed Gems$/i,
    build: (_, src) => [mkMod('PrecursorBootsActionSpeed', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot be Stunned if you have an Equipped Helmet with no Socketed Gems$/i,
    build: (_, src) => [mkMod('PrecursorHelmetStunImmune', 'FLAG', true, src)],
  },
  {
    pattern: /^Elemental Ailments cannot be inflicted on you if you have an Equipped Body Armour with no Socketed Gems$/i,
    build: (_, src) => [mkMod('PrecursorBodyAilmentImmune', 'FLAG', true, src)],
  },
  {
    pattern: /^Take no Extra Damage from Critical Strikes if you have Equipped Gloves with no Socketed Gems$/i,
    build: (_, src) => [mkMod('PrecursorGlovesNoExtraCrit', 'FLAG', true, src)],
  },
  // 13. Corruption's Embrace
  {
    pattern: /^You have (Shepherd of Souls|Everlasting Sacrifice|Sacrifice of Blood) if at least (\d+) Corrupted Items are Equipped$/i,
    build: (m, src) => [
      {
        ...mkMod(`CorruptionsEmbrace:${m[1]!.replace(/\s+/g, '')}`, 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: `MultiplierThreshold:CorruptedItem:${Number(m[2])}` }],
      },
    ],
  },
  // 14. Boon of the Mountain & Foul Pact
  {
    pattern: /^(\d+)% less Damage Taken from Damage over Time while you have Unbroken Ward$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTakenOverTime', 'MORE', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UnbrokenWard' }],
      },
    ],
  },
  {
    pattern: /^Enemies Pacified by you take (\d+)% increased Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageTaken', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemyPacified' }],
      },
    ],
  },
  // Wave 4U: Gladiator Determined Survivor, War of Attrition & Weapon Master
  {
    pattern: /^Gain (\d+)% Chance to Block from Equipped Shield instead of the Shield's value$/i,
    build: (m, src) => [mkMod('ShieldBlockOverride', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Inherent Bonuses from Dual Wielding are doubled$/i,
    build: (_, src) => [mkMod('DualWieldBonusesDoubled', 'FLAG', true, src)],
  },
  {
    pattern: /^Deal (\d+)% more Damage with Hits and Ailments to Rare and Unique Enemies for (?:each second|every (\d+) seconds?) they've ever been in your Presence, up to a maximum of (\d+)%$/i,
    build: (m, src) => {
      const perSec = Number(m[1]);
      const interval = Number(m[2] ?? 1);
      const maxPct = Number(m[3]);
      const tags = [
        { type: 'Condition' as const, var: 'EnemyRareOrUnique' },
        { type: 'Multiplier' as const, var: 'PresenceSeconds', ...(interval > 1 ? { div: interval } : {}), limit: Math.floor(maxPct / Math.max(1, perSec)) },
      ];
      return [
        { ...mkMod('Damage', 'MORE', perSec, src, ModFlag.Hit), tags },
        { ...mkMod('Damage', 'MORE', perSec, src, ModFlag.Ailment), tags },
      ];
    },
  },
  {
    pattern: /^(\d+)% more Damage with Hits and Ailments against Enemies that are on Low Life while you are wielding an Axe$/i,
    build: (m, src) => {
      const val = Number(m[1]);
      const tags = [
        { type: 'Condition' as const, var: 'EnemyLowLife' },
        { type: 'Condition' as const, var: 'UsingAxe' },
      ];
      return [
        { ...mkMod('Damage', 'MORE', val, src, ModFlag.Hit), tags },
        { ...mkMod('Damage', 'MORE', val, src, ModFlag.Ailment), tags },
      ];
    },
  },
  {
    pattern: /^(\d+)% more Accuracy Rating while wielding a Sword$/i,
    build: (m, src) => [
      {
        ...mkMod('Accuracy', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingSword' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% more Area of Effect while wielding a Mace or Sceptre$/i,
    build: (m, src) => [
      {
        ...mkMod('AreaOfEffect', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingMace' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% more Critical Strike Chance while wielding a Dagger$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingDagger' }],
      },
    ],
  },
  // Replica Heatshiver scales extra cold damage from the magnitude on the enemy,
  // rather than the player's increased effect of Shock modifiers.
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Lightning Damage as Extra Cold Damage per (\d+(?:\.\d+)?)% Shock Effect on Enemy$/i,
    build: (m, src) => [{
      ...mkMod('LightningDamageGainAsCold', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier' as const, var: 'EnemyShockEffect', div: Number(m[2]) }],
    }],
  },
  // Wave 4V: Elementalist Shaper of Storms (ShockMinimum wired natively in engine.ts:5728)
  {
    pattern: /^(\d+)% increased Damage with Non-Vaal Skills during Soul Gain Prevention$/i,
    build: (m, src) => [{
      ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'SoulGainPrevention' },
        { type: 'SkillType' as const, skillType: 'Vaal', neg: true }],
    }],
  },
  {
    pattern: /^Projectiles gain Damage as they travel farther, dealing up to (\d+)% more Damage with Hits and Ailments$/i,
    build: (m, src) => [{
      ...mkMod('Damage', 'MORE', Number(m[1]), src, 0, KeywordFlag.Hit | KeywordFlag.Ailment),
      tags: [{ type: 'Condition' as const, var: 'DistanceRamp:35:0,70:1' },
        { type: 'Condition' as const, var: 'LegacyFarShot', neg: true }],
    }],
  },
  {
    pattern: /^(\d+)% more Damage with Ignites you inflict with Hits for which the highest Damage Type is Fire$/i,
    build: (m, src) => [
      mkMod('ChecksHighestDamage', 'FLAG', true, src),
      {
        ...mkMod('IgniteDamage', 'MORE', Number(m[1]), src, ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Ignite),
        tags: [{ type: 'Condition' as const, var: 'FireIsHighestDamageType' }],
      },
    ],
  },
  {
    pattern: /^Shocks from your Hits always increase Damage taken by at least (\d+)%$/i,
    build: (m, src) => [mkMod('ShockMinimum', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Hits always Shock$/i,
    build: (_, src) => [mkMod('ShockChance', 'BASE', 100, src)],
  },
  {
    pattern: /^(\d+)% increased Area of Effect while you don't have Convergence$/i,
    build: (m, src) => [
      {
        ...mkMod('AreaOfEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'Convergence', neg: true }],
      },
    ],
  },
  {
    pattern: /^Nearby Hindered Enemies deal (\d+)% reduced Damage over Time$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageDealtOverTime', 'INC', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemyHindered' }],
      },
    ],
  },
  // Wave 4W: High-leverage PoE 1 Onslaught, Intimidate, Saboteur/Occultist/Warden Bloodline notables
  {
    pattern: /^(\d+)% increased Onslaught Effect$/i,
    build: (m, src) => [mkMod('OnslaughtEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Nearby Enemies are Intimidated$/i,
    build: (_, src) => [
      {
        ...mkMod('EnemyDamageTaken', 'INC', 10, src, ModFlag.Attack),
        tags: [{ type: 'Condition' as const, var: 'Intimidated', neg: true }],
      },
    ],
  },
  {
    pattern: /^(?:\d+% chance to )?gain Onslaught for \d+ seconds on Kill$/i,
    build: (_, src) => {
      const tags = [
        { type: 'Condition' as const, var: 'KilledRecently' },
        { type: 'Condition' as const, var: 'Onslaught', neg: true },
      ];
      return [
        { ...mkMod('Speed', 'INC', 20, src, ModFlag.Attack | ModFlag.Spell), tags },
        { ...mkMod('MovementSpeed', 'INC', 20, src), tags },
      ];
    },
  },
  {
    pattern: /^Hits have (\d+)% chance to deal (\d+)% more Area Damage$/i,
    build: (m, src) => [
      mkMod('Damage', 'MORE', (Number(m[1]) * Number(m[2])) / 100, src, ModFlag.Hit | ModFlag.Area),
    ],
  },
  {
    pattern: /^(\d+)% less Damage with Triggered Spells$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'MORE', -Number(m[1]), src, ModFlag.Spell),
        tags: [{ type: 'SkillType' as const, skillType: 'Triggered' }],
      },
    ],
  },
  {
    pattern: /^Nearby Chilled Enemies deal (\d+)% reduced Damage with Hits$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageDealt', 'INC', -Number(m[1]), src, ModFlag.Hit),
        tags: [{ type: 'Condition' as const, var: 'EnemyChilled' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% reduced Damage taken from Blinded Enemies$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTaken', 'INC', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemyBlinded' }],
      },
    ],
  },
  {
    pattern: /^Defences from Equipped Body Armour are doubled if it has no Socketed Gems$/i,
    build: (_, src) => [mkMod('OathOfTheMajiBodyArmour', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Tinctures applied to you have (\d+)% (increased|reduced) Effect|(\d+)% (increased|reduced) Tincture Effect) (?:per|for each) (Mana Burn on you|Empty Flask Slot)$/i,
    build: (m, src) => [
      {
        ...mkMod('TinctureEffect', 'INC', signedVal((m[1] ?? m[3])!, (m[2] ?? m[4])!).value, src),
        tags: [{ type: 'Multiplier', var: m[5]!.toLowerCase() === 'empty flask slot' ? 'EmptyFlaskSlot' : 'ManaBurn' }],
      },
    ],
  },
  {
    pattern: /^(?:Tinctures applied to you have (\d+)% (increased|reduced) Effect|(\d+)% (increased|reduced) Tincture Effect) while affected by (a Flask|no Flasks)$/i,
    build: (m, src) => [
      {
        ...mkMod('TinctureEffect', 'INC', signedVal((m[1] ?? m[3])!, (m[2] ?? m[4])!).value, src),
        tags: [{ type: 'Condition', var: 'UsingFlask', neg: m[5]!.toLowerCase() === 'no flasks' }],
      },
    ],
  },
  // Wave 4X: Vaal Skills (Yaomac's Accord / Soul Catcher), Roiling Tempest, Luminary, Critical Ailment DoT Multi
  {
    pattern: /^(\d+)% increased Damage with Vaal Skills(?: during effect)?$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src),
        tags: [{ type: 'SkillType' as const, skillType: 'Vaal' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Critical Strike Chance with Vaal Skills(?: during effect)?$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src),
        tags: [{ type: 'SkillType' as const, skillType: 'Vaal' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased (Attack and Cast |Attack |Cast )?Speed with Vaal Skills(?: during effect)?$/i,
    build: (m, src) => {
      const scope = (m[2] ?? '').trim().toLowerCase();
      const flags =
        scope === 'attack'
          ? ModFlag.Attack
          : scope === 'cast'
            ? ModFlag.Spell
            : ModFlag.Attack | ModFlag.Spell;
      return [
        {
          ...mkMod('Speed', 'INC', Number(m[1]), src, flags),
          tags: [{ type: 'SkillType' as const, skillType: 'Vaal' }],
        },
      ];
    },
  },
  {
    pattern: /^Cannot deal non-(Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => {
      const keep = capFirst(m[1]!);
      return (['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const)
        .filter((dt) => dt !== keep)
        .map((dt) => mkMod(`DealNo${dt}`, 'FLAG', true, src));
    },
  },
  {
    pattern: /^Your Mercenary has (\d+)% increased effect of Non-Curse Auras from Skills$/i,
    build: (m, src) => [mkMod('MercenaryAuraEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Effect of Non-Curse Auras from your Skills on Enemies$/i,
    build: (m, src) => [mkMod('EnemyAuraEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Your Mercenary and their Minions deal (\d+)% increased Damage$/i,
    build: (m, src) => [mkMod('MercenaryDamage', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+)% to Damage over Time Multiplier for Ailments from Critical Strikes$/i,
    build: (m, src) => [
      {
        ...mkMod('DotMultiplier', 'BASE', Number(m[1]), src, ModFlag.Dot, KeywordFlag.Ailment),
        tags: [{ type: 'Condition' as const, var: 'Crit' }],
      },
    ],
  },
  // Wave 4Y: Bloodline (Catarina/Farrul), Necromancer Plaguebringer, Assassin Opportunistic, Armour/Evasion 4-slot Masteries
  {
    pattern: /^Minions deal (\d+)% more Damage while they are on Low Life$/i,
    build: (m, src) => [
      {
        ...mkMod('MinionDamage', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'MinionLowLife' }],
      },
    ],
  },
  {
    pattern: /^Minions deal (\d+)% increased Damage if you have Warcried Recently$/i,
    build: (m, src) => [
      {
        ...mkMod('MinionDamage', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsedWarcryRecently' }],
      },
    ],
  },
  {
    pattern: /^Maximum number of Raised Spectres is (\d+)$/i,
    build: (m, src) => [mkMod('ActiveSpectreLimit', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^With at least one corpse within \d+ metres, Enemies within \d+ metres deal (\d+)% reduced Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageDealt', 'INC', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'NearbyCorpse' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% less Damage taken while there are at least two Rare or Unique Enemies within \d+ metres$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTaken', 'MORE', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'TwoRareOrUniqueNearby' }],
      },
    ],
  },
  {
    pattern: /^\+(\d+)% to all maximum Elemental Resistances if Equipped Helmet, Body Armour, Gloves, and Boots all have Armour$/i,
    build: (m, src) => {
      const val = Number(m[1]);
      const tags = [{ type: 'Condition' as const, var: 'AllFourArmourSlotsHaveArmour' }];
      return [
        { ...mkMod('FireResistMax', 'BASE', val, src), tags },
        { ...mkMod('ColdResistMax', 'BASE', val, src), tags },
        { ...mkMod('LightningResistMax', 'BASE', val, src), tags },
      ];
    },
  },
  {
    pattern: /^\+(\d+)% chance to Suppress Spell Damage if Equipped Helmet, Body Armour, Gloves, and Boots all have Evasion Rating$/i,
    build: (m, src) => [
      {
        ...mkMod('SpellSuppressionChance', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'AllFourArmourSlotsHaveEvasion' }],
      },
    ],
  },
  // Wave 5A: Cinderswallow Urn, Doppelganger Guise (Sane/Insane), Per-Aura/Curse Effect, Wilma's Requital, Sandstorm Visage, Coruscating Elixir
  {
    pattern: /^Enemies Ignited by you(?: during Effect)? take (\d+)% increased Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageTaken', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemyIgnited' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% less Physical and Chaos Damage taken while Sane$/i,
    build: (m, src) => {
      const val = -Number(m[1]);
      const tags = [{ type: 'Condition' as const, var: 'Insane', neg: true }];
      return [
        { ...mkMod('PhysicalDamageTaken', 'MORE', val, src), tags },
        { ...mkMod('ChaosDamageTaken', 'MORE', val, src), tags },
      ];
    },
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?)% (?:of )?Life over one second when Hit while Sane$/i,
    build: (m, src) => [{
      ...mkMod('LifeRegenPercent', 'BASE', Number(m[1]), src),
      tags: [
        { type: 'Condition', var: 'Insane', neg: true },
        { type: 'Condition', var: 'BeenHitRecently' },
      ],
    }],
  },
  {
    pattern: /^(\d+)% increased Attack and Cast Speed while Insane$/i,
    build: (m, src) => [
      {
        ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack | ModFlag.Spell),
        tags: [{ type: 'Condition' as const, var: 'Insane' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% more Damage while Insane$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'Insane' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Damage taken while Insane$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTaken', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'Insane' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% more Critical Strike Chance while Insane$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'Insane' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased ([A-Z][a-zA-Z' ]+?) (Curse|Mark) Effect$/,
    build: (m, src) => [
      mkMod(`${m[3] === 'Mark' ? 'MarkEffect' : 'CurseEffect'}:${m[2]!.trim()}`, 'INC', Number(m[1]), src),
    ],
  },
  {
    pattern: /^(\d+)% increased (Arctic Armour|Tempest Shield|Molten Shell|Steelskin|Immortal Call|Blood Rage|Righteous Fire) Buff Effect$/i,
    build: (m, src) => [mkMod(`BuffEffect:${m[2]!.trim()}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% more Minion Life$/i,
    build: (m, src) => [mkMod('MinionLife', 'MORE', Number(m[1]), src)],
  },
  {
    pattern: /^Increases and Reductions to Cast Speed apply to Attack Speed$/i,
    build: (_, src) => [mkMod('CastSpeedAppliesToAttackSpeed', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Armour from Equipped Helmet and Gloves$/i,
    build: (m, src) => [mkMod('ArmourFromHelmetAndGloves', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot deal Critical Strikes with Attacks$/i,
    build: (_, src) => [mkMod('NeverCrit', 'FLAG', true, src, ModFlag.Attack)],
  },
  {
    pattern: /^Chaos Damage taken does not bypass Energy Shield(?: during effect)?$/i,
    build: (_, src) => [mkMod('ChaosDamageDoesNotBypassES', 'FLAG', true, src)],
  },
  {
    pattern: /^Damage over Time cannot bypass your Energy Shield$/i,
    build: (_, src) => [mkMod('DotCannotBypassES', 'FLAG', true, src)],
  },
  {
    pattern: /^Damage over Time bypasses your Energy Shield$/i,
    build: (_, src) => [mkMod('DotBypassesEnergyShield', 'FLAG', true, src)],
  },
  {
    pattern: /^You are considered on Low Life while at (\d+)% of maximum Life or below instead$/i,
    build: (m, src, opts) => [
      mkMod(opts?.game === 'poe1' ? 'LowLifeThreshold' : 'LowLifePercentage', 'OVERRIDE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^(\d+)% of Non-Chaos Damage taken bypasses Energy Shield$/i,
    build: (m, src) => [mkMod('NonChaosDamageBypassesES', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You cannot have more than (\d+) Summoned Totems of the same type$/i,
    build: (m, src) => [mkMod('ActiveTotemLimit', 'MAX', Number(m[1]), src)],
  },
  // Wave 5B: Pathfinder Master Distiller (upstream PoB1 ModParser.lua:3017-3028)
  {
    pattern: /^If Diamond Flask Charges are consumed, (\d+)% increased Critical Strike Chance$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src),
        tags: [
          { type: 'SkillType' as const, skillType: 'Triggered', neg: true },
          { type: 'SkillType' as const, skillType: 'Channel', neg: true },
          { type: 'Condition' as const, var: 'HaveDiamondFlask' },
        ],
      },
    ],
  },
  {
    pattern: /^If Diamond Flask Charges are consumed, \+(\d+)% to Critical Strike Multiplier$/i,
    build: (m, src) => [
      {
        ...mkMod('CritMultiplier', 'BASE', Number(m[1]), src),
        tags: [
          { type: 'SkillType' as const, skillType: 'Triggered', neg: true },
          { type: 'SkillType' as const, skillType: 'Channel', neg: true },
          { type: 'Condition' as const, var: 'HaveDiamondFlask' },
        ],
      },
    ],
  },
  {
    pattern: /^If Bismuth Flask Charges are consumed, Penetrate (\d+)% Elemental Resistances$/i,
    build: (m, src) => [
      {
        ...mkMod('ElementalPenetration', 'BASE', Number(m[1]), src),
        tags: [
          { type: 'SkillType' as const, skillType: 'Triggered', neg: true },
          { type: 'SkillType' as const, skillType: 'Channel', neg: true },
          { type: 'Condition' as const, var: 'HaveBismuthFlask' },
        ],
      },
    ],
  },
  {
    pattern: /^If Amethyst Flask Charges are consumed, (\d+)% of Physical Damage as Extra Chaos Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('PhysicalDamageGainAsChaos', 'BASE', Number(m[1]), src),
        tags: [
          { type: 'SkillType' as const, skillType: 'Triggered', neg: true },
          { type: 'SkillType' as const, skillType: 'Channel', neg: true },
          { type: 'Condition' as const, var: 'HaveAmethystFlask' },
        ],
      },
    ],
  },
  // Wave 5C: Saboteur Demolitions Specialist (MineAuraEffect — avoids polluting global AuraEffect!), Calculated Risk (DamageIsUnlucky), Pyromaniac, Eternal Struggle
  {
    pattern: /^(\d+)% increased Effect of Auras from Mines$/i,
    build: (m, src) => [mkMod('MineAuraEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Damage with Hits is Unlucky$/i,
    build: (_, src) => [mkMod('DamageIsUnlucky', 'FLAG', true, src, ModFlag.Hit)],
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?)% of Life per [Ss]econd for each (Mine Detonated|Trap Triggered) Recently, up to (\d+(?:\.\d+)?)% per second$/i,
    build: (m, src) => [
      {
        ...mkMod('LifeRegenPercent', 'BASE', Number(m[1]), src),
        tags: [
          {
            type: 'Multiplier' as const,
            var: /mine/i.test(m[2]!) ? 'MineDetonatedRecently' : 'TrapTriggeredRecently',
            limit: Math.round(Number(m[3]) / Math.max(0.01, Number(m[1]))),
          },
        ],
      },
    ],
  },
  {
    pattern: /^Kill Enemies that have (\d+)% or lower Life on Hit if The Searing Exarch is dominant$/i,
    build: (m, src) => [
      {
        ...mkMod('CullPercent', 'MAX', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'SearingExarchDominant' }],
      },
    ],
  },
  // Wave 5D / 6L: Mine/Warcry/Impale/Minion/Spider high-frequency PoE 1 rules
  {
    pattern: /^(\d+)% increased Critical Strike Chance for each Mine Detonated(?: Recently, up to \+?(\d+)%)?$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const lim = m[2] ? Math.round(Number(m[2]) / Math.max(1, v)) : 10;
      return [
        {
          ...mkMod('CritChance', 'INC', v, src),
          tags: [{ type: 'Multiplier' as const, var: 'MineDetonatedRecently', limit: lim }],
        },
      ];
    },
  },
  {
    pattern: /^\+(\d+)% to Critical Strike Multiplier for each Mine Detonated(?: Recently, up to \+?(\d+)%)?$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const lim = m[2] ? Math.round(Number(m[2]) / Math.max(1, v)) : 10;
      return [
        {
          ...mkMod('CritMultiplier', 'BASE', v, src),
          tags: [{ type: 'Multiplier' as const, var: 'MineDetonatedRecently', limit: lim }],
        },
      ];
    },
  },
  {
    pattern: /^Warcries Exert (\d+) additional Attacks?$/i,
    build: (m, src) => [mkMod('WarcryExertCount', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Warcries Exert twice as many Attacks$/i,
    build: (_, src) => [mkMod('WarcryExertCount', 'MORE', 100, src)],
  },
  {
    pattern: /^Enemies Taunted by your Warcries take (\d+)% increased Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageTaken', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemyTaunted' }],
      },
    ],
  },
  {
    pattern: /^Skills used by Mines deal (\d+)% increased Area Damage if you Detonated a Mine Recently$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Area, KeywordFlag.Mine),
        tags: [{ type: 'Condition' as const, var: 'DetonatedMineRecently' }],
      },
    ],
  },
  {
    pattern: /^Skills used by Mines have (\d+)% increased Area of Effect if you Detonated a Mine Recently$/i,
    build: (m, src) => [
      {
        ...mkMod('AreaOfEffect', 'INC', Number(m[1]), src, 0, KeywordFlag.Mine),
        tags: [{ type: 'Condition' as const, var: 'DetonatedMineRecently' }],
      },
    ],
  },
  {
    pattern: /^Attacks Exerted by [A-Z][a-zA-Z' ]+ deal (\d+)% increased Damage$/,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Attack),
        tags: [{ type: 'Condition' as const, var: 'ExertedAttack' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Spell Critical Strike Chance per Raised Spectre$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Spell),
        tags: [{ type: 'Multiplier' as const, var: 'RaisedSpectreCount' }],
      },
    ],
  },
  {
    pattern: /^Critical Strikes with Spells inflict Impale$/i,
    build: (_, src) => [mkMod('SpellCritInflictsImpale', 'FLAG', true, src, ModFlag.Spell)],
  },
  {
    pattern: /^Increases and Reductions to Minion Damage also affect you at (\d+)% of their value$/i,
    build: (m, src) => [
      mkMod('MinionDamageAppliesToPlayer', 'FLAG', true, src),
      mkMod('MinionDamageAppliesToPlayerPct', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Enemies affected by your Spider's Webs deal (\d+)% reduced Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageDealt', 'INC', -Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemySpiderWeb' }],
      },
    ],
  },
  {
    pattern: /^Enemies affected by your Spider's Webs have -(\d+)% to All Resistances$/i,
    build: (m, src) => {
      const val = -Number(m[1]);
      const tags = [{ type: 'Condition' as const, var: 'EnemySpiderWeb' }];
      return (['Fire', 'Cold', 'Lightning', 'Chaos'] as const).map((el) => ({
        ...mkMod(`${el}Resist`, 'BASE', val, src),
        target: 'enemy' as const,
        tags,
      }));
    },
  },
  // Wave 5F: Circle of Anguish/Guilt/Fear/Nostalgia/Regret Herald Buff Effect, Stampede, Nimis, Redblade/Sione, Azadi Crest
  {
    pattern: /^(Herald of (?:Ash|Ice|Thunder|Purity|Agony)) has (\d+)% increased Buff Effect$/i,
    build: (m, src) => [mkMod(`HeraldBuffEffect:${m[1]!.trim()}`, 'INC', Number(m[2]), src)],
  },
  {
    pattern: /^Your Movement Speed is (\d+)% of its base value$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Projectiles Return to you$/i,
    build: (_, src) => [mkMod('ProjectilesReturn', 'FLAG', true, src, ModFlag.Projectile)],
  },
  {
    pattern: /^Warcries have infinite Power$/i,
    build: (_, src) => [mkMod('WarcryInfinitePower', 'FLAG', true, src)],
  },
  {
    pattern: /^Focus has (\d+)% increased Cooldown Recovery Rate$/i,
    build: (m, src) => [mkMod('CooldownRecovery:Focus', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Your Lucky or Unlucky effects use the best or worst from three rolls instead of two$/i,
    build: (_, src) => [mkMod('LuckyUsesThreeRolls', 'FLAG', true, src)],
  },
  // Wave 6A: PoE 1 3.27/3.28 Graft local-skill isolation & Foulborn unique modifiers
  {
    // Prevent "Skills used by this Graft have X% increased Cooldown Recovery Rate / Skill Effect Duration"
    // from falling through to compositionalModParser and polluting global player CooldownRecovery/Duration.
    pattern: /^Skills used by this Graft\b/i,
    build: (_, src) => [mkMod('GraftSkillLocalMod', 'FLAG', true, src)],
  },
  {
    pattern: /^Your Damage with Hits is Lucky while on Low Life$/i,
    build: (_, src) => [
      {
        ...mkMod('DamageIsLucky', 'FLAG', true, src, ModFlag.Hit),
        tags: [{ type: 'Condition' as const, var: 'LowLife' }],
      },
    ],
  },
  {
    pattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage for each Shocked Enemy you've Killed Recently$/i,
    build: (m, src) => {
      const elem = capFirst(m[3]!);
      const tags = [{ type: 'Multiplier' as const, var: 'ShockedEnemiesKilledRecently' }];
      return [
        { ...mkMod(`${elem}Min`, 'BASE', Number(m[1]), src), tags },
        { ...mkMod(`${elem}Max`, 'BASE', Number(m[2]), src), tags },
      ];
    },
  },
  {
    pattern: /^Minions have \+(\d+)% to Critical Strike Multiplier per Withered Debuff on Enemy$/i,
    build: (m, src) => [
      {
        ...mkMod('MinionCritMultiplier', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier' as const, var: 'WitheredStack' }],
      },
    ],
  },
  {
    pattern: /^Take no Extra Damage from Critical (?:Strikes|Hits)$/i,
    build: (_, src) => [mkMod('CritExtraDamageTaken', 'MORE', -100, src)],
  },
  {
    pattern: /^Take no Extra Damage from Critical Strikes if you have a Magic Ring in left slot$/i,
    build: (_, src) => [{
      ...mkMod('ReduceCritExtraDamage', 'BASE', 100, src),
      tags: [{ type: 'Condition', var: 'MagicItemInRing 1' }],
    }],
  },
  {
    pattern: /^You are Hexproof if you have a Magic Ring in right slot$/i,
    build: (_, src) => {
      const tags: ModTag[] = [{ type: 'Condition', var: 'MagicItemInRing 2' }];
      return [
        { ...mkMod('CurseEffectOnSelf', 'MORE', -100, src), tags },
        { ...mkMod('Hexproof', 'FLAG', true, src), tags },
      ];
    },
  },
  {
    pattern: /^Targets are Unaffected by your Hexes$/i,
    build: (_, src) => [mkMod('HexCurseEffect', 'MORE', -100, src)],
  },
  {
    pattern: /^Gain no inherent bonuses from Strength$/i,
    build: (_, src) => [mkMod('NoStrengthBonus', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot Block Attack Damage$/i,
    build: (_, src) => [mkMod('CannotBlockAttacks', 'FLAG', true, src)],
  },
  {
    pattern: /^Maximum Energy Shield is increased by Chaos Resistance$/i,
    build: (_, src) => [mkMod('EsIncreasedByChaosRes', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% chance to gain Unholy Might for \d+ seconds on Kill$/i,
    build: (_, src) => [
      {
        ...mkMod('UnholyMight', 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: 'KilledRecently' }],
      },
    ],
  },
  {
    pattern: /^Increases and Reductions to Spell Damage also apply to Attack Damage with Retaliation Skills at (\d+)% of their value$/i,
    build: (m, src) => [mkMod('SpellDamageAppliesToRetaliationPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Increases and Reductions to Spell Damage also apply to Attacks at (\d+)% of their value$/i,
    build: (m, src) => [mkMod('SpellDamageAppliesToAttacks', 'FLAG', true, src),
      mkMod('ImprovedSpellDamageAppliesToAttacks', 'MAX', Number(m[1]), src)],
  },
  {
    pattern: /^Cover Enemies in Ash when they Hit you$/i,
    build: (_, src) => [mkMod('EnemyCoveredInAshOnHitYou', 'FLAG', true, src)],
  },
  // Wave 6B: Svalinn Block Lucky, ES Overleech, Buff Effect & Per-Skill Mana Reservation Efficiency
  {
    pattern: /^Chance to Block(?: Attack or Spell Damage)? is Lucky$/i,
    build: (_, src) => ['BlockChance', 'SpellBlockChance', 'ProjectileBlockChance', 'SpellProjectileBlockChance']
      .map(name => mkMod(`${name}IsLucky`, 'FLAG', true, src)),
  },
  {
    pattern: /^Energy Shield Leech Effects from Attacks are not removed at Full Energy Shield$/i,
    build: (_, src) => [mkMod('EsOverleech', 'FLAG', true, src)],
  },
  {
    pattern: /^Maximum Recovery per Energy Shield Leech is Doubled$/i,
    build: (_, src) => [mkMod('EsLeechMaxRecovery', 'MORE', 100, src)],
  },
  {
    pattern: /^(Arctic Armour|Tempest Shield|Molten Shell|Steelskin|Immortal Call|Blood Rage|Righteous Fire) has (\d+)% increased Buff Effect$/i,
    build: (m, src) => [mkMod(`BuffEffect:${m[1]!.trim()}`, 'INC', Number(m[2]), src)],
  },
  {
    pattern: /^([A-Z][a-zA-Z' ]+?) has (\d+)% increased Mana Reservation Efficiency$/,
    build: (m, src) => [mkMod(`ManaReservationEfficiency:${m[1]!.trim()}`, 'INC', Number(m[2]), src)],
  },
  // Wave 6C: Block Unlucky, DoT Taken, Whispers of Infinity, Warcry/Echoes, Alchemist's Mark, Ailment Can-Inflict & Luminary Mercenary
  {
    pattern: /^Chance to Block(?: (?:(Attack|Spell) )?Damage)? is Unlucky$/i,
    build: (m, src) => {
      const scope = m[1]?.toLowerCase();
      const prefixes = scope === 'attack' ? [''] : scope === 'spell' ? ['Spell'] : ['', 'Spell'];
      return prefixes.flatMap(prefix => [
        mkMod(`${prefix}BlockChanceIsUnlucky`, 'FLAG', true, src),
        mkMod(`${prefix}ProjectileBlockChanceIsUnlucky`, 'FLAG', true, src),
      ]);
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage taken over time$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'reduced' ? -Number(m[1]) : Number(m[1]);
      const elem = m[3]![0]!.toUpperCase() + m[3]!.slice(1).toLowerCase();
      return [mkMod(`${elem}DamageTakenOverTime`, 'INC', val, src)];
    },
  },
  {
    pattern: /^Skills Cost Energy Shield instead of Mana(?: or Life)?$/i,
    build: (_, src) => [mkMod('SkillsCostEnergyShield', 'FLAG', true, src)],
  },
  {
    pattern: /^Warcries have (\d+)% (increased|reduced) Cooldown Recovery Rate$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'reduced' ? -Number(m[1]) : Number(m[1]);
      return [
        {
          ...mkMod('CooldownRecovery', 'INC', val, src),
          tags: [{ type: 'SkillType' as const, skillType: 'Warcry' }],
        },
      ];
    },
  },
  {
    pattern: /^Warcries cannot Exert Travel Skills$/i,
    build: (_, src) => [mkMod('WarcriesCannotExertTravelSkills', 'FLAG', true, src)],
  },
  {
    pattern: /^When you Attack, take (\d+)% of Life as Physical Damage for each Warcry Exerting the Attack$/i,
    build: (m, src) => [mkMod('EchoesSelfDamagePerExert', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Marked Enemy takes (\d+)% increased Damage from (Poison|Bleeding|Ignite|Ailments)$/i,
    build: (m, src) => {
      const kwMap: Record<string, number> = {
        poison: KeywordFlag.Poison,
        bleeding: KeywordFlag.Bleed,
        ignite: KeywordFlag.Ignite,
        ailments: 0,
      };
      const kw = kwMap[m[2]!.toLowerCase()] ?? 0;
      return [
        {
          ...mkMod('EnemyDamageTaken', 'INC', Number(m[1]), src, ModFlag.Ailment | ModFlag.Dot, kw),
          target: 'enemy' as const,
        },
      ];
    },
  },
  {
    pattern: /^All Damage with Hits can (Chill|Freeze|Shock|Ignite|Poison|Bleed)$/i,
    build: (m, src) => {
      const kind = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      return [mkMod(`AllDamageCan${kind}`, 'FLAG', true, src)];
    },
  },
  {
    pattern: /^All Damage from Critical Strikes can apply (Lightning|Cold|Fire|Elemental) Ailments(?: during effect)?$/i,
    build: (m, src) => {
      const elem = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      return [mkMod(`CritDamageCanApply${elem}Ailments`, 'FLAG', true, src)];
    },
  },
  {
    pattern: /^Your Mercenary and their Minions have (\d+)% increased maximum Life$/i,
    build: (m, src) => [mkMod('MercenaryLife', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Your Mercenary and their Minions deal (\d+)% more Damage for each Unique item they have equipped$/i,
    build: (m, src) => [mkMod('MercenaryDamagePerUnique', 'BASE', Number(m[1]), src)],
  },
  // Wave 6E: Timeless Keystones & PoE 1 3.30 Ascendancy / Reliquarian / Harbinger / Bloodline semantic rules
  {
    pattern: /^Armour applies to Fire, Cold and Lightning Damage taken from Hits instead of Physical Damage$/i,
    build: (_, src) => [
      mkMod('Transcendence', 'FLAG', true, src),
      mkMod('ArmourAppliesToEle', 'BASE', 100, src),
      mkMod('ArmourDoesNotApplyToPhys', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Your Damage with Critical Strikes is Lucky$/i,
    build: (_, src) => [mkMod('CritDamageIsLucky', 'FLAG', true, src)],
  },
  {
    pattern: /^Maximum Energy Shield is 0$/i,
    build: (_, src) => [mkMod('EnergyShield', 'OVERRIDE', 0, src)],
  },
  {
    pattern: /^(\d+)% more Effect of Auras from your Skills on you$/i,
    build: (m, src) => [mkMod('AuraEffectOnSelf', 'MORE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain no inherent bonuses from Attributes$/i,
    build: (_, src) => [mkMod('NoAttributeBonus', 'FLAG', true, src)],
  },
  {
    pattern: /^Ignore Attribute Requirements of Items$/i,
    build: (_, src) => [mkMod('IgnoreAttributeRequirements', 'FLAG', true, src)],
  },
  {
    pattern: /^Life Recovery from Flasks also applies to Energy Shield$/i,
    build: (_, src) => [mkMod('LifeFlaskRecoveryAppliesToEs', 'FLAG', true, src)],
  },
  {
    pattern: /^80% of Maximum Mana is Converted to Double that value of Armour$/i,
    build: (_, src) => [mkMod('PowerOfPurpose', 'FLAG', true, src)],
  },
  {
    pattern: /^Life Leech effects Recover Energy Shield instead while on Full Life$/i,
    build: (_, src) => [mkMod('ImmortalAmbition', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% less Damage taken for every (\d+)% Recovery per second from Life Leech$/i,
    build: (_, src) => [mkMod('StrengthOfBlood', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain additional Elemental Damage Reduction equal to half your Chaos Resistance$/i,
    build: (_, src) => [{
      ...mkMod('ElementalDamageReduction', 'BASE', 1, src),
      tags: [{ type: 'PerStat', stat: 'ChaosResist', div: 2 }],
    }],
  },
  {
    pattern: /^(?:\{variant:2\}\s*)?Maximum Endurance, Frenzy and Power Charges is 0$/i,
    build: (_, src) => ['EnduranceChargesMax', 'FrenzyChargesMax', 'PowerChargesMax']
      .map(stat => mkMod(stat, 'OVERRIDE', 0, src)),
  },
  {
    pattern: /^Maximum Damage Reduction for any Damage Type is (\d+)%$/i,
    build: (m, src) => [mkMod('DamageReductionMax', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Damage taken from Unblocked Hits always bypasses Energy Shield$/i,
    build: (_, src) => [mkMod('UnblockedDamageDoesBypassES', 'FLAG', true, src)],
  },
  {
    pattern: /^Damage taken from Blocked Hits cannot bypass Energy Shield$/i,
    build: (_, src) => [mkMod('BlockedDamageDoesntBypassES', 'FLAG', true, src)],
  },
  {
    pattern: /^Strength provides no bonus to Maximum Life$/i,
    build: (_, src) => [mkMod('NoStrengthBonusToLife', 'FLAG', true, src)],
  },
  {
    pattern: /^Your Maximum Endurance Charges is equal to your Maximum Frenzy Charges$/i,
    build: (_, src) => [mkMod('MaxEnduranceEqualsMaxFrenzy', 'FLAG', true, src)],
  },
  {
    pattern: /^([A-Z][a-zA-Z' ]+?) has no Reservation if Cast as an Aura$/,
    build: (m, src) => [mkMod(`NoReservationAsAura:${m[1]!.trim()}`, 'FLAG', true, src)],
  },
  {
    pattern: /^(?:(\d+)% of )?Armour also applies to Chaos Damage taken from Hits$/i,
    build: (m, src) => [mkMod('ArmourAppliesToChaos', 'BASE', Number(m[1] ?? 100), src)],
  },
  {
    pattern: /^All Damage can Shock$/i,
    build: (_, src) => [mkMod('AllDamageCanShock', 'FLAG', true, src)],
  },
  {
    pattern: /^Minions have Unholy Might$/i,
    build: (_, src) => [mkMod('MinionUnholyMight', 'FLAG', true, src)],
  },
  {
    pattern: /^Nearby Enemies'? (Fire|Cold|Lightning|Chaos) Resistance is (-?\d+)%?$/i,
    build: (m, src) => [mkMod(`Enemy${capFirst(m[1]!)}Resist`, 'OVERRIDE', Number(m[2]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Soul Gain Prevention Duration$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'reduced' ? -Number(m[1]) : Number(m[1]);
      return [mkMod('SoulGainPreventionDuration', 'INC', val, src)];
    },
  },
  {
    pattern: /^Vaal Skills require (\d+)% (less|more) Souls per Use$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]);
      return [mkMod('VaalSoulCost', 'MORE', val, src)];
    },
  },
  // Projectile restrictions affect both projectile counts and conversions to chains/splits.
  {
    pattern: /^Fire at most 1 Projectile$/i,
    build: (_, src) => [mkMod('SingleProjectile', 'FLAG', true, src)],
  },
  {
    pattern: /^Modifiers to number of Projectiles instead apply to the number of targets Projectiles Split towards$/i,
    build: (_, src) => [
      mkMod('NoAdditionalProjectiles', 'FLAG', true, src),
      mkMod('AdditionalProjectilesAddSplitsInstead', 'FLAG', true, src),
    ],
  },
  // Wave 6F: Frequency-sorted PoE 1 >5% build sweep (AdditionalPoisonChance, Onslaught on Hit, Doryani's Prototype, Aegis Aurora, Triad Grip, Legacy of Fury)
  {
    pattern: /^(\d+)% chance to inflict an additional Poison on the same Target when you inflict Poison$/i,
    build: (m, src) => [mkMod('AdditionalPoisonChance', 'BASE', Number(m[1]), src, 0, KeywordFlag.Poison)],
  },
  {
    pattern: /^(?:You )?(?:\d+% chance to )?gain Onslaught for \d+ seconds on Hit$/i,
    build: (_, src) => {
      const tags = [
        { type: 'Condition' as const, var: 'HitRecently' },
        { type: 'Condition' as const, var: 'Onslaught', neg: true },
      ];
      return [
        { ...mkMod('Speed', 'INC', 20, src, ModFlag.Attack | ModFlag.Spell), tags },
        { ...mkMod('MovementSpeed', 'INC', 20, src), tags },
      ];
    },
  },
  {
    pattern: /^Armour also applies to Lightning Damage taken from Hits$/i,
    build: (_, src) => [mkMod('ArmourAppliesToLightning', 'BASE', 100, src)],
  },
  {
    pattern: /^Lightning Resistance does not affect Lightning Damage taken$/i,
    build: (_, src) => [mkMod('LightningResDoesNotAffectTaken', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Nearby Enemies|Enemies in your Presence|Enemies within \d+ metres) have Lightning Resistance equal to yours$/i,
    build: (_, src) => [mkMod('EnemyLightningResEqualsYours', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Recover Energy Shield equal to|Replenishes Energy Shield by) (\d+)% of Armour when you Block$/i,
    build: (m, src) => [mkMod('EsRecoverOnBlockPctArmour', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions gain added Resistances equal to (\d+)% of your Resistances$/i,
    build: (m, src) => [mkMod('MinionResFromPlayerPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Removed life is Regenerated as Energy Shield over (\d+) seconds$/i,
    build: (_, src) => [mkMod('RemovedLifeRegenAsEs', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% of Damage Taken from Hits is Leeched as Life during Effect$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTakenLeechedAsLife', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingFlask' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Attack Damage per (\d+) of the lowest of Armour and Evasion Rating$/i,
    build: (m, src) => [{
      ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Attack),
      tags: [{ type: 'PerStat', stat: 'LowestOfArmourAndEvasion', div: Number(m[2]) }],
    }],
  },
  {
    pattern: /^(\d+)% increased Duration of Shrine Effects on you$/i,
    build: (m, src) => [mkMod('ShrineEffectDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Life Recovery from Flasks also applies to Energy Shield during Effect$/i,
    build: (_, src) => [
      {
        ...mkMod('LifeFlaskRecoveryAppliesToEs', 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: 'UsingFlask' }],
      },
    ],
  },
  {
    pattern: /^Minions convert (\d+)% of Physical Damage to (Fire|Cold|Lightning|Chaos) Damage per (Red|Green|Blue|White) Socket$/i,
    build: (m, src) => {
      const elem = m[2]![0]!.toUpperCase() + m[2]!.slice(1).toLowerCase();
      const color = m[3]![0]!.toUpperCase() + m[3]!.slice(1).toLowerCase();
      return [mkMod(`MinionPhysConvertTo${elem}Per${color}Socket`, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% chance to avoid Projectiles$/i,
    build: (m, src) => [mkMod('AvoidProjectilesChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Nearby Enemies are Scorched$/i,
    build: (_, src) => [mkMod('EnemyScorched', 'FLAG', true, src)],
  },
  {
    pattern: /^All Damage can (Ignite|Chill|Freeze|Poison|Bleed)$/i,
    build: (m, src) => {
      const kind = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      return [mkMod(`AllDamageCan${kind}`, 'FLAG', true, src)];
    },
  },
  // Wave 6H: poe1-regression-bugs frequency sweep (Skitterbots, Focus Recovery, Scorch on Block, Linked Minions, Flask Life on Kill)
  {
    pattern: /^Recover (\d+)% of Mana and Energy Shield when you Focus$/i,
    build: (m, src) => [
      mkMod('ManaRecoverOnFocusPct', 'BASE', Number(m[1]), src),
      mkMod('EsRecoverOnFocusPct', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Summoned Skitterbots' Auras affect you as well as Enemies$/i,
    build: (_, src) => [mkMod('SkitterbotsAffectPlayer', 'FLAG', true, src)],
  },
  {
    pattern: /^Summon Skitterbots also summons a Scorching Skitterbot$/i,
    build: (_, src) => [mkMod('ScorchingSkitterbot', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Effect of Non-Damaging Ailments inflicted by Summoned Skitterbots$/i,
    build: (m, src) => [mkMod('SkitterbotsAilmentEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Scorch Enemies in Close Range when you Block$/i,
    build: (_, src) => [mkMod('ScorchOnBlock', 'FLAG', true, src)],
  },
  {
    pattern: /^Recover (\d+)% of Life when you Kill an Enemy during Effect$/i,
    build: (m, src) => [
      {
        ...mkMod('LifeRecoverOnKillPct', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingFlask' }],
      },
    ],
  },
  {
    pattern: /^Your Linked Minions take (\d+)% less Damage$/i,
    build: (m, src) => [mkMod('LinkedMinionDamageTaken', 'MORE', -Number(m[1]), src)],
  },
  // Wave 6I: Phrecia 3_28_alternate Ascendancy rules (Paladin Absolution, Whisperer breathe deep, Illicit Gains, Private Tuition, Bring the Battle)
  {
    pattern: /^(\d+)% increased Effect of Non-Curse Auras from your Skills while you have a Linked Target$/i,
    build: (m, src) => [
      {
        ...mkMod('AuraEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'HaveLinkedTarget' }],
      },
    ],
  },
  {
    pattern: /^Non-instant Mana Recovery from Flasks is also Recovered as Life$/i,
    build: (_, src) => [mkMod('ManaFlaskRecoveryAppliesToLife', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot be (Ignited|Shocked|Frozen|Chilled) if (Strength|Dexterity|Intelligence) is higher than (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => {
      const ailment = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      return [mkMod(`Conditional${ailment}Immune`, 'FLAG', true, src)];
    },
  },
  {
    pattern: /^Enemies Taunted by you deal (\d+)% less Damage with Hits and Ailments against other targets$/i,
    build: (m, src) => [mkMod('TauntedEnemyLessDamageOtherTargets', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Curses are inflicted on you instead of Linked targets$/i,
    build: (_, src) => [mkMod('CursesRedirectedFromLinkedTarget', 'FLAG', true, src)],
  },
  // Wave 6J: Archdemon Crown negative/positive Socketed Support Gem level
  {
    pattern: /^([+-]\d+) to Level of Socketed Support Gems$/i,
    build: (m, src) => [mkMod('SocketedGemLevel:support', 'BASE', Number(m[1]), src)],
  },
  // Wave 6L: poe1-regression-bugs sweep (Storm Secret HoT frequency, Cannot Block, Max-Rage Exposure, Socketed Spell Crit Multi, Per-Golem Buff Effect)
  {
    pattern: /^Herald of Thunder's Storms Hit Enemies with (\d+)% increased Frequency$/i,
    build: (m, src) => [mkMod('HeraldOfThunderHitFrequency', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot Block$/i,
    build: (_, src) => [
      mkMod('CannotBlockAttacks', 'FLAG', true, src),
      mkMod('CannotBlockSpells', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Nearby Enemies have (Fire|Cold|Lightning) Exposure while at maximum Rage$/i,
    build: (m, src) => [
      {
        ...mkMod(`${capFirst(m[1]!)}Exposure`, 'BASE', -10, src),
        tags: [{ type: 'Condition' as const, var: 'AtMaxRage' }],
      },
    ],
  },
  {
    pattern: /^Socketed Spells have \+(\d+)% to Critical Strike Multiplier$/i,
    build: (m, src, opts) => [
      { ...mkMod('CritMultiplier', 'BASE', Number(m[1]), src, ModFlag.Spell), tags: [makeSocketedInTag(src, opts?.slotName)] },
    ],
  },
  {
    pattern: /^Socketed Attacks have \+(\d+)% to Critical Strike Multiplier$/i,
    build: (m, src, opts) => [
      { ...mkMod('CritMultiplier', 'BASE', Number(m[1]), src, ModFlag.Attack), tags: [makeSocketedInTag(src, opts?.slotName)] },
    ],
  },
  {
    pattern: /^(\d+)% increased Effect of the Buff granted by your (Stone|Chaos|Flame|Ice|Lightning|Carrion) Golems$/i,
    build: (m, src) => [mkMod(`GolemBuffEffect:${capFirst(m[2]!)}`, 'INC', Number(m[1]), src)],
  },
  // Wave 6M: Assassin Opportunistic reflect immunity line
  {
    pattern: /^Damage cannot be Reflected$/i,
    build: (_, src) => [mkMod('CannotTakeReflectedDamage', 'FLAG', true, src)],
  },
  // Wave 6N: 10-build near-5% sweep + The Grey Wind + Watcher's Eye Crit Pen
  {
    pattern: /^Critical Strikes Penetrate (\d+)% of Enemy (Elemental|Fire|Cold|Lightning|Chaos) Resistances?(?: while affected by ([A-Za-z' ]+))?$/i,
    build: (m, src) => {
      const val = Number(m[1]);
      const elem = m[2]!.toLowerCase();
      const auraTag = m[3]
        ? [{ type: 'Condition' as const, var: `AffectedBy${m[3].trim().replace(/[^A-Za-z0-9]/g, '')}` }]
        : undefined;
      const stats =
        elem === 'elemental'
          ? ['CritFirePenetration', 'CritColdPenetration', 'CritLightningPenetration']
          : [`Crit${capFirst(elem)}Penetration`];
      return stats.map((st) => ({
        ...mkMod(st, 'BASE', val, src),
        ...(auraTag ? { tags: auraTag } : {}),
      }));
    },
  },
  {
    pattern: /^Attacks with this Weapon have Added Fire Damage equal to (\d+)% of Player's Maximum Life$/i,
    build: (m, src) => [mkMod('WeaponAddedFireFromLifePct', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% more Attack Damage for each Non-Instant Spell you've Cast in the past 8 seconds, up to a maximum of (\d+)%$/i,
    build: (m, src) => {
      const per = Number(m[1]);
      const cap = Number(m[2]);
      return [
        {
          ...mkMod('Damage', 'MORE', per, src, ModFlag.Attack),
          tags: [{ type: 'Multiplier' as const, var: 'NonInstantSpellCastInPast8Sec', limit: Math.round(cap / Math.max(1, per)) }],
        },
      ];
    },
  },
  {
    pattern: /^Iron Flasks applied to you have (\d+)% increased Effect$/i,
    build: (m, src) => [mkMod('IronFlaskEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^When you Warcry, you and nearby Allies gain Onslaught for \d+ seconds$/i,
    build: (_, src) => [{
      ...mkMod('OnslaughtFromRecentSkill', 'FLAG', true, src),
      tags: [{ type: 'Condition' as const, var: 'UsedWarcryRecently' }],
    }],
  },
  {
    pattern: /^You have Onslaught$/i,
    build: (_, src) => [mkMod('Onslaught', 'FLAG', true, src)],
  },
  {
    pattern: /^You have Onslaught if you(?:'ve| have) Summoned a Totem Recently$/i,
    build: (_, src) => [
      {
        ...mkMod('Onslaught', 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: 'SummonedTotemRecently' }],
      },
    ],
  },
  {
    pattern: /^You have Onslaught while Fortified$/i,
    build: (_, src) => [
      {
        ...mkMod('Onslaught', 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: 'Fortified' }],
      },
    ],
  },
  {
    pattern: /^(?:Unholy Might|(?:\d+% chance to )?Inflict Withered for \d+ seconds? on Hit with this Weapon|Wither on Hit with this Weapon against Enemies with at least \d+ Poisons on them|Chaos Skills inflict up to \d+ Withered Debuffs on Hit for \d+ seconds)$/i,
    build: (_, src) => [mkMod('Condition:CanWither', 'FLAG', true, src)],
  },
  {
    pattern: /^Melee Weapon Hits Inflict (\d+) Withered Debuffs? for \d+ seconds?$/i,
    build: (_, src) => [mkMod('WitherOnHit', 'FLAG', true, src, ModFlag.Melee)],
  },
  {
    pattern: /^Your Offerings have (\d+)% reduced Effect on you$/i,
    build: (m, src) => [mkMod('OfferingEffectOnSelf', 'INC', -Number(m[1]), src)],
  },
  // Wave 6O: 8-build near-5% sweep (Shining Justice, Dendrobate Dex/Int thresholds, Static Blows, Daresso's Defiance)
  {
    pattern: /^Consecrated Ground you create grants (\d+)% increased Accuracy Rating to you and Allies$/i,
    build: (m, src) => [
      {
        ...mkMod('Accuracy', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'OnConsecratedGround' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Damage with Poison if you have at least (\d+) (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => {
      const stat = m[3]!.toLowerCase() === 'strength' ? 'Str' : m[3]!.toLowerCase() === 'dexterity' ? 'Dex' : 'Int';
      return [
        {
          ...mkMod('PoisonDamage', 'INC', Number(m[1]), src),
          tags: [{ type: 'PerStat' as const, stat, div: Number(m[2]), limit: 1 }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Poison Duration if you have at least (\d+) (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => {
      const stat = m[3]!.toLowerCase() === 'strength' ? 'Str' : m[3]!.toLowerCase() === 'dexterity' ? 'Dex' : 'Int';
      return [
        {
          ...mkMod('PoisonDuration', 'INC', Number(m[1]), src),
          tags: [{ type: 'PerStat' as const, stat, div: Number(m[2]), limit: 1 }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Duration of Lightning Ailments$/i,
    build: (m, src) => [mkMod('ShockDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^You gain Onslaught for \d+ seconds? per Endurance Charge when Hit$/i,
    build: (_, src) => [
      {
        ...mkMod('Onslaught', 'FLAG', true, src),
        tags: [
          { type: 'Condition' as const, var: 'BeenHitRecently' },
          { type: 'MultiplierThreshold' as const, var: 'RemovableEnduranceCharge', threshold: 1 },
        ],
      },
    ],
  },
  // Wave 6P: PoE 1 3.30 Ascendancy notable parity (One Step Ahead, Master Toxicist, Nature's Boon, Wind Ward, Sign of Purpose, Nature's Reprisal)
  {
    pattern: /^Your Action Speed is at least (\d+)% of base value$/i,
    build: (m, src) => [mkMod('MinimumActionSpeed', 'MAX', Number(m[1]), src)],
  },
  {
    pattern: /^Nearby Enemy Monsters' Action Speed is at most (\d+)% of base value$/i,
    build: (m, src) => [mkMod('EnemyMaxActionSpeed', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Poisons you inflict during any Flask Effect have (\d+)% chance to deal 100% more Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('PoisonDoubleDamageChance', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingFlask' }],
      },
    ],
  },
  {
    pattern: /^Magic Utility Flasks applied to you have (\d+)% increased Effect$/i,
    build: (m, src) => [mkMod('MagicUtilityFlaskEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less Damage taken per Gale Force$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTaken', 'MORE', -Number(m[1]), src),
        tags: [{ type: 'Multiplier' as const, var: 'GaleForce' }],
      },
    ],
  },
  {
    pattern: /^Brands have (\d+)% more Activation Frequency if 75% of Attached Duration expired$/i,
    build: (m, src) => [
      {
        ...mkMod('BrandActivationFrequency', 'MORE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'BrandAttached75PctExpired' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% chance to inflict Withered for \d+ seconds? on Hit$/i,
    build: (_, src) => [mkMod('WitherOnHit', 'FLAG', true, src)],
  },
  // Wave 7A: Shard-C Reliquarian & Gladiator Ascendancy parity
  {
    pattern: /^Triggered Spells Poison on Hit$/i,
    build: (_, src) => [mkMod('PoisonChance', 'BASE', 100, src, ModFlag.Spell)],
  },
  {
    pattern: /^All Damage with Triggered Spells can Poison$/i,
    build: (_, src) => [mkMod('AllDamageCanPoison', 'FLAG', true, src, ModFlag.Spell)],
  },
  {
    pattern: /^Unaffected by Ignite or Shock if Maximum Life and Maximum Mana are within \d+$/i,
    build: (_, src) => [mkMod('UnaffectedByIgniteAndShock', 'FLAG', true, src)],
  },
  {
    pattern: /^Chance to Block Attack or Spell Damage is Lucky if you've Blocked Recently$/i,
    build: (_, src) => [
      {
        ...mkMod('BlockIsLucky', 'FLAG', true, src),
        tags: [{ type: 'Condition' as const, var: 'BlockedRecently' }],
      },
    ],
  },
  // Wave 7B: Intercept Consecrated Ground CritChance into canonical CritChance INC (before PoE 2 dead ConditionalCritChance)
  {
    pattern: /^(\d+)% increased Critical Strike Chance against Enemies on Consecrated Ground$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'EnemyOnConsecratedGround' }],
      },
    ],
  },
  // Wave 7C: Champion 3-pack Fortify / Intimidate / Fortitude notable lines
  {
    pattern: /^Melee Hits (?:from Strike Skills|which Stun) Fortify$/i,
    build: (_, src) => [mkMod('FortifyOnHit', 'FLAG', true, src, ModFlag.Melee)],
  },
  {
    pattern: /^Your Hits permanently Intimidate Enemies that are on Full Life$/i,
    build: (_, src) => [mkMod('IntimidateOnFullLife', 'FLAG', true, src)],
  },
  {
    pattern: /^Allies within \d+ metres count as having Fortification equal to yours$/i,
    build: (_, src) => [mkMod('AlliesShareFortification', 'FLAG', true, src)],
  },
  // Wave 7E: Warden & Chieftain 3.30 Ascendancy notables
  {
    pattern: /^You can have an additional Tincture active$/i,
    build: (_, src) => [mkMod('MaxActiveTinctures', 'BASE', 1, src)],
  },
  {
    pattern: /^\+?(\d+)%? to maximum active Tinctures$/i,
    build: (m, src) => [mkMod('TinctureLimit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You can have up to (\d+) active Tinctures$/i,
    build: (m, src) => [mkMod('TinctureLimit', 'BASE', Number(m[1]) - 1, src)],
  },
  {
    pattern: /^(?:Can have an additional active Tincture|You can have (\d+) additional Tinctures active)$/i,
    build: (m, src) => [mkMod('TinctureLimit', 'BASE', Number(m[1] ?? 1), src)],
  },
  {
    pattern: /^Tinctures (?:apply|inflict) Weeping Wounds instead of Mana Burn$/i,
    build: (_, src) => [mkMod('WeepingWoundsInsteadOfManaBurn', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Projectile Speed while you have an active Tincture$/i,
    build: (m, src) => [
      {
        ...mkMod('ProjectileSpeed', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'ActiveTincture' }],
      },
    ],
  },
  {
    pattern: /^Tincture Effects also apply to Ranged Weapons$/i,
    build: (_, src) => [mkMod('TinctureAppliesToRangedWeapons', 'FLAG', true, src)],
  },
  {
    pattern: /^Tincture Effects Linger on you for [\d.]+ seconds per Mana Burn on you when the Tincture was deactivated, up to a maximum of (\d+) seconds$/i,
    build: (m, src) => [mkMod('TinctureLingerMaxSec', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemies you or your Totems Kill have (\d+)% chance to Explode, dealing \d+% of their maximum Life as Fire Damage$/i,
    build: (m, src) => [mkMod('EnemyExplodeFireChance', 'BASE', Number(m[1]), src)],
  },
  // Wave 7F: Corpus-wide Top-50 PoE 1 unparsed combat & defence sweep (8..32 failing builds each)
  {
    pattern: /^Recover (\d+) Energy Shield when you Block Spell Damage$/i,
    build: (m, src) => [mkMod('EsRecoverOnSpellBlock', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Chaos Damage is taken from Mana before Life$/i,
    build: (_, src) => [mkMod('ChaosDamageTakenFromManaBeforeLife', 'BASE', 100, src)],
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Missing Unreserved (Life|Mana) before being Hit by an Enemy$/i,
    build: (m, src) => [mkMod(`Missing${capFirst(m[2]!)}BeforeEnemyHit`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% of Damage taken from Stunning Hits is Recovered as (Life|Energy Shield)$/i,
    build: (m, src) => [
      mkMod(m[2]!.toLowerCase() === 'life' ? 'StunningHitDamageRecoveredAsLifePct' : 'StunningHitDamageRecoveredAsEsPct',
        'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Gain (\d+)% of (?:(Weapon|Bow) )?Physical Damage as Extra Damage of (each|an?(?: random)?) Element$/i,
    build: (m, src) => {
      const scope = m[2]?.toLowerCase();
      const flags = scope === 'bow' ? ModFlag.Bow : scope === 'weapon' ? ModFlag.Attack : 0;
      const value = Number(m[1]) / (m[3]!.toLowerCase() === 'each' ? 1 : 3);
      return ['Fire', 'Cold', 'Lightning'].map(element => {
        const mod = mkMod(`PhysicalDamageGainAs${element}`, 'BASE', value, src, flags);
        return scope === 'weapon' ? { ...mod, tags: [{ type: 'Condition', var: 'Unarmed', neg: true }] } : mod;
      });
    },
  },
  {
    pattern: /^Enemies Blinded by you( while you are Blinded)? have Malediction$/i,
    build: (m, src) => {
      const mod = mkMod('MaledictionOnBlind', 'FLAG', true, src);
      return m[1] ? [{
        ...mod,
        tags: [
          { type: 'Condition', var: 'Blinded' },
          { type: 'Condition', var: 'CannotBeBlinded', neg: true },
        ],
      }] : [mod];
    },
  },
  {
    pattern: /^(?:Nearby Enemies|Enemies within [\d.]+ metres) have Malediction$/i,
    build: (_, src) => [mkMod('NearbyEnemiesHaveMalediction', 'FLAG', true, src)],
  },
  {
    pattern: /^\+(\d+) to Level of all non-Exceptional Support Gems$/i,
    build: (m, src) => [mkMod('GemLevelSup:non-exceptional', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of Physical Damage prevented(?: from Hits)? Recently is Regenerated as Energy Shield per second$/i,
    build: (m, src) => [mkMod('DivineShieldRegenPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Life Regeneration is applied to Energy Shield instead$/i,
    build: (_, src) => [mkMod('ZealotsOath', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of Life Regeneration also applies to Energy Shield$/i,
    build: (m, src) => [mkMod('LifeRegenAppliesToEnergyShield', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot Regenerate (Life|Mana|Energy Shield)$/i,
    build: (m, src) => {
      const res = m[1]!.toLowerCase();
      const name = res === 'life' ? 'NoLifeRegen' : res === 'mana' ? 'NoManaRegen' : 'NoEnergyShieldRegen';
      return [mkMod(name, 'FLAG', true, src)];
    },
  },
  {
    pattern: /^Energy Shield Recharge instead applies to Life$/i,
    build: (_, src) => [mkMod('EternalYouth', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:When Hit during effect, )?(\d+)% of Life loss from Damage taken occurs over \d+ seconds instead$/i,
    build: (m, src) => [
      {
        ...mkMod('ProgenesisDamagePreventedPct', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition' as const, var: 'UsingFlask' }],
      },
    ],
  },
  {
    pattern: /^Gain \d+ Endurance Charges? every second if you've been Hit Recently and (\d+) (Crusader|Hunter|Warlord|Redeemer|Shaper|Elder) Items are Equipped$/i,
    build: (m, src) => [{
      ...mkMod('EnduranceChargeOnHit', 'FLAG', true, src),
      tags: [
        { type: 'Condition', var: 'BeenHitRecently' },
        { type: 'Condition', var: `MultiplierThreshold:${capFirst(m[2]!)}Item:${Number(m[1])}` },
      ],
    }],
  },
  {
    pattern: /^Gain \d+ Endurance Charges? every second if you've been Hit Recently$/i,
    build: (_, src) => [mkMod('EnduranceChargeOnHit', 'FLAG', true, src)],
  },
  {
    pattern: /^\+(\d+)% Chance to Block Spell Damage for each (\d+)% Overcapped Chance to Block Attack Damage$/i,
    build: (m, src) => [
      mkMod('VersatileCombatant', 'FLAG', true, src),
      mkMod('VersatileCombatantRatio', 'MAX', Number(m[1]) / Math.max(1, Number(m[2])), src),
    ],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of Damage Dealt by your Minions is Leeched to you as Life$/i,
    build: (m, src) => [mkMod('MinionDamageLeechedAsLifeToPlayer', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Modifiers to Chance to Suppress Spell Damage also apply to Chance to Avoid Elemental Ailments at (\d+)% of their Value$/i,
    build: (m, src) => [mkMod('SpellSuppressionAppliesToAilmentAvoidPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain Arcane Surge when you or your Totems Hit an Enemy with a Spell$/i,
    build: (_, src) => [mkMod('ArcaneSurgeOnHit', 'FLAG', true, src)],
  },
  {
    pattern: /^Action Speed cannot be modified to below Base Value$/i,
    build: (_, src) => [mkMod('MinimumActionSpeed', 'MAX', 100, src)],
  },
  {
    pattern: /^Elemental Resistances are capped by your highest Maximum Elemental Resistance instead$/i,
    build: (_, src) => [mkMod('MeldingOfTheFlesh', 'FLAG', true, src)],
  },
  {
    pattern: /^Spells Triggered this way have (\d+)% more Cost$/i,
    build: (m, src) => [mkMod('TriggeredSpellCost', 'MORE', Number(m[1]), src)],
  },
  {
    pattern: /^When Hit, lose a Ghost Shroud to Recover Energy Shield equal to (\d+)% of your Evasion Rating$/i,
    build: (_, src) => [mkMod('GhostDance', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:While a (Unique Enemy|Pinnacle Atlas Boss) is in your Presence, )?Drops Brittle Ground while moving, lasting \d+ seconds?$/i,
    build: (m, src) => {
      const presence = m[1]?.toLowerCase();
      const tags =
        presence === 'unique enemy'
          ? [{ type: 'Condition' as const, var: 'EnemyRareOrUnique' }]
          : presence === 'pinnacle atlas boss'
            ? [{ type: 'Condition' as const, var: 'EnemyPinnacleBoss' }]
            : undefined;
      return [{ ...mkMod('DropsBrittleGround', 'FLAG', true, src), ...(tags ? { tags } : {}) }];
    },
  },
  {
    pattern: /^\+(\d+) to maximum Divine Charges$/i,
    build: (m, src) => [mkMod('MaxDivineCharges', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You gain Divinity for \d+ seconds on reaching maximum Divine Charges$/i,
    build: (_, src) => [mkMod('CanGainDivinity', 'FLAG', true, src)],
  },
  // Wave 7G: Reliquarian unique powers (The Burden of Shadows, The Black Cane), Arcane Capacitor wrap, & 2nd-pass passives/masteries sweep
  {
    pattern: /^Spells deal added Chaos Damage equal to (\d+(?:\.\d+)?)% of your maximum Life$/i,
    build: (m, src) => {
      const pctPerPoint = Number(m[1]) / 100;
      const tags = [{ type: 'PerStat' as const, stat: 'Life', div: 1 }];
      return [
        { ...mkMod('ChaosMin', 'BASE', pctPerPoint, src, ModFlag.Spell), tags },
        { ...mkMod('ChaosMax', 'BASE', pctPerPoint, src, ModFlag.Spell), tags },
      ];
    },
  },
  {
    pattern: /^Each Summoned Phantasm grants you Phantasmal Might$/i,
    build: (_, src) => [mkMod('PhantasmalMight', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Effect of Arcane Surge on you per (\d+) Mana spent Recently(?:,\s*up to (\d+)%)?$/i,
    build: (m, src) => {
      const per = Number(m[1]);
      const div = Math.max(1, Number(m[2]));
      const lim = m[3] ? Math.round(Number(m[3]) / Math.max(1, per)) : undefined;
      return [
        {
          ...mkMod('ArcaneSurgeEffect', 'INC', per, src),
          tags: [{ type: 'PerStat' as const, stat: 'ManaSpentRecently', div, ...(lim !== undefined ? { limit: lim } : {}) }],
        },
      ];
    },
  },
  {
    pattern: /^Enemies Cannot Leech Life From you$/i,
    build: (_, src) => [mkMod('EnemyCannotLeechLife', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% chance to gain Arcane Surge when you Kill an Enemy$/i,
    build: (m, src) => [mkMod('ArcaneSurgeOnKillChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Critical Strikes do not inherently Ignite$/i,
    build: (_, src) => [mkMod('CritDoesNotInherentlyIgnite', 'FLAG', true, src)],
  },
  {
    pattern: /^Your Offering Skills also affect you$/i,
    build: (_, src) => [mkMod('OfferingsAffectPlayer', 'FLAG', true, src)],
  },
  {
    pattern: /^Melee Strike Skills deal Splash Damage to surrounding targets$/i,
    build: (_, src) => [mkMod('MeleeSplash', 'FLAG', true, src, ModFlag.Melee)],
  },
  {
    pattern: /^Crush Enemies for \d+ seconds when you Hit them while they are on Full Life$/i,
    build: (_, src) => [mkMod('CrushOnFullLifeHit', 'FLAG', true, src)],
  },
  {
    pattern: /^Chance to Suppress Spell Damage is Lucky$/i,
    build: (_, src) => [mkMod('SpellSuppressionIsLucky', 'FLAG', true, src)],
  },
  {
    pattern: /^Increases and reductions to Maximum Mana also apply to Shock Effect at (\d+)% of their value$/i,
    build: (m, src) => [mkMod('ManaIncAppliesToShockEffectPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Summoned Golems are Immune to Elemental Damage$/i,
    build: (_, src) => [mkMod('MinionElementalImmune', 'FLAG', true, src)],
  },
  {
    pattern: /^Every \d+ seconds, Regenerate (\d+)% of Life over one second$/i,
    build: (m, src) => [mkMod('PeriodicLifeRegenPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Intimidate Enemies for \d+ seconds on Hit with Attacks$/i,
    build: (m, src) => [mkMod('IntimidateOnHitChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  // Wave 7H: Shard-A/B near-5% PoE 1 passives & items (Ambidexterity, Claw charge steal, Fortify/Taunt/Blind/Withered/Knockback)
  {
    pattern: /^(\d+)% increased Attack Damage with Main Hand( while Dual Wielding)?$/i,
    build: (m, src) => [
      {
        ...mkMod('MainHandDamage', 'INC', Number(m[1]), src, ModFlag.Attack),
        ...(m[2] ? { tags: [{ type: 'Condition' as const, var: 'DualWielding' }] } : {}),
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Attack Speed with Off Hand( while Dual Wielding)?$/i,
    build: (m, src) => [
      {
        ...mkMod('OffHandSpeed', 'INC', Number(m[1]), src, ModFlag.Attack),
        ...(m[2] ? { tags: [{ type: 'Condition' as const, var: 'DualWielding' }] } : {}),
      },
    ],
  },
  {
    pattern: /^(\d+)% chance to Steal Power, Frenzy, and Endurance Charges on Hit with Claws$/i,
    build: (m, src) => [mkMod('StealChargesOnHitChance', 'BASE', Number(m[1]), src, ModFlag.Claw)],
  },
  {
    pattern: /^Life Flasks gain (\d+) Charges? when you Suppress Spell Damage$/i,
    build: (m, src) => [mkMod('LifeFlaskChargesOnSuppress', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Melee Hits have (\d+)% chance to Fortify$/i,
    build: (m, src) => [mkMod('ChanceToFortify', 'BASE', Number(m[1]), src, ModFlag.Melee)],
  },
  {
    pattern: /^(\d+)% chance to Taunt on Hit$/i,
    build: (m, src) => [mkMod('TauntChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Ignore Stuns while Casting$/i,
    build: (_, src) => [mkMod('IgnoreStunsWhileCasting', 'FLAG', true, src)],
  },
  {
    pattern: /^Melee Hits with Strike Skills always Knockback$/i,
    build: (_, src) => [mkMod('KnockbackChance', 'BASE', 100, src, ModFlag.Melee)],
  },
  {
    pattern: /^(?:While a (Unique Enemy|Pinnacle Atlas Boss) is in your Presence, )?Drops Scorched Ground while moving(?:, lasting \d+ seconds?)?$/i,
    build: (m, src) => {
      const presence = m[1]?.toLowerCase();
      const tags =
        presence === 'unique enemy'
          ? [{ type: 'Condition' as const, var: 'EnemyRareOrUnique' }]
          : presence === 'pinnacle atlas boss'
            ? [{ type: 'Condition' as const, var: 'EnemyPinnacleBoss' }]
            : undefined;
      return [{ ...mkMod('DropsScorchedGround', 'FLAG', true, src), ...(tags ? { tags } : {}) }];
    },
  },
  {
    pattern: /^Every second, inflict Withered on (?:nearby Enemies|Enemies within \d+ metres)(?: for \d+ seconds)?$/i,
    build: (_, src) => [mkMod('WitheredOnNearbyEnemies', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain a Power Charge after Spending a total of (\d+) Mana$/i,
    build: (m, src) => [mkMod('PowerChargeOnManaSpent', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Nearby Enemies are Blinded$/i,
    build: (_, src) => [mkMod('NearbyEnemiesBlinded', 'FLAG', true, src)],
  },
  {
    pattern: /^Blind Enemies on Hit$/i,
    build: (_, src) => [mkMod('BlindChance', 'BASE', 100, src)],
  },
  // Wave 7I: Two Hand Mastery per-socket on Main Hand Weapon (bind to RedSocketInWeapon 1 / GreenSocketInWeapon 1, not global sockets!)
  {
    pattern: /^(\d+)% increased (Armour|Evasion Rating|Energy Shield) per (Red|Green|Blue|White) Socket on Main Hand Weapon$/i,
    build: (m, src) => {
      const def = m[2]!.toLowerCase();
      const stat = def === 'armour' ? 'Armour' : def.startsWith('evasion') ? 'Evasion' : 'EnergyShield';
      const color = capFirst(m[3]!);
      return [
        {
          ...mkMod(stat, 'INC', Number(m[1]), src),
          tags: [{ type: 'Multiplier', var: `${color}SocketInWeapon 1` }],
        },
      ];
    },
  },
  {
    pattern: /^.+ per (?:Red|Green|Blue|White) Socket$/i,
    build: (m, src, opts) => parseModCompositional(m[0], src, { ...opts, game: 'poe1' }),
  },
  // Round 3 Crafting & Equipment Audit: High-impact PoE 1 Eldritch / Influence / Synthesis / Incursion / Veiled / Corrupted rules
  {
    poe1Only: true,
    pattern: /^(Anger|Clarity|Determination|Discipline|Grace|Haste|Hatred|Malevolence|Precision|Pride|Purity of Elements|Purity of Fire|Purity of Ice|Purity of Lightning|Vitality|Wrath|Zealotry|Petrified Blood|Flesh and Stone|Blood and Sand|Dread Banner|Defiance Banner|War Banner) has (\d+(?:\.\d+)?)% increased Aura Effect$/i,
    build: (m, src) => {
      const canonicalAura = POE1_AURA_EFFECT_CANONICAL_NAMES[m[1]!.toLowerCase()] ?? m[1]!;
      return [mkMod(`AuraEffect:${canonicalAura}`, 'INC', Number(m[2]), src)];
    },
  },
  {
    poe1Only: true,
    pattern: /^(Bone Offering|Flesh Offering|Spirit Offering) has (\d+(?:\.\d+)?)% increased Effect$/i,
    build: (m, src) => {
      const lower = m[1]!.toLowerCase();
      const canonical =
        lower === 'bone offering'
          ? 'Bone Offering'
          : lower === 'flesh offering'
            ? 'Flesh Offering'
            : 'Spirit Offering';
      return [mkMod(`OfferingEffect:${canonical}`, 'INC', Number(m[2]), src)];
    },
  },
  {
    poe1Only: true,
    pattern: /^Arrows Chain \+?(\d+) times?$/i,
    build: (m, src) => [mkMod('ChainCountMax', 'BASE', Number(m[1]), src, ModFlag.Bow)],
  },
  {
    poe1Only: true,
    pattern: /^Intimidate Enemies for \d+ seconds? on Hit( with Attacks)?$/i,
    build: (m, src) => [mkMod('IntimidateOnHit', 'FLAG', true, src, m[1] ? ModFlag.Attack : 0)],
  },
  {
    poe1Only: true,
    pattern: /^Permanently Intimidate Enemies on Block$/i,
    build: (_, src) => [
      {
        ...mkMod('IntimidateOnHit', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'BlockedRecently' }],
      },
    ],
  },
  {
    poe1Only: true,
    pattern: /^Unnerve Enemies(?: for \d+ seconds?)? on Hit$/i,
    build: (_, src) => [mkMod('UnnerveOnHitChance', 'BASE', 100, src)],
  },
  {
    poe1Only: true,
    pattern: /^Your (All|Elemental|Physical|Fire|Cold|Lightning|Chaos) Damage can (Ignite|Shock|Freeze|Chill|Poison)(?: during Effect)?$/i,
    build: (m, src) => {
      const dmgKind = m[1]!.toLowerCase();
      const ailment = capFirst(m[2]!);
      if (dmgKind === 'all') {
        return [mkMod(`AllDamageCan${ailment}`, 'FLAG', true, src)];
      }
      if (dmgKind === 'elemental') {
        return ['Fire', 'Cold', 'Lightning'].map((el) => mkMod(`${el}Can${ailment}`, 'FLAG', true, src));
      }
      return [mkMod(`${capFirst(dmgKind)}Can${ailment}`, 'FLAG', true, src)];
    },
  },
  {
    poe1Only: true,
    pattern: /^Chaos Damage taken does not bypass Energy Shield while not on Low Life$/i,
    build: (_, src) => [
      {
        ...mkMod('ChaosDamageDoesNotBypassES', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'LowLife', neg: true }],
      },
    ],
  },
  {
    poe1Only: true,
    pattern: /^(?:Adds )?(\d+) to (\d+) (?:added )?(Physical|Fire|Cold|Lightning|Chaos) Damage against (Chilled or Frozen|Burning|Ignited|Chilled|Frozen|Shocked) Enemies$/i,
    build: (m, src) => {
      const minVal = Number(m[1]);
      const maxVal = Number(m[2]);
      const el = capFirst(m[3]!);
      const condRaw = m[4]!.toLowerCase();
      const condVar =
        condRaw === 'chilled or frozen'
          ? 'EnemyChilled|EnemyFrozen'
          : `Enemy${capFirst(condRaw)}`;
      const tags = [{ type: 'Condition' as const, var: condVar }];
      return [
        { ...mkMod(`${el}Min`, 'BASE', minVal, src), tags },
        { ...mkMod(`${el}Max`, 'BASE', maxVal, src), tags },
      ];
    },
  },
  {
    poe1Only: true,
    pattern: /^(\d+(?:\.\d+)?)% chance to Defend with 200% of Armour$/i,
    build: (m, src) => [mkMod('DefendWithDoubleArmourChance', 'BASE', Number(m[1]), src)],
  },
  {
    poe1Only: true,
    pattern: /^Gain Arcane Surge on Hit with Spells$/i,
    build: (_, src) => [
      mkMod('ArcaneSurgeOnHit', 'FLAG', true, src, ModFlag.Spell),
      mkMod('ArcaneSurgeOnSpellHit', 'FLAG', true, src, ModFlag.Spell),
    ],
  },
  {
    poe1Only: true,
    pattern: /^(\d+(?:\.\d+)?)% increased Effect of Socketed Abyss(?:al)? Jewels?$/i,
    build: (m, src) => [mkMod('SocketedAbyssJewelEffect', 'INC', Number(m[1]), src)],
  },
  // Wave 7I: Shard-C 10-build audit passives & uniques
  {
    pattern: /^Projectiles deal (\d+)% increased Damage with Hits and Ailments for each time they have Chained$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, 0, KeywordFlag.Hit | KeywordFlag.Ailment),
      tags: [{ type: 'PerStat', stat: 'Chain', div: 1 }, { type: 'SkillType', skillType: 'Projectile' }] }],
  },
  {
    pattern: /^Projectiles deal (\d+)% increased Damage with Hits and Ailments for each remaining Chain(?:, up to a maximum of (\d+)%)?$/i,
    build: (m, src) => {
      const value = Number(m[1]);
      const tags: ModTag[] = [
        { type: 'PerStat', stat: 'ChainRemaining', div: 1, ...(m[2] ? { limit: Number(m[2]) / value } : {}) },
        { type: 'SkillType', skillType: 'Projectile' },
      ];
      return [ModFlag.Hit, ModFlag.Ailment].map((flags) => ({ ...mkMod('Damage', 'INC', value, src, flags), tags }));
    },
  },
  {
    pattern: /^Projectiles deal (\d+)% increased Damage with Hits against nearby Enemies$/i,
    build: (m, src) => [mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Projectile | ModFlag.Hit)],
  },
  {
    pattern: /^\+(\d+) to maximum number of Sacred Wisps$/i,
    build: (m, src) => [mkMod('SacredWispsAdditionalMaxCount', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to number of Sacred Wisps Summoned$/i,
    build: (m, src) => [mkMod('SacredWispsAdditionalSummonedCount', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemy Monsters within \d+ metres have at least (\d+)% of Life Reserved$/i,
    build: (m, src) => [mkMod('EnemyLifeReservedPct', 'MAX', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance for Energy Shield Recharge to start when you Block$/i,
    build: (m, src) => [mkMod('ESRechargeOnBlockChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Projectiles cannot continue after colliding with targets$/i,
    build: (_, src) => [mkMod('ProjectilesCannotContinue', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Recoup Energy Shield instead of Life|Damage taken Recouped as Life is instead Recouped as Energy Shield|Life Recoup instead Recoups Energy Shield)$/i,
    build: (_, src) => [mkMod('RecoupESInsteadOfLife', 'FLAG', true, src)],
  },
  {
    pattern: /^Mark Skills Cost no Mana$/i,
    build: (_, src) => [mkMod('MarkSkillsCostNoMana', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Mana Recovery Rate during Effect of any Mana Flask$/i,
    build: (m, src) => [
      {
        ...mkMod('ManaRecoveryRate', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'UsingManaFlask' }],
      },
    ],
  },
  {
    pattern: /^(?:You have )?Consecrated Ground around you while stationary$/i,
    build: (_, src) => [mkMod('ConsecratedGroundWhileStationary', 'FLAG', true, src)],
  },
  {
    pattern: /^Effects of Consecrated Ground you create Linger for \d+ seconds$/i,
    build: (_, src) => [mkMod('ConsecratedGroundLinger', 'FLAG', true, src)],
  },
  {
    pattern: /^Enemies Ignited by you during Effect have Malediction$/i,
    build: (_, src) => [
      {
        ...mkMod('MaledictionOnIgnite', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'UsingFlask' }],
      },
    ],
  },
  // v0.3.3 Defence Masteries, Wickerman 4-Slot Defences & Warning Call
  {
    pattern: /^(\d+)% increased Armour and Energy Shield from Equipped Body Armour if Equipped Helmet,\s*Gloves,?\s*and Boots all have Armour and Energy Shield$/i,
    build: (m, src) => {
      const val = Number(m[1]);
      const tags = [{ type: 'Condition' as const, var: 'HelmetGlovesBootsHaveArmourAndES' }];
      return [
        { ...mkMod('ArmourFromBodyArmour', 'INC', val, src), tags },
        { ...mkMod('EnergyShieldFromBodyArmour', 'INC', val, src), tags },
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Armour|Evasion Rating|Evasion|Energy Shield) from Equipped Helmet,\s*Body Armour,\s*Gloves,?\s*and Boots$/i,
    build: (m, src) => {
      const val = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
      const rawKind = m[3]!.toLowerCase();
      const stat =
        rawKind === 'armour'
          ? 'Armour'
          : rawKind === 'energy shield'
            ? 'EnergyShield'
            : 'Evasion';
      return (['Helmet', 'BodyArmour', 'Gloves', 'Boots'] as const).map((slot) =>
        mkMod(`${stat}From${slot}`, 'INC', val, src),
      );
    },
  },
  {
    pattern: /^Gain (\d+)% increased Armour per (\d+) Power for \d+ seconds when you Warcry,\s*up to a maximum of (\d+)%$/i,
    build: (m, src) => [
      {
        ...mkMod('Armour', 'INC', Number(m[1]), src),
        tags: [
          {
            type: 'PerStat' as const,
            stat: 'WarcryPower',
            div: Number(m[2]),
            limit: Number(m[3]),
            limitTotal: true,
          } as unknown as NonNullable<Mod['tags']>[number],
          { type: 'Condition' as const, var: 'UsedWarcryInPast8Seconds' },
        ],
      },
    ],
  },
  // Hidden Forbidden Flesh/Flame notables & general PoE 1 mechanics:
  // Harness the Void: "27% chance to gain 25% of Non-Chaos Damage with Hits as Extra Chaos Damage"
  {
    pattern: /^(\d+(?:\.\d+)?)% chance to gain (\d+(?:\.\d+)?)% of Non-Chaos Damage with Hits as Extra Chaos Damage$/i,
    build: (m, src) => [
      mkMod(
        'NonChaosDamageGainAsChaos',
        'BASE',
        Math.round(Number(m[1]) * Number(m[2])) / 100,
        src,
        ModFlag.Hit,
      ),
    ],
  },
  // Fatal Flourish: "Non-Travel Attack Skills Repeat an additional Time"
  {
    pattern: /^Non-Travel Attack Skills Repeat an additional Time$/i,
    build: (_, src) => [
      {
        ...mkMod('RepeatCount', 'BASE', 1, src, ModFlag.Attack),
        tags: [{ type: 'SkillType', skillType: 'Travel', neg: true }],
      },
    ],
  },
  // Fatal Flourish: "Final Repeat of Attack Skills deals 60% more Damage"
  {
    pattern: /^Final Repeat of Attack Skills deals (\d+(?:\.\d+)?)% more Damage$/i,
    build: (m, src) => [mkMod('RepeatFinalDamage', 'MORE', Number(m[1]), src, ModFlag.Attack)],
  },
  // Fury of Nature: "Non-Damaging Elemental Ailments you inflict have 100% more Effect"
  {
    pattern: /^Non-Damaging Elemental Ailments you inflict have (\d+(?:\.\d+)?)% more Effect$/i,
    build: (m, src) => [mkMod('NonDamagingAilmentEffect', 'MORE', Number(m[1]), src)],
  },
  {
    pattern: /^Acrobatics$/i,
    build: (_, src) => [
      mkMod('Acrobatics', 'FLAG', true, src),
      mkMod('ConvertSpellSuppressionToSpellDodge', 'FLAG', true, src),
      mkMod('SpellSuppressionChance', 'OVERRIDE', 0, src),
    ],
  },
  {
    pattern: /^Modifiers to Chance to Suppress Spell Damage instead apply to Chance to Dodge Spell Hits at (\d+)% of their value$/i,
    build: (m, src) => [
      mkMod('ConvertSpellSuppressionToSpellDodge', 'FLAG', true, src),
      mkMod('ConvertSpellSuppressionToSpellDodgePct', 'MAX', Number(m[1]), src),
      mkMod('SpellSuppressionChance', 'OVERRIDE', 0, src),
    ],
  },
  {
    pattern: /^Maximum Chance to Dodge Spell Hits is (\d+)%$/i,
    build: (m, src) => [mkMod('SpellDodgeChanceMax', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^([+-]\d+)% to maximum Chance to Dodge (Attack|Spell) Hits$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}DodgeChanceMax`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You can Evade all Hits$/i,
    build: (_, src) => [mkMod('Acrobatics', 'FLAG', true, src)],
  },
  {
    pattern: /^Bleeding you inflict is Aggravated$/i,
    build: (_, src) => [
      { ...mkMod('AggravatedBleed', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'EnemyBleeding' }] },
    ],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Critical (?:Hit|Strike) Chance (?:against|while|when|if) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (
        tags.length > 0 &&
        /^\d+% (?:increased|reduced|more|less) Critical (?:Hit|Strike) Chance$/i.test(baseLine)
      ) {
        return [{ ...mkMod('CritChance', type, value, src), tags }];
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      if (type === 'MORE') return [];
      return [mkMod('ConditionalCritChance', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Attack Speed (?:while|when|if|against) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced|more|less) Attack Speed$/i.test(baseLine)) {
        return [{ ...mkMod('Speed', type, value, src, ModFlag.Attack), tags }];
      }
      return [mkMod('ConditionalSpeed', type, value, src, ModFlag.Attack)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Cast Speed (?:while|when|if|against) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced|more|less) Cast Speed$/i.test(baseLine)) {
        return [{ ...mkMod('Speed', type, value, src, ModFlag.Spell), tags }];
      }
      return [mkMod('ConditionalSpeed', type, value, src, ModFlag.Spell)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Attack and Cast Speed (?:while|when|if|against) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (
        tags.length > 0 &&
        /^\d+% (?:increased|reduced|more|less) Attack and Cast Speed$/i.test(baseLine)
      ) {
        return [
          { ...mkMod('Speed', type, value, src, ModFlag.Attack), tags },
          { ...mkMod('Speed', type, value, src, ModFlag.Spell), tags },
        ];
      }
      return [
        mkMod('ConditionalSpeed', type, value, src, ModFlag.Attack),
        mkMod('ConditionalSpeed', type, value, src, ModFlag.Spell),
      ];
    },
  },
  {
    pattern: /^(?:Equipment and Skill Gems have )?(\d+)% (increased|reduced) Attribute Requirements$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('AttributeRequirements', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) bonuses? gained from Equipped Quiver$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('QuiverEffect', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% faster start of Energy Shield Recharge(?: while .+)?$/i,
    build: (m, src) => [mkMod('EnergyShieldRechargeDelay', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Energy Shield Recharge Rate(?: while .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('EnergyShieldRechargeRate', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Mana Regeneration [Rr]ate (?:while|if) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('ConditionalManaRegen', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (Life|Mana|Energy Shield) Recovery [Rr]ate$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const stat = m[3]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : m[3]!;
      return [mkMod(`${stat}RecoveryRate`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% reduced Armour, Evasion(?: Rating)? and Energy Shield$/i,
    build: (m, src) => {
      const v = -Number(m[1]);
      return [
        mkMod('Armour', 'INC', v, src),
        mkMod('Evasion', 'INC', v, src),
        mkMod('EnergyShield', 'INC', v, src),
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Area of Effect(?: for Attacks)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const flags = /for Attacks$/i.test(m[0]!) ? ModFlag.Attack : 0;
      return [mkMod('AreaOfEffect', type, value, src, flags)];
    },
  },
  {
    pattern: /^(\d+)% increased Area of Effect (?:of Curses|of Ancestrally Boosted Attacks|if .+)$/i,
    build: (m, src) => [mkMod('AreaOfEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Totem|Trap|Grenade|Hazard|Ballista|Thorns|Parry) [Dd]amage$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const kind = m[3]!.toLowerCase();
      if (kind === 'grenade') {
        return [
          {
            ...mkMod('Damage', type, value, src),
            tags: [{ type: 'SkillType', skillType: 'Grenade' }],
          },
        ];
      }
      if (kind === 'hazard') {
        return [
          {
            ...mkMod('Damage', type, value, src),
            tags: [{ type: 'SkillType', skillType: 'Hazard' }],
          },
        ];
      }
      if (kind === 'totem') {
        return [mkMod('Damage', type, value, src, 0, KeywordFlag.Totem)];
      }
      if (kind === 'ballista') {
        return [{ ...mkMod('Damage', type, value, src, 0, KeywordFlag.Totem),
          tags: [{ type: 'Condition' as const, var: 'BallistaSkill' }] }];
      }
      if (kind === 'trap') {
        return [mkMod('Damage', type, value, src, 0, KeywordFlag.Trap)];
      }
      return [mkMod(`${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}Damage`, type, value, src)];
    },
  },
  {
    pattern: /^Poisons(?: you inflict)? deal [Dd]amage (\d+)% faster$/i,
    build: (m, src) => [mkMod('PoisonFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Ignites you inflict deal Damage (\d+)% faster$/i,
    build: (m, src) => [mkMod('IgniteFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) [Dd]uration of (Damaging Ailments|Elemental Ailments|Ailments|Poisons?|Ignites?|Bleedings?|Shocks?|Chills?)(?: you inflict| on Enemies)?(?: (?:against|while|if|when|with) .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const kind = m[3]!.toLowerCase();
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (tags.length === 0 && /\b(?:against|while|if|when)\b|\bwith Critical\b/i.test(baseLine)) {
        return [];
      }
      const stat =
        kind === 'damaging ailments'
          ? 'DamagingAilmentDuration'
          : kind === 'elemental ailments'
            ? 'EnemyElementalAilmentDuration'
            : kind === 'ailments'
              ? 'EnemyAilmentDuration'
              : kind.startsWith('poison')
                ? 'EnemyPoisonDuration'
                : kind.startsWith('ignite')
                  ? 'EnemyIgniteDuration'
                  : kind.startsWith('bleed')
                    ? 'EnemyBleedDuration'
                    : kind.startsWith('shock')
                      ? 'EnemyShockDuration'
                      : 'EnemyChillDuration';
      const mod = mkMod(stat, type, value, src);
      return [tags.length > 0 ? { ...mod, tags } : mod];
    },
  },
  {
    pattern: /^(\d+)% increased (Ignite|Bleeding|Poison|Shock|Chill|Duration of Damaging Ailments|Duration of Elemental Ailments|Pin|Armour Break|Curse|Hazard|Elemental Infusion|Archon Buff|Minion|Parried Debuff)(?: Duration)?(?: on Enemies)?$/i,
    build: (m, src) => {
      const lower = m[2]!.toLowerCase();
      if (lower === 'duration of damaging ailments') {
        return [mkMod('DamagingAilmentDuration', 'INC', Number(m[1]), src)];
      }
      if (lower === 'duration of elemental ailments') {
        return [mkMod('ElementalAilmentDuration', 'INC', Number(m[1]), src)];
      }
      const key = m[2]!.replace(/\s+/g, '');
      return [mkMod(`${key}Duration`, 'INC', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% increased Knockback Distance$/i,
    build: (m, src) => [mkMod('KnockbackDistance', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Debuffs on you expire (\d+)% faster$/i,
    build: (m, src) => [mkMod('DebuffExpiryRate', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:effect|Effect|Magnitude|Duration) of (Curses|Shock|Chill|Ignite|Bleeding|Ailments) on [Yy]ou$/i,
    build: (m, src) => [mkMod(`${m[2]}OnSelfReduction`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% of (?:Physical |Elemental )?Damage taken Recouped as (Life|Mana|Energy Shield)(?: while .+)?$/i,
    build: (m, src) => {
      const target = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : m[2]!;
      return [mkMod(`${target}Recoup`, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^Recover (\d+) Life when you Block$/i,
    build: (m, src) => [mkMod('LifeOnBlock', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (?:Flask )?(Life|Mana|Life and Mana) Recovery(?: rate)? from Flasks(?: .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const t = m[3]!.toLowerCase();
      if (t === 'life and mana') {
        return [
          mkMod('FlaskLifeRecovery', type, value, src),
          mkMod('FlaskManaRecovery', type, value, src),
        ];
      }
      return [mkMod(`Flask${t === 'life' ? 'Life' : 'Mana'}Recovery`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% increased Flask (Life|Mana) Recovery rate$/i,
    build: (m, src) => [mkMod(`Flask${m[2]}RecoveryRate`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (Attack |Spell |Melee |Projectile |Area |Elemental |Fire |Cold |Lightning |Physical |Chaos )?Damage (?:with Hits )?(?:while|when|against|if) .+$/i,
    build: (m, src) => {
      if (/shapeshift/i.test(m[0]!)) return [];
      const { type, value } = signedVal(m[1]!, m[2]!);
      const scope = (m[3] ?? '').trim().toLowerCase();
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (tags.length > 0) {
        const baseMatch = baseLine.match(
          /^\d+% (?:increased|reduced|more|less) (?:(Attack|Spell|Melee|Projectile|Area|Elemental|Fire|Cold|Lightning|Physical|Chaos) )?Damage( with Hits)?$/i,
        );
        if (baseMatch) {
          const hitKeyword = baseMatch[2] ? KeywordFlag.Hit : 0;
          if (scope === 'attack') {
            return [{ ...mkMod('Damage', type, value, src, ModFlag.Attack, hitKeyword), tags }];
          }
          if (scope === 'spell') {
            return [{ ...mkMod('Damage', type, value, src, ModFlag.Spell, hitKeyword), tags }];
          }
          if (scope === 'melee') {
            return [{ ...mkMod('Damage', type, value, src, ModFlag.Melee, hitKeyword), tags }];
          }
          if (scope === 'projectile') {
            return [{ ...mkMod('Damage', type, value, src, ModFlag.Projectile, hitKeyword), tags }];
          }
          if (scope === 'area') {
            return [{ ...mkMod('Damage', type, value, src, ModFlag.Area, hitKeyword), tags }];
          }
          if (scope) {
            const cap = scope.charAt(0).toUpperCase() + scope.slice(1);
            return [{ ...mkMod(`${cap}Damage`, type, value, src, 0, hitKeyword), tags }];
          }
          return [{ ...mkMod('Damage', type, value, src, 0, hitKeyword), tags }];
        }
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) {
        return /Damage with Hits\b/i.test(m[0]!)
          ? comp.map((mod) => ({ ...mod, flags: mod.flags & ~ModFlag.Hit,
              keywordFlags: mod.keywordFlags | KeywordFlag.Hit }))
          : comp;
      }
      // Only absorb unmatched "increased" lines into ConditionalDamage; let specialized more/less/reduced rules match below
      if (m[2]!.toLowerCase() !== 'increased') return [];
      if (scope === 'attack') return [mkMod('ConditionalDamage', type, value, src, ModFlag.Attack)];
      if (scope === 'spell') return [mkMod('ConditionalDamage', type, value, src, ModFlag.Spell)];
      if (scope === 'melee') return [mkMod('ConditionalDamage', type, value, src, ModFlag.Melee)];
      if (scope) {
        const cap = scope.charAt(0).toUpperCase() + scope.slice(1);
        return [mkMod(`Conditional${cap}Damage`, type, value, src)];
      }
      return [mkMod('ConditionalDamage', type, value, src)];
    },
  },
  {
    pattern: /^(Empowered Attacks|Ancestrally Boosted Attacks|Attack Skills|Channelling Skills|Triggered Spells|Invocated Spells|Herald Skills|Projectiles) deal (\d+)% increased (?:Spell )?Damage(?: .+)?$/i,
    build: (m, src) => {
      const subject = m[1]!.toLowerCase();
      const val = Number(m[2]);
      // PoB 2 ModParser.lua:2705-2707 — MUST route Empowered & Ancestrally Boosted BEFORE compositionalModParser
      // so they scale exerted/boosted multipliers instead of leaking as unconditional Damage INC!
      if (subject === 'empowered attacks') {
        return [
          {
            ...mkMod('EmpoweredIncrease', 'INC', val, src, ModFlag.Attack),
            tags: [{ type: 'Condition', var: 'Empowered' }],
          },
        ];
      }
      if (subject === 'ancestrally boosted attacks') {
        return [mkMod('AncestralBoostIncrease', 'INC', val, src, ModFlag.Attack)];
      }
      if (subject === 'channelling skills') {
        return [
          {
            ...mkMod('Damage', 'INC', val, src),
            tags: [{ type: 'SkillType', skillType: 'Channel' }],
          },
        ];
      }
      if (subject === 'triggered spells' || subject === 'invocated spells') {
        return [
          {
            ...mkMod('Damage', 'INC', val, src, ModFlag.Spell),
            tags: [{ type: 'SkillType', skillType: 'Triggered' }],
          },
        ];
      }
      if (subject === 'herald skills') {
        return [
          {
            ...mkMod('Damage', 'INC', val, src),
            tags: [{ type: 'SkillType', skillType: 'Herald' }],
          },
        ];
      }
      const { baseLine, tags } = parseConditionalSuffix(m[0]!);
      if (tags.length > 0) {
        const hitFlag = /\bwith Hits\b/i.test(baseLine) ? ModFlag.Hit : 0;
        if (subject === 'projectiles') {
          return [{ ...mkMod('Damage', 'INC', val, src, ModFlag.Projectile | hitFlag), tags }];
        }
        if (subject === 'attack skills') {
          return [{ ...mkMod('Damage', 'INC', val, src, ModFlag.Attack | hitFlag), tags }];
        }
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0) return comp;
      const hasTrailingCondition = /\b(?:against|while|when|if|per|for each)\b/i.test(m[0]!);
      if (subject === 'attack skills' && !hasTrailingCondition) {
        return [mkMod('Damage', 'INC', val, src, ModFlag.Attack)];
      }
      if (subject === 'projectiles' && !hasTrailingCondition) {
        return [mkMod('Damage', 'INC', val, src, ModFlag.Projectile)];
      }
      const flags = subject.includes('attack')
        ? ModFlag.Attack
        : subject.includes('spell')
          ? ModFlag.Spell
          : subject.includes('projectile')
            ? ModFlag.Projectile
            : 0;
      return [mkMod('ConditionalDamage', 'INC', val, src, flags)];
    },
  },
  {
    pattern: /^Minions have (\d+)% (?:increased|additional) (Area of Effect|Critical Hit Chance|Physical Damage Reduction|Cooldown Recovery Rate for Command Skills)$/i,
    build: (m, src) => [mkMod(`Minion${m[2]!.replace(/\s+/g, '')}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Life|Mana) Cost of Skills$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`${m[3]}Cost`, type, value, src)];
    },
  },
  {
    pattern: /^Gain (\d+) Rage (?:on Melee(?: Axe)? Hit|when Hit by an Enemy)$/i,
    build: (m, src) => [mkMod('RageOnHit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+) Rage on Attack Hit$/i,
    build: (m, src) => [mkMod('RageOnHit', 'BASE', Number(m[1]), src, ModFlag.Attack | ModFlag.Hit)],
  },
  {
    pattern: /^Inherent Rage loss starts (\d+(?:\.\d+)?) seconds? later$/i,
    build: (m, src) => [mkMod('RageLossDelay', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Frenzy|Power|Endurance|Endurance, Frenzy and Power) Charge Duration$/i,
    build: (m, src) => [mkMod('ChargeDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance (?:that if you would gain|when you gain a) (Power|Frenzy|Endurance) Charges?/i,
    build: (m, src) => [mkMod(`${m[2]}ChargeBonusChance`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased total Power counted by Warcries$/i,
    build: (m, src) => [mkMod('WarcryPower', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of (?:(Physical) )?Damage as Extra Damage of a [Rr]andom Element( while Shapeshifted)?$/i,
    build: (m, src) => {
      const perEle = Number(m[1]) / 3;
      const prefix = m[2] ? 'PhysicalDamageGainAs' : 'DamageGainAs';
      const tags = m[3] ? [{ type: 'Condition' as const, var: 'Shapeshifted' }] : undefined;
      return (['Fire', 'Cold', 'Lightning'] as const).map((el) => ({
        name: `${prefix}${el}`,
        type: 'BASE' as const,
        value: perEle,
        flags: 0,
        keywordFlags: 0,
        source: src,
        ...(tags ? { tags } : {}),
      }));
    },
  },
  {
    pattern: /^Hits have (\d+(?:\.\d+)?)% chance to treat Enemy Monster Elemental Resistance values as inverted$/i,
    build: (m, src) => [mkMod('HitsInvertEleResChance', 'BASE', Number(m[1]), src, ModFlag.Hit)],
  },
  {
    pattern: /^(\d+)% (more|less) (Maximum|Minimum) (Physical|Fire|Cold|Lightning|Chaos) (?:(Attack) )?Damage$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]);
      const bound = m[3]!.toLowerCase() === 'maximum' ? 'Max' : 'Min';
      const dt = `${m[4]!.charAt(0).toUpperCase()}${m[4]!.slice(1).toLowerCase()}`;
      const flags = m[5] ? ModFlag.Attack : 0;
      return [mkMod(`${dt}${bound}Damage`, 'MORE', val, src, flags)];
    },
  },
  {
    pattern: /^(\d+)% increased Attack Damage per (\d+) (?:Item )?Armour (?:and|or) Evasion(?: Rating)? on (?:Equipped )?Shield$/i,
    build: (m, src) => [
      {
        name: 'Damage',
        type: 'INC',
        value: Number(m[1]),
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: src,
        tags: [{ type: 'PerStat', stat: 'ShieldArmourAndEvasion', div: Number(m[2]) }],
      },
    ],
  },
  {
    pattern: /^(Fire|Cold|Lightning) Exposure you inflict (?:lowers (?:total )?\1 Resistance by an (?:extra|additional) |applies an extra -?)(\d+)%(?: to \1 Resistance)?$/i,
    build: (m, src) => [mkMod(`Extra${m[1]}Exposure`, 'BASE', Number(m[2]), src)],
  },
  {
    pattern: /^Minions gain (\d+)% of (Physical|Fire|Cold|Lightning|Elemental) Damage as (?:Extra )?(Fire|Cold|Lightning|Chaos|Physical) Damage$/i,
    build: (m, src) => [
      mkMod(`Minion${m[2]}DamageGainAs${m[3]}`, 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion),
    ],
  },
  {
    pattern: /^Gain Unholy Might on Block for \d+ seconds$/i,
    build: (_, src) => [
      {
        ...mkMod('Condition:UnholyMight', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'BlockedRecently' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% chance to Intimidate Enemies for \d+ seconds on Hit$/i,
    build: (m, src) => {
      const chance = Number(m[1]);
      return chance >= 100
        ? [mkMod('ChanceToIntimidateOnHit', 'BASE', chance, src), mkMod('IntimidateOnHit', 'FLAG', true, src)]
        : [mkMod('ChanceToIntimidateOnHit', 'BASE', chance, src)];
    },
  },
  {
    pattern: /^(\d+)% chance to inflict (Fire|Cold|Lightning) Exposure on (?:Critical )?Hit$/i,
    build: (m, src) => [mkMod(`${m[2]}ExposureChance`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of (Fire|Cold|Lightning) Damage as Extra (Fire|Cold|Lightning|Chaos|Physical) Damage$/i,
    build: (m, src) => {
      const from = `${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1).toLowerCase()}`;
      const to = `${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}`;
      return [mkMod(`${from}DamageGainAs${to}`, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^Enemies take (\d+)% increased Damage for each type of (?:Elemental )?Ailment (?:you have inflicted on|affecting|on) them$/i,
    build: (m, src) => [
      { ...mkMod('EnemyDamageTakenPerAilmentType', 'BASE', Number(m[1]), src), target: 'player' },
    ],
  },
  {
    pattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) [Dd]amage to Unarmed(?: Melee)? (?:Hits|Attacks)$/i,
    build: (m, src) => {
      const el = `${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}`;
      const flags = /Melee/i.test(m[0]!) ? ModFlag.Attack | ModFlag.Melee : ModFlag.Attack;
      return [
        { ...mkMod(`${el}Min`, 'BASE', Number(m[1]), src, flags), tags: [{ type: 'Condition', var: 'Unarmed' }] },
        { ...mkMod(`${el}Max`, 'BASE', Number(m[2]), src, flags), tags: [{ type: 'Condition', var: 'Unarmed' }] },
      ];
    },
  },
  {
    pattern: /^Damage of Enemies Hitting you is Unlucky( while you are on Low Life)?$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageUnlucky', 'FLAG', true, src),
        ...(m[1] ? { tags: [{ type: 'Condition' as const, var: 'LowLife' }] } : {}),
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Explicit Resistance Modifier magnitudes$/i,
    build: (m, src) => [mkMod('ExplicitResistanceModMagnitude', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot Leech Mana$/i,
    build: (_, src) => [mkMod('CannotLeechMana', 'FLAG', true, src)],
  },
  {
    pattern: /^Defend with (\d+)% of Armour against (Critical Hits|Projectile Attacks)$/i,
    build: (m, src) => [
      mkMod(
        m[2]!.toLowerCase().startsWith('crit') ? 'ArmourAgainstCritPct' : 'ArmourAgainstProjectilePct',
        'BASE',
        Number(m[1]),
        src,
      ),
    ],
  },
  // Exhaustive static-data parity rules shared with PoE 1 (Vaal Pact, Resonance, Lethe Shade, Midnight Bargain, Impale, Buff Expiry, Flask Charges, Totem AoE)
  {
    pattern: /^Cannot Recover Life other than from Leech$/i,
    build: (_, src) => [
      mkMod('VaalPact', 'FLAG', true, src),
      mkMod('CannotRecoverLifeOtherThanLeech', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Gain (Power|Frenzy|Endurance) Charges instead of (Power|Frenzy|Endurance) Charges$/i,
    build: (m, src) => [
      mkMod('Resonance', 'FLAG', true, src),
      mkMod(`Gain${m[1]}InsteadOf${m[2]}`, 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Take (\d+)% (less|more) Damage over Time if you(?:'ve| have| haven't) started taking Damage over Time in the past second$/i,
    build: (m, src) => [
      mkMod('Heartstopper', 'FLAG', true, src),
      mkMod('DotDamageTaken', 'MORE', m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]), src),
    ],
  },
  {
    pattern: /^(\d+)% chance to (inflict Bleeding|Daze|Blind Enemies|Impale) on (?:Spell )?Hit(?: with Attacks)?$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const stat = kind.includes('bleed')
        ? 'BleedChance'
        : kind.includes('daze')
          ? 'DazeChance'
          : kind.includes('blind')
            ? 'BlindChance'
            : 'ImpaleChance';
      return [mkMod(stat, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^Buffs on you expire (\d+)% slower$/i,
    build: (m, src) => [mkMod('BuffExpiryRate', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:Life |Mana )?(Flask|Charm|Flask and Charm) Charges (?:gained|used)(?: from Mana Flasks)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`${m[3]!.replace(/\s+/g, '')}Charges`, type, value, src)];
    },
  },
  {
    pattern: /^Reserves (\d+)% of Life$/i,
    build: (m, src) => [mkMod('LifeReservedPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Area of Effect for Skills used by Totems$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('AreaOfEffect', type, value, src, 0, KeywordFlag.Totem)];
    },
  },
  {
    pattern: /^Can't use Helmets?$/i,
    build: (_, src) => [mkMod('CantUseHelmet', 'FLAG', true, src)],
  },
  {
    pattern: /^Your Critical Strike Chance is Lucky$/i,
    build: (_, src) => [mkMod('CritChanceLucky', 'FLAG', true, src)],
  },
  {
    pattern: /^Your Damage with Critical Strikes is Lucky$/i,
    build: (_, src) => [mkMod('CritLucky', 'FLAG', true, src), mkMod('CritDamageLucky', 'FLAG', true, src)],
  },
  {
    pattern: /^You are Blind$/i,
    build: (_, src) => [
      { ...mkMod('Condition:Blinded', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'CannotBeBlinded', neg: true }] },
      { ...mkMod('Blind', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'CannotBeBlinded', neg: true }] },
    ],
  },
  {
    pattern: /^(\d+)% more Melee Critical Strike Chance while Blinded$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'MORE', Number(m[1]), src, ModFlag.Melee),
        tags: [
          { type: 'Condition', var: 'Blinded' },
          { type: 'Condition', var: 'CannotBeBlinded', neg: true },
        ],
      },
    ],
  },
  {
    pattern: /^Chance to Evade Hits is based off of (\d+)% of your Ward instead of your Evasion Rating$/i,
    build: (m, src) => [
      mkMod('EvadeChanceBasedOnWard', 'FLAG', true, src),
      mkMod('EvadeChanceBasedOnWardPercent', 'OVERRIDE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Physical Damage Reduction from Hits is based off of (\d+)% of your Ward instead of your Armour$/i,
    build: (m, src) => [
      mkMod('PhysicalReductionBasedOnWard', 'FLAG', true, src),
      mkMod('PhysicalReductionBasedOnWardPercent', 'OVERRIDE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Life Recovery from Non-Instant Leech is not applied$/i,
    build: (_, src) => [mkMod('UnaffectedByNonInstantLifeLeech', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% additional Physical Damage Reduction for every (\d+)% Life Recovery per second from Leech$/i,
    build: (m, src) => [
      {
        ...mkMod('PhysDamageReduction', 'BASE', Number(m[1]), src),
        tags: [
          { type: 'PerStat', stat: 'MaxLifeLeechRatePercent', div: Number(m[2]) },
          { type: 'Condition', var: 'Leeching' },
        ],
      },
    ],
  },
  // CalcSetup turns these local modifiers into ordinary hidden supports.
  ...([
    [/^(?:Trigger|Cast) a Socketed Lightning Spell on Hit(?:, with a [\d.]+ second Cooldown)?$/i, 'poe1_supportuniquemjolnerlightningspellscastonhit'],
    [/^Trigger Level \d+ Temporal Mirage on using a Movement Attack$/i, 'poe1_supportuniquesuspendintimecanuse'],
    [/^Trigger Socketed Spells when you Focus(?:, with a [\d.]+ second Cooldown)?$/i, 'poe1_supporttriggerspellfromhelmet'],
    [/^Trigger a Socketed Elemental Spell on Block, with a [\d.]+ second Cooldown$/i, 'poe1_supporttriggerelementalspellonblock'],
    [/^Trigger a Socketed Spell when you Block, with a [\d.]+ second Cooldown$/i, 'poe1_supportuniquevirulencespellscastonblock'],
  ] as const).map(([pattern, id]): ModRule => ({
    pattern,
    build: (_, src) => [mkMod('SocketedTriggerSupport', 'LIST', id, src)],
  })),
  {
    pattern: /^Skills gain a Base Life Cost equal to (\d+)% of Base Mana Cost$/i,
    build: (m, src) => [mkMod('BaseManaCostAsLifeCost', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(?:Regenerate (\d+) Life per second|(\d+)% increased Maximum Life) if no Equipped Items are Corrupted$/i,
    build: (m, src) => [{
      ...mkMod(m[1] ? 'LifeRegen' : 'Life', m[1] ? 'BASE' : 'INC', Number(m[1] ?? m[2]), src),
      tags: [{ type: 'MultiplierThreshold', var: 'CorruptedItem', threshold: 0, upper: true }],
    }],
  },
];

/**
 * Standalone parser helper for PoE 1 extended rules (English or Chinese input).
 */
export function parsePoe1ExtraModLine(rawLine: string, source: string): Mod[] {
  const canonical = normalizeStatLineToEn(rawLine);
  if (!canonical) return [];
  for (const rule of POE1_EXTRA_MOD_RULES) {
    const match = canonical.match(rule.pattern);
    if (match) {
      return rule.build(match, source);
    }
  }
  return [];
}
