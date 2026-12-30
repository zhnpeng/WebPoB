import { isPoe2NoRadiusSocket } from './poe2/jewelAndTreePoe2.js';
/** Timeless item parsing, conquests and build-time passive tree transformations. */
import {
  isVariantActiveForItem,
  KeywordFlag,
  ModFlag,
  type GameId,
  type Item,
  type Mod,
  type PassiveNode,
  type PassiveTreeData,
  type TreeSpec,
} from '@webpob/core';
import { filterPoe2LimitedJewels, getPoe2TimeLostRadiusScale } from './poe2/jewelAndTreePoe2.js';
import { computeSmallPassiveEffectMultiplier } from './ascendancyMods.js';
import { getTimelessJewelData, lookupUniqueNameEnFromZh } from '@webpob/data';
import { matchPoe2TimelessNotable, normalizeStatLineToEn } from '@webpob/i18n';
import { getJewelRadiusPx, resolveJewelRadiusLabel, scaleStatLineNumeric, type JewelRadiusLabel } from './jewelAndTreeSetup.js';
import { parseModLines } from './modParser.js';
import { POE1_EXPANSION_SOCKETS } from './poe1/clusterJewelGraph.js';
import { solvePoe2TimelessSocket, type Poe2SolvedTimelessNotable } from './poe2/poe2TimelessSolver.js';
import {
  getAllocatedNodesInRadius,
  mkMod,
  resolveRadiusLabelFromItem,
  stripPobTags,
} from './timelessRuntimeHelpers.js';
import {
  type EvaluateTimelessJewelsOptions,
  type ParsedTimelessJewel,
  type TimelessJewelDetail,
  type TimelessJewelKeystoneReplacement,
  type TimelessJewelResult,
  type TimelessJewelType,
} from './timelessRuntimeTypes.js';
interface TimelessConquerorSpec {
  keystoneName: string;
  descriptionLines: string[];
  buildMods: (source: string) => Mod[];
  supremeOstentation?: boolean;
  lifeGainAsEsPct?: number;
  noStrLifeBonus?: boolean;
  noDexAccuracyBonus?: boolean;
  noIntManaBonus?: boolean;
  powerOfPurpose?: { manaConvertedPct: number; armourMultiplier: number };
}

export function getConquerorKeystoneSpec(
  jewelType: TimelessJewelType,
  conqueror: string,
  game: GameId,
): TimelessConquerorSpec | null {
  const c = conqueror.trim().toLowerCase();

  if (game === 'poe1' && ['Festering Vengeance', 'Extinguishing Grasp', 'Baleful Dominion', 'Destructive Aspiration'].includes(jewelType)) {
    const specs: Record<string, { name: string; lines: string[] }> = {
      tecrod: { name: 'Overwhelming Hate', lines: ['20% less maximum Life', 'Increases and reductions to Maximum Life also apply to Maximum Rage at 20% Value'] },
      ulaman: { name: 'Weighted Exchange', lines: ['Take 15% more damage from Non-Critical Strikes', 'Take 30% less damage from Critical Strikes'] },
      kurgal: { name: 'Reconstructed Essence', lines: ['Life Recoup also recovers Mana', '50% less recovery from Recoup'] },
      amanamu: { name: 'The Loyal Few', lines: ['Minions take 10% less Damage while you have a Zombie', 'Minions deal 10% more Damage while you have a Skeleton',
        'Minions gain 10% of Non-Chaos Damage as extra Chaos Damage while you have a Spectre', 'Maximum number of raised Spectres, Skeletons and Zombies is 1'] },
    };
    const spec = specs[c];
    if (spec) return { keystoneName: spec.name, descriptionLines: spec.lines, buildMods: source => parseModLines(spec.lines, source, { game }) };
  }

  if (game === "poe1") {
    const legacySpecs: Partial<Record<TimelessJewelType, Record<string, {
      name: string; lines: string[]; buildMods: TimelessConquerorSpec["buildMods"];
    }>>> = {
      "Militant Faith": { venarius: {
        name: "The Agnostic",
        lines: ["Removes all Energy Shield", "While not on Full Life, Sacrifice 20% of Mana per Second to Recover that much Life"],
        buildMods: src => [
          mkMod("TheAgnostic", "FLAG", true, src),
          mkMod("EnergyShield", "OVERRIDE", 0, src),
          mkMod("AgnosticManaSacrificePct", "BASE", 20, src),
        ],
      } },
      "Lethal Pride": { kiloava: {
        name: "Glancing Blows",
        lines: ["Chance to Block Attack Damage is doubled", "Chance to Block Spell Damage is doubled", "You take 65% of Damage from Blocked Hits"],
        buildMods: src => [mkMod("GlancingBlows", "FLAG", true, src)],
      } },
      "Elegant Hubris": { chitus: {
        name: "Supreme Ego",
        lines: ["Auras from your Skills can only affect you", "Aura Skills have 1% more Aura Effect per 2% of maximum Mana they Reserve", "40% more Mana Reservation of Aura Skills"],
        buildMods: src => [mkMod("SupremeEgo", "FLAG", true, src)],
      } },
      "Brutal Restraint": { deshret: {
        name: "Wind Dancer",
        lines: [
          "20% less Attack Damage taken if you haven't been Hit by an Attack Recently",
          "10% more chance to Evade Attacks if you have been Hit by an Attack Recently",
          "20% more Attack Damage taken if you have been Hit by an Attack Recently",
        ],
        buildMods: src => [mkMod("WindDancer", "FLAG", true, src)],
      } },
      "Glorious Vanity": { zerphi: {
        name: "Eternal Youth",
        lines: ["50% less Life Regeneration Rate", "50% less maximum Total Life Recovery per Second from Leech", "Energy Shield Recharge instead applies to Life"],
        buildMods: src => [
          mkMod("EternalYouth", "FLAG", true, src),
          mkMod("LifeRegen", "MORE", -50, src),
          mkMod("MaxLifeLeechRate", "MORE", -50, src),
          mkMod("LifeRechargeInsteadOfES", "FLAG", true, src),
        ],
      } },
    };
    const legacy = legacySpecs[jewelType]?.[c];
    if (legacy) return { keystoneName: legacy.name, descriptionLines: legacy.lines, buildMods: legacy.buildMods };
  }

  switch (jewelType) {
    case 'Glorious Vanity':
      if (c === 'doryani') {
        return {
          keystoneName: 'Corrupted Soul',
          descriptionLines: [
            '50% of Non-Chaos Damage taken bypasses Energy Shield',
            'Gain 15% of Maximum Life as Extra Maximum Energy Shield',
          ],
          lifeGainAsEsPct: 15,
          buildMods: (src) => [
            mkMod('CorruptedSoul', 'FLAG', true, src),
            mkMod('LifeAsExtraES', 'BASE', 15, src),
            mkMod('NonChaosDamageBypassEs', 'BASE', 50, src),
          ],
        };
      }
      if (c === 'xibaqua') {
        return {
          keystoneName: 'Divine Flesh',
          descriptionLines: [
            'All Damage taken bypasses Energy Shield',
            '50% of Elemental Damage taken as Chaos Damage',
            '+5% to maximum Chaos Resistance',
          ],
          buildMods: (src) => [
            mkMod('DivineFlesh', 'FLAG', true, src),
            mkMod('AllDamageBypassEs', 'FLAG', true, src),
            mkMod('EleTakenAsChaos', 'BASE', 50, src),
            mkMod('ChaosResistMax', 'BASE', 5, src),
          ],
        };
      }
      if (c === 'ahuana') {
        return {
          keystoneName: 'Immortal Ambition',
          descriptionLines: [
            'Energy Shield starts at zero',
            'Cannot Recharge or Regenerate Energy Shield',
            'Lose 5% of Energy Shield per second',
            'Life Leech effects are not removed at Full Life',
            'Life Leech effects Recover Energy Shield instead while on Full Life',
          ],
          buildMods: (src) => [
            mkMod('ImmortalAmbition', 'FLAG', true, src),
            mkMod('EnergyShieldStartsAtZero', 'FLAG', true, src),
            mkMod('NoEsRecharge', 'FLAG', true, src),
            mkMod('NoEsRegen', 'FLAG', true, src),
            mkMod('Overleech', 'FLAG', true, src),
            mkMod('EsDegenPercent', 'BASE', 5, src),
          ],
        };
      }
      return null;

    case 'Lethal Pride':
      if (c === 'kaom') {
        return {
          keystoneName: 'Strength of Blood',
          descriptionLines: [
            'Life Recovery from Non-Instant Leech is not applied',
            '2% additional Physical Damage Reduction for every 3% Life Recovery per second from Leech',
          ],
          buildMods: (src) => [
            mkMod('StrengthOfBlood', 'FLAG', true, src),
            mkMod('UnaffectedByNonInstantLifeLeech', 'FLAG', true, src),
            mkMod('PhysDamageReduction', 'BASE', 2, src, 0, 0, [
              { type: 'PerStat', stat: 'MaxLifeLeechRatePercent', div: 3 },
              { type: 'Condition', var: 'Leeching' },
            ]),
          ],
        };
      }
      if (c === 'rakiata') {
        return {
          keystoneName: 'Tempered by War',
          descriptionLines: [
            '50% of Cold and Lightning Damage taken as Fire Damage',
            '50% less Cold Resistance',
            '50% less Lightning Resistance',
          ],
          buildMods: (src) => [
            mkMod('TemperedByWar', 'FLAG', true, src),
            mkMod('ColdTakenAsFire', 'BASE', 50, src),
            mkMod('LightningTakenAsFire', 'BASE', 50, src),
            mkMod('ColdResist', 'MORE', -50, src),
            mkMod('LightningResist', 'MORE', -50, src),
          ],
        };
      }
      if (c === 'akoya') {
        return {
          keystoneName: 'Chainbreaker',
          descriptionLines: [
            'Mana Recovery from Regeneration is not applied',
            '1 Rage Regenerated for every 25 Mana Regeneration per Second',
            'Does not delay Inherent Loss of Rage',
            'Skills Cost +3 Rage',
          ],
          buildMods: (src) => [
            mkMod('Chainbreaker', 'FLAG', true, src),
            mkMod('NoManaRegen', 'FLAG', true, src),
          ],
        };
      }
      return null;

    case 'Brutal Restraint':
      if (c === 'balbala') {
        return {
          keystoneName: 'The Traitor',
          descriptionLines: [
            'Flasks Gain 4 Charges per empty Flask Slot every 5 seconds',
          ],
          buildMods: (src) => [mkMod('TheTraitor', 'FLAG', true, src)],
        };
      }
      if (c === 'asenath') {
        return {
          keystoneName: 'Dance with Death',
          descriptionLines: [
            "Can't use Helmets",
            'Your Critical Strike Chance is Lucky',
            'Your Damage with Critical Strikes is Lucky',
            "Enemies' Damage with Critical Strikes against you is Lucky",
          ],
          buildMods: (src) => [
            mkMod('DanceWithDeath', 'FLAG', true, src),
            mkMod('CantUseHelmet', 'FLAG', true, src),
            mkMod('CritChanceLucky', 'FLAG', true, src),
            mkMod('CritLucky', 'FLAG', true, src),
            mkMod('CritDamageLucky', 'FLAG', true, src),
          ],
        };
      }
      if (c === 'nasima') {
        return {
          keystoneName: 'Second Sight',
          descriptionLines: [
            'You are Blind',
            'Blind does not affect your Light Radius',
            '25% more Melee Critical Strike Chance while Blinded',
          ],
          buildMods: (src) => [
            mkMod('SecondSight', 'FLAG', true, src),
            mkMod('Condition:Blinded', 'FLAG', true, src, 0, 0, [
              { type: 'Condition', var: 'CannotBeBlinded', neg: true },
            ]),
            mkMod('Blind', 'FLAG', true, src, 0, 0, [
              { type: 'Condition', var: 'CannotBeBlinded', neg: true },
            ]),
            mkMod('CritChance', 'MORE', 25, src, ModFlag.Melee, 0, [
              { type: 'Condition', var: 'Blinded' },
              { type: 'Condition', var: 'CannotBeBlinded', neg: true },
            ]),
          ],
        };
      }
      return null;

    case 'Militant Faith':
      if (c === 'dominus') {
        return {
          keystoneName: 'Inner Conviction',
          descriptionLines: [
            '3% more Spell Damage per Power Charge',
            'Gain Power Charges instead of Frenzy Charges',
          ],
          // Uses ModTag Multiplier:PowerCharge directly so ModDB evaluates 3% MORE Spell Damage
          // per active Power Charge without triggering duplicate InnerConviction flag hooks.
          buildMods: (src) => [
            mkMod('Damage', 'MORE', 3, src, ModFlag.Spell, 0, [
              { type: 'Multiplier', var: 'PowerCharge' },
            ]),
            mkMod('GainPowerInsteadOfFrenzy', 'FLAG', true, src),
          ],
        };
      }
      if (c === 'maxarius') {
        return {
          keystoneName: 'Transcendence',
          descriptionLines: [
            'Armour applies to Fire, Cold and Lightning Damage taken from Hits instead of Physical Damage',
            '-15% to all maximum Elemental Resistances',
          ],
          buildMods: (src) => [
            mkMod('Transcendence', 'FLAG', true, src),
            mkMod('ArmourAppliesToEle', 'BASE', 100, src),
            mkMod('ArmourDoesNotApplyToPhys', 'FLAG', true, src),
            mkMod('FireResistMax', 'BASE', -15, src),
            mkMod('ColdResistMax', 'BASE', -15, src),
            mkMod('LightningResistMax', 'BASE', -15, src),
          ],
        };
      }
      if (c === 'avarius') {
        return {
          keystoneName: 'Power of Purpose',
          descriptionLines: [
            '80% of Maximum Mana is converted to twice that much Armour',
          ],
          powerOfPurpose: { manaConvertedPct: 80, armourMultiplier: 2 },
          buildMods: (src) => [
            mkMod('PowerOfPurpose', 'FLAG', true, src),
            mkMod('ManaConvertToArmourPct', 'BASE', 80, src),
            mkMod('ManaToArmourMultiplier', 'BASE', 2, src),
          ],
        };
      }
      return null;

    case 'Elegant Hubris':
      if (c === 'cadiro') {
        return {
          keystoneName: 'Supreme Decadence',
          descriptionLines: [
            'Life Recovery from Flasks also applies to Energy Shield',
            '30% less Life Recovery from Flasks',
          ],
          buildMods: (src) => [
            mkMod('SupremeDecadence', 'FLAG', true, src),
            mkMod('LifeFlasksApplyToEs', 'FLAG', true, src),
            mkMod('LifeRecoveryFromFlasks', 'MORE', -30, src),
          ],
        };
      }
      if (c === 'victario') {
        return {
          keystoneName: 'Supreme Grandstanding',
          descriptionLines: [
            'Nearby Allies and Enemies Share Charges with you',
            'Enemies Hitting you have 10% chance to gain an Endurance, Frenzy or Power Charge',
          ],
          buildMods: (src) => [mkMod('SupremeGrandstanding', 'FLAG', true, src)],
        };
      }
      if (c === 'caspiro') {
        return {
          keystoneName: 'Supreme Ostentation',
          descriptionLines: [
            'Ignore Attribute Requirements',
            'Gain no inherent bonuses from Attributes',
          ],
          supremeOstentation: true,
          buildMods: (src) => [
            mkMod('SupremeOstentation', 'FLAG', true, src),
            mkMod('IgnoreAttributeRequirements', 'FLAG', true, src),
            mkMod('NoAttributeBonuses', 'FLAG', true, src),
          ],
        };
      }
      return null;

    case 'Heroic Tragedy':
      if (c === 'vorana') {
        if (game === 'poe2') {
          return {
            keystoneName: 'Black Scythe Training',
            descriptionLines: [
              'Strength provides no inherent bonus to Maximum Life',
              '1% increased maximum Energy Shield per 2 Strength',
            ],
            noStrLifeBonus: true,
            buildMods: (src) => [
              mkMod('BlackScytheTraining', 'FLAG', true, src),
              mkMod('NoStrLifeBonus', 'FLAG', true, src),
              mkMod('EnergyShield', 'INC', 1, src, 0, 0, [
                { type: 'PerStat', stat: 'Str', div: 2 },
              ]),
            ],
          };
        }
        return {
          keystoneName: 'Black Scythe Training',
          descriptionLines: [
            'Removes all Energy Shield',
            'Chance to Evade Hits is based off of 200% of your Ward instead of your Evasion Rating',
            'Physical Damage Reduction from Hits is based off of 200% of your Ward instead of your Armour',
          ],
          buildMods: (src) => [
            mkMod('BlackScytheTraining', 'FLAG', true, src),
            mkMod('EvadeChanceBasedOnWard', 'FLAG', true, src),
            mkMod('EvadeChanceBasedOnWardPercent', 'OVERRIDE', 200, src),
            mkMod('PhysicalReductionBasedOnWard', 'FLAG', true, src),
            mkMod('PhysicalReductionBasedOnWardPercent', 'OVERRIDE', 200, src),
          ],
        };
      }
      if (c === 'uhtred' && game === 'poe1') {
        return {
          keystoneName: 'Celestial Mathematics',
          descriptionLines: [
            "While you have Unbroken Ward, your next non-channelling Attack you Use yourself breaks your Ward to gain Added Cold Damage equal to 15% of Ward",
          ],
          buildMods: (src) => [
            mkMod("CelestialMathematics", "FLAG", true, src),
            mkMod("UnbrokenWardAsColdPct", "BASE", 15, src),
          ],
        };
      }
      if (c === 'medved') {
        if (game === 'poe2') {
          return {
            keystoneName: 'Circular Teachings',
            descriptionLines: [
              'Gain no inherent bonus from Dexterity',
              '1% increased Armour per 2 Dexterity',
            ],
            noDexAccuracyBonus: true,
            buildMods: (src) => [
              mkMod('CircularTeachings', 'FLAG', true, src),
              mkMod('NoDexAccuracyBonus', 'FLAG', true, src),
              mkMod('Armour', 'INC', 1, src, 0, 0, [
                { type: 'PerStat', stat: 'Dex', div: 2 },
              ]),
            ],
          };
        }
        return {
          keystoneName: 'The Unbreaking Circle',
          descriptionLines: ['40% less Ward', 'Ward has a 60% chance to not Break'],
          buildMods: (src) => [
            mkMod('Unbreaking', 'FLAG', true, src),
            mkMod('Ward', 'MORE', -40, src),
            mkMod('WardAvoidBreakChance', 'BASE', 60, src),
          ],
        };
      }
      if (c === 'olroth') {
        if (game === 'poe2') {
          return {
            keystoneName: 'Knightly Tenets',
            descriptionLines: [
              'Gain no inherent bonus from Intelligence',
              '1% increased Evasion Rating per 2 Intelligence',
            ],
            noIntManaBonus: true,
            buildMods: (src) => [
              mkMod('KnightlyTenets', 'FLAG', true, src),
              mkMod('NoIntManaBonus', 'FLAG', true, src),
              mkMod('Evasion', 'INC', 1, src, 0, 0, [
                { type: 'PerStat', stat: 'Int', div: 2 },
              ]),
            ],
          };
        }
        return {
          keystoneName: 'Knightly Vow',
          descriptionLines: ['Knightly Vow'],
          buildMods: (src) => [mkMod('KnightlyVow', 'FLAG', true, src)],
        };
      }
      return null;

    case 'Undying Hate':
      // Official PoB 2 Data/TimelessJewelData/LegionPassives.lua:10274-10470 (Abyssal keystones)
      if (c === 'amanamu') {
        return {
          keystoneName: 'Sacrifice of Flesh',
          descriptionLines: [
            'When taking damage from Hits, 20% of Life Loss is prevented, then 150% of Life Loss prevented this way is Lost over 4 seconds',
          ],
          buildMods: (src) => [
            mkMod("SacrificeOfFlesh", "FLAG", true, src),
            mkMod("LifeLossPrevented", "BASE", 20, src),
            mkMod("LifeLossLost", "BASE", 150, src),
          ],
        };
      }
      if (c === 'kulemak') {
        return {
          keystoneName: 'Sacrifice of Loyalty',
          descriptionLines: [
            'You deal 1% more Damage per 2 total Power of your Undead Minions',
            'Undead Minions have 25% less maximum Life',
          ],
          buildMods: (src) => [mkMod('SacrificeOfLoyalty', 'FLAG', true, src), mkMod('MinionLife', 'MORE', -25, src)],
        };
      }
      if (c === 'kurgal') {
        return {
          keystoneName: 'Sacrifice of Mind',
          descriptionLines: [
            'Mana Recovery from Regeneration Overflows maximum Mana',
            '50% less Mana Regeneration Rate',
          ],
          buildMods: (src) => [
            mkMod('SacrificeOfMind', 'FLAG', true, src),
            mkMod('ManaRegen', 'MORE', -50, src),
          ],
        };
      }
      if (c === 'tecrod') {
        return {
          keystoneName: 'Sacrifice of Blood',
          descriptionLines: [
            'Regenerate 1 Life per second per 16 Life spent in the past 4 seconds',
            '20% more Life Cost of Skills',
          ],
          buildMods: (src) => [
            mkMod('SacrificeOfBlood', 'FLAG', true, src),
            mkMod('LifeRegen', 'BASE', 1, src, 0, 0, [
              { type: 'Multiplier', var: 'LifeSpentRecently', div: 16 },
            ]),
            mkMod('LifeCost', 'MORE', 20, src),
          ],
        };
      }
      if (c === 'ulaman') {
        return {
          keystoneName: 'Sacrifice of Sight',
          descriptionLines: [
            'Projectiles do one of the following at random:',
            'Fork an additional time',
            'Chain an additional time',
            'Chain from Terrain an additional time',
            'Cannot collide with targets',
          ],
          buildMods: (src) => [mkMod('SacrificeOfSight', 'FLAG', true, src)],
        };
      }
      return null;
  }
  return null;
}

export function canonicalCapitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/**
 * Parses a Timeless Jewel item into its canonical type, numeric seed, conqueror,
 * mapped keystone name, radius label, and any Devotion scaling lines.
 * Returns `null` if the item is not a recognized Timeless Jewel.
 */
export function parseTimelessJewel(
  jewel: Item,
  game?: GameId,
): ParsedTimelessJewel | null {
  // The Finder's game-agnostic call uses its separate legacy detection.
  return parseEquippedTimelessJewel(jewel, game ?? 'poe1', game === 'poe1');
}

function getTimelessItemLines(
  jewel: Item & { variantAlt?: number },
) {
  const variants = [
    jewel.variant ?? jewel.selectedVariant,
    jewel.variantAlt,
    ...Array.from((jewel.rawText ?? "").matchAll(/^Selected Alt Variant(?:\s+(?:Two|Three|Four|Five))?\s*[:：]\s*(\d+)$/gim),
      match => Number(match[1])),
  ].filter((variant): variant is number => Number.isInteger(variant));
  const cleanLines = (lines: string[]) => lines
    .flatMap(line => line.split(/\r?\n/))
    .filter(line => variants.length === 0 || variants.some(variant => isVariantActiveForItem(line, variant)))
    .map(stripPobTags)
    .filter(Boolean)
    .flatMap(line => (/[\u3400-\u9fff]/.test(line) ? normalizeStatLineToEn(line).split(/\r?\n/) : [line]))
    .map(line => line.trim())
    .filter(Boolean);
  return {
    structuredLines: cleanLines([...jewel.implicits, ...jewel.explicits]),
    rawLines: cleanLines([jewel.rawText ?? '']),
  };
}

function parseEquippedTimelessJewel(jewel: Item, game: GameId, includeLegacy: boolean): ParsedTimelessJewel | null {
  const { structuredLines, rawLines } = getTimelessItemLines(jewel);
  const candidateLines = [...rawLines, ...structuredLines];

  let jewelType: TimelessJewelType | null = null;
  let seed = 0;
  let conqueror = '';
  const devotionLines = [...new Set(
    (structuredLines.length > 0 ? structuredLines : rawLines).filter(line => /\bper\s+\d+\s+Devotion\b/i.test(line)),
  )];

  for (const line of candidateLines) {

    let m = line.match(
      /Bathed in the blood of (\d+) sacrificed in the name of (Doryani|Xibaqua|Ahuana|Mazcotl|Zerphi)\b/i,
    );
    if (m && game === 'poe1' && (includeLegacy || m[2]!.toLowerCase() !== 'zerphi')) {
      jewelType = 'Glorious Vanity';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }

    m = line.match(
      /Commanded leadership over (\d+) warriors under (Kaom|Rakiata|Akoya|Kiloava)\b/i,
    );
    if (m && game === 'poe1' && (includeLegacy || m[2]!.toLowerCase() !== 'kiloava')) {
      jewelType = 'Lethal Pride';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }

    m = line.match(
      /Denoted service of (\d+) dekhara in the akhara of (Balbala|Asenath|Nasima|Deshret)\b/i,
    );
    if (m && game === 'poe1' && (includeLegacy || m[2]!.toLowerCase() !== 'deshret')) {
      jewelType = 'Brutal Restraint';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }

    m = line.match(
      /Carved to glorify (\d+) new faithful converted by High Templar (Dominus|Maxarius|Avarius|Venarius)/i,
    );
    if (m && game === 'poe1') {
      jewelType = 'Militant Faith';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }

    m = line.match(
      /Commissioned (\d+) coins to commemorate (Cadiro|Victario|Caspiro|Chitus)\b/i,
    );
    if (m && game === 'poe1' && (includeLegacy || m[2]!.toLowerCase() !== 'chitus')) {
      jewelType = 'Elegant Hubris';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }

    m = line.match(
      game === "poe2"
        ? /Remembrancing (\d+) songworthy deeds by the line of (Vorana|Medved|Olroth)\b/i
        : /Remembrancing (\d+) songworthy deeds by the line of (Vorana|Uhtred|Medved|Olroth)\b/i,
    );
    if (m) {
      jewelType = 'Heroic Tragedy';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }

    m = line.match(
      /Glorifying the defilement of (\d+) souls in tribute to (Amanamu|Kulemak|Kurgal|Tecrod|Ulaman)/i,
    ) ?? line.match(
      /Honouring (\d+) souls desecrated in the name of (Amanamu|Kulemak|Kurgal|Tecrod|Ulaman)\b/i,
    );
    if (m && game === "poe2") {
      jewelType = 'Undying Hate';
      seed = Number(m[1]);
      conqueror = canonicalCapitalize(m[2]!);
      continue;
    }
    m = line.match(/Subjugating (\d+) souls in the thrall of (Tecrod|Ulaman|Kurgal|Amanamu)/i);
    if (m && game === 'poe1') {
      const names: Record<string, TimelessJewelType> = { tecrod: 'Festering Vengeance', ulaman: 'Extinguishing Grasp', kurgal: 'Baleful Dominion', amanamu: 'Destructive Aspiration' };
      jewelType = names[m[2]!.toLowerCase()]!; seed = Number(m[1]); conqueror = canonicalCapitalize(m[2]!); continue;
    }
    m = line.match(/Binding (\d+) souls to phylacteries to sustain Zorath/i);
    if (m && game === 'poe1') { jewelType = 'Reclaimed Malevolence'; seed = Number(m[1]); conqueror = 'Zorath'; }
  }

  if (!jewelType || !Number.isInteger(seed) || seed <= 0) return null;

  const spec = getConquerorKeystoneSpec(jewelType, conqueror, game);
  const isPoe2FixedVeryLarge =
    jewelType === 'Undying Hate' || (game === 'poe2' && jewelType === 'Heroic Tragedy');
  // Upstream PoB 2 Data/Uniques/jewel.lua:96-108 fixes Heroic Tragedy & Undying Hate to Very Large (1800px);
  // migrate historical Workshop items that stamped `Radius: Large`.
  const radiusLabel: JewelRadiusLabel = isPoe2FixedVeryLarge
    ? 'Very Large'
    : resolveRadiusLabelFromItem(jewel, 'Large');

  return {
    jewelType,
    seed,
    conqueror,
    keystoneName: spec?.keystoneName ?? '',
    radiusLabel,
    devotionLines,
  };
}

function isAttributeTravelSmallNode(node: PassiveNode, game: GameId = 'poe1'): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  // PassiveSpec checks the display name. "All Attributes" is a regular small passive.
  if (game === 'poe2') return /^(?:Attribute|Strength|Dexterity|Intelligence)$/i.test(node.name.en.trim());
  if (node.name.en.trim().toLowerCase() === 'attribute') return true;
  return node.stats.length === 1 && /^\+(?:5|10) to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(stripPobTags(node.stats[0]!));
}

/**
 * Evaluates a single Militant Faith `per <D> Devotion` line given accumulated `devotion`.
 * Emits either a scaled canonical stat line (for `parseModLines`) or direct `Mod`s when
 * `parseModLines` cannot represent the stat natively.
 */
function evaluateDevotionLine(
  line: string,
  devotion: number,
  source: string,
  outStatLines: string[],
  outMods: Mod[],
): void {
  const m = line.match(/^(.+?)\s+per\s+(\d+)\s+Devotion$/i);
  if (!m) return;
  const baseClause = m[1]!.trim();
  const div = Math.max(1, Number(m[2]));
  const steps = Math.floor(devotion / div);
  if (steps <= 0) return;

  const scaledLine = scaleStatLineNumeric(baseClause, steps);

  // Special Devotion lines that need direct Mod representation if parseModLines cannot parse them
  const mTotem = scaledLine.match(/^(\d+)% increased Totem Damage$/i);
  if (mTotem) {
    outMods.push(
      mkMod('Damage', 'INC', Number(mTotem[1]), source, 0, KeywordFlag.Totem),
    );
    return;
  }
  const mBrand = scaledLine.match(/^(\d+)% increased Brand Damage$/i);
  if (mBrand) {
    outMods.push({
      ...mkMod('Damage', 'INC', Number(mBrand[1]), source),
      tags: [{ type: 'SkillType', skillType: 'Brand' }],
    });
    return;
  }
  const mChannel = scaledLine.match(
    /^(\d+)% increased (?:Channelling Damage|Damage with Channelling Skills)$/i,
  );
  if (mChannel) {
    outMods.push({
      ...mkMod('Damage', 'INC', Number(mChannel[1]), source),
      tags: [{ type: 'Condition', var: 'Channelling' }],
    });
    return;
  }
  const mManaEff = scaledLine.match(/^(\d+)% increased Mana Cost Efficiency$/i);
  if (mManaEff) {
    outMods.push(mkMod('ManaCostEfficiency', 'INC', Number(mManaEff[1]), source));
    return;
  }
  const mAuraSelf = scaledLine.match(
    /^(\d+)% increased Effect of non-Curse Auras on you$/i,
  );
  if (mAuraSelf) {
    outMods.push(mkMod('AuraEffectOnSelf', 'INC', Number(mAuraSelf[1]), source));
    return;
  }
  const mMinionSpeed = scaledLine.match(
    /^(\d+)% increased Minion Attack and Cast Speed$/i,
  );
  if (mMinionSpeed) {
    outMods.push(mkMod('MinionSpeed', 'INC', Number(mMinionSpeed[1]), source));
    return;
  }

  // Tree collection parses these lines with the build's game rules.
  outStatLines.push(scaledLine);
}

/**
 * Evaluates all socketed Timeless Jewels (`Glorious Vanity`, `Lethal Pride`,
 * `Brutal Restraint`, `Militant Faith`, `Elegant Hubris`, `Heroic Tragedy`, `Undying Hate`)
 * across both PoE 1 (`Large = 1800px`) and PoE 2 (`Very Large = 1800px`).
 */
export function isHistoricTimelessJewel(jewel: Item, game: GameId): boolean {
  const hasExplicitHistoricLine = [...jewel.implicits, ...jewel.explicits, jewel.rawText ?? ''].some(text =>
    text.split(/\r?\n/).some(line => {
      const stripped = stripPobTags(line);
      if (!stripped) return false;
      const normalized = /[\u3400-\u9fff]/.test(stripped) ? normalizeStatLineToEn(stripped) : stripped;
      return [stripped, ...normalized.split(/\r?\n/)].some(candidate =>
        /^(?:(?:Limited to\s*[:：]\s*1\s*)?Historic|(?:[仅僅]限\s*[:：]\s*1\s*)?(?:历史|歷史|史实|史實))$/i.test(candidate.trim()),
      );
    }),
  );
  // Vaal-bricked Rare/Magic/Normal jewels on a `Timeless Jewel` base lose `Limited to: 1 Historic`
  // and must NOT consume the build's 1-Historic slot unless they explicitly carry a Historic line.
  const isUniqueOrRelic =
    jewel.rarity !== 'RARE' && jewel.rarity !== 'MAGIC' && jewel.rarity !== 'NORMAL';
  return (
    parseEquippedTimelessJewel(jewel, game, true) !== null ||
    hasExplicitHistoricLine ||
    (isUniqueOrRelic &&
      (/^(?:Timeless Jewel|永恒珠宝|永恆珠寶)$/i.test(jewel.baseName.trim()) ||
        /^(?:致命的骄傲|致命骄傲|致命的驕傲|致命驕傲|光彩夺目|残酷的纪律|殘酷的紀律|好战的信仰|好戰的信仰|优雅的狂妄|優雅的狂妄|永恒珠宝|永恆珠寶|英雄悲剧|英雄悲劇|英雄的悲歌|不朽恨意|不朽之恨)$/.test(jewel.name.trim())))
  );
}

const POE1_UNIQUE_JEWEL_LIMITS = new Map<string, number>();
for (const [limit, names] of [
  [1, [
    'Ancestral Vision', 'Ancient Waystones', 'Apex Mode', "Assassin's Haste", "Atziri's Reign", 'Bloodnotch',
    'Bound By Destiny', 'Chill of Corruption', 'Clear Mind', "Conqueror's Efficiency", "Conqueror's Longevity",
    "Conqueror's Potency", 'Dead Reckoning', 'Dissolution of the Flesh', 'Divine Inferno', "Emperor's Cunning",
    "Emperor's Mastery", "Emperor's Might", "Emperor's Wit", 'Endless Misery', 'Energy From Within', 'Fevered Mind',
    'Forbidden Flame', 'Forbidden Flesh', 'Fortified Legion', 'Fortress Covenant', 'Fragile Bloom', 'From Dust',
    'Growing Agony', 'Hazardous Research', 'Healthy Mind', 'Hidden Potential', 'Hotheaded', 'Hungry Abyss',
    'Immutable Force', 'Impossible Escape', 'Inevitability', 'Lord of Steel', 'Mantra of Flames', 'Martial Artistry',
    'Melding of the Flesh', 'Might and Influence', 'Mutated Growth', 'Nadir Mode', 'Overwhelming Odds',
    "Poacher's Aim", 'Pure Talent', 'Putrid Seed', 'Quickening Covenant', 'Rain of Splinters',
    "Replica Conqueror's Efficiency", 'Replica Fragile Bloom', 'Replica Hotheaded', 'Replica Pure Talent',
    'Ring of Blades', 'Rolling Flames', 'Sacrificial Harvest', 'Seething Fury', 'Self-Flagellation', "Soul's Wick",
    'Spire of Stone', 'Spirit Guards', 'Spirited Response', 'Spreading Rot', 'Sudden Ignition', 'The Adorned',
    'The Anima Stone', 'The Blue Nightmare', 'The Green Nightmare', 'The Light of Meaning', 'The Perandus Pact',
    'The Red Nightmare', 'The Vigil', 'Unnatural Instinct', 'Volley Fire', "Warlord's Reach", "Warrior's Tale",
    "Watcher's Eye", 'Wildfire', "Winter's Bounty",
  ]],
  [2, [
    'Collateral Damage', 'Combat Focus', 'Fight for Survival', 'First Snow', 'Frozen Trail', 'Omen on the Winds',
    'Rapid Expansion', 'Split Personality', 'The Long Winter', 'Unending Hunger', 'Violent Dead',
    'Weight of the Empire', 'Winter Burial',
  ]],
  [3, ['Grand Spectrum']],
] as const) {
  for (const name of names) POE1_UNIQUE_JEWEL_LIMITS.set(name.toLowerCase(), limit);
}

export function filterActiveHistoricJewels<T extends { nodeId: number; jewel: Item; isVoicesOrVirtual?: boolean }>(
  jewels: ReadonlyArray<T>,
  game: GameId,
  ignoreJewelLimits = false,
): T[] {
  let historicActive = false;
  const countsByLimitGroup = new Map<string, number>();
  const ordered = [...jewels].sort((a, b) => a.nodeId - b.nodeId);
  return ordered.filter((entry) => {
    const { jewel } = entry;
    const historic = isHistoricTimelessJewel(jewel, game);
    // Historic jewels still require a real outer socket when limits are ignored.
    if (historic && (entry.isVoicesOrVirtual || (!ignoreJewelLimits && historicActive))) return false;
    if (game === 'poe1' && !historic && !ignoreJewelLimits) {
      const explicit = /^\s*Limited to\s*:\s*(\d+)\b([^\r\n]*)/im.exec(jewel.rawText ?? '');
      const name = jewel.name.trim().replace(/^Foulborn\s+/i, '');
      const canonicalName = (lookupUniqueNameEnFromZh(name, game, jewel.baseName) ?? name).toLowerCase();
      const limit = explicit ? Number(explicit[1]) : POE1_UNIQUE_JEWEL_LIMITS.get(canonicalName);
      if (limit !== undefined) {
        const group = explicit?.[2]?.trim().toLowerCase() || canonicalName;
        const count = countsByLimitGroup.get(group) ?? 0;
        if (count >= limit) return false;
        countsByLimitGroup.set(group, count + 1);
      }
    }
    if (historic) historicActive = true;
    return true;
  });
}

/**
 * Keep the saved spec intact. Older assignments have no owner fingerprint, so
 * they can only be checked against their passive family and the current radius.
 */
export function filterActivePoe2NodeOverrides(
  nodeOverrides: TreeSpec['nodeOverrides'],
  activeSocketedJewels: readonly { nodeId: number; jewel: Item; isVoicesOrVirtual?: boolean }[],
  tree: PassiveTreeData,
  conquestOwners?: ReadonlyMap<number, number>,
): NonNullable<TreeSpec['nodeOverrides']> {
  if (!nodeOverrides || !Object.keys(nodeOverrides).length) return {};
  const owners = activeSocketedJewels
    .filter(entry => !entry.isVoicesOrVirtual && tree.nodes[entry.nodeId]?.kind === 'jewel')
    .flatMap(({ nodeId, jewel }) => {
      const parsed = parseTimelessJewel(jewel, 'poe2');
      if (!parsed) return [];
      return [{
        socket: tree.nodes[nodeId]!,
        family: parsed.jewelType,
        fingerprint: [parsed.jewelType, parsed.conqueror, parsed.seed, nodeId].join(':').toLowerCase(),
        radius: getJewelRadiusPx(parsed.radiusLabel, 'poe2', tree.version),
      }];
    });
  const dataset = getTimelessJewelData('poe2');
  const result: NonNullable<TreeSpec['nodeOverrides']> = {};
  for (const [id, override] of Object.entries(nodeOverrides)) {
    const fingerprint = override.conqueredBy?.trim().toLowerCase();
    const family = !fingerprint && matchPoe2TimelessNotable(override, dataset)?.jewelType;
    if (fingerprint || family) {
      const node = tree.nodes[Number(id)];
      if (node?.kind !== 'notable' || node.ascendancyId || !owners.some(owner =>
        (fingerprint ? fingerprint === owner.fingerprint : family === owner.family) &&
        (conquestOwners ? conquestOwners.get(node.id) === owner.socket.id
          : Math.hypot(node.x - owner.socket.x, node.y - owner.socket.y) <= owner.radius))) continue;
    }
    result[Number(id)] = override;
  }
  return result;
}

export function resolveEffectivePoe2NodeOverrides(
  nodeOverrides: TreeSpec['nodeOverrides'],
  activeSocketedJewels: Parameters<typeof filterActivePoe2NodeOverrides>[1],
  tree: PassiveTreeData,
  solvedNotables: ReadonlyMap<number, Poe2SolvedTimelessNotable>,
  conquestOwners?: ReadonlyMap<number, number>,
): NonNullable<TreeSpec['nodeOverrides']> {
  const effective = filterActivePoe2NodeOverrides(nodeOverrides, activeSocketedJewels, tree, conquestOwners);
  for (const [id, notable] of solvedNotables) {
    effective[id] ??= { name: notable.nameEn, stats: notable.stats };
  }
  return effective;
}

export function evaluateTimelessJewels(
  jewels: ReadonlyArray<{ nodeId: number; jewel: Item; isVoicesOrVirtual?: boolean }>,
  tree: PassiveTreeData,
  activeTreeNodes: Set<number>,
  options?: EvaluateTimelessJewelsOptions & { ignoreJewelLimits?: boolean },
): TimelessJewelResult & {
  poe2SolvedNotables: ReadonlyMap<number, Poe2SolvedTimelessNotable>;
  poe2ConquestOwners: ReadonlyMap<number, number>;
} {
  const game = options?.game ?? tree.game;
  const lutLookup = options?.lutLookup;
  const officialSmalls = Boolean(options?.useOfficialSmallNodeRules);

  const addedStatLines: Array<{ source: string; lines: string[] }> = [];
  const addedMods: Mod[] = [];
  const suppressedNodeIds = new Set<number>();
  const conqueredNodeIds = new Set<number>();
  const replacedKeystones: TimelessJewelKeystoneReplacement[] = [];
  const details: TimelessJewelDetail[] = [];
  const poe2SolvedNotables = new Map<number, Poe2SolvedTimelessNotable>();
  const poe2ConquestOwners = new Map<number, number>();
  const poe2Dataset = game === 'poe2' ? getTimelessJewelData('poe2') : null;

  let supremeOstentation = false;
  let lifeGainAsEsPct = 0;
  let noStrLifeBonus = false;
  let noDexAccuracyBonus = false;
  let noIntManaBonus = false;
  let powerOfPurpose: { manaConvertedPct: number; armourMultiplier: number } | null = null;
  let totalDevotion = 0;
  let hasTributeMultiplier = false;

  const appliedKeystoneNames = new Set<string>();
  const effectiveNodes = new Set([...activeTreeNodes, ...(options?.grantedNodeIds ?? [])]);
  for (const id of options?.suppressedNodeIds ?? []) effectiveNodes.delete(id);

  const activeJewels = filterActiveHistoricJewels(
    jewels.filter(
      ({ nodeId }) =>
        Number.isFinite(nodeId) &&
        nodeId > 0 &&
        tree.nodes[nodeId]?.kind === 'jewel' &&
        activeTreeNodes.has(nodeId) &&
        !(game === 'poe1' && (nodeId >= 65536 || POE1_EXPANSION_SOCKETS[nodeId]?.parentSocketId !== undefined)),
    ),
    game,
    options?.ignoreJewelLimits,
  );
  for (const { nodeId, jewel } of activeJewels) {
    const parsed = parseEquippedTimelessJewel(jewel, game, true);
    if (!parsed) continue;

    const socketNode = tree.nodes[nodeId];
    if (!socketNode || socketNode.kind !== 'jewel' || isPoe2NoRadiusSocket(nodeId, jewel, game)) continue;

    const radiusPx = getJewelRadiusPx(parsed.radiusLabel, game, tree.version);
    const solved = game === 'poe2' && (parsed.jewelType === 'Heroic Tragedy' || parsed.jewelType === 'Undying Hate')
      ? solvePoe2TimelessSocket({
        jewelType: parsed.jewelType, seed: parsed.seed, socketNodeId: nodeId,
        treeVersion: tree.version, jewel, dataset: poe2Dataset,
      })
      : null;
    const abyssal = game === 'poe1' && ['Festering Vengeance', 'Extinguishing Grasp', 'Baleful Dominion', 'Destructive Aspiration', 'Reclaimed Malevolence'].includes(parsed.jewelType);
    const affected = abyssal ? lutLookup?.affectedNodes?.(parsed.jewelType, parsed.seed, nodeId, tree, activeTreeNodes, options?.classId, options?.ascendancyId, { requireAllocatedPath: true }) ?? [] : [];
    let inRadius: PassiveNode[];
    if (game === 'poe2') {
      const candidates = solved && new Set(solved.candidateNodeIds);
      inRadius = [];
      // The jewels are sorted by socket ID. The first conquest also owns future allocations here.
      for (const node of Object.values(tree.nodes)) {
        if (node.ascendancyId || node.isClassOptionShadow || poe2ConquestOwners.has(node.id)) continue;
        if (node.kind !== 'small' && node.kind !== 'notable' && node.kind !== 'keystone') continue;
        if (node.kind === 'notable' && isPoe2NoRadiusSocket(node.id, jewel, game)) continue;
        const covered = node.kind === 'notable' && candidates ? candidates.has(node.id)
          : (node.x - socketNode.x) ** 2 + (node.y - socketNode.y) ** 2 <= radiusPx ** 2;
        if (!covered) continue;
        poe2ConquestOwners.set(node.id, nodeId);
        conqueredNodeIds.add(node.id);
        if (effectiveNodes.has(node.id)) inRadius.push(node);
      }
    } else if (abyssal) {
      for (const id of affected) conqueredNodeIds.add(id);
      inRadius = affected.filter(id => effectiveNodes.has(id)).map(id => tree.nodes[id]).filter((node): node is PassiveNode => Boolean(node));
    } else {
      const rSq = radiusPx * radiusPx;
      for (const n of Object.values(tree.nodes)) {
        if (n.id === socketNode.id || n.kind === 'start' || n.kind === 'jewel' || n.ascendancyId) continue;
        const dx = n.x - socketNode.x;
        const dy = n.y - socketNode.y;
        if (dx * dx + dy * dy <= rSq) conqueredNodeIds.add(n.id);
      }
      inRadius = getAllocatedNodesInRadius(socketNode, tree, effectiveNodes, radiusPx, true);
    }

    const smalls = inRadius.filter((n) => n.kind === 'small');
    const notables = inRadius.filter((n) => n.kind === 'notable');
    const keystones = inRadius.filter((n) => n.kind === 'keystone');

    const jewelSrc = `Timeless Jewel (${parsed.jewelType} ${parsed.seed}, ${parsed.conqueror})`;
    let keystonesReplaced = 0;
    let jewelDevotion = 0;
    let lutHits = 0;
    if (solved) {
      for (const [id, notable] of solved.notables) {
        if (poe2ConquestOwners.get(id) !== nodeId) continue;
        if (activeTreeNodes.has(id) && effectiveNodes.has(id)) lutHits++;
        poe2SolvedNotables.set(id, notable);
      }
    }

    // 1. Replace allocated Keystones in radius with Conqueror's Keystone
    const conquerorSpec = getConquerorKeystoneSpec(
      parsed.jewelType,
      parsed.conqueror,
      game,
    );
    if (conquerorSpec?.keystoneName) {
      for (const ksNode of keystones) {
        suppressedNodeIds.add(ksNode.id);
        keystonesReplaced++;

        replacedKeystones.push({
          jewelNodeId: nodeId,
          replacedNodeId: ksNode.id,
          originalKeystoneName: ksNode.name.en,
          jewelType: parsed.jewelType,
          conqueror: parsed.conqueror,
          keystoneName: conquerorSpec.keystoneName,
          descriptionLines: [...conquerorSpec.descriptionLines],
        });

        if (!appliedKeystoneNames.has(conquerorSpec.keystoneName)) {
          appliedKeystoneNames.add(conquerorSpec.keystoneName);
          const ksSrc = `Timeless Keystone: ${conquerorSpec.keystoneName} (${parsed.jewelType})`;
          addedMods.push(...conquerorSpec.buildMods(ksSrc));
          if (conquerorSpec.supremeOstentation) supremeOstentation = true;
          if (conquerorSpec.lifeGainAsEsPct) {
            lifeGainAsEsPct += conquerorSpec.lifeGainAsEsPct;
          }
          if (conquerorSpec.noStrLifeBonus) noStrLifeBonus = true;
          if (conquerorSpec.noDexAccuracyBonus) noDexAccuracyBonus = true;
          if (conquerorSpec.noIntManaBonus) noIntManaBonus = true;
          if (conquerorSpec.powerOfPurpose) {
            powerOfPurpose = { ...conquerorSpec.powerOfPurpose };
          }
        }
      }
    }

    // 2. Small & Notable passive rules per Timeless Jewel
    const lutLines: string[] = [];

    if (parsed.jewelType === 'Elegant Hubris') {
      // Small Passive Skills in Radius grant nothing!
      for (const s of smalls) {
        suppressedNodeIds.add(s.id);
      }
      if (lutLookup?.lookupNode) {
        for (const n of notables) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, n.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(n.id);
            lutLines.push(...hit.stats);
          }
        }
      }
    } else if (parsed.jewelType === 'Glorious Vanity') {
      // Passives in radius are Conquered by the Vaal: ALL smalls and notables are replaced
      for (const node of [...smalls, ...notables]) {
        suppressedNodeIds.add(node.id);
        if (lutLookup?.lookupNode) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, node.id, nodeId);
          if (hit) {
            lutHits++;
            lutLines.push(...hit.stats);
          }
        }
      }
    } else if (parsed.jewelType === 'Lethal Pride') {
      let bonusStr = 0;
      if (officialSmalls) {
        for (const s of smalls) {
          bonusStr += isAttributeTravelSmallNode(s) ? 2 : 4;
        }
      } else {
        bonusStr = smalls.length * 2 + notables.length * 4;
      }
      if (bonusStr > 0) {
        addedStatLines.push({
          source: jewelSrc,
          lines: [`+${bonusStr} to Strength`],
        });
      }
      if (lutLookup?.lookupNode) {
        for (const node of [...smalls, ...notables]) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, node.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(node.id);
            lutLines.push(...hit.stats);
          }
        }
      }
    } else if (parsed.jewelType === 'Brutal Restraint') {
      let bonusDex = 0;
      if (officialSmalls) {
        for (const s of smalls) {
          bonusDex += isAttributeTravelSmallNode(s) ? 2 : 4;
        }
      } else {
        bonusDex = smalls.length * 2 + notables.length * 4;
      }
      if (bonusDex > 0) {
        addedStatLines.push({
          source: jewelSrc,
          lines: [`+${bonusDex} to Dexterity`],
        });
      }
      if (lutLookup?.lookupNode) {
        for (const node of [...smalls, ...notables]) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, node.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(node.id);
            lutLines.push(...hit.stats);
          }
        }
      }
    } else if (parsed.jewelType === 'Militant Faith') {
      for (const s of smalls) {
        if (isAttributeTravelSmallNode(s)) {
          suppressedNodeIds.add(s.id);
          jewelDevotion += 10;
        } else {
          jewelDevotion += 5;
        }
      }
      for (const n of notables) {
        if (lutLookup?.lookupNode) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, n.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(n.id);
            let notableDevFromLut = 0;
            for (const st of hit.stats) {
              const mDev = stripPobTags(st).match(/^\+(\d+) to Devotion$/i);
              if (mDev) {
                notableDevFromLut += Number(mDev[1]);
              } else {
                lutLines.push(st);
              }
            }
            jewelDevotion += officialSmalls ? notableDevFromLut : 10;
            continue;
          }
        }
        jewelDevotion += 10;
      }
      if (lutLookup?.lookupNode) {
        for (const s of smalls) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, s.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(s.id);
            for (const st of hit.stats) {
              const mDev = stripPobTags(st).match(/^\+(\d+) to Devotion$/i);
              if (!mDev) {
                lutLines.push(st);
              }
            }
          }
        }
      }

      totalDevotion += jewelDevotion;
      // Evaluate Militant Faith notable Devotion-threshold conditions
      // (e.g. "Gain 5% of Maximum Mana as Extra Maximum Energy Shield while you have at least 150 Devotion",
      // "+1% to all maximum Resistances if you have at least 150 Devotion",
      // "15% of Physical Damage Converted to Fire/Cold/Lightning Damage while you have at least 150 Devotion").
      if (lutLines.length > 0) {
        const resolvedLutLines: string[] = [];
        for (const rawLut of lutLines) {
          const mThreshold = stripPobTags(rawLut).match(
            /^(.+?)\s+(?:while|if)\s+you\s+have\s+at\s+least\s+(\d+)\s+Devotion$/i,
          );
          if (mThreshold) {
            if (jewelDevotion >= Number(mThreshold[2])) {
              resolvedLutLines.push(mThreshold[1]!.trim());
            }
          } else {
            resolvedLutLines.push(rawLut);
          }
        }
        lutLines.length = 0;
        lutLines.push(...resolvedLutLines);
      }
      if (jewelDevotion > 0) {
        addedMods.push(mkMod('Devotion', 'BASE', jewelDevotion, jewelSrc));
        const devotionStatLines: string[] = [];
        for (const devLine of parsed.devotionLines) {
          evaluateDevotionLine(
            devLine,
            jewelDevotion,
            `${jewelSrc} (${jewelDevotion} Devotion)`,
            devotionStatLines,
            addedMods,
          );
        }
        if (devotionStatLines.length > 0) {
          addedStatLines.push({
            source: `${jewelSrc} (${jewelDevotion} Devotion)`,
            lines: devotionStatLines,
          });
        }
      }
    } else if (parsed.jewelType === 'Heroic Tragedy') {
      if (officialSmalls && game === 'poe1') {
        let bonusWardInc = 0;
        for (const s of smalls) {
          bonusWardInc += isAttributeTravelSmallNode(s) ? 1 : 2;
        }
        if (bonusWardInc > 0) {
          addedStatLines.push({
            source: jewelSrc,
            lines: [`${bonusWardInc}% increased Ward`],
          });
        }
      }
      if (!solved && lutLookup?.lookupNode) {
        for (const node of [...smalls, ...notables]) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, node.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(node.id);
            lutLines.push(...hit.stats);
          }
        }
      }
    } else if (abyssal) {
      for (const node of inRadius) {
        // Conqueror keystones are applied once by the semantic keystone pipeline above.
        if (node.kind === 'keystone') continue;
        const hit = lutLookup?.lookupNode?.(parsed.jewelType, parsed.seed, node.id, nodeId);
        if (!hit) continue;
        lutHits++;
        if (hit.mode === 'replace') suppressedNodeIds.add(node.id);
        lutLines.push(...hit.stats);
      }
    } else if (parsed.jewelType === 'Undying Hate') {
      // Official PoB 2 `Classes/PassiveSpec.lua:1779-1786` (`conqueredBy.conqueror.type == "abyss"`):
      // - Attribute travel small nodes keep their attribute and gain `+3 to Tribute`.
      // - Non-attribute small passives in radius are replaced (`abyss_small_tribute`: `+5 to Tribute`).
      // Desecrated `Conquered (Attribute|Small|Notable) Passive Skills also grant ...` lines
      // (including `+N to Tribute`) are evaluated once by `evaluateRadiusAndDistanceJewels`.
      // Resolve one multiplier from the final Tribute stat, including all sockets and their grants.
      if (!hasTributeMultiplier) {
        hasTributeMultiplier = true;
        addedMods.push(mkMod('Multiplier:Tribute', 'BASE', 1, jewelSrc, 0, 0, [
          { type: 'PerStat', stat: 'Tribute', div: 1 },
        ]));
      }
      let jewelTribute = 0;
      const effectNodes = [...effectiveNodes].map(id => tree.nodes[id]).filter((node): node is PassiveNode => Boolean(node));
      const globalEffect = (computeSmallPassiveEffectMultiplier(effectNodes) - 1) * 100;
      for (const s of smalls) {
        if (isAttributeTravelSmallNode(s, game)) {
          jewelTribute += 3;
        } else {
          suppressedNodeIds.add(s.id);
          const localEffect = filterPoe2LimitedJewels(jewels).reduce((sum, entry) => {
            const socket = tree.nodes[entry.nodeId];
            if (!socket || isPoe2NoRadiusSocket(entry.nodeId, entry.jewel, game) || Math.hypot(s.x - socket.x, s.y - socket.y) > getJewelRadiusPx(resolveJewelRadiusLabel(entry.jewel, game), game, tree.version) * getPoe2TimeLostRadiusScale(entry.jewel, effectNodes)) return sum;
            return sum + [...entry.jewel.implicits, ...entry.jewel.explicits].reduce((pct, raw) => {
              const line = stripPobTags(raw);
              const match = line.match(/^(\d+)% (increased|reduced) Effect of Small Passive Skills in Radius$/i) ??
                line.match(/^(?:Upgraded )?Small Passive Skills in Radius(?: have|:) (\d+)% (increased|reduced) Effect$/i);
              return pct + Number(match?.[1] ?? 0) * (match?.[2]?.toLowerCase() === 'reduced' ? -1 : 1);
            }, 0);
          }, 0);
          jewelTribute += Math.trunc(5 * (1 + (globalEffect + localEffect) / 100));
        }
      }
      if (jewelTribute > 0) {
        addedMods.push(mkMod('Tribute', 'BASE', jewelTribute, jewelSrc));
      }
      if (!solved && lutLookup?.lookupNode) {
        for (const node of [...smalls, ...notables]) {
          const hit = lutLookup.lookupNode(parsed.jewelType, parsed.seed, node.id, nodeId);
          if (hit) {
            lutHits++;
            if (hit.mode === 'replace') suppressedNodeIds.add(node.id);
            lutLines.push(...hit.stats);
          }
        }
      }
    }

    if (lutLines.length > 0) {
      addedStatLines.push({
        source: `${jewelSrc} [LUT]`,
        lines: lutLines,
      });
    }

    details.push({
      nodeId,
      jewelName: jewel.name,
      jewelType: parsed.jewelType,
      seed: parsed.seed,
      conqueror: parsed.conqueror,
      keystoneName: parsed.keystoneName,
      radiusLabel: parsed.radiusLabel,
      radiusPx,
      nodesInRadius: inRadius.length,
      smallsInRadius: smalls.length,
      notablesInRadius: notables.length,
      keystonesReplaced,
      devotion: jewelDevotion,
      lutHits,
    });
  }

  return {
    addedStatLines,
    addedMods,
    suppressedNodeIds,
    conqueredNodeIds,
    supremeOstentation,
    lifeGainAsEsPct,
    noStrLifeBonus,
    ...(noDexAccuracyBonus ? { noDexAccuracyBonus: true } : {}),
    ...(noIntManaBonus ? { noIntManaBonus: true } : {}),
    powerOfPurpose,
    totalDevotion,
    replacedKeystones,
    details,
    poe2SolvedNotables,
    poe2ConquestOwners,
  };
}
