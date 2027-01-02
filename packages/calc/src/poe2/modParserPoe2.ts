import { getPassiveMods, getTreeForGame, type PassiveStructuredModsPayload } from '@webpob/data';
import { getStructuredPassiveMods } from '../statMatcher.js';
import { KeywordFlag, ModFlag, type Mod, type ModTag, type ModType } from '@webpob/core';
import { isPoe2AffinityGrantLine, lookupPoe2Affinity } from '@webpob/i18n';
import { parseModCompositional } from '../compositionalModParser.js';
import { parseModLine, type ParseModOptions } from '../modParser.js';
import { parseConditionalSuffix } from '../modTagEval.js';
import { poe2HitCondition } from './hitConditions.js';
import { EXPLICIT_RESISTANCE_MAGNITUDE } from './resistanceMagnitude.js';
import { POE2_SYNC_2779_MOD_RULES } from './poe2Sync2779ModRules.js';
import { POE2_SYNC_2873_MOD_RULES } from './poe2Sync2873ModRules.js';
import { POE2_V027_TRACK3_RULES } from './poe2V027Track3Mods.js';

// Legacy tuples only encode numeric values and boolean flags. Keep non-scalar
// effects separate so older consumers never apply a conditional grant unconditionally.
type PassivePayload = PassiveStructuredModsPayload & {
  extraMods?: Record<string, Omit<Mod, 'source'>[]>;
};

const emptyCharmEffectPattern = /^(?:Charms applied to you have (\d+(?:\.\d+)?)% increased Effect|(\d+(?:\.\d+)?)% increased Charm Effect) per Empty Charm Slot$|^(\d+(?:\.\d+)?)% increased Effect of Charms for each of your empty Charm slots$/i;

export function poe2PassiveMods(nodeId: number, source: string, version: string): Mod[] {
  const table = getPassiveMods('poe2', version) as PassivePayload | null;
  const plain = getStructuredPassiveMods('poe2', nodeId, source, version)?.mods ?? [];
  const extra = table?.extraMods?.[nodeId] ?? [];
  const migrated = extra.map(mod => ({
    ...mod, source,
    tags: mod.tags?.flatMap(tag => tag.type === 'SkillType' && tag.skillType === 'Ambushing' ? ambushTags : [tag]),
  }));
  // The shipped structured table predates support for Charm effect per empty slot.
  const hasCharmEffect = migrated.some(mod => mod.name === 'CharmEffect' &&
    mod.tags?.some(tag => tag.type === 'PerStat' && tag.stat === 'EmptyCharms'));
  const lines = table && !hasCharmEffect ? getTreeForGame('poe2', version)?.nodes[nodeId]?.stats : undefined;
  const charmMods = lines?.filter(line => emptyCharmEffectPattern.test(line))
    .flatMap(line => parseModLine(line, source, { game: 'poe2' })) ?? [];
  return [...plain, ...migrated, ...charmMods];
}

export interface Poe2ParserRule {
  pattern: RegExp;
  build: (match: RegExpMatchArray, source: string, options?: ParseModOptions) => Mod[];
}

const TRIBUTE_THRESHOLD_PATTERN = /^(.+) (?:while|if) you have at least (\d+) Tribute$/i;

export const CHOSEN_SKILL_WARD_RULE = /^•?\s*Chosen Skill has (\d+)% increased Runic Ward Cost Efficiency and no (?:base )?Reservation$/i;
export const POE2_NO_OP_STAT = /^(?:Grants Level \d+ Summon Triggerbots|Exposure you inflict does not expire on enemies affected by an Elemental Ailment)$/i;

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

function nonChaosToChaos(pct: number, source: string, flags = 0): Mod[] {
  return ['Physical', 'Lightning', 'Cold', 'Fire'].map(type =>
    mkMod(`${type}DamageConvertToChaos`, 'BASE', pct, source, flags));
}

function elementalAilmentChance(type: ModType, value: number, source: string, tags: ModTag[]): Mod[] {
  return ['IgniteChance', 'FreezeChance', 'ShockChance'].map(name =>
    ({ ...mkMod(name, type, value, source), tags }));
}

function perTribute(mod: Mod, divisor: string): Mod {
  return { ...mod, tags: [{ type: 'Multiplier', var: 'Tribute', div: Number(divisor) }] };
}

function signedVal(amount: string, kind: string): { type: ModType; value: number } {
  const n = Number(amount);
  const k = kind.toLowerCase();
  if (k === 'reduced') return { type: 'INC', value: -n };
  if (k === 'less') return { type: 'MORE', value: -n };
  if (k === 'more') return { type: 'MORE', value: n };
  return { type: 'INC', value: n };
}

function weaponToFlag(weapon: string): number {
  const w = weapon.toLowerCase();
  // Traps use a keyword scope, including spell traps, rather than all attacks.
  if (w === 'trap' || w === 'traps') return 0;
  if (w.includes('two handed') || w.includes('two-handed')) return ModFlag.Weapon2H;
  if (w.includes('one handed') || w.includes('one-handed')) return ModFlag.Weapon1H;
  if (w.includes('quartersta')) return ModFlag.Quarterstaff;
  if (w.includes('crossbow')) return ModFlag.Crossbow;
  if (w.includes('bow')) return ModFlag.Bow;
  if (w.includes('flail')) return ModFlag.Flail;
  if (w.includes('mace')) return ModFlag.Mace;
  if (w.includes('sta')) return ModFlag.Staff;
  if (w.includes('wand')) return ModFlag.Wand;
  if (w.includes('sword')) return ModFlag.Sword;
  if (w.includes('axe')) return ModFlag.Axe;
  if (w.includes('dagger')) return ModFlag.Dagger;
  if (w.includes('claw')) return ModFlag.Claw;
  if (w.includes('melee weapon')) return ModFlag.WeaponMelee;
  if (w.includes('spear')) return ModFlag.Spear;
  return ModFlag.Attack;
}

function elementToKeyword(el?: string): number {
  if (!el) return 0;
  switch (el.toLowerCase()) {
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
    case 'elemental':
      return KeywordFlag.Fire | KeywordFlag.Cold | KeywordFlag.Lightning;
    default:
      return 0;
  }
}

function normalizeSlotName(slot: string): string {
  if (/^(?:(?:Tower|Crest|Round) )?Shields?$/i.test(slot)) return 'Shield';
  return slot.replace(/\s+/g, '');
}

/**
 * PoE 2 Keystones, Ascendancies, and high-frequency passive/item/jewel modifier rules.
 * Appended to `PARSER_RULES` in `modParser.ts` without disturbing PoE 1 rules.
 */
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

function elementKeywordFlag(raw?: string): number {
  if (!raw) return 0;
  switch (raw.toLowerCase()) {
    case 'fire': return KeywordFlag.Fire;
    case 'cold': return KeywordFlag.Cold;
    case 'lightning': return KeywordFlag.Lightning;
    case 'chaos': return KeywordFlag.Chaos;
    case 'physical': return KeywordFlag.Physical;
    case 'totem': case 'totems': return KeywordFlag.Totem;
    case 'trap': case 'traps': return KeywordFlag.Trap;
    case 'mine': case 'mines': return KeywordFlag.Mine;
    case 'minion': case 'minions': return KeywordFlag.Minion;
    case 'aura': case 'auras': return KeywordFlag.Aura;
    case 'curse': case 'curses': case 'hex': return KeywordFlag.Curse;
    case 'warcry': return KeywordFlag.Warcry;
    case 'movement': return KeywordFlag.Movement;
    default: return 0;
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

function capFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function dmgModName(raw?: string): string {
  if (!raw) return 'Damage';
  const clean = raw.trim().toLowerCase();
  if (!clean) return 'Damage';
  return capFirst(clean) + 'Damage';
}

/** Re-enter PoE 2 rules after removing a scope, then use the shared clause grammar. */
function parsePoe2Clause(line: string, source: string): Mod[] {
  for (const rule of POE2_EXTRA_MOD_RULES) {
    const match = line.match(rule.pattern);
    if (!match) continue;
    const mods = rule.build(match, source, { game: 'poe2' });
    if (mods.length) return mods;
  }
  return parseModCompositional(line, source, { game: 'poe2' });
}

const POE2_EXTRA_CONDITIONAL_SUFFIXES: ReadonlyArray<{
  regex: RegExp;
  toTag: (match: RegExpMatchArray) => ModTag;
}> = [
  { regex: /\s+while\s+Parrying$/i, toTag: () => ({ type: 'Condition', var: 'Parrying' }) },
  { regex: /\s+if\s+you(?:'ve|\s+have)\s+successfully\s+Parried\s+Recently$/i, toTag: () => ({ type: 'Condition', var: 'ParriedRecently' }) },
  { regex: /\s+while\s+stationary$/i, toTag: () => ({ type: 'Condition', var: 'Stationary' }) },
  { regex: /\s+while\s+moving$/i, toTag: () => ({ type: 'Condition', var: 'Moving' }) },
  { regex: /\s+when\s+you(?:'ve|\s+have)\s+consumed\s+a\s+Frenzy\s+Charge\s+Recently$/i, toTag: () => ({ type: 'Condition', var: 'ConsumedFrenzyChargeRecently' }) },
  { regex: /\s+while\s+Blocking$/i, toTag: () => ({ type: 'Condition', var: 'Blocking' }) },
  { regex: /\s+while\s+(Shocked|Ignited|Chilled|Frozen|Bleeding|Poisoned)$/i, toTag: (m) => ({ type: 'Condition', var: capFirst(m[1]!) }) },
  { regex: /\s+if\s+you(?:'ve|\s+have)\s+(Shocked|Ignited|Chilled|Frozen|Stunned|Impaled|Poisoned)\s+an\s+Enemy\s+Recently$/i, toTag: (m) => ({ type: 'Condition', var: `${capFirst(m[1]!)}EnemyRecently` }) },
  {
    regex: /\s+if\s+you\s+haven't\s+been\s+(Heavy\s+Stunned|Stunned|Frozen|Chilled|Ignited|Shocked|Bleeding|Poisoned)\s+Recently$/i,
    toTag: (m) => ({
      type: 'Condition',
      var: `Been${m[1]!.split(/\s+/).map(capFirst).join('')}Recently`,
      neg: true,
    }),
  },
  {
    regex: /\s+if\s+you(?:'ve|\s+have)\s+been\s+(Heavy\s+Stunned|Stunned|Frozen|Chilled|Ignited|Shocked|Bleeding|Poisoned)\s+Recently$/i,
    toTag: (m) => ({
      type: 'Condition',
      var: `Been${m[1]!.split(/\s+/).map(capFirst).join('')}Recently`,
    }),
  },
  { regex: /\s+against\s+targets\s+that\s+are\s+on\s+(Low|Full)\s+Life$/i, toTag: (m) => ({ type: 'Condition', var: `Enemy${capFirst(m[1]!)}Life` }) },
  { regex: /\s+if\s+your\s+Hits\s+have\s+Extracted\s+Impale\s+in\s+the\s+past\s+\d+\s+seconds$/i, toTag: () => ({ type: 'Condition', var: 'ExtractedImpaleRecently' }) },
  { regex: /\s+if\s+you(?:'ve|\s+have)\s+inflicted\s+a\s+Damaging\s+Ailment\s+in\s+the\s+past\s+8\s+seconds$/i, toTag: () => ({ type: 'Condition', var: 'InflictedDamagingAilmentInPast8Seconds|InflictedDamagingAilmentRecently' }) },
  { regex: /\s+if\s+a\s+Minion\s+has\s+been\s+killed\s+Recently$/i, toTag: () => ({ type: 'Condition', var: 'MinionDiedRecently' }) },
  { regex: /\s+if\s+you(?:'ve|\s+have)\s+killed\s+a\s+Bleeding\s+Enemy\s+Recently$/i, toTag: () => ({ type: 'Condition', var: 'KilledBleedingEnemyRecently' }) },
  { regex: /\s+while\s+you\s+have\s+an\s+active\s+Charm$/i, toTag: () => ({ type: 'Condition', var: 'UsingCharm' }) },
  { regex: /\s+while\s+you\s+have\s+no\s+Life\s+Flask\s+uses\s+left$/i, toTag: () => ({ type: 'Condition', var: 'NoLifeFlaskUsesLeft' }) },
  { regex: /\s+against\s+Enemies\s+that\s+have\s+exited\s+your\s+Presence\s+Recently$/i, toTag: () => ({ type: 'Condition', var: 'EnemyExitedPresenceRecently' }) },
  { regex: /\s+against\s+Undead\s+enemies$/i, toTag: () => ({ type: 'Condition', var: 'EnemyUndead' }) },
  { regex: /\s+against\s+Demons$/i, toTag: () => ({ type: 'Condition', var: 'EnemyDemon' }) },
  { regex: /\s+against\s+High\s+Alert\s+Enemies$/i, toTag: () => ({ type: 'Condition', var: 'EnemyHighAlert' }) },
  { regex: /\s+against\s+Immobilised\s+Enemies$/i, toTag: () => ({ type: 'Condition', var: 'EnemyImmobilised' }) },
  { regex: /\s+against\s+Rare\s+(?:or|and)\s+Unique\s+Enemies$/i, toTag: () => ({ type: 'Condition', var: 'EnemyRareOrUnique' }) },
  { regex: /\s+while\s+Surrounded$/i, toTag: () => ({ type: 'Condition', var: 'Surrounded' }) },
  { regex: /\s+during\s+Empowered\s+Attacks$/i, toTag: () => ({ type: 'Condition', var: 'EmpoweredAttack|Empowered' }) },
  { regex: /\s+while\s+you\s+have\s+a\s+Totem$/i, toTag: () => ({ type: 'Condition', var: 'HaveTotem' }) },
];

function parsePoe2ConditionalSuffix(line: string): { baseLine: string; tags: ModTag[] } {
  const shared = parseConditionalSuffix(line);
  if (shared.tags.length > 0) return shared;
  for (const entry of POE2_EXTRA_CONDITIONAL_SUFFIXES) {
    const match = line.match(entry.regex);
    if (match) {
      return {
        baseLine: line.slice(0, match.index).trim(),
        tags: [entry.toTag(match)],
      };
    }
  }
  return { baseLine: line, tags: [] };
}

function thresholdStatNames(raw: string): string[] {
  const lower = raw.trim().toLowerCase();
  if (lower === 'stun') return ['StunThreshold'];
  if (lower === 'ailment' || lower === 'elemental ailment') return ['AilmentThreshold'];
  if (lower === 'freeze') return ['FreezeThreshold'];
  if (lower === 'ailment and stun' || lower === 'stun and ailment') return ['AilmentThreshold', 'StunThreshold'];
  if (lower === 'culling strike') return ['CullPercent'];
  return [];
}

function scopedPoe2Clause(line: string, source: string, tag: ModTag, keywordFlags = 0): Mod[] {
  return parsePoe2Clause(line, source).map(mod => ({
    ...mod, keywordFlags: mod.keywordFlags | keywordFlags, tags: [...(mod.tags ?? []), tag],
  }));
}

function enemyCondition(variable: string): ModTag {
  return { type: 'ActorCondition', actor: 'enemy', var: variable };
}

const ambushTags: ModTag[] = [
  { type: 'Condition', var: 'InStealth' },
  { type: 'SkillType', skillType: 'Attack' },
];

const LIFE_FLASK_IN_PAST_8_SEC: ModTag = {
  type: 'Condition', var: 'UsingLifeFlask', varList: ['UsingLifeFlask', 'UsedLifeFlaskInPast8Sec'],
};
const MANA_FLASK_IN_PAST_8_SEC: ModTag = {
  type: 'Condition', var: 'UsingManaFlask', varList: ['UsingManaFlask', 'UsedManaFlaskInPast8Sec'],
};
const FLASK_IN_PAST_8_SEC: ModTag = {
  type: 'Condition', var: 'UsingFlask', varList: ['UsingFlask', 'UsedLifeFlaskInPast8Sec', 'UsedManaFlaskInPast8Sec'],
};

// Equipment collection replaces {Hand} with the item's actual attacking hand.
function weaponHit(mod: Mod, ...tags: ModTag[]): Mod {
  return {
    ...mod, flags: mod.flags | ModFlag.Hit,
    tags: [{ type: 'Condition', var: '{Hand}Attack' }, { type: 'SkillType', skillType: 'Attack' }, ...tags],
  };
}

// WebPoB represents a weapon attack by Attack with NonWeaponAttack excluded.
function withThisWeapon(mod: Mod): Mod {
  return {
    ...mod, flags: mod.flags | ModFlag.Attack,
    tags: [{ type: 'Condition', var: '{Hand}Attack' },
      { type: 'SkillType', skillType: 'NonWeaponAttack', neg: true }, ...(mod.tags ?? [])],
  };
}

function exposureElements(element?: string): string[] {
  return element && !/^elemental$/i.test(element) ? [capFirst(element)] : ['Fire', 'Cold', 'Lightning'];
}

function exposureMods(src: string, element?: string, tags: ModTag[] = [], value = 30): Mod[] {
  return exposureElements(element).map(el => ({ ...mkMod(el + 'Exposure', 'BASE', value, src), target: 'enemy', tags }));
}

const firstPoison = { type: 'ActorCondition', actor: 'enemy', var: 'Poisoned', neg: true } as const;

// Normalize only the equivalent item forms. Preserve the entire suffix so
// compositional parsing retains skill, actor, weapon and per-stat scopes.
export function normalizePoe2ItemCritical(line: string): string {
  if (!/Critical Strike/i.test(line)) return line;
  if (/^Your Critical Strike Multiplier is [\d.]+%$/i.test(line)) {
    return line.replace(/Critical Strike Multiplier/i, 'Critical Damage Bonus');
  }
  if (/^(?:(?:Minions|Nearby Allies|Skills used by this Graft|Socketed Spells) have )?[+-]?\d+(?:\.\d+)?% to (?:Global )?Critical Strike Multiplier\b/i.test(line)) {
    return line.replace(/([+-]?[\d.]+)% to (?:Global )?Critical Strike Multiplier/i, (_, roll: string) =>
      Math.abs(Number(roll)) + '% ' + (Number(roll) < 0 ? 'reduced' : 'increased') + ' Critical Damage Bonus');
  }
  if (/^(?:[\d.]+% increased (?:Melee |Global |Spell )?Critical Strike Chance(?: for Spells| during Effect)?|[+-]?[\d.]+% to Critical Strike Chance|Modifiers to Claw Critical Strike Chance also apply to Unarmed Critical Strike Chance with Melee Skills)$/i.test(line)) {
    return line.replace(/Critical Strike Chance/gi, 'Critical Hit Chance');
  }
  return line;
}

const rules: readonly Poe2ParserRule[] = [
  {
    pattern: /^((?:Grants\s+|赋予|賦予|获得|獲得).+?)(?:\(\.\.\.\))?$/i,
    build: (match, source) => {
      const line = match[1]!;
      const affinity = isPoe2AffinityGrantLine(line) ? lookupPoe2Affinity(line) : undefined;
      if (!affinity) return [];
      return affinity.bonusesEn.flatMap((bonus, index) => {
        const bonusLine = bonus.trim();
        // Upstream leaves "which use Attacks" unparsed and skips this entire tier.
        if (!bonusLine || /^\+\d+ to maximum number of Summoned Totems which use Attacks$/i.test(bonusLine)) return [];
        const threshold: ModTag = { type: 'MultiplierThreshold', var: `AffinityItem${affinity.tag}`, threshold: index + 1 };
        return parseModLine(bonusLine, source, { game: 'poe2' }).map(mod => ({
          ...mod,
          tags: [...(mod.tags ?? []), threshold],
        }));
      });
    },
  },
  {
    pattern: /^Hits Ignore enemy (Fire|Cold|Lightning) Resistance$/i,
    build: (m, src) => [mkMod(`Ignore${capFirst(m[1]!)}Resistance`, 'FLAG', true, src)],
  },
  {
    pattern: /^Allies in your Presence have \+(\d+)% to maximum Elemental Resistances$/i,
    build: (m, src) => [mkMod('ExtraAura', 'LIST', JSON.stringify({
      mod: mkMod('ElementalResistMax', 'BASE', Number(m[1]), src),
      onlyAllies: true,
    }), src)],
  },
  {
    pattern: /^(\d+)% chance to Recover all Life when you Kill an Enemy$/i,
    build: (m, src) => [
      { percent: Number(m[1]), condition: 'AverageResourceGain' },
      { percent: 100, condition: 'MaxResourceGain' },
    ].map(({ percent, condition }) => ({
      ...mkMod('LifeOnKill', 'BASE', 1, src),
      tags: [
        { type: 'PercentStat', stat: 'Life', percent },
        { type: 'Condition', var: condition },
      ],
    })),
  },
  {
    pattern: /^Enemies permanently take (\d+)% increased Damage for each second they've ever been Chilled by you, up to a maximum of (\d+)%$/i,
    build: (m, src) => [{
      ...mkMod('DamageTaken', 'INC', Number(m[1]), src),
      target: 'enemy',
      tags: [
        { type: 'Condition', var: 'ChilledByYou' },
        { type: 'Multiplier', var: 'ChilledByYouSeconds', limit: Math.floor(Number(m[2]) / Number(m[1])) },
      ],
    }],
  },
  {
    pattern: /^Enemies Ignited by you have (-\d+)% to Fire Resistance$/i,
    build: (m, src) => [{
      ...mkMod('FireResist', 'BASE', Number(m[1]), src),
      target: 'enemy',
      tags: [{ type: 'Condition', var: 'Ignited' }],
    }],
  },
  { pattern: /^Base Spell Critical (?:Strike|Hit) Chance of Spells is equal to that of Main Hand Weapon$/i,
    build: (_, src) => [mkMod('SpellCritChanceFromMainHandWeapon', 'FLAG', true, src)] },
  { pattern: /^Minions have (\d+)% increased Critical (?:Strike|Hit) Chance$/i,
    build: (m, src) => [mkMod('MinionCritChance', 'INC', Number(m[1]), src, 0, KeywordFlag.Minion)] },
  { pattern: /^Can Allocate (?:Passives|Passive Skills) from the ([A-Za-z]+)'s starting point$/i,
    build: (m, src) => [mkMod('JewelRadiusRule', 'LIST', "Can Allocate Passive Skills from the " + capFirst(m[1]!) + "'s starting point", src)] },
  { pattern: /^Upgrades Radius to (Medium|Large|Very Large)$/i,
    build: (m, src) => [mkMod('JewelRadiusRule', 'LIST', 'Upgrades Radius to ' + m[1]!.split(' ').map(capFirst).join(' '), src)] },
  { pattern: /^Life Recovery from Regeneration is not applied$/i,
    build: (_, src) => [mkMod('UnaffectedByLifeRegen', 'FLAG', true, src)] },
  { pattern: /^Regenerate (\d+(?:\.\d+)?) Life per second per Maximum Energy Shield$/i,
    build: (m, src) => [{ ...mkMod('LifeRegen', 'BASE', Number(m[1]), src),
      tags: [{ type: 'PerStat', stat: 'EnergyShieldBeforeOverride', div: 1 }] }] },
  { pattern: /^Hits with this Weapon have no Critical Damage Bonus$/i,
    build: (_, src) => [withThisWeapon(mkMod('NoCritExtraDamage', 'FLAG', true, src, ModFlag.Hit))] },
  {
    pattern: /^Your maximum Energy Shield is equal to (\d+)% of your (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [{
      ...mkMod('EnergyShield', 'OVERRIDE', 1, src),
      tags: [{ type: 'PercentStat', stat: /^str/i.test(m[2]!) ? 'Str' : /^dex/i.test(m[2]!) ? 'Dex' : 'Int',
        percent: Number(m[1]) }],
    }],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Accuracy Rating|Attack Speed) with (Spears|Flails)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const speed = /speed/i.test(m[3]!);
      return [mkMod(speed ? 'Speed' : 'Accuracy', type, value, src,
        weaponToFlag(m[4]!) | (speed ? ModFlag.Attack : 0))];
    },
  },
  {
    pattern: /^Gain Arcane Surge when you Shapeshift to Human form after being Shapeshifted for at least (\d+) seconds$/i,
    build: (m, src) => [{ ...mkMod('Condition:ArcaneSurge', 'FLAG', true, src), tags: [
      { type: 'Condition', var: 'ShapeshiftToHuman' },
      { type: 'MultiplierThreshold', var: 'SecondsShapeshifted', threshold: Number(m[1]) },
    ] }],
  },
  {
    pattern: /^\+(\d+) to (?:Limit of Storm Skills|Storm Limit)$/i,
    build: (m, src) => [mkMod('ActiveStormLimit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemies in your Storms have ([+-]?\d+)% to all Elemental Resistances$/i,
    build: (m, src) => ['FireResist', 'ColdResist', 'LightningResist'].map(name => ({
      ...mkMod(name, 'BASE', Number(m[1]), src), target: 'enemy',
      tags: [{ type: 'Condition', var: 'EnemyInYourStorm' }],
    })),
  },
  {
    pattern: /^(\d+)% increased Ballista Critical Damage Bonus$/i,
    build: (m, src) => [{ ...mkMod('CritDamageBonusInc', 'INC', Number(m[1]), src, 0, KeywordFlag.Totem),
      tags: [{ type: 'SkillType', skillType: 'TotemsAreBallistae' }] }],
  },
  {
    pattern: /^(\d+)% increased Life and Mana Regeneration Rate for each Minion in your Presence, up to a maximum of (\d+)%$/i,
    build: (m, src) => ['LifeRegen', 'ManaRegen'].map(name => ({
      ...mkMod(name, 'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'MinionPresenceCount', limit: Number(m[2]), limitTotal: true }],
    })),
  },
  { pattern: /^Totems you place grant Embankment Auras$/i,
    build: (_, src) => [mkMod('StrategicEmbankments', 'FLAG', true, src)] },
  { pattern: /^(?:Life and Mana Flasks can be equipped in (?:either slot|any Flask slot)|生命[和与與]魔力[药藥][剂劑](?:可[装裝][备備][于於]任意[药藥][剂劑][栏欄]位[内內]?|可以[装裝][备備]在任一[药藥][剂劑][栏欄]位[内內]?))$/i,
    build: (_, src) => [mkMod('LifeManaFlaskAnySlot', 'FLAG', true, src)] },
  { pattern: /^(.+) if you(?:'ve| have) used a Skill that Requires Glory in the past 20 seconds$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsedGlorySkillInPast20Sec' }) },
  { pattern: /^(Allies in your Presence have )?(\d+)% increased Stun and Ailment Threshold$/i,
    build: (m, src) => ['StunThreshold', 'AilmentThreshold'].map(name => ({
      ...mkMod(name, 'INC', Number(m[2]), src), ...(m[1] ? { target: 'minion' as const } : {}),
    })) },
  { pattern: /^Non-Channelling Skills (?:have|deal) (\d+)% increased Spell Damage per (\d+) maximum (Life|Mana)$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell),
      tags: [{ type: 'SkillType', skillType: 'Channel', neg: true },
        { type: 'PerStat', stat: capFirst(m[3]!), div: Number(m[2]) }] }] },
  { pattern: /^Non-Channelling Spells cost an additional (\d+(?:\.\d+)?)% of your maximum Mana$/i,
    build: (m, src) => [{
      ...mkMod('ManaCostBase', 'BASE', Number(m[1]), src, ModFlag.Spell),
      tags: [
        { type: 'SkillType', skillType: 'Channel', neg: true },
        { type: 'PercentStat', stat: 'Mana', percent: 1 },
      ],
    }] },
  { pattern: /^Non-Channelling Spells Gain (\d+(?:\.\d+)?)% of Damage as extra (Physical|Fire|Cold|Lightning|Chaos) damage (?:for each|per) (\d+) (?:current|maximum) Mana(?: you have)?$/i,
    build: (m, src) => [{
      ...mkMod(`DamageGainAs${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src, ModFlag.Spell),
      tags: [
        { type: 'SkillType', skillType: 'Channel', neg: true },
        { type: 'PerStat', stat: 'Mana', div: Number(m[3]) },
      ],
    }] },
  { pattern: /^Non-Channelling Skills (?:have|deal) (.+)$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'SkillType', skillType: 'Channel', neg: true }) },
  { pattern: /^Lose (\d+(?:\.\d+)?)% of maximum Life per second$/i,
    build: (m, src) => [mkMod('LifeDegenPercent', 'BASE', Number(m[1]), src)] },
  { pattern: /^(.+) while you have a Soul$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'MultiplierThreshold', var: 'SoulEater', threshold: 1 }) },
  { pattern: /^(.+) per Soul$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Multiplier', var: 'SoulEater' }) },
  { pattern: /^Blind Chilled Enemies on Hit$/i,
    build: (_, src) => [
      { ...mkMod('BlindChance', 'BASE', 100, src), tags: [enemyCondition('Chilled')] },
      { ...mkMod('Condition:Blinded', 'FLAG', true, src), target: 'enemy', tags: [enemyCondition('Chilled')] },
    ] },
  { pattern: /^Hits treat (Frozen|Chilled|Shocked|Ignited|Bleeding|Poisoned|Blinded|Cursed|Curses|Hindered|Maimed) Enemy Monster Elemental Resistance values as inverted$/i,
    build: (m, src) => [{ ...mkMod('HitsInvertEleResChance', 'BASE', 100, src), tags: [enemyCondition(capFirst(m[1]!))] }] },
  { pattern: /^Leech (\d+(?:\.\d+)?)% of (\w+) Attack Damage as Life against Ignited Enemies$/i,
    build: (m, src) => [{ ...mkMod(capFirst(m[2]!) + 'DamageLifeLeech', 'BASE', Number(m[1]), src, ModFlag.Attack),
      tags: [enemyCondition('Ignited')] }] },
  { pattern: /^Ignites you inflict deal Damage (\d+)% faster per Ignite you have inflicted Recently, up to a maximum of (\d+)%$/i,
    build: (m, src) => [{ ...mkMod('IgniteFaster', 'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'IgniteAppliedRecently', limit: Number(m[2]), limitTotal: true }] }] },
  { pattern: /^(\w+) Damage from Hits also contributes to Flammability and Ignite Magnitudes$/i,
    build: (m, src) => [mkMod(capFirst(m[1]!) + 'CanIgnite', 'FLAG', true, src)] },
  { pattern: /^Gain Arcane Surge when you use a Mana Flask$/i,
    build: (_, src) => [{ ...mkMod('Condition:ArcaneSurge', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'UsingManaFlask' }] }] },
  { pattern: /^Spells have a \d+% chance to inflict Withered for \d+ seconds on Hit$/i,
    build: (_, src) => [mkMod('Condition:CanWither', 'FLAG', true, src)] },
  ...POE2_SYNC_2779_MOD_RULES,
  ...POE2_SYNC_2873_MOD_RULES,
  // On the minion actor, only explicit references to the player use parent Life.
  {
    pattern: /^Minions (?:deal (\d+)% increased Damage|have (\d+)% increased Critical Hit Chance) per (\d+)(?: (of your|player))? maximum Life$/i,
    build: (m, src) => [{
      ...mkMod(m[1] ? 'MinionDamage' : 'MinionCritChance', 'INC', Number(m[1] ?? m[2]), src, 0, KeywordFlag.Minion),
      tags: [{ type: 'PerStat', stat: 'Life', div: Number(m[3]), ...(m[4] ? { actor: 'parent' as const } : {}) }],
    }],
  },
  {
    pattern: /^(\d+)% increased (Damage over Time|Decay inflicted) per 100(?: of your)? maximum Life$/i,
    build: (m, src) => [{
      ...(/^Decay/i.test(m[2]!) ? mkMod('DecayInflicted', 'INC', Number(m[1]), src)
        : mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Dot)),
      tags: [{ type: 'PerStat', stat: 'Life', div: 100 }],
    }],
  },
  { pattern: /^Increases and Reductions to Light Radius also apply to Area of Effect(?: at (\d+)% of their value)?$/i,
    build: (m, src) => [mkMod('LightRadiusAppliesToAreaOfEffect', 'BASE', Number(m[1] ?? 100), src)] },
  { pattern: /^Grants up to your maximum Rage on use$/i,
    build: (_, src) => [mkMod('Condition:CanGainRage', 'FLAG', true, src)] },
  { pattern: /^Your Hits cannot Penetrate or Ignore Elemental Resistances$/i,
    build: (_, src) => [mkMod('CannotElePenIgnore', 'FLAG', true, src)] },
  { pattern: /^(\d+)% increased chance to inflict Bleeding$/i,
    build: (m, src) => [mkMod('BleedChance', 'INC', Number(m[1]), src)] },
  // Item wording with narrower scope than the generic damage and resource rules.
  { pattern: /^Equipment has no Attribute Requirements$/i,
    build: (_, src) => [mkMod('GlobalItemAttributeRequirements', 'MORE', -100, src)] },
  { pattern: /^Skill Gems have no Attribute Requirements$/i,
    build: (_, src) => [mkMod('GlobalGemAttributeRequirements', 'MORE', -100, src)] },
  { pattern: /^Life Recovery from Flasks is instant$/i,
    build: (_, src) => [mkMod('LifeFlaskInstantRecovery', 'BASE', 100, src)] },
  { pattern: /^Has (\d+) Augment Sockets?$/i,
    build: (m, src) => [{ ...mkMod('SocketCount', 'BASE', Number(m[1]), src), localItem: true }] },
  { pattern: /^Unaffected by Bleeding$/i,
    build: (_, src) => [mkMod('SelfBleedEffect', 'MORE', -100, src)] },
  {
    pattern: /^(?:You are )?Unaffected by (Ignite|Chill|Freeze|Shock|Bleeding|Poison|Burn|Burning|Curse|Curses|Ailments|Elemental Ailments|Damaging Ailments|Corrupted Blood|Maim|Hinder|Blind)$/i,
    build: (m, src) => {
      const ailment = m[1]!.split(' ').map(capFirst).join('');
      const flag = mkMod('UnaffectedBy' + ailment, 'FLAG', true, src);
      if (ailment === 'Ignite') return [flag, mkMod('SelfIgniteEffect', 'MORE', -100, src)];
      if (ailment === 'Bleeding') return [flag, mkMod('SelfBleedEffect', 'MORE', -100, src)];
      if (ailment === 'Chill') return [flag, mkMod('SelfChillEffect', 'MORE', -100, src)];
      return [flag];
    },
  },
  { pattern: /^Inflicts Molten Gold on Hit if you have Heavy Stunned a target in the past 10 seconds$/i,
    build: (_, src) => [mkMod('InflictMoltenGoldOnHitAfterHeavyStun', 'FLAG', true, src)] },
  { pattern: /^(\d+)% chance for Slam Skills to create Jagged Ground$/i,
    build: (m, src) => [mkMod('SlamJaggedGroundChance', 'BASE', Number(m[1]), src)] },
  { pattern: /^\+(\d+)% to Maximum Elemental Resistances( while you have a Totem)?$/i,
    build: (m, src) => [{ ...mkMod('ElementalResistMax', 'BASE', Number(m[1]), src),
      ...(m[2] ? { tags: [{ type: 'Condition' as const, var: 'HaveTotem' }] } : {}) }] },
  { pattern: /^(\d+)% (increased|reduced) Damage with Shield Skills(?: per (\d+)% Chance to Block Attack Damage)?$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', signedVal(m[1]!, m[2]!).value, src),
      tags: [{ type: 'SkillType', skillType: 'ShieldSkill' },
        ...(m[3] ? [{ type: 'PerStat' as const, stat: 'BlockChance', div: Number(m[3]) }] : [])] }] },
  { pattern: /^(\d+)% (increased|reduced) (Mana Cost|Cost|Reservation) Efficiency of (Skills used by Totems|Totem Skills|Curses|Channelling Skills)$/i,
    build: (m, src) => {
      const name = /^mana/i.test(m[3]!) ? 'ManaCostEfficiency' : /^cost/i.test(m[3]!) ? 'CostEfficiency' : 'ReservationEfficiency';
      const scope = m[4]!;
      const keyword = /totem/i.test(scope) ? KeywordFlag.Totem : /^curses/i.test(scope) ? KeywordFlag.Curse : 0;
      return [{ ...mkMod(name, 'INC', signedVal(m[1]!, m[2]!).value, src, 0, keyword),
        ...(!keyword ? { tags: [{ type: 'SkillType' as const, skillType: 'Channel' }] } : {}) }];
    } },
  { pattern: /^(\d+)% Global chance to Blind Enemies on Hit$/i,
    build: (m, src) => [mkMod('BlindChance', 'BASE', Number(m[1]), src)] },
  { pattern: /^Minions revive (\d+)% slower$/i,
    build: (m, src) => [mkMod('MinionRevivalSpeed', 'INC', -Number(m[1]), src)] },
  { pattern: /^Attacks fire (\d+) additional Projectiles?$/i,
    build: (m, src) => [mkMod('ProjectileCount', 'BASE', Number(m[1]), src, ModFlag.Attack)] },
  { pattern: /^(Lose|Recover) (\d+)% of (?:maximum )?(Mana|Energy Shield) on Kill$/i,
    build: (m, src) => {
      const stat = /^mana$/i.test(m[3]!) ? 'Mana' : 'EnergyShield';
      return [{ ...mkMod(stat + 'OnKill', 'BASE', /^lose$/i.test(m[1]!) ? -1 : 1, src),
        tags: [{ type: 'PercentStat', stat, percent: Number(m[2]) }] }];
    } },
  // PoB 2 1.0 uniques (#2876). Keep the conditional rules ahead of generic
  // damage, penetration and granted-skill parsing so their scopes survive.
  { pattern: /^Charms cannot be used$/i,
    build: (_, src) => [mkMod('CannotUseCharms', 'FLAG', true, src)] },
  { pattern: /^Grants Wildwood Empowerment bonuses based on your Charms$/i,
    build: (_, src) => [mkMod('WildwoodEmpowermentsFromCharms', 'FLAG', true, src)] },
  { pattern: /^Chaos Incarnate$/i,
    build: (_, src) => [
      ...nonChaosToChaos(100, src, ModFlag.Attack),
      mkMod('ChaosCanIgnite', 'FLAG', true, src, ModFlag.Attack),
      mkMod('IgniteToChaos', 'FLAG', true, src, ModFlag.Attack),
      mkMod('SkillData', 'LIST', 'IgniteToChaos=true', src, ModFlag.Attack),
    ] },
  { pattern: /^All Attack Damage Converted to Chaos Damage$/i,
    build: (_, src) => nonChaosToChaos(100, src, ModFlag.Attack) },
  { pattern: /^(\d+(?:\.\d+)?)% of Non-Chaos (Attack )?Damage Converted to Chaos Damage$/i,
    build: (m, src) => nonChaosToChaos(Number(m[1]), src, m[2] ? ModFlag.Attack : 0) },
  { pattern: /^(?:You )?take no Extra Damage from Critical (?:Hits|Strikes)$/i,
    build: (_, src) => [
      mkMod('NoExtraDamageFromCrits', 'FLAG', true, src),
      mkMod('ReduceCritExtraDamage', 'BASE', 100, src),
    ] },
  { pattern: /^Spells (?:which|that) cost Life Gain (\d+(?:\.\d+)?)% of Damage as Extra Physical Damage$/i,
    build: (m, src) => [{
      ...mkMod('DamageGainAsPhysical', 'BASE', Number(m[1]), src, ModFlag.Spell),
      tags: [{ type: 'Condition', var: 'SpellCostsLife' }],
    }] },
  { pattern: /^(?:Gain|Grants)\s+Onslaught\s+during\s+Effect$/i,
    build: (_, src) => [{ ...mkMod('Condition:Onslaught', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'UsingFlask' }] }] },
  { pattern: /^Inevitable Attack Critical Hits$/i,
    build: (_, src) => [mkMod('InevitableCriticalHits', 'FLAG', true, src, ModFlag.Attack)] },
  { pattern: /^Hits with this Weapon penetrate infinite (Fire|Cold|Lightning|Chaos|Elemental) Resistance of ([a-z]+) monsters$/i,
    build: (m, src) => [weaponHit(mkMod(capFirst(m[1]!) + 'Penetration', 'BASE', Infinity, src),
      enemyCondition(capFirst(m[2]!)))] },
  { pattern: /^Hits with this Weapon always Ignite targets that are on Full Life$/i,
    build: (_, src) => [weaponHit(mkMod('EnemyIgniteChance', 'BASE', 100, src), enemyCondition('FullLife'))] },
  ...[
    /^Hits with this Weapon have (\d+) to (\d+) Added (Physical|Fire|Cold|Lightning|Chaos) Damage per Player Level$/i,
    /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to Hits with this Weapon per Player Level$/i,
  ].map((pattern): Poe2ParserRule => ({
    pattern,
    build: (m, src) => ['Min', 'Max'].map((bound, index) =>
      weaponHit(mkMod(capFirst(m[3]!) + bound, 'BASE', Number(m[index + 1]), src),
        { type: 'Multiplier', var: 'Level' })),
  })),
  { pattern: /^Hits with this Weapon penetrate (\d+)% (Fire|Cold|Lightning|Chaos|Elemental) Resistance(?: (?:against|of) ([a-z]+) Enemies)?$/i,
    build: (m, src) => [withThisWeapon({
      ...mkMod(capFirst(m[2]!) + 'Penetration', 'BASE', Number(m[1]), src, ModFlag.Hit),
      tags: m[3] ? [enemyCondition(capFirst(m[3]))] : [],
    })] },
  { pattern: /^(\d+)% increased Magnitude of Ignite inflicted with this Weapon$/i,
    build: (m, src) => [withThisWeapon(mkMod('AilmentMagnitude', 'INC', Number(m[1]), src, 0, KeywordFlag.Ignite))] },
  { pattern: /^(?:Hits with this Weapon (?:have |deal )?(.+)|(.+?) (?:from |with )?Hits with this Weapon)$/i,
    build: (m, src) => parsePoe2Clause((m[1] ?? m[2])!, src)
      .map(mod => withThisWeapon({ ...mod, flags: mod.flags | ModFlag.Hit })) },
  { pattern: /^Ignites you inflict on Blinded targets deal damage (\d+)% faster$/i,
    build: (m, src) => [{ ...mkMod('IgniteFaster', 'INC', Number(m[1]), src), tags: [enemyCondition('Blinded')] }] },
  { pattern: /^Targets Blinded by you cannot inflict Damaging Ailments$/i,
    build: (_, src) => ['IgniteImmune', 'BleedImmune', 'PoisonImmune'].map(name => ({
      ...mkMod(name, 'FLAG', true, src), tags: [enemyCondition('Blinded')],
    })) },
  { pattern: /^You count as on Low Life$/i,
    build: (_, src) => [mkMod('Condition:LowLife', 'FLAG', true, src)] },
  { pattern: /^You have no Lightning Resistance$/i,
    build: (_, src) => [mkMod('LightningResist', 'OVERRIDE', 0, src)] },
  // EnemyModifier is represented by a targeted mod. The actor bus strips the
  // Enemy prefix so it cannot override the player's own resistance or life state.
  { pattern: /^(?:Chaos Resistance of Enemies in your Presence is 0|Enemies in your Presence(?:'?s? Chaos Resistance is 0| have 0% Chaos Resistance))$/i,
    build: (_, src) => [{ ...mkMod('EnemyChaosResist', 'OVERRIDE', 0, src), target: 'enemy',
      tags: [enemyCondition('EnemyInPresence')] }] },
  { pattern: /^Targets you Fully Armour Break count as on Full Life$/i,
    build: (_, src) => [{ ...mkMod('EnemyCondition:FullLife', 'FLAG', true, src), target: 'enemy',
      tags: [{ type: 'Condition', var: 'ArmourFullyBroken' }] }] },
  { pattern: /^Gain 1 Dark Whisper every second there is a Cursed Enemy in your Presence$/i,
    build: (_, src) => [mkMod('Condition:CanGainDarkWhispers', 'FLAG', true, src)] },
  { pattern: /^Gain 1 Leviathan Scale every 4 seconds$/i,
    build: (_, src) => [
      mkMod('Armour', 'MORE', 4, src), mkMod('ArmourAppliesToLightningDamageTaken', 'BASE', 25, src),
    ].map(mod => ({ ...mod, tags: [{ type: 'Multiplier', var: 'LeviathanScale', limit: 10 }] })) },
  // A second way to acquire the same stacks. Record the line for coverage
  // without adding any stacks to the configured number of Leviathan Scales.
  { pattern: /^Gain 3 Leviathan Scales for each Endurance Charge you consume$/i,
    build: (_, src) => [mkMod('LeviathanScalesOnEnduranceChargeConsumption', 'LIST', 3, src)] },
  { pattern: /^(\d+)% of Evasion Rating also grants Chaos Damage Reduction$/i,
    build: (m, src) => [mkMod('EvasionAppliesToChaosDamageTaken', 'BASE', Number(m[1]), src)] },
  { pattern: /^Spells have \+(\d+(?:\.\d+)?) seconds? to total Cast Time$/i,
    build: (m, src) => [mkMod('TotalCastTime', 'BASE', Number(m[1]), src, ModFlag.Spell)] },
  { pattern: /^Gain (\d+)% of Physical Damage as (?:Extra (Physical|Lightning|Cold|Fire|Chaos) Damage|each Damage Types?) per ([a-z]+) Socketed$/i,
    build: (m, src) => (m[2] ? [capFirst(m[2])] : ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos']).map(type => ({
      ...mkMod('PhysicalDamageGainAs' + type, 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: capFirst(m[3]!) + 'SocketedIn{SlotName}' }],
    })) },
  { pattern: /^(.+) per Sacrificial Flame$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Multiplier', var: 'SacrificialFlame' }) },
  { pattern: /^(.+) per Enemy you['’]ve Frozen in the (?:past|last) 8 seconds, up to (\d+)%$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src,
      { type: 'Multiplier', var: 'EnemyFrozenPast8s', limit: Number(m[2]), limitTotal: true }) },
  { pattern: /^(.+) per (\d+)% Capped (Fire|Cold|Lightning|Chaos) Resistance$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src,
      { type: 'PerStat', stat: `${capFirst(m[3]!)}Resist`, div: Number(m[2]) }) },
  { pattern: /^Gain \d+ Satiated each second while standing on Blood Ground$/i,
    build: (_, src) => [mkMod('Condition:CanGainSatiated', 'FLAG', true, src)] },
  { pattern: /^You have Onslaught$/i,
    build: (_, src) => [mkMod('Condition:Onslaught', 'FLAG', true, src)] },
  { pattern: /^(.+) while at maximum Satiated$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'HaveMaximumSatiated' }) },
  { pattern: /^Soul Eater$/i,
    build: (_, src) => [mkMod('Condition:CanHaveSoulEater', 'FLAG', true, src)] },
  { pattern: /^Gain Soul Eater during any Flask Effect$/i,
    build: (_, src) => [{ ...mkMod('Condition:CanHaveSoulEater', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'UsingFlask' }] }] },
  { pattern: /^With (\d+) Corrupted Items Equipped:\s*Gain Soul Eater for \d+ seconds? on Vaal Skill use$/i,
    build: (m, src) => [{ ...mkMod('Condition:CanHaveSoulEater', 'FLAG', true, src),
      tags: [{ type: 'MultiplierThreshold', var: 'CorruptedItem', threshold: Number(m[1]) }] }] },
  { pattern: /^Eat a Soul when you Hit (?:a (?:Rare or )?Unique Enemy, no more than once every (?:\d+(?:\.\d+)? )?seconds?|an enemy with an Open Weakness)$/i,
    build: (_, src) => [mkMod('Condition:CanHaveSoulEater', 'FLAG', true, src)] },
  { pattern: /^Every five Rage also grants you (\d+)% increased Minion Attack Speed$/i,
    build: (m, src) => [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack), target: 'minion',
      tags: [{ type: 'Multiplier', var: 'RageEffect', div: 5 }] }] },
  { pattern: /^Nearby Enemies are Covered in Ash$/i,
    build: (_, src) => [{ ...mkMod('Condition:CoveredInAsh', 'FLAG', true, src), target: 'enemy' }] },
  { pattern: /^Enemies have an Accuracy Penalty against you based on Distance$/i,
    build: (_, src) => [mkMod('EnemyAccuracyDistancePenalty', 'FLAG', true, src)] },
  { pattern: /^(\d+)% increased Effect of bonuses gained from Socketed Jewel$/i,
    build: (m, src) => [mkMod('SocketedJewelEffect', 'INC', Number(m[1]), src)] },
  { pattern: /^(.+) per (\d+)% Chance to Deflect that Hit$/i,
    build: (m, src) => {
      const tag: ModTag = { type: 'PerStat', stat: 'DeflectChance', div: Number(m[2]) };
      const armour = m[1]!.match(/^\+?(\d+)% of Armour also applies to Elemental Damage$/i);
      if (!armour) return scopedPoe2Clause(m[1]!, src, tag);
      return ['Fire', 'Cold', 'Lightning'].map(type => ({
        ...mkMod('ArmourAppliesTo' + type + 'DamageTaken', 'BASE', Number(armour[1]), src), tags: [tag],
      }));
    } },
  { pattern: /^(.+) against targets in your Presence$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'EnemyInPresence' }) },
  { pattern: /^(Every Rage also grants )?\+?(\d+) Life gained per enemy killed$/i,
    build: (m, src) => [{ ...mkMod('LifeOnKill', 'BASE', Number(m[2]), src),
      tags: m[1] ? [{ type: 'Multiplier', var: 'RageEffect' }] : [] }] },
  { pattern: /^(Every Rage also grants )?(?:Adds )?(\d+) to (\d+) (?:Added )?(Physical|Lightning|Cold|Fire|Chaos) Damage to Melee Attacks$/i,
    build: (m, src) => ['Min', 'Max'].map((bound, index) => ({
      ...mkMod(capFirst(m[4]!) + bound, 'BASE', Number(m[index + 2]), src, ModFlag.Melee),
      tags: m[1] ? [{ type: 'Multiplier', var: 'RageEffect' }] : [],
    })) },
  { pattern: /^(.+) to Melee Attacks$/i,
    build: (m, src) => parsePoe2Clause(m[1]!, src).map(mod => ({ ...mod, flags: mod.flags | ModFlag.Melee })) },
  { pattern: /^(\d+)% chance to Avoid (?:being Stunned|Stuns?)$/i,
    build: (m, src) => [mkMod('AvoidStun', 'BASE', Number(m[1]), src)] },
  // Wildwood Empowerments. Keep rates, triggers and durations in the mod
  // store without assuming permanent uptime or selecting a random spirit.
  { pattern: /^Gain a (Power|Frenzy) Charge every ([1-9]\d*) seconds?$/i,
    build: (m, src) => [mkMod(capFirst(m[1]!) + 'ChargeGeneration', 'BASE', 1 / Number(m[2]), src)] },
  { pattern: /^(\d+)% of Chaos Damage you prevent when Hit Recouped as Life and Mana$/i,
    build: (m, src) => ['Life', 'Mana'].map(pool =>
      mkMod('ChaosDamagePrevented' + pool + 'Recoup', 'BASE', Number(m[1]), src)) },
  { pattern: /^(\d+)% chance that if you would gain Rage on Hit, you instead gain up to your maximum Rage$/i,
    build: (m, src) => [mkMod('GainMaximumRageOnRageGainOnHitChance', 'BASE', Number(m[1]), src)] },
  { pattern: /^Damage of Rare and Unique enemies Hitting you is Unlucky$/i,
    build: (_, src) => [{ ...mkMod('EnemyDamageUnlucky', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }] }] },
  { pattern: /^Lightning Damage of Enemies Hitting you is Unlucky$/i,
    build: (_, src) => [mkMod('EnemyLightningDamageUnlucky', 'FLAG', true, src)] },
  { pattern: /^You are Possessed by random Azmeri Spirits, changing every (\d+) seconds?$/i,
    build: (m, src) => [mkMod('RandomAzmeriSpiritInterval', 'BASE', Number(m[1]), src)] },
  { pattern: /^Drop Ignited Ground while moving, which lasts (\d+) seconds? and Ignites as though dealing Fire Damage equal to (\d+)% of your maximum Life$/i,
    build: (m, src) => [
      mkMod('IgnitedGroundDuration', 'BASE', Number(m[1]), src),
      mkMod('IgnitedGroundFireDamageFromLifePercent', 'BASE', Number(m[2]), src),
    ].map(mod => ({ ...mod, tags: [{ type: 'Condition', var: 'Moving' }] })) },
  { pattern: /^(\d+)% reduced Duration of Bleeding on You$/i,
    build: (m, src) => [mkMod('SelfBleedDuration', 'INC', -Number(m[1]), src)] },
  { pattern: /^\d+% chance to gain Onslaught for 4 seconds on Kill$/i,
    build: (_, src) => [{ ...mkMod('Condition:Onslaught', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'KilledRecently' }] }] },
  { pattern: /^(\d+)% chance for Energy Shield Recharge to start when you Kill an Enemy$/i,
    build: (m, src) => [mkMod('EnergyShieldRechargeOnKill', 'BASE', Number(m[1]), src)] },
  // Unique reworks use semantic stats so their consumers retain the skill/resource scope.
  {
    pattern: /^Offering Skills have (\d+)% (increased|reduced) Buff effect$/i,
    build: (m, src) => [mkMod('OfferingEffect', 'INC', signedVal(m[1]!, m[2]!).value, src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (Life|Mana) Flask Recovery$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`Flask${capFirst(m[3]!)}Recovery`, type, value, src)];
    },
  },
  { pattern: /^(?:No Mana Recovery|Cannot recover Mana)$/i,
    build: (_, src) => [mkMod('FlaskRecovery', 'MORE', -100, src)] },
  { pattern: /^Consumes all charges when used to grant Bloodwell for \d+ seconds?$/i,
    build: (_, src) => [mkMod('Bloodwell', 'FLAG', true, src)] },
  { pattern: /^Cannot use Life Flasks$/i,
    build: (_, src) => [mkMod('CannotUseLifeFlasks', 'FLAG', true, src)] },
  { pattern: /^Non-Unique Life Flasks apply their Effects constantly$/i,
    build: (_, src) => [mkMod('NonUniqueLifeFlasksConstant', 'FLAG', true, src)] },
  { pattern: /^Ignite you inflict deals Chaos Damage instead of Fire Damage$/i,
    build: (_, src) => [mkMod('IgniteDealsChaosDamage', 'FLAG', true, src)] },
  { pattern: /^Withered you inflict also increases Fire Hit Damage Taken$/i,
    build: (_, src) => [mkMod('WitheredAppliesToFireHits', 'FLAG', true, src)] },
  { pattern: /^Withered you inflict also increases Fire Damage taken$/i,
    build: (_, src) => [mkMod('WitheredAppliesToFire', 'FLAG', true, src)] },
  { pattern: /^(?:Inflicts|Causes) Bleeding on Hit$/i,
    build: (_, src) => [mkMod('BleedChance', 'BASE', 100, src, ModFlag.Attack)] },
  {
    pattern: /^(?:Attacks with this Weapon Gain (\d+)% of Physical damage as extra damage of each Element|使用此武器的攻[击擊][获獲]得等同[于於]\s*(\d+)%\s*物理[伤傷]害的[额額]外每[种種]元素[伤傷]害)$/i,
    build: (m, src) => ['Fire', 'Cold', 'Lightning'].map(type => ({
      ...mkMod(`PhysicalDamageGainAs${type}`, 'BASE', Number(m[1] ?? m[2]), src, ModFlag.Attack),
      tags: [{ type: 'Condition', var: '{Hand}Attack' }],
    })),
  },
  {
    pattern: /^(Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage with Hits is Lucky$/i,
    build: (m, src) => (m[1]!.toLowerCase() === 'elemental'
      ? ['Fire', 'Cold', 'Lightning'] : [capFirst(m[1]!)]).map(type =>
      mkMod(`${type}LuckyHitsChance`, 'BASE', 100, src, ModFlag.Hit)),
  },
  {
    pattern: /^Rain Skills fire (?:an|(\d+)) additional Projectiles?$/i,
    build: (m, src) => [{ ...mkMod('ProjectileCount', 'BASE', Number(m[1] ?? 1), src),
      tags: [{ type: 'SkillType', skillType: 'Rain' }] }],
  },
  {
    pattern: /^Bow Attacks have \+?(\d+)% (?:Surpassing )?chance to fire an additional Projectile$/i,
    build: (m, src) => [mkMod('ExtraProjectileChance', 'BASE', Number(m[1]), src,
      ModFlag.Attack | ModFlag.Bow | ModFlag.Projectile)],
  },
  {
    pattern: /^Cannot use Shield Skills$/i,
    build: (_m, source) => [mkMod('CannotUseShieldSkills', 'FLAG', true, source)],
  },
  // Sync #37: retain the 1.0 skill scopes, distance gates and total scaling caps.
  {
    pattern: /^(\d+)% increased Melee Damage with Hits on targets within (\d+) ?metres?$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Melee | ModFlag.Hit),
      tags: [{ type: 'MultiplierThreshold', var: 'enemyDistance', threshold: Number(m[2]) * 10, upper: true }] }],
  },
  {
    pattern: /^(\d+)% increased Attack Speed per Enemy within (\d+) ?metres?$/i,
    build: (m, src) => [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack), tags: [
      { type: 'MultiplierThreshold', var: 'enemyDistance', threshold: Number(m[2]) * 10, upper: true },
      { type: 'Multiplier', var: 'NearbyEnemies' },
    ] }],
  },
  {
    pattern: /^(?:Arrows gain Critical Damage Bonus as they travel farther,\s+up to\s+)?(\d+)% increased Critical Damage Bonus after 7 metres$/i,
    build: (m, src) => [{ ...mkMod('CritMultiplier', 'INC', Number(m[1]), src, ModFlag.Bow),
      tags: [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }] }],
  },
  {
    pattern: /^\+(\d+) to maximum number of Summoned Totems which use Melee Attacks$/i,
    build: (m, src) => [{ ...mkMod('ActiveTotemLimit', 'BASE', Number(m[1]), src),
      tags: [{ type: 'SkillType', skillType: 'Melee' }, { type: 'SkillType', skillType: 'Attack' }] }],
  },
  {
    pattern: /^\+(\d+) to maximum number of Summoned Totems which cast Spells$/i,
    build: (m, src) => [mkMod('ActiveTotemLimit', 'BASE', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^\+(\d+) to Ballista Totem Limit$/i,
    build: (m, src) => [{ ...mkMod('ActiveBallistaLimit', 'BASE', Number(m[1]), src),
      tags: [{ type: 'SkillType', skillType: 'TotemsAreBallistae' }] }],
  },
  {
    pattern: /^Gain immunity to an Elemental Ailment if you have more socketed Support Gems of one colour than any other:\s*(?:•\s*)?Red:\s*Ignite\s+(?:•\s*)?Green:\s*Shock\s+(?:•\s*)?Blue:\s*Chill$/i,
    build: (_, src) => ['Red: Ignite', 'Green: Shock', 'Blue: Chill'].flatMap(line => parsePoe2Clause(line, src)),
  },
  {
    pattern: /^(?:•\s*)?(Red:\s*Ignite|Green:\s*Shock|Blue:\s*Chill)$/i,
    build: (m, src) => {
      const [colour, ailment] = m[1]!.split(':').map(s => capFirst(s.trim()));
      return [{ ...mkMod(`${ailment}Immune`, 'FLAG', true, src),
        tags: [{ type: 'Condition', var: `Majority${colour}SocketedSupports` }] }];
    },
  },
  {
    pattern: /^For each colour of Socketed Support Gem that is most numerous, gain:\s*(?:•\s*)?Red:\s*Hits against you have no Critical Damage Bonus\s*(?:•\s*)?Blue:\s*Skills have (\d+)% less cost\s*(?:•\s*)?Green:\s*(\d+)% less Movement Speed Penalty from using Skills while Moving$/i,
    build: (m, src) => [
      { ...mkMod('NoExtraDamageFromCrits', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'MostNumerousRedSocketedSupports' }] },
      { ...mkMod('ReduceCritExtraDamage', 'BASE', 100, src), tags: [{ type: 'Condition', var: 'MostNumerousRedSocketedSupports' }] },
      { ...mkMod('Cost', 'MORE', -Number(m[1]), src), tags: [{ type: 'Condition', var: 'MostNumerousBlueSocketedSupports' }] },
      { ...mkMod('MovementSpeedPenalty', 'MORE', -Number(m[2]), src), tags: [{ type: 'Condition', var: 'MostNumerousGreenSocketedSupports' }] },
    ],
  },
  {
    pattern: /^(?:•\s*)?Red:\s*Hits against you have no Critical Damage Bonus$/i,
    build: (_, src) => [
      { ...mkMod('NoExtraDamageFromCrits', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'MostNumerousRedSocketedSupports' }] },
      { ...mkMod('ReduceCritExtraDamage', 'BASE', 100, src), tags: [{ type: 'Condition', var: 'MostNumerousRedSocketedSupports' }] },
    ],
  },
  {
    pattern: /^(?:•\s*)?Blue:\s*Skills have (\d+)% less cost$/i,
    build: (m, src) => [{ ...mkMod('Cost', 'MORE', -Number(m[1]), src), tags: [{ type: 'Condition', var: 'MostNumerousBlueSocketedSupports' }] }],
  },
  {
    pattern: /^(?:•\s*)?Green:\s*(\d+)% less Movement Speed Penalty from using Skills while Moving$/i,
    build: (m, src) => [{ ...mkMod('MovementSpeedPenalty', 'MORE', -Number(m[1]), src), tags: [{ type: 'Condition', var: 'MostNumerousGreenSocketedSupports' }] }],
  },
  {
    pattern: /^Gain (\d+)% of Cold Damage as Extra Fire Damage against Frozen (?:Enemies|targets)$/i,
    build: (m, src) => [{ ...mkMod('ColdDamageGainAsFire', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'EnemyFrozen' }] }],
  },
  {
    pattern: /^(\d+)% (reduced|increased|less|more) Movement Speed Penalty while ((?:Actively )?Blocking|Readied)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('MovementSpeedPenalty', type, value, src), tags: [/Blocking$/i.test(m[3]!)
        ? { type: 'SkillType', skillType: 'ActiveBlock' } : { type: 'Condition', var: 'Readied' }] }];
    },
  },
  {
    pattern: /^(\d+)% (reduced|increased|less|more) Movement Speed Penalty from using (?:([A-Za-z]+) )?Skills while moving$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('MovementSpeedPenalty', type, value, src),
        ...(m[3] ? { tags: [{ type: 'SkillType' as const, skillType: capFirst(m[3]) }] } : {}) }];
    },
  },
  {
    pattern: /^Sword Skills (?:have|deal) (\d+)% increased (Area of Effect|Damage|Attack Speed)(?: per Enemy killed Recently, up to (?:a maximum of )?(\d+)%)?$/i,
    build: (m, src) => [{ ...mkMod(/^Area/i.test(m[2]!) ? 'AreaOfEffect' : /^Attack/i.test(m[2]!) ? 'Speed' : 'Damage',
      'INC', Number(m[1]), src, ModFlag.Sword | (/^Attack/i.test(m[2]!) ? ModFlag.Attack : 0)),
      ...(m[3] ? { tags: [{ type: 'Multiplier' as const, var: 'EnemyKilledRecently', limit: Number(m[3]), limitTotal: true }] } : {}) }],
  },
  {
    pattern: /^(\d+)% increased Attack Speed per (\d+) Dexterity, up to (?:a maximum of )?(\d+)%$/i,
    build: (m, src) => [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack),
      tags: [{ type: 'PerStat', stat: 'Dex', div: Number(m[2]), limit: Number(m[3]), limitTotal: true }] }],
  },
  {
    pattern: /^(\d+)% increased Attack Speed with Swords per Enemy killed Recently, up to (?:a maximum of )?(\d+)%$/i,
    build: (m, src) => [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack | ModFlag.Sword),
      tags: [{ type: 'Multiplier', var: 'EnemyKilledRecently', limit: Number(m[2]), limitTotal: true }] }],
  },
  {
    pattern: /^(\d+)% increased (Damage|Life Regeneration rate|Mana Regeneration rate) (?:for each|per) Hazard triggered in the (?:last|past) 8 seconds, up to (\d+)%$/i,
    build: (m, src) => [{ ...mkMod(/^Life/i.test(m[2]!) ? 'LifeRegen' : /^Mana/i.test(m[2]!) ? 'ManaRegen' : 'Damage',
      'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'HazardsTriggeredPast8s', limit: Number(m[3]), limitTotal: true }] }],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Attack Area of Effect(?: while wielding a Quarterstaff)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('AreaOfEffect', type, value, src, ModFlag.Attack),
        ...(/Quarterstaff$/i.test(m[0]!) ? { tags: [{ type: 'Condition' as const, var: 'UsingQuarterstaff' }] } : {}) }];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Area of Effect of (non-)?Minion Skills$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('AreaOfEffect', type, value, src),
        tags: [{ type: 'SkillType', skillType: 'Minion', ...(m[3] ? { neg: true } : {}) }] }];
    },
  },
  {
    pattern: /^Gain (Physical|Fire|Cold|Lightning|Chaos) Thorns damage equal to (\d+)%(?:\s*-\s*(\d+)%)? of maximum Life(?: while (.+))?$/i,
    build: (m, src) => {
      const parsedConditions = m[4] ? parseConditionalSuffix(m[0]!).tags : [];
      const conditions: ModTag[] = parsedConditions.length ? parsedConditions : m[4]
        ? [{ type: 'Condition', var: m[4].replace(/\s+/g, '') }] : [];
      return [Number(m[2]), Number(m[3] ?? m[2])].map((percent, index) => ({
        ...mkMod(`Thorns${capFirst(m[1]!)}${index === 0 ? 'Min' : 'Max'}`, 'BASE', 1, src),
        tags: [{ type: 'PercentStat', stat: 'Life', percent }, ...conditions],
      }));
    },
  },
  { pattern: /^(?:Gain an additional Weapon Set|获得额外一个武器组|獲得額外一個武器組)(?:\r?\n[\s\S]*)?$/i,
    build: (_m, src) => [mkMod('AdditionalWeaponSet', 'FLAG', true, src)] },
  { pattern: /^Charms gain (\d+(?:\.\d+)?) charges? per Second$/i,
    build: (m, src) => [mkMod('CharmChargesPerSecond', 'BASE', Number(m[1]), src)] },
  { pattern: /^\+(\d+(?:\.\d+)?) metres? to Dodge Roll distance$/i,
    build: (m, src) => [mkMod('DodgeRollDistance', 'BASE', Number(m[1]), src)] },
  { pattern: /^(\d+)% increased Armour if you haven't Dodge Rolled Recently$/i,
    build: (m, src) => [{ ...mkMod('Armour', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'DodgeRolledRecently', neg: true }] }] },
  { pattern: /^Sword Skills used from Ready Stance have (\d+)% chance to be Echoed$/i,
    build: (m, src) => [{ ...mkMod('EchoChance', 'BASE', Number(m[1]), src, ModFlag.Sword),
      tags: [{ type: 'Condition', var: 'Readied' }] }] },
  { pattern: /^Off-hand Hits inflict Runefather's Challenge$/i,
    build: (_, src) => [mkMod('OffHandHitsInflictRunefathersChallenge', 'FLAG', true, src)] },
  { pattern: /^Treat Cold Damage as though it was Physical for determining Impale Magnitude$/i,
    build: (_, src) => [mkMod('ColdDamageContributesToImpale', 'FLAG', true, src)] },
  { pattern: /^Parried(?: Debuff)? lasts for an additional \+(\d+(?:\.\d+)?) seconds?$/i,
    build: (m, src) => [mkMod('ParriedDebuffDuration', 'BASE', Number(m[1]), src)] },
  { pattern: /^Allies in your Presence Regenerate (Life|Mana) equal to (\d+(?:\.\d+)?)% of your maximum \1 per second$/i,
    build: (m, src) => [mkMod(`Ally${capFirst(m[1]!)}RegenFromPlayerMaximum`, 'BASE', Number(m[2]), src)] },
  { pattern: /^Hits Daze enemies that are on full life$/i,
    build: (_, src) => [{ ...mkMod('DazeChance', 'BASE', 100, src, ModFlag.Hit),
      tags: [{ type: 'Condition', var: 'EnemyFullLife' }] }] },
  { pattern: /^Enemies you Heavy Stun are permanently Crushed$/i,
    build: (_, src) => [mkMod('HeavyStunInflictsPermanentCrushed', 'FLAG', true, src)] },
  { pattern: /^Cannot be Light Stunned while Channell?ing$/i,
    build: (_, src) => [{ ...mkMod('CannotBeLightStunned', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'Channelling' }] }] },
  { pattern: /^Physical Damage from Hits also Contributes to Shock Chance$/i,
    build: (_, src) => [mkMod('PhysicalDamageCanShock', 'FLAG', true, src)] },
  { pattern: /^\+(\d+) base number of crossbow bolts$/i,
    build: (m, src) => [mkMod('CrossbowBoltCount', 'BASE', Number(m[1]), src)] },
  // Upstream #2705/#2706: consume scopes before general rules can discard them.
  { pattern: /^Gain (\d+) Rage on Melee Hit while a Buried Blade is in your Presence$/i,
    build: (m, src) => [{ ...mkMod('RageOnHit', 'BASE', Number(m[1]), src, ModFlag.Melee), tags: [{ type: 'MultiplierThreshold', var: 'BuriedBladesInPresence', threshold: 1 }] }] },
  {
    pattern: /^Recover (\d+)% of (?:maximum )?Life on Kill if you[' ]h?a?ve used a Life Flask in the past \d+ seconds?$/i,
    build: (m, src) => [{ ...mkMod('LifeOnKill', 'BASE', 1, src), tags: [
      { type: 'PercentStat', stat: 'Life', percent: Number(m[1]) },
      LIFE_FLASK_IN_PAST_8_SEC,
    ] }],
  },
  {
    pattern: /^Skills used while Readied (have|deal|gain) (.+)$/i,
    build: (m, src) => scopedPoe2Clause(/^gain$/i.test(m[1]!) ? `Gain ${m[2]}` : m[2]!, src,
      { type: 'Condition', var: 'Readied' }),
  },
  {
    pattern: /^Opening Blows (?:have|deal) (.+)$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'OpeningBlow' }, KeywordFlag.Hit),
  },
  {
    pattern: /^(.+) if you[' ]h?a?ve consumed an? (Power|Frenzy|Endurance) Charge in the past \d+ seconds?$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src,
      { type: 'Multiplier', var: `Removable${capFirst(m[2]!)}Charge`, limit: 1 }),
  },
  {
    pattern: /^(.+) while wielding a Martial Weapon$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsingMartialWeapon' }),
  },
  {
    pattern: /^(.+) if you(?:'ve| have) used a (?:(Life|Mana) )?Flask in the past \d+ seconds?$/i,
    build: (m, src) => {
      const resource = m[2]?.toLowerCase();
      const tag = resource === 'life' ? LIFE_FLASK_IN_PAST_8_SEC :
        resource === 'mana' ? MANA_FLASK_IN_PAST_8_SEC : FLASK_IN_PAST_8_SEC;
      return scopedPoe2Clause(m[1]!, src, tag);
    },
  },
  {
    pattern: /^(.+) if you(?:'ve| have) used a (?:(Life|Mana) )?Flask Recently$/i,
    build: (m, src) => {
      const resource = m[2]?.toLowerCase();
      if (resource === 'mana') {
        return scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsedManaFlaskRecently' });
      }
      if (resource === 'life') {
        return scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsedLifeFlaskRecently',
          varList: ['UsedLifeFlaskRecently', 'UsedLifeFlaskInPast8Sec', 'UsingLifeFlask'] });
      }
      return scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsedFlaskRecently',
        varList: ['UsedFlaskRecently', 'UsedLifeFlaskRecently', 'UsedManaFlaskRecently',
          'UsedLifeFlaskInPast8Sec', 'UsedManaFlaskInPast8Sec', 'UsingFlask'] });
    },
  },
  {
    pattern: /^(.+) during (?:the )?Effect of any Mana Flask$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsingManaFlask' }),
  },
  {
    pattern: /^(.+) while a Buried Blade is in your Presence$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src,
      { type: 'MultiplierThreshold', var: 'BuriedBladesInPresence', threshold: 1 }),
  },
  {
    pattern: /^(.+) while at least (\d+) Buried Blades are in your Presence$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src,
      { type: 'MultiplierThreshold', var: 'BuriedBladesInPresence', threshold: Number(m[2]) }),
  },
  {
    pattern: /^(.+) per Buried Blade in your Presence$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Multiplier', var: 'BuriedBladesInPresence' }),
  },
  {
    pattern: /^(.+) while in Stealth$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'InStealth' }),
  },
  {
    pattern: /^(.+) if Stealth has broken Recently$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'StealthBrokenRecently' }),
  },
  {
    pattern: /^(.+) if you[' ]h?a?ve used a Skill from Ready Stance Recently$/i,
    build: (m, src) => scopedPoe2Clause(m[1]!, src, { type: 'Condition', var: 'UsedSkillFromReadyStanceRecently' }),
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (amount Leeched|Bleeding Magnitude)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return /^amount/i.test(m[3]!)
        ? ['LifeLeechAmount', 'ManaLeechAmount', 'EnergyShieldLeechAmount'].map(name => mkMod(name, type, value, src))
        : [mkMod('BleedingMagnitude', type, value, src, 0, KeywordFlag.Bleed)];
    },
  },
  {
    pattern: /^Gain (\d+) Life on dealing an Opening Blow$/i,
    build: (m, src) => [{ ...mkMod('LifeOnHit', 'BASE', Number(m[1]), src, ModFlag.Hit),
      tags: [{ type: 'Condition', var: 'OpeningBlow' }] }],
  },
  // 1.0 mechanics keep their skill/condition scope even where the calculator does
  // not yet expose the corresponding skill or combat counter.
  {
    pattern: /^Withered you inflict also increases Chaos Hit Damage Taken\s+You deal no Damage over Time$/i,
    build: (_, src) => ['WitheredAppliesToChaosHits', 'DealNoDoT'].map(n => mkMod(n, 'FLAG', true, src)),
  },
  {
    pattern: /^Withered you inflict also increases Chaos Hit Damage Taken$/i,
    build: (_, src) => [mkMod('WitheredAppliesToChaosHits', 'FLAG', true, src)],
  },
  { pattern: /^You deal no Damage over Time$/i, build: (_, src) => [mkMod('DealNoDoT', 'FLAG', true, src)] },
  {
    pattern: /^You can use Grenade Skills with any Main Hand Martial Weapon(?:\s+Grenade Skills require consuming (\d+) Mana Flask charges)?$/i,
    build: (m, src) => [mkMod('CanUseGrenadesWithAnyMartialWeapon', 'FLAG', true, src),
      ...(m[1] ? [mkMod('GrenadeManaFlaskCharges', 'BASE', Number(m[1]), src)] : [])],
  },
  { pattern: /^Grenade Skills require consuming (\d+) Mana Flask charges$/i,
    build: (m, src) => [mkMod('GrenadeManaFlaskCharges', 'BASE', Number(m[1]), src)] },
  {
    pattern: /^Modifiers which add a percentage of maximum Energy Shield to your Stun or Ailment Threshold add a percentage of maximum Mana to your Stun or Ailment Threshold instead$/i,
    build: (_, src) => [mkMod('EsThresholdUsesManaInstead', 'FLAG', true, src), mkMod('IndomitableWill', 'FLAG', true, src)],
  },
  { pattern: /^Your Companions use your Life Flasks when reaching Low Life$/i,
    build: (_, src) => [mkMod('CompanionsUseLifeFlasksOnLowLife', 'FLAG', true, src)] },
  {
    pattern: /^(?:You )?Cannot Parry$/i,
    build: (_, src) => [mkMod('CannotParry', 'FLAG', true, src)],
  },
  {
    pattern: /^Indomitable Will$/i,
    build: (_, src) => [mkMod('IndomitableWill', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% of your Energy Shield is added to your Stun Threshold(?: instead)?$/i,
    build: (m, src) => [mkMod('StunThresholdFromEnergyShield', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Add (\d+)% of maximum Energy Shield to your (Stun|Ailment) Threshold$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}ThresholdFromEnergyShield`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Add (\d+)% of maximum Energy Shield to your (Freeze) Threshold$/i,
    build: (m, src) => [{ ...mkMod(`${capFirst(m[2]!)}Threshold`, 'BASE', 1, src),
      tags: [{ type: 'PercentStat', stat: 'EnergyShield', percent: Number(m[1]) }] }],
  },
  {
    pattern: /^(\d+)% of Damage from Hits is taken from your (?:nearest (Totem|Shade)|(?:nearest )?(Damageable Companion))'s Life before you$/i,
    build: (m, src) => [mkMod(`DamageTakenFromNearest${m[2] ? capFirst(m[2]) : 'Companion'}BeforeLife`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of Damage from (?:Hits|Deflected Hits) is taken from (?:your )?(?:Raised )?Spectres?'?s? Life before you$/i,
    build: (m, src) => [mkMod('DamageTakenFromSpectreBeforeLife', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Damage|Critical Damage Bonus|Critical Hit Chance|Immobilisation Buildup) with Ambushing Skills$/i,
    build: (m, src) => {
      const stats: Record<string, string> = {
        damage: 'Damage', 'critical damage bonus': 'CritDamageBonusInc',
        'critical hit chance': 'CritChance', 'immobilisation buildup': 'ImmobilisationBuildup',
      };
      return [{ ...mkMod(stats[m[3]!.toLowerCase()]!, 'INC', signedVal(m[1]!, m[2]!).value, src), tags: ambushTags }];
    },
  },
  {
    pattern: /^(Boosted Skills|Fragment Skills|Skills which create Fissures|Invocation Spells) (?:deal|have) (\d+)% (increased|reduced) (Damage|Critical Damage Bonus|Freeze Buildup|Detonation Time|Area of Effect|Duration|amount Leeched|Bleeding Magnitude)$/i,
    build: (m, src) => {
      const stats: Record<string, string> = { damage: 'Damage', 'critical damage bonus': 'CritDamageBonusInc', 'freeze buildup': 'FreezeBuildup', 'detonation time': 'DetonationTime', 'area of effect': 'AreaOfEffect', duration: 'Duration' };
      const scopes: Record<string, ModTag> = {
        'boosted skills': { type: 'Condition', var: 'Boosted' },
        'fragment skills': { type: 'SkillType', skillType: 'Fragment' },
        'skills which create fissures': { type: 'SkillType', skillType: 'Fissure' },
        'invocation spells': { type: 'SkillType', skillType: 'Invocation' },
      };
      const stat = m[4]!.toLowerCase();
      const mods = stats[stat]
        ? [mkMod(stats[stat]!, 'INC', signedVal(m[2]!, m[3]!).value, src)]
        : parsePoe2Clause(`${m[2]}% ${m[3]} ${m[4]}`, src);
      return mods.map(mod => ({ ...mod, tags: [...(mod.tags ?? []), scopes[m[1]!.toLowerCase()]!] }));
    },
  },
  {
    pattern: /^([\d.]+)% (increased|reduced|more|less) (?:amount of )?Decay inflicted$/i,
    build: (m, src) => [mkMod('DecayInflicted', /more|less/i.test(m[2]!) ? 'MORE' : 'INC',
      Number(m[1]) * (/reduced|less/i.test(m[2]!) ? -1 : 1), src)],
  },
  {
    pattern: /^Shades have (\d+)% increased maximum Life$/i,
    build: (m, src) => [mkMod('ShadeLife', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Shade duration|damage with Shades|Impale Magnitude|Jagged Ground Duration|Sand Disk Travel Distance|Magnitude of Jagged Ground you create)$/i,
    build: (m, src) => {
      const names: Record<string, string> = { 'shade duration': 'ShadeDuration', 'damage with shades': 'ShadeDamage', 'impale magnitude': 'ImpaleEffect', 'jagged ground duration': 'JaggedGroundDuration', 'sand disk travel distance': 'SandDiskTravelDistance', 'magnitude of jagged ground you create': 'JaggedGroundEffect' };
      return [mkMod(names[m[2]!.toLowerCase()]!, 'INC', Number(m[1]), src)];
    },
  },
  { pattern: /^(\d+)% reduced Sand Disk Travel Distance$/i, build: (m, src) => [mkMod('SandDiskTravelDistance', 'INC', -Number(m[1]), src)] },
  {
    pattern: /^Sand Disks have (\d+)% (increased|reduced) Area of Effect$/i,
    build: (m, src) => [{ ...mkMod('AreaOfEffect', 'INC', signedVal(m[1]!, m[2]!).value, src), tags: [{ type: 'SkillType', skillType: 'SandDisk' }] }],
  },
  {
    pattern: /^(\d+)% Surpassing chance to extract an additional Impale$/i,
    build: (m, src) => [mkMod('ImpaleExtractionSurpassingChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% Surpassing Chance (?:to create an additional Fissure|for Fissures to Branch an additional time)$/i,
    build: (m, src) => [mkMod(/Branch/i.test(m[0]) ? 'FissureBranchSurpassingChance' : 'FissureSurpassingChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% Surpassing chance for (Slam|Mace Slam|Shapeshift Slam) Skills( you use yourself)? to cause an Aftershock$/i,
    build: (m, src) => [{ ...mkMod('AftershockSurpassingChance', 'BASE', Number(m[1]), src, /^Mace/i.test(m[2]!) ? ModFlag.Mace : 0), tags: [{ type: 'SkillType', skillType: 'Slam' }, ...(/^Shapeshift/i.test(m[2]!) ? [{ type: 'SkillType' as const, skillType: 'Shapeshift' }] : [])] }],
  },
  { pattern: /^(Traps|Hazards) have (\d+)% Surpassing Chance to Rearm$/i,
    build: (m, src) => [mkMod(`${/^Trap/i.test(m[1]!) ? 'Trap' : 'Hazard'}RearmSurpassingChance`, 'BASE', Number(m[2]), src)] },
  { pattern: /^You can apply \+(\d+) Maximum Impales on targets$/i,
    build: (m, src) => [mkMod('ImpaleStacksMax', 'BASE', Number(m[1]), src)] },
  { pattern: /^\+(\d+) to (Shade|Buried Blade) Limit$/i,
    build: (m, src) => [mkMod(`${/^Shade/i.test(m[2]!) ? 'Shade' : 'BuriedBlade'}Limit`, 'BASE', Number(m[1]), src)] },
  { pattern: /^(\d+)% increased Cooldown Recovery Rate for throwing Traps$/i,
    build: (m, src) => [mkMod('CooldownRecovery', 'INC', Number(m[1]), src, 0, KeywordFlag.Trap)] },
  { pattern: /^(\d+)% increased Skill Effect Duration for Plant Skills$/i,
    build: (m, src) => [{ ...mkMod('Duration', 'INC', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Plant' }] }] },
  { pattern: /^Critical Hits Break (\d+)% increased Armour$/i,
    build: (m, src) => [{ ...mkMod('ArmourBreak', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: 'CriticalStrike' }] }] },
  { pattern: /^Leech Mana (\d+)% faster$/i,
    build: (m, src) => [mkMod('ManaLeechRate', 'INC', Number(m[1]), src)] },
  { pattern: /^(\d+)% increased effect of Intimidate$/i,
    build: (m, src) => [mkMod('IntimidateEffect', 'INC', Number(m[1]), src)] },
  { pattern: /^(\d+)% increased Armour while Bleeding$/i,
    build: (m, src) => [{ ...mkMod('Armour', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: 'Bleeding' }] }] },
  { pattern: /^Skills which require Glory generate (\d+) Glory every (\d+) seconds$/i,
    build: (m, src) => [mkMod('GloryGeneration', 'BASE', Number(m[1]) / Number(m[2]), src)] },
  { pattern: /^Martial Weapons have (\d+)% (reduced|increased) Attribute Requirements$/i,
    build: (m, src) => [mkMod('GlobalWeaponAttributeRequirements', 'INC', /^reduced$/i.test(m[2]!) ? -Number(m[1]) : Number(m[1]), src)] },
  { pattern: /^(-?\d+(?:\.\d+)?)% (increased|reduced|less|more) effects? of Rage$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('RageEffect', type, value, src)];
    } },
  { pattern: /^Chaos Damage from Hits also Contributes to (Freeze Buildup|Shock Chance)$/i,
    build: (m, src) => [mkMod(/^Freeze/i.test(m[1]!) ? 'ChaosContributesToFreeze' : 'ChaosContributesToShock', 'FLAG', true, src)] },
  { pattern: /^(\d+)% (more Damage|less Damage taken) while (a single Rare or Unique enemy is in your Presence|Surrounded)$/i,
    build: (m, src) => [{
      ...mkMod(/^more/i.test(m[2]!) ? 'Damage' : 'DamageTaken', 'MORE', /^more/i.test(m[2]!) ? Number(m[1]) : -Number(m[1]), src),
      tags: /^Surrounded$/i.test(m[3]!)
        ? [{ type: 'Condition', var: 'Surrounded' }]
        : [{ type: 'MultiplierThreshold', var: 'NearbyRareOrUniqueEnemies', threshold: 1 },
          { type: 'Condition', var: 'AtMostOneNearbyRareOrUniqueEnemy' }],
    }] },
  { pattern: /^Attacks gain added Physical damage equal to (\d+)% of their Life Cost$/i,
    build: (m, src) => ['PhysicalMin', 'PhysicalMax'].map(name => ({
      ...mkMod(name, 'BASE', 1, src, ModFlag.Attack),
      tags: [{ type: 'PercentStat', stat: 'LifeCost', percent: Number(m[1]), floor: true }],
    })) },
  { pattern: /^(\d+)% reduced additional Life Loss from Corrupted Blood$/i,
    build: (m, src) => [mkMod('CorruptedBloodLifeLoss', 'INC', -Number(m[1]), src)] },
  { pattern: /^Poisons you inflict deal Damage (\d+)% faster$/i,
    build: (m, src) => [mkMod('PoisonFaster', 'INC', Number(m[1]), src)] },
  { pattern: /^(\d+)% increased Cooldown Recovery Rate$/i,
    build: (m, src) => [mkMod('CooldownRecovery', 'INC', Number(m[1]), src)] },
  { pattern: /^Regenerate (\d+) Darkness per second$/i,
    build: (m, src) => [mkMod('DarknessRegen', 'BASE', Number(m[1]), src)] },
  { pattern: /^(\d+)% more Damage against Rare and Unique enemies$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'MORE', Number(m[1]), src), tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }] }] },
  { pattern: /^Non-Instant Skills with Cooldowns have \+(\d+) Cooldown Use$/i,
    build: (m, src) => [{ ...mkMod('AdditionalCooldownUses', 'BASE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Cooldown' }, { type: 'SkillType', skillType: 'Instant', neg: true }] }] },
  { pattern: /^Skills detonated by Detonators deal (\d+)% more Damage$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'MORE', Number(m[1]), src), tags: [{ type: 'Condition', var: 'DetonatedByDetonator' }] }] },
  { pattern: /^Enemies Blinded by you have (\d+)% reduced Critical Hit Chance$/i,
    build: (m, src) => [{ ...mkMod('EnemyCritChance', 'INC', -Number(m[1]), src), tags: [{ type: 'Condition', var: 'EnemyBlinded' }] }] },
  { pattern: /^Gain (\d+) Valour every (\d+) seconds while a Rare or Unique monster is in your Presence$/i,
    build: (m, src) => [{ ...mkMod('ValourGeneration', 'BASE', Number(m[1]) / Number(m[2]), src), tags: [{ type: 'Condition', var: 'RareOrUniqueEnemyInPresence' }] }] },
  { pattern: /^Gain (\d+) Valour per (\d+) Glory consumed$/i,
    build: (m, src) => [mkMod('ValourPerGloryConsumed', 'BASE', Number(m[1]) / Number(m[2]), src)] },
  { pattern: /^Gain Guard for (\d+) seconds equal to (\d+)% of Damage Blocked$/i,
    build: (m, src) => [mkMod('GuardFromDamageBlocked', 'BASE', Number(m[2]), src), mkMod('GuardOnBlockDuration', 'BASE', Number(m[1]), src)] },
  { pattern: /^Projectiles deal (\d+)% increased Damage( with Hits)? for each (?:time they(?:'ve| have) pierced|Pierced Enemy|Enemy Pierced)$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Projectile, m[2] ? KeywordFlag.Hit : 0), tags: [{ type: 'PerStat', stat: 'PiercedCount', div: 1 }] }] },
  { pattern: /^Projectiles have (\d+)% increased Critical (?:Hit|Strike) chance for each (?:time they(?:'ve| have) pierced|Pierced Enemy|Enemy Pierced)$/i,
    build: (m, src) => [{ ...mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Projectile), tags: [{ type: 'PerStat', stat: 'PiercedCount', div: 1 }] }] },
  { pattern: /^Projectiles have (\d+)% increased Critical Damage Bonus for each (?:time they(?:'ve| have) pierced|Pierced Enemy|Enemy Pierced)$/i,
    build: (m, src) => [{ ...mkMod('CritDamageBonusInc', 'INC', Number(m[1]), src, ModFlag.Projectile), tags: [{ type: 'PerStat', stat: 'PiercedCount', div: 1 }] }] },
  { pattern: /^Non-Persistent Area Fire Skills are Detonators$/i,
    build: (_, src) => [mkMod('NonPersistentAreaFireSkillsAreDetonators', 'FLAG', true, src)] },
  { pattern: CHOSEN_SKILL_WARD_RULE,
    build: (m, src) => [
      { ...mkMod('RunicWardCostEfficiency', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: 'ChosenSkill' }] },
      { ...mkMod('SkillHasNoBaseReservation', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'ChosenSkill' }] },
    ] },
  { pattern: /^(?:\[HulkingForm\|Hulking Form\]|Hulking Form)$/i,
    build: (_, src) => [mkMod('HasProsperoHulkingForm', 'FLAG', true, src)] },
  { pattern: /^Drop Blood Ground while moving, dealing (\d+)% of your maximum Life per second as Physical Damage$/i,
    build: (m, src) => [
      mkMod('DropsBloodGroundWhileMoving', 'FLAG', true, src),
      mkMod('BloodGroundOnMoveLifePctPerSec', 'BASE', Number(m[1]), src),
    ] },
  { pattern: /^(\d+)% increased Cast Speed per Spell Echoed Recently, up to (\d+)%$/i,
    build: (m, src) => [{ ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Cast),
      tags: [{ type: 'Multiplier', var: 'SpellsEchoedRecently', limit: Number(m[2]), limitTotal: true }] }] },
  { pattern: /^Minions Leeching Life from their Hits also causes you to Leech (\d+)% of that much Life$/i,
    build: (m, src) => [mkMod('MinionLifeLeechToPlayer', 'BASE', Number(m[1]), src)] },
  { pattern: /^Supported Skills have ([+-]\d+) Cooldown uses?$/i,
    build: (m, src) => [mkMod('AdditionalCooldownUses', 'BASE', Number(m[1]), src)] },
  { pattern: /^all_damage_can_(shock|chill)$/i,
    build: (m, src) => [mkMod(/^shock$/i.test(m[1]!) ? 'AllDamageContributesToShock' : 'AllDamageContributesToChill', 'FLAG', true, src)] },
  { pattern: /^Projectiles have (\d+)% increased Critical Damage Bonus against Enemies (within|further than) (\d+)m$/i,
    build: (m, src) => [{ ...mkMod('CritDamageBonusInc', 'INC', Number(m[1]), src, ModFlag.Projectile), tags: [{ type: 'Condition', var: `${/^within$/i.test(m[2]!) ? 'EnemyDistanceLe' : 'EnemyDistanceGt'}:${Math.round(Number(m[3]) * 10)}` }] }] },
  { pattern: /^•?\s*\+(\d+) to maximum Runic Ward per (\d+) (Armour and Evasion|Energy Shield) on Equipped Body Armour$/i,
    build: (m, src) => [{ ...mkMod('Ward', 'BASE', Number(m[1]), src), tags: [{ type: 'PerStat', stat: 'BodyArmourES', ...(/^Armour/i.test(m[3]!) ? { statList: ['BodyArmourArmour', 'BodyArmourEvasion'] } : {}), div: Number(m[2]) }] }] },
  { pattern: /^Boosted Skills have a (\d+)% chance to Intimidate on hit$/i,
    build: (m, src) => [{ ...mkMod('IntimidateChance', 'BASE', Number(m[1]), src), tags: [{ type: 'Condition', var: 'Boosted' }] }] },
  { pattern: /^(\d+)% increased effect of Intimidate inflicted by Boosted Skills$/i,
    build: (m, src) => [{ ...mkMod('IntimidateEffect', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: 'Boosted' }] }] },
  { pattern: /^Gain Onslaught for (\d+) seconds on Killing Blow with Boosted Skills$/i,
    build: (_m, src) => [
      { ...mkMod('Condition:CanGainOnslaught', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'Boosted' }] },
      { ...mkMod('Condition:Onslaught', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'Boosted' }, { type: 'Condition', var: 'KilledRecently' }] },
    ] },
  { pattern: /^Skills gain (\d+) Glory when you use a Boosted Skill$/i,
    build: (_m, src) => [{ ...mkMod('Condition:CanGainGlory', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'Boosted' }] }] },
  { pattern: /^Hits with Empowered Attacks Impale$/i,
    build: (_m, src) => [{ ...mkMod('ImpaleChance', 'BASE', 100, src, ModFlag.Attack), tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }] },
  { pattern: /^Empowered Attacks have (\d+)% increased Stun Buildup$/i,
    build: (m, src) => [{ ...mkMod('StunBuildup', 'INC', Number(m[1]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }] },
  { pattern: /^(\d+)% increased Freeze Buildup with Empowered Attacks$/i,
    build: (m, src) => [{ ...mkMod('FreezeBuildup', 'INC', Number(m[1]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }] },
  // All 5 PoE 2 1.0 Boost Types — Source Rules (Ancestral, Vampiric, Holyflame, Lunaris, Runic)
  { pattern: /^Supported Skills are Vampirically Boosted$/i,
    build: (_m, src) => [
      { ...mkMod('Condition:VampiricallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
      { ...mkMod('MaxVampiricBoostUptime', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
    ] },
  { pattern: /^(?:Your Strikes|Supported Skills) are Vampirically Boosted once every (\d+) seconds$/i,
    build: (m, src) => [
      { ...mkMod('Condition:VampiricallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
      { ...mkMod('VampiricBoostCooldown', 'BASE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
    ] },
  { pattern: /^Your next Strike Skill is Vampirically Boosted after using a Life Flask$/i,
    build: (_m, src) => [
      { ...mkMod('Condition:HasVampiricBoostSource', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
    ] },
  { pattern: /^Supported Strikes are Ancestrally Boosted$/i,
    build: (_m, src) => [
      { ...mkMod('Condition:AncestrallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
      { ...mkMod('MaxBoostedUptimeRatio', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
    ] },
  { pattern: /^Every second (Slam|Strike) Skill you use while Shapeshifted is Ancestrally Boosted$/i,
    build: (m, src) => {
      const st = capFirst(m[1]!);
      return [
        { ...mkMod('AncestralEmpowerment', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: st }, { type: 'Condition', var: 'Shapeshifted' }] },
        { ...mkMod('Condition:AncestrallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: st }, { type: 'Condition', var: 'Shapeshifted' }] },
      ];
    } },
  { pattern: /^Strikes are Ancestrally Boosted, no more than once every (\d+) seconds$/i,
    build: (m, src) => [
      { ...mkMod('Condition:AncestrallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
      { ...mkMod('AncestralCallCooldown', 'BASE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
    ] },
  { pattern: /^Buried Blades are Ancestrally Boosted$/i,
    build: (_m, src) => [
      { ...mkMod('Condition:AncestrallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'BuriedBlade' }] },
    ] },
  { pattern: /^The next Fire Spell you cast yourself after using a Warcry is Ancestrally Boosted$/i,
    build: (_m, src) => [
      {
        ...mkMod('Condition:AncestrallyBoosted', 'FLAG', true, src),
        tags: [
          { type: 'SkillType', skillType: 'Fire' },
          { type: 'SkillType', skillType: 'Spell' },
          { type: 'Condition', var: 'UsedWarcryRecently' },
        ],
      },
    ] },
  { pattern: /^Your Strikes are Holyflame Boosted once every (\d+) seconds$/i,
    build: (m, src) => [
      { ...mkMod('Condition:HolyflameBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
      { ...mkMod('HolyflameBoostCooldown', 'BASE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Strike' }] },
    ] },
  { pattern: /^Ambushing Strikes are Lunaris Boosted$/i,
    build: (_m, src) => [
      { ...mkMod('Condition:LunarisBoosted', 'FLAG', true, src), tags: [
        { type: 'SkillType', skillType: 'Strike' }, { type: 'Condition', var: 'InStealth' },
      ] },
    ] },
  { pattern: /^(Damage of Ambushing Hits with this Weapon is Lucky|Ambushing Hits with this Weapon inflict Bleeding)$/i,
    build: (m, src) => {
      const bleed = /^Ambushing/i.test(m[1]!);
      return [{
        ...mkMod(bleed ? 'BleedChance' : 'LuckyHitsChance', 'BASE', 100, src, bleed ? ModFlag.Hit : 0),
        tags: [{ type: 'Condition', var: '{Hand}Attack' }, ...ambushTags],
      }];
    } },
  { pattern: /^(.+) with ambushing skills$/i,
    build: (m, src) => parsePoe2Clause(m[1]!, src).map(mod => ({
      ...mod, tags: [...(mod.tags ?? []), ...ambushTags],
    })) },
  { pattern: /^Skills that have consumed an? (Frenzy|Power|Endurance) Charge (.+)$/i,
    build: (m, src) => scopedPoe2Clause(m[2]!, src,
      { type: 'Multiplier', var: `Removable${capFirst(m[1]!)}Charge`, limit: 1 }).map(mod => ({
      ...mod, tags: [...(mod.tags ?? []), { type: 'SkillType', skillType: 'CannotConsumeCharges', neg: true },
        { type: 'Condition', var: 'CannotConsumeCharges', neg: true }],
    })) },
  { pattern: /^Fragment Skills fire (\d+) additional Projectiles$/i,
    build: (m, src) => [{ ...mkMod('ProjectileCount', 'BASE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Fragment' }] }] },
  { pattern: /^Fissures Branch an additional time$/i,
    build: (_, src) => [mkMod('FissureBranchCount', 'BASE', 1, src)] },
  { pattern: /^Minions cause (\d+)% increased Stun Buildup$/i,
    build: (m, src) => [mkMod('MinionStunBuildup', 'INC', Number(m[1]), src)] },
  { pattern: /^(\d+)% increased Hinder Duration$/i,
    build: (m, src) => [mkMod('HinderDuration', 'INC', Number(m[1]), src)] },
  // PoB 2 #2639: both ends of the added attack damage range scale with final Life.
  {
    pattern: /^Attacks have added (Physical|Fire|Cold|Lightning|Chaos) damage equal to (\d+)% of maximum Life$/i,
    build: (m, src) => ['Min', 'Max'].map(end => ({
      ...mkMod(`${capFirst(m[1]!)}${end}`, 'BASE', 1, src, ModFlag.Attack),
      tags: [{ type: 'PercentStat', stat: 'Life', percent: Number(m[2]) }],
    })),
  },
  // PoB 2 #2640: counters count equipped items, including all-elemental resistance modifiers.
  // Preserve WebPoB's EquippedItemWith<Type>Resist contract; setup must populate these counters.
  {
    pattern: /^([+-]?\d+)% to (all Elemental|Fire|Cold|Lightning|Chaos)(?: and (Fire|Cold|Lightning|Chaos))? Resistances? per Equipped Item with a (Fire|Cold|Lightning|Chaos) Resistance Modifier$/i,
    build: (m, src) => {
      const names = m[2]!.toLowerCase() === 'all elemental'
        ? ['Fire', 'Cold', 'Lightning'] : [capFirst(m[2]!), ...(m[3] ? [capFirst(m[3])] : [])];
      return names.map(name => ({
        ...mkMod(`${name}Resist`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: `EquippedItemWith${capFirst(m[4]!)}Resist` }],
      }));
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Magnitude of Elemental Ailments you inflict(?: with (Spells))?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      // Use the existing keyword conjunction tag instead of an untyped MatchAll bit.
      const ignite: Mod = mkMod('AilmentMagnitude', type, value, src, 0, KeywordFlag.Ignite);
      if (m[3]) ignite.tags = [{ type: 'KeywordFlagAnd', keywordFlags: KeywordFlag.Ignite | KeywordFlag.Spell }];
      return [ignite, ...['EnemyShockMagnitude', 'EnemyChillMagnitude'].map(name =>
        mkMod(name, type, value, src, 0, m[3] ? KeywordFlag.Spell : 0))];
    },
  },
  {
    pattern: /^Minions have (\d+)% (increased|reduced) Magnitude of Damaging Ailments(?: you inflict)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('MinionAilmentMagnitude', type, value, src, 0, KeywordFlag.Poison | KeywordFlag.Bleed | KeywordFlag.Ignite)];
    },
  },
  {
    pattern: /^(?:Removes? all Spirit|You have no Spirit)\.?$/i,
    build: (_, src) => [mkMod('Spirit', 'OVERRIDE', 0, src), mkMod('ZeroSpirit', 'FLAG', true, src)],
  },
  // Nightguard (PoE 2 1.0 Embrace the Night) — strictly separated from offensive Darkness resource.
  {
    pattern: /^Base Maximum Nightguard is (\d+)\.?$/i,
    build: (m, src) => [mkMod('PlayerHasNightguard', 'FLAG', true, src), mkMod('Nightguard', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to Maximum Nightguard per level\.?$/i,
    build: (m, src) => [{ ...mkMod('Nightguard', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'Level' }] }],
  },
  {
    pattern: /^\+(\d+) to Maximum Nightguard\.?$/i,
    build: (m, src) => [mkMod('Nightguard', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Maximum Nightguard\.?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Nightguard', type, value, src)];
    },
  },
  {
    pattern: /^If you would lose (?:Energy Shield or Life|Life or Energy Shield) from taking Damage,\s*Reserve that much Nightguard instead(?: if able)?\.?$/i,
    build: (_, src) => [mkMod('PlayerHasNightguard', 'FLAG', true, src), mkMod('NightguardAbsorbsDamage', 'FLAG', true, src)],
  },
  {
    pattern: /^Nightguard Reservation lasts for (\d+(?:\.\d+)?) seconds?\.?$/i,
    build: (m, src) => [mkMod('NightguardReservationDuration', 'BASE', Number(m[1]), src)],
  },
  // Darkness (PoE 2 1.0 combat resource) — never sets Nightguard or absorption flags.
  {
    pattern: /^Base Maximum Darkness is (\d+)\.?$/i,
    build: (m, src) => [mkMod('Darkness', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to Maximum Darkness per level\.?$/i,
    build: (m, src) => [{ ...mkMod('Darkness', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'Level' }] }],
  },
  {
    pattern: /^\+(\d+) to Maximum Darkness\.?$/i,
    build: (m, src) => [mkMod('Darkness', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Maximum Darkness\.?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Darkness', type, value, src)];
    },
  },
  {
    pattern: /^(?:If you would lose (?:Energy Shield or Life|Life or Energy Shield) from taking Damage,\s*Reserve that much Darkness instead(?: if able)?|Reserve Darkness instead)\.?$/i,
    build: (_, src) => [mkMod('PlayerHasDarkness', 'FLAG', true, src), mkMod('DarknessAbsorbsDamage', 'FLAG', true, src)],
  },
  // PoE 2 1.0 Warband branch numeric mechanics (Forge / Tempest / Conduit)
  {
    pattern: /^Gain added (Physical|Fire|Cold|Lightning|Chaos) Attack damage equal to (\d+)% of thrown weapon's (Physical|Fire|Cold|Lightning|Chaos) damage$/i,
    build: (m, src) => {
      const to = capFirst(m[1]!);
      const from = capFirst(m[3]!);
      return [mkMod(`ThrownWeapon${from}DamagePctAsAdded${to}`, 'BASE', Number(m[2]), src, ModFlag.Attack)];
    },
  },
  {
    pattern: /^Brinerot Arc Chains an additional time$/i,
    build: (_, src) => [{ ...mkMod('ChainCountMax', 'BASE', 1, src), tags: [{ type: 'SkillName', skillName: 'Brinerot Arc' }] }],
  },
  {
    pattern: /^Conduit of the Stormy Seas creates two Conduits$/i,
    build: (_, src) => [mkMod('ConduitLimit', 'BASE', 1, src)],
  },
  {
    pattern: /^Lightning damage from Hits does not Contribute to Shock Chance$/i,
    build: (_, src) => [mkMod('LightningCannotShock', 'FLAG', true, src, ModFlag.Hit)],
  },
  {
    pattern: /^Targets you Electrocute are Shocked$/i,
    build: (_, src) => [mkMod('ElectrocutedEnemiesAreShocked', 'FLAG', true, src)],
  },
  { pattern: /^Your Skills treat Electrocuted targets as though also Frozen$/i,
    build: (_, src) => [mkMod('TreatElectrocutedAsFrozen', 'FLAG', true, src)] },
  { pattern: /^Can Consume Electrocution from targets as though it was Freeze$/i,
    build: (_, src) => [mkMod('CanConsumeElectrocutionAsFreeze', 'FLAG', true, src)] },
  {
    pattern: /^Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance$/i,
    build: (_, src) => [
      mkMod('LightningContributesToAlternateAilment', 'FLAG', true, src),
      mkMod('LightningCanFreeze', 'FLAG', true, src, ModFlag.Hit),
      mkMod('LightningCannotShock', 'FLAG', true, src, ModFlag.Hit),
    ],
  },
  {
    pattern: /^Freeze you inflict can be Consumed \+(\d+) times before being removed$/i,
    build: (m, src) => [mkMod('FreezeConsumeCount', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Create (\d+) Tempests with (\d+)% less Durability$/i,
    build: (m, src) => [
      mkMod('TempestCount', 'BASE', Number(m[1]), src),
      mkMod('TempestDurability', 'MORE', -Number(m[2]), src),
    ],
  },
  {
    pattern: /^Tempests no longer copy Projectiles$/i,
    build: (_, src) => [mkMod('TempestsNoLongerCopyProjectiles', 'FLAG', true, src)],
  },
  // PoB 2 #2680: Arcane Archery equipment permission and Wand bonus scaling.
  {
    pattern: /^You can equip a Wand while wielding a Bow$/i,
    build: (_, src) => [mkMod('ArcaneArchery', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) bonuses gained from equipped Wand$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('EffectOfBonusesFromWand', type, value, src)];
    },
  },
  // PoB 2 #2678: Unique modifiers retain their flask and gem conditions.
  {
    pattern: /^No inherent loss of Rage during Effect$/i,
    build: (_, src) => [{ ...mkMod('InherentRageLossIsPrevented', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'UsingFlask' }] }],
  },
  {
    pattern: /^Skills from Corrupted Gems have (\d+)% increased Cost Efficiency during any Flask effect$/i,
    build: (m, src) => [{ ...mkMod('CostEfficiency', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'GemCorrupted' }, { type: 'Condition', var: 'UsingFlask' }] }],
  },
  {
    pattern: /^Infinite Parry Range$/i,
    // A finite sentinel keeps range scaling and zero-base multiplication finite.
    build: (_, src) => ['ParryRangeNonProj', 'ParryRangeProj'].map(name => mkMod(name, 'INC', 1e6, src)),
  },
  // PoB 2 #2621: incoming debuff slow magnitude uses the upstream stat name.
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Slowing Potency of Debuffs on you$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('SlowEffectOnSelf', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:Block [Cc]hance|Chance to Block) with (?:(?:Tower|Crest|Round) )?Shields?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('BlockChance', type, value, src), tags: [{ type: 'Condition', var: 'UsingShield' }] }];
    },
  },
  {
    pattern: /^Recover (\d+)% of maximum Life on Killing a Poisoned Enemy$/i,
    build: (m, src) => [{
      ...mkMod('LifeOnKillPercent', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'EnemyPoisoned' }],
    }],
  },
  {
    pattern: /^(\d+)% chance for Trigger skills to refund half of Energy Spent$/i,
    build: (m, src) => [
      { ...mkMod('EnergyRefundChance', 'BASE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Triggers' }] },
    ],
  },
  {
    pattern: /^Trigger skills refund half of Energy Spent$/i,
    build: (_, src) => [
      { ...mkMod('EnergyRefundChance', 'BASE', 100, src), tags: [{ type: 'SkillType', skillType: 'Triggers' }] },
    ],
  },
  {
    pattern: /^Invocated skills have (\d+)% (increased|reduced) Maximum Energy$/i,
    build: (m, src) => [
      {
        ...mkMod('MaximumEnergy', 'INC', m[2]!.toLowerCase() === 'reduced' ? -Number(m[1]) : Number(m[1]), src),
        tags: [{ type: 'SkillType', skillType: 'Invocation' }],
      },
    ],
  },
  {
    pattern: /^Invocated Spells have (\d+)% chance to consume half as much Energy$/i,
    build: (m, src) => [
      {
        ...mkMod('EnergyConsumeHalfChance', 'BASE', Number(m[1]), src),
        tags: [{ type: 'SkillType', skillType: 'Invocation' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% faster Dodge Roll$/i,
    build: (m, src) => [mkMod('DodgeRollSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^You are Immune to Bleeding$/i,
    build: (_, src) => [mkMod('BleedImmune', 'FLAG', true, src)],
  },
  {
    pattern: /^\+(\d+) to Stun and Ailment Threshold$/i,
    build: (m, src) => [
      mkMod('StunThreshold', 'BASE', Number(m[1]), src),
      mkMod('AilmentThreshold', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^(\d+)% increased Ice Crystal Life$/i,
    build: (m, src) => [mkMod('IceCrystalLife', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Recover (\d+)% of maximum Mana when a Charm is used$/i,
    build: (m, src) => [mkMod('ManaRecoveryOnCharmUse', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance when a Charm is used to use another Charm without consuming Charges$/i,
    build: (m, src) => [mkMod('CharmFreeUseChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain Physical Thorns damage equal to (\d+)% of (?:Item )?Armour on Equipped Body Armour$/i,
    build: (m, src) => ['ThornsPhysicalMin', 'ThornsPhysicalMax'].map(name => ({
      ...mkMod(name, 'BASE', 1, src),
      tags: [{ type: 'PercentStat', stat: 'BodyArmourArmour', percent: Number(m[1]) }],
    })),
  },
  {
    pattern: /^Gain no inherent bonus from (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [mkMod(({ strength: 'NoStrLifeBonus', dexterity: 'NoDexAccuracyBonus', intelligence: 'NoIntManaBonus' } as Record<string, string>)[m[1]!.toLowerCase()]!, 'FLAG', true, src)],
  },
  {
    pattern: TRIBUTE_THRESHOLD_PATTERN,
    build: (m, src, options) => {
      const clause = m[1]!.trim();
      if (TRIBUTE_THRESHOLD_PATTERN.test(clause)) return [];
      const tag = { type: 'StatThreshold' as const, stat: 'Tribute', threshold: Number(m[2]) };
      return parseModLine(clause, src, { ...options, game: 'poe2' })
        .map(mod => ({ ...mod, tags: [...(mod.tags ?? []), tag] }));
    },
  },
  {
    pattern: /^(\d+)% chance for Thorns to Retaliate against Non-Melee Hits$/i,
    build: (m, src) => [mkMod('ThornsNonMeleeRetaliationChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:Global )?Critical (?:Hit|Strike) Chance( for Spells)?$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', -Number(m[1]), src, m[2] ? ModFlag.Spell : 0)],
  },
  {
    pattern: /^Minions gain (\d+)% of their maximum Life as Extra maximum Energy Shield$/i,
    build: (m, src) => [mkMod('MinionEnergyShieldFromLife', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Thorns Critical Hit Chance$/i,
    build: (m, src) => [mkMod('ThornsBaseCritChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Aggravate Bleeding on targets you Hit with Attacks$/i,
    build: (m, src) => [mkMod('AggravateBleedChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% of (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage prevented Recouped as (Life|Mana|Energy Shield)$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}DamagePrevented${resourceModName(m[3]!)}Recoup`, 'BASE', Number(m[1]), src)],
  },

  {
    pattern: /^\+(\d+) to Tribute$/i,
    build: (m, src) => [mkMod('Tribute', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Tribute$/i,
    build: (m, src) => [
      mkMod('Tribute', 'INC', (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]), src),
    ],
  },
  {
    pattern: /^Minions lose (\d+)% Life per ([1-9]\d*) Tribute you have when following Commands$/i,
    build: (m, src) => [perTribute({ ...mkMod('LifeLossOnCommandPercent', 'BASE', Number(m[1]), src), target: 'minion' }, m[2]!)],
  },
  {
    pattern: /^Projectiles have (\d+)% chance for an additional Projectile when Forking per ([1-9]\d*) Tribute$/i,
    build: (m, src) => [perTribute(mkMod('ExtraForkProjectileChance', 'BASE', Number(m[1]), src, ModFlag.Projectile), m[2]!)],
  },
  {
    pattern: /^(\d+)% chance when you gain a Charge to gain an additional Charge per ([1-9]\d*) Tribute$/i,
    build: (m, src) => [perTribute(mkMod('AdditionalChargeOnGainChance', 'BASE', Number(m[1]), src), m[2]!)],
  },
  {
    pattern: /^Remnants you create have (\d+)% increased effect per ([1-9]\d*) Tribute$/i,
    build: (m, src) => [perTribute(mkMod('RemnantEffect', 'INC', Number(m[1]), src), m[2]!)],
  },
  {
    pattern: /^Your Heavy Stun buildup empties (\d+)% faster per ([1-9]\d*) Tribute$/i,
    build: (m, src) => [perTribute(mkMod('HeavyStunBuildupDecayRate', 'INC', Number(m[1]), src), m[2]!)],
  },
  {
    pattern: /^(.+) per ([1-9]\d*) Tribute$/i,
    build: (m, src) => parseModCompositional(m[1]!, src).map(mod => ({
      ...mod,
      tags: [...(mod.tags ?? []), { type: 'PerStat', stat: 'Tribute', div: Number(m[2]) }],
    })),
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?) Life per second per ([1-9]\d*) Life spent (?:recently|in the past \d+ seconds?)$/i,
    build: (m, src) => [
      {
        ...mkMod('LifeRegen', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'LifeSpentRecently', div: Number(m[2]) }],
      },
    ],
  },
  // Shared generic wording rules retained in PoE 2 table (precedence-preserving) for full PoE 1 / PoE 2 parser isolation
  {
    pattern: /^(\d+)% increased Damage if you(?:'ve| have) Consumed a Corpse Recently$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src),
      tags: [{ type: 'Condition' as const, var: 'ConsumedCorpseRecently' }] }],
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
    pattern: /^(\d+)% less maximum (Life|Mana)$/i,
    build: (m, src) => [mkMod(capFirst(m[2]!), 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less (Armour|Evasion Rating)$/i,
    build: (m, src) => [mkMod(resourceModName(m[2]!), 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% less Movement Speed$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'MORE', -Number(m[1]), src)],
  },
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
    pattern: /^Action Speed cannot be modified to below Base Value$/i,
    build: (_, src) => [mkMod('MinimumActionSpeed', 'MAX', 100, src)],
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
    pattern: /^(\d+)% reduced Area of Effect$/i,
    build: (m, src) => [mkMod('AreaOfEffect', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Accuracy Rating$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:all )?Attributes$/i,
    build: (m, src) => {
      const v = -Number(m[1]);
      return [mkMod('Str', 'INC', v, src), mkMod('Dex', 'INC', v, src), mkMod('Int', 'INC', v, src)];
    },
  },
  {
    pattern: /^(\d+)% reduced Flask Charges used$/i,
    build: (m, src) => [mkMod('FlaskChargesUsed', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Projectile Speed$/i,
    build: (m, src) => [mkMod('ProjectileSpeed', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [mkMod(attrCode(m[2]!), 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (?:all )?Attributes$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      return [mkMod('Str', 'INC', v, src), mkMod('Dex', 'INC', v, src), mkMod('Int', 'INC', v, src)];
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
      weaponFlags(m[3]!) | (/^Bows?$/i.test(m[3]!) ? ModFlag.Hit | (!m[2] ? ModFlag.Ailment : 0) : 0))],
  },
  {
    pattern: /^Attack Skills deal (\d+)% increased Damage(?: with Hits and Ailments)? while (Dual Wielding|holding a (?:(?:Tower|Crest|Round) )?Shield|wielding a Staff)$/i,
    build: (m, src) => {
      const cond = m[2]!.toLowerCase();
      const varName = cond.includes('dual') ? 'DualWielding' : cond.includes('shield') ? 'UsingShield' : 'UsingStaff';
      return [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: varName }] }];
    },
  },
  {
    pattern: /^(\d+)% increased Attack Speed while (Dual Wielding|holding a (?:(?:Tower|Crest|Round) )?Shield|wielding a Staff|Leeching)$/i,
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
    pattern: /^(\d+)% increased Attack and Cast Speed (?:while (Channelling|Dual Wielding|holding a (?:(?:Tower|Crest|Round) )?Shield|Leeching)|with (Chaos|Fire|Cold|Lightning|Physical|Elemental) Skills)$/i,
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
    pattern: /^(\d+)% increased (?:Attack |Global )?Physical(?: Attack)? Damage(?: while (holding a (?:(?:Tower|Crest|Round) )?Shield|Dual Wielding|wielding a Staff))?$/i,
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
    pattern: /^(\d+)% increased Damage while (wielding a (?:Wand|Staff|Bow|Sword|Axe|Claw|Dagger|Mace)|holding a (?:(?:Tower|Crest|Round) )?Shield|Dual Wielding|Leeching)$/i,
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
    pattern: /^(\d+)% increased Accuracy Rating with (Bows|Wands|Claws|Swords|Axes|Daggers|Staves|Maces or Sceptres|Two Handed Melee Weapons|One Handed Melee Weapons)$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', Number(m[1]), src, weaponFlags(m[2]!))],
  },
  {
    pattern: /^(\d+)% increased Accuracy Rating while (Dual Wielding|holding a (?:(?:Tower|Crest|Round) )?Shield|wielding a Staff)$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', Number(m[1]), src, ModFlag.Attack)],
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
    pattern: /^Minions have (\d+)% increased (Attack|Cast) Speed$/i,
    build: (m, src) => [
      mkMod('MinionSpeed', 'INC', Number(m[1]), src, m[2]!.toLowerCase() === 'attack' ? ModFlag.Attack : ModFlag.Spell),
    ],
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
    pattern: /^(\d+)% increased (Energy Shield|Armour|Evasion(?: Rating)?|Defences|Armour and Evasion|Armour and Energy Shield|Evasion and Energy Shield) from Equipped ((?:(?:Tower|Crest|Round) )?Shields?|Body Armour|Helmet|Boots|Gloves)$/i,
    build: (m, src) => {
      const slot = normalizeSlotName(m[3]!);
      const stat = m[2]!.replace(/\s+/g, '');
      return [mkMod(`${slot}${stat}Inc`, 'INC', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% increased (?:Mana )?Reservation Efficiency of (?:Skills|Mana|Aura Skills|Herald Skills|Curse Aura Skills|Skills that throw Mines)$/i,
    build: (m, src) => [mkMod(/Herald Skills/i.test(m[0]) ? 'HeraldReservationEfficiency' : /Curse Aura Skills/i.test(m[0]) ? 'CurseReservationEfficiency' : /Aura Skills/i.test(m[0]) ? 'AuraReservationEfficiency' : 'ReservationEfficiency', 'INC', Number(m[1]), src)],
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
    pattern: /^(\d+)% increased (Life|Mana) Recovery from Flasks$/i,
    build: (m, src) => [mkMod(`Flask${capFirst(m[2]!)}Recovery`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (?:Mana )?Cost Efficiency(?: of (Attacks|Spells|Skills|Curse Skills|Link Skills))?$/i,
    build: (m, src) => [mkMod('ManaCostEfficiency', 'INC', Number(m[1]), src,
      /^Attacks$/i.test(m[2] ?? '') ? ModFlag.Attack : /^Spells$/i.test(m[2] ?? '') ? ModFlag.Spell : 0)],
  },
  {
    pattern: /^(\d+)% of Damage taken Recouped as (Life|Mana|Energy Shield)$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}Recoup`, 'BASE', Number(m[1]), src)],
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
    pattern: /^Recover (-?\d+(?:\.\d+)?)% of (?:maximum )?(Life|Mana|Energy Shield) on Kill$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!)}OnKillPercent`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Movement Speed while (Dual Wielding|holding a (?:(?:Tower|Crest|Round) )?Shield|wielding a Staff)$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to (?:cause Bleeding|Bleed) on Hit$/i,
    build: (m, src) => [mkMod('BleedChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Poison on Hit with (Attacks|Spell Damage|Spells)$/i,
    build: (m, src) => [
      mkMod('PoisonChance', 'BASE', Number(m[1]), src, m[2]!.toLowerCase().startsWith('spell') ? ModFlag.Spell : ModFlag.Attack),
    ],
  },
  {
    pattern: /^Damage(?: with Weapons)? Penetrates (\d+)% (?:of Enemy )?(Elemental|Fire|Cold|Lightning|Chaos) Resistances?$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const el = capFirst(m[2]!);
      if (el === 'Elemental') {
        return [
          mkMod('FirePenetration', 'BASE', v, src),
          mkMod('ColdPenetration', 'BASE', v, src),
          mkMod('LightningPenetration', 'BASE', v, src),
        ];
      }
      return [mkMod(`${el}Penetration`, 'BASE', v, src)];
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
  {
    pattern: /^Grants (\d+) Passive Skill Points?$/i,
    build: (m, src) => [mkMod('ExtraPoints', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) metres to Melee Strike Range$/i,
    build: (m, src) => [mkMod('MeleeWeaponRange', 'BASE', Number(m[1]), src)],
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
    build: (m, src) => [mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell | ModFlag.Cast, KeywordFlag.Totem)],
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
    pattern: /^(\d+)% increased Warcry (Buff Effect|Duration|Speed)$/i,
    build: (m, src) => [mkMod(`Warcry${m[2]!.replace(/\s+/g, '')}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(Banner|Brand|Curse|Mark|Link|Guard|Retaliation) Skills have (\d+)% increased (Duration|Cast Speed|Speed|Cooldown Recovery Rate|Aura Effect|Buff Effect)$/i,
    build: (m, src) => [mkMod(`${capFirst(m[1]!)}${m[3]!.replace(/\s+/g, '')}`, 'INC', Number(m[2]), src)],
  },
  {
    pattern: /^(\d+)% increased Block Recovery$/i,
    build: (m, src) => [mkMod('BlockRecovery', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Stun Threshold$/i,
    build: (m, src) => [mkMod('StunThreshold', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+) Rage on Melee Hit$/i,
    build: (m, src) => [mkMod('RageOnMeleeHit', 'BASE', Number(m[1]), src),
      mkMod('Condition:CanGainRage', 'FLAG', true, src)],
  },
  {
    pattern: /^Inherent loss of Rage is (\d+)% (slower|faster)$/i,
    build: (m, src) => [mkMod('InherentRageLoss', 'INC', Number(m[1]) * (/slower/i.test(m[2]!) ? -1 : 1), src)],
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
    build: (m, src) => [{ ...mkMod('ActiveBallistaLimit', 'BASE', Number(m[1]), src),
      tags: [{ type: 'SkillType', skillType: 'TotemsAreBallistae' }] }],
  },
  {
    pattern: /^You can apply an additional Curse$/i,
    build: (_, src) => [
      mkMod('EnemyCurseLimit', 'BASE', 1, src),
      mkMod('WhispersOfDoom', 'FLAG', true, src),
    ],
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
    pattern: /^(\d+)% increased (Rarity|Quantity) of Items found$/i,
    build: (m, src) => [mkMod(`Loot${capFirst(m[2]!)}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to (?:Blind Enemies on Hit(?: with Attacks)?|Knock Enemies Back on hit|double Stun Duration)$/i,
    build: (m, src) => [mkMod('CombatUtilityChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+1 Ring Slot$/i,
    build: (_, src) => [mkMod('AdditionalRingSlot', 'FLAG', true, src)],
  },
  {
    pattern: /^You can equip up to (\d+) Prospero's Coins?$/i,
    build: (m, src) => [
      mkMod('EnableProsperosCoins', 'FLAG', true, src),
      mkMod('MaxProsperosCoins', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Maximum amount of Guard is based on maximum Energy Shield instead$/i,
    build: (_, src) => [mkMod('GuardMaximumBasedOnEnergyShield', 'FLAG', true, src)],
  },
  {
    pattern: /^Also grants (\d+) Guard$/i,
    build: (m, src) => [mkMod('GuardAbsorbRate', 'BASE', 100, src), mkMod('GuardAbsorbLimit', 'MAX', Number(m[1]), src)],
  },
  {
    pattern: /^Life Flasks applied to you grant Guard for (\d+) seconds equal to (\d+)% of the Life Recovery they apply$/i,
    build: (m, src) => [mkMod('GuardFromLifeFlaskRecovery', 'BASE', Number(m[2]), src)],
  },
  {
    pattern: /^Using a Mana Flask grants Guard equal to (\d+)% of Flask's recovery amount for (\d+) seconds$/i,
    build: (m, src) => [mkMod('GuardFromManaFlaskRecovery', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Flasks do not apply to you$/i,
    build: (_, src) => [mkMod('FlasksDoNotApplyToPlayer', 'FLAG', true, src)],
  },
  {
    pattern: /^Life Recovery from Flasks also applies to Energy Shield$/i,
    build: (_, src) => [mkMod('LifeFlaskRecoveryAppliesToEs', 'FLAG', true, src)],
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
    pattern: /^You have Consecrated Ground around you while stationary$/i,
    build: (_, src) => [
      mkMod('ConsecratedGroundWhileStationary', 'FLAG', true, src),
      { ...mkMod('Condition:OnConsecratedGround', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'Stationary' }] },
    ],
  },
  // Exhaustive static-data parity rules shared with PoE 2 (Blood Magic, Bramblejack Cannot Evade, Mana Cost, Frenzy MS, Minion Regen, Ailment Avoid, Unleash, Supreme Ostentation, Immortal Ambition, Minion Unholy Might, Doryani's Prototype, Avoid Projectiles, Cannot Block, Wither on Hit, Zealot's Oath, Endurance Charge on Hit)
  {
    pattern: /^Removes all mana$/i,
    build: (_, src) => [mkMod('BloodMagic', 'FLAG', true, src), mkMod('Mana', 'OVERRIDE', 0, src)],
  },
  {
    pattern: /^Cannot Evade enemy Attacks$/i,
    build: (_, src) => [mkMod('CannotEvade', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% reduced (?:Mana )?Cost(?: of (?:Skills|Attacks|Spells))?$/i,
    build: (m, src) => [mkMod('ManaCost', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (Area of Effect|Movement Speed|Armour|Evasion Rating|Energy Shield) per (Power|Frenzy|Endurance) Charge$/i,
    build: (m, src) => [mkMod(`${resourceModName(m[2]!).replace(/\s+/g, '')}Per${capFirst(m[3]!)}Charge`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions Regenerate (\d+(?:\.\d+)?)% of (?:maximum )?Life per second$/i,
    build: (m, src) => [mkMod('MinionLifeRegenPercent', 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion)],
  },
  {
    pattern: /^(\d+)% chance to Avoid (?:being Stunned|Elemental Ailments|being Poisoned|Bleeding|being Chilled|being Frozen|being Shocked|being Ignited)$/i,
    build: (m, src) => [mkMod('AvoidAilmentOrStun', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Skills Supported by Unleash have (\d+)% increased Seal gain frequency$/i,
    build: (m, src) => [mkMod('UnleashSealGainFrequency', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Gain no inherent bonuses from Attributes$/i,
    build: (_, src) => [mkMod('NoAttributeBonus', 'FLAG', true, src)],
  },
  {
    pattern: /^Life Leech effects Recover Energy Shield instead while on Full Life$/i,
    build: (_, src) => [mkMod('ImmortalAmbition', 'FLAG', true, src)],
  },
  {
    pattern: /^Minions have Unholy Might$/i,
    build: (_, src) => [mkMod('MinionUnholyMight', 'FLAG', true, src)],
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
    pattern: /^(\d+)% chance to avoid Projectiles$/i,
    build: (m, src) => [mkMod('AvoidProjectilesChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot Block Spell(?:s| Damage)$/i,
    build: (_, src) => [mkMod('CannotBlockSpells', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot Block$/i,
    build: (_, src) => [
      mkMod('CannotBlockAttacks', 'FLAG', true, src),
      mkMod('CannotBlockSpells', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^(\d+)% chance to inflict Withered for \d+ seconds? on Hit$/i,
    build: (_, src) => [mkMod('WitherOnHit', 'FLAG', true, src)],
  },
  {
    pattern: /^Life Regeneration is applied to Energy Shield instead$/i,
    build: (_, src) => [mkMod('ZealotsOath', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain (\d+) Endurance Charges? every second if you've been Hit Recently$/i,
    build: (_, src) => [mkMod('EnduranceChargeOnHit', 'FLAG', true, src)],
  },
  {
    pattern: /^100% Surpassing chance per enemy Power to gain Mountain's Teachings on Immobilising an enemy, up to a maximum of (\d+)$/i,
    build: (_m, src) => [mkMod('HasWayOfTheMountain', 'FLAG', true, src)],
  },
  {
    pattern: /^Ignore Attribute Requirements to equip Gloves$/i,
    build: (_m, src) => [mkMod('IgnoreGlovesAttributeRequirements', 'FLAG', true, src)],
  },
  { pattern: /^Your Minions are Gigantic$/i,
    build: (_m, src) => [{ ...mkMod('Gigantic', 'FLAG', true, src), target: 'minion' }] },
  { pattern: /^Effect and Duration of Flames of Chayula on you is doubled$/i,
    build: (_m, src) => [mkMod('BreachFlameEffectDoubled', 'FLAG', true, src)] },
  { pattern: /^All Flames of Chayula are (Red|Blue|Purple)$/i,
    build: (m, src) => [mkMod(`BreachFlameOnly${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}`, 'FLAG', true, src)] },
  { pattern: /^Remnants(?: you create)? have (\d+)% increased Effect$/i,
    build: (m, src) => [mkMod('RemnantEffect', 'INC', Number(m[1]), src)] },
  {
    pattern: /^Damage with Hits is Lucky against (Heavy Stunned Enemies|Enemies that are on Low Life)$/i,
    build: (m, src) => [{ ...mkMod('LuckyHitsChance', 'BASE', 100, src),
      tags: [{ type: 'Condition', var: /^Heavy/i.test(m[1]!) ? 'EnemyHeavyStunned' : 'EnemyLowLife' }] }],
  },
  {
    pattern: /^(\d+)% increased Attack Damage if you have Shapeshifted to an Animal form Recently$/i,
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Attack),
      tags: [{ type: 'Condition', var: 'ShapeshiftToAnimal' }] }],
  },
  // =========================================================================
  // 1. P0 PoE 2 Keystones (exact wording from poe2-tree-0_5.json)
  // =========================================================================

  // Chaos Inoculation (PoE 2 two-line wording)
  {
    pattern: /^Maximum Life is 1$/i,
    build: (_, src) => [mkMod('Life', 'OVERRIDE', 1, src)],
  },
  {
    pattern: /^Immune to Chaos Damage and Bleeding$/i,
    build: (_, src) => [
      mkMod('ChaosImmune', 'FLAG', true, src),
      mkMod('BleedImmune', 'FLAG', true, src),
    ],
  },

  // Blood Magic (PoE 2 wording)
  {
    pattern: /^You have no Mana$/i,
    build: (_, src) => [
      mkMod('Mana', 'OVERRIDE', 0, src),
      mkMod('BloodMagic', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Skill Mana Costs Converted to Life Costs$/i,
    build: (_, src) => [
      mkMod('CostLifeInsteadOfMana', 'FLAG', true, src),
      mkMod('ManaCostConvertToLife', 'BASE', 100, src),
      mkMod('SkillManaCostConvertToLifeCost', 'BASE', 100, src),
    ],
  },

  // Mind Over Matter (PoE 2 wording)
  {
    pattern: /^All Damage is taken from Mana before Life$/i,
    build: (_, src) => [mkMod('DamageTakenFromManaBeforeLife', 'BASE', 100, src)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of Elemental Damage( from Hits)? (?:is )?taken from Mana before Life$/i,
    build: (m, src) => [
      mkMod(
        m[2] ? 'ElementalHitDamageTakenFromManaBeforeLife' : 'ElementalDamageTakenFromManaBeforeLife',
        'BASE',
        Number(m[1]),
        src,
      ),
    ],
  },

  // Eldritch Battery (PoE 2: converts ES -> Mana)
  {
    pattern: /^Convert (\d+)% of maximum Energy Shield to maximum Mana$/i,
    build: (m, src) => [
      mkMod('Poe2EldritchBattery', 'FLAG', true, src),
      mkMod('EsConvertToMana', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Mana Costs are Doubled$/i,
    build: (_, src) => [mkMod('ManaCost', 'MORE', 100, src)],
  },

  // Resolute Technique (PoE 2 wording)
  {
    pattern: /^Never deal Critical Hits$/i,
    build: (_, src) => [mkMod('NeverCrit', 'FLAG', true, src)],
  },
  {
    pattern: /^Accuracy Rating is Doubled$/i,
    build: (_, src) => [mkMod('Accuracy', 'MORE', 100, src)],
  },

  // Pain Attunement (PoE 2 1.0 Low-Life hit trigger + legacy 0.4/0.5 Critical Damage Bonus wording)
  {
    pattern: /^Deal (\d+)% more Damage for 8 seconds when you are Hit by an Enemy when on Low Life$/i,
    build: (m, src) => [
      mkMod('PainAttunement', 'FLAG', true, src),
      {
        ...mkMod('Damage', 'MORE', Number(m[1]), src),
        tags: [
          { type: 'Condition', var: 'HitByEnemyOnLowLifeInPast8Seconds' },
        ],
      },
    ],
  },
  {
    pattern: /^(\d+)% more Critical Damage Bonus when on Low Life$/i,
    build: (m, src) => [
      mkMod('CritDamageBonusLowLifeMore', 'BASE', Number(m[1]), src),
      mkMod('PainAttunement', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^(\d+)% less Critical Damage Bonus when on Full Life$/i,
    build: (m, src) => [mkMod('CritDamageBonusFullLifeMore', 'BASE', -Number(m[1]), src)],
  },

  // Avatar of Fire (PoE 2: 75% of all Damage Converted to Fire Damage)
  {
    pattern: /^(\d+)% of Damage Converted to (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      const target = m[2]!;
      const mods: Mod[] = [];
      for (const el of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos']) {
        if (el !== target) {
          mods.push(mkMod(`${el}DamageConvertTo${target}`, 'BASE', v, src));
        }
      }
      return mods;
    },
  },

  // Spectral Ward (PoE 2 wording: "Item Evasion")
  {
    pattern: /^\+(\d+) to Maximum Energy Shield per (\d+) Item Evasion on Equipped Body Armour$/i,
    build: (m, src) => [mkMod('EsPerBodyEvasion', 'BASE', Number(m[1]) / Number(m[2]), src)],
  },

  // Zealot's Oath (PoE 2 ModCache.lua:7441: applies on FullLife)
  {
    pattern: /^Excess Life Recovery from Regeneration is applied to Energy Shield$/i,
    build: (_, src) => [
      { ...mkMod('ZealotsOath', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'FullLife' }] },
    ],
  },
  {
    pattern: /^Energy Shield does not Recharge$/i,
    build: (_, src) => [mkMod('NoEsRecharge', 'FLAG', true, src)],
  },

  // Giant's Blood
  {
    pattern: /^Ignore Strength Requirements of main hand Weapon$/i,
    build: (_, src) => [mkMod('IgnoreMainHandWeaponStrReq', 'FLAG', true, src)],
  },
  {
    pattern: /^You can wield Two-Handed Axes, Maces and Swords in one hand$/i,
    build: (_, src) => [mkMod('GiantsBlood', 'FLAG', true, src)],
  },
  {
    pattern: /^Triple Attribute requirements of Martial Weapons$/i,
    build: (_, src) => [mkMod('MartialWeaponAttrReq', 'MORE', 200, src)],
  },
  {
    pattern: /^Inherent Life granted by Strength is halved$/i,
    build: (_, src) => [mkMod('StrLifeHalved', 'FLAG', true, src)],
  },

  // Acrobatics
  {
    pattern: /^(?:Acrobatics|You can Evade all Hits)$/i,
    build: (_, src) => [mkMod('Acrobatics', 'FLAG', true, src)],
  },

  // Eternal Youth
  {
    pattern: /^(\d+)% increased Armour and Evasion Rating per Summoned Totem in your Presence$/i,
    build: (m, src) => ['Armour', 'Evasion'].map((name) => ({
      ...mkMod(name, 'INC', Number(m[1]), src),
      tags: [{ type: 'Multiplier' as const, var: 'ActiveTotem' }],
    })),
  },
  {
    pattern: /^Skeletal Minions you would create instead grant you Umbral Souls for each Minion you would have created$/i,
    build: (_, src) => [mkMod('UmbralWell', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Life Recharges instead of Energy Shield|Energy Shield Recharge instead applies to Life)$/i,
    build: (_, src) => [
      mkMod('EnergyShieldRechargeAppliesToLife', 'FLAG', true, src),
      mkMod('NoEnergyShieldRecharge', 'FLAG', true, src),
      // Preserve the existing Eternal Youth semantic alias for downstream consumers.
      mkMod('EternalYouth', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Life Recharges$/i,
    build: (_, src) => [mkMod('EnergyShieldRechargeAppliesToLife', 'FLAG', true, src)],
  },

  // Witchhunter Obsessive Rituals: 50% less Armour and Evasion Rating
  {
    pattern: /^(\d+)% (less|more) Armour and Evasion(?: Rating)?$/i,
    build: (m, src) => {
      const val = m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]);
      return [mkMod('Armour', 'MORE', val, src), mkMod('Evasion', 'MORE', val, src)];
    },
  },

  // Whispers of Doom
  {
    pattern: /^You can apply an additional Curse$/i,
    build: (_, src) => [
      mkMod('WhispersOfDoom', 'FLAG', true, src),
      mkMod('EnemyCurseLimit', 'BASE', 1, src),
    ],
  },
  {
    pattern: /^Double Activation Delay of Curses$/i,
    build: (_, src) => [mkMod('CurseActivationDelay', 'MORE', 100, src)],
  },

  {
    pattern: /^Attacks with this Weapon have Added (Physical|Fire|Cold|Lightning|Chaos) Damage equal to (\d+(?:\.\d+)?)% to (\d+(?:\.\d+)?)% of maximum Mana$/i,
    build: (m, src) => [
      mkMod(`Weapon${m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase()}MinFromMana`, 'BASE', Number(m[2]), src),
      mkMod(`Weapon${m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase()}MaxFromMana`, 'BASE', Number(m[3]), src),
    ],
  },
  // The granted Bloodbarrier skill takes both values from the equipped modifier.
  {
    pattern: /^Inflict Corrupted Blood for (\d+(?:\.\d+)?) seconds on Block, dealing (\d+(?:\.\d+)?)% of\s+your maximum Life as Physical damage per second$/i,
    build: (m, src) => [
      mkMod('BloodbarrierDuration', 'BASE', Number(m[1]), src),
      mkMod('BloodbarrierLifeDamagePct', 'BASE', Number(m[2]), src),
    ],
  },
  // Ancestral Bond
  {
    pattern: /^Your Totem Limit is doubled$/i,
    build: (_, src) => [
      mkMod('AncestralBond', 'FLAG', true, src),
      mkMod('ActiveTotemLimit', 'MORE', 100, src),
    ],
  },
  {
    pattern: /^No Charge requirement for placing Totems$/i,
    build: (_, src) => [mkMod('TotemNoChargeReq', 'FLAG', true, src)],
  },
  {
    pattern: /^Totems reserve (\d+) Spirit each$/i,
    build: (m, src) => [mkMod('TotemSpiritReservation', 'BASE', Number(m[1]), src)],
  },

  // Additional PoE 2 Keystones (Crimson Assault, Unwavering Stance, Glancing Blows, Oasis, Vaal Pact, etc.)
  {
    pattern: /^Bleeding you inflict is Aggravated$/i,
    build: (_, src) => [
      mkMod('CrimsonAssault', 'FLAG', true, src),
      mkMod('AggravatedBleed', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Base Bleeding Duration is (\d+(?:\.\d+)?) seconds?$/i,
    build: (m, src) => [mkMod('BleedBaseDuration', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot be Light Stunned$/i,
    build: (_, src) => [
      mkMod('UnwaveringStance', 'FLAG', true, src),
      mkMod('CannotBeLightStunned', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Cannot Dodge Roll or Sprint$/i,
    build: (_, src) => [
      mkMod('CannotDodgeRoll', 'FLAG', true, src),
      mkMod('Condition:CannotDodgeRoll', 'FLAG', true, src),
      mkMod('Condition:CannotSprint', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Chance to Evade is Unlucky$/i,
    build: (_, src) => [
      mkMod('GlancingBlows', 'FLAG', true, src),
      mkMod('EvadeChanceUnlucky', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Chance to Deflect is Lucky$/i,
    build: (_, src) => [mkMod('DeflectChanceLucky', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot use Charms$/i,
    build: (_, src) => [
      mkMod('Oasis', 'FLAG', true, src),
      mkMod('CannotUseCharms', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Recovery from Flasks$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('FlaskRecovery', type, value, src)];
    },
  },
  {
    pattern: /^Cannot Recover Life other than from Leech$/i,
    build: (_, src) => [
      mkMod('VaalPact', 'FLAG', true, src),
      mkMod('CannotRecoverLifeOtherThanLeech', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Life Leech effects are not removed when Unreserved Life is Filled$/i,
    build: (_, src) => [mkMod('Overleech', 'FLAG', true, src)],
  },
  {
    pattern: /^Leech Life (\d+)% (faster|slower|more quickly|less quickly)$/i,
    build: (m, src) => {
      const k = m[2]!.toLowerCase();
      const v = Number(m[1]);
      if (k === 'more quickly') return [mkMod('LifeLeechSpeed', 'MORE', v, src)];
      if (k === 'less quickly') return [mkMod('LifeLeechSpeed', 'MORE', -v, src)];
      return [mkMod('LifeLeechSpeed', 'INC', k === 'slower' ? -v : v, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Maximum Rage$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('MaximumRage', type, value, src)];
    },
  },
  {
    pattern: /^Regenerate (\d+) Rage per second per (\d+) Rage spent Recently$/i,
    build: (m, src) => [mkMod('RageRegenPerRageSpent', 'BASE', Number(m[1]) / Number(m[2]), src)],
  },
  {
    pattern: /^No Rage effect$/i,
    build: (_, src) => [
      mkMod('PrimalHunger', 'FLAG', true, src),
      mkMod('NoRageEffect', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Fire Spells Convert (\d+)% of Fire Damage to Chaos Damage$/i,
    build: (m, src) => [
      mkMod('BlackflameCovenant', 'FLAG', true, src),
      mkMod('FireDamageConvertToChaos', 'BASE', Number(m[1]), src, ModFlag.Spell, KeywordFlag.Fire),
    ],
  },
  {
    pattern: /^Chaos Damage from Fire Spells Contributes to Flammability and Ignite Magnitudes$/i,
    build: (_, src) => [mkMod('ChaosContributesToIgnite', 'FLAG', true, src)],
  },
  {
    pattern: /^Ignite inflicted with Fire Spells deals Chaos Damage instead of Fire Damage$/i,
    build: (_, src) => [mkMod('IgniteDealsChaosDamage', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain (Power|Frenzy|Endurance) Charges instead of (Power|Frenzy|Endurance) Charges$/i,
    build: (m, src) => [
      mkMod('Resonance', 'FLAG', true, src),
      mkMod(`Gain${m[1]}InsteadOf${m[2]}`, 'FLAG', true, src),
    ],
  },
  {
    pattern: /^You can have two Companions of different types$/i,
    build: (_, src) => [
      mkMod('TrustedKinship', 'FLAG', true, src),
      mkMod('MaxCompanions', 'OVERRIDE', 2, src),
    ],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Reservation Efficiency of Skills which create Undead Minions$/i,
    build: (m, src) => [{ ...mkMod('ReservationEfficiency', 'INC', signedVal(m[1]!, m[2]!).value, src),
      tags: [{ type: 'SkillType' as const, skillType: 'CreatesUndeadMinion' }] }],
  },
  {
    pattern: /^(\d+)% increased Spirit Reservation Efficiency of Buff Skills per (\d+) maximum Life$/i,
    build: (m, src) => [{ ...mkMod('SpiritReservationEfficiency', 'INC', Number(m[1]), src),
      tags: [{ type: 'SkillType' as const, skillType: 'Buff' }, { type: 'PerStat' as const, stat: 'Life', div: Number(m[2]) }] }],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Reservation of (Herald|Companion|Minion) Skills$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('SpiritReserved', type, value, src), tags: [{ type: 'SkillType' as const, skillType: m[3]! }] }];
    },
  },
  {
    pattern: /^Persistent Buffs have (\d+)% (increased|reduced|more|less) Reservation$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('SpiritReserved', type, value, src), tags: [
        { type: 'SkillType' as const, skillType: 'Persistent' }, { type: 'SkillType' as const, skillType: 'Buff' },
      ] }];
    },
  },
  {
    pattern: /^(Meta|Minion|Companion|non-Companion|Herald|Aura) Skills have (\d+)% (increased|reduced|more|less) Reservation Efficiency$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[2]!, m[3]!);
      return [mkMod(`${m[1]!.replace(/[^A-Za-z]/g, '')}ReservationEfficiency`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Reservation Efficiency of (Companion|non-Companion|Herald|Aura|Minion) Skills$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`${m[3]!.replace(/[^A-Za-z]/g, '')}ReservationEfficiency`, type, value, src)];
    },
  },
  {
    pattern: /^Non-Minion Skills have (\d+)% (increased|reduced|more|less) Reservation Efficiency$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('NonMinionReservationEfficiency', type, value, src)];
    },
  },
  {
    pattern: /^You can equip a non-Unique Sceptre while wielding a Talisman$/i,
    build: (_, src) => [mkMod('LordOfTheWilds', 'FLAG', true, src)],
  },
  {
    pattern: /^Dodge Roll cannot Avoid Damage$/i,
    build: (_, src) => [mkMod('Bulwark', 'FLAG', true, src)],
  },
  {
    pattern: /^Take (\d+)% (less|more) Damage from Hits while Dodge Rolling$/i,
    build: (m, src) => [
      mkMod('DamageTakenWhileDodgeRolling', 'MORE', m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]), src),
    ],
  },
  {
    pattern: /^Take (\d+)% (less|more) Damage over Time if you('ve| have| haven't| have not) started taking Damage over Time in the past second$/i,
    build: (m, src) => {
      const negated = /haven't|have not/i.test(m[3]!);
      return [
        mkMod('Heartstopper', 'FLAG', true, src),
        {
          ...mkMod('DotDamageTaken', 'MORE', m[2]!.toLowerCase() === 'less' ? -Number(m[1]) : Number(m[1]), src),
          tags: [{ type: 'Condition', var: 'StartedTakingDotInPastSecond', ...(negated ? { neg: true } : {}) }],
        },
      ];
    },
  },
  {
    pattern: /^If you would gain an? (?:Power |Frenzy |Endurance )?Charge, Allies in your Presence gain that Charge instead$/i,
    build: (_, src) => [mkMod('Conduit', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain Finality for (\d+(?:\.\d+)?) seconds? per Combo expended when using Skills$/i,
    build: (_, src) => [mkMod('CanGainFinality', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain (\d+) Guard for (\d+(?:\.\d+)?) seconds? per Combo expended when using Skills$/i,
    build: (_, src) => [mkMod('CanGainGuardOnCombo', 'FLAG', true, src)],
  },
  {
    pattern: /^All bonuses from Equipped Amulet apply to your Minions instead of you$/i,
    build: (_, src) => [mkMod('NecromanticTalisman', 'FLAG', true, src)],
  },
  {
    pattern: /^You cannot Recover Energy Shield from Regeneration$/i,
    build: (_, src) => [mkMod('NoEsRegen', 'FLAG', true, src)],
  },
  {
    pattern: /^You cannot Recover Energy Shield to above Armour$/i,
    build: (_, src) => [mkMod('EsRecoveryCappedByArmour', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% of Physical Damage prevented Recouped as Energy Shield per (?:enemy|monster) Power$/i,
    build: (m, src) => [
      mkMod('ScarredFaith', 'FLAG', true, src),
      mkMod('PhysPreventedRecoupAsEsPerPower', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Can Attack as though using a Quarterstaff while both of your hand slots are empty$/i,
    build: (_, src) => [mkMod('HollowPalmTechnique', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% more Attack Speed per (\d+) Item Evasion(?: Rating)? on Equipped Armour Items$/i,
    build: (m, src) => [
      mkMod('HollowPalmTechnique', 'FLAG', true, src),
      mkMod('HollowPalmAttackSpeedPerEvasion', 'BASE', Number(m[1]) / Number(m[2]), src, ModFlag.Attack),
    ],
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Critical Hit Chance per (\d+) Item Energy Shield on Equipped Armour Items$/i,
    build: (m, src) => [
      mkMod('HollowPalmCritPerEs', 'BASE', Number(m[1]) / Number(m[2]), src, ModFlag.Attack),
    ],
  },
  {
    pattern: /^(\d+)% more Skill Speed while Off Hand is empty and you have(?:\s+a\s+One-Handed\s+Martial\s+Weapon\s+equipped\s+in\s+your\s+Main\s+Hand)?$/i,
    build: (m, src) => [
      mkMod('DanceWithDeath', 'FLAG', true, src),
      mkMod('DanceWithDeathSkillSpeedMore', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Invoked Spells consume (\d+)% less Energy$/i,
    build: (m, src) => [mkMod('InvokedSpellEnergyCost', 'MORE', -Number(m[1]), src)],
  },

  // =========================================================================
  // 2. P0 PoE 2 Crit, Speed & Ascendancy Core Wording
  // =========================================================================

  // Invoker "Lead me through Grace..." & Titan "Hulking Form"
  {
    pattern: /^\+(\d+) to Spirit for every (\d+) Item Energy Shield on Equipped Body Armour$/i,
    build: (m, src) => [mkMod('SpiritPerBodyEs', 'BASE', Number(m[1]) / Number(m[2]), src)],
  },
  {
    pattern: /^\+(\d+) to Spirit for every (\d+) Evasion Rating on Equipped Body Armour$/i,
    build: (m, src) => [mkMod('SpiritPerBodyEvasion', 'BASE', Number(m[1]) / Number(m[2]), src)],
  },
  {
    pattern: /^(\d+)% increased effect of Small Passive Skills$/i,
    build: (m, src) => [mkMod('SmallPassiveEffect', 'INC', Number(m[1]), src)],
  },

  // Crit Damage Bonus (Spell, Attack, Weapon, Conditional, Global)
  {
    pattern: /^(\d+)% (increased|reduced) Critical Spell Damage Bonus$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritDamageBonusInc', type, value, src, ModFlag.Spell)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical (?:Attack Damage Bonus|Damage Bonus for Attack Damage)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritDamageBonusInc', type, value, src, ModFlag.Attack)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical Damage Bonus with (Two Handed Weapons|One Handed Weapons|Quarterstaves|Spears|Crossbows|Bows|Maces|Flails|Staves|Wands|Swords|Axes|Daggers|Claws|Traps|Melee Weapons|Attack Skills|Spell Skills)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritDamageBonusInc', type, value, src, weaponToFlag(m[3]!), elementKeywordFlag(m[3]!))];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical Damage Bonus$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritDamageBonusInc', type, value, src)];
    },
  },
  // Grinning Immolation (Tree:34419): "50% more Critical Damage Bonus"
  {
    pattern: /^(\d+)% (more|less) Critical Damage Bonus$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritMultiplier', type, value, src)];
    },
  },
  // Gore Spike (Tree:52703): "1% increased Critical Damage Bonus per 50 current Life" / "per 40 Life"
  {
    pattern: /^(\d+)% increased Critical Damage Bonus per (\d+) (?:current |maximum )?Life$/i,
    build: (m, src) => [
      {
        ...mkMod('CritDamageBonusInc', 'INC', Number(m[1]), src),
        tags: [{ type: 'PerStat', stat: 'Life', div: Number(m[2]) }],
      },
    ],
  },
  // Preemptive Strike (Tree:21380): "100% increased Critical Damage Bonus against Enemies that are on Full Life"
  {
    pattern: /^(\d+)% (increased|reduced) Critical Damage Bonus against Enemies that are on Full Life$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('CritMultiplier', type, value, src),
          tags: [{ type: 'Condition', var: 'EnemyFullLife' }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical Damage Bonus if you(?:'ve| have) (consumed|gained) a (Power|Frenzy|Endurance) Charge Recently$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const verb = m[3]!.toLowerCase() === 'consumed' ? 'Consumed' : 'Gained';
      const charge = m[4]!.charAt(0).toUpperCase() + m[4]!.slice(1).toLowerCase();
      return [
        {
          name: 'CritDamageBonusInc',
          type,
          value,
          flags: 0,
          keywordFlags: 0,
          source: src,
          tags: [{ type: 'Condition', var: `${verb}${charge}ChargeRecently` }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Critical Damage Bonus (?:if|while|when|against) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (
        tags.length > 0 &&
        /^\d+% (?:increased|reduced|more|less) Critical Damage Bonus$/i.test(baseLine)
      ) {
        const statName = type === 'MORE' ? 'CritMultiplier' : 'CritDamageBonusInc';
        return [{ ...mkMod(statName, type, value, src), tags }];
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      return [];
    },
  },

  // Crit Chance (Attacks, Spells, Struck Through, Sunder the Flesh, Throatseeker, Weapon, Conditional)
  {
    pattern: /^(\d+)% (increased|reduced) Melee Critical Hit Chance$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritChance', type, value, src, ModFlag.Attack | ModFlag.Melee)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical Hit Chance for Attacks$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritChance', type, value, src, ModFlag.Attack)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical Hit Chance for Spells$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritChance', type, value, src, ModFlag.Spell)];
    },
  },
  {
    pattern: /^Attacks have \+(\d+(?:\.\d+)?)% to Critical Hit Chance$/i,
    build: (m, src) => [mkMod('CritChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^Base Critical Hit Chance for Spells is (\d+(?:\.\d+)?)%$/i,
    build: (m, src) => [mkMod('SpellBaseCritOverride', 'BASE', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^(\d+)% reduced Critical Hit Chance$/i,
    build: (m, src) => [mkMod('CritChance', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Critical Hit Chance with (Two Handed Weapons|One Handed Weapons|Quarterstaves|Spears|Crossbows|Bows|Maces|Flails|Staves|Wands|Swords|Axes|Daggers|Claws|Traps)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CritChance', type, value, src, weaponToFlag(m[3]!), elementKeywordFlag(m[3]!))];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Critical (?:Hit|Strike) Chance (?:against|while|when|if) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (
        tags.length > 0 &&
        /^\d+% (?:increased|reduced|more|less) Critical (?:Hit|Strike) Chance$/i.test(baseLine)
      ) {
        return [{ ...mkMod('CritChance', type, value, src), tags }];
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      return [];
    },
  },
  {
    pattern: /^Projectiles have (\d+)% increased Critical Hit Chance(?: .+)?$/i,
    build: (m, src) => {
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^Projectiles have \d+% increased Critical Hit Chance$/i.test(baseLine)) {
        return [{ ...mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Projectile), tags }];
      }
      if (/^Projectiles have \d+% increased Critical Hit Chance$/i.test(m[0]!)) {
        return [mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Projectile)];
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      return [];
    },
  },
  // Sniper (Tree:11526, PoB 2 ModParser.lua:4995): Arrows gain Crit Chance over distance (0 at <=3.5m -> 100% at >=7m)
  // Handles both full single-line PoB phrasing and the split line 2 in poe2-tree-0_5.json.
  {
    pattern: /^(?:Arrows gain Critical Hit Chance as they travel farther,\s*up to\s+)?(\d+)% increased Critical Hit Chance after 7 metres$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Bow),
        tags: [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }],
      },
    ],
  },
  {
    pattern: /^Hits against you have (\d+)% (reduced|increased|more|less) Critical Damage Bonus(?: (?:while|if|when) .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const fullLine = m[0]!;
      if (/^Hits against you have \d+% (?:reduced|increased|more|less) Critical Damage Bonus$/i.test(fullLine)) {
        return [mkMod('CritExtraDamageTaken', type, value, src)];
      }
      const { baseLine, tags } = parsePoe2ConditionalSuffix(fullLine);
      if (
        tags.length > 0 &&
        /^Hits against you have \d+% (?:reduced|increased|more|less) Critical Damage Bonus$/i.test(baseLine)
      ) {
        return [{ ...mkMod('CritExtraDamageTaken', type, value, src), tags }];
      }
      return [];
    },
  },

  // Skill Speed & Attack/Cast Speed variants
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Skill Speed$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        mkMod('Speed', type, value, src, ModFlag.Attack),
        mkMod('Speed', type, value, src, ModFlag.Spell),
        mkMod('WarcrySpeed', type, value, src, 0, KeywordFlag.Warcry),
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Skill Speed with Channelling Skills$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const tags: ModTag[] = [{ type: 'Condition', var: 'Channelling' }];
      return [
        { ...mkMod('Speed', type, value, src, ModFlag.Attack), tags },
        { ...mkMod('Speed', type, value, src, ModFlag.Spell), tags },
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Skill Speed (?:while|when|with|if) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced|more|less) Skill Speed$/i.test(baseLine)) {
        return [
          { ...mkMod('Speed', type, value, src, ModFlag.Attack), tags },
          { ...mkMod('Speed', type, value, src, ModFlag.Spell), tags },
        ];
      }
      return [];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Unarmed Attack Speed$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('Speed', type, value, src, ModFlag.Attack),
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        },
      ];
    },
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
    pattern: /^(\d+)% (increased|reduced|more|less) Melee Attack Speed$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Speed', type, value, src, ModFlag.Attack | ModFlag.Melee)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Attack Speed (?:while|when|if|against) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced|more|less) Attack Speed$/i.test(baseLine)) {
        return [{ ...mkMod('Speed', type, value, src, ModFlag.Attack), tags }];
      }
      return [];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Cast Speed (?:while|when|if|against) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced|more|less) Cast Speed$/i.test(baseLine)) {
        return [{ ...mkMod('Speed', type, value, src, ModFlag.Spell), tags }];
      }
      return [];
    },
  },
  {
    pattern: /^(\d+)% increased Attack and Cast Speed with (Fire|Cold|Lightning|Chaos|Physical|Elemental) Skills$/i,
    build: (m, src) => {
      const kw = elementToKeyword(m[2]);
      return [
        mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack, kw),
        mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell, kw),
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Attack and Cast Speed (?:while|when|if|against) .+$/i,
    build: (m, src) => {
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (
        tags.length > 0 &&
        /^\d+% (?:increased|reduced|more|less) Attack and Cast Speed$/i.test(baseLine)
      ) {
        return [
          { ...mkMod('Speed', type, value, src, ModFlag.Attack), tags },
          { ...mkMod('Speed', type, value, src, ModFlag.Spell), tags },
        ];
      }
      return [];
    },
  },
  {
    pattern: /^(\d+)% increased Crossbow Reload Speed$/i,
    build: (m, src) => [mkMod('ReloadSpeed', 'INC', Number(m[1]), src, ModFlag.Crossbow)],
  },
  {
    pattern: /^(\d+)% increased Warcry Speed$/i,
    build: (m, src) => [mkMod('WarcrySpeed', 'INC', Number(m[1]), src, 0, KeywordFlag.Warcry)],
  },
  {
    pattern: /^Mark Skills have (\d+)% increased Use Speed$/i,
    build: (m, src) => [mkMod('MarkUseSpeed', 'INC', Number(m[1]), src)],
  },

  // =========================================================================
  // 3. P0 PoE 2 Attributes, Defences, Spirit, Recovery & Equipment Scaling
  // =========================================================================

  // % Increased / Reduced Attributes
  {
    pattern: /^(\d+)% (increased|reduced) Strength$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Str', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Dexterity$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Dex', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Intelligence$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Int', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:all )?Attributes$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        mkMod('Str', type, value, src),
        mkMod('Dex', type, value, src),
        mkMod('Int', type, value, src),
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

  // Equipment-slot Defence Scaling
  {
    pattern: /^(\d+)% increased (Armour|Evasion Rating|Energy Shield) from Equipped (Body Armour|(?:(?:Tower|Crest|Round) )?Shields?|Helmet|Focus|Boots|Gloves)$/i,
    build: (m, src) => {
      const stat =
        m[2]!.toLowerCase() === 'armour'
          ? 'Armour'
          : m[2]!.toLowerCase().startsWith('evasion')
            ? 'Evasion'
            : 'EnergyShield';
      return [mkMod(`${stat}From${normalizeSlotName(m[3]!)}`, 'INC', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% increased Armour, Evasion(?: Rating)? and Energy Shield from Equipped (Body Armour|(?:(?:Tower|Crest|Round) )?Shields?|Helmet|Focus|Boots|Gloves)$/i,
    build: (m, src) => {
      const slot = normalizeSlotName(m[2]!);
      const v = Number(m[1]);
      return [
        mkMod(`ArmourFrom${slot}`, 'INC', v, src),
        mkMod(`EvasionFrom${slot}`, 'INC', v, src),
        mkMod(`EnergyShieldFrom${slot}`, 'INC', v, src),
      ];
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
    pattern: /^(\d+)% (increased|reduced) bonuses? gained from Equipped Amulet$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('AmuletEffect', type, value, src)];
    },
  },

  // Block, Deflection, Armour-to-Elemental
  {
    pattern: /^You take (\d+)% of damage from Blocked Hits$/i,
    build: (m, src) => [mkMod('BlockEffect', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Block [Cc]hance$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('BlockChance', type, value, src)];
    },
  },
  {
    pattern: /^\+(\d+)% to maximum Block [Cc]hance$/i,
    build: (m, src) => [mkMod('BlockChanceMax', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain Deflection Rating equal to (\d+)% of Evasion Rating$/i,
    build: (m, src) => [mkMod('DeflectionPerEvasionPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Deflection Rating$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('DeflectionRating', type, value, src)];
    },
  },
  {
    pattern: /^(\+?(\d+)% of Armour also applies to (Elemental|Fire|Cold|Lightning) Damage)(?: while .+)?$/i,
    build: (m, src) => {
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (baseLine !== m[1]) return [];
      const type = capFirst(m[3]!);
      const name = type === 'Elemental' ? 'ArmourAppliesToElementalPct' : `ArmourAppliesTo${type}DamageTaken`;
      return [{ ...mkMod(name, 'BASE', Number(m[2]), src), ...(tags.length ? { tags } : {}) }];
    },
  },

  // ES Recharge, Life/Mana Regen & Recovery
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
    pattern: /^(\d+(?:\.\d+)?) Life Regeneration per second$/i,
    build: (m, src) => [mkMod('LifeRegen', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?)% of maximum Life per second$/i,
    build: (m, src) => [mkMod('LifeRegenPercent', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?)% of (?:maximum )?Life per second (?:while|if) .+$/i,
    build: (m, src) => {
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^Regenerate \d+(?:\.\d+)?% of (?:maximum )?Life per second$/i.test(baseLine)) {
        return [{ ...mkMod('LifeRegenPercent', 'BASE', Number(m[1]), src), tags }];
      }
      return [];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Life Regeneration [Rr]ate$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('LifeRegen', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Life Regeneration [Rr]ate (?:while|if) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced) Life Regeneration [Rr]ate$/i.test(baseLine)) {
        return [{ ...mkMod('LifeRegen', type, value, src), tags }];
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      return [];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Mana Regeneration [Rr]ate (?:while|if) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
      if (tags.length > 0 && /^\d+% (?:increased|reduced) Mana Regeneration [Rr]ate$/i.test(baseLine)) {
        return [{ ...mkMod('ManaRegen', type, value, src), tags }];
      }
      const comp = parseModCompositional(m[0]!, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      return [];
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

  // Reduced Defences, Mana, Movement Speed, Conditional Defences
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
    pattern: /^(\d+)% reduced maximum (Life|Mana|Energy Shield)$/i,
    build: (m, src) => {
      const stat = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : m[2]!;
      return [mkMod(stat, 'INC', -Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% less (?:maximum )?Energy Shield$/i,
    build: (m, src) => [mkMod('EnergyShield', 'MORE', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced Movement Speed$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'INC', -Number(m[1]), src)],
  },

  // Spirit, Aura Magnitude, Curse Magnitude, Item Rarity
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Spirit$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Spirit', type, value, src)];
    },
  },
  {
    pattern: /^Aura Skills have (\d+)% increased Magnitudes?$/i,
    build: (m, src) => [
      mkMod('AuraEffect', 'INC', Number(m[1]), src),
      mkMod('AuraMagnitude', 'INC', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Banner Skills have (\d+)% increased Aura Magnitudes?$/i,
    build: (m, src) => [mkMod('BannerAuraEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Curse Magnitudes?$/i,
    build: (m, src) => [mkMod('CurseEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Rarity of Items found$/i,
    build: (m, src) => [mkMod('ItemRarity', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Light Radius$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('LightRadius', type, value, src)];
    },
  },
  {
    pattern: /^Grants (\d+) Passive Skill Points?$/i,
    build: (m, src) => [mkMod('ExtraPassivePoints', 'BASE', Number(m[1]), src)],
  },

  // =========================================================================
  // 4. P1 PoE 2 Combat, Weapons, AoE, Ailments, Stun/Threshold & Conditionals
  // =========================================================================

  // Area Damage & Area of Effect
  {
    pattern: /^(\d+)% (increased|more|less) Attack Area Damage$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Damage', type, value, src, ModFlag.Attack | ModFlag.Area)];
    },
  },
  {
    pattern: /^(\d+)% (increased|more|less) Spell Area Damage$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Damage', type, value, src, ModFlag.Spell | ModFlag.Area)];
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
    pattern: /^(Spell|Banner|Warcry|Detonator) Skills? have (\d+)% increased Area of Effect$/i,
    build: (m, src) => {
      const flags = m[1]!.toLowerCase() === 'spell' ? ModFlag.Spell : 0;
      const kw = m[1]!.toLowerCase() === 'warcry' ? KeywordFlag.Warcry : 0;
      return [mkMod('AreaOfEffect', 'INC', Number(m[2]), src, flags, kw)];
    },
  },
  {
    pattern: /^(\d+)% increased Area of Effect (?:of Curses|of Ancestrally Boosted Attacks|if .+)$/i,
    build: (m, src) => [mkMod('AreaOfEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Presence Area of Effect$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('PresenceAreaOfEffect', type, value, src)];
    },
  },

  // Weapon-Specific Damage & Attack Speed
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (?:Damage with Unarmed Attacks|Unarmed (?:Attack )?Damage)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('Damage', type, value, src, ModFlag.Attack),
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Damage with (Two Handed Weapons|One Handed Weapons|Quarterstaves|Spears|Crossbows|Bows|Maces|Flails|Staves|Wands|Swords|Axes|Daggers|Claws|Traps|Plant Skills|Warcries)$/i,
    build: (m, src) => {
      const target = m[2]!.toLowerCase();
      if (target === 'warcries') {
        return [mkMod('Damage', 'INC', Number(m[1]), src, 0, KeywordFlag.Warcry)];
      }
      if (target === 'plant skills') {
        return [
          {
            ...mkMod('Damage', 'INC', Number(m[1]), src),
            tags: [{ type: 'SkillType', skillType: 'Plant' }],
          },
        ];
      }
      return [mkMod('Damage', 'INC', Number(m[1]), src, weaponToFlag(m[2]!), elementKeywordFlag(m[2]!))];
    },
  },
  {
    pattern: /^(\d+)% increased Elemental Damage with Attacks$/i,
    build: (m, src) => [mkMod('ElementalDamage', 'INC', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% increased Attack (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => [mkMod(`${m[2]}Damage`, 'INC', Number(m[1]), src, ModFlag.Attack)],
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
    pattern: /^(\d+) to (\d+) Physical Thorns damage$/i,
    build: (m, src) => [
      mkMod('ThornsPhysicalMin', 'BASE', Number(m[1]), src),
      mkMod('ThornsPhysicalMax', 'BASE', Number(m[2]), src),
    ],
  },
  {
    pattern: /^Thorns Damage has (\d+)% chance to ignore Enemy Armour$/i,
    build: (m, src) => [mkMod('ThornsIgnoreArmourChance', 'BASE', Number(m[1]), src)],
  },

  // Ailment Magnitude, Speed, Chance & Duration
  {
    pattern: /^Targets Cursed by you have at least (\d+)% of Life Reserved$/i,
    build: (m, src) => [{ ...mkMod('EnemyLifeReservationPercent', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'Cursed' }] }],
  },
  {
    pattern: /^Enemies in your Presence have at least (\d+)% of Life Reserved$/i,
    build: (m, src) => [{ ...mkMod('EnemyLifeReservationPercent', 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'EnemyInPresence' }] }],
  },
  {
    pattern: /^Bleeding you inflict on Cursed targets is Aggravated$/i,
    build: (_, src) => [{ ...mkMod('AggravatedBleed', 'FLAG', true, src),
      tags: [{ type: 'Condition', var: 'EnemyCursed' }] }],
  },
  // Modern Magnitude stacks additively with other magnitude bonuses. Legacy Effect scales separately.
  {
    pattern: /^(\d+)% (increased|reduced) (Magnitude|Effect) of Poison(?: you inflict)? (?:on targets|against Enemies) that are not Poisoned$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [{ ...mkMod('Ailment' + capFirst(m[3]!), type, value, src, 0, KeywordFlag.Poison), tags: [firstPoison] }];
    },
  },
  {
    pattern: /^(\d+)% (?:(increased|reduced) )?chance to Poison on Hit (?:on targets|against Enemies) that are not Poisoned$/i,
    build: (m, src) => {
      const { type, value } = m[2] ? signedVal(m[1]!, m[2]) : { type: 'BASE' as const, value: Number(m[1]) };
      return [{ ...mkMod('PoisonChance', type, value, src), tags: [firstPoison] }];
    },
  },
  {
    pattern: /^Critical Hits Poison the enemy$/i,
    build: (_, src) => [
      mkMod('CritPoisonChance', 'BASE', 100, src),
      {
        name: 'PoisonChance',
        type: 'OVERRIDE',
        value: 100,
        flags: 0,
        keywordFlags: 0,
        source: src,
        tags: [{ type: 'Condition', var: 'CriticalStrike' }],
      },
    ],
  },
  // Tacati's Ire: "Poisons you inflict deal Damage 2% faster per Rage"
  {
    pattern: /^Poisons(?: you inflict)? deal [Dd]amage (\d+)% faster per Rage$/i,
    build: (m, src) => [
      {
        ...mkMod('PoisonFaster', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'Rage' }],
      },
    ],
  },
  {
    pattern: /^Poisons(?: you inflict)? deal [Dd]amage (\d+)% faster$/i,
    build: (m, src) => [mkMod('PoisonFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(?:Damaging )?Ailments(?: you inflict)? deal [Dd]amage (\d+)% faster$/i,
    build: (m, src) => [mkMod('AilmentFaster', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Ignites you inflict deal Damage (\d+)% faster$/i,
    build: (m, src) => [mkMod('IgniteFaster', 'INC', Number(m[1]), src)],
  },
  // Plaguefinger: "All Damage from Hits Contributes to Poison Magnitude"
  {
    pattern: /^All Damage from Hits Contributes to Poison Magnitude$/i,
    build: (_, src) => [mkMod('AllDamageCanPoison', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Magnitude of (Damaging Ailments|Non-Damaging Ailments|Ailments|Ignite|Bleeding|Poison|Shock|Chill|Jagged Ground)(?: you (?:inflict|create))?(?: (?:against|with|while|if|when) .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const kind = m[3]!.toLowerCase();
      const { baseLine, tags: rawTags } = parseConditionalSuffix(m[0]!);
      if (rawTags.length === 0 && /\b(?:against|while|if|when)\b/i.test(baseLine)) {
        return [];
      }
      // skillActorRuntime.ts evaluates damaging-ailment magInc outside CriticalStrike context;
      // keep CriticalStrike gating on non-damaging ailments while preserving non-crit-tagged conditionals (Marked/Cursed/Slowed).
      const isDamagingAilment =
        kind === 'damaging ailments' ||
        kind === 'ignite' ||
        kind === 'bleeding' ||
        kind === 'poison';
      const tags = isDamagingAilment
        ? rawTags.filter((t) => !(t.type === 'Condition' && t.var === 'CriticalStrike'))
        : rawTags;
      const withTags = (mod: Mod): Mod => (tags.length > 0 ? { ...mod, tags } : mod);
      if (kind === 'non-damaging ailments') {
        // PoB 2 ModParser.lua:818-820: expands to EnemyShockMagnitude, EnemyChillMagnitude, EnemyFreezeBuildup
        // Emit WebPoB canonical shock/chill/freeze stats alongside NonDamagingAilmentMagnitude for compatibility.
        return [
          withTags(mkMod('ShockMagnitude', type, value, src)),
          withTags(mkMod('ChillMagnitude', type, value, src)),
          withTags(mkMod('FreezeBuildup', type, value, src)),
          withTags(mkMod('NonDamagingAilmentMagnitude', type, value, src)),
        ];
      }
      const stat =
        kind === 'ignite'
          ? 'IgniteMagnitude'
          : kind === 'bleeding'
            ? 'BleedingMagnitude'
            : kind === 'poison'
              ? 'PoisonMagnitude'
              : kind === 'shock'
                ? 'ShockMagnitude'
                : kind === 'chill'
                  ? 'ChillMagnitude'
                  : kind === 'jagged ground'
                    ? 'JaggedGroundMagnitude'
                    : kind === 'damaging ailments'
                      ? 'DamagingAilmentMagnitude'
                      : 'AilmentMagnitude';
      return [withTags(mkMod(stat, type, value, src))];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (?:(Ignite|Flammability|Poison|Shock|Bleeding|Withered) Magnitude|Effect of (Withered))$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const target = (m[3] ?? m[4] ?? '').toLowerCase();
      if (target === 'withered') {
        // PoE 2 Withered Magnitude / 0_2 Effect of Withered scales Withered ChaosDamageTaken per stack
        return [
          mkMod('WitherEffect', type, value, src),
          mkMod('WitheredMagnitude', type, value, src),
        ];
      }
      const canonical = target.charAt(0).toUpperCase() + target.slice(1);
      // PoB 2 ModParser: Flammability scales the chance to Ignite, separately
      // from the magnitude of an Ignite that has already been inflicted.
      if (target === 'flammability') return [mkMod('IgniteChance', type, value, src)];
      return [mkMod(`${canonical}Magnitude`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% increased chance to (?:inflict Ailments|Shock|Ignite|Freeze|Electrocute)(?: (?:with|against) .+)?$/i,
    build: (m, src) => {
      const raw = m[0]!.toLowerCase();
      const stat = raw.includes('shock')
        ? 'ShockChance'
        : raw.includes('ignite')
          ? 'IgniteChance'
          : raw.includes('freeze')
            ? 'FreezeChance'
            : raw.includes('electrocute')
              ? 'ElectrocuteChance'
              : 'AilmentChance';
      return [mkMod(stat, 'INC', Number(m[1]), src)];
    },
  },
  {
    pattern: /^Attacks with One-Handed Weapons have (\d+)% increased Chance to inflict Ailments$/i,
    build: (m, src) => [mkMod('AilmentChance', 'INC', Number(m[1]), src, ModFlag.Weapon1H)],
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
    pattern: /^(\d+)% chance for Attack Hits to apply Incision$/i,
    build: (m, src) => [mkMod('IncisionChance', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  // PoE 2 Ailment/Poison/Ignite/Bleed/Elemental Ailment Duration (with optional conditional suffixes:
  // Toxic Sludge "against Slowed Enemies", Decrepifying Curse "against Cursed Enemies", Time-Lost Damaging Ailments)
  {
    pattern: /^(\d+)% (increased|reduced) [Dd]uration of (Damaging Ailments|Elemental Ailments|Ailments|Poisons?|Ignites?|Bleedings?|Shocks?|Chills?)(?: you inflict| on Enemies)?(?: (?:against|while|if|when|with) .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const kind = m[3]!.toLowerCase();
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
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

  // Buildup, Stun/Ailment Threshold, Armour Break, Duration, Projectile Speed
  {
    pattern: /^You can Break Enemy Armour to below 0$/i,
    build: (_, src) => [mkMod('CanArmourBreakBelowZero', 'FLAG', true, src)],
  },
  {
    pattern: /^Break Armour equal to (\d+)% of Hit Damage dealt$/i,
    build: (_, src) => [mkMod('CanArmourBreak', 'FLAG', true, src)],
  },
  {
    pattern: /^Projectiles Pierce enemies with Fully Broken Armour$/i,
    build: (_, src) => [{ ...mkMod('PierceCount', 'BASE', 1, src),
      tags: [{ type: 'Condition', var: 'EnemyArmourBroken' }] }],
  },
  {
    pattern: /^(?:Causes )?(\d+)% increased (?:Projectile )?(Stun|Freeze|Pin|Electrocute|Immobilisation) [Bb]uildup(?: with .+)?$/i,
    build: (m, src) => [mkMod(`${m[2]}Buildup`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Ballista Immobilisation buildup$/i,
    build: (m, src) => [mkMod('BallistaImmobilisationBuildup', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to Stun Threshold$/i,
    build: (m, src) => [mkMod('StunThreshold', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Stun|Elemental Ailment|Ailment|Freeze|Ailment and Stun|Stun and Ailment|Culling Strike) Threshold(?: (?:while|if|during|against) .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const stats = thresholdStatNames(m[3]!);
      if (stats.length === 0) return [];
      const fullLine = m[0]!;
      const plainRe = /^\d+% (?:increased|reduced) (?:Stun|Elemental Ailment|Ailment|Freeze|Ailment and Stun|Stun and Ailment|Culling Strike) Threshold$/i;
      if (plainRe.test(fullLine)) {
        return stats.map((stat) => mkMod(stat, type, value, src));
      }
      const { baseLine, tags } = parsePoe2ConditionalSuffix(fullLine);
      if (tags.length > 0 && plainRe.test(baseLine)) {
        return stats.map((stat) => ({ ...mkMod(stat, type, value, src), tags }));
      }
      const comp = parseModCompositional(fullLine, src);
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      return [];
    },
  },
  {
    pattern: /^Gain additional (Stun|Ailment|Freeze|Elemental Ailment) Threshold equal to (\d+)% of maximum Energy Shield$/i,
    build: (m, src) => [{ ...mkMod(`${capFirst(m[1]!.replace(/^Elemental /i, ''))}Threshold`, 'BASE', 1, src),
      tags: [{ type: 'PercentStat', stat: 'EnergyShield', percent: Number(m[2]) }] }],
  },
  {
    pattern: /^Gain (\d+)% of maximum Energy Shield as additional (Stun|Ailment|Freeze) Threshold$/i,
    build: (m, src) => [{ ...mkMod(`${capFirst(m[2]!)}Threshold`, 'BASE', 1, src),
      tags: [{ type: 'PercentStat', stat: 'EnergyShield', percent: Number(m[1]) }] }],
  },
  {
    pattern: /^(?:Hits )?Break (\d+)% increased Armour(?: on targets with Ailments)?$/i,
    build: (m, src) => [mkMod('ArmourBreak', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased effect of Fully Broken Armour$/i,
    build: (m, src) => [mkMod('FullyBrokenArmourEffect', 'INC', Number(m[1]), src)],
  },
  // Upstream PoB 2 ModParser.lua:3347, 5652-5657 — Fully Broken Armour elemental / all-hit damage taken flags
  {
    pattern: /^Fully Broken Armour you inflict increases all Damage taken from Hits instead$/i,
    build: (_, src) => [mkMod('FullyBrokenArmourIncreasesAllDamageFromHits', 'FLAG', true, src)],
  },
  {
    pattern: /^Fully Broken Armour (?:effects also apply to|you inflict also increases) Fire Damage taken from Hits$/i,
    build: (_, src) => [mkMod('ArmourBreakFireDamageTaken', 'FLAG', true, src)],
  },
  {
    pattern: /^Fully Broken Armour you inflict also increases Cold and Lightning Damage taken from Hits$/i,
    build: (_, src) => [
      mkMod('ArmourBreakColdDamageTaken', 'FLAG', true, src),
      mkMod('ArmourBreakLightningDamageTaken', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^(\d+)% reduced Armour Break taken$/i,
    build: (m, src) => [mkMod('ArmourBreakTaken', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:Skill Effect )?Duration$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('Duration', type, value, src)];
    },
  },
  {
    pattern: /^Banner Skills have (\d+)% increased Duration$/i,
    build: (m, src) => [mkMod('BannerDuration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Projectile|Bolt) Speed$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('ProjectileSpeed', type, value, src, ModFlag.Projectile)];
    },
  },
  {
    pattern: /^(\d+)% increased Knockback Distance$/i,
    build: (m, src) => [mkMod('KnockbackDistance', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Stun Recovery$/i,
    build: (m, src) => [mkMod('StunRecovery', 'INC', Number(m[1]), src)],
  },

  // Debuffs, Slows, Exposure, Blind, Curse/Mark Effect, Penetration
  {
    pattern: /^(\d+)% reduced Slowing Potency of Debuffs on You$/i,
    build: (m, src) => [mkMod('SlowPotencyOnSelf', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^Debuffs you inflict have (\d+)% increased Slow Magnitude$/i,
    build: (m, src) => [mkMod('SlowMagnitude', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Debuffs on you expire (\d+)% faster$/i,
    build: (m, src) => [mkMod('DebuffExpiryRate', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Buffs on you expire (\d+)% slower$/i,
    build: (m, src) => [mkMod('BuffExpiryRate', 'INC', -Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% reduced (?:effect|Effect|Magnitude|Duration) of (Curses|Shock|Chill|Ignite|Bleeding|Ailments) on [Yy]ou$/i,
    build: (m, src) => [mkMod(`${m[2]}OnSelfReduction`, 'INC', Number(m[1]), src)],
  },
  // Elemental Exposure Effect (Cremation Tree:19715, PoB 2 ModParser.lua:702-704)
  {
    pattern: /^(\d+)% increased (Fire|Cold|Lightning) Exposure Effect$/i,
    build: (m, src) => {
      const el = `${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1).toLowerCase()}`;
      return [mkMod(`${el}ExposureEffect`, 'INC', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% increased (Exposure|Blind|Arcane Surge|Archon Buffs|Puppet Master|Parried Debuff)(?: Effect| effect| Magnitude)?(?: on you)?$/i,
    build: (m, src) => [mkMod(/^parried debuff$/i.test(m[2]!) ? 'ParriedDebuffEffect' : `${m[2]!.replace(/\s+/g, '')}Effect`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased (?:Effect of (?:your )?Marks|Mark Effect)$/i,
    build: (m, src) => [mkMod('MarkEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% faster Curse Activation$/i,
    build: (m, src) => [mkMod('CurseActivationSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Damage Penetrates (\d+)% of Enemy Elemental Resistances$/i,
    build: (m, src) => {
      const v = Number(m[1]);
      return [
        mkMod('FirePenetration', 'BASE', v, src),
        mkMod('ColdPenetration', 'BASE', v, src),
        mkMod('LightningPenetration', 'BASE', v, src),
      ];
    },
  },
  {
    pattern: /^Enemies Blinded by you have (\d+)% reduced Critical Hit Chance$/i,
    build: (m, src) => [mkMod('BlindedEnemyCritReduction', 'INC', Number(m[1]), src)],
  },

  // Recoup, Leech, On-Kill Recovery, Flasks & Charms
  {
    pattern: /^(?:(Life|Mana|Energy Shield)\s+)?Recoup Effects instead occur over ([34]) seconds$/i,
    build: (m, src) => [mkMod(`${m[2]}Second${m[1] ? resourceModName(m[1]) : ''}Recoup`, 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% of (?:Physical |Elemental )?Damage taken Recouped as (Life|Mana|Energy Shield)(?: while .+)?$/i,
    build: (m, src) => {
      const target = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : m[2]!;
      return [mkMod(`${target}Recoup`, 'BASE', Number(m[1]), src)];
    },
  },
  {
    pattern: /^(\d+)% increased speed of Recoup Effects$/i,
    build: (m, src) => [mkMod('RecoupSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) amount of (Life|Mana) Leeched$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`${m[3]}LeechAmount`, type, value, src)];
    },
  },
  {
    pattern: /^Recover (\d+(?:\.\d+)?)% of maximum (Life|Mana) (?:on Kill|when you consume a Power Charge|for each Endurance Charge consumed)$/i,
    build: (m, src) => [mkMod(`${m[2]}OnKillPct`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+) (Life|Mana) per enemy killed$/i,
    build: (m, src) => [mkMod(`${m[2]}OnKill`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Recover (\d+) Life when you Block$/i,
    build: (m, src) => [mkMod('LifeOnBlock', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (Life|Mana) (?:Recovery|Recovered)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`Flask${capFirst(m[3]!)}Recovery`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (?:Flask )?(Life|Mana|Life and Mana) Recovery( rate)? from Flasks(?: .+)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const t = m[3]!.toLowerCase();
      const suffix = m[4] ? 'RecoveryRate' : 'Recovery';
      if (t === 'life and mana') {
        return [
          mkMod(`FlaskLife${suffix}`, type, value, src),
          mkMod(`FlaskMana${suffix}`, type, value, src),
        ];
      }
      return [mkMod(`Flask${t === 'life' ? 'Life' : 'Mana'}${suffix}`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) Flask (Life|Mana|Life and Mana) Recovery rate$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const t = m[3]!.toLowerCase();
      if (t === 'life and mana') {
        return [
          mkMod('FlaskLifeRecoveryRate', type, value, src),
          mkMod('FlaskManaRecoveryRate', type, value, src),
        ];
      }
      return [mkMod(`Flask${t === 'life' ? 'Life' : 'Mana'}RecoveryRate`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (?:Life |Mana )?(Flask|Charm|Flask and Charm) Charges (?:gained|used)(?: from Mana Flasks)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`${m[3]!.replace(/\s+/g, '')}Charges`, type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% increased (Flask|Charm) Effect Duration$/i,
    build: (m, src) => [mkMod(`${m[2]}Duration`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Charms applied to you have (\d+)% increased Effect$/i,
    build: (m, src) => [mkMod('CharmEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Life Flasks gain (\d+(?:\.\d+)?) charges per Second$/i,
    build: (m, src) => [mkMod('LifeFlaskChargesPerSec', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Has (\d+) Charm Slots?$/i,
    build: (m, src) => [mkMod('CharmSlots', 'BASE', Number(m[1]), src)],
  },

  {
    pattern: /^(\d+)% increased (Melee|Projectile) Damage if you've dealt a (Melee Hit|Projectile Attack Hit) in the past eight seconds$/i,
    build: (m, src) => [{
      ...mkMod('Damage', 'INC', Number(m[1]), src, m[2]!.toLowerCase() === 'melee' ? ModFlag.Melee : ModFlag.Projectile),
      tags: [{ type: 'Condition', var: m[3]!.toLowerCase() === 'melee hit' ? 'HitMeleeRecently' : 'HitProjectileRecently' }],
    }],
  },
  // Conditional Damage (check canonical parseConditionalSuffix first so Elemental Ailment / Exposure / Herald of Blood
  // stay distinct, then fall back to compositionalModParser; return [] for unmatched more/less so later rules run!)
  {
    pattern: /^(.+) while (?:holding|wielding) a (?:(?:Tower|Crest|Round) )?Shield$/i,
    build: (m, src) => parseModCompositional(m[1]!, src).map(mod => ({
      ...mod, tags: [...(mod.tags ?? []), { type: 'Condition', var: 'UsingShield' }],
    })),
  },
  {
    pattern: /^(\d+)% (increased|reduced|more|less) (Attack |Spell |Melee |Projectile |Area |Elemental |Fire |Cold |Lightning |Physical |Chaos )?Damage (?:with Hits )?(?:while|when|against|if) .+$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const scope = (m[3] ?? '').trim().toLowerCase();
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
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
      return [];
    },
  },
  // Empowered Attacks Gain X% as Extra Damage (Cremating Cries, Hail) — gated on EmpoweredAttack so it never leaks unconditionally
  {
    pattern: /^Empowered Attacks Gain (\d+(?:\.\d+)?)% of (?:(Physical|Fire|Cold|Lightning|Elemental) )?Damage as Extra (Fire|Cold|Lightning|Chaos) [Dd]amage$/i,
    build: (m, src) => {
      const from = m[2] ? `${m[2].charAt(0).toUpperCase()}${m[2].slice(1).toLowerCase()}DamageGainAs` : 'DamageGainAs';
      const to = `${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}`;
      return [
        {
          ...mkMod(`${from}${to}`, 'BASE', Number(m[1]), src, ModFlag.Attack),
          tags: [{ type: 'Condition', var: 'EmpoweredAttack' }],
        },
      ];
    },
  },
  {
    pattern: /^All Attacks count as Empowered Attacks$/i,
    build: (_, src) => [
      mkMod('Condition:Empowered', 'FLAG', true, src, ModFlag.Attack),
      mkMod('MaxEmpoweredUptimeRatio', 'FLAG', true, src, ModFlag.Attack),
    ],
  },
  {
    pattern: /^Crushes Enemies on Hit$/i,
    build: (_, src) => [mkMod('CrushesEnemiesOnHit', 'FLAG', true, src)],
  },
  {
    pattern: /^(Empowered Attacks|Ancestrally Boosted Attacks|Attack Skills|Channelling Skills|Triggered Spells|Invocated Spells|Herald Skills|Projectiles) deal (\d+)% increased (?:Spell )?Damage(?: .+)?$/i,
    build: (m, src) => {
      const subject = m[1]!.toLowerCase();
      const val = Number(m[2]);
      // PoB 2 ModParser.lua:2705-2707 — MUST route Empowered & Ancestrally Boosted BEFORE compositionalModParser
      // so they scale exerted/boosted multipliers instead of leaking as unconditional Damage INC!
      if (subject === 'empowered attacks') {
        return [{
          ...mkMod('EmpoweredIncrease', 'INC', val, src, ModFlag.Attack),
          tags: [{ type: 'Condition', var: 'Empowered' }],
        }];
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
      const { baseLine, tags } = parsePoe2ConditionalSuffix(m[0]!);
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
      if (comp.length > 0 && comp.every((c) => (c.tags?.length ?? 0) > 0)) return comp;
      const hasTrailingCondition = /\b(?:against|while|when|if|per|for each)\b/i.test(m[0]!);
      if (subject === 'attack skills' && !hasTrailingCondition) {
        return [mkMod('Damage', 'INC', val, src, ModFlag.Attack)];
      }
      if (subject === 'projectiles' && !hasTrailingCondition) {
        return [mkMod('Damage', 'INC', val, src, ModFlag.Projectile)];
      }
      return [];
    },
  },
  {
    pattern: /^Allies in your Presence deal (\d+)% increased Damage$/i,
    build: (m, src) => [mkMod('AllyDamage', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Allies in your Presence have (\d+)% increased Attack Speed$/i,
    build: (m, src) => [mkMod('AllyAttackSpeed', 'INC', Number(m[1]), src)],
  },

  // Companions, Minions, Totems, Offerings
  {
    pattern: /^Companions have (?:a )?(\d+)% chance to Poison on Hit$/i,
    build: (m, src) => [mkMod('CompanionPoisonChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Companions deal (\d+)% (increased|more|less) Damage$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CompanionDamage', type, value, src)];
    },
  },
  {
    pattern: /^Companions have (\d+)% (increased|more|less) maximum Life$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('CompanionLife', type, value, src)];
    },
  },
  {
    pattern: /^Companions have (\d+)% increased (Movement Speed|Area of Effect)$/i,
    build: (m, src) => [mkMod(`Companion${m[2]!.replace(/\s+/g, '')}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Companions have ([+-]?\d+)% to all Elemental Resistances$/i,
    build: (m, src) => [mkMod('CompanionElementalResist', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Companions in your Presence have ([+-]?\d+)% to (all Elemental Resistances|(Fire|Cold|Lightning|Chaos) Resistance)$/i,
    build: (m, src) => {
      const element = m[3] ? m[3][0]!.toUpperCase() + m[3].slice(1).toLowerCase() : 'Elemental';
      return [{
        ...mkMod(`Companion${element}Resist`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'MinionInPresence' }],
      }];
    },
  },
  {
    pattern: /^Companions in your Presence Gain (\d+(?:\.\d+)?)% of Damage as Extra Damage of a random Element$/i,
    build: (m, src) => ['Fire', 'Cold', 'Lightning'].map(element => ({
      ...mkMod(`CompanionGainAs${element}`, 'BASE', Number(m[1]) / 3, src),
      tags: [{ type: 'Condition', var: 'MinionInPresence' }],
    })),
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Damage as Extra Damage of all Elements$/i,
    build: (m, src) => ['Fire', 'Cold', 'Lightning'].map(element =>
      mkMod(`DamageGainAs${element}`, 'BASE', Number(m[1]), src)),
  },
  {
    pattern: /^Companions gain (\d+)% Damage as extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => [mkMod(`CompanionGainAs${m[2]}`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions have \+(\d+)% to (all Elemental Resistances|(?:Fire|Cold|Lightning|Chaos) Resistance)$/i,
    build: (m, src) => [mkMod(`Minion${m[2]!.replace(/\s+/g, '')}`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions have (\d+)% (?:increased|additional) (Area of Effect|Critical Hit Chance|Physical Damage Reduction|Cooldown Recovery Rate for Command Skills)$/i,
    build: (m, src) => [mkMod(`Minion${m[2]!.replace(/\s+/g, '')}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Minions deal (\d+)% increased Damage with Command Skills$/i,
    build: (m, src) => [mkMod('MinionCommandDamage', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Minions Revive (\d+)% faster$/i,
    build: (m, src) => [mkMod('MinionReviveSpeed', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Offerings have (\d+)% increased Maximum Life$/i,
    build: (m, src) => [mkMod('OfferingLife', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Totem (Placement speed|Life)$/i,
    build: (m, src) => [mkMod(`Totem${m[2]!.replace(/\s+/g, '')}`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Spells Cast by Totems have (\d+)% increased Cast Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell | ModFlag.Cast, KeywordFlag.Totem)],
  },
  {
    pattern: /^Attacks used by (?:Totems|Ballistas) have (\d+)% increased Attack Speed$/i,
    build: (m, src) => [mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack, KeywordFlag.Totem)],
  },
  {
    pattern: /^Totems gain \+(\d+)% to all Maximum Elemental Resistances$/i,
    build: (m, src) => [mkMod('TotemEleResistMax', 'BASE', Number(m[1]), src)],
  },

  // Costs, Rage, Charges, Energy, Remnants, Projectiles, Warcries, Misc PoE 2 Mechanics
  {
    pattern: /^(\d+)% of (?:(Skill|Spell) )?Mana Costs? Converted to Life Costs?$/i,
    build: (m, src) => {
      const pct = Number(m[1]);
      const kw = m[2]?.toLowerCase() === 'spell' ? KeywordFlag.Spell : 0;
      return [
        mkMod('ManaCostConvertToLife', 'BASE', pct, src, 0, kw),
        mkMod('SkillManaCostConvertToLifeCost', 'BASE', pct, src, 0, kw),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Mana Cost Efficiency$/i,
    build: (m, src) => [mkMod('ManaCostEfficiency', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Life|Mana) Cost of Skills$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod(`${m[3]}Cost`, type, value, src)];
    },
  },
  {
    pattern: /^Reserves (\d+)% of Life$/i,
    build: (m, src) => [mkMod('LifeReservedPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+) Rage (?:on Melee(?: Axe)? Hit|when Hit by an Enemy)$/i,
    build: (m, src) => [mkMod('RageOnHit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to maximum Rage while Shapeshifted$/i,
    build: (m, src) => [mkMod('MaximumRage', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Inherent Rage loss starts (\d+(?:\.\d+)?) seconds? later$/i,
    build: (m, src) => [mkMod('InherentRageLossDelay', 'BASE', Number(m[1]), src)],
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
    pattern: /^Meta Skills gain (\d+)% (increased|reduced|more|less) Energy(?: (if you've dealt a Critical Hit Recently|while on Full Mana))?$/i,
    build: (m, src) => {
      const kind = m[2]!.toLowerCase();
      const val = Number(m[1]);
      const type = kind === 'more' || kind === 'less' ? 'MORE' : 'INC';
      const signed = kind === 'reduced' || kind === 'less' ? -val : val;
      const cond = m[3]?.toLowerCase();
      const tags: Array<{ type: 'SkillType'; skillType: string } | { type: 'Condition'; var: string }> = [
        { type: 'SkillType', skillType: 'Meta' },
      ];
      if (cond?.includes('critical hit recently')) tags.push({ type: 'Condition', var: 'CritRecently' });
      else if (cond?.includes('full mana')) tags.push({ type: 'Condition', var: 'FullMana' });
      return [{ ...mkMod('EnergyGenerated', type, signed, src), tags }];
    },
  },
  {
    pattern: /^(\d+)% increased Glory generation(?: for Banner Skills)?$/i,
    build: (m, src) => [mkMod('GloryGeneration', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Remnants can be collected from (\d+)% further away$/i,
    build: (m, src) => [mkMod('RemnantCollectRange', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to create an additional Remnant$/i,
    build: (m, src) => [mkMod('ExtraRemnantChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Cooldown Recovery Rate for Grenade Skills$/i,
    build: (m, src) => [{ ...mkMod('CooldownRecovery', 'INC', signedVal(m[1]!, m[2]!).value, src),
      tags: [{ type: 'SkillType', skillType: 'Grenade' }] }],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Warcry Cooldown Recovery Rate$/i,
    build: (m, src) => [mkMod('CooldownRecovery', 'INC', signedVal(m[1]!, m[2]!).value, src,
      0, KeywordFlag.Warcry)],
  },
  {
    pattern: /^(\d+)% increased total Power counted by Warcries$/i,
    build: (m, src) => [mkMod('WarcryPower', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% Chance to build an additional Combo on Hit$/i,
    build: (m, src) => [mkMod('ExtraComboChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to gain Volatility on Kill$/i,
    build: (m, src) => [mkMod('VolatilityOnKillChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+?(\d+)% (?:Surpassing )?chance (?:for Projectiles )?to Pierce (?:an Enemy|a target|Enemies(?: within \d+m distance of you)?)$/i,
    build: (m, src) => [mkMod('PierceChance', 'BASE', Number(m[1]), src, ModFlag.Projectile)],
  },
  {
    pattern: /^Projectiles have (\d+)% chance to Chain an additional time from terrain$/i,
    build: (m, src) => [mkMod('TerrainChainChance', 'BASE', Number(m[1]), src, ModFlag.Projectile)],
  },
  {
    pattern: /^\+?(\d+)% (?:Surpassing )?chance (?:for Spell Skills )?to fire (?:an|\d+) additional (?:Projectiles?|Arrows?)$/i,
    build: (m, src) => [mkMod('ExtraProjectileChance', 'BASE', Number(m[1]), src, ModFlag.Projectile)],
  },
  {
    pattern: /^(\d+)% increased Accuracy Rating with .+$/i,
    build: (m, src) => [mkMod('Accuracy', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to Gain Arcane Surge when you deal a Critical Hit$/i,
    build: (m, src) => [
      // Official PoB 2 ModParser.lua: chance-to-gain Arcane Surge on Critical Hit is gated by Condition:CritRecently
      mkMod('ArcaneSurgeOnCritChance', 'BASE', Number(m[1]), src),
      {
        ...mkMod('Condition:ArcaneSurge', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'CritRecently' }],
      },
    ],
  },
  {
    pattern: /^(?:Gain Arcane Surge (?:on Critical Hit|when you (?:deal a Critical Hit|spend .+))|You have Arcane Surge)$/i,
    build: (_, src) => [mkMod('Condition:ArcaneSurge', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill$/i,
    build: (m, src) => [mkMod('PuppetMasterStackChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Archon recovery period expires (\d+)% faster$/i,
    build: (m, src) => [mkMod('ArchonRecoveryRate', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Sealed Skills have (\d+)% increased Seal gain frequency$/i,
    build: (m, src) => [mkMod('SealGainFrequency', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Parry Hit Area of Effect$/i,
    build: (m, src) => [mkMod('ParryAreaOfEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to not destroy Corpses when Consuming Corpses$/i,
    build: (m, src) => [mkMod('CorpsePreserveChance', 'BASE', Number(m[1]), src)],
  },

  // =========================================================================
  // 4b. Wave 4J PoE 2 Mechanics (Random Element Gain, Exposure, Reality Rending,
  //     Point Blank, Lucky Hits, Heavy Stun, Shield Scaling, Leopold, Warcry Empower)
  // =========================================================================

  // Turning of the Seasons (Tree:62523), Node:7197, Hidden Forms (Tree:479):
  // CalcOffence.lua:1337-1348 splits DamageGainAsRandom evenly (1/3 each) in AVERAGE mode.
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
    pattern: /^Enemies in your Presence count as being on Low Life$/i,
    build: (_, src) => [mkMod('EnemiesInPresenceCountAsLowLife', 'FLAG', true, src)],
  },
  { pattern: /^Enemies in your Presence have (?:(Fire|Cold|Lightning) )?Exposure$/i,
    build: (m, src) => exposureMods(src, m[1], [enemyCondition('EnemyInPresence')]) },
  { pattern: /^Nearby Enemies have Fire, Cold and Lightning Exposure while you have Phasing(?:, applying -(\d+)% to those Resistances)?$/i,
    build: (m, src) => exposureMods(src, undefined, [{ type: 'Condition', var: 'Phasing' }], m[1] ? Number(m[1]) : 30) },
  { pattern: /^Inflict Fire, Cold and Lightning Exposure on Enemies when you Suppress their Spell Damage$/i,
    build: (_, src) => exposureMods(src, undefined, [{ type: 'Condition', var: 'SuppressedRecently' }]) },
  { pattern: /^Nearby Enemies have (Fire|Cold|Lightning) Exposure(?: while you are affected by Herald of (Ash|Ice|Thunder))?$/i,
    build: (m, src) => exposureMods(src, m[1], m[2] ? [{ type: 'Condition', var: 'AffectedByHeraldof' + capFirst(m[2]) }] : []) },
  { pattern: /^(?:Inflict )?(Fire|Cold|Lightning) Exposure on Hit if you've cast (.+) in the past \d+ seconds$/i,
    build: (m, src) => exposureMods(src, m[1], [{ type: 'Condition', var: 'SelfCast' + m[2]!.split(' ').map(capFirst).join('') }]) },
  { pattern: /^Inflict Fire, Cold and Lightning Exposure on nearby Enemies when used$/i,
    build: (_, src) => exposureMods(src, undefined, [{ type: 'Condition', var: 'UsingFlask' }]) },
  { pattern: /^Enemies near your Linked Targets have Fire, Cold and Lightning Exposure$/i,
    build: (_, src) => exposureMods(src, undefined, [{ type: 'Condition', var: 'NearLinkedTarget' }]) },
  {
    pattern: /^(?:Hits )?Inflicts? (Fire|Cold|Lightning|Elemental) Exposure(?: on Hit)?(?:, applying -(\d+)% to (?:those|\1|Elemental) Resistances?)?$/i,
    build: (m, src) => {
      const chance = exposureElements(m[1]).map(el => mkMod(el + 'ExposureChance', 'BASE', 100, src));
      return m[2] ? [...chance, ...exposureMods(src, m[1], [], Number(m[2]))] : chance;
    },
  },
  // Acolyte of Chayula Reality Rending (Tree:25781): weighted expected Extra Damage
  {
    pattern: /^(\d+(?:\.\d+)?)% chance to Gain (\d+(?:\.\d+)?)% of (?:(Physical|Fire|Cold|Lightning|Elemental) )?Damage(?: with Hits)? as Extra (Fire|Cold|Lightning|Chaos|Physical) Damage$/i,
    build: (m, src) => {
      const expectedPct = (Number(m[1]) / 100) * Number(m[2]);
      const fromType = m[3] ? `${m[3].charAt(0).toUpperCase()}${m[3].slice(1).toLowerCase()}` : '';
      const toType = `${m[4]!.charAt(0).toUpperCase()}${m[4]!.slice(1).toLowerCase()}`;
      return [mkMod(`${fromType}DamageGainAs${toType}`, 'BASE', expectedPct, src)];
    },
  },
  // Dimensional Weakspot (Tree:2344): fractional elemental resistance inversion chance (CalcOffence.lua:4362)
  {
    pattern: /^Hits have (\d+(?:\.\d+)?)% chance to treat Enemy Monster Elemental Resistance values as inverted$/i,
    build: (m, src) => [mkMod('HitsInvertEleResChance', 'BASE', Number(m[1]), src, ModFlag.Hit)],
  },
  // Repeating Explosives (Tree:65468): CalcOffence.lua:1281-1284
  {
    pattern: /^Grenades have (\d+)% chance to activate a second time$/i,
    build: (m, src) => [mkMod('GrenadeActivateTwice', 'BASE', Number(m[1]), src)],
  },
  // PoE 2 Point Blank (Tree:41875): 20% more Hit damage up to 3.5m, scaling to 0% at 7m
  // Emit both the exact DistanceRamp MORE mod and semantic PointBlank FLAG (engine.ts dedupes via alreadyHasPbRamp)
  {
    pattern: /^Projectiles deal (\d+)% more Hit [Dd]amage to targets in the first 3\.5 metres(?: of their movement(?:, scaling down with distance travelled to reach 0% after 7 metres)?)?$/i,
    build: (m, src) => [
      mkMod('PointBlank', 'FLAG', true, src),
      {
        name: 'Damage',
        type: 'MORE',
        value: Number(m[1]),
        flags: ModFlag.Projectile | ModFlag.Hit,
        keywordFlags: 0,
        source: src,
        tags: [{ type: 'Condition', var: 'DistanceRamp:35:1,70:0' }],
      },
    ],
  },
  // PoE 2 Far Shot (Tree:59542): 0% more Hit damage up to 3.5m, scaling up to 20% after 7m
  {
    pattern: /^Projectiles deal 0% more Hit [Dd]amage to targets in the first 3\.5 metres of their movement, scaling up with distance travelled to reach (\d+)% after 7 metres$/i,
    build: (m, src) => [
      mkMod('FarShot', 'FLAG', true, src),
      {
        name: 'Damage',
        type: 'MORE',
        value: Number(m[1]),
        flags: ModFlag.Projectile | ModFlag.Hit,
        keywordFlags: 0,
        source: src,
        tags: [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }],
      },
    ],
  },
  // Wildsurge Incantation (Tree:49363): "Storm and Plant Spells: deal 50% more damage / cost 50% less / have 75% less duration"
  {
    pattern: /^(?:Storm and Plant|Plant and Storm) Spells(?:\s+you cast yourself)?:\s*deal (\d+)% more [Dd]amage$/i,
    build: (m, src) => [
      {
        name: 'Damage',
        type: 'MORE',
        value: Number(m[1]),
        flags: 0,
        keywordFlags: KeywordFlag.Spell,
        source: src,
        tags: [{ type: 'SkillType', skillType: 'Storm|Plant' }],
      },
    ],
  },
  {
    pattern: /^(?:Storm and Plant|Plant and Storm) Spells(?:\s+you cast yourself)?:\s*cost (\d+)% less$/i,
    build: (m, src) => [
      {
        name: 'Cost',
        type: 'MORE',
        value: -Number(m[1]),
        flags: 0,
        keywordFlags: KeywordFlag.Spell,
        source: src,
        tags: [{ type: 'SkillType', skillType: 'Storm|Plant' }],
      },
    ],
  },
  {
    pattern: /^(?:Storm and Plant|Plant and Storm) Spells(?:\s+you cast yourself)?:\s*have (\d+)% less [Dd]uration$/i,
    build: (m, src) => [
      {
        name: 'Duration',
        type: 'MORE',
        value: -Number(m[1]),
        flags: 0,
        keywordFlags: KeywordFlag.Spell,
        source: src,
        tags: [{ type: 'SkillType', skillType: 'Storm|Plant' }],
      },
    ],
  },
  // Trephina: "Always deals Critical Hits against Heavy Stunned Enemies"
  {
    pattern: /^Always deals Critical Hits against Heavy Stunned Enemies$/i,
    build: (_, src) => [
      {
        ...mkMod('CritChance', 'OVERRIDE', 100, src, ModFlag.Attack),
        tags: [{ type: 'Condition', var: 'EnemyHeavyStunned' }],
      },
    ],
  },
  // Liminal Coil: "Magnitudes of Curses you inflict are zero", "Curses you inflict ignore Curse limit", "Spell Hits Gain X% of Damage as Extra ... per Curse on target"
  {
    pattern: /^(?:Magnitudes? of Curses you inflict (?:are|is) (?:zero|0%?)|Curses you inflict have 0% Magnitude)$/i,
    build: (_, src) => [mkMod('CurseEffect', 'MORE', -100, src)],
  },
  {
    pattern: /^Curses you inflict ignore Curse [Ll]imit$/i,
    build: (_, src) => [mkMod('EnemyCurseLimit', 'BASE', 99, src)],
  },
  {
    pattern: /^Spell Hits Gain (\d+)% of Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage per Curse on (?:target|Enemy)$/i,
    build: (m, src) => {
      const dt = `${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1).toLowerCase()}`;
      return [
        {
          ...mkMod(`DamageGainAs${dt}`, 'BASE', Number(m[1]), src, ModFlag.Hit, KeywordFlag.Spell),
          tags: [{ type: 'Multiplier', var: 'CurseOnEnemy' }],
        },
      ];
    },
  },
  // The Catha's Balance & Tactician main-hand weapon damage sharing
  {
    pattern: /^Companions gain added Attack [Dd]amage equal to (\d+)% of your main hand Weapon's [Dd]amage$/i,
    build: (m, src) => [mkMod('CompanionGainMainHandDamagePct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Allies in your Presence gain added Attack [Dd]amage equal to (\d+)% of your main hand Weapon's [Dd]amage$/i,
    build: (m, src) => [mkMod('AlliesGainMainHandDamagePct', 'BASE', Number(m[1]), src)],
  },
  // Spirit Walker Idolatry (Tree:56489) & At your Command / Friend to Many (Tree:35560 / 64139)
  {
    pattern: /^Companions deal (\d+)% increased [Dd]amage per Idol in your Equipment$/i,
    build: (m, src) => [
      {
        ...mkMod('CompanionDamage', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'IdolsInEquipment' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Reservation Efficiency of Skills per Idol in your Equipment$/i,
    build: (m, src) => [
      {
        ...mkMod('ReservationEfficiency', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'IdolsInEquipment' }],
      },
    ],
  },
  {
    pattern: /^([+-]?\d+)% to all Elemental Resistances per non-Idol Augment in your Equipment$/i,
    build: (m, src) => ['FireResist', 'ColdResist', 'LightningResist'].map(name =>
      ({
        ...mkMod(name, 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'NonIdolAugmentsInEquipment' }],
      })),
  },
  {
    pattern: /^Minions deal (\d+)% increased Damage with Command Skills for each different type of Persistent Minion in your Presence$/i,
    build: (m, src) => [
      {
        ...mkMod('MinionCommandDamage', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'PersistentMinionTypes' }],
      },
    ],
  },
  // Wild Storm (15%) / Pure Power (10%) / Heft / Ryslatha's Coil: more/less Max/Min <Type> Damage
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
  // Heart of the Well / Lucky Hit chance (ModParser.lua:4336)
  {
    pattern: /^(\d+)% chance for (?:(Lightning|Fire|Cold|Elemental|Physical|Chaos) )?Damage with Hits to be Lucky$/i,
    build: (m, src) => {
      const prefix = m[2] ? `${m[2].charAt(0).toUpperCase()}${m[2].slice(1).toLowerCase()}` : '';
      return [mkMod(`${prefix}LuckyHitsChance`, 'BASE', Number(m[1]), src, ModFlag.Hit)];
    },
  },
  // Skullcrusher (Tree:2645): "20% more Damage against Heavy Stunned Enemies with Maces"
  {
    pattern: /^(\d+)% (more|less|increased|reduced) Damage against Heavy Stunned Enemies with (Two Handed Weapons|One Handed Weapons|Quarterstaves|Spears|Crossbows|Bows|Maces|Flails|Staves|Wands|Swords|Axes|Daggers|Claws|Traps)$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          name: 'Damage',
          type,
          value,
          flags: weaponToFlag(m[3]!),
          keywordFlags: elementKeywordFlag(m[3]!),
          source: src,
          tags: [{ type: 'Condition', var: 'EnemyHeavyStunned' }],
        },
      ];
    },
  },
  // Greatest Defence (Tree:27687): "4% increased Attack Damage per 75 Item Armour and Evasion Rating on Equipped Shield"
  {
    pattern: /^(\d+)% increased Attack Damage per (\d+) (?:Item )?Armour (?:and|or) Evasion(?: Rating)? on (?:Equipped )?(?:(?:Tower|Crest|Round) )?Shields?$/i,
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
  // Warcries Empower an additional Attack (ModParser.lua:5692-5693)
  {
    pattern: /^Warcries Empower (an|\d+) additional Attacks?$/i,
    build: (m, src) => {
      const n = m[1]!.toLowerCase() === 'an' ? 1 : Number(m[1]);
      return [
        mkMod('WarcryExtraEmpowers', 'BASE', n, src),
        mkMod('ExtraEmpoweredAttacks', 'BASE', n, src),
      ];
    },
  },
  // Leopold's Applause (ModParser.lua:3691)
  {
    pattern: /^(?:Your Hits|Elemental Penetration|Elemental Damage with Hits) can Penetrate (?:Elemental )?Resistances down to (?:a minimum of )?(-?\d+)%$/i,
    build: (m, src) => [
      mkMod('ElementalPenetrationMinimum', 'OVERRIDE', -Math.abs(Number(m[1])), src),
    ],
  },
  // Spear projectile distance notable: "40% increased Projectile Damage with Spears while there are no Enemies within 3m"
  {
    pattern: /^(\d+)% (increased|reduced) Projectile Damage with Spears while there are no Enemies within (\d+(?:\.\d+)?)m$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          name: 'Damage',
          type,
          value,
          flags: ModFlag.Attack | ModFlag.Projectile,
          keywordFlags: 0,
          source: src,
          tags: [{ type: 'Condition', var: `EnemyDistanceGt:${Math.round(Number(m[3]) * 10)}` }],
        },
      ];
    },
  },

  // =========================================================================
  // 4c. Wave 4M PoE 2 Mechanics (Block Scaling, Elemental Ailment Multipliers,
  //     Mystical Rage, Full Salvo, Marked/Incision, PoisonStacksMax, Implants)
  // =========================================================================

  // Lay Siege (Tree:45599) & Offensive Stance (Tree:10681): "1% increased Damage per 1% Chance to Block"
  {
    pattern: /^(\d+)% (increased|reduced) (?:(Attack|Spell|Melee|Projectile|Physical|Elemental|Fire|Cold|Lightning|Chaos) )?Damage per (\d+)% Chance to Block$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const scope = (m[3] ?? '').toLowerCase();
      const flags =
        scope === 'attack'
          ? ModFlag.Attack
          : scope === 'spell'
            ? ModFlag.Spell
            : scope === 'melee'
              ? ModFlag.Melee
              : scope === 'projectile'
                ? ModFlag.Projectile
                : 0;
      const statName =
        scope === 'physical' ||
        scope === 'elemental' ||
        scope === 'fire' ||
        scope === 'cold' ||
        scope === 'lightning' ||
        scope === 'chaos'
          ? `${scope.charAt(0).toUpperCase()}${scope.slice(1)}Damage`
          : 'Damage';
      return [
        {
          ...mkMod(statName, type, value, src, flags),
          tags: [{ type: 'PerStat', stat: 'BlockChance', div: Number(m[4]) }],
        },
      ];
    },
  },
  // Harness the Elements (Tree:12611) & Stormbreaker (Tree:43139)
  {
    pattern: /^(\d+)% (increased|reduced) (?:(Elemental) )?Damage(?: with Hits(?: and Ailments)?)? for each type of Elemental Ailment on (?:the )?Enemy$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const statName = m[3] ? 'ElementalDamage' : 'Damage';
      return [
        {
          ...mkMod(statName, type, value, src),
          tags: [{ type: 'Multiplier', var: 'EnemyElementalAilmentCount' }],
        },
      ];
    },
  },
  // Mystical Rage (Tree:52764): "Every Rage also grants 2% increased Spell Damage"
  {
    pattern: /^Every Rage also grants (\d+)% increased Spell Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell),
        tags: [{ type: 'Multiplier', var: 'RageEffect' }],
      },
    ],
  },
  // Full Salvo (Tree:33887): "25% increased Damage with Crossbows for each type of Ammunition fired in the past 10 seconds"
  {
    pattern: /^(\d+)% (increased|reduced) Damage with Crossbows for each type of Ammunition fired in the past \d+ seconds$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('Damage', type, value, src, ModFlag.Crossbow),
          tags: [{ type: 'Multiplier', var: 'DifferentAmmoFired' }],
        },
      ];
    },
  },
  // Demolitionist (Tree:38570): "Gain 4% of Damage as Extra Fire Damage for every different Grenade fired in the past 8 seconds"
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of (?:(Physical) )?Damage as Extra (Fire|Cold|Lightning|Chaos) Damage for every different Grenade fired in the past \d+ seconds$/i,
    build: (m, src) => {
      const prefix = m[2] ? 'PhysicalDamageGainAs' : 'DamageGainAs';
      const el = `${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}`;
      return [
        {
          ...mkMod(`${prefix}${el}`, 'BASE', Number(m[1]), src),
          tags: [{ type: 'Multiplier', var: 'DifferentGrenadeFired' }],
        },
      ];
    },
  },
  // Escalating Mayhem (Tree:42032): "10% increased Damage for each Hazard triggered Recently, up to 50%"
  {
    pattern: /^(\d+)% increased Damage for each Hazard triggered Recently,\s*up to (\d+)%$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src),
        tags: [
          {
            type: 'Multiplier',
            var: 'HazardTriggeredRecently',
            limit: Number(m[2]),
            limitTotal: true,
          } as unknown as ModTag,
        ],
      },
    ],
  },
  // Marked for Sickness (Tree:63830): "Enemies you Mark take 10% increased Damage"
  {
    pattern: /^Enemies you Mark take (\d+)% increased Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('DamageTaken', 'INC', Number(m[1]), src),
        target: 'enemy',
        tags: [{ type: 'Condition', var: 'Marked|EnemyMarked' }],
      },
    ],
  },
  // Thousand Cuts (Tree:42714): "Enemies you apply Incision to take 2% increased Physical Damage per Incision"
  {
    pattern: /^Enemies you apply Incision to take (\d+)% increased Physical Damage per Incision$/i,
    build: (m, src) => [
      {
        ...mkMod('PhysicalDamageTaken', 'INC', Number(m[1]), src),
        target: 'enemy',
        tags: [{ type: 'Multiplier', var: 'IncisionStack' }],
      },
    ],
  },
  // Ancestral Unity (Tree:62609) & Supportive Ancestors (Tree:19249): Totem Speed per Summoned Totem
  {
    pattern: /^Attacks used by Totems have (\d+)% increased Attack Speed per Summoned Totem$/i,
    build: (m, src) => [
      {
        ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Attack, KeywordFlag.Totem),
        tags: [{ type: 'Multiplier', var: 'ActiveTotem' }],
      },
    ],
  },
  {
    pattern: /^Spells Cast by Totems have (\d+)% increased Cast Speed per Summoned Totem$/i,
    build: (m, src) => [
      {
        ...mkMod('Speed', 'INC', Number(m[1]), src, ModFlag.Spell | ModFlag.Cast, KeywordFlag.Totem),
        tags: [{ type: 'Multiplier', var: 'ActiveTotem' }],
      },
    ],
  },
  // Wave 4O PoE 2 Semantic Flags (PoB 2 ModParser.lua:2709, 2774-2775, 3191, 3699)
  {
    pattern: /^Every second Slam Skill you use yourself is Ancestrally Boosted$/i,
    build: (_, src) => [
      { ...mkMod('AncestralEmpowerment', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Slam' }] },
      { ...mkMod('Condition:AncestrallyBoosted', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Slam' }] },
    ],
  },
  {
    pattern: /^Chance to Hit with Attacks can exceed 100%$/i,
    build: (_, src) => [
      { ...mkMod('HitChanceCanExceed100', 'FLAG', true, src), tags: [{ type: 'SkillType', skillType: 'Attack' }] },
    ],
  },
  {
    pattern: /^Gain additional Critical Hit Chance equal to (\d+)% of excess chance to Hit with Attacks$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'BASE', Number(m[1]) / 100, src),
        tags: [
          { type: 'Multiplier', var: 'ExcessHitChance' },
          { type: 'SkillType', skillType: 'Attack' },
        ],
      },
    ],
  },
  {
    pattern: /^Increases and Reductions to Companion Damage also apply to you$/i,
    build: (_, src) => [mkMod('CompanionDamageAppliesToPlayer', 'FLAG', true, src)],
  },
  {
    pattern: /^Spells for which this Sacrifice was fully made deal (\d+)% more Damage$/i,
    build: (m, src) => [
      mkMod('EldritchEmpowerment', 'FLAG', true, src),
      {
        ...mkMod('Damage', 'MORE', Number(m[1]), src, ModFlag.Spell),
        tags: [{ type: 'Condition', var: 'EldritchEmpowermentSacrifice' }],
      },
    ],
  },
  {
    pattern: /^Spells deal (\d+)% more Damage when Sacrificing Energy Shield$/i,
    build: (_, src) => [mkMod('EldritchEmpowerment', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% chance for (?:(Mace) )?(Slam|Strike) Skills you use yourself to cause (?:an additional )?Aftershocks?(?:, dealing.*)?$/i,
    build: (m, src) => [
      {
        ...mkMod('AftershockChance', 'BASE', Number(m[1]), src, m[2] ? ModFlag.Mace : 0),
        tags: [{ type: 'SkillType', skillType: m[3]!.toLowerCase() === 'strike' ? 'Strike' : 'Slam' }],
      },
    ],
  },
  // Wave 4O-B: Stripped Defences / Exposure extra resistance lowering (PoB 2 ModParser.lua:2975-2977, 4629-4634)
  {
    pattern: /^Exposure you inflict lowers (?:the affected )?Resistances? by an additional (\d+)%$/i,
    build: (m, src) => [mkMod('ExtraExposure', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Exposure you inflict applies an extra -?(\d+)% to the affected Resistance$/i,
    build: (m, src) => [mkMod('ExtraExposure', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(Fire|Cold|Lightning) Exposure you inflict (?:lowers (?:total )?\1 Resistance by an (?:extra|additional) |applies an extra -?)(\d+)%(?: to \1 Resistance)?$/i,
    build: (m, src) => [mkMod(`Extra${m[1]}Exposure`, 'BASE', Number(m[2]), src)],
  },
  // Electrocution (PoB 2 ModParser.lua:1398, 3861): "Enemies you Electrocute have 20% increased Damage taken"
  {
    pattern: /^Enemies you Electrocute have (\d+)% (increased|reduced) Damage taken$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('EnemyDamageTaken', type, value, src),
          tags: [{ type: 'Condition', var: 'EnemyElectrocuted' }],
        },
      ];
    },
  },
  // The Molten One's Gift (PoB 2 ModParser.lua:5652-5653)
  {
    pattern: /^Fully Broken Armour (?:you inflict also increases|effects also apply to) Fire Damage Taken from Hits$/i,
    build: (_, src) => [mkMod('ArmourBreakFireDamageTaken', 'FLAG', true, src)],
  },
  // Strike Twice (PoB 2 ModParser.lua:3408)
  {
    pattern: /^Targets can be affected by two of your Shocks at the same time$/i,
    build: (_, src) => [
      mkMod('ShockCanStack', 'FLAG', true, src),
      mkMod('ShockStacksMax', 'OVERRIDE', 2, src),
    ],
  },
  // Wyvern's Breath / Shapeshifting Elemental Ailment Chance (and other conditional Elemental Ailment Chance lines)
  {
    pattern: /^\+?(\d+(?:\.\d+)?)% (?:(increased|reduced) )?chance to inflict Elemental Ailments(?: (?:if|while|against|for|per) .+)?$/i,
    build: (m, src) => {
      const { baseLine, tags } = parseConditionalSuffix(m[0]);
      if (!/Elemental Ailments$/i.test(baseLine)) return [];
      const { type, value } = m[2] ? signedVal(m[1]!, m[2]) : { type: 'BASE' as const, value: Number(m[1]) };
      return elementalAilmentChance(type, value, src, tags);
    },
  },
  // Bleeding Chance on Critical Hit with Attacks/Spells
  {
    pattern: /^(\d+)% chance to inflict Bleeding on Critical Hit(?: with (Attacks|Spells))?$/i,
    build: (m, src) => {
      const flags =
        m[2]?.toLowerCase() === 'attacks'
          ? ModFlag.Attack
          : m[2]?.toLowerCase() === 'spells'
            ? ModFlag.Spell
            : 0;
      return [
        {
          ...mkMod('BleedChance', 'BASE', Number(m[1]), src, flags),
          tags: [{ type: 'Condition', var: 'CriticalStrike' }],
        },
      ];
    },
  },
  // Entropic Incarnation: "Minions gain 10% of Physical Damage as Chaos Damage"
  {
    pattern: /^Minions gain (\d+)% of (Physical|Fire|Cold|Lightning|Elemental) Damage as (?:Extra )?(Fire|Cold|Lightning|Chaos|Physical) Damage$/i,
    build: (m, src) => [
      mkMod(`Minion${m[2]}DamageGainAs${m[3]}`, 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion),
    ],
  },
  // Pinpoint Shot: "Attacks gain increased Accuracy Rating equal to their Critical Hit Chance"
  {
    pattern: /^Attacks gain increased Accuracy Rating equal to their Critical Hit Chance$/i,
    build: (_, src) => [mkMod('AccuracyFromCritChance', 'FLAG', true, src, ModFlag.Attack)],
  },
  // Non-ascendancy Unholy Might triggers (PoB 2 ModParser.lua:4692, 5505)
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
    pattern: /^Gain Unholy Might during Flask effect$/i,
    build: (_, src) => [
      {
        ...mkMod('Condition:UnholyMight', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'UsingFlask' }],
      },
    ],
  },
  // Left / Right Equipped Ring bonus effect (PoB 2 ModParser.lua:5012)
  {
    pattern: /^(\d+)% (increased|reduced) bonuses? gained from (left|right) Equipped Ring$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const stat = m[3]!.toLowerCase() === 'left' ? 'Ring1Effect' : 'Ring2Effect';
      return [mkMod(stat, type, value, src)];
    },
  },
  // Fortified Location: "10% increased Attack Damage / Armour and Evasion Rating per Summoned Totem in your Presence"
  {
    pattern: /^(\d+)% (increased|reduced) (Attack Damage|Armour and Evasion Rating) per Summoned Totem(?: in your Presence)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const isAtk = m[3]!.toLowerCase().startsWith('attack');
      return [
        {
          ...mkMod(isAtk ? 'Damage' : 'ArmourAndEvasion', type, value, src, isAtk ? ModFlag.Attack : 0),
          tags: [{ type: 'Multiplier', var: 'ActiveTotem' }],
        },
      ];
    },
  },
  // Bonded Runic Ward & Spell Crit Armour Break (PoE 2 Idol / Rune Bonded mods)
  {
    pattern: /^Break Armour on Critical Hit with Spells equal to (\d+)% of Physical Damage dealt$/i,
    build: (m, src) => [mkMod('SpellCritBreakArmourPct', 'BASE', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^Gain (\d+)% of maximum Life as Extra maximum Runic Ward$/i,
    build: (m, src) => [mkMod('LifeGainAsWard', 'BASE', Number(m[1]), src)],
  },
  // Wave 4P: Blood Mage / Unique Chaos Gain per Life Cost & Additional Life Cost
  {
    pattern: /^Skills gain (\d+)% of Damage as (?:Extra )?(Physical|Fire|Cold|Lightning|Chaos) Damage per (\d+) Life Cost$/i,
    build: (m, src) => [
      {
        ...mkMod(`DamageGainAs${m[2]}`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'PerStat', stat: 'LifeCost', div: Number(m[3]) }],
      },
    ],
  },
  {
    pattern: /^Non-Channelling Spells cost an additional (\d+)% of your maximum Life$/i,
    build: (m, src) => [mkMod('NonChannellingSpellLifeCostPct', 'BASE', Number(m[1]), src)],
  },
  // Casting Cascade (PoB 2 ConfigOptions.lua:1439)
  {
    pattern: /^(\d+)% (increased|reduced) Cast Speed for each different Spell you(?:'ve| have) Cast in the last (?:\d+|eight) seconds$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('Speed', type, value, src, ModFlag.Cast),
          tags: [{ type: 'Multiplier', var: 'NonInstantSpellCastRecently' }],
        },
      ];
    },
  },
  // One with the Storm: Quarterstaff Skills consuming Power Charges count as +1 (ModParser.lua:5677-5678)
  {
    pattern: /^Quarterstaff Skills that consume Power Charges count as consuming an additional Power Charge$/i,
    build: (_, src) => [
      mkMod('QuarterstaffSkillsConsumeAdditionalPowerCharge', 'FLAG', true, src),
      {
        ...mkMod('Multiplier:ExtraConsumablePowerCharges', 'BASE', 1, src, ModFlag.Attack),
        tags: [{ type: 'Condition', var: 'UsingStaff|UsingQuarterstaff' }],
      },
    ],
  },
  // Totem Area of Effect / Mighty Trunk
  {
    pattern: /^(\d+)% (increased|reduced) Area of Effect for Skills used by Totems$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('AreaOfEffect', type, value, src, 0, KeywordFlag.Totem)];
    },
  },
  // Boon of the Beast (Shapeshift to Human Spell Damage ramp)
  {
    pattern: /^When you Shapeshift to Human form, gain (\d+)% increased Spell Damage per second you were Shapeshifted, up to a maximum of (\d+)%, for \d+ seconds$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell),
        tags: [
          { type: 'Condition', var: 'ShapeshiftedToHumanRecently' },
          {
            type: 'Multiplier',
            var: 'SecondsShapeshifted',
            limit: Number(m[2]),
            limitTotal: true,
          } as unknown as ModTag,
        ],
      },
    ],
  },
  // Invigorating Archon & Catalysis
  {
    pattern: /^Archon Buffs also grant \+(\d+)% to all Elemental Resistances$/i,
    build: (m, src) => [
      {
        ...mkMod('ElementalResist', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'ArchonBuff' }],
      },
    ],
  },
  {
    pattern: /^Archon Buffs also grant (\d+)% increased Movement Speed$/i,
    build: (m, src) => [
      {
        ...mkMod('MovementSpeed', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'ArchonBuff' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% of Physical Damage from Hits taken as Damage of a Random Element$/i,
    build: (m, src) => [mkMod('PhysicalDamageTakenAsRandomElement', 'BASE', Number(m[1]), src)],
  },
  // Wave 4Q: Demolitionist (split 2-line & single-line), Penetrate (split 2-line & single-line), Engineered Blaze, Marked for Death, Splitting Ground, Critical Weakness, Intimidate
  {
    pattern: /^Gain (\d+)% of Damage as Extra (Fire|Cold|Lightning|Chaos|Physical) Damage for(?: every different Grenade fired in the past \d+ seconds)?$/i,
    build: (m, src) => [
      {
        ...mkMod(`DamageGainAs${m[2]}`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'DifferentGrenadeFired' }],
      },
    ],
  },
  {
    pattern: /^(?:Attacks using your Weapons have Added Physical Damage equal )?to (\d+)% of the Accuracy Rating on the Weapon$/i,
    build: (m, src) => [mkMod('WeaponAccuracyAsAddedPhysPct', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Area of Effect for Attacks per Enemy you(?:'ve| have) Ignited in the (?:last|past) \d+ seconds,\s*up to (\d+)%$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('AreaOfEffect', type, value, src, ModFlag.Attack),
          tags: [
            {
              type: 'Multiplier',
              var: 'EnemyIgnitedRecently',
              limit: Number(m[3]),
              limitTotal: true,
            } as unknown as ModTag,
          ],
        },
      ];
    },
  },
  {
    pattern: /^Culling Strike against Enemies you Mark$/i,
    build: (_, src) => [
      {
        ...mkMod('CullingStrike', 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'EnemyMarked' }],
      },
    ],
  },
  {
    pattern: /^Skills which create Fissures have an? (\d+)% chance to create an additional Fissure$/i,
    build: (m, src) => [mkMod('AdditionalFissureChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Critical Hits with Spells apply (\d+) Stacks? of Critical Weakness$/i,
    build: (m, src) => [
      mkMod('ApplyCriticalWeaknessOnSpellCrit', 'BASE', Number(m[1]), src, ModFlag.Spell),
      mkMod('ApplyCriticalWeakness', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^(\d+)% chance to Intimidate Enemies for \d+ seconds on Hit$/i,
    build: (m, src) => [mkMod('ChanceToIntimidateOnHit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% of Evasion Rating also grants Elemental Damage reduction$/i,
    build: (m, src) => [mkMod('EvasionAsEleReductionPct', 'BASE', Number(m[1]), src)],
  },
  // Wave 4R: PoE 2 Exposure sources (PoB 2 CalcPerform.lua:188-190 hasExposureSource) & utility semantic flags
  {
    pattern: /^Hits that Heavy Stun inflict (Fire|Cold|Lightning) Exposure$/i,
    build: (m, src) => [mkMod(`${m[1]}ExposureChance`, 'BASE', 100, src)],
  },
  {
    pattern: /^(\d+)% chance to inflict Exposure on Hit$/i,
    build: (m, src) =>
      exposureElements().map(el => mkMod(el + 'ExposureChance', 'BASE', Number(m[1]), src)),
  },
  {
    pattern: /^(\d+)% chance to inflict (Fire|Cold|Lightning) Exposure on (?:Critical )?Hit$/i,
    build: (m, src) => [mkMod(`${m[2]}ExposureChance`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Skills have (\d+)% chance to not remove (Charges|Elemental Infusions) but still count as consuming them$/i,
    build: (m, src) => [
      mkMod(
        m[2]!.toLowerCase().includes('infusion') ? 'ChanceToNotRemoveInfusions' : 'ChanceToNotRemoveCharges',
        'BASE',
        Number(m[1]),
        src,
      ),
    ],
  },
  {
    pattern: /^Break (\d+)% of Armour on (Heavy Stunning|Pinning) an Enemy$/i,
    build: (m, src) => [
      mkMod(
        m[2]!.toLowerCase().startsWith('pin') ? 'ArmourBreakOnPinPct' : 'ArmourBreakOnHeavyStunPct',
        'BASE',
        Number(m[1]),
        src,
      ),
    ],
  },
  // Wave 4T: Chronomancer Apex of the Moment, Now and Again, Infusion limits
  {
    pattern: /^Enemies in your Presence are Slowed by (\d+)%$/i,
    build: (m, src) => [
      mkMod('EnemyActionSpeed', 'INC', -Number(m[1]), src),
      mkMod('Condition:EnemySlowed', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^(Cascadable|Repeatable) Spells have (\d+)% chance to (Echo|Repeat)$/i,
    build: (m, src) => [
      mkMod(
        m[3]!.toLowerCase() === 'echo' ? 'SpellEchoChance' : 'SpellRepeatChance',
        'BASE',
        Number(m[2]),
        src,
        ModFlag.Spell,
      ),
    ],
  },
  {
    pattern: /^\+(\d+) to maximum (Fire|Cold|Lightning) Infusions?$/i,
    build: (m, src) => [mkMod(`Max${m[2]}Infusions`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot gain Spirit from Equipment$/i,
    build: (_, src) => [mkMod('NoSpiritFromEquipment', 'FLAG', true, src)],
  },
  // Falcon Dive (PoB 2 ModParser.lua:1620): "1% increased Attack Speed per 400 Accuracy Rating, up to 20%"
  {
    pattern: /^(\d+)% (increased|reduced) (Attack|Cast) Speed per (\d+) Accuracy Rating(?:,\s*up to (\d+)%)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const flags = m[3]!.toLowerCase() === 'attack' ? ModFlag.Attack : ModFlag.Cast;
      const tag = m[5]
        ? ({
            type: 'PerStat',
            stat: 'Accuracy',
            div: Number(m[4]),
            limit: Number(m[5]),
            limitTotal: true,
          } as unknown as ModTag)
        : ({ type: 'PerStat', stat: 'Accuracy', div: Number(m[4]) } as ModTag);
      return [{ ...mkMod('Speed', type, value, src, flags), tags: [tag] }];
    },
  },
  // Shield / Block Fire Gain: "Gain 1% of damage as Fire damage per 1% Chance to Block"
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of (?:(Physical|Fire|Cold|Lightning|Elemental) )?[Dd]amage as (?:[Ee]xtra )?(Fire|Cold|Lightning|Chaos|Physical) [Dd]amage per (\d+)%? Chance to Block$/i,
    build: (m, src) => {
      const from = m[2]
        ? `${m[2].charAt(0).toUpperCase()}${m[2].slice(1).toLowerCase()}DamageGainAs`
        : 'DamageGainAs';
      const to = `${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}`;
      return [
        {
          ...mkMod(`${from}${to}`, 'BASE', Number(m[1]), src),
          tags: [{ type: 'PerStat', stat: 'BlockChance', div: Number(m[4]) }],
        },
      ];
    },
  },
  // Molten Carapace (Tree:51868): "+2% to Maximum Fire Resistance while Ignited"
  {
    pattern: /^\+(\d+)% to Maximum (Fire|Cold|Lightning|Chaos) Resistance while Ignited$/i,
    build: (m, src) => [
      {
        ...mkMod(`${m[2]}ResistMax`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'Ignited' }],
      },
    ],
  },
  // Flurry / Unarmed Area: "20% increased Area of Effect while Unarmed"
  {
    pattern: /^(\d+)% (increased|reduced) Area of Effect while Unarmed$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('AreaOfEffect', type, value, src),
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        },
      ];
    },
  },
  // PoisonStacksMax additional PoE 2 phrasings (Overwhelming Toxicity / Stacking Toxins / Building Toxins also handled by modParser.ts)
  {
    pattern: /^\+(\d+) to Maximum (?:number of )?Poisons?(?: you can inflict)?(?: on an Enemy)?$/i,
    build: (m, src) => [
      mkMod('PoisonCanStack', 'FLAG', true, src),
      mkMod('PoisonStacksMax', 'BASE', Number(m[1]), src),
    ],
  },
  {
    pattern: /^Double Maximum Poison Stacks$/i,
    build: (_, src) => [
      mkMod('PoisonCanStack', 'FLAG', true, src),
      mkMod('PoisonStacksMax', 'MORE', 100, src),
    ],
  },

  // =========================================================================
  // 4d. Wave 4N PoE 2 Mechanics (ElementalGainAs, Esh's Radiance, Price of Power,
  //     Bestial Rage, Yoke of Suffering, Foe Song)
  // =========================================================================

  // Glaciation (Tree:41972), Wands/Focuses/Staves: "Gain X% of Elemental Damage as Extra Fire/Cold/Lightning/Chaos Damage"
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Elemental Damage as Extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => {
      const dest = `${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1).toLowerCase()}`;
      return [mkMod(`ElementalDamageGainAs${dest}`, 'BASE', Number(m[1]), src)];
    },
  },
  // Esh's Radiance & single-element extra gain: "Gain X% of Lightning/Fire/Cold Damage as Extra Chaos/..."
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of (Fire|Cold|Lightning) Damage as Extra (Fire|Cold|Lightning|Chaos|Physical) Damage$/i,
    build: (m, src) => {
      const from = `${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1).toLowerCase()}`;
      const to = `${m[3]!.charAt(0).toUpperCase()}${m[3]!.slice(1).toLowerCase()}`;
      return [mkMod(`${from}DamageGainAs${to}`, 'BASE', Number(m[1]), src)];
    },
  },
  // Price of Power (Tree:2516 & Prospero's Coin): "Spells [which do not already consume Power Charges] consume a Power Charge if able to deal X% more Damage"
  {
    pattern: /^Spells (?:which do not already consume Power Charges )?consume a Power Charge if able to deal (\d+)% more Damage$/i,
    build: (m, src) => [mkMod('PriceOfPowerSpellMore', 'BASE', Number(m[1]), src)],
  },
  // Bestial Rage (Tree:10873): "Every 10 Rage also grants 12% increased Physical Damage"
  {
    pattern: /^Every (\d+) Rage also grants (\d+)% increased (?:(Physical|Fire|Cold|Lightning|Chaos|Elemental|Attack|Spell) )?Damage$/i,
    build: (m, src) => {
      const div = Number(m[1]);
      const val = Number(m[2]);
      const scope = (m[3] ?? '').toLowerCase();
      const flags =
        scope === 'attack' ? ModFlag.Attack : scope === 'spell' ? ModFlag.Spell : 0;
      const statName =
        scope === 'physical' ||
        scope === 'fire' ||
        scope === 'cold' ||
        scope === 'lightning' ||
        scope === 'chaos' ||
        scope === 'elemental'
          ? `${scope.charAt(0).toUpperCase()}${scope.slice(1)}Damage`
          : 'Damage';
      return [
        {
          ...mkMod(statName, 'INC', val, src, flags),
          tags: [{ type: 'PerStat', stat: 'Rage', div }],
        },
      ];
    },
  },
  // Yoke of Suffering / PoE 2 phrasing: "Enemies take X% increased Damage for each type of Ailment you have inflicted on them"
  {
    pattern: /^Enemies take (\d+)% increased Damage for each type of (?:Elemental )?Ailment (?:you have inflicted on|affecting|on) them$/i,
    build: (m, src) => [
      { ...mkMod('EnemyDamageTakenPerAilmentType', 'BASE', Number(m[1]), src), target: 'player' },
    ],
  },
  // Foe Song / Fire-transform unique/desecrated staff modifier
  {
    pattern: /^Transforms all Cold and Lightning modifiers on (?:this|the) item into equivalent Fire modifiers$/i,
    build: (_, src) => [mkMod('ItemTransformsColdLightToFire', 'FLAG', true, src)],
  },
  // Gemling Legionnaire (Gem Studded) & Unnatural Resilience: Support Gem color count thresholds (CalcSetup.lua:2571-2573)
  {
    pattern: /^(\d+)% increased Maximum Life if you have at least (\d+) Red Support Gems Socketed$/i,
    build: (m, src) => [
      {
        ...mkMod('Life', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: `MultiplierThreshold:RedSupportGems:${m[2]}` }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Maximum Mana if you have at least (\d+) Blue Support Gems Socketed$/i,
    build: (m, src) => [
      {
        ...mkMod('Mana', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: `MultiplierThreshold:BlueSupportGems:${m[2]}` }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Movement Speed if you have at least (\d+) Green Support Gems Socketed$/i,
    build: (m, src) => [
      {
        ...mkMod('MovementSpeed', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: `MultiplierThreshold:GreenSupportGems:${m[2]}` }],
      },
    ],
  },
  {
    pattern: /^\+(\d+)% to Maximum (Fire|Cold|Lightning) Resistance if you have at least (\d+) (Red|Green|Blue) Support Gems Socketed$/i,
    build: (m, src) => {
      const colorVar =
        m[4]!.toLowerCase() === 'red'
          ? 'RedSupportGems'
          : m[4]!.toLowerCase() === 'green'
            ? 'GreenSupportGems'
            : 'BlueSupportGems';
      return [
        {
          ...mkMod(`${m[2]}ResistMax`, 'BASE', Number(m[1]), src),
          tags: [{ type: 'Condition', var: `MultiplierThreshold:${colorVar}:${m[3]}` }],
        },
      ];
    },
  },
  // Grand Spectrum Spirit jewel: "2% increased Spirit per socketed Grand Spectrum"
  {
    pattern: /^(\d+)% increased Spirit per socketed Grand Spectrum$/i,
    build: (m, src) => [
      {
        ...mkMod('Spirit', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'GrandSpectrum' }],
      },
    ],
  },
  // Warbringer Turtle Charm / Block cap & Shield Base Block overrides
  {
    pattern: /^Maximum Block [Cc]hance is (\d+)%$/i,
    build: (m, src) => [mkMod('BlockChanceMax', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Gain (\d+)% Base Chance to Block from Equipped (?:(?:Tower|Crest|Round) )?Shield instead of the (?:(?:Tower|Crest|Round) )?Shield's value$/i,
    build: (m, src) => [mkMod('ShieldBlockChanceOverride', 'OVERRIDE', Number(m[1]), src)],
  },
  // PoE 2 ES bypass & Mana regeneration overrides (e.g. Heavy Buffer, Eternal Youth / Lich / Blood Magic)
  {
    pattern: /^(\d+)% of Damage taken bypasses Energy Shield$/i,
    build: (m, src) => [mkMod('DamageTakenBypassesES', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^No inherent Mana Regeneration$/i,
    build: (_, src) => [mkMod('NoInherentManaRegen', 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Regenerate Mana equal to (\d+(?:\.\d+)?)% of maximum Life per second|Regenerate Mana per second equal to (\d+(?:\.\d+)?)% of maximum Life)$/i,
    build: (m, src) => [{
      ...mkMod('ManaRegen', 'BASE', 1, src),
      tags: [{ type: 'PercentStat', stat: 'Life', percent: Number(m[1] ?? m[2]) }],
    }],
  },
  // Wave 4V: Open Weakness presence speed, Lich Eternal Life, Rage regeneration & Armour defend rules
  {
    pattern: /^(\d+)% increased Movement Speed while an enemy with an Open Weakness is in your Presence$/i,
    build: (m, src) => [
      {
        ...mkMod('MovementSpeed', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'OpenWeaknessEnemyPresence|EnemyHasOpenWeakness|EnemyOpenWeakness' }],
      },
    ],
  },
  {
    pattern: /^Your Life cannot change while you have Energy Shield$/i,
    build: (_, src) => [mkMod('LifeCannotChangeWhileES', 'FLAG', true, src)],
  },
  {
    pattern: /^No Inherent loss of Rage$/i,
    build: (_, src) => [mkMod('NoInherentRageLoss', 'FLAG', true, src)],
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?)% of your maximum Rage per second$/i,
    build: (m, src) => [mkMod('RageRegenPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Increases and Reductions to Mana Regeneration Rate also apply to Rage Regeneration Rate$/i,
    build: (_, src) => [mkMod('ManaRegenAppliesToRageRegen', 'FLAG', true, src)],
  },
  // Wave 4W: "Gain X% of Maximum Mana/Life/Energy Shield as Armour/Evasion" (e.g. Chronomancer Comet Armour +550)
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of [Mm]aximum (Mana|Life|Energy Shield) as (Armour|Evasion(?: Rating)?)$/i,
    build: (m, src) => {
      const fromRaw = m[2]!.toLowerCase();
      const toRaw = m[3]!.toLowerCase();
      const fromStat = fromRaw === 'energy shield' ? 'EnergyShield' : fromRaw === 'life' ? 'Life' : 'Mana';
      const toStat = toRaw.startsWith('evasion') ? 'Evasion' : 'Armour';
      return [
        {
          ...mkMod(toStat, 'BASE', Number(m[1]) / 100, src),
          tags: [{ type: 'PerStat', stat: fromStat, div: 1 }],
        },
      ];
    },
  },
  // Wave 4W: Flat added damage to Unarmed (Melee) Hits / Attacks (e.g. Hollow Palm gloves/rings)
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
  // Wave 4X: Chronomancer Now and Again (0_2), Shock reapply, Infinite Curse, Unlimited Totems & Enemy Unlucky mods
  {
    pattern: /^Skills have (\d+)% chance to not consume a Cooldown when used$/i,
    build: (m, src) => [mkMod('ChanceToNotConsumeCooldown', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance on Consuming a Shock on an Enemy to reapply it$/i,
    build: (m, src) => [mkMod('ChanceToReapplyShockOnConsume', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Your Curses have infinite Duration$/i,
    build: (_, src) => [mkMod('InfiniteCurseDuration', 'FLAG', true, src)],
  },
  {
    pattern: /^Unlimited number of Summoned Totems$/i,
    build: (_, src) => [mkMod('UnlimitedTotems', 'FLAG', true, src)],
  },
  {
    pattern: /^Enemy Critical Hit Chance against you is Unlucky$/i,
    build: (_, src) => [
      mkMod('EnemyUnluckyCrit', 'FLAG', true, src),
      mkMod('EnemyCritChanceUnlucky', 'FLAG', true, src),
    ],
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
  // Wave 6C: Archon Crit (Exhaust All Power), Crossbow Ammo/Reload (Efficient Loading, Reusable Ammunition, Loads an additional bolt), Culling Threshold (Cull the Hordes)
  {
    pattern: /^Archon Buffs also grant (\d+)% increased Critical Damage Bonus$/i,
    build: (m, src) => [
      {
        ...mkMod('CritMultiplier', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'Archon' }],
      },
    ],
  },
  {
    pattern: /^Archon Buffs also grant (\d+)% increased Critical Hit Chance$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'Archon' }],
      },
    ],
  },
  {
    pattern: /^Loads an additional bolt$/i,
    build: (_, src) => [mkMod('CrossbowBoltCount', 'BASE', 1, src)],
  },
  {
    pattern: /^(\d+)% chance when you Reload a Crossbow to be immediate$/i,
    build: (m, src) => [mkMod('CrossbowInstantReloadChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Bolts fired by Crossbow Attacks have (\d+)% chance to not(?: expend Ammunition if you've Reloaded Recently)?$/i,
    build: (m, src) => [
      {
        ...mkMod('CrossbowNoConsumeAmmoChance', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'ReloadedRecently' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Culling Strike Threshold against Rare or Unique Enemies$/i,
    build: (m, src) => [
      {
        ...mkMod('CullPercent', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Area of Effect of Aftershocks(?: you create yourself)?$/i,
    build: (m, src) => [mkMod('AftershockAreaOfEffect', 'INC', Number(m[1]), src, ModFlag.Area)],
  },
  // Wave 6F: High-frequency PoE 2 0.5 / wegame-cn semantic flags & mods (197-build sweep)
  {
    pattern: /^All Mage's Legacies have (\d+)% increased effect per duplicate Mage's Legacy you have$/i,
    build: (m, src) => [mkMod('MagesLegacyEffectPerDuplicate', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Legacy of (Amethyst|Basalt|Bismuth|Diamond|Gold|Granite|Jade|Quicksilver|Ruby|Sapphire|Silver|Stibnite|Sulphur|Topaz)$/i,
    build: (m, src) => [mkMod(`MagesLegacy:${m[1]!.charAt(0).toUpperCase()}${m[1]!.slice(1).toLowerCase()}`, 'FLAG', true, src)],
  },
  {
    pattern: /^(?:Other )?Idols socketed in this item gain the benefits of their Bonded modifiers$/i,
    build: (_, src) => [mkMod('IdolsGainBondedModifiers', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased effect of Socketed (?:Augment )?Items$/i,
    build: (m, src) => [mkMod('SocketedItemsEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased effect of Socketed Runes$/i,
    build: (m, src) => [mkMod('SocketedRunesEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Effect of (Suffix|Prefix)(?: Modifiers|es)$/i,
    build: (m, src) => [
      mkMod(
        m[2]!.toLowerCase() === 'suffix' ? 'ItemSuffixEffect' : 'ItemPrefixEffect',
        'INC',
        Number(m[1]),
        src,
      ),
    ],
  },
  {
    pattern: EXPLICIT_RESISTANCE_MAGNITUDE,
    build: (m, src) => [mkMod('ExplicitResistanceModMagnitude', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Explicit (Physical|Fire|Cold|Lightning|Elemental Damage|Chaos|Mana|Speed|Critical) Modifier magnitudes$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const tagKey = m[3]!.split(/\s+/).map(capFirst).join('');
      return [mkMod(`Explicit${tagKey}ModMagnitude`, type, value, src)];
    },
  },
  {
    pattern: /^Reflects (?:opposite|your other) Ring$/i,
    build: (_, src) => [mkMod('ReflectsOppositeRing', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased bonuses gained from Equipped Rings$/i,
    build: (m, src) => [mkMod('EquippedRingBonusEffect', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Your Critical (?:Hit|Strike) Chance cannot be Rerolled$/i,
    build: (_, src) => [mkMod('CritChanceCannotBeRerolled', 'FLAG', true, src)],
  },
  {
    pattern: emptyCharmEffectPattern,
    build: (m, src) => [{ ...mkMod('CharmEffect', 'INC', Number(m[1] ?? m[2] ?? m[3]), src), tags: [
      { type: 'ActorCondition', actor: 'player' }, { type: 'PerStat', stat: 'EmptyCharms', div: 1 },
    ] }],
  },
  {
    pattern: /^Chance to Block Damage is Lucky$/i,
    build: (_, src) => ['BlockChance', 'ProjectileBlockChance', 'SpellBlockChance', 'SpellProjectileBlockChance']
      .map(stat => mkMod(`${stat}IsLucky`, 'FLAG', true, src)),
  },
  {
    pattern: /^(?:(Enemies in your Presence) Resist Elemental Damage based on their Lowest (?:Elemental )?Resistance|Enemy Elemental Resistances are equal to their lowest Elemental Resistance)$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyResistLowestElement', 'FLAG', true, src),
        ...(m[1] ? { tags: [{ type: 'Condition' as const, var: 'EnemyInPresence' }] } : {}),
      },
    ],
  },
  {
    pattern: /^Allies in your Presence Regenerate (\d+(?:\.\d+)?)% of their Maximum Life per second$/i,
    build: (m, src) => [mkMod('AllyLifeRegenPercent', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to gain Onslaught on Killing Hits with this Weapon$/i,
    build: (m, src) => [mkMod('OnslaughtOnKillChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Spell Hits Gain (\d+)% of Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage per Curse on target$/i,
    build: (m, src) => {
      const elem = m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1).toLowerCase();
      return [
        {
          ...mkMod(`DamageGainAs${elem}`, 'BASE', Number(m[1]), src, ModFlag.Spell | ModFlag.Hit),
          tags: [{ type: 'Multiplier', var: 'CurseOnEnemy' }],
        },
      ];
    },
  },
  {
    pattern: /^Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by (\d+)%$/i,
    build: (m, src) => [mkMod('ElementalExposureOnHit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions gain (\d+)% of their Physical Damage as Extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => {
      const elem = m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1).toLowerCase();
      return [mkMod(`MinionPhysicalDamageGainAs${elem}`, 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion)];
    },
  },
  {
    pattern: /^(\d+)% increased Movement Speed per (\d+) Spirit(?:, up to a maximum of (\d+)%)?$/i,
    build: (m, src) => [
      {
        ...mkMod('MovementSpeed', 'INC', Number(m[1]), src),
        tags: [
          {
            type: 'PerStat',
            stat: 'Spirit',
            div: Number(m[2]),
            ...(m[3] ? { limit: Number(m[3]) } : {}),
          },
        ],
      },
    ],
  },
  {
    pattern: /^\+(\d+)% of Armour also applies to Chaos Damage$/i,
    build: (m, src) => [mkMod('ArmourAppliesToChaosDamage', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You are considered on Low Life while at (\d+)% of maximum Life or below instead$/i,
    build: (m, src) => [mkMod('LowLifePercentage', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemies take (\d+)% increased Damage for each Elemental Ailment type among(?: your Ailments on them)?$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyDamageTaken', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'EnemyElementalAilmentCount' }],
      },
    ],
  },
  // Wave 6G: poe2-regression-bugs semantic flags & mods
  {
    pattern: /^Grants (\d+) Rage on Hit$/i,
    build: (m, src) => [mkMod('RageOnHit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Cannot Leech Mana$/i,
    build: (_, src) => [mkMod('CannotLeechMana', 'FLAG', true, src)],
  },
  {
    pattern: /^Maim on Critical Hit$/i,
    build: (_, src) => [mkMod('MaimOnCrit', 'FLAG', true, src)],
  },
  {
    pattern: /^Can't use Body Armour$/i,
    build: (_, src) => [mkMod('DisablesSlot:Body Armour', 'FLAG', true, src)],
  },
  {
    pattern: /^This item gains bonuses from Socketed Items as though it was a Body Armour$/i,
    build: (_, src) => [mkMod('SocketedItemsAsBodyArmour', 'FLAG', true, src)],
  },
  {
    pattern: /^Your speed is unaffected by Slows$/i,
    build: (_, src) => [mkMod('ActionSpeedCannotBeReducedBelowBase', 'FLAG', true, src)],
  },
  {
    pattern: /^Lightning damage from Hits Contributes to Electrocution Buildup$/i,
    build: (_, src) => [mkMod('LightningDamageContributesToElectrocution', 'FLAG', true, src)],
  },
  {
    pattern: /^Physical damage from Hits Contributes to Chill Magnitude and Freeze Buildup$/i,
    build: (_, src) => [mkMod('PhysicalDamageContributesToChillAndFreeze', 'FLAG', true, src)],
  },
  {
    pattern: /^Attacks consume an Endurance Charge to Critically Hit$/i,
    build: (_, src) => [mkMod('AttacksConsumeEnduranceChargeToCrit', 'FLAG', true, src)],
  },
  // Wave 6H: PoE 2 0_1/0_2/0_3 tree wording parity (`increased Effect of ...` / `Magnitude of ...`)
  {
    pattern: /^(\d+)% increased Effect of Arcane Surge on you per (\d+) maximum Mana$/i,
    build: (m, src) => [
      {
        ...mkMod('ArcaneSurgeEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'PerStat', stat: 'Mana', div: Number(m[2]) }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Effect of Arcane Surge on you per (?:ten percent|(\d+)%) missing Mana$/i,
    build: (m, src) => [
      {
        ...mkMod('ArcaneSurgeEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'PerStat', stat: 'MissingManaPercent', div: m[2] ? Number(m[2]) : 10 }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Magnitude of Unholy Might Buffs you grant per (\d+) maximum Mana$/i,
    build: (m, src) => [
      {
        ...mkMod('UnholyMightEffect', 'INC', Number(m[1]), src),
        tags: [{ type: 'PerStat', stat: 'Mana', div: Number(m[2]) }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased effect of (Sorcery Ward|Incision)$/i,
    build: (m, src) => [mkMod(`${m[2]!.replace(/\s+/g, '')}Effect`, 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Magnitude of Daze$/i,
    build: (m, src) => [mkMod('DazeMagnitude', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% increased Magnitude of Impales inflicted with Spells$/i,
    build: (m, src) => [mkMod('ImpaleEffect', 'INC', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^(\d+)% increased Magnitude of Ailments you inflict against Marked Enemies$/i,
    build: (m, src) => [
      {
        ...mkMod('AilmentMagnitude', 'INC', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'EnemyMarked' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% increased Magnitude of Bleeding you inflict against (Enemies affected by Incision|Pinned Enemies)$/i,
    build: (m, src) => [
      {
        ...mkMod('BleedingMagnitude', 'INC', Number(m[1]), src),
        tags: /pinned/i.test(m[2]!)
          ? [{ type: 'Condition', var: 'EnemyPinned' }]
          : [{ type: 'MultiplierThreshold', var: 'IncisionStack', threshold: 1 } as unknown as ModTag],
      },
    ],
  },
  // Wave 6I: Veil of the Night, Rathpith Globe, Presence Ally aura mods, Rare/Unique Attack Damage
  {
    pattern: /^You have no Elemental Resistances$/i,
    build: (_, src) => [mkMod('ZeroElementalResistances', 'FLAG', true, src)],
  },
  {
    pattern: /^Non-Channelling Spells deal (\d+)% increased Damage per (\d+) maximum (Life|Mana)$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell),
        tags: [
          { type: 'Condition', var: 'Channelling', neg: true },
          { type: 'PerStat', stat: m[3]!.toLowerCase() === 'life' ? 'Life' : 'Mana', div: Number(m[2]) },
        ],
      },
    ],
  },
  {
    pattern: /^Non-Channelling Spells have (\d+)% increased Critical (?:Hit|Strike) Chance per (\d+) maximum (Life|Mana)$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'INC', Number(m[1]), src, ModFlag.Spell),
        tags: [
          { type: 'Condition', var: 'Channelling', neg: true },
          { type: 'PerStat', stat: m[3]!.toLowerCase() === 'life' ? 'Life' : 'Mana', div: Number(m[2]) },
        ],
      },
    ],
  },
  {
    pattern: /^Non-Channelling Spells have \+(\d+(?:\.\d+)?)% to Critical (?:Hit|Strike) Chance per (\d+) maximum (Life|Mana)$/i,
    build: (m, src) => [
      {
        ...mkMod('CritChance', 'BASE', Number(m[1]), src, ModFlag.Spell),
        tags: [
          { type: 'Condition', var: 'Channelling', neg: true },
          { type: 'PerStat', stat: m[3]!.toLowerCase() === 'life' ? 'Life' : 'Mana', div: Number(m[2]) },
        ],
      },
    ],
  },
  {
    pattern: /^Allies in your Presence deal (\d+)% increased Damage$/i,
    build: (m, src) => [mkMod('AllyDamage', 'INC', Number(m[1]), src, 0, KeywordFlag.Minion)],
  },
  {
    pattern: /^Allies in your Presence have (\d+)% increased Critical (?:Hit|Strike) Chance$/i,
    build: (m, src) => [mkMod('AllyCritChance', 'INC', Number(m[1]), src, 0, KeywordFlag.Minion)],
  },
  {
    pattern: /^Allies in your Presence deal (\d+) to (\d+) additional Attack (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => {
      const elem = m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1).toLowerCase();
      return [
        mkMod(`Ally${elem}Min`, 'BASE', Number(m[1]), src, ModFlag.Attack, KeywordFlag.Minion),
        mkMod(`Ally${elem}Max`, 'BASE', Number(m[2]), src, ModFlag.Attack, KeywordFlag.Minion),
      ];
    },
  },
  {
    pattern: /^(\d+)% increased Attack Damage against Rare or Unique Enemies$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Attack),
        tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
      },
    ],
  },
  // Wave 6J: Unparsed PoE 2 5.2%-9.5% build item lines
  {
    pattern: /^Hits Break (\d+) Armour$/i,
    build: (m, src) => [mkMod('ArmourBreakOnHit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Inflicts (Fire|Cold|Lightning) Exposure when this Weapon Fully Breaks Armour$/i,
    build: (m, src) => {
      const elem = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
      return [mkMod(`Inflicts${elem}ExposureOnFullArmourBreak`, 'FLAG', true, src)];
    },
  },
  {
    pattern: /^Recover (\d+)% of your maximum (Life|Mana) when an Enemy dies in your Presence$/i,
    build: (m, src) => [mkMod(`${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1).toLowerCase()}OnKillPercent`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Spells fire Projectiles in a circle$/i,
    build: (_, src) => [mkMod('SpellProjectilesInCircle', 'FLAG', true, src)],
  },
  {
    pattern: /^Mana Recovery from Regeneration is also applied to Runic Ward$/i,
    build: (_, src) => [mkMod('ManaRegenAppliesToRunicWard', 'FLAG', true, src)],
  },
  // Wave 6N: Watchtowers (Tree:5580), Molten Carapace (Tree:51868), Overheating Blow (Tree:42390)
  {
    pattern: /^Each Totem applies (\d+)% (increased|reduced) Damage taken to Enemies in their Presence$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('EnemyDamageTaken', type, value, src),
          tags: [{ type: 'Multiplier', var: 'TotemsSummoned' }],
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) (Armour|Evasion(?: Rating)?|Energy Shield) while Ignited$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const stat =
        m[3]!.toLowerCase().startsWith('armour')
          ? 'Armour'
          : m[3]!.toLowerCase().startsWith('evasion')
            ? 'Evasion'
            : 'EnergyShield';
      return [
        {
          ...mkMod(stat, type, value, src),
          tags: [{ type: 'Condition', var: 'Ignited' }],
        },
      ];
    },
  },
  {
    pattern: /^Gain (\d+)% of (Physical|Fire|Cold|Lightning|Elemental) Damage as Extra (Fire|Cold|Lightning|Chaos|Physical) Damage against Heavy Stunned Enemies$/i,
    build: (m, src) => {
      const from = m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1).toLowerCase();
      const to = m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1).toLowerCase();
      return [
        {
          ...mkMod(`${from}DamageGainAs${to}`, 'BASE', Number(m[1]), src),
          tags: [{ type: 'Condition', var: 'EnemyHeavyStunned' }],
        },
      ];
    },
  },
  // Wave 7A: PoE 2 Shard-B tree rules (Consumed Charge Recently defence + Gemling Integrated Efficiency)
  {
    pattern: /^(\d+)% (increased|reduced) (Armour|Evasion(?: Rating)?|Energy Shield) if you've consumed an? (Power|Frenzy|Endurance) Charge Recently$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      const stat =
        m[3]!.toLowerCase().startsWith('armour')
          ? 'Armour'
          : m[3]!.toLowerCase().startsWith('evasion')
            ? 'Evasion'
            : 'EnergyShield';
      const charge = m[4]!.charAt(0).toUpperCase() + m[4]!.slice(1).toLowerCase();
      return [
        {
          ...mkMod(stat, type, value, src),
          tags: [{ type: 'Condition', var: `Consumed${charge}ChargeRecently` }],
        },
      ];
    },
  },
  {
    pattern: /^Skills (?:deal|have) (\d+)% (increased|reduced) (Damage|Skill Speed|Critical Hit Chance) per Connected (Red|Green|Blue) Support Gem$/i,
    build: (m, src) => {
      const { value } = signedVal(m[1]!, m[2]!);
      const statLower = m[3]!.toLowerCase();
      const stat = statLower === 'damage' ? 'SkillDamageIncreasedPerRedSupport'
        : statLower === 'skill speed' ? 'SkillSpeedIncreasedPerGreenSupport'
        : 'SkillCritChanceIncreasedPerBlueSupport';
      return [mkMod(stat, 'FLAG', value, src)];
    },
  },
  // Wave 7C: Smith of Kitava Body Armour grants (Dedication to Kitava, Flowing Metal, Heatproofing)
  {
    pattern: /^Body Armour grants \+(\d+)% of Armour also applies to (Chaos|Elemental) Damage$/i,
    build: (m, src) => {
      const dmgType = m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1).toLowerCase();
      return [{ ...mkMod(`ArmourAppliesTo${dmgType}Damage`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'ItemCondition', itemSlot: 'Body Armour', rarityCond: 'NORMAL' }] }];
    },
  },
  {
    pattern: /^Body Armour grants Unaffected by Damaging Ailments$/i,
    build: (_, src) => [{ ...mkMod('UnaffectedByDamagingAilments', 'FLAG', true, src),
        tags: [{ type: 'ItemCondition', itemSlot: 'Body Armour', rarityCond: 'NORMAL' }] }],
  },
  // Wave 7D: Remaining PoE 2 Bonded rune modifiers
  {
    pattern: /^(\d+)% chance to gain an additional random Charge when you gain a Charge$/i,
    build: (m, src) => [mkMod('AdditionalRandomChargeOnGainChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Leeches (\d+(?:\.\d+)?)% of maximum Life when you Cast a Spell$/i,
    build: (m, src) => [mkMod('LifeLeechOnSpellCastPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance for Damage of Enemies Hitting you to be Unlucky$/i,
    build: (m, src) => [mkMod('EnemyDamageUnluckyChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Guard gained$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('GuardGained', type, value, src)];
    },
  },
  {
    pattern: /^(\d+)% (increased|reduced) Runic Ward Regeneration Rate if you've dealt a Critical Hit Recently$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('WardRegen', type, value, src),
          tags: [{ type: 'Condition', var: 'CritRecently' }],
        },
      ];
    },
  },
  {
    pattern: /^Temporary Minion Skills have \+(\d+) to Limit of Minions summoned$/i,
    build: (m, src) => [mkMod('ActiveMinionLimit', 'BASE', Number(m[1]), src, 0, KeywordFlag.Minion)],
  },
  // Wave 7E: Sacred Flow, Wyvern's Breath, Melting Flames, Controlled Chaos
  {
    pattern: /^\+(\d+) to Spirit for each of your empty Charm slots$/i,
    build: (m, src) => [
      {
        ...mkMod('Spirit', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'EmptyCharmSlot' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Elemental Ailment Application if you have Shapeshifted to an Animal form Recently$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return elementalAilmentChance(type, value, src, [{ type: 'Condition', var: 'ShapeshiftedToAnimalRecently' }]);
    },
  },
  {
    pattern: /^Enemies Ignited by you permanently take (\d+)% increased Fire Damage for each second they have ever been Ignited by you, up to a maximum of (\d+)%$/i,
    build: (m, src) => [
      {
        ...mkMod('EnemyFireDamageTaken', 'INC', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'EnemyIgnitedSeconds', limit: Number(m[2]), limitTotal: true } as ModTag],
      },
    ],
  },
  {
    pattern: /^Maximum Volatility is (\d+)$/i,
    build: (m, src) => [mkMod('VolatilityMax', 'OVERRIDE', Number(m[1]), src)],
  },
  // Temporalis: "Skills have -2.03 seconds to Cooldown" (PoB2 CalcOffence.lua:417-426)
  {
    pattern: /^Skills have ([+-]?\d+(?:\.\d+)?) seconds? to Cooldown$/i,
    build: (m, src) => [mkMod('CooldownRecoveryFromTemporalis', 'BASE', Number(m[1]), src)],
  },
  // Wave 7G: Top PoE 2 corpus combat/defence rules (Blade Catcher, Reactive Growth, Grasping Wounds, Sanguimancy, Barrier of Venarius, Polished Iron, Projectile Bulwark, Immunities)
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
  {
    pattern: /^Defend with (\d+)% of Armour while not on Low Energy Shield$/i,
    build: (m, src) => [
      {
        ...mkMod('ArmourDefendPct', 'MAX', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'LowEnergyShield', neg: true }],
      },
    ],
  },
  {
    pattern: /^Defend with (\d+)% of Armour while you have Energy Shield$/i,
    build: (m, src) => [
      {
        ...mkMod('ArmourDefendPct', 'MAX', Number(m[1]), src),
        tags: [{ type: 'Condition', var: 'HaveEnergyShield' }],
      },
    ],
  },
  {
    pattern: /^Defend with (\d+)% of Armour$/i,
    build: (m, src) => [mkMod('ArmourDefendPct', 'MAX', Number(m[1]), src)],
  },
  {
    pattern: /^Convert (\d+(?:\.\d+)?)% of maximum Life to twice as much Armour per (\d+(?:\.\d+)?)% (?:Maximum )?Chaos Resistance above 0%$/i,
    build: (m, src) => {
      const lifePct = Number(m[1]);
      const perRes = Math.max(1e-6, Number(m[2]));
      const ratio = lifePct / perRes;
      return [
        mkMod('LifeConvertToArmourPerChaosResAbove0', 'BASE', ratio, src),
        mkMod('LifeGainAsArmourPerChaosResAbove0', 'BASE', ratio, src),
      ];
    },
  },
  {
    pattern: /^Damage over Time cannot bypass your Energy Shield$/i,
    build: (_, src) => [mkMod('DotCannotBypassES', 'FLAG', true, src)],
  },
  {
    pattern: /^Immune to (Hinder|Maim)$/i,
    build: (m, src) => [mkMod(`Avoid${m[1]!.charAt(0).toUpperCase()}${m[1]!.slice(1).toLowerCase()}`, 'BASE', 100, src)],
  },
  {
    pattern: /^(\d+)% less Damage taken of each Elemental Damage Type per matching Adaptation$/i,
    build: (m, src) => [
      {
        ...mkMod('ElementalDamageTaken', 'MORE', -Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'Adaptation' }],
      },
    ],
  },
  {
    pattern: /^(\d+)% of Life Loss from Hits is prevented, then that much Life is lost over (\d+) seconds instead$/i,
    build: (m, src) => [mkMod('LifeLossFromHitsPreventedPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Skills gain a Base Life Cost equal to Base Mana Cost$/i,
    build: (_, src) => [mkMod('SkillsGainBaseLifeCostEqualToManaCost', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain additional Stun Threshold equal to (\d+)% of Item Armour on Equipped Armour Items$/i,
    build: (m, src) => [mkMod('StunThresholdFromArmourPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Grants (\d+) additional Skill Slots?$/i,
    build: (m, src) => [mkMod('AdditionalSkillSlots', 'BASE', Number(m[1]), src)],
  },
  // =========================================================================
  // 5. PoE 2 Skill-Specific & Tag Gem Level Scaling (+X to Level of all <SkillName|Nova|...> Skills)
  // =========================================================================
  // Bolstering / Motoric / Neurological Implants (Tree:32952 / 63259 / 37397)
  {
    pattern: /^\+(\d+) to Level of all Skills with an? (Strength|Dexterity|Intelligence) requirement$/i,
    build: (m, src) => [mkMod(`GemLevel:${m[2]!.toLowerCase()}`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to Level of (?:all )?([A-Za-z][A-Za-z', -]*?) (?:Skill Gems?|Skills?)$/i,
    build: (m, src) => {
      const rawKey = m[2]!.trim().toLowerCase().replace(/\s+/g, '+');
      return [mkMod(`GemLevel:${rawKey}`, 'BASE', Number(m[1]), src)];
    },
  },
  // =========================================================================
  // 6. PoE 2 1.0 Item, Unique, Rune, Charm & Mechanics Coverage (Task W4)
  // =========================================================================
  {
    pattern: /^Skills have \+(\d+) to Limit$/i,
    build: (m, src) => [mkMod('SkillLimit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^\+(\d+) to Limit for ([A-Za-z ]+?) Skills$/i,
    build: (m, src) => {
      const tag = m[2]!.trim();
      const lower = tag.toLowerCase();
      const skillTag: ModTag =
        lower === 'elemental'
          ? { type: 'SkillType', skillType: 'Fire', skillTypeList: ['Fire', 'Cold', 'Lightning'] }
          : { type: 'SkillType', skillType: capFirst(tag) };
      return [{ ...mkMod('SkillLimit', 'BASE', Number(m[1]), src), tags: [skillTag] }];
    },
  },
  {
    pattern: /^([A-Za-z ]+?) Skills have \+(\d+) to Limit(?: of Minions summoned)?$/i,
    build: (m, src) => {
      const tag = m[1]!.trim();
      const stat = /Minions summoned$/i.test(m[0]!) ? 'ActiveMinionLimit' : 'SkillLimit';
      return [{ ...mkMod(stat, 'BASE', Number(m[2]), src), tags: [{ type: 'SkillType', skillType: capFirst(tag) }] }];
    },
  },
  {
    pattern: /^Sealed Skills have \+(\d+) to maximum Seals$/i,
    build: (m, src) => [mkMod('MaxUnleashSeals', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Loads (\d+) additional bolts?$/i,
    build: (m, src) => [mkMod('CrossbowBoltCount', 'BASE', Number(m[1]), src, ModFlag.Crossbow)],
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% (?:of )?Life Recovery from Flasks also applies to Runic Ward$/i,
    build: (m, src) => [mkMod('LifeFlaskRecoveryAppliesToWard', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Convert (\d+(?:\.\d+)?)% of maximum Energy Shield to maximum Divinity$/i,
    build: (m, src) => [mkMod('EsConvertToDivinity', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Skills Cost Divinity instead of Mana or Life$/i,
    build: (_, src) => [mkMod('CostDivinityInsteadOfManaOrLife', 'FLAG', true, src)],
  },
  {
    pattern: /^Engage applies Parried on Hit(?: while in (?:your )?(Main|Off)[-\s]Hand)?$/i,
    build: (m, src) => [
      {
        ...mkMod('EngageAppliesParriedOnHit', 'FLAG', true, src),
        ...(m[1] ? { tags: [{ type: 'Condition', var: `${capFirst(m[1])}Hand` }] } : {}),
      },
    ],
  },
  {
    pattern: /^(?:Hits do not remove the Parried Debuff|All Hits count as Consuming the Parried Debuff)(?: while in (?:your )?(Main|Off)[-\s]Hand)?$/i,
    build: (m, src) => [
      {
        ...mkMod(/do not remove/i.test(m[0]!) ? 'HitsDoNotRemoveParried' : 'AllHitsConsumeParried', 'FLAG', true, src),
        ...(m[1] ? { tags: [{ type: 'Condition', var: `${capFirst(m[1])}Hand` }] } : {}),
      },
    ],
  },
  {
    pattern: /^Charms use no Charges$/i,
    build: (_, src) => [mkMod('CharmsUseNoCharges', 'FLAG', true, src)],
  },
  {
    pattern: /^Abyssal Wasting also applies -(\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/i,
    build: (m, src) => [
      {
        ...mkMod(`Enemy${capFirst(m[2]!)}Resist`, 'BASE', -Number(m[1]), src),
        target: 'enemy' as const,
        tags: [{ type: 'Condition', var: 'EnemyAbyssalWasting' }],
      },
    ],
  },
  {
    pattern: /^Abyssal Wasting you inflict also prevents targets from (dealing Critical Hits|inflicting Elemental Ailments)$/i,
    build: (m, src) => [
      mkMod(/Critical/i.test(m[1]!) ? 'AbyssalWastingPreventsCrits' : 'AbyssalWastingPreventsEleAilments', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Targets affected by Abyssal Wasting you inflict are (Blinded|Debilitated|Hindered)$/i,
    build: (m, src) => [
      {
        ...mkMod(`Enemy${capFirst(m[1]!)}`, 'FLAG', true, src),
        tags: [{ type: 'Condition', var: 'EnemyAbyssalWasting' }],
      },
    ],
  },
  {
    pattern: /^Inflict (.+) on Hit$/i,
    build: (m, src) => {
      const condition = poe2HitCondition(m[1]!);
      return condition ? [mkMod(`${condition}OnHit`, 'FLAG', true, src, ModFlag.Hit)] : [];
    },
  },
  {
    pattern: /^-(\d+)% to (Fire|Cold|Lightning|Chaos) Resistance while (.+)$/i,
    build: (m, src) => {
      const condition = poe2HitCondition(m[3]!);
      return condition ? [{ ...mkMod(`Enemy${capFirst(m[2]!)}Resist`, 'BASE', -Number(m[1]), src),
        target: 'enemy', tags: [{ type: 'Condition', var: `Enemy${condition}` }] }] : [];
    },
  },
  {
    pattern: /^Skills from Corrupted Gems have (\d+)% of Mana Costs Converted to Life Costs$/i,
    build: (m, src) => ['ManaCostConvertToLife', 'SkillManaCostConvertToLifeCost'].map(name => ({
      ...mkMod(name, 'BASE', Number(m[1]), src),
      tags: [{ type: 'Condition', var: 'CorruptedGem' }],
    })),
  },
  {
    pattern: /^Skills Gain (\d+(?:\.\d+)?)% of Mana Cost as Extra Life Cost$/i,
    build: (m, src) => [mkMod('ManaCostGainAsLifeCost', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Skills reserve (\d+)% (less|more|reduced|increased) Spirit$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [mkMod('SpiritReserved', type, value, src)];
    },
  },
  {
    pattern: /^Skills Cost \+(\d+) Rage$/i,
    build: (m, src) => [mkMod('RageCost', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemies in your Presence Gain (\d+)% of (?:their )?(?:(Physical|Fire|Cold|Lightning|Chaos) )?Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => [
      {
        ...mkMod(`Enemy${dmgModName(m[2])}GainAs${capFirst(m[3]!)}`, 'BASE', Number(m[1]), src),
        target: 'enemy' as const,
        tags: [enemyCondition('EnemyInPresence')],
      },
    ],
  },
  {
    pattern: /^Every second, inflicts Critical Weakness on enemies in your Presence for (\d+) seconds?$/i,
    build: (m, src) => [mkMod('CriticalWeaknessInPresenceDuration', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Apply (\d+) Critical Weakness to Enemies when Consuming a Mark on them$/i,
    build: (m, src) => [mkMod('CriticalWeaknessOnConsumeMark', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(?:Attacks )?Gain (\d+(?:\.\d+)?)% of [Dd]amage as Extra [Dd]amage of a random Element(?: per Rune Socketed in Equipped Items)?$/i,
    build: (m, src) => {
      const val = Number(m[1]) / 3;
      const flags = /^Attacks/i.test(m[0]!) ? ModFlag.Attack : 0;
      const tags: ModTag[] = /per Rune/i.test(m[0]!) ? [{ type: 'Multiplier', var: 'SocketedRune' }] : [];
      return (['Fire', 'Cold', 'Lightning'] as const).map((el) => ({
        ...mkMod(`DamageGainAs${el}`, 'BASE', val, src, flags),
        ...(tags.length ? { tags } : {}),
      }));
    },
  },
  {
    pattern: /^Attacks have Added maximum (Lightning|Fire|Cold|Physical|Chaos) Damage equal to (\d+(?:\.\d+)?)% of maximum Mana$/i,
    build: (m, src) => [
      {
        ...mkMod(`${capFirst(m[1]!)}Max`, 'BASE', 1, src, ModFlag.Attack),
        tags: [{ type: 'PercentStat', stat: 'Mana', percent: Number(m[2]) }],
      },
    ],
  },
  {
    pattern: /^Gain (Physical|Fire|Cold|Lightning|Chaos) Thorns [Dd]amage equal to (\d+(?:\.\d+)?)% of your maximum Mana$/i,
    build: (m, src) => ['Min', 'Max'].map((bound) => ({
      ...mkMod(`Thorns${capFirst(m[1]!)}${bound}`, 'BASE', 1, src),
      tags: [{ type: 'PercentStat', stat: 'Mana', percent: Number(m[2]) }],
    })),
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% of your current Energy Shield is added to your Armour for determining your Physical Damage Reduction from Armour$/i,
    build: (m, src) => [mkMod('EsAddedToArmourForPdrPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Defend against Hits as though you had (\d+)% more Armour per 1% current Energy Shield$/i,
    build: (m, src) => [mkMod('MoreArmourPerCurrentEsPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Physical Damage Reduction from Armour is based on your combined Armour and Evasion Rating$/i,
    build: (_, src) => [mkMod('ArmourPdrUsesCombinedArmourAndEvasion', 'FLAG', true, src)],
  },
  {
    pattern: /^Evasion Rating from Equipped Helmet, Gloves and Boots is doubled$/i,
    build: (_, src) => [
      mkMod('EvasionFromHelmet', 'MORE', 100, src),
      mkMod('EvasionFromGloves', 'MORE', 100, src),
      mkMod('EvasionFromBoots', 'MORE', 100, src),
    ],
  },
  {
    pattern: /^(\d+) Passive Skill Points become Weapon Set Skill Points$/i,
    build: (m, src) => [mkMod('WeaponSetPassivePoints', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Allocates (\d+) Sinister Jewel sockets?$/i,
    build: (m, src) => [mkMod('SinisterJewelSockets', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Benefits from consuming (Frenzy|Power|Endurance) Charges for your Skills have (\d+)% chance to be doubled$/i,
    build: (m, src) => [mkMod(`Double${capFirst(m[1]!)}ChargeBenefitChance`, 'BASE', Number(m[2]), src)],
  },
  {
    pattern: /^(?:Bow Attacks consume \d+% of your maximum Life Flask Charges if possible to deal added Physical damage equal to (\d+)% of Flask's Life Recovery amount|弓[类類]攻[击擊][尽儘]量消耗最大生命[药藥][剂劑]充能的\s*\d+%[，,]\s*附加相[当當][于於][药藥][剂劑]生命回[复復]量\s*(\d+)%\s*的物理[伤傷]害)$/i,
    build: (m, src) => ['PhysicalMin', 'PhysicalMax'].map(name => ({
      ...mkMod(name, 'BASE', 1, src, ModFlag.Attack | ModFlag.Bow),
      tags: [{ type: 'PercentStat', stat: 'LifeFlaskRecovery', percent: Number(m[1] ?? m[2]) }],
    })),
  },
  {
    pattern: /^Strength can satisfy other Attribute Requirements of Melee Weapons and Melee Skills$/i,
    build: (_, src) => [mkMod('StrengthSatisfiesMeleeAttrReqs', 'FLAG', true, src)],
  },
  {
    pattern: /^Attribute Requirements of Gems can be satis(?:fi|if)ed by your highest Attribute$/i,
    build: (_, src) => [mkMod('GemAttrReqsUseHighestAttribute', 'FLAG', true, src)],
  },
  {
    pattern: /^Can Attack as though using an? (One Handed Mace|Quarterstaff) while both of your hand slots are empty$/i,
    build: (m, src) => [mkMod(/Quarterstaff/i.test(m[1]!) ? 'HollowPalmQuarterstaff' : 'UnarmedCountsAs1HMace', 'FLAG', true, src)],
  },
  {
    pattern: /^Unarmed Attacks that would use an Equipped (One Hand Mace|Quarterstaff)'s damage use this Item's damage$/i,
    build: (_, src) => [mkMod('UnarmedUsesItemDamage', 'FLAG', true, src, ModFlag.Attack)],
  },
  {
    pattern: /^Stun Threshold is based on (?:(\d+)% of )?(?:your )?Energy Shield instead of Life$/i,
    build: (m, src) => [mkMod('StunThresholdFromEsInsteadPct', 'BASE', Number(m[1] ?? 100), src)],
  },
  {
    pattern: /^Life that would be lost by taking Damage is instead Reserved$/i,
    build: (_, src) => [mkMod('LifeLossReservedInstead', 'FLAG', true, src)],
  },
  {
    pattern: /^When taking damage from Hits, (\d+)% of Life Loss is prevented, then (\d+)% of Life Loss prevented this way is Lost over (\d+) seconds$/i,
    build: (m, src) => [mkMod('LifeLossFromHitsPreventedPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^You can equip a Focus while wielding a Staff$/i,
    build: (_, src) => [mkMod('CanEquipFocusWithStaff', 'FLAG', true, src)],
  },
  {
    pattern: /^You can Socket (an|\d+) additional cop(?:y|ies) of each Lineage Support Gem, in different Skills$/i,
    build: (m, src) => [mkMod('ExtraLineageSupportCopies', 'BASE', m[1]!.toLowerCase() === 'an' ? 1 : Number(m[1]), src)],
  },
  {
    pattern: /^Modifiers to (Maximum )?Fire Resistance also grant (?:Maximum )?Cold and Lightning Resistance(?: at (\d+)% of their value)?$/i,
    build: (m, src) => [mkMod(m[1] ? 'FireMaxResAppliesToColdLightning' : 'FireResAppliesToColdLightningPct', 'BASE', Number(m[2] ?? 100), src)],
  },
  {
    pattern: /^Modifiers to Maximum Block Chance instead apply to Maximum Resistances$/i,
    build: (_, src) => [mkMod('MaxBlockAppliesToMaxRes', 'FLAG', true, src)],
  },
  {
    pattern: /^Modifiers to Claw (Attack Speed|Critical Hit Chance|Damage) also apply to Unarmed (?:Attack Speed|Critical Hit Chance|Attack Damage) with Melee Skills$/i,
    build: (m, src) => [mkMod(`Claw${m[1]!.replace(/\s+/g, '')}AppliesToUnarmed`, 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% of Damage with Werewolf and Ice Fragment Skills Converted to (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => {
      const target = capFirst(m[2]!);
      const eligible = { type: 'SkillType', skillType: 'Wolf|IceFragment' } as const;
      return ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'].filter(from => from !== target).flatMap(from => {
        const mod = mkMod(from + 'DamageConvertTo' + target, 'BASE', Number(m[1]), src);
        // Stormhunt has the wolf gem tag but lacks the Wolf skill type. Keep the
        // fallback disjoint in case its authoritative skill types are updated.
        return [
          { ...mod, tags: [eligible] },
          { ...mod, tags: [{ type: 'SkillId' as const, skillId: 'poe2_stormhunt' }, { ...eligible, neg: true }] },
        ];
      });
    },
  },
  {
    pattern: /^(Sword|Bear) Skills Convert (\d+)% of Physical Damage to (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => [
      {
        ...mkMod(`PhysicalDamageConvertTo${capFirst(m[3]!)}`, 'BASE', Number(m[2]), src, /^Sword/i.test(m[1]!) ? ModFlag.Sword : 0),
        ...(/^Bear/i.test(m[1]!) ? { tags: [{ type: 'SkillType', skillType: 'Bear' }] } : {}),
      },
    ],
  },
  {
    pattern: /^(Cold|Fire|Lightning|Chaos) Damage from Hits (?:also )?Contributes to (?:Flammability and Ignite Magnitudes|Shock Chance|Freeze Buildup|Electrocute Buildup)(?: instead of .+)?$/i,
    build: (m, src) => [mkMod(`${capFirst(m[1]!)}ContributesToAlternateAilment`, 'FLAG', true, src)],
  },
  {
    pattern: /^Elemental Damage from Hits Contributes to Flammability, Ignite, and Chill Magnitudes, Freeze Buildup, and Shock Chance$/i,
    build: (_, src) => [
      mkMod('AllDamageContributesToChill', 'FLAG', true, src),
      mkMod('AllDamageContributesToFreeze', 'FLAG', true, src),
      mkMod('AllDamageContributesToShock', 'FLAG', true, src),
      mkMod('AllDamageContributesToIgnite', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Cannot Regenerate Mana if you haven't dealt a Critical Hit Recently$/i,
    build: (_, src) => [{ ...mkMod('NoManaRegen', 'FLAG', true, src), tags: [{ type: 'Condition', var: 'CritRecently', neg: true }] }],
  },
  {
    pattern: /^Targets can be affected by two of your Chills at the same time$/i,
    build: (_, src) => [mkMod('MaxChillStacks', 'BASE', 1, src)],
  },
  {
    pattern: /^Your Chills can Slow targets by up to a maximum of (\d+)%$/i,
    build: (m, src) => [mkMod('ChillMaxEffect', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Unwithered enemies are Withered for (\d+) seconds when they enter your Presence$/i,
    build: (_, src) => [mkMod('Condition:EnemyWithered', 'FLAG', true, src)],
  },
  {
    pattern: /^Sorcery Ward's Barrier can also take Physical and Chaos Damage from Hits$/i,
    build: (_, src) => [mkMod('SorceryWardTakesPhysAndChaos', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Cold damage as Extra Fire damage per 1% Chill Magnitude on enemy$/i,
    build: (m, src) => [
      {
        ...mkMod('ColdDamageGainAsFire', 'BASE', Number(m[1]), src),
        tags: [{ type: 'Multiplier', var: 'EnemyChillEffect' }],
      },
    ],
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Unarmed Damage as extra (Fire|Cold|Lightning|Chaos) damage per (\d+) (Strength|Dexterity|Intelligence)$/i,
    build: (m, src) => [
      {
        ...mkMod(`DamageGainAs${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src),
        tags: [
          { type: 'Condition', var: 'Unarmed' },
          { type: 'PerStat', stat: attrCode(m[4]!), div: Number(m[3]) },
        ],
      },
    ],
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Physical Damage as Extra Damage of each Element per Spirit Charge$/i,
    build: (m, src) => (['Fire', 'Cold', 'Lightning'] as const).map((el) => ({
      ...mkMod(`PhysicalDamageGainAs${el}`, 'BASE', Number(m[1]), src),
      tags: [{ type: 'Multiplier', var: 'SpiritCharge' }],
    })),
  },
  {
    pattern: /^(\d+(?:\.\d+)?) Rage Regenerated for every (\d+(?:\.\d+)?) Mana Regeneration per Second$/i,
    build: (m, src) => [
      {
        ...mkMod('RageRegen', 'BASE', Number(m[1]), src),
        tags: [{ type: 'PerStat', stat: 'ManaRegen', div: Number(m[2]) }],
      },
    ],
  },
  {
    pattern: /^Attacks cost an additional (\d+(?:\.\d+)?)% of your maximum Mana$/i,
    build: (m, src) => [mkMod('AttackAdditionalManaCostPct', 'BASE', Number(m[1]), src, ModFlag.Attack)],
  },
  {
    pattern: /^Bleeding you inflict deals (Fire|Cold|Lightning|Chaos) Damage instead of Physical Damage$/i,
    build: (m, src) => [mkMod(`BleedingDeals${capFirst(m[1]!)}Damage`, 'FLAG', true, src)],
  },
  {
    pattern: /^Deal no Non-Elemental Damage$/i,
    build: (_, src) => [
      mkMod('DealNoPhysical', 'FLAG', true, src),
      mkMod('DealNoChaos', 'FLAG', true, src),
    ],
  },
  {
    pattern: /^Enemies Chilled by your Hits increase damage taken by Chill Magnitude$/i,
    build: (_, src) => [
      {
        ...mkMod('DamageTaken', 'INC', 1, src),
        target: 'enemy' as const,
        tags: [
          { type: 'Multiplier', var: 'EnemyChillEffect' },
          { type: 'Condition', var: 'EnemyChilled' },
        ],
      },
    ],
  },
  {
    pattern: /^Enemies take (\d+)% increased Elemental Damage from your Hits for each Withered you have inflicted on them$/i,
    build: (m, src) => [
      {
        ...mkMod('ElementalDamageTaken', 'INC', Number(m[1]), src, ModFlag.Hit),
        target: 'enemy' as const,
        tags: [{ type: 'Multiplier', var: 'WitheredStack' }],
      },
    ],
  },
  {
    pattern: /^Hits ignore Enemy Monster (Fire|Cold|Lightning|Elemental) Resistance while you are (Ignited|Chilled|Frozen|Shocked)$/i,
    build: (m, src) => [
      {
        ...mkMod(`HitsIgnore${capFirst(m[1]!)}Res`, 'FLAG', true, src, ModFlag.Hit),
        tags: [{ type: 'Condition', var: capFirst(m[2]!) }],
      },
    ],
  },
  {
    pattern: /^Hits that Heavy Stun Enemies have Culling Strike$/i,
    build: (_, src) => [mkMod('CullingStrikeOnHeavyStun', 'FLAG', true, src, ModFlag.Hit)],
  },
  {
    pattern: /^Hits with this Weapon Shock Enemies as though dealing (\d+)% more Damage$/i,
    build: (m, src) => [mkMod('ShockAsThoughDealingMore', 'MORE', Number(m[1]), src, ModFlag.Hit)],
  },
  {
    pattern: /^Always Poison on Hit(?: against Cursed Enemies| with this weapon)?$/i,
    build: (m, src) => [
      {
        ...mkMod('PoisonChance', 'BASE', 100, src, ModFlag.Hit),
        ...(/Cursed/i.test(m[0]!) ? { tags: [{ type: 'Condition', var: 'EnemyCursed' }] } : {}),
      },
    ],
  },
  {
    pattern: /^Dazes on Hit$/i,
    build: (_, src) => [mkMod('DazeChance', 'BASE', 100, src, ModFlag.Hit)],
  },
  {
    pattern: /^Poison Cursed Enemies on hit$/i,
    build: (_, src) => [
      { ...mkMod('PoisonChance', 'BASE', 100, src, ModFlag.Hit), tags: [{ type: 'Condition', var: 'EnemyCursed' }] },
    ],
  },
  {
    pattern: /^Curse Enemies with ([A-Za-z ]+?) on (Hit|Block)$/i,
    build: (m, src) => [mkMod(`CurseOn${capFirst(m[2]!)}`, 'LIST', m[1]!.trim(), src)],
  },
  {
    pattern: /^(?:(\d+)% chance to )?Shock Attackers for (\d+) seconds on Block$/i,
    build: (m, src) => [mkMod('ShockOnBlockChance', 'BASE', Number(m[1] ?? 100), src)],
  },
  {
    pattern: /^Permanently Intimidate enemies on Block$/i,
    build: (_, src) => [mkMod('IntimidateOnBlock', 'FLAG', true, src)],
  },
  {
    pattern: /^Warcries Debilitate Enemies$/i,
    build: (_, src) => [mkMod('WarcryDebilitatesEnemies', 'FLAG', true, src, 0, KeywordFlag.Warcry)],
  },
  {
    pattern: /^Warcries have (\d+)% chance to Empower (\d+) additional Attacks?$/i,
    build: (m, src) => [mkMod('WarcryExtraEmpowerChance', 'BASE', Number(m[1]), src, 0, KeywordFlag.Warcry)],
  },
  {
    pattern: /^Demonflame has no maximum$/i,
    build: (_, src) => [mkMod('DemonflameNoMax', 'FLAG', true, src)],
  },
  {
    pattern: /^Immobilise enemies at (\d+)% buildup instead of 100%$/i,
    build: (m, src) => [mkMod('ImmobiliseThresholdPct', 'OVERRIDE', Number(m[1]), src)],
  },
  {
    pattern: /^Enemies you (?:Curse cannot Recharge Energy Shield|Mark cannot deal Critical Hits)|^Nearby Enemies cannot deal Critical Hits$/i,
    build: (m, src) => [mkMod(m[0]!.replace(/[^A-Za-z]/g, ''), 'FLAG', true, src)],
  },
  {
    pattern: /^Nearby Enemies take (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage per second$/i,
    build: (m, src) => [mkMod(`NearbyEnemy${capFirst(m[2]!)}Degen`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Bolts fired by Crossbow Attacks have (\d+)% chance to not expend Ammunition$/i,
    build: (m, src) => [mkMod('CrossbowNoAmmoConsumeChance', 'BASE', Number(m[1]), src, ModFlag.Crossbow)],
  },
  {
    pattern: /^Has (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) damage, \+(\d+) to \+(\d+) per Boss's Face Broken$/i,
    build: (m, src) => {
      const el = capFirst(m[3]!);
      return [
        { ...mkMod(`${el}Min`, 'BASE', Number(m[1]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: 'Unarmed' }] },
        { ...mkMod(`${el}Max`, 'BASE', Number(m[2]), src, ModFlag.Attack), tags: [{ type: 'Condition', var: 'Unarmed' }] },
      ];
    },
  },
  {
    pattern: /^Half of your Strength is added to your Minions$|^Companions gain your Strength$/i,
    build: (m, src) => [mkMod(/Companions/i.test(m[0]!) ? 'CompanionsGainPlayerStr' : 'MinionsGainHalfPlayerStr', 'FLAG', true, src, 0, KeywordFlag.Minion)],
  },
  {
    pattern: /^(Agony Crawler|Sentinels of Purity) deals? (\d+)% increased Damage$/i,
    build: (m, src) => [
      {
        ...mkMod('MinionDamage', 'INC', Number(m[2]), src, 0, KeywordFlag.Minion),
        tags: [{ type: 'SkillName', skillName: m[1]! }],
      },
    ],
  },
  {
    pattern: /^Mana Reservation of Herald Skills is always (\d+)%$/i,
    build: (m, src) => [
      { ...mkMod('ManaReserved', 'OVERRIDE', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Herald' }] },
    ],
  },
  {
    pattern: /^Gain the benefits of Bonded modifiers on Runes and Idols$/i,
    build: (_, src) => [mkMod('CanUseBonded', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain (\d+)% to (\d+)% increased Movement Speed at random when Hit, until Hit again$/i,
    build: (m, src) => [mkMod('MovementSpeed', 'INC', (Number(m[1]) + Number(m[2])) / 2, src)],
  },
  {
    pattern: /^Gain a Flask Charge when you deal a Critical Hit(?: while at maximum Frenzy Charges)?$/i,
    build: (m, src) => [
      {
        ...mkMod('FlaskChargeOnCritChance', 'BASE', 100, src),
        ...(/Frenzy/i.test(m[0]!) ? { tags: [{ type: 'Condition', var: 'AtMaxFrenzyCharges' }] } : {}),
      },
    ],
  },
  {
    pattern: /^Gain Arcane Surge on Hit with Spells(?: while at maximum Power Charges| if you have at least \d+ Devotion)?$/i,
    build: (m, src) => [
      {
        ...mkMod('ArcaneSurgeOnHitChance', 'BASE', 100, src, ModFlag.Spell | ModFlag.Hit),
        ...(/Power/i.test(m[0]!) ? { tags: [{ type: 'Condition', var: 'AtMaxPowerCharges' }] } : {}),
      },
    ],
  },
  {
    pattern: /^Gain (\d+) Rage after Spending a total of (\d+) Mana$/i,
    build: (m, src) => [mkMod('RageOnManaSpent', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Your Hits cannot be Evaded by Heavy Stunned Enemies$/i,
    build: (_, src) => [
      { ...mkMod('CannotBeEvaded', 'FLAG', true, src, ModFlag.Hit), tags: [{ type: 'Condition', var: 'EnemyHeavyStunned' }] },
    ],
  },
  {
    pattern: /^Your Curses have (\d+)% increased Effect if (\d+)% of Curse Duration expired$/i,
    build: (m, src) => [
      {
        ...mkMod('CurseEffect', 'INC', Number(m[1]), src, 0, KeywordFlag.Curse),
        tags: [{ type: 'Condition', var: 'CurseDurationHalfExpired' }],
      },
    ],
  },
  {
    pattern: /^Projectiles have (\d+)% chance for an additional Projectile when Forking$/i,
    build: (m, src) => [mkMod('ExtraForkProjectileChance', 'BASE', Number(m[1]), src, ModFlag.Projectile)],
  },
  {
    pattern: /^(\d+)% chance for Remnants you pick up to count as picking up an additional Remnant$/i,
    build: (m, src) => [mkMod('ExtraRemnantChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Generate (\d+) Glory when you kill an enemy$/i,
    build: (m, src) => [mkMod('GloryOnKill', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance to gain ([A-Za-z ']+) when (?:you create an Offering|your Plants Overgrow)$/i,
    build: (m, src) => [mkMod('ArchonTriggerChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance for Skills to retain (\d+)% of Glory on use$/i,
    build: (m, src) => [mkMod('GloryRetainChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Minions' Strikes have Melee Splash$/i,
    build: (_, src) => [mkMod('MinionMeleeSplash', 'FLAG', true, src, ModFlag.Melee, KeywordFlag.Minion)],
  },
  {
    pattern: /^(\d+)% of Parry Physical Damage Converted to (Fire|Cold|Lightning|Chaos) Damage$/i,
    build: (m, src) => [
      {
        ...mkMod(`PhysicalDamageConvertTo${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src),
        tags: [{ type: 'SkillType', skillType: 'Parry' }],
      },
    ],
  },
  {
    pattern: /^Modifiers to Stun Buildup apply to Freeze Buildup instead for Parry$/i,
    build: (_, src) => [mkMod('ParryStunBuildupAppliesToFreeze', 'FLAG', true, src)],
  },
  {
    pattern: /^Take (\d+) (Physical|Fire|Cold|Lightning|Chaos) [Dd]amage (?:when you Ignite an Enemy|per second(?: per Endurance Charge)?)$/i,
    build: (m, src) => [
      {
        ...mkMod(`${capFirst(m[2]!)}SelfDamage`, 'BASE', Number(m[1]), src),
        ...(/per Endurance Charge$/i.test(m[0]!) ? { tags: [{ type: 'Multiplier', var: 'EnduranceCharge' }] } : {}),
      },
    ],
  },
  {
    pattern: /^Enemies have an Accuracy Penalty against you based on Distance$/i,
    build: (_, src) => [mkMod('EnemyAccuracyPenaltyAtDistance', 'FLAG', true, src)],
  },
  {
    pattern: /^Deal (\d+)% increased Damage with Hits to Rare or Unique Enemies for each second they've ever been in your Presence(?:,\s*up to (?:a maximum of )?(\d+)%)?$/i,
    build: (m, src) => [
      {
        ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Hit),
        tags: [
          { type: 'Condition', var: 'EnemyRareOrUnique' },
          {
            type: 'Multiplier',
            var: 'EnemySecondsInPresence',
            ...(m[2] ? { limit: Number(m[2]), limitTotal: true } : {}),
          },
        ],
      },
    ],
  },
  // PoE 2 1.0 unique catalog modifiers (#2726)
  {
    pattern: /^Allocates (.+)$/i,
    build: (m, src) => [mkMod('AllocatesNotable', 'LIST', m[1]!.trim(), src)],
  },
  {
    pattern: /^(\d+)% (increased|reduced) Experience gain(?:ed)?(?: per (\d+) Player levels)?$/i,
    build: (m, src) => {
      const { type, value } = signedVal(m[1]!, m[2]!);
      return [
        {
          ...mkMod('ExperienceGain', type, value, src),
          ...(m[3] ? { tags: [{ type: 'PerStat', stat: 'Level', div: Number(m[3]) }] } : {}),
        },
      ];
    },
  },
  {
    pattern: /^(\d+)% of Damage taken during effect Recouped as (Life|Mana|Energy Shield)$/i,
    build: (m, src) => {
      const pool = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[2]!);
      return [{ ...mkMod(`${pool}Recoup`, 'BASE', Number(m[1]), src), tags: [{ type: 'Condition', var: 'UsingFlask' }] }];
    },
  },
  {
    pattern: /^(\d+)% of (Physical|Fire|Cold|Lightning|Chaos) damage you prevent when Hit Recouped as Life and Mana(?: during effect)?$/i,
    build: (m, src) => {
      const dmgType = capFirst(m[2]!);
      const val = Number(m[1]);
      const tags: ModTag[] = /during effect$/i.test(m[0]!) ? [{ type: 'Condition', var: 'UsingFlask' }] : [];
      return [
        { ...mkMod(`${dmgType}DamagePreventedLifeRecoup`, 'BASE', val, src), ...(tags.length ? { tags } : {}) },
        { ...mkMod(`${dmgType}DamagePreventedManaRecoup`, 'BASE', val, src), ...(tags.length ? { tags } : {}) },
      ];
    },
  },
  {
    pattern: /^(\d+)% of damage taken from enemies with an Open Weakness Recouped as Life$/i,
    build: (m, src) => [{ ...mkMod('LifeRecoup', 'BASE', Number(m[1]), src), tags: [enemyCondition('OpenWeakness')] }],
  },
  {
    pattern: /^Damage Blocked is Recouped as (Life|Mana|Energy Shield)$/i,
    build: (m, src) => {
      const pool = m[1]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[1]!);
      return [mkMod(`BlockedDamageRecoupedAs${pool}`, 'BASE', 100, src)];
    },
  },
  {
    pattern: /^\+(\d+)% Chance to Block per Undead Minion$/i,
    build: (m, src) => [{ ...mkMod('BlockChance', 'BASE', Number(m[1]), src), tags: [{ type: 'Multiplier', var: 'ActiveUndeadMinion' }] }],
  },
  {
    pattern: /^\+(\d+) to Armour per Undead Minion$/i,
    build: (m, src) => [{ ...mkMod('Armour', 'BASE', Number(m[1]), src), tags: [{ type: 'Multiplier', var: 'ActiveUndeadMinion' }] }],
  },
  {
    pattern: /^Gain (\d+)% of Damage as (?:Extra )?(Physical|Fire|Cold|Lightning|Chaos) Damage per Undead Minion$/i,
    build: (m, src) => [{ ...mkMod(`DamageGainAs${capFirst(m[2]!)}`, 'BASE', Number(m[1]), src), tags: [{ type: 'Multiplier', var: 'ActiveUndeadMinion' }] }],
  },
  {
    pattern: /^\+(\d+)% to Block chance per (\d+)% of maximum Mana you have$/i,
    build: (m, src) => [{ ...mkMod('BlockChance', 'BASE', Number(m[1]), src), tags: [{ type: 'PerStat', stat: 'ManaPercent', div: Number(m[2]) }] }],
  },
  {
    pattern: /^Allies in your Presence have Block Chance equal to yours$/i,
    build: (_, src) => [mkMod('AlliesShareBlockChance', 'FLAG', true, src)],
  },
  {
    pattern: /^No Movement Speed Penalty from Blocking Skills$/i,
    build: (_, src) => [mkMod('NoBlockMovementSpeedPenalty', 'FLAG', true, src)],
  },
  {
    pattern: /^Stun Threshold is Doubled while Blocking$/i,
    build: (_, src) => [{ ...mkMod('StunThreshold', 'MORE', 100, src), tags: [{ type: 'Condition', var: 'Blocking' }] }],
  },
  {
    pattern: /^Gain Fortified when you Block a Hit(?: while .+)?$/i,
    build: (_, src) => [mkMod('Condition:CanBeFortified', 'FLAG', true, src)],
  },
  {
    pattern: /^Intimidate [Ee]nemies (?:on Block for \d+ seconds|when they Hit you)$/i,
    build: (_, src) => [mkMod('EnemyIntimidateChance', 'BASE', 100, src)],
  },
  {
    pattern: /^Recover Energy Shield equal to (\d+(?:\.\d+)?)% of Armour over \d+ seconds when you Block$/i,
    build: (m, src) => [mkMod('EsRecoveryOnBlockPctArmour', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Breaks? (\d+) Armour on Hit$/i,
    build: (m, src) => [mkMod('BreakArmourOnHit', 'BASE', Number(m[1]), src, ModFlag.Hit)],
  },
  {
    pattern: /^Critical Hits Break (\d+) Armour$/i,
    build: (m, src) => [{ ...mkMod('BreakArmourOnHit', 'BASE', Number(m[1]), src, ModFlag.Hit), tags: [{ type: 'Condition', var: 'CriticalStrike' }] }],
  },
  {
    pattern: /^Your Armour cannot be Broken$/i,
    build: (_, src) => [mkMod('ArmourCannotBeBroken', 'FLAG', true, src)],
  },
  {
    pattern: /^Damage over Time bypasses your Energy Shield$/i,
    build: (_, src) => [mkMod('DotBypassesEnergyShield', 'FLAG', true, src)],
  },
  {
    pattern: /^Excess Life Recovery from Leech is applied to Energy Shield$/i,
    build: (_, src) => [mkMod('ExcessLifeLeechToEnergyShield', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain Deflection Rating equal to (\d+)% of Missing Armour$/i,
    build: (m, src) => [mkMod('DeflectionFromMissingArmourPct', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Energy Shield Recharge (?:starts on use|starts when you use a Mana Flask|is not interrupted by Damage if Recharge began Recently)$/i,
    build: (m, src) => [mkMod(/not interrupted/i.test(m[0]!) ? 'EnergyShieldRechargeUninterruptible' : 'EnergyShieldRechargeStartsOnUse', 'FLAG', true, src)],
  },
  {
    pattern: /^\+(\d+) to maximum Life per Charm$/i,
    build: (m, src) => [{ ...mkMod('Life', 'BASE', Number(m[1]), src), tags: [{ type: 'Multiplier', var: 'EquippedCharm' }] }],
  },
  {
    pattern: /^(\d+)% increased Spell Damage per (\d+) Unreserved Spirit$/i,
    // Keep the negative pool for over-reservation warnings without penalising damage.
    build: (m, src) => [{ ...mkMod('Damage', 'INC', Number(m[1]), src, ModFlag.Spell), tags: [
      { type: 'StatThreshold', stat: 'SpiritUnreserved', threshold: 0 },
      { type: 'PerStat', stat: 'SpiritUnreserved', div: Number(m[2]) },
    ] }],
  },
  {
    pattern: /^(\d+)% increased Mana Regeneration Rate per (\d+) Reserved Spirit$/i,
    build: (m, src) => [{ ...mkMod('ManaRegen', 'INC', Number(m[1]), src), tags: [{ type: 'PerStat', stat: 'SpiritReserved', div: Number(m[2]) }] }],
  },
  {
    pattern: /^Gain Tailwind on Critical Hit(?:, no more than once per second)?$/i,
    build: (_, src) => [mkMod('Condition:CanHaveTailwind', 'FLAG', true, src)],
  },
  {
    pattern: /^Has No Spirit$/i,
    build: (_, src) => [{ ...mkMod('LocalHasNoSpirit', 'FLAG', true, src), localItem: true }],
  },
  {
    pattern: /^No Mana Recovery$/i,
    build: (_, src) => [mkMod('NoManaRecovery', 'FLAG', true, src)],
  },
  {
    pattern: /^Flasks do not recover Life$/i,
    build: (_, src) => [mkMod('FlasksDoNotRecoverLife', 'FLAG', true, src)],
  },
  {
    pattern: /^Requires no charge to use$/i,
    build: (_, src) => [mkMod('FlaskRequiresNoCharges', 'FLAG', true, src)],
  },
  {
    pattern: /^Cannot be Used manually$/i,
    build: (_, src) => [mkMod('FlaskCannotBeUsedManually', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Rarity of Items Dropped by Enemies killed with a Critical Hit$/i,
    build: (m, src) => [{ ...mkMod('LootRarity', 'INC', Number(m[1]), src), tags: [{ type: 'Condition', var: 'CriticalStrike' }] }],
  },
  {
    pattern: /^(\d+)% chance to Aggravate Bleeding on Hit$/i,
    build: (m, src) => [mkMod('AggravateBleedChance', 'BASE', Number(m[1]), src, ModFlag.Hit)],
  },
  {
    pattern: /^Aggravate Bleeding on Enemies when they Enter your Presence$/i,
    build: (_, src) => [{ ...mkMod('AggravateBleed', 'FLAG', true, src), tags: [enemyCondition('EnemyInPresence')] }],
  },
  {
    pattern: /^Aggravate Bleeding on targets you Critically Hit with Attacks$/i,
    build: (_, src) => [{ ...mkMod('AggravateBleed', 'FLAG', true, src, ModFlag.Attack), tags: [{ type: 'Condition', var: 'CriticalStrike' }] }],
  },
  {
    pattern: /^Aggravate Bleeding on targets you Freeze$/i,
    build: (_, src) => [{ ...mkMod('AggravateBleed', 'FLAG', true, src), tags: [enemyCondition('Frozen')] }],
  },
  {
    pattern: /^(\d+)% increased Freeze Buildup inflicted on Parried targets$/i,
    build: (m, src) => [{ ...mkMod('FreezeBuildup', 'INC', Number(m[1]), src), tags: [enemyCondition('Parried')] }],
  },
  {
    pattern: /^(\d+)% Surpassing chance for Empowered Slams to cause an Aftershock$/i,
    build: (m, src) => [{ ...mkMod('AftershockChance', 'BASE', Number(m[1]), src),
      tags: [{ type: 'SkillType', skillType: 'Slam' }, { type: 'Condition', var: 'EmpoweredAttack|Empowered' }] }],
  },
  {
    pattern: /^Slam Skills you use yourself cause an additional Aftershock$/i,
    build: (_, src) => [{ ...mkMod('AftershockChance', 'BASE', 100, src), tags: [{ type: 'SkillType', skillType: 'Slam' }] }],
  },
  {
    pattern: /^Bolts Pierce (\d+) additional targets?$/i,
    build: (m, src) => [mkMod('PierceCount', 'BASE', Number(m[1]), src, ModFlag.Crossbow)],
  },
  {
    pattern: /^Lightning Skills Chain \+(\d+) times?$/i,
    build: (m, src) => [mkMod('ChainCount', 'BASE', Number(m[1]), src, 0, KeywordFlag.Lightning)],
  },
  {
    pattern: /^Projectile Attacks Chain an additional time$/i,
    build: (_, src) => [mkMod('ChainCount', 'BASE', 1, src, ModFlag.Attack | ModFlag.Projectile)],
  },
  {
    pattern: /^Critical Hits Impale$/i,
    build: (_, src) => [{ ...mkMod('ImpaleChance', 'BASE', 100, src, ModFlag.Hit), tags: [{ type: 'Condition', var: 'CriticalStrike' }] }],
  },
  {
    pattern: /^Hits with this Weapon Impale(?: Frozen Enemies)? (\d+) times?$/i,
    build: (m, src) => [{ ...mkMod('ImpaleHits', 'BASE', Number(m[1]), src, ModFlag.Hit), ...(/Frozen/i.test(m[0]!) ? { tags: [enemyCondition('Frozen')] } : {}) }],
  },
  {
    pattern: /^(\d+)% of Non-(Fire|Cold|Lightning) Damage is taken as (Fire|Cold|Lightning|Chaos) damage$/i,
    build: (m, src) => {
      const excluded = capFirst(m[2]!);
      const target = capFirst(m[3]!);
      const val = Number(m[1]);
      return (['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const)
        .filter((dt) => dt !== excluded && dt !== target)
        .map((dt) => mkMod(`${dt}DamageTakenAs${target}`, 'BASE', val, src));
    },
  },
  {
    pattern: /^(\d+)% increased Reservation Efficiency of Remnant Skills$/i,
    build: (m, src) => [{ ...mkMod('ReservationEfficiency', 'INC', Number(m[1]), src), tags: [{ type: 'SkillType', skillType: 'Remnant' }] }],
  },
  {
    pattern: /^(\d+)% of Melee Physical Damage taken reflected to Attacker$/i,
    build: (m, src) => [mkMod('MeleePhysicalDamageReflected', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Blind Targets when you Poison them$/i,
    build: (_, src) => [{ ...mkMod('BlindChance', 'BASE', 100, src), tags: [enemyCondition('Poisoned')] }],
  },
  {
    pattern: /^Inflict (Fire|Cold|Lightning) Exposure on Critical Hit$/i,
    build: (m, src) => [mkMod(`${capFirst(m[1]!)}ExposureOnCrit`, 'FLAG', true, src)],
  },
  {
    pattern: /^(?:You are )?(Immune to Curses|Unaffected by Curses)$/i,
    build: (m, src) => [mkMod(/^immune/i.test(m[1]!) ? 'CurseImmune' : 'UnaffectedByCurses', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Effect of Curses on you$/i,
    build: (m, src) => [mkMod('CurseEffectOnSelf', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^You are Cursed with ((?:Level \d+ )?[A-Za-z ]+(?:,? with \d+% increased Effect)?)$/i,
    build: (m, src) => [mkMod('SelfCursedWith', 'LIST', m[1]!.trim(), src)],
  },
  {
    pattern: /^(\d+)% chance for Spell Damage with Critical Hits to be Lucky$/i,
    build: (m, src) => [mkMod('SpellCritDamageLuckyChance', 'BASE', Number(m[1]), src, ModFlag.Spell)],
  },
  {
    pattern: /^(\d+)% reduced Critical Spell Damage Bonus per Critical Hit you've dealt with Spells Recently$/i,
    build: (m, src) => [{ ...mkMod('CritMultiplier', 'INC', -Number(m[1]), src, ModFlag.Spell), tags: [{ type: 'Multiplier', var: 'SpellCritsRecently' }] }],
  },
  {
    pattern: /^(\d+) to (\d+) added Physical Thorns damage per Runic Plate$/i,
    build: (m, src) => [
      { ...mkMod('ThornsPhysicalMin', 'BASE', Number(m[1]), src), tags: [{ type: 'Multiplier', var: 'RunicPlate' }] },
      { ...mkMod('ThornsPhysicalMax', 'BASE', Number(m[2]), src), tags: [{ type: 'Multiplier', var: 'RunicPlate' }] },
    ],
  },
  {
    pattern: /^(\d+)% chance to deal your Thorns Damage to Enemies you Hit with Melee Attacks$/i,
    build: (m, src) => [mkMod('ThornsOnMeleeHitChance', 'BASE', Number(m[1]), src, ModFlag.Melee)],
  },
  {
    pattern: /^You have (Divine Strikes while your Armour is Fully Broken|Executioner)$/i,
    build: (m, src) => [mkMod(/Executioner/i.test(m[1]!) ? 'Condition:Executioner' : 'Condition:DivineStrikesWhenArmourBroken', 'FLAG', true, src)],
  },
  {
    pattern: /^Enemies in your Presence have double Power$/i,
    build: (_, src) => [mkMod('EnemyDoublePowerInPresence', 'FLAG', true, src)],
  },
  {
    pattern: /^Gain (\d+) (Life|Mana) Flask Charges when you Consume a Corpse$/i,
    build: (m, src) => [mkMod(`${capFirst(m[2]!)}FlaskChargesOnConsumeCorpse`, 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^(\d+)% chance when you Reload an empty clip for that Crossbow skill to not expend Ammunition for \d+ seconds$/i,
    build: (m, src) => [mkMod('ChanceToNotConsumeAmmo', 'BASE', Number(m[1]), src, ModFlag.Crossbow)],
  },
  {
    pattern: /^Ammunition Skills load (\d+)% increased number of Bolts$/i,
    build: (m, src) => [mkMod('CrossbowLoadedBolts', 'INC', Number(m[1]), src, ModFlag.Crossbow)],
  },
  {
    pattern: /^Skills have (\d+)% chance to not expend their Cooldowns when used$/i,
    build: (m, src) => [mkMod('CooldownNotExpendedChance', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Increases and Reductions to Light Radius also apply to Ignite Magnitude$/i,
    build: (_, src) => [mkMod('LightRadiusAppliesToIgniteMagnitude', 'FLAG', true, src)],
  },
  {
    pattern: /^(\d+)% increased Desecrated Modifier magnitudes$/i,
    build: (m, src) => [mkMod('DesecratedModifierMagnitude', 'INC', Number(m[1]), src)],
  },
  {
    pattern: /^Skills which create Bells have \+(\d+) to Limit$/i,
    build: (m, src) => [mkMod('BellLimit', 'BASE', Number(m[1]), src)],
  },
  {
    pattern: /^Prevent \+(\d+)% of Damage from Deflected Hits( while you have a Magic Barrier)?$/i,
    build: (m, src) => [{ ...mkMod('DeflectDamagePrevented', 'BASE', Number(m[1]), src),
      ...(m[2] ? { tags: [{ type: 'Condition', var: 'HasMagicBarrier' }] } : {}) }],
  },
  ...POE2_V027_TRACK3_RULES,
];

// Preserve provenance for nested clauses and imported rule tables even when
// the caller has no item or passive name to supply.
export const POE2_EXTRA_MOD_RULES: readonly Poe2ParserRule[] = rules.map(({ pattern, build }) => ({
  pattern,
  build: (match, source, options) => build(match, typeof source === 'string' && source.trim() ? source : match[0], options),
}));
