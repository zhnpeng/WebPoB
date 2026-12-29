import {
  KeywordFlag,
  ModFlag,
  type GameId,
  type Mod,
  type ModTag,
  type ModType,
} from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { normalizeGemFilterTokens } from './gemBonus.js';
import {
  capFirst,
  MIDLINE_PREFIX_SCOPE_RULES,
  MIDLINE_SUFFIX_SCOPE_RULES,
  MOD_NAME_TABLE,
  remapStatNameForScope,
  STAGE1_PREFIX_RULES,
  STAGE1_SUFFIX_RULES,
  STAGE2_PREFIX_SCOPE_RULES,
  STAGE2_SUFFIX_SCOPE_RULES,
  toPascalCase,
  type ActorScope,
  type ModNameTarget,
  type SlotScope,
  type SubjectHint,
} from './compositionalModTables.js';

export interface CompositionalParseOptions {
  game?: GameId;
  allowBonded?: boolean;
  slotName?: string;
}

interface PeelState {
  stem: string;
  actorScope: ActorScope;
  subjectHint?: SubjectHint;
  flags: number;
  keywordFlags: number;
  tags: ModTag[];
  modSuffix?: 'Taken' | 'Dealt';
  slotScope?: SlotScope;
}

const POB_BRACE_TAG_RE =
  /\{(?:variant:[^}]*|range:[^}]*|tags:[^}]*|crafted|fractured|enchant|implicit|crucible|scourge|mutated|custom|exarch|eater|synthesised|veiled|[^}]*)\}/gi;

const PAREN_PROVENANCE_RE =
  /\((?:implicit|crafted|enchant|fractured|rune|desecrated|scourge|mutated|augmented|unmet|crucible|veiled|synthetic)\)/gi;

/**
 * Splits multi-line modifier entries (e.g. Keystones containing embedded `\n`)
 * into individual lines, strips PoB metadata tags (`{variant:...}`, `{range:...}`,
 * `{crafted}`, `{fractured}`, `{enchant}`, `{implicit}`, `{crucible}`, `{scourge}`,
 * `{mutated}`), resolves PoE 2 `[Key|Display]` markup -> `Display`, and normalizes
 * ZH -> EN via `normalizeStatLineToEn`.
 */
export function splitAndNormalizeModLines(rawLines: readonly string[]): string[] {
  const out: string[] = [];
  for (const entry of rawLines) {
    if (!entry) continue;
    for (const part of entry.split(/\r?\n/)) {
      const preStripped = part
        .replace(POB_BRACE_TAG_RE, '')
        .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
        .replace(PAREN_PROVENANCE_RE, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!preStripped) continue;
      const normalized = normalizeStatLineToEn(preStripped);
      if (normalized) {
        out.push(normalized);
      }
    }
  }
  return out;
}

function makeMod(
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags: number,
  keywordFlags: number,
  tags: readonly ModTag[],
): Mod {
  const mod: Mod = { name, type, value, flags, keywordFlags, source };
  if (tags.length > 0) {
    // Compositional suffix rules (", up to X%") express a total value cap (limitTotal),
    // not a raw stack count (e.g. Arcane Capacitor: 10% per 200 Mana, up to 50% total; Indigon: 25% per 200 Mana, up to 2000% total).
    mod.tags = tags.map((tag) => {
      if (
        (tag.type === 'PerStat' || tag.type === 'Multiplier') &&
        tag.limit !== undefined &&
        typeof value === 'number' &&
        value > 0
      ) {
        return { ...tag, limitTotal: true } as unknown as ModTag;
      }
      return tag;
    });
  }
  return mod;
}

function emitScopedMod(
  baseName: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  state: PeelState,
  extraFlags = 0,
  extraKeywordFlags = 0,
  extraTags: readonly ModTag[] = [],
): Mod {
  const name = remapStatNameForScope(
    baseName,
    state.actorScope,
    state.modSuffix,
    state.slotScope,
    state.subjectHint,
  );
  const combinedTags =
    extraTags.length > 0 ? [...state.tags, ...extraTags] : state.tags;
  return makeMod(
    name,
    type,
    value,
    source,
    state.flags | extraFlags,
    state.keywordFlags | extraKeywordFlags,
    combinedTags,
  );
}

// ============================================================================
// Pre-Peel Exact Keystone / Structural Patterns
// ============================================================================

function matchPrePeelStructural(line: string, source: string, game?: GameId): Mod[] | null {
  // Pool zeroing & Keystone overrides
  if (/^(?:Removes all mana|You have no Mana)$/i.test(line)) {
    return [
      makeMod('Mana', 'OVERRIDE', 0, source, 0, 0, []),
      makeMod('BloodMagic', 'FLAG', true, source, 0, 0, []),
    ];
  }
  if (/^(?:Removes all Energy Shield|You have no Energy Shield|Cannot have Energy Shield)$/i.test(line)) {
    return [makeMod('EnergyShield', 'OVERRIDE', 0, source, 0, 0, [])];
  }
  if (/^You have no Spirit$/i.test(line)) {
    return [makeMod('ZeroSpirit', 'FLAG', true, source, 0, 0, [])];
  }
  const ciMatch = line.match(/^Maximum Life (?:becomes|is) 1(?:,\s*(Immune to Chaos Damage))?$/i);
  if (ciMatch) {
    const mods: Mod[] = [
      makeMod('Life', 'OVERRIDE', 1, source, 0, 0, []),
      makeMod('ChaosInoculation', 'FLAG', true, source, 0, 0, []),
    ];
    if (ciMatch[1]) {
      mods.push(makeMod('ChaosImmune', 'FLAG', true, source, 0, 0, []));
    }
    return mods;
  }
  if (/^(?:Your )?Hits can(?:'t|not) be Evaded$/i.test(line)) {
    return [
      makeMod('CannotBeEvaded', 'FLAG', true, source, 0, KeywordFlag.Hit, []),
      makeMod('HitsCantBeEvaded', 'FLAG', true, source, 0, KeywordFlag.Hit, []),
    ];
  }
  if (/^(?:Never|Cannot) deal Critical (?:Strikes|Hits)$/i.test(line)) {
    return [makeMod('NeverCrit', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Skills Reserve Life instead of Mana$/i.test(line)) {
    return [makeMod('ReserveLifeInsteadOfMana', 'FLAG', true, source, 0, 0, [])];
  }
  const costLifeMatch = line.match(
    /^(?:(Attack|Spell) )?Skills? Cost Life instead of (?:(\d+)% of )?Mana(?: Cost)?$/i,
  );
  if (costLifeMatch) {
    const pct = costLifeMatch[2] ? Number(costLifeMatch[2]) : 100;
    const scope = (costLifeMatch[1] ?? '').toLowerCase();
    const flags = scope === 'attack' ? ModFlag.Attack : scope === 'spell' ? ModFlag.Spell : 0;
    const mods: Mod[] = [
      makeMod('ManaCostConvertToLife', 'BASE', pct, source, flags, 0, []),
      makeMod('SkillManaCostConvertToLifeCost', 'BASE', pct, source, flags, 0, []),
    ];
    if (pct === 100) {
      mods.push(makeMod('CostLifeInsteadOfMana', 'FLAG', true, source, flags, 0, []));
    }
    return mods;
  }
  if (/^Intelligence provides no inherent bonus to Energy Shield$/i.test(line)) {
    return [makeMod('NoIntBonusToES', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Auras from your Skills can only affect you$/i.test(line)) {
    return [makeMod('SupremeEgo', 'FLAG', true, source, 0, KeywordFlag.Aura, [])];
  }
  if (/^All Damage is taken from Mana before Life$/i.test(line)) {
    return [makeMod('DamageTakenFromManaBeforeLife', 'BASE', 100, source, 0, 0, [])];
  }
  if (/^Converts all Evasion Rating to Armour/i.test(line)) {
    return [makeMod('IronReflexes', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Energy Shield protects Mana instead of Life$/i.test(line)) {
    return [makeMod('EldritchBattery', 'FLAG', true, source, 0, 0, [])];
  }
  const poe2Eb = line.match(/^Convert (\d+)% of maximum Energy Shield to maximum Mana$/i);
  if (poe2Eb) {
    return [
      makeMod('Poe2EldritchBattery', 'FLAG', true, source, 0, 0, []),
      makeMod('EsConvertToMana', 'BASE', Number(poe2Eb[1]), source, 0, 0, []),
    ];
  }
  if (/^Strength's Damage bonus applies to all Spell Damage/i.test(line)) {
    return [makeMod('IronWill', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Strength's Damage bonus applies to Projectile Attack Damage/i.test(line)) {
    return [makeMod('IronGrip', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Your Critical (?:Strikes|Hits) do not deal extra Damage$/i.test(line)) {
    return [makeMod('NoCritExtraDamage', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Hits(?: with this Weapon)? have no Critical Damage Bonus$/i.test(line)) {
    return [makeMod('NoCritExtraDamage', 'FLAG', true, source, 0, 0, [])];
  }
  if (game === 'poe2') {
    if (/^You have no Critical Damage Bonus$/i.test(line)) {
      return [makeMod('NoCritExtraDamage', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Take no Extra Damage from Critical (?:Hits|Strikes)$/i.test(line)) {
      return [
        makeMod('NoExtraDamageFromCrits', 'FLAG', true, source, 0, 0, []),
        makeMod('ReduceCritExtraDamage', 'BASE', 100, source, 0, 0, []),
      ];
    }
    if (/^Enemies in your Presence have no Elemental Resistances$/i.test(line)) {
      return [
        { ...makeMod('EnemyFireResist', 'OVERRIDE', 0, source, 0, 0, []), target: 'enemy' },
        { ...makeMod('EnemyColdResist', 'OVERRIDE', 0, source, 0, 0, []), target: 'enemy' },
        { ...makeMod('EnemyLightningResist', 'OVERRIDE', 0, source, 0, 0, []), target: 'enemy' },
      ];
    }
    if (/^You have no Life Regeneration$/i.test(line)) {
      return [makeMod('NoLifeRegen', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Mana Recovery from Regeneration is not applied$/i.test(line)) {
      return [makeMod('NoManaRegen', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^(?:You )?[Cc]annot Recharge or Regenerate Energy Shield$/i.test(line)) {
      return [
        makeMod('NoEsRecharge', 'FLAG', true, source, 0, 0, []),
        makeMod('NoEsRegen', 'FLAG', true, source, 0, 0, []),
      ];
    }
    if (/^(?:You )?[Cc]annot Leech or Regenerate Mana$/i.test(line)) {
      return [
        makeMod('NoManaLeech', 'FLAG', true, source, 0, 0, []),
        makeMod('NoManaRegen', 'FLAG', true, source, 0, 0, []),
      ];
    }
    if (/^Convert All Armour to Evasion Rating$/i.test(line)) {
      return [makeMod('ConvertAllArmourToEvasion', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Always Hits$/i.test(line)) {
      return [
        makeMod('CannotBeEvaded', 'FLAG', true, source, 0, KeywordFlag.Hit, []),
        makeMod('HitsCantBeEvaded', 'FLAG', true, source, 0, KeywordFlag.Hit, []),
      ];
    }
  }
  const critIgnores = line.match(
    /^Critical (?:Strikes|Hits) ignore Enemy (?:Monster )?(Elemental|Fire|Cold|Lightning) Resistances?$/i,
  );
  if (critIgnores) {
    const el = capFirst(critIgnores[1]!);
    return [
      makeMod(
        el === 'Elemental' ? 'CritIgnoresEleRes' : `CritIgnores${el}Res`,
        'FLAG',
        true,
        source,
        0,
        0,
        [],
      ),
    ];
  }
  if (/^Life Recovery from Regeneration is not applied$/i.test(line)) {
    return [makeMod('NoLifeRegen', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Excess Life Recovery from Regeneration is applied to Energy Shield$/i.test(line)) {
    return [makeMod('ZealotsOath', 'FLAG', true, source, 0, 0, [{ type: 'Condition', var: 'FullLife' }])];
  }
  if (/^(?:Energy Shield does not Recharge|Cannot Recharge Energy Shield)$/i.test(line)) {
    return [makeMod('NoEsRecharge', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^No Physical Damage$/i.test(line)) {
    return [makeMod('DealNoPhysical', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Deal no (Elemental|Chaos|Physical|Non-Fire|Non-Lightning|Non-Cold|Non-Chaos|Non-Physical) Damage$/i.test(line)) {
    const m = line.match(
      /^Deal no (Elemental|Chaos|Physical|Non-Fire|Non-Lightning|Non-Cold|Non-Chaos|Non-Physical) Damage$/i,
    )!;
    const lower = m[1]!.toLowerCase();
    const key = lower.startsWith('non-') ? `Non${capFirst(lower.slice(4))}` : capFirst(lower);
    return [makeMod(`DealNo${key}`, 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Cannot inflict Elemental Ailments$/i.test(line)) {
    return [makeMod('CannotIgnite', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Hits always Ignite$/i.test(line)) {
    return [makeMod('IgniteChance', 'BASE', 100, source, ModFlag.Hit, 0, [])];
  }
  if (/^Blood Magic$/i.test(line)) {
    return [
      makeMod('Mana', 'OVERRIDE', 0, source, 0, 0, []),
      makeMod('BloodMagic', 'FLAG', true, source, 0, 0, []),
    ];
  }
  if (/^The Agnostic$/i.test(line)) {
    return [makeMod('EnergyShield', 'OVERRIDE', 0, source, 0, 0, [])];
  }
  if (/^Culling Strike$/i.test(line)) {
    return [makeMod('CullingStrike', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Battlemage$/i.test(line)) {
    return [makeMod('Battlemage', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Rampage$/i.test(line)) {
    return [makeMod('Rampage', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Onslaught$/i.test(line)) {
    return [
      makeMod('Speed', 'INC', 20, source, ModFlag.Attack, 0, []),
      makeMod('Speed', 'INC', 20, source, ModFlag.Spell, 0, []),
      makeMod('MovementSpeed', 'INC', 20, source, 0, 0, []),
    ];
  }
  if (/^Monsters cannot Block your Attacks$/i.test(line)) {
    return [makeMod('AttacksCannotBeBlocked', 'FLAG', true, source, ModFlag.Attack, 0, [])];
  }
  const thresholdLife = line.match(
    /^You (?:count as|are considered) on (Low|Full) (Life|Mana) while at (\d+)% of maximum (Life|Mana) or (?:below|above)(?: instead)?$/i,
  );
  if (thresholdLife) {
    return [
      makeMod(
        `${capFirst(thresholdLife[1]!)}${capFirst(thresholdLife[2]!)}Threshold`,
        'OVERRIDE',
        Number(thresholdLife[3]),
        source,
        0,
        0,
        [],
      ),
    ];
  }
  if (/^(?:Has no Attribute Requirements|Ignore Attribute Requirements|Skill Gems have no Attribute Requirements)$/i.test(line)) {
    return [makeMod('NoAttributeRequirements', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Strikes deal Splash Damage$/i.test(line)) {
    return [makeMod('MeleeSplash', 'FLAG', true, source, ModFlag.Melee, 0, [])];
  }
  if (/^Gain Accuracy Rating equal to your Intelligence$/i.test(line)) {
    return [makeMod('AccuracyFromInt', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^Increases and Reductions to Projectile Speed also apply to Damage with Bows$/i.test(line)) {
    return [makeMod('ProjectileSpeedAppliesToBowDamage', 'FLAG', true, source, ModFlag.Bow, 0, [])];
  }
  if (game === 'poe2') {
    if (/^Increases and Reductions to Projectile [Ss]peed also apply to Projectile Damage$/i.test(line)) {
      return [makeMod('ProjectileSpeedAppliesToBowDamage', 'FLAG', true, source, ModFlag.Projectile, 0, [])];
    }
    if (/^Increases and Reductions to Mana Regeneration Rate also apply to Energy Shield Recharge Rate$/i.test(line)) {
      return [makeMod('ManaRegenAppliesToEsRecharge', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Chaos Resistance is zero$/i.test(line)) {
      return [makeMod('ChaosResist', 'OVERRIDE', 0, source, 0, 0, [])];
    }
    if (/^Maximum Energy Shield cannot be Converted$/i.test(line)) {
      return [makeMod('EnergyShieldCannotBeConverted', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^All Damage taken bypasses Energy Shield$/i.test(line)) {
      return [makeMod('AllDamageBypassesES', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Current Energy Shield also grants Elemental Damage reduction$/i.test(line)) {
      return [makeMod('EsGrantsEleDamageReduction', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Minions' Resistances are equal to yours$/i.test(line)) {
      return [makeMod('MinionResistEqualToPlayer', 'FLAG', true, source, 0, KeywordFlag.Minion, [])];
    }
    if (/^Knockback direction is reversed$/i.test(line)) {
      return [makeMod('ReverseKnockback', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Physical Damage is Pinning$/i.test(line)) {
      return [makeMod('PhysicalDamageCanPin', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Curses have no Activation Delay$/i.test(line)) {
      return [makeMod('CursesNoActivationDelay', 'FLAG', true, source, 0, KeywordFlag.Curse, [])];
    }
    if (/^You cannot Sprint$/i.test(line)) {
      return [makeMod('CannotSprint', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Cannot load or fire Ammunition$/i.test(line)) {
      return [makeMod('CannotUseAmmunition', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Counts as Dual Wielding$/i.test(line)) {
      return [makeMod('CountsAsDualWielding', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Counts as all One Handed Melee Weapon Types$/i.test(line)) {
      return [makeMod('CountsAsAll1HMelee', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Presence Radius is doubled$/i.test(line)) {
      return [makeMod('PresenceAreaOfEffect', 'MORE', 100, source, 0, 0, [])];
    }
    if (/^Inherent bonuses gained from Attributes are doubled$/i.test(line)) {
      return [makeMod('InherentAttributeBonusesDoubled', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Movement Speed cannot be modified to below base value$/i.test(line)) {
      return [makeMod('MovementSpeedMinBase', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Nearby Allies' Action Speed cannot be modified to below base value$/i.test(line)) {
      return [makeMod('AllyActionSpeedMinBase', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Damage taken Recouped as Life is also Recouped as Energy Shield$/i.test(line)) {
      return [makeMod('LifeRecoupAlsoEsRecoup', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Your Offerings affect you instead of your Minions$/i.test(line)) {
      return [makeMod('OfferingsAffectPlayerInstead', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Your Spells are disabled$/i.test(line)) {
      return [makeMod('SpellsDisabled', 'FLAG', true, source, ModFlag.Spell, 0, [])];
    }
    if (/^Your Spells have Culling Strike$/i.test(line)) {
      return [makeMod('CullingStrike', 'FLAG', true, source, ModFlag.Spell, 0, [])];
    }
    if (/^Non-Critical Hits deal no Damage$/i.test(line)) {
      return [makeMod('NonCritsDealNoDamage', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Critical Hits deal no Damage$/i.test(line)) {
      return [makeMod('CritsDealNoDamage', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^You can apply one fewer Curse$/i.test(line)) {
      return [makeMod('EnemyCurseLimit', 'BASE', -1, source, 0, 0, [])];
    }
    if (/^You are Blind$/i.test(line)) {
      return [makeMod('Condition:Blinded', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^The Effect of Blind on you is reversed$/i.test(line)) {
      return [makeMod('ReverseBlindEffect', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Has no Sockets$/i.test(line)) {
      return [makeMod('NoSockets', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Can't use other Rings$/i.test(line)) {
      return [makeMod('CantUseOtherRings', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Movement Skills Cost no Mana$/i.test(line)) {
      return [makeMod('ManaCost', 'MORE', -100, source, 0, KeywordFlag.Movement, [])];
    }
    if (/^Has no Accuracy Penalty from Range$|^You have no Accuracy Penalty at Distance$/i.test(line)) {
      return [makeMod('NoAccuracyDistancePenalty', 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Causes Double Stun Buildup$/i.test(line)) {
      return [makeMod('StunBuildup', 'MORE', 100, source, 0, 0, [])];
    }
    if (/^Your Aura Buffs do not affect Allies$|^Allies' Aura Buffs do not affect you$/i.test(line)) {
      return [makeMod('AuraBuffIsolation', 'FLAG', true, source, 0, KeywordFlag.Aura, [])];
    }
    if (/^Cannot (?:use Warcries|use Projectile Attacks|Knock Enemies Back|Immobilise enemies|Leech Life from Critical Hits|Leech when on Low Life)$/i.test(line)) {
      return [makeMod(toPascalCase(line), 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Only (?:Runes|Soul Cores) can be Socketed in this item$|^You can only Socket (?:Ruby|Emerald|Sapphire) Jewels in this item$/i.test(line)) {
      return [makeMod(toPascalCase(line), 'FLAG', true, source, 0, 0, [])];
    }
    if (/^Only affects Passives in [A-Za-z -]+ Ring$|^Upgrades Radius to [A-Za-z ]+$|^Passives in [Rr]adius(?: of [A-Za-z ']+)? can be Allocated without being connected to your tree$|^Non-Keystone Passive Skills in [A-Za-z ]+ Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree$|^Can Allocate Passive Skills from the [A-Za-z]+'s starting point$/i.test(line)) {
      return [makeMod('JewelRadiusRule', 'LIST', line, source, 0, 0, [])];
    }
    if (/^(?:Glorifying the defilement of \d+ souls in tribute to|Remembrancing \d+ songworthy deeds by the line of) /i.test(line)) {
      return [makeMod('TimelessJewelConqueror', 'LIST', line, source, 0, 0, [])];
    }
    const curseNoRes = line.match(/^(Conductivity|Despair|Elemental Weakness|Enfeeble|Flammability|Frostbite|Punishment|Temporal Chains|Vulnerability|Arctic Armour) has no Reservation(?: if Cast as an Aura)?$/i);
    if (curseNoRes) {
      return [makeMod('ManaReserved', 'MORE', -100, source, 0, KeywordFlag.Aura, [{ type: 'SkillName', skillName: curseNoRes[1]! }])];
    }
    const heraldSpecific = line.match(/^Herald of (Ash|Ice|Thunder) has (\d+)% increased (Mana Reservation Efficiency|Buff Effect|Damage)$/i);
    if (heraldSpecific) {
      const stat = /Reservation/i.test(heraldSpecific[3]!)
        ? 'ManaReservationEfficiency'
        : /Buff/i.test(heraldSpecific[3]!)
          ? 'BuffEffect'
          : 'Damage';
      return [makeMod(stat, 'INC', Number(heraldSpecific[2]), source, 0, 0, [{ type: 'SkillName', skillName: `Herald of ${capFirst(heraldSpecific[1]!)}` }])];
    }
    const heraldDmg = line.match(/^(\d+)% increased Herald of (Ash|Ice|Thunder) Damage$/i);
    if (heraldDmg) {
      return [makeMod('Damage', 'INC', Number(heraldDmg[1]), source, 0, 0, [{ type: 'SkillName', skillName: `Herald of ${capFirst(heraldDmg[2]!)}` }])];
    }
    const maxCapOverride = line.match(/^Maximum (Physical Damage Reduction|Chance to Evade) is (\d+)%$/i);
    if (maxCapOverride) {
      const stat = /Physical/i.test(maxCapOverride[1]!) ? 'PhysicalDamageReductionMax' : 'EvadeChanceMax';
      return [makeMod(stat, 'OVERRIDE', Number(maxCapOverride[2]), source, 0, 0, [])];
    }
    const esDelayOverride = line.match(/^Your base Energy Shield Recharge Delay is (\d+(?:\.\d+)?) seconds?$/i);
    if (esDelayOverride) {
      return [makeMod('EnergyShieldRechargeDelayOverride', 'OVERRIDE', Number(esDelayOverride[1]), source, 0, 0, [])];
    }
    const statByRes = line.match(/^(Energy Shield|Evasion Rating|Armour|Elemental Ailment Threshold|Critical Hit Chance) is increased by (Uncapped|Overcapped) (Fire|Cold|Lightning|Chaos) Resistance$/i);
    if (statByRes) {
      const statMap: Record<string, string> = {
        'energy shield': 'EnergyShield',
        'evasion rating': 'Evasion',
        armour: 'Armour',
        'elemental ailment threshold': 'AilmentThreshold',
        'critical hit chance': 'CritChance',
      };
      const resKey = `${statByRes[2]!.toLowerCase() === 'overcapped' ? 'Overcap' : 'Uncapped'}${capFirst(statByRes[3]!)}Resist`;
      return [makeMod(statMap[statByRes[1]!.toLowerCase()]!, 'INC', 1, source, 0, 0, [{ type: 'PerStat', stat: resKey, div: 1 }])];
    }
    const maxEsFromAttr = line.match(/^Your maximum Energy Shield is equal to (\d+)% of your (Strength|Dexterity|Intelligence)$/i);
    if (maxEsFromAttr) {
      const attr = maxEsFromAttr[2]!.toLowerCase().startsWith('str') ? 'Str' : maxEsFromAttr[2]!.toLowerCase().startsWith('dex') ? 'Dex' : 'Int';
      return [makeMod('EnergyShieldEqualToAttrPct', 'OVERRIDE', Number(maxEsFromAttr[1]), source, 0, 0, [{ type: 'PercentStat', stat: attr, percent: Number(maxEsFromAttr[1]) }])];
    }
    const gainStatEqual = line.match(/^Gain (Deflection Rating|Ailment Threshold|Stun Threshold|Maximum Energy Shield|Armour) equal to (\d+)% of (Armour|Evasion Rating|maximum Mana|Energy Shield|Life)$/i);
    if (gainStatEqual) {
      const dst = toPascalCase(gainStatEqual[1]!);
      const src = toPascalCase(gainStatEqual[3]!);
      return [makeMod(dst, 'BASE', 1, source, 0, 0, [{ type: 'PercentStat', stat: src, percent: Number(gainStatEqual[2]) }])];
    }
    const gainAsExtraStat = line.match(/^Gain (\d+)% of (Evasion Rating|Armour) as extra (Ailment Threshold|Stun Threshold)$/i);
    if (gainAsExtraStat) {
      const src = gainAsExtraStat[2]!.toLowerCase().startsWith('eva') ? 'Evasion' : 'Armour';
      const dst = gainAsExtraStat[3]!.toLowerCase().startsWith('ail') ? 'AilmentThreshold' : 'StunThreshold';
      return [makeMod(dst, 'BASE', 1, source, 0, 0, [{ type: 'PercentStat', stat: src, percent: Number(gainAsExtraStat[1]) }])];
    }
    const weaponCritOverride = line.match(/^This Weapon's Critical (?:Hit|Strike) Chance is (\d+(?:\.\d+)?)%$/i);
    if (weaponCritOverride) {
      return [makeMod('WeaponBaseCritChance', 'OVERRIDE', Number(weaponCritOverride[1]), source, ModFlag.Attack, 0, [])];
    }
    const attackCritOverride = line.match(/^Critical (?:Hit|Strike) chance for (Attacks|Spells) is (\d+(?:\.\d+)?)%$/i);
    if (attackCritOverride) {
      const isSpell = attackCritOverride[1]!.toLowerCase() === 'spells';
      return [makeMod(isSpell ? 'SpellBaseCritOverride' : 'WeaponBaseCritChance', 'OVERRIDE', Number(attackCritOverride[2]), source, isSpell ? ModFlag.Spell : ModFlag.Attack, 0, [])];
    }
    if (/^Trigger [A-Za-z ']+? (?:on |every ).+$/i.test(line)) {
      return [makeMod('TriggeredSkill', 'LIST', line, source, 0, 0, [])];
    }
    if (/(?:Enemies|Corpses).*?\bExplode\b.*?\bLife as (?:Physical|Fire|Cold|Lightning|Chaos) [Dd]amage|\bExplode\b.*?(?:Enemies|Corpses).*?\bLife as (?:Physical|Fire|Cold|Lightning|Chaos) [Dd]amage/i.test(line)) {
      return [makeMod('EnemyExplodeOnKill', 'FLAG', true, source, 0, 0, [])];
    }
  }
  if (/^Ignore all Movement Penalties from Armour$/i.test(line)) {
    return [makeMod('NoArmourMovePenalty', 'FLAG', true, source, 0, 0, [])];
  }
  if (/^You have your maximum Fortification$/i.test(line)) {
    return [
      makeMod('AlwaysFortified', 'FLAG', true, source, 0, 0, []),
      makeMod('Condition:Fortified', 'FLAG', true, source, 0, 0, []),
      makeMod('Condition:HaveMaximumFortification', 'FLAG', true, source, 0, 0, []),
    ];
  }
  if (/^(?:Curses you inflict|[A-Za-z ']+?) can affect Hexproof Enemies$/i.test(line)) {
    return [makeMod('IgnoreHexproof', 'FLAG', true, source, 0, KeywordFlag.Curse, [])];
  }
  const onHitDebuff = line.match(/^(Crushes|Maims|Intimidates|Unnerves|Blinds|Taunts) Enemies on Hit$/i);
  if (onHitDebuff) {
    return [makeMod(`${capFirst(onHitDebuff[1]!)}OnHit`, 'FLAG', true, source, ModFlag.Hit, 0, [])];
  }
  const enemyAreStatus = line.match(
    /^(?:Nearby )?Enemies (?:you Curse|in your Presence|within [\d.]+ metres) are (Unnerved|Intimidated|Hindered|Maimed|Blinded|Chilled|Shocked|Taunted|Crushed)(?:,\s*with (\d+)% reduced Movement Speed)?$/i,
  );
  if (enemyAreStatus) {
    const mods = [
      makeMod(`Enemy${capFirst(enemyAreStatus[1]!)}`, 'FLAG', true, source, 0, 0, []),
    ];
    if (enemyAreStatus[2]) {
      mods.push(makeMod('EnemyMovementSpeed', 'INC', -Number(enemyAreStatus[2]), source, 0, 0, []));
    }
    return mods;
  }

  // Standalone Keystone names (e.g. Unique items granting a Keystone directly)
  const STANDALONE_KEYSTONES: Readonly<Record<string, readonly string[]>> = {
    'eldritch battery': ['EldritchBattery'],
    'unwavering stance': ['UnwaveringStance', 'CannotEvade', 'StunImmune'],
    'iron reflexes': ['IronReflexes'],
    'chaos inoculation': ['ChaosInoculation', 'ChaosImmune'],
    'mind over matter': ['MindOverMatter'],
    "zealot's oath": ['ZealotsOath'],
    'ghost reaver': ['GhostReaver'],
    'vaal pact': ['VaalPact'],
    'point blank': ['PointBlank'],
    'resolute technique': ['ResoluteTechnique', 'HitsCantBeEvaded', 'CannotBeEvaded', 'NeverCrit'],
    'ancestral bond': ['AncestralBond'],
    'avatar of fire': ['AvatarOfFire', 'DealNoNonFire'],
    acrobatics: ['Acrobatics'],
    'pain attunement': ['PainAttunement'],
    'iron will': ['IronWill'],
    'iron grip': ['IronGrip'],
    'elemental equilibrium': ['ElementalEquilibrium'],
    'elemental overload': ['ElementalOverload', 'NoCritExtraDamage', 'NoCritAilments'],
    'perfect agony': ['PerfectAgony', 'NoCritExtraDamage', 'NonCritsCannotInflictAilments'],
    'crimson dance': ['CrimsonDance'],
    'wicked ward': ['WickedWard'],
    'glancing blows': ['GlancingBlows'],
    'arrow dancing': ['ArrowDancing'],
    'wind dancer': ['WindDancer'],
    runebinder: ['Runebinder'],
    'ghost dance': ['GhostDance'],
    'lethe shade': ['LetheShade'],
    'eternal youth': ['EternalYouth'],
    magebane: ['Magebane', 'NoDexEvasionBonus'],
    'precise technique': ['PreciseTechnique', 'NeverCrit'],
    'divine shield': ['DivineShield'],
    'versatile combatant': ['VersatileCombatant'],
    'supreme ego': ['SupremeEgo'],
    'corrupted soul': ['CorruptedSoul'],
    'divine flesh': ['DivineFlesh'],
    'inner conviction': ['InnerConviction'],
    'blackflame covenant': ['BlackflameCovenant'],
    bulwark: ['Bulwark'],
    conduit: ['Conduit'],
    'crimson assault': ['CrimsonAssault'],
    'dance with death': ['DanceWithDeath'],
    'everlasting sacrifice': ['EverlastingSacrifice'],
    'far shot': ['FarShot'],
    "giant's blood": ['GiantsBlood'],
    heartstopper: ['Heartstopper'],
    'hollow palm technique': ['HollowPalmTechnique'],
    'lord of the wilds': ['LordOfTheWilds'],
    'necromantic talisman': ['NecromanticTalisman'],
    oasis: ['Oasis'],
    phasing: ['Phasing'],
    'primal hunger': ['PrimalHunger'],
    primordial: ['Primordial'],
    resonance: ['Resonance'],
    'ritual cadence': ['RitualCadence'],
    'scarred faith': ['ScarredFaith'],
    'soul eater': ['SoulEater'],
    'trarthan ingenuity': ['TrarthanIngenuity'],
    'trusted kinship': ['TrustedKinship'],
    'whispers of doom': ['WhispersOfDoom'],
    'wildsurge incantation': ['WildsurgeIncantation'],
  };
  const ksFlags = STANDALONE_KEYSTONES[line.toLowerCase()];
  if (ksFlags) {
    const mods = ksFlags.map((f) => makeMod(f, 'FLAG', true, source, 0, 0, []));
    const lowerKs = line.toLowerCase();
    if (lowerKs === 'primordial' && game === 'poe1') {
      mods.unshift(makeMod('Multiplier:PrimordialItem', 'BASE', 1, source, 0, 0, []));
    } else if (lowerKs === 'chaos inoculation') {
      mods.unshift(makeMod('Life', 'OVERRIDE', 1, source, 0, 0, []));
    } else if (lowerKs === 'corrupted soul') {
      mods.unshift(makeMod('LifeAsExtraES', 'BASE', 15, source, 0, 0, []));
    } else if (lowerKs === 'divine flesh') {
      mods.unshift(
        makeMod('ChaosResistMax', 'BASE', 5, source, 0, 0, []),
        makeMod('EleTakenAsChaos', 'BASE', 50, source, 0, 0, []),
      );
    } else if (lowerKs === 'elemental overload') {
      mods.push(makeMod('ElementalDamage', 'MORE', 40, source, 0, 0, []));
    } else if (lowerKs === 'precise technique') {
      mods.push(makeMod('PreciseTechniqueMorePct', 'BASE', 40, source, 0, 0, []));
    } else if (lowerKs === 'magebane') {
      mods.push(
        makeMod('SpellSuppressionChance', 'BASE', 1, source, 0, 0, [
          { type: 'PerStat', stat: 'Dex', div: 15 },
        ]),
      );
    }
    return mods;
  }

  return null;
}

// ============================================================================
// Stage 1 & Stage 2 Iterative Peelers
// ============================================================================

function peelStage1AndStage2(line: string, game?: GameId): PeelState {
  const state: PeelState = {
    stem: line.trim(),
    actorScope: 'player',
    flags: 0,
    keywordFlags: 0,
    tags: [],
  };

  const applyEffect = (eff: ReturnType<(typeof STAGE1_PREFIX_RULES)[number]['apply']>) => {
    if (eff.actorScope && state.actorScope === 'player') {
      state.actorScope = eff.actorScope;
    }
    if (eff.subjectHint && !state.subjectHint) {
      state.subjectHint = eff.subjectHint;
    }
    if (eff.flags) state.flags |= eff.flags;
    if (eff.keywordFlags) state.keywordFlags |= eff.keywordFlags;
    if (eff.tags) state.tags.push(...eff.tags);
    if (eff.modSuffix && !state.modSuffix) state.modSuffix = eff.modSuffix;
    if (eff.slotScope && !state.slotScope) state.slotScope = eff.slotScope;
  };

  const effectiveGame: GameId = game ?? 'poe1';
  // Stage 1A: iteratively peel leading prefixes
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 6) {
    changed = false;
    for (const rule of STAGE1_PREFIX_RULES) {
      if (rule.game && rule.game !== effectiveGame) continue;
      const m = state.stem.match(rule.regex);
      if (m && m[0].length < state.stem.length) {
        applyEffect(rule.apply(m));
        state.stem = state.stem.slice(m[0].length).trim();
        changed = true;
        break;
      }
    }
  }

  // Stage 1B: iteratively peel trailing suffixes (collect in reverse then append to preserve order)
  const suffixTags: ModTag[] = [];
  changed = true;
  guard = 0;
  while (changed && guard++ < 6) {
    changed = false;
    for (const rule of STAGE1_SUFFIX_RULES) {
      if (rule.game && rule.game !== effectiveGame) continue;
      const m = state.stem.match(rule.regex);
      if (m && m[0].length < state.stem.length) {
        const eff = rule.apply(m);
        if (eff.actorScope && state.actorScope === 'player') state.actorScope = eff.actorScope;
        if (eff.flags) state.flags |= eff.flags;
        if (eff.keywordFlags) state.keywordFlags |= eff.keywordFlags;
        if (eff.slotScope && !state.slotScope) state.slotScope = eff.slotScope;
        if (eff.tags) suffixTags.unshift(...eff.tags);
        state.stem = state.stem.slice(0, state.stem.length - m[0].length).trim();
        changed = true;
        break;
      }
    }
  }
  state.tags.push(...suffixTags);

  // Stage 2: iteratively peel weapon / skill / element scopes from both ends
  changed = true;
  guard = 0;
  while (changed && guard++ < 6) {
    changed = false;
    for (const rule of STAGE2_PREFIX_SCOPE_RULES) {
      if (rule.game && rule.game !== effectiveGame) continue;
      const m = state.stem.match(rule.regex);
      if (m && m[0].length < state.stem.length) {
        if (rule.flags) state.flags |= rule.flags;
        if (rule.keywordFlags) state.keywordFlags |= rule.keywordFlags;
        if (rule.tags) state.tags.push(...rule.tags);
        if (rule.actorScope && state.actorScope === 'player') state.actorScope = rule.actorScope;
        state.stem = state.stem.slice(m[0].length).trim();
        changed = true;
        break;
      }
    }
    if (changed) continue;
    for (const rule of STAGE2_SUFFIX_SCOPE_RULES) {
      if (rule.game && rule.game !== effectiveGame) continue;
      const m = state.stem.match(rule.regex);
      if (m && m[0].length < state.stem.length) {
        if (rule.flags) state.flags |= rule.flags;
        if (rule.keywordFlags) state.keywordFlags |= rule.keywordFlags;
        if (rule.tags) state.tags.push(...rule.tags);
        if (rule.actorScope && state.actorScope === 'player') state.actorScope = rule.actorScope;
        if (rule.slotScope && !state.slotScope) state.slotScope = rule.slotScope;
        state.stem = state.stem.slice(0, state.stem.length - m[0].length).trim();
        changed = true;
        break;
      }
    }
  }

  return state;
}

// ============================================================================
// Stage 3: Post-Peel Special Structural Patterns
// ============================================================================

function matchPostPeelStructural(state: PeelState, source: string, game?: GameId): Mod[] | null {
  const s = state.stem;

  // The Agnostic line 2 / The Black Doubt: "Sacrifice X% of [maximum] Mana per Second to Recover that much Life"
  let m = s.match(/^Sacrifice (\d+(?:\.\d+)?)% of (?:maximum )?Mana per Second to Recover that much Life$/i);
  if (m) {
    return [emitScopedMod('AgnosticManaSacrificePct', 'BASE', Number(m[1]), source, state)];
  }

  // Conversions: "X% of <Src> Damage Converted to <Dst> Damage"
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (?:(Physical|Lightning|Cold|Fire|Elemental)\s+)?Damage Converted to (Lightning|Cold|Fire|Chaos) Damage$/i,
  );
  if (m) {
    const val = Number(m[1]);
    const srcRaw = m[2] ? capFirst(m[2]) : 'All';
    const dst = capFirst(m[3]!);
    if (srcRaw === 'All') {
      return (['Physical', 'Lightning', 'Cold', 'Fire'] as const)
        .filter((el) => el !== dst)
        .map((el) => emitScopedMod(`${el}DamageConvertTo${dst}`, 'BASE', val, source, state));
    }
    if (srcRaw === 'Elemental') {
      return (['Lightning', 'Cold', 'Fire'] as const)
        .filter((el) => el !== dst)
        .map((el) => emitScopedMod(`${el}DamageConvertTo${dst}`, 'BASE', val, source, state));
    }
    return [emitScopedMod(`${srcRaw}DamageConvertTo${dst}`, 'BASE', val, source, state)];
  }

  // Multi-source conversion: "50% of Physical, Cold and Lightning Damage Converted to Fire Damage"
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (Physical|Cold|Lightning|Fire),\s*(Physical|Cold|Lightning|Fire) and (Physical|Cold|Lightning|Fire) Damage Converted to (Lightning|Cold|Fire|Chaos) Damage$/i,
  );
  if (m) {
    const val = Number(m[1]);
    const dst = capFirst(m[5]!);
    return [capFirst(m[2]!), capFirst(m[3]!), capFirst(m[4]!)].map((src) =>
      emitScopedMod(`${src}DamageConvertTo${dst}`, 'BASE', val, source, state),
    );
  }

  // Gain as Extra Damage: "Gain X% of [Src] [Scope] Damage as [Extra] <Dst> Damage"
  // Also handles minion phrasing without "Extra" (e.g. "Minions gain 20% of Physical Damage as Chaos Damage").
  m = s.match(
    /^(?:Gain |Gains )?(\d+(?:\.\d+)?)% of (?:(Physical|Lightning|Cold|Fire|Elemental|Non-Chaos)(?:\s+(Attack|Spell|Wand|Melee))?\s+)?Damage as (?:Extra )?(Physical|Lightning|Cold|Fire|Chaos|Elemental) Damage$/i,
  );
  if (m) {
    const val = Number(m[1]);
    const srcRaw = m[2] ? m[2].toLowerCase() : '';
    const midScope = (m[3] ?? '').toLowerCase();
    const dst = capFirst(m[4]!);
    const extraFlags =
      midScope === 'attack'
        ? ModFlag.Attack
        : midScope === 'spell'
          ? ModFlag.Spell
          : midScope === 'wand'
            ? ModFlag.Wand
            : midScope === 'melee'
              ? ModFlag.Melee
              : 0;
    const prefix =
      srcRaw === 'non-chaos'
        ? 'NonChaosDamageGainAs'
        : srcRaw
          ? `${capFirst(srcRaw)}DamageGainAs`
          : 'DamageGainAs';
    if (dst === 'Elemental') {
      return (['Fire', 'Cold', 'Lightning'] as const).map((el) =>
        emitScopedMod(`${prefix}${el}`, 'BASE', val, source, state, extraFlags),
      );
    }
    return [emitScopedMod(`${prefix}${dst}`, 'BASE', val, source, state, extraFlags)];
  }

  // PoE 2 phrasing: "Gain X% Damage as extra <Dst> Damage" (without "of")
  m = s.match(
    /^(?:Gain |Gains )?(\d+(?:\.\d+)?)% Damage as Extra (Physical|Lightning|Cold|Fire|Chaos|Elemental) Damage$/i,
  );
  if (m) {
    const val = Number(m[1]);
    const dst = capFirst(m[2]!);
    if (dst === 'Elemental') {
      return (['Fire', 'Cold', 'Lightning'] as const).map((el) =>
        emitScopedMod(`DamageGainAs${el}`, 'BASE', val, source, state),
      );
    }
    return [emitScopedMod(`DamageGainAs${dst}`, 'BASE', val, source, state)];
  }

  // Added Flat Damage: "Adds X to Y <Element> Damage [to Attacks / Spells / Attacks and Spells]"
  m = s.match(
    /^Adds (\d+)(?:\s+to\s+|-)(\d+) (Physical|Fire|Cold|Lightning|Chaos) (?:(Attack|Spell) )?Damage(?: to (Attacks and Spells|Spells and Attacks|Attacks|Spells|Hits))?$/i,
  );
  if (m) {
    const minVal = Number(m[1]);
    const maxVal = Number(m[2]);
    const el = capFirst(m[3]!);
    const scope = (m[4] ?? m[5] ?? '').toLowerCase();
    const extraFlags =
      scope === 'attack' || scope === 'attacks'
        ? ModFlag.Attack
        : scope === 'spell' || scope === 'spells'
          ? ModFlag.Spell
          : 0;
    return [
      emitScopedMod(`${el}Min`, 'BASE', minVal, source, state, extraFlags),
      emitScopedMod(`${el}Max`, 'BASE', maxVal, source, state, extraFlags),
    ];
  }

  // Alternate Flat Damage: "X to Y [Added|Additional] [Attack|Spell] <Element> [Attack|Spell|Thorns] Damage"
  m = s.match(
    /^(\d+)(?:\s+to\s+|-)(\d+) (?:(?:Added|Additional) )?(?:(Attack|Spell) )?(Physical|Fire|Cold|Lightning|Chaos) (?:(Attack|Spell|Thorns) )?Damage$/i,
  );
  if (m) {
    const minVal = Number(m[1]);
    const maxVal = Number(m[2]);
    const el = capFirst(m[4]!);
    const scope = (m[3] ?? m[5] ?? '').toLowerCase();
    if (scope === 'thorns') {
      return [
        emitScopedMod(`Thorns${el}Min`, 'BASE', minVal, source, state),
        emitScopedMod(`Thorns${el}Max`, 'BASE', maxVal, source, state),
      ];
    }
    const extraFlags =
      scope === 'attack' ? ModFlag.Attack : scope === 'spell' ? ModFlag.Spell : 0;
    return [
      emitScopedMod(`${el}Min`, 'BASE', minVal, source, state, extraFlags),
      emitScopedMod(`${el}Max`, 'BASE', maxVal, source, state, extraFlags),
    ];
  }

  // Life/Mana as Extra ES & Life Converted to ES
  m = s.match(/^(\d+(?:\.\d+)?)% of Maximum Life Converted to Energy Shield$/i);
  if (m) {
    return [emitScopedMod('LifeConvertToES', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^(?:Gain )?(\d+(?:\.\d+)?)% of Maximum (Life|Mana) as Extra Maximum Energy Shield$/i,
  );
  if (m) {
    return [emitScopedMod(`${capFirst(m[2]!)}AsExtraES`, 'BASE', Number(m[1]), source, state)];
  }

  // Damage Taken from Mana before Life
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (?:(Physical|Fire|Cold|Lightning|Chaos|Elemental) )?Damage( from Hits)? (?:is )?taken from Mana before Life$/i,
  );
  if (m) {
    const prefix = m[2] ? capFirst(m[2]) : '';
    const hitInfix = m[3] ? 'Hit' : '';
    return [
      emitScopedMod(`${prefix}${hitInfix}DamageTakenFromManaBeforeLife`, 'BASE', Number(m[1]), source, state),
    ];
  }

  // Dual-element Damage Taken As (e.g. Purity of Fire Watcher's Eye: "15% of Cold and Lightning Damage taken as Fire Damage")
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (Physical|Fire|Cold|Lightning|Chaos) and (Physical|Fire|Cold|Lightning|Chaos) Damage(?: from Hits)? taken as (Physical|Fire|Cold|Lightning|Chaos)(?: Damage)?$/i,
  );
  if (m) {
    const val = Number(m[1]);
    const src1 = capFirst(m[2]!);
    const src2 = capFirst(m[3]!);
    const dst = capFirst(m[4]!);
    return [
      emitScopedMod(`${src1}DamageTakenAs${dst}`, 'BASE', val, source, state),
      emitScopedMod(`${src2}DamageTakenAs${dst}`, 'BASE', val, source, state),
    ];
  }

  // Damage Taken As
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage(?: from Hits)? taken as (Physical|Fire|Cold|Lightning|Chaos)(?: Damage)?$/i,
  );
  if (m) {
    const src = capFirst(m[2]!);
    const dst = capFirst(m[3]!);
    const stat =
      src === 'Elemental' && dst === 'Chaos'
        ? 'EleTakenAsChaos'
        : `${src}DamageTakenAs${dst}`;
    return [emitScopedMod(stat, 'BASE', Number(m[1]), source, state)];
  }

  // Damage Recouped (including Nine Lives and Blocked Damage Recouped)
  m = s.match(
    /^(\d+(?:\.\d+)?)% of damage Blocked is Recouped as (Life|Mana|Energy Shield)$/i,
  );
  if (m) {
    const res = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[2]!);
    return [emitScopedMod(`BlockedDamageRecoupedAs${res}`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^Recoup (\d+(?:\.\d+)?)% of Damage taken as (Life|Mana|Energy Shield)$/i,
  );
  if (m) {
    const res = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[2]!);
    return [emitScopedMod(`${res}Recoup`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (?:(Physical|Elemental|Fire|Cold|Lightning|Chaos) )?Damage taken Recouped as Life, Mana and Energy Shield$/i,
  );
  if (m) {
    const val = Number(m[1]);
    const dmgPrefix = m[2] ? capFirst(m[2]) : '';
    return [
      emitScopedMod(`${dmgPrefix}LifeRecoup`, 'BASE', val, source, state),
      emitScopedMod(`${dmgPrefix}ManaRecoup`, 'BASE', val, source, state),
      emitScopedMod(`${dmgPrefix}EnergyShieldRecoup`, 'BASE', val, source, state),
    ];
  }
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (?:(Physical|Elemental|Fire|Cold|Lightning|Chaos) )?Damage taken Recouped as (Life|Mana|Energy Shield)$/i,
  );
  if (m) {
    const res = m[3]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[3]!);
    const dmgPrefix = m[2] ? capFirst(m[2]) : '';
    return [emitScopedMod(`${dmgPrefix}${res}Recoup`, 'BASE', Number(m[1]), source, state)];
  }

  // Leech ("X% of [Type] Damage Leeched as Life/Mana/ES" or "Leech(es) X% of ... as ...")
  m = s.match(
    /^(?:(Leech(?:es)?) )?(\d+(?:\.\d+)?)% of (?:(Physical|Attack|Spell|Elemental|Fire|Cold|Lightning|Chaos|Physical Attack|Thorns) )?Damage(?: dealt)? (?:is )?(?:Leeched )?as (Life|Energy Shield|Mana)$/i,
  );
  if (m) {
    const verb = (m[1] ?? '').toLowerCase();
    const scope = (m[3] ?? '').toLowerCase();
    const extraFlags =
      scope.includes('attack') || (game === 'poe2' && verb === 'leeches')
        ? ModFlag.Attack
        : scope === 'spell'
          ? ModFlag.Spell
          : 0;
    const res = m[4]!.toLowerCase() === 'energy shield' ? 'Es' : capFirst(m[4]!);
    if (game === 'poe2' && scope !== 'thorns') {
      const damageType = scope.replace(/ ?(?:attack|spell)$/, '');
      const resource = res === 'Es' ? 'EnergyShield' : res;
      const name = (damageType ? capFirst(damageType) : '') + 'Damage' + resource + 'Leech';
      return [emitScopedMod(name, 'BASE', Number(m[2]), source, state, extraFlags)];
    }
    const statName = scope === 'thorns' ? `Thorns${res}Leech` : `${res}Leech`;
    return [emitScopedMod(statName, 'BASE', Number(m[2]), source, state, extraFlags)];
  }
  if (game === 'poe2') {
    m = s.match(/^Leech(?: (Life|Mana|Energy Shield))? (-?\d+(?:\.\d+)?)% (faster|slower)$/i);
    if (m) {
      const sign = m[3]!.toLowerCase() === 'slower' ? -1 : 1;
      const val = sign * Number(m[2]);
      if (!m[1]) {
        return [
          emitScopedMod('LifeLeechRate', 'INC', val, source, state),
          emitScopedMod('ManaLeechRate', 'INC', val, source, state),
          emitScopedMod('EnergyShieldLeechRate', 'INC', val, source, state),
        ];
      }
      const res = m[1].toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[1]);
      return [emitScopedMod(`${res}LeechRate`, 'INC', val, source, state)];
    }
    m = s.match(/^(?:(Life|Mana|Energy Shield) )?Leech(?: from (?:Critical Hits|Hits with this Weapon))? is [Ii]nstant$/i);
    if (m) {
      const prefix = m[1] ? toPascalCase(m[1]) : '';
      const extraTags: ModTag[] = /Critical Hits/i.test(s) ? [{ type: 'Condition', var: 'CriticalStrike' }] : [];
      return [emitScopedMod(`${prefix}InstantLeechPct`, 'BASE', 100, source, state, 0, 0, extraTags)];
    }
    m = s.match(/^Life Leech is Converted to Energy Shield Leech$/i);
    if (m) {
      return [emitScopedMod('GhostReaver', 'FLAG', true, source, state)];
    }
    m = s.match(/^Mana Leech effects also Recover Energy Shield$/i);
    if (m) {
      return [emitScopedMod('ManaLeechAppliesToEs', 'FLAG', true, source, state)];
    }
    m = s.match(/^(?:(Life|Mana|Energy Shield) )?Leech (?:recovers|Recovery is) based on (?:your )?(Chaos|Cold|Fire|Lightning|Elemental) damage (as well as|instead of) Physical damage$/i);
    if (m) {
      const resources = m[1] ? [m[1].toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[1])]
        : ['Life', 'Mana', 'EnergyShield'];
      const damageType = capFirst(m[2]!);
      const replace = m[3]!.toLowerCase() === 'instead of';
      return resources.flatMap(res => [
        emitScopedMod(`${res}LeechFrom${damageType}Damage`, 'FLAG', true, source, state),
        ...(replace ? [emitScopedMod(`No${res}LeechFromPhysicalDamage`, 'FLAG', true, source, state)] : []),
      ]);
    }
  }

  // PoE 2 Mana Cost -> Life Cost / Deflection / Threshold conversions / Chaos ES bypass / Reflected
  m = s.match(/^(\d+(?:\.\d+)?)% of (?:(Skill|Spell) )?Mana Costs? Converted to Life Costs?$/i);
  if (m) {
    const pct = Number(m[1]);
    const extraKw = m[2]?.toLowerCase() === 'spell' ? KeywordFlag.Spell : 0;
    return [
      emitScopedMod('ManaCostConvertToLife', 'BASE', pct, source, state, 0, extraKw),
      emitScopedMod('SkillManaCostConvertToLifeCost', 'BASE', pct, source, state, 0, extraKw),
    ];
  }
  m = s.match(/^Gain (\d+(?:\.\d+)?)% of Mana Cost as Extra Life Cost$/i);
  if (m) {
    return [emitScopedMod('ManaCostGainAsLifeCost', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^Gain Deflection Rating equal to (\d+(?:\.\d+)?)% of Evasion Rating$/i);
  if (m) {
    return [emitScopedMod('DeflectionPerEvasionPct', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^Gain additional (Stun|Ailment|Elemental Ailment) Threshold equal to (\d+(?:\.\d+)?)% of maximum Energy Shield$/i,
  );
  if (m) {
    if (game === 'poe2') {
      return [emitScopedMod(toPascalCase(m[1]!.replace(/^Elemental /i, '')) + 'Threshold', 'BASE', 1, source, state, 0, 0,
        [{ type: 'PercentStat', stat: 'EnergyShield', percent: Number(m[2]) }])];
    }
    return [
      emitScopedMod(`${toPascalCase(m[1]!)}ThresholdFromEsPct`, 'BASE', Number(m[2]), source, state),
    ];
  }
  if (game === 'poe2') {
    const gain = s.match(/^Gain (\d+(?:\.\d+)?)% of maximum Energy Shield as additional (Stun|Ailment|Freeze) Threshold$/i) ??
      s.match(/^Add (\d+(?:\.\d+)?)% of maximum Energy Shield to your (Freeze) Threshold$/i);
    if (gain) {
      return [emitScopedMod(capFirst(gain[2]!) + 'Threshold', 'BASE', 1, source, state, 0, 0,
        [{ type: 'PercentStat', stat: 'EnergyShield', percent: Number(gain[1]) }])];
    }
    const addition = s.match(/^Add (\d+(?:\.\d+)?)% of maximum Energy Shield to your (Stun|Ailment) Threshold$/i);
    const instead = s.match(/^(\d+(?:\.\d+)?)% of your Energy Shield is added to your Stun Threshold(?: instead)?$/i);
    if (addition || instead) {
      const stat = toPascalCase(addition?.[2] ?? 'Stun') + 'ThresholdFromEnergyShield';
      return [emitScopedMod(stat, 'BASE', Number((addition ?? instead)![1]), source, state)];
    }
  }
  m = s.match(/^(\d+(?:\.\d+)?)% of your Energy Shield is added to your Stun Threshold$/i);
  if (m) {
    return [emitScopedMod('StunThresholdFromEsPct', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^(\d+(?:\.\d+)?)% of Chaos Damage taken does not bypass Energy Shield$/i);
  if (m) {
    return [emitScopedMod('ChaosDamageNotBypassEsPct', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^Prevent \+?(\d+)% of Reflected (Elemental|Physical) Damage$/i);
  if (m) {
    return [emitScopedMod(`Reflected${capFirst(m[2]!)}DamagePrevented`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^Cannot take Reflected (Elemental|Physical) Damage$/i);
  if (m) {
    return [emitScopedMod(`${capFirst(m[1]!)}ReflectImmune`, 'FLAG', true, source, state)];
  }
  m = s.match(
    /^Unaffected by (Shocked Ground|Burning Ground|Chilled Ground|Desecrated Ground|Caustic Ground|Bleeding|Poison|Ignite|Shock|Chill|Freeze|Curses|Blind|Maim|Hinder)$/i,
  );
  if (m) {
    const kind = toPascalCase(m[1]!);
    const out = [emitScopedMod(`UnaffectedBy${kind}`, 'FLAG', true, source, state)];
    if (kind === 'Chill') {
      // Upstream PoB1/PoB2 ModParser.lua: `Unaffected by Chill` keeps Condition:Chilled active
      // while zeroing Chill's ActionSpeed impact via `SelfChillEffect MORE -100`.
      out.push(emitScopedMod('SelfChillEffect', 'MORE', -100, source, state));
    }
    return out;
  }
  m = s.match(/^Socketed Gems are Supported by Level (\d+) (.+)$/i);
  if (m) {
    return [emitScopedMod('SocketedSupportedBy', 'LIST', `${m[2]!.trim()} (Lv.${m[1]})`, source, state)];
  }
  m = s.match(/^(?:Skills |Projectiles |Attacks )?Chain \+?(\d+|an) (?:additional )?times?$/i);
  if (m) {
    const val = m[1]!.toLowerCase() === 'an' ? 1 : Number(m[1]);
    return [emitScopedMod('ChainCountMax', 'BASE', val, source, state)];
  }
  if (game === 'poe2') {
    m = s.match(/^(?:(?:Arrows|Projectiles(?: from (?:Attacks|Spells))?) )?Fork(?: an additional time)?$/i);
    if (m) {
      const extraFlags = /from Spells/i.test(s) ? ModFlag.Spell : /from Attacks/i.test(s) ? ModFlag.Attack : /Arrows/i.test(s) ? ModFlag.Bow : 0;
      return [emitScopedMod('ForkCountMax', 'BASE', 1, source, state, ModFlag.Projectile | extraFlags)];
    }
    m = s.match(/^(?:(?:Arrows|Projectiles(?: from (?:Attacks|Spells))?) )?Pierce all [Tt]argets(?: after Forking)?$/i);
    if (m) {
      const extraFlags = /Arrows/i.test(s) ? ModFlag.Bow : 0;
      return [emitScopedMod('PierceAllTargets', 'FLAG', true, source, state, ModFlag.Projectile | extraFlags)];
    }
    m = s.match(/^(?:Projectiles(?: from Spells)? )?cannot (Chain|Fork|Pierce)$/i);
    if (m) {
      const projFlags = (/from Spells/i.test(s) ? ModFlag.Spell : 0) | ModFlag.Projectile;
      return [emitScopedMod(`Cannot${capFirst(m[1]!)}`, 'FLAG', true, source, state, projFlags)];
    }
  }
  m = s.match(/^Non-Vaal Strike Skills target (\d+) additional nearby Enem(?:y|ies)$/i);
  if (m) {
    return [emitScopedMod('StrikeAdditionalTargets', 'BASE', Number(m[1]), source, state, ModFlag.Melee)];
  }
  m = s.match(/^Can have up to (\d+) additional Traps? placed at a time$/i);
  if (m) {
    return [emitScopedMod('ActiveTrapLimit', 'BASE', Number(m[1]), source, state, 0, KeywordFlag.Trap)];
  }
  m = s.match(/^(\d+(?:\.\d+)?)% of damage from Blocked Hits$/i);
  if (m) {
    return [emitScopedMod('BlockedHitDamageTakenPct', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^(\d+(?:\.\d+)?)% of (?:Flask )?Recovery applied Instantly$/i);
  if (m) {
    return [emitScopedMod('FlaskInstantRecoveryPct', 'BASE', Number(m[1]), source, state)];
  }
  if (game === 'poe2') {
    m = s.match(/^Instant Recovery$/i);
    if (m) {
      return [emitScopedMod('FlaskInstantRecoveryPct', 'BASE', 100, source, state)];
    }
    m = s.match(/^(-?\d+(?:\.\d+)?)% (more|less) Recovery if used(?: while on Low (Life|Mana))?$/i);
    if (m) {
      const sign = m[2]!.toLowerCase() === 'less' ? -1 : 1;
      const lowTag = state.tags.find((t) => t.type === 'Condition' && (t.var === 'LowLife' || t.var === 'LowMana'));
      const res = m[3] ? capFirst(m[3]) : lowTag?.type === 'Condition' && lowTag.var === 'LowMana' ? 'Mana' : 'Life';
      const extraTags: ModTag[] = m[3] ? [{ type: 'Condition', var: `Low${res}` }] : [];
      return [
        emitScopedMod(`Flask${res}RecoveryLow${res}`, 'MORE', sign * Number(m[1]), source, state, 0, 0, extraTags),
      ];
    }
    m = s.match(/^(?:Life Flask )?Effects? (?:are|is) not removed when Unreserved (Life|Mana) is Filled$/i);
    if (m) {
      return [emitScopedMod(`${capFirst(m[1]!)}FlaskEffectNotRemoved`, 'FLAG', true, source, state)];
    }
    m = s.match(/^(Life|Mana) Flasks used while on Low \1 apply Recovery Instantly$/i);
    if (m) {
      const res = capFirst(m[1]!);
      return [
        emitScopedMod(`FlaskInstantOnLow${res}`, 'FLAG', true, source, state, 0, 0, [
          { type: 'Condition', var: `Low${res}` },
        ]),
      ];
    }
    m = s.match(/^Removes (\d+(?:\.\d+)?)% of (Life|Mana) Recovered from (Mana|Life) when used$/i);
    if (m) {
      return [emitScopedMod(`FlaskRemoves${capFirst(m[3]!)}OnUse`, 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^Grants (\d+(?:\.\d+)?)% of Life Recovery to Minions$/i);
    if (m) {
      return [emitScopedMod('FlaskLifeRecoveryToMinions', 'BASE', Number(m[1]), source, state, 0, KeywordFlag.Minion)];
    }
    m = s.match(/^Life Recovery from Flasks also applies to Energy Shield$/i);
    if (m) {
      return [emitScopedMod('LifeFlaskRecoveryAppliesToEs', 'FLAG', true, source, state)];
    }
    m = s.match(/^Defend with (\d+)% of Armour$/i);
    if (m) {
      return [emitScopedMod('ArmourDefendPct', 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^Chance to Deflect is Lucky$/i);
    if (m) {
      return [emitScopedMod('DeflectIsLucky', 'FLAG', true, source, state)];
    }
    m = s.match(/^Your Damage with Critical (?:Hits|Strikes) is Lucky$/i);
    if (m) {
      return [emitScopedMod('CritDamageIsLucky', 'FLAG', true, source, state)];
    }
    m = s.match(/^(-?\d+) (Physical|Fire|Cold|Lightning|Chaos) [Dd]amage taken from (?:Projectile Attacks|Attack Hits|Hits)$/i);
    if (m) {
      return [emitScopedMod(`${capFirst(m[2]!)}DamageTakenFlat`, 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^(\d+(?:\.\d+)?) (Physical|Fire|Cold|Lightning|Chaos) [Dd]amage taken (?:per second|on Minion Death)$/i);
    if (m) {
      const stat = /Minion Death/i.test(s) ? `${capFirst(m[2]!)}DamageTakenOnMinionDeath` : `${capFirst(m[2]!)}DegenTaken`;
      return [emitScopedMod(stat, 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^(\d+(?:\.\d+)?)% of Maximum Life taken as Chaos Damage per second$/i);
    if (m) {
      return [emitScopedMod('ChaosDegenPercent', 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^All [Dd]amage(?: from Hits)?(?: against (Bleeding|Poisoned|Chilled|Shocked|Ignited) targets)?(?: with this Weapon)? (?:Contributes to|causes) (Chill Magnitude|Freeze Buildup|Shock Chance|Ignite Magnitude|Poison Magnitude|Pin Buildup|Electrocution? Buildup|Flammability.+)$/i);
    if (m) {
      const extraTags: ModTag[] = m[1] ? [{ type: 'Condition', var: `Enemy${capFirst(m[1])}` }] : [];
      const targetAil = m[2]!.toLowerCase();
      const stat = targetAil.includes('chill')
        ? 'AllDamageContributesToChill'
        : targetAil.includes('freeze')
          ? 'AllDamageContributesToFreeze'
          : targetAil.includes('shock')
            ? 'AllDamageContributesToShock'
            : targetAil.includes('poison')
              ? 'AllDamageContributesToPoison'
              : targetAil.includes('pin')
                ? 'AllDamageContributesToPin'
                : targetAil.includes('electrocut')
                  ? 'AllDamageContributesToElectrocute'
                  : 'AllDamageContributesToIgnite';
      return [emitScopedMod(stat, 'FLAG', true, source, state, 0, 0, extraTags)];
    }
    m = s.match(/^Break Armour equal to (\d+(?:\.\d+)?)% of Physical [Dd]amage dealt$/i);
    if (m) {
      return [emitScopedMod('BreakArmourFromPhysPct', 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^(\d+(?:\.\d+)?)% of your Base Life Regeneration is granted to Allies in your Presence$/i);
    if (m) {
      return [emitScopedMod('AllyLifeRegenFromPlayerBase', 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^(\d+(?:\.\d+)?)% of Damage from (?:Hits|Deflected Hits) is taken from (?:your )?(?:nearest )?(Spectres?|Companions?|Damageable Companions?|Totems?|Shades?)'?s? Life before you$/i);
    if (m) {
      const rawActor = m[2]!.toLowerCase();
      const actor = rawActor.startsWith('spectre')
        ? 'Spectre'
        : rawActor.includes('companion')
          ? 'Companion'
          : rawActor.startsWith('totem')
            ? 'Totem'
            : 'Shade';
      return [emitScopedMod(`DamageTakenFrom${actor}BeforeLife`, 'BASE', Number(m[1]), source, state)];
    }
    m = s.match(/^(?:You )?(?:have |gain )?(Onslaught|Phasing|Unholy Might|Tailwind|Far Shot|Iron Reflexes|Mind over Matter|Zealot's Oath|Soul Eater)(?: for \d+ seconds? on (?:Kill|Critical Hit|Hit))?$/i);
    if (m) {
      const key = toPascalCase(m[1]!);
      const extraTags: ModTag[] = /on Kill$/i.test(s)
        ? [{ type: 'Condition', var: 'KilledRecently' }]
        : /on Critical Hit$/i.test(s)
          ? [{ type: 'Condition', var: 'CritRecently' }]
          : /on Hit$/i.test(s)
            ? [{ type: 'Condition', var: 'HitRecently' }]
            : [];
      return [emitScopedMod(`Condition:${key}`, 'FLAG', true, source, state, 0, 0, extraTags)];
    }
    m = s.match(/^(\d+(?:\.\d+)?)% of (?:(Life|Mana|Energy Shield) )?Leeched from targets affected by Abyssal Wasting is Instant$/i);
    if (m) {
      const prefix = m[2] ? toPascalCase(m[2]) : '';
      return [
        emitScopedMod(`${prefix}InstantLeechPct`, 'BASE', Number(m[1]), source, state, 0, 0, [
          { type: 'Condition', var: 'EnemyAbyssalWasting' },
        ]),
      ];
    }
  }
  m = s.match(/^Warcries have a minimum of (\d+) Power$/i);
  if (m) {
    return [emitScopedMod('WarcryMinimumPower', 'BASE', Number(m[1]), source, state, 0, KeywordFlag.Warcry)];
  }
  m = s.match(/^Remnants can be collected from (\d+)% further away$/i);
  if (m) {
    return [emitScopedMod('RemnantCollectRange', 'INC', Number(m[1]), source, state)];
  }
  m = s.match(
    /^\+?(\d+(?:\.\d+)?)% (?:Surpassing )?chance (?:for (?:Spell Skills|Attack Skills|Projectiles|Bow Skills) )?to fire (?:an|(\d+)) additional (?:Projectiles?|Arrows?)$/i,
  );
  if (m) {
    return [emitScopedMod('ExtraProjectileChance', 'BASE', Number(m[1]), source, state, ModFlag.Projectile)];
  }
  m = s.match(
    /^(\d+(?:\.\d+)?)% chance (?:to Recover (\d+(?:\.\d+)?)% of (Life|Mana|Energy Shield) when you use a Skill|to gain a Flask Charge when you deal a Critical Strike|to gain (?:a |an )?(?:Power|Frenzy|Endurance|Unholy Might)? ?Charge?s?.*)$/i,
  );
  if (m) {
    const lower = s.toLowerCase();
    const stat = lower.includes('recover')
      ? 'RecoverOnSkillUseChance'
      : lower.includes('flask charge')
        ? 'FlaskChargeOnCritChance'
        : lower.includes('unholy might')
          ? 'UnholyMightOnKillChance'
          : 'ChargeGainChance';
    return [emitScopedMod(stat, 'BASE', Number(m[1]), source, state)];
  }

  // Instant Leech %
  m = s.match(/^(\d+(?:\.\d+)?)% of (?:(Life|Mana|Energy Shield) )?Leech is Instant$/i);
  if (m) {
    const prefix = m[2] ? toPascalCase(m[2]) : '';
    return [emitScopedMod(`${prefix}InstantLeechPct`, 'BASE', Number(m[1]), source, state)];
  }

  // Life/Mana/ES/Runic Ward on Kill / Hit / Block / Used
  m = s.match(
    /^(?:Gain |Grants )?\+?(-?\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward) (?:gained )?(?:per (?:(?:Ignited|Shocked|Frozen|Chilled|Bleeding|Poisoned) )?Enemy Killed|on Kill|on Killing an? (?:Shocked|Frozen|Ignited|Chilled|Bleeding|Poisoned) Enemy)$/i,
  );
  if (m) {
    const rawRes = m[2]!.toLowerCase();
    const res = rawRes === 'energy shield' ? 'EnergyShield' : rawRes === 'runic ward' ? 'Ward' : capFirst(m[2]!);
    return [emitScopedMod(`${res}OnKill`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^(?:Gain |Grants )?\+?(-?\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward) (?:gained )?(?:per Enemy Hit|for each Enemy Hit|on Hit)$/i,
  );
  if (m) {
    const rawRes = m[2]!.toLowerCase();
    const res = rawRes === 'energy shield' ? 'EnergyShield' : rawRes === 'runic ward' ? 'Ward' : capFirst(m[2]!);
    return [emitScopedMod(`${res}OnHit`, 'BASE', Number(m[1]), source, state, ModFlag.Hit)];
  }
  m = s.match(
    /^(?:Gain |Recover )?(-?\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward) (?:gained )?(?:when you Block|on Block)$/i,
  );
  if (m) {
    const rawRes = m[2]!.toLowerCase();
    const res = rawRes === 'energy shield' ? 'EnergyShield' : rawRes === 'runic ward' ? 'Ward' : capFirst(m[2]!);
    return [emitScopedMod(`${res}OnBlock`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^Recover (-?\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward) when Used$/i);
  if (m) {
    const rawRes = m[2]!.toLowerCase();
    const res = rawRes === 'energy shield' ? 'EnergyShield' : rawRes === 'runic ward' ? 'Ward' : capFirst(m[2]!);
    return [emitScopedMod(`Flask${res}OnUse`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^Recover (-?\d+(?:\.\d+)?)% of (?:maximum )?(Life|Mana|Energy Shield|Runic Ward)(?: over \d+ seconds?)? (on Kill|when you Block|when you use a Flask|when you use a Guard Skill|when you use a Skill)$/i,
  );
  if (m) {
    const rawRes = m[2]!.toLowerCase();
    const res = rawRes === 'energy shield' ? 'EnergyShield' : rawRes === 'runic ward' ? 'Ward' : capFirst(m[2]!);
    const trigger = m[3]!.toLowerCase();
    const stat = trigger === 'on kill'
      ? `${res}OnKillPercent`
      : trigger === 'when you block'
        ? `${res}OnBlockPercent`
        : `${res}RecoveryOnTriggerPercent`;
    return [emitScopedMod(stat, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^(?:You )?Lose (-?\d+(?:\.\d+)?)% of (?:maximum )?(Life|Mana|Energy Shield) on Kill$/i);
  if (m) {
    const res = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[2]!);
    return [emitScopedMod(`${res}OnKillPercent`, 'BASE', -Number(m[1]), source, state)];
  }
  m = s.match(/^(?:You )?Lose (-?\d+(?:\.\d+)?) (Life|Mana|Energy Shield) (?:per [Ee]nemy [Kk]illed|on Kill|per Enemy Hit(?: with Spells)?)$/i);
  if (m) {
    const res = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : capFirst(m[2]!);
    const isHit = /Hit/i.test(s);
    const extraFlags = /with Spells/i.test(s) ? ModFlag.Spell | ModFlag.Hit : isHit ? ModFlag.Hit : 0;
    return [emitScopedMod(`${res}On${isHit ? 'Hit' : 'Kill'}`, 'BASE', -Number(m[1]), source, state, extraFlags)];
  }

  // Gem Levels & Quality (+N to Level of [all|Socketed] ... Gems/Skills)
  m = s.match(
    /^\+(\d+) to Level of (?:(all|Socketed) )?(?:([A-Za-z ]+?) )?(Support )?(?:Skill )?(?:Gems?|Skills?)$/i,
  );
  if (m && (m[2] || m[3] || m[4])) {
    const isSocketed = m[2]?.toLowerCase() === 'socketed';
    const isSup = Boolean(m[4]);
    const rawFilter = m[3]?.trim();
    const filterKey =
      normalizeGemFilterTokens(rawFilter) ||
      (rawFilter ? rawFilter.toLowerCase().replace(/\s+/g, '+') : 'all');
    const prefix = isSocketed
      ? isSup
        ? 'SocketedGemLevelSup'
        : 'SocketedGemLevel'
      : isSup
        ? 'GemLevelSup'
        : 'GemLevel';
    return [emitScopedMod(`${prefix}:${filterKey}`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^\+(\d+)% to Quality of (all|Socketed) (?:([A-Za-z ]+?) )?(?:Skill )?(?:Gems?|Skills?)$/i,
  );
  if (m) {
    const isSocketed = m[2]!.toLowerCase() === 'socketed';
    const rawFilter = m[3]?.trim();
    const filterKey =
      normalizeGemFilterTokens(rawFilter) ||
      (rawFilter ? rawFilter.toLowerCase().replace(/\s+/g, '+') : 'all');
    const prefix = isSocketed ? 'SocketedGemQuality' : 'GemQuality';
    return [emitScopedMod(`${prefix}:${filterKey}`, 'BASE', Number(m[1]), source, state)];
  }

  // Armour applies to Elemental Damage
  m = s.match(
    /^\+?(\d+(?:\.\d+)?)% of Armour(?: also)? applies to (Fire, Cold and Lightning|Elemental|Fire|Cold|Lightning) Damage(?: taken)?(?: from Hits)?$/i,
  );
  if (m) {
    const target = m[2]!.toLowerCase();
    const stat =
      target === 'elemental' || target.includes('fire, cold')
        ? 'ArmourAppliesToEle'
        : `ArmourAppliesTo${capFirst(target)}`;
    return [emitScopedMod(stat, 'BASE', Number(m[1]), source, state)];
  }

  // Extra Exposure
  m = s.match(
    /^(?:(Fire|Cold|Lightning|Elemental) )?Exposure you inflict applies (?:an extra|at least) -(\d+)% to (?:the affected |(?:Fire|Cold|Lightning) )?Resistances?$/i,
  );
  if (m) {
    return [emitScopedMod('ExtraExposure', 'BASE', Number(m[2]), source, state)];
  }

  // Base Crit Chance Override
  m = s.match(
    /^Base Critical (?:Strike|Hit) Chance(?: for (Attacks|Spells)(?: with Weapons)?)? is (\d+(?:\.\d+)?)%$/i,
  );
  if (m) {
    const scope = (m[1] ?? '').toLowerCase();
    const stat = scope === 'spells' ? 'SpellBaseCritOverride' : 'WeaponBaseCritChance';
    const extraFlags = scope === 'spells' ? ModFlag.Spell : scope === 'attacks' ? ModFlag.Attack : 0;
    return [emitScopedMod(stat, 'OVERRIDE', Number(m[2]), source, state, extraFlags)];
  }

  // Impale extra hits
  m = s.match(/^Impales you inflict last (\d+) additional Hits?$/i);
  if (m) {
    return [emitScopedMod('ImpaleStacksMax', 'BASE', Number(m[1]), source, state, ModFlag.Attack)];
  }

  // Additional Curse
  m = s.match(/^(?:You can apply )?(\d+|an) additional Curses?$/i);
  if (m) {
    const val = m[1]!.toLowerCase() === 'an' ? 1 : Number(m[1]);
    return [emitScopedMod('EnemyCurseLimit', 'BASE', val, source, state)];
  }

  // Pierce count
  m = s.match(/^(?:Projectiles |Arrows )?Pierce (\d+|an) additional Targets?$/i);
  if (m) {
    const val = m[1]!.toLowerCase() === 'an' ? 1 : Number(m[1]);
    return [emitScopedMod('PierceCount', 'BASE', val, source, state, ModFlag.Projectile)];
  }

  // Immunities ("Cannot be X", "Immune to X", "Immunity to X", "X cannot be inflicted on you")
  m = s.match(
    /^(?:Immune|Immunity) to (Chaos|Elemental|Fire|Cold|Lightning|Bleeding|Corrupted Blood|Poison|Curse|Curses|Stun|Stuns|Freeze|Chill|Shock|Ignite|Exposure|Maim|Elemental Ailments|Damage)(?: Damage)?(?:(?:,| and) (Bleeding|Corrupted Blood|Poison|Freeze|Chill|Shock|Ignite|Curses|Stuns))*(?: and (Bleeding|Corrupted Blood|Poison|Freeze|Chill|Shock|Ignite|Curses|Stuns))?$/i,
  );
  if (m) {
    const norm = (x: string) => {
      const l = x.toLowerCase();
      if (l === 'bleeding') return 'Bleed';
      if (l === 'curses') return 'Curse';
      if (l === 'stuns') return 'Stun';
      return toPascalCase(x);
    };
    const body = s.replace(/^(?:Immune|Immunity) to /i, '').replace(/ Damage$/i, '');
    const items = body.split(/,\s*|\s+and\s+/i).map((x) => x.trim()).filter(Boolean);
    return items.map((item) => emitScopedMod(`${norm(item)}Immune`, 'FLAG', true, source, state));
  }
  m = s.match(
    /^(?:You )?[Cc]annot be (Chilled or Frozen|Frozen|Chilled|Shocked|Ignited|Stunned|Light Stunned|Heavy Stunned|Blinded|Hindered|Maimed|Poisoned|Cursed|Slowed|Knocked Back|Electrocuted|Pinned)$/i,
  );
  if (m) {
    if (/^Chilled or Frozen$/i.test(m[1]!)) {
      return [
        emitScopedMod('CannotBeChilled', 'FLAG', true, source, state),
        emitScopedMod('CannotBeFrozen', 'FLAG', true, source, state),
      ];
    }
    return [emitScopedMod(`CannotBe${toPascalCase(m[1]!)}`, 'FLAG', true, source, state)];
  }
  m = s.match(
    /^(Corrupted Blood|Bleeding|Poison|Ignite|Shock|Chill|Freeze|Damaging Ailments|Elemental Ailments) cannot be inflicted on you$/i,
  );
  if (m) {
    return [emitScopedMod(`${toPascalCase(m[1]!)}Immune`, 'FLAG', true, source, state)];
  }

  // Faster / Slower trailing forms (accepting optional signed negative rolls)
  m = s.match(/^Damaging Ailments(?: you inflict)? deal damage (-?\d+(?:\.\d+)?)% (faster|slower)$/i);
  if (m) {
    const sign = m[2]!.toLowerCase() === 'slower' ? -1 : 1;
    return [emitScopedMod('AilmentFaster', 'INC', sign * Number(m[1]), source, state)];
  }
  m = s.match(/^(Ignites?|Bleeding|Poisons?)(?: you inflict)? deals? Damage (-?\d+(?:\.\d+)?)% (faster|slower)$/i);
  if (m) {
    const kind = m[1]!.toLowerCase().startsWith('ignit')
      ? 'Ignite'
      : m[1]!.toLowerCase().startsWith('bleed')
        ? 'Bleed'
        : 'Poison';
    const sign = m[3]!.toLowerCase() === 'slower' ? -1 : 1;
    return [emitScopedMod(`${kind}Faster`, 'INC', sign * Number(m[2]), source, state)];
  }
  m = s.match(/^Revive (-?\d+(?:\.\d+)?)% (faster|slower)$/i);
  if (m) {
    const sign = m[2]!.toLowerCase() === 'slower' ? -1 : 1;
    return [emitScopedMod('ReviveSpeed', 'INC', sign * Number(m[1]), source, state)];
  }
  m = s.match(/^(Debuffs|Buffs) on you expire (-?\d+(?:\.\d+)?)% (faster|slower)$/i);
  if (m) {
    const sign = m[3]!.toLowerCase() === 'slower' ? -1 : 1;
    return [emitScopedMod(`${capFirst(m[1]!)}ExpiryRate`, 'INC', sign * Number(m[2]), source, state)];
  }
  m = s.match(/^Inherent loss of Rage is (-?\d+(?:\.\d+)?)% (slower|faster)$/i);
  if (m) {
    const sign = m[2]!.toLowerCase() === 'slower' ? -1 : 1;
    return [emitScopedMod('RageLossRate', 'INC', sign * Number(m[1]), source, state)];
  }

  // Flask / Charm / Socket / Rage / Utility structural patterns
  m = s.match(/^(?:(?:(Life|Mana) )?Flasks gain|Gains) (\d+(?:\.\d+)?) [Cc]harges?(?: every (\d+(?:\.\d+)?) [Ss]econds?| per [Ss]econd)$/i);
  if (m) {
    const prefix = m[1] ? capFirst(m[1]) : '';
    const rate = m[3] ? Number(m[2]) / Math.max(0.01, Number(m[3])) : Number(m[2]);
    return [emitScopedMod(`${prefix}FlaskChargesPerSec`, 'BASE', rate, source, state)];
  }
  m = s.match(/^Has (\d+) (?:(Abyssal|Augment) )?Sockets?$/i);
  if (m) {
    const prefix = m[2] ? capFirst(m[2]) : '';
    return [emitScopedMod(`${prefix}SocketCount`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^(?:Has |\+)(\d+) Charm Slots?$/i);
  if (m) {
    return [emitScopedMod('CharmSlots', 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^Gain (\d+) Rage(?: on (?:Melee |Attack |Melee Weapon )?Hit| when Hit by an Enemy)?$/i);
  if (m) {
    return [emitScopedMod('RageOnHit', 'BASE', Number(m[1]), source, state, ModFlag.Hit)];
  }
  m = s.match(/^Reflects (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to (?:Melee )?Attackers$/i);
  if (m) {
    return [emitScopedMod(`Thorns${capFirst(m[2]!)}Damage`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^Grants (?:Skill:\s*)?(?:Level (\d+) )?([A-Za-z][A-Za-z ':-]+)$/i);
  if (m && !/^\d+ Passive Skill Points?$/i.test(m[2]!)) {
    return [emitScopedMod('GrantedSkill', 'LIST', m[2]!.trim(), source, state)];
  }
  m = s.match(/^Break (\d+)% increased Armour$/i);
  if (m) {
    return [emitScopedMod('ArmourBreak', 'INC', Number(m[1]), source, state)];
  }
  m = s.match(/^(?:You have )?Culling Strike$/i);
  if (m) {
    return [emitScopedMod('CullingStrike', 'FLAG', true, source, state)];
  }
  m = s.match(/^are (Unnerved|Intimidated|Hindered|Maimed|Blinded|Chilled|Shocked|Taunted|Crushed)$/i);
  if (m) {
    return [emitScopedMod(`Enemy${capFirst(m[1]!)}`, 'FLAG', true, source, state)];
  }

  return null;
}

// ============================================================================
// Stage 3B & Stage 4: Standard `formList` + `MOD_NAME_TABLE` Lookup
// ============================================================================

function lookupModName(rawStem: string, game?: GameId): ModNameTarget | undefined {
  const cleaned = rawStem
    .trim()
    .replace(/\.+$/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();

  const effectiveGame: GameId = game ?? 'poe1';
  const pick = (key: string): ModNameTarget | undefined => {
    const t = MOD_NAME_TABLE[key];
    if (!t) return undefined;
    if (t.game && t.game !== effectiveGame) return undefined;
    return t;
  };

  const direct = pick(cleaned);
  if (direct) return direct;

  // Strip leading "global " filler and re-check
  if (cleaned.startsWith('global ')) {
    const noGlobal = pick(cleaned.slice(7).trim());
    if (noGlobal) return noGlobal;
  }

  // Strip leading "additional " filler and re-check
  if (cleaned.startsWith('additional ')) {
    const noAdd = pick(cleaned.slice(11).trim());
    if (noAdd) return noAdd;
  }

  // Strip leading "all " filler and re-check
  if (cleaned.startsWith('all ')) {
    const noAll = pick(cleaned.slice(4).trim());
    if (noAll) return noAll;
  }

  return undefined;
}

let _nextOmniGroupId = 1;

/** Allocates a unique monotonic identity for a logical multi-attribute modifier group. */
export function nextOmniGroupId(): number {
  return _nextOmniGroupId++;
}

function emitFromTarget(
  target: ModNameTarget,
  modType: ModType,
  value: number,
  source: string,
  state: PeelState,
): Mod[] {
  const effectiveScope: ActorScope =
    state.actorScope !== 'player' ? state.actorScope : (target.actorScope ?? 'player');
  const effectiveState: PeelState =
    effectiveScope === state.actorScope ? state : { ...state, actorScope: effectiveScope };

  const names =
    modType === 'BASE' && target.baseNames ? target.baseNames : target.names;
  const finalType = target.forceType ?? modType;

  // Special case: Minion "Attack and Cast Speed" maps to a single MinionSpeed mod (flags = 0)
  if (
    effectiveScope === 'minion' &&
    names.length === 2 &&
    names[0] === 'Speed' &&
    names[1] === 'Speed'
  ) {
    return [
      emitScopedMod(
        'Speed',
        finalType,
        value,
        source,
        effectiveState,
        target.flags ?? 0,
        target.keywordFlags ?? 0,
        target.tags ?? [],
      ),
    ];
  }

  const isMultiAttrTarget =
    (names.length === 2 || names.length === 3) &&
    names.every((n) => n === 'Str' || n === 'Dex' || n === 'Int');
  const omniDiv = isMultiAttrTarget ? (names.length as 2 | 3) : undefined;
  const omniGroupId = omniDiv ? nextOmniGroupId() : undefined;

  return names.map((statName, idx) => {
    const m = emitScopedMod(
      statName,
      finalType,
      value,
      source,
      effectiveState,
      (target.flags ?? 0) | (target.perNameFlags?.[idx] ?? 0),
      target.keywordFlags ?? 0,
      target.tags ?? [],
    );
    return omniDiv ? { ...m, omniDiv, omniGroupId } : m;
  });
}

interface MidLineResolvedTarget {
  target: ModNameTarget;
  extraFlags: number;
  extraKeywordFlags: number;
  extraTags: ModTag[];
  actorScope?: ActorScope;
  slotScope?: SlotScope;
}

/**
 * Resolves a numeric-form tail against `MOD_NAME_TABLE`, falling back to iterative
 * mid-line scope extraction (e.g. "+4.5% to Fire Spell Critical Hit Chance",
 * "+113% to Melee Critical Damage Bonus", "15% increased Hazard Critical Hit Chance",
 * "+14% to Critical Damage Bonus with Elemental Skills").
 */
function resolveTargetWithMidLineScopes(
  rawStem: string,
  game?: GameId,
): MidLineResolvedTarget | undefined {
  const effectiveGame: GameId = game ?? 'poe1';
  const direct = lookupModName(rawStem, effectiveGame);
  if (direct) {
    return { target: direct, extraFlags: 0, extraKeywordFlags: 0, extraTags: [] };
  }
  if (effectiveGame === 'poe1') return undefined;

  let stem = rawStem.trim().replace(/\.+$/, '').replace(/\s+/g, ' ');
  let extraFlags = 0;
  let extraKeywordFlags = 0;
  const extraTags: ModTag[] = [];
  let actorScope: ActorScope | undefined;
  let slotScope: SlotScope | undefined;

  for (let iter = 0; iter < 5; iter++) {
    let peeled = false;

    for (const rule of MIDLINE_SUFFIX_SCOPE_RULES) {
      if (rule.game && rule.game !== effectiveGame) continue;
      const m = stem.match(rule.regex);
      if (m && m[0].length < stem.length) {
        if (rule.flags) extraFlags |= rule.flags;
        if (rule.keywordFlags) extraKeywordFlags |= rule.keywordFlags;
        if (rule.tags) extraTags.push(...rule.tags);
        if (rule.actorScope && !actorScope) actorScope = rule.actorScope;
        if (rule.slotScope && !slotScope) slotScope = rule.slotScope;
        stem = stem.slice(0, stem.length - m[0].length).trim();
        peeled = true;
        break;
      }
    }

    if (!peeled) {
      for (const rule of MIDLINE_PREFIX_SCOPE_RULES) {
        if (rule.game && rule.game !== effectiveGame) continue;
        const m = stem.match(rule.regex);
        if (m && m[0].length < stem.length) {
          if (rule.flags) extraFlags |= rule.flags;
          if (rule.keywordFlags) extraKeywordFlags |= rule.keywordFlags;
          if (rule.tags) extraTags.push(...rule.tags);
          if (rule.actorScope && !actorScope) actorScope = rule.actorScope;
          if (rule.slotScope && !slotScope) slotScope = rule.slotScope;
          stem = stem.slice(m[0].length).trim();
          peeled = true;
          break;
        }
      }
    }

    if (!peeled) break;
    const hit = lookupModName(stem, game);
    if (hit) {
      return { target: hit, extraFlags, extraKeywordFlags, extraTags, actorScope, slotScope };
    }
  }

  return undefined;
}

function matchFormAndLookup(state: PeelState, source: string, game?: GameId): Mod[] {
  const s = state.stem;

  // 1. PEN form: "[Attack|Spell] Damage [with Weapons] Penetrates X% [of Enemy] <Element> Resistance(s)"
  let m = s.match(
    /^(?:(Attack|Spell) )?(?:Damage(?: with Weapons)? )?Penetrates? (\d+(?:\.\d+)?)% (?:of (?:Enemy |Cursed Enemies'? )?)?(Fire|Cold|Lightning|Chaos|Elemental) Resistances?$/i,
  );
  if (m) {
    const scope = (m[1] ?? '').toLowerCase();
    const extraFlags = scope === 'attack' ? ModFlag.Attack : scope === 'spell' ? ModFlag.Spell : 0;
    const val = Number(m[2]);
    const el = capFirst(m[3]!);
    return [emitScopedMod(`${el}Penetration`, 'BASE', val, source, state, extraFlags)];
  }

  // 2. REGENPERCENT / REGENFLAT
  const normRegenRes = (raw: string): string => {
    const l = raw.toLowerCase();
    if (l === 'energy shield') return 'EnergyShield';
    if (l === 'runic ward' || l === 'ward') return 'Ward';
    return capFirst(raw);
  };
  m = s.match(
    /^(?:You )?Regenerate (\d+(?:\.\d+)?)% of (?:your )?(?:maximum )?(Life|Mana|Energy Shield|Runic Ward|Ward) per second$/i,
  );
  if (m) {
    return [emitScopedMod(`${normRegenRes(m[2]!)}RegenPercent`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^(\d+(?:\.\d+)?)% of (?:maximum )?(Life|Mana|Energy Shield|Runic Ward|Ward) Regenerat(?:ed|ion) per second$/i,
  );
  if (m) {
    return [emitScopedMod(`${normRegenRes(m[2]!)}RegenPercent`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^(?:You )?Regenerate (\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward|Ward|Rage) per second$/i,
  );
  if (m) {
    return [emitScopedMod(`${normRegenRes(m[2]!)}Regen`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(
    /^(\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward|Ward|Rage) Regenerat(?:ed|ion) per second$/i,
  );
  if (m) {
    return [emitScopedMod(`${normRegenRes(m[2]!)}Regen`, 'BASE', Number(m[1]), source, state)];
  }

  // 3. DEGENPERCENT / DEGENFLAT
  m = s.match(
    /^(?:You )?Lose (\d+(?:\.\d+)?)% (?:of (?:your )?(?:maximum )?)?(Life|Mana|Energy Shield|Runic Ward|Ward) per second$/i,
  );
  if (m) {
    return [emitScopedMod(`${normRegenRes(m[2]!)}DegenPercent`, 'BASE', Number(m[1]), source, state)];
  }
  m = s.match(/^(?:You )?Lose (\d+(?:\.\d+)?) (Life|Mana|Energy Shield|Runic Ward|Ward) per second$/i);
  if (m) {
    return [emitScopedMod(`${normRegenRes(m[2]!)}Degen`, 'BASE', Number(m[1]), source, state)];
  }

  // 4. DOUBLED / HALVED form ("Accuracy Rating is Doubled", "Evasion Rating from Equipped Body Armour is halved")
  m = s.match(/^(.+?) (?:is|are) (Doubled|Halved)$/i);
  if (m) {
    const cleanedStem = m[1]!.trim().replace(/costs$/i, 'cost');
    const resolved = resolveTargetWithMidLineScopes(cleanedStem, game);
    if (resolved) {
      const mergedState: PeelState = {
        ...state,
        flags: state.flags | resolved.extraFlags,
        keywordFlags: state.keywordFlags | resolved.extraKeywordFlags,
        tags: resolved.extraTags.length ? [...state.tags, ...resolved.extraTags] : state.tags,
        actorScope: state.actorScope !== 'player' ? state.actorScope : (resolved.actorScope ?? state.actorScope),
        slotScope: state.slotScope ?? resolved.slotScope,
      };
      const val = m[2]!.toLowerCase() === 'halved' ? -50 : 100;
      return emitFromTarget(resolved.target, 'MORE', val, source, mergedState);
    }
  }

  // 5. Standard numeric forms: INC / RED / FASTER / SLOWER / MORE / LESS / CHANCE / BASE
  const formAttempts: Array<{ regex: RegExp; type: ModType; sign: 1 | -1; stemGroup: number }> = [
    { regex: /^(-?\d+(?:\.\d+)?)% increased (.+)$/i, type: 'INC', sign: 1, stemGroup: 2 },
    { regex: /^(-?\d+(?:\.\d+)?)% reduced (.+)$/i, type: 'INC', sign: -1, stemGroup: 2 },
    { regex: /^(-?\d+(?:\.\d+)?)% faster (.+)$/i, type: 'INC', sign: 1, stemGroup: 2 },
    { regex: /^(-?\d+(?:\.\d+)?)% slower (.+)$/i, type: 'INC', sign: -1, stemGroup: 2 },
    { regex: /^(-?\d+(?:\.\d+)?)% more (.+)$/i, type: 'MORE', sign: 1, stemGroup: 2 },
    { regex: /^(-?\d+(?:\.\d+)?)% less (.+)$/i, type: 'MORE', sign: -1, stemGroup: 2 },
    {
      regex: /^a (-?\d+(?:\.\d+)?)% (longer Perfect Timing window)$/i,
      type: 'INC',
      sign: 1,
      stemGroup: 2,
    },
    {
      regex: /^(?:an? )?([+-]?\d+(?:\.\d+)?)% (?:additional |Surpassing )?chance (?:for (?:Attack Hits|Spell Skills|Projectiles|Flasks you use|Lightning Skills|Fire Skills|Cold Skills|Hits) )?(to .+)$/i,
      type: 'BASE',
      sign: 1,
      stemGroup: 2,
    },
    {
      regex: game === 'poe2' ? /^(?:Grants?|Gain) (\d+(?:\.\d+)?) (.+)$/i : /^Grants? (\d+(?:\.\d+)?) (.+)$/i,
      type: 'BASE',
      sign: 1,
      stemGroup: 2,
    },
    {
      regex: /^([+-]?\d+(?:\.\d+)?)%? (?:to |additional )?(.+)$/i,
      type: 'BASE',
      sign: 1,
      stemGroup: 2,
    },
  ];

  for (const attempt of formAttempts) {
    const fm = s.match(attempt.regex);
    if (!fm) continue;
    const val = attempt.sign * Number(fm[1]);
    if (!Number.isFinite(val)) continue;
    const resolved = resolveTargetWithMidLineScopes(fm[attempt.stemGroup]!, game);
    if (resolved) {
      const mergedState: PeelState =
        resolved.extraFlags ||
        resolved.extraKeywordFlags ||
        resolved.extraTags.length > 0 ||
        resolved.actorScope ||
        resolved.slotScope
          ? {
              ...state,
              flags: state.flags | resolved.extraFlags,
              keywordFlags: state.keywordFlags | resolved.extraKeywordFlags,
              tags: resolved.extraTags.length
                ? [...state.tags, ...resolved.extraTags]
                : state.tags,
              actorScope:
                state.actorScope !== 'player'
                  ? state.actorScope
                  : (resolved.actorScope ?? state.actorScope),
              slotScope: state.slotScope ?? resolved.slotScope,
            }
          : state;
      return emitFromTarget(resolved.target, attempt.type, val, source, mergedState);
    }
  }

  return [];
}

function parseSingleNormalizedLine(
  canonical: string,
  source: string,
  options?: CompositionalParseOptions,
): Mod[] {
  let line = canonical;

  // Enforce PoE 2 Shaman-only Bonded gate
  const bondedMatch = line.match(/^Bonded:\s*(.+)$/i);
  if (bondedMatch) {
    if (!options?.allowBonded) return [];
    line = bondedMatch[1]!.trim();
    if (!line) return [];
  }

  if (options?.game === 'poe1') {
    const socket = line.match(/^(.+) per (Red|Green|Blue|White) Socket$/i);
    if (socket) {
      const color = socket[2]![0]!.toUpperCase() + socket[2]!.slice(1).toLowerCase();
      const slot = options.slotName ?? source.match(/^Item \(([^)]+)\)/i)?.[1];
      const variable = slot ? `${color}SocketIn${slot}` : `${color}Socket`;
      return parseSingleNormalizedLine(socket[1]!, source, options).map(mod => ({
        ...mod,
        tags: [...(mod.tags ?? []), { type: 'Multiplier', var: variable }],
      }));
    }
  }

  // Fast check for exact pre-peel Keystones & pool zeroing overrides
  const prePeel = matchPrePeelStructural(line, source, options?.game);
  if (prePeel) return prePeel;

  // Stages 1 & 2: Peel actor scopes, conditions, multipliers, per-stat, weapon/skill/element flags
  const peeled = peelStage1AndStage2(line, options?.game);

  // Stage 3A: Post-peel structural patterns (conversions, gain-as-extra, flat added damage, leech, etc.)
  const postStructural = matchPostPeelStructural(peeled, source, options?.game);
  if (postStructural) return postStructural;

  // Stage 3B & 4: Standard numeric forms (`formList`) + Mid-line scope extraction + `MOD_NAME_TABLE` lookup
  return matchFormAndLookup(peeled, source, options?.game);
}

/**
 * PoB-authentic 4-stage compositional modifier parser for PoE 1 and PoE 2.
 * Supports multi-line strings (splitting on `\n`), PoB brace tags, PoE 2 `[Key|Display]`
 * markup, and bilingual ZH/EN normalization.
 */
export function parseModCompositional(
  rawLine: string,
  source: string,
  options?: CompositionalParseOptions,
): Mod[] {
  const lines = splitAndNormalizeModLines([rawLine]);
  if (lines.length === 0) return [];
  const mods: Mod[] = [];
  for (const line of lines) {
    mods.push(...parseSingleNormalizedLine(line, source, options));
  }
  return mods;
}
