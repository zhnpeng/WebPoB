import { type Item, type ItemModLine, type Mod } from '@webpob/core';
import { baseMatchesEquipmentSlot, getBaseItemStats, getUniquesForGame } from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { parseModLine } from '../modParser.js';
import { resolveRawItemVariantSelection, shouldIncludeRawVariantLine } from './poe2TimelessSolver.js';
import {
  POE2_AFFINITY_TAG_NAMES,
  POE2_COMMON_SHAPE_MASKS,
  POE2_UNIQUE_SHAPE_MASKS,
  POE2_WEAPON_SHAPE_MASKS,
} from './poe2AffinityTagTable.js';

// PoB2 f32fc1ec Data/Affinities.lua, game data © Grinding Gear Games.
// Preserve positions (including unsupported bonuses). Each line needs one more item.
const affinities: Record<string, [string, ...string[]]> = {
  "greater aegis affinity": ["energy_shield", "15% of Elemental Damage taken Recouped as Energy Shield", "+100 to maximum Energy Shield", "20% increased Energy Shield Recharge Rate", "16% faster start of Energy Shield Recharge", "-0.3 seconds to Energy Shield Recharge delay if all Equipped Armour Items grant Energy Shield", "70% increased Energy Shield from Equipped Body Armour", "3% increased Energy Shield Recharge Rate per 5% missing Energy Shield"],
  "greater agility affinity": ["speed", "15% increased Slowing Potency of Debuffs on You", "Debuffs on you expire 20% faster", "4% increased Movement Speed", "Buffs on you expire 20% faster", "Ignore all Movement Penalties from Armour", "6% increased Skill Speed", "When you stop Sprinting, gain Onslaught for 4 seconds if you were Sprinting for at least 4 seconds"],
  "greater anima affinity": ["mana", "+60 to maximum Mana", "20% of Damage taken Recouped as Mana", "12% of Damage is taken from Mana before Life", "3% increased Mana Regeneration Rate per 10% missing Mana", "6% increased maximum Mana", "20% increased Mana Recovery rate", "Gain Arcane Surge for 8 seconds after spending a total of 100% of your maximum Mana"],
  "greater arcana affinity": ["caster", "16% increased Spell Damage", "16% increased Cost Efficiency of Spells", "8% increased Cast Speed", "16% increased Skill Effect Duration", "4% increased Cast Speed for each different Spell you've Cast in the last eight seconds", "Every 7 seconds the next Spell you cast yourself ignores upfront Costs", "+1 to Level of all Spell Skills"],
  "greater assault affinity": ["attack", "16% increased Attack Damage", "16% increased Cost Efficiency of Attacks", "20% increased Accuracy Rating", "12% increased Area of Effect for Attacks", "1% increased Attack per Attack used Recently, up to a maximum of 12%", "Cannot be Light Stunned while Attacking", "+1 to Level of all Attack Skills"],
  "greater bewitchment affinity": ["curse", "15% increased Mana Cost Efficiency of Curses", "35% reduced effect of Curses on you", "12% increased Curse Magnitudes", "Corpses of enemies you Curse are Destroyed on kill", "18% increased Area of Effect of Curses", "Curses have no Activation Delay while you are on Low Mana", "+1 to Level of all Curse Skills"],
  "greater defiance affinity": ["resistance", "+12% to all Elemental Resistances", "20% increased Elemental Ailment Threshold", "+1% to all maximum Resistances", "30% reduced duration of Ailments on you", "Your Elemental Resistances cannot be lowered by Curses", "33% increased Elemental Resistances", "5% of Physical Damage from Hits taken as Damage of a Random Element"],
  "greater elusion affinity": ["evasion", "30% increased Blind Effect", "+200 to Evasion Rating", "10% increased Deflection Rating", "Prevent +2% of Damage from Deflected Hits", "5% increased Movement Speed if all Equipped Armour Items grant Evasion Rating", "50% increased Evasion Rating from Equipped Body Armour", "+400 to Evasion Rating if you've Deflected a Hit Recently"],
  "greater entropy affinity": ["chaos", "11% increased Withered Magnitude", "+17% to Chaos Resistance", "+1% to Maximum Chaos Resistance", "Gain 11% of Damage as Extra Chaos Damage", "37% increased Decay inflicted", "Chaos Resistance of Enemies in your Presence is 0", "+1 to Level of all Chaos Skills"],
  "greater fulmination affinity": ["lightning", "+20% to Lightning Resistance", "33% reduced effect of Shock on you", "+1% to Maximum Lightning Resistance", "Gain 10% of Damage as Extra Lightning Damage", "Hits Ignore enemy Lightning Resistance", "Lightning Damage is Lucky against Electrocuted targets", "+1 to Level of all Lightning Skills"],
  "greater glacial affinity": ["cold", "+20% to Cold Resistance", "33% reduced Freeze Duration on you", "+1% to Maximum Cold Resistance", "Gain 10% of Damage as Extra Cold Damage", "Hits Ignore enemy Cold Resistance", "Enemies Frozen by you take 12% increased Damage", "+1 to Level of all Cold Skills"],
  "greater impact affinity": ["physical", "50% increased Duration of Bleeding on You", "40% increased Stun Buildup", "20% increased Global Physical Damage", "Gain 10% of Damage as Extra Physical Damage", "Hits have 20% chance to ignore Enemy Monster Physical Damage Reduction", "30% increased Stun Threshold", "+1 to Level of all Physical Skills"],
  "greater influence affinity": ["aura", "Allies in your Presence have 50% reduced duration of Ailments on them", "20% increased Presence Area of Effect", "Allies in your Presence have 50% increased Stun and Ailment Threshold", "8% increased Reservation Efficiency of Aura Skills", "Allies in your Presence have +2% to maximum Elemental Resistances", "Aura Skills have 16% increased Magnitudes", "+1 to Level of all Aura Skills"],
  "greater leadership affinity": ["minion", "Minions have +20% to all Elemental Resistances", "Minions have 16% increased maximum Life", "Minions deal 18% increased Damage", "Minions Revive 12% faster", "Minions don't die until 4 seconds after their Life is reduced to 0", "6% increased Reservation Efficiency of Minion Skills", "Your Minions are Gigantic"],
  "greater menace affinity": ["critical", "Hits against you have 25% reduced Critical Damage Bonus", "12% increased Critical Hit Chance", "20% increased Accuracy Rating", "12% increased Critical Damage Bonus", "1% increased Critical Damage Bonus per 333 Accuracy Rating", "+2% to Critical Hit Chance", "Critical Strikes have Culling Strike"],
  "greater molten affinity": ["fire", "+20% to Fire Resistance", "33% reduced Magnitude of Ignite on you", "+1% to Maximum Fire Resistance", "Gain 10% of Damage as Extra Fire Damage", "", "Fire Skills Cover Enemies in Ash for 4 seconds on Hit", "+1 to Level of all Fire Skills"],
  "greater resilience affinity": ["armour", "+20% of Armour also applies to Chaos Damage", "+200 to Armour", "Ignore all Movement Penalties from Armour", "+300 to Stun Threshold", "20% of Armour also applies to Elemental Damage for each of your Elemental Resistances which is below 50%", "50% increased Armour from Equipped Body Armour", "Gain 6% of the total Armour on your Equipped Items as Guard for 8 seconds every 8 seconds"],
  "greater vitae affinity": ["life", "+60 to maximum Life", "12% of Damage taken Recouped as Life", "Regenerate 1% of maximum Life per second", "3% increased Life Recovery rate per 5% missing Unreserved Life", "6% increased maximum Life", "2% chance to Recover all Life when you Kill an Enemy", "Recover 100% of your maximum Life on reaching Low Life, no more than once every 30 seconds"],
  "greater wasting affinity": ["ailment", "18% reduced duration of Ailments on you", "Damaging Ailments deal damage 10% faster", "12% increased Duration of Damaging Ailments on Enemies", "20% increased chance to inflict Ailments against Rare or Unique Enemies", "33% increased Magnitude of Damaging Ailments you inflict with Opening Blows", "Remove all Damaging Ailments when you reach Low Life", "33% increased Magnitude of Damaging Ailments you inflict on targets which are on Low Life"],
  "lesser aegis affinity": ["energy_shield", "12% increased maximum Energy Shield", "+50 to maximum Energy Shield", "8% faster start of Energy Shield Recharge"],
  "lesser agility affinity": ["speed", "4% increased Skill Speed", "2% increased Movement Speed", "8% increased Cooldown Recovery Rate"],
  "lesser anima affinity": ["mana", "+30 to maximum Mana", "8% of Damage taken Recouped as Mana", "20% increased Mana Regeneration Rate"],
  "lesser arcana affinity": ["caster", "2% increased Cast Speed", "8% increased Spell Damage", "8% increased Cost Efficiency of Spells"],
  "lesser assault affinity": ["attack", "8% increased Attack Damage", "2% increased Attack Speed", "8% increased Cost Efficiency of Attacks"],
  "lesser bewitchment affinity": ["curse", "25% reduced effect of Curses on you", "8% faster Curse Activation", "10% increased Area of Effect of Curses"],
  "lesser defiance affinity": ["resistance", "+8% to all Elemental Resistances", "14% increased Elemental Ailment Threshold", "+11% to Chaos Resistance"],
  "lesser elusion affinity": ["evasion", "12% increased Evasion Rating", "+100 to Evasion Rating", "Gain Deflection Rating equal to 12% of Evasion Rating"],
  "lesser entropy affinity": ["chaos", "+11% to Chaos Resistance", "+1% to Maximum Chaos Resistance", "5% of Physical Damage from Hits taken as Chaos Damage"],
  "lesser fulmination affinity": ["lightning", "10% increased Lightning Damage", "+12% to Lightning Resistance", "+1% to Maximum Lightning Resistance"],
  "lesser glacial affinity": ["cold", "10% increased Cold Damage", "+12% to Cold Resistance", "+1% to Maximum Cold Resistance"],
  "lesser impact affinity": ["physical", "12% increased Global Physical Damage", "20% increased Stun Buildup", "Opening Blows Crush targets"],
  "lesser influence affinity": ["aura", "12% increased Presence Area of Effect", "4% increased Reservation Efficiency of Aura Skills", "Aura Skills have 8% increased Magnitudes"],
  "lesser leadership affinity": ["minion", "Minions have +12% to all Elemental Resistances", "Minions deal 12% increased Damage", "Minions Revive 8% faster"],
  "lesser menace affinity": ["critical", "10% increased Critical Damage Bonus", "Hits against you have 15% reduced Critical Damage Bonus", "8% increased Critical Hit Chance"],
  "lesser molten affinity": ["fire", "10% increased Fire Damage", "+12% to Fire Resistance", "+1% to Maximum Fire Resistance"],
  "lesser resilience affinity": ["armour", "12% increased Armour", "+100 to Armour", "2% of Physical Damage prevented Recouped as Life"],
  "lesser vitae affinity": ["life", "+30 to maximum Life", "8% of Damage taken Recouped as Life", "Regenerate 0.2% of maximum Life per second"],
  "lesser wasting affinity": ["ailment", "12% increased Duration of Damaging Ailments on Enemies", "8% increased chance to inflict Ailments", "Damaging Ailments deal damage 6% faster"],
  "moderate adjuration affinity": ["minion", "Minions deal 20% increased Damage with Command Skills", "20% increased Duration of each Puppet Master stack", "35% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill", "Minions deal 12% increased Damage with Command Skills", "+1 maximum stacks of Puppet Master"],
  "moderate aegis affinity": ["energy_shield", "12% faster start of Energy Shield Recharge", "16% increased maximum Energy Shield", "Add 20% of maximum Energy Shield to your Ailment Threshold", "Add 20% of maximum Energy Shield to your Stun Threshold", "10% of Physical Damage taken Recouped as Energy Shield"],
  "moderate agility affinity": ["speed", "3% increased Movement Speed", "Buffs on you expire 10% faster", "Remove a random Ailment when you start Sprinting", "8% increased Movement Speed while Sprinting", "Cannot be Heavy Stunned while Sprinting if you've been Hit Recently"],
  "moderate alacrity affinity": ["speed", "3% increased Movement Speed", "10% increased Slowing Potency of Debuffs on You", "10% increased Cooldown Recovery Rate", "5% increased Cooldown Recovery Rate per different Skill with a Cooldown you've used Recently", "10% increased Damage with Hits per different Skill on Cooldown"],
  "moderate anemia affinity": ["ailment", "Bleeding you inflict deals damage 8% faster", "12% increased Bleeding Duration", "8% increased Magnitude of Bleeding you inflict", "12% reduced duration of Ailments on you", "20% chance to Aggravate Bleeding on targets you Hit with Attacks"],
  "moderate anima affinity": ["mana", "12% increased Mana Cost Efficiency", "4% increased maximum Mana", "8% of Damage is taken from Mana before Life", "8% increased Mana Recovery rate", "You count as on Full Mana while you are on Low Mana"],
  "moderate arctic affinity": ["cold", "+1% to Maximum Cold Resistance", "20% reduced Effect of Chill on you", "20% increased Chill Duration on Enemies", "30% increased Magnitude of Chill you inflict", "Enemies permanently take 2% increased Damage for each second they've ever been Chilled by you, up to a maximum of 10%"],
  "moderate bastion affinity": ["attack", "15% increased Block chance", "Your Heavy Stun buildup empties 25% faster", "4% increased Attack Speed", "+1% to maximum Block chance", "30% increased Attack Damage if you've Blocked a Hit with a Blocking Skill Recently"],
  "moderate berserk affinity": ["attack", "Gain 5 Rage when Hit by an Enemy", "Gain 2 Rage on Hit", "6% chance that if you would gain Rage on Hit, you instead gain up to your maximum Rage", "+3 to Maximum Rage", "6% increased Skill Speed while at maximum Rage"],
  "moderate bewitchment affinity": ["curse", "12% increased Mana Cost Efficiency of Curses", "Curse Skills have 12% increased Cast Speed", "Enemies you Curse have -5% to all Resistances", "12% increased Curse Magnitudes", "You can apply an additional Curse"],
  "moderate boast affinity": ["attack", "Empowered Attacks deal 20% increased Damage", "12% increased total Power counted by Warcries", "Warcries Empower an additional Attack", "Warcry Skills have 20% increased Area of Effect", "Empowered Attacks Gain 8% of Damage as Extra Physical Damage"],
  "moderate bond affinity": ["minion", "Companions have 5% increased Movement Speed", "Companions have +22% to all Elemental Resistances", "Companions have 30% increased maximum Life", "18% increased Reservation Efficiency of Companion Skills", "Recover 15% of your maximum Life over 4 seconds when a Companion Revives"],
  "moderate charged affinity": ["lightning", "+1% to Maximum Lightning Resistance", "20% reduced effect of Shock on you", "20% increased Elemental Infusion duration", "12% increased Lightning Damage", "+1 to maximum Lightning Infusions"],
  "moderate conduction affinity": ["resistance", "+15% to Lightning Resistance", "+1% to Maximum Lightning Resistance", "30% reduced effect of Shock on you", "16% increased Elemental Ailment Threshold", "5% of Fire and Cold Damage taken as Lightning"],
  "moderate crushing affinity": ["physical", "Break 30% increased Armour", "12% increased Global Physical Damage", "30% increased Stun Buildup", "20% increased effect of Fully Broken Armour", "Break 33% of Armour on Heavy Stunning an Enemy"],
  "moderate dispersion affinity": ["resistance", "+15% to Fire Resistance", "+1% to Maximum Fire Resistance", "30% reduced Magnitude of Ignite on you", "16% increased Elemental Ailment Threshold", "5% of Cold and Lightning Damage taken as Fire"],
  "moderate elusion affinity": ["evasion", "Gain Deflection Rating equal to 16% of Evasion Rating", "16% increased Evasion Rating", "Prevent +1% of Damage from Deflected Hits", "30% increased Evasion Rating from Equipped Body Armour", "Recover 2% of the total Evasion Rating on your Equipped Items as Life over 4 seconds when you Deflect a Hit"],
  "moderate enhancement affinity": ["attack", "14% increased Attack Damage", "+0.1 metres to Melee Strike Range", "4% increased Attack Speed", "+0.2 metres to Melee Strike Range", "Strikes deal Splash Damage"],
  "moderate entropy affinity": ["chaos", "+1% to Maximum Chaos Resistance", "+13% to Chaos Resistance", "23% increased Decay inflicted", "11% increased Withered Magnitude", "Withered you inflict has infinite Duration"],
  "moderate flow affinity": ["attack", "Skills lose Combo 20% faster", "20% chance to build an additional Combo on Hit", "4% increased Attack Speed", "Skills deal 4% increased Damage per Combo consumed", "Recover 1% of maximum Life over 4 seconds per Combo expended for skill use"],
  "moderate fulmination affinity": ["lightning", "+1% to Maximum Lightning Resistance", "20% reduced effect of Shock on you", "5% increased Attack and Cast Speed with Lightning Skills", "12% increased Lightning Damage", "+5 to Evasion Rating per 50 Lightning Damage taken from Hits Recently"],
  "moderate gelid affinity": ["cold", "+1% to Maximum Cold Resistance", "20% reduced Freeze Duration on you", "20% increased Elemental Infusion duration", "12% increased Cold Damage", "+1 to maximum Cold Infusions"],
  "moderate glacial affinity": ["cold", "+1% to Maximum Cold Resistance", "20% reduced Freeze Duration on you", "20% increased Freeze Buildup", "12% increased Freeze Duration on Enemies", "Recover 1% of maximum Mana per second if you've Frozen a target in the past 8 seconds"],
  "moderate horde affinity": ["minion", "20% increased Minion Duration", "Minions have 12% increased Movement Speed", "Temporary Minion Skills have +1 to Limit of Minions summoned", "Minions deal 20% increased Damage", "Temporary Minion Skills have +2 to Limit of Minions summoned"],
  "moderate hunger affinity": ["life", "33% increased amount of Life Leeched", "4% increased maximum Life", "Recover 2% of maximum Life on Kill", "30% increased Damage while Leeching Life", "Leech Life 12% faster"],
  "moderate idolatry affinity": ["caster", "12% increased Cost Efficiency of Spells", "Spells Cast by Totems have 6% increased Cast Speed", "6% increased Cast Speed while you have a Totem", "12% increased Spell Damage while you have a Totem", "+1 to maximum number of Summoned Totems which cast Spells"],
  "moderate infernal affinity": ["fire", "+1% to Maximum Fire Resistance", "20% reduced Magnitude of Ignite on you", "20% increased Elemental Infusion duration", "12% increased Fire Damage", "+1 to maximum Fire Infusions"],
  "moderate influence affinity": ["aura", "6% increased Reservation Efficiency of Aura Skills", "Aura Skills have 12% increased Magnitudes", "Allies in your Presence have +11% to Chaos Resistance", "16% increased Presence Area of Effect", "Allies in your Presence have +12% to all Elemental Resistances"],
  "moderate initiative affinity": ["critical", "Opening Blows have 15% increased Critical Damage Bonus", "Hits against you have 20% reduced Critical Damage Bonus", "Opening Blows have 12% increased Critical Hit Chance", "15% increased Critical Damage Bonus", "Opening Blows have +2% to Critical Hit Chance"],
  "moderate insulation affinity": ["resistance", "+15% to Cold Resistance", "+1% to Maximum Cold Resistance", "30% reduced Effect of Chill on you", "16% increased Elemental Ailment Threshold", "5% of Fire and Lightning Damage taken as Cold"],
  "moderate lancing affinity": ["physical", "Maim targets you Extract Impale from for 0 seconds", "12% increased Global Physical Damage", "12% increased Impale Magnitude", "You can apply +3 Maximum Impales on targets", "50% Surpassing chance to extract an additional Impale"],
  "moderate leadership affinity": ["minion", "Minions have 12% increased maximum Life", "Minions have 15% additional Physical Damage Reduction", "Minions Regenerate 0.05% of maximum Life per second", "Minions have +11% to Chaos Resistance", "12% increased Reservation Efficiency of Minion Skills"],
  "moderate liturgy affinity": ["curse", "12% increased Mana Cost Efficiency of Curses", "12% increased Area of Effect of Curses", "Curse Skills have +1 to Limit", "12% increased Curse Magnitudes", "You have Arcane Surge while on Cursed Ground"],
  "moderate marksman affinity": ["critical", "15% increased Effect of your Mark Skills", "Hits against you have 20% reduced Critical Damage Bonus", "15% increased Critical Damage Bonus", "+1% to Critical Hit Chance against Marked enemies", "Your Marked targets take 7% increased Damage from Critical Hits"],
  "moderate molten affinity": ["fire", "+1% to Maximum Fire Resistance", "20% reduced Magnitude of Ignite on you", "5% increased Attack and Cast Speed with Fire Skills", "12% increased Fire Damage", "1% of Fire Damage prevented Recouped as Life"],
  "moderate monument affinity": ["attack", "12% increased Cost Efficiency of Attacks", "Attacks used by Totems have 6% increased Attack Speed", "", "12% increased Attack Damage while you have a Totem", "+1 to maximum number of Summoned Totems which use Attacks"],
  "moderate morale affinity": ["aura", "6% increased Reservation Efficiency of Aura Skills", "Aura Skills have 12% increased Magnitudes", "50% increased Mana Regeneration Rate while an Ally is in your Presence", "16% increased Presence Area of Effect", "Allies in your Presence have 50% increased Mana Regeneration Rate"],
  "moderate order affinity": ["resistance", "+13% to Chaos Resistance", "+1% to Maximum Chaos Resistance", "30% reduced effect of Withered on you", "16% increased Elemental Ailment Threshold", "5% of Chaos Damage from Hits taken as Damage of a random Element"],
  "moderate osteomancy affinity": ["physical", "10% increased Defiler Magnitude", "12% increased Global Physical Damage", "12% increased Damage with Bone Skills", "+2 to maximum Defiler", "10% chance to gain 1 Defiler when you Hit a Rare or Unique target with a Bone Skill"],
  "moderate principle affinity": ["caster", "Meta Skills gain 12% increased Energy", "Invocation Spells have 12% increased Critical Damage Bonus", "Invocated Spells have 20% chance to consume half as much Energy", "Invocated Spells deal 12% increased Damage", "Invocated skills have 20% increased Maximum Energy"],
  "moderate reaper affinity": ["critical", "15% increased Critical Damage Bonus if you have Culled an Enemy Recently", "Hits against you have 20% reduced Critical Damage Bonus", "15% increased Critical Hit Chance if you have Culled an Enemy Recently", "12% increased Culling Strike Threshold", "1% increased Critical Damage Bonus per 5% increased Culling Strike Threshold"],
  "moderate resilience affinity": ["armour", "+12% of Armour also applies to Elemental Damage", "16% increased Armour", "30% increased Stun Threshold", "30% increased Armour from Equipped Body Armour", "Defend with 150% of Armour while on Low Life"],
  "moderate root affinity": ["physical", "12% increased Skill Effect Duration for Plant Skills", "12% increased Global Physical Damage", "12% increased Damage with Plant Skills", "Plants have a 12% chance to immediately Overgrow", "Physical Damage with Plant Skills is Pinning"],
  "moderate ruination affinity": ["curse", "15% faster Curse Activation", "Curse Skills have 12% increased Cast Speed", "20% less Curse Duration", "12% increased Curse Magnitudes", "Recover 1% of your maximum Mana per second if you inflicted a Curse Recently"],
  "moderate sanguimancy affinity": ["life", "25% of Spell Mana Cost Converted to Life Cost", "4% increased maximum Life", "10% of Damage taken Recouped as Life", "25% increased Life Regeneration rate", "20% increased Life Cost Efficiency"],
  "moderate satiety affinity": ["mana", "33% increased amount of Mana Leeched", "4% increased maximum Mana", "Recover 2% of maximum Mana on Kill", "30% increased Damage while Leeching Mana", "Leech Mana 12% faster"],
  "moderate scorching affinity": ["fire", "+1% to Maximum Fire Resistance", "20% reduced Magnitude of Ignite on you", "Ignites you inflict deal Damage 12% faster", "12% increased Ignite Duration on Enemies", "Enemies Ignited by you have -5% to Fire Resistance"],
  "moderate siege affinity": ["caster", "Spell Skills have 12% increased Area of Effect", "4% increased Cast Speed", "Area Skills have 20% chance to Knock Enemies Back on Hit", "12% increased Spell Area Damage", "Spells have 30% increased Area of Effect if you haven't Cast a Spell Recently"],
  "moderate skulking affinity": ["critical", "15% increased Critical Damage Bonus with Ambushing Skills", "Hits against you have 20% reduced Critical Damage Bonus", "15% increased Critical Hit chance with Ambushing Skills", "12% increased Critical Damage Bonus", "+2% to Critical Hit chance with Ambushing Skills"],
  "moderate slinger affinity": ["caster", "15% increased Projectile Speed for Spell Skills", "4% increased Cast Speed", "15% chance for Spell Skills to fire 2 additional Projectiles", "12% increased Spell Damage", "Projectiles from Spells Chain +1 times"],
  "moderate static affinity": ["lightning", "+1% to Maximum Lightning Resistance", "20% reduced effect of Shock on you", "20% increased chance to Shock", "20% increased Magnitude of Shock you inflict", "Enemies you Shock are Blinded for 4 seconds"],
  "moderate subdual affinity": ["physical", "Enemies are Maimed for 4 seconds after becoming Unpinned", "12% increased Global Physical Damage", "33% increased Pin Buildup", "12% increased Pin Duration", "Damage with Critical Hits against Pinned targets is Lucky"],
  "moderate thirst affinity": ["life", "20% increased Life Recovery from Flasks", "4% increased maximum Life", "33% increased Life Flask Charges gained", "25% increased Life Regeneration rate", "Life Flasks gain 1 charges per Second"],
  "moderate tumble affinity": ["speed", "3% increased Movement Speed", "12% faster Dodge Roll if you haven't Dodge Rolled Recently", "Remove a random Ailment when you Dodge Roll if you haven't Dodge Rolled Recently", "+1 metre to Dodge Roll distance if you haven't Dodge Rolled Recently", "Your speed is unaffected by Slows while Dodge Rolling"],
  "moderate vigour affinity": ["aura", "6% increased Reservation Efficiency of Aura Skills", "Aura Skills have 12% increased Magnitudes", "Regenerate 1% of maximum Life per second while an Ally is in your Presence", "16% increased Presence Area of Effect", "Allies in your Presence Regenerate 1% of their Maximum Life per second"],
  "moderate virulence affinity": ["ailment", "20% chance to Poison on Hit", "12% increased Poison Duration", "8% increased Magnitude of Poison you inflict", "12% reduced duration of Ailments on you", "Targets can be affected by +1 of your Poisons at the same time"],
  "moderate viscera affinity": ["physical", "25% chance for Attacks to Maim on Hit against Bleeding Enemies", "12% increased Global Physical Damage", "12% increased Magnitude of Bleeding you inflict", "Bleeding you inflict deals damage 12% faster", "Bleeding you inflict on Low Life targets is Aggravated"],
  "moderate vitae affinity": ["life", "Regenerate 0.5% of maximum Life per second", "4% increased maximum Life", "10% of Damage taken Recouped as Life", "25% increased Life Regeneration rate", "You count as on Full Life while you are on Low Life"],
  "moderate welling affinity": ["mana", "20% increased Mana Recovery from Flasks", "4% increased maximum Mana", "33% increased Mana Flask Charges gained", "30% increased Mana Regeneration Rate", "Mana Flasks gain 1 charges per Second"],
};

export function affinityMods(name: string, source: string): Mod[] {
  const affinity = affinities[name.toLowerCase()];
  if (!affinity) return [];
  const [tag, ...bonuses] = affinity;
  return bonuses.flatMap((line, index) => !line ? [] :
    parseModLine(line, source, { game: 'poe2' }).map((mod): Mod => ({
      ...mod,
      tags: [...(mod.tags ?? []), { type: 'MultiplierThreshold', var: 'AffinityItem' + tag, threshold: index + 1 }],
    })));
}

// Clipboard and character exports may lack ModItem tags. Only infer from the
// affix text when neither the structured line nor its flat copy supplies tags.
const affinityPatterns: [string, RegExp][] = [
  ['energy_shield', /\benergy shield\b/i],
  ['mana', /\bmana\b/i],
  ['life', /\blife\b/i],
  ['evasion', /\b(?:evasion|deflection)\b/i],
  ['armour', /\barmour\b/i],
  ['resistance', /\bresistances?\b/i],
  ['speed', /\b(?:speed|cooldown recovery)\b/i],
  ['caster', /\b(?:spells?|cast speed|casting speed)\b/i],
  ['attack', /\b(?:attacks?|accuracy)\b/i],
  ['critical', /\bcritical\b/i],
  ['minion', /\b(?:minions?|companions?)\b/i],
  ['aura', /\b(?:presence|auras?)\b/i],
  ['curse', /\b(?:curses?|cursed|marks?|marked)\b/i],
  ['ailment', /\bailments?\b/i],
  ['fire', /\bfire\b(?! (?:an?|\d+|#) (?:additional )?projectile)/i],
  ['cold', /\bcold\b/i],
  ['lightning', /\blightning\b/i],
  ['physical', /\bphysical\b/i],
  ['chaos', /\bchaos\b/i],
];

const ailmentPatterns: [string, RegExp][] = [
  ['fire', /\bignit(?:e[ds]?|ing)\b/i],
  ['cold', /\b(?:chill(?:ed|ing|s)?|freez(?:e[ds]?|ing)|frozen)\b/i],
  ['lightning', /\bshock(?:ed|ing|s)?\b/i],
  ['physical', /\bbleed(?:ing|s)?\b/i],
  ['chaos', /\b(?:poison(?:ed|ing|s)?|withered|decay)\b/i],
];

function normalizeAffinityShape(line: string): string {
  return line
    .replace(/\{[^}]*\}/g, '')
    .trim()
    .replace(/[+-]?\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '#')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function addAffinityMask(mask: number, tags: Set<string>): void {
  for (let i = 0; i < POE2_AFFINITY_TAG_NAMES.length; i++) {
    if (mask & (1 << i)) tags.add(POE2_AFFINITY_TAG_NAMES[i]!);
  }
}

function isWeaponItem(item: Item): boolean {
  if (item.weaponStats) return true;
  const base = getBaseItemStats(item.baseName, 0, 'poe2');
  return base ? baseMatchesEquipmentSlot('Weapon 1', base, 'poe2') : /^Weapon/i.test(item.slotType);
}

function tryResolveRegisteredUniqueLineTags(shape: string, item: Item, tags: Set<string>): boolean {
  if (item.rarity !== 'UNIQUE') return false;
  const nameLower = item.name.trim().toLowerCase();
  if (!nameLower) return false;
  const catalog = getUniquesForGame('poe2');
  if (!catalog.length) return false;
  const entry = catalog.find(
    (u) =>
      u.en.toLowerCase() === nameLower ||
      u.zh?.toLowerCase() === nameLower ||
      u.zhTw?.toLowerCase() === nameLower,
  );
  if (!entry?.modTags) return false;
  for (const [rawLine, csv] of Object.entries(entry.modTags)) {
    if (normalizeAffinityShape(rawLine) === shape) {
      for (const rawTag of csv.split(',')) {
        const key = rawTag.trim().toLowerCase().replace(/\s+/g, '_');
        if (key) tags.add(key);
      }
      return true;
    }
  }
  const allLines = [...(entry.i ?? []), ...(entry.e ?? [])];
  if (allLines.some((rawLine) => normalizeAffinityShape(rawLine) === shape)) {
    // Known line on this unique with an explicitly empty upstream tag set.
    return true;
  }
  return false;
}

function inferAffinityTags(text: string, item: Item, tags: Set<string>): void {
  // Item lines normally arrive in canonical English. Localized clipboard text
  // and PoE 2 keyword markup still need normalization.
  const line = /[\u3400-\u9fff\[]/.test(text) ? normalizeStatLineToPoe2En(text, { item: true, target: 'import' }) : text;
  if (/^(?:Grants Skill:|Has \d+ Charm Slots?|Allocates |Can roll .*modifiers|Requires Class|Bonded:|\+?\d+% to Maximum Quality)/i.test(line)) return;

  const shape = normalizeAffinityShape(line);
  if (!shape) return;
  const isWeapon = isWeaponItem(item);

  if (item.rarity === 'UNIQUE') {
    if (tryResolveRegisteredUniqueLineTags(shape, item, tags)) return;
    const uniqueDelta = POE2_UNIQUE_SHAPE_MASKS[item.name.trim().toLowerCase()];
    if (uniqueDelta && Object.hasOwn(uniqueDelta, shape)) {
      addAffinityMask(uniqueDelta[shape]!, tags);
      return;
    }
  }
  if (isWeapon && Object.hasOwn(POE2_WEAPON_SHAPE_MASKS, shape)) {
    addAffinityMask(POE2_WEAPON_SHAPE_MASKS[shape]!, tags);
    return;
  }
  if (Object.hasOwn(POE2_COMMON_SHAPE_MASKS, shape)) {
    addAffinityMask(POE2_COMMON_SHAPE_MASKS[shape]!, tags);
    return;
  }

  if (/\bdamage taken recouped as mana\b/i.test(line)) {
    tags.add('life').add('mana');
  }
  if (/^leeches\b/i.test(line)) {
    tags.add('attack');
  }
  const penMatch = line.match(/^hits with this weapon penetrate (?:\d+(?:\.\d+)?|#)% (fire|cold|lightning|chaos) resistance\b/i);
  if (penMatch) {
    tags.add('attack').add(penMatch[1]!.toLowerCase());
    return;
  }

  // Breaking enemy Armour is neither a defensive Armour affix nor tagged Physical unless Physical is stated.
  const stat = line.replace(/\b(?:breaks? (?:(?:[\d.]+|#)% (?:(?:increased|of) )?)?(?:(?:your )?armour)|armour break)\b/gi, '');
  for (const [tag, pattern] of affinityPatterns) {
    if (pattern.test(stat)) tags.add(tag);
  }
  for (const [tag, pattern] of ailmentPatterns) {
    if (pattern.test(stat)) tags.add('ailment').add(tag);
  }
  if (/\bElemental Resistances?\b/i.test(stat)) tags.add('fire').add('cold').add('lightning');
  if (
    isWeapon &&
    /^(?:Adds [\d.]+ to [\d.]+ (?:Physical|Fire|Cold|Lightning|Chaos) Damage|\+?[\d.]+% (?:to|increased) Critical (?:Hit Chance|Damage Bonus)|[\d.]+% increased Physical Damage|Hits with this Weapon\b)/i.test(stat)
  ) {
    tags.add('attack');
  }
}

const affixText = (line: string) => line.replace(/\{[^}]*\}/g, '').trim();
const canonicalAffixShape = (line: string) =>
  affixText(line)
    .replace(/\(\s*[-+]?\d+(?:\.\d+)?\s*-\s*[-+]?\d+(?:\.\d+)?\s*\)|[-+]?\d+(?:\.\d+)?/g, '#')
    .replace(/\+#/g, '#');
const nonAffixMarker = /\{(?:rune|buff|classRequirement|bonded)\}/i;
const enchantMarker = /\{enchant\}/i;

export function* getActivePoe2ItemAffixes(item: Item): Generator<{
  line: string;
  mod?: ItemModLine;
  enchant: boolean;
}> {
  const selection = resolveRawItemVariantSelection(item);
  const isActiveAffix = (line: string) => shouldIncludeRawVariantLine(line, selection) &&
    !nonAffixMarker.test(line) && !/^Bonded\s*:/i.test(affixText(line));
  const isActiveMod = (mod?: ItemModLine) => !mod || (
    !mod.bonded && ['implicit', 'explicit', 'enchant'].includes(mod.bucket) && isActiveAffix(mod.line)
  );
  const toAffix = (line: string, mod?: ItemModLine) => ({
    line, mod, enchant: mod?.bucket === 'enchant' || enchantMarker.test(line) || enchantMarker.test(mod?.line ?? ''),
  });

  // Flat arrays retain variant prefixes that can be absent from modLines.
  // Also pair active `{tags:...}` lines from rawText so persisted drafts serialized before
  // compound `{tags:a}{tags:b}` parsing recover every inline tag while honoring full PoB
  // variant/base/group/version/{disabled} rules and structured bucket exclusions (rune, bonded).
  const structured = new Map<string, ItemModLine[]>();
  for (const mod of item.modLines ?? []) {
    const text = affixText(mod.line);
    const lines = structured.get(text) ?? [];
    lines.push(mod);
    structured.set(text, lines);
  }

  interface RawTaggedEntry {
    rawLine: string;
    used: boolean;
  }
  const rawEntries: RawTaggedEntry[] = [];
  const rawTaggedExact = new Map<string, RawTaggedEntry[]>();
  const rawTaggedByShape = new Map<string, RawTaggedEntry[]>();
  const rawLines = (item.rawText ?? '').split(/\r?\n/);
  const implicitsHeaderIdx = rawLines.findIndex(line => /^\s*Implicits\s*:\s*\d+/i.test(line));
  const candidateRawLines = implicitsHeaderIdx >= 0 ? rawLines.slice(implicitsHeaderIdx + 1) : rawLines;
  for (const rawLine of candidateRawLines) {
    if (!/\{tags:/i.test(rawLine) || !isActiveAffix(rawLine)) continue;
    const exact = affixText(rawLine);
    if (!exact) continue;
    const entry: RawTaggedEntry = { rawLine, used: false };
    rawEntries.push(entry);
    const exactBucket = rawTaggedExact.get(exact) ?? [];
    exactBucket.push(entry);
    rawTaggedExact.set(exact, exactBucket);
    const shape = canonicalAffixShape(rawLine);
    const shapeBucket = rawTaggedByShape.get(shape) ?? [];
    shapeBucket.push(entry);
    rawTaggedByShape.set(shape, shapeBucket);
  }
  const consumeRawTagged = (text: string): string | undefined => {
    const exactBucket = rawTaggedExact.get(text);
    if (exactBucket) {
      for (const entry of exactBucket) {
        if (!entry.used) {
          entry.used = true;
          return entry.rawLine;
        }
      }
    }
    const shapeBucket = rawTaggedByShape.get(canonicalAffixShape(text));
    if (shapeBucket) {
      for (const entry of shapeBucket) {
        if (!entry.used) {
          entry.used = true;
          return entry.rawLine;
        }
      }
    }
    return undefined;
  };

  for (const line of [...item.implicits, ...item.explicits]) {
    const key = affixText(line);
    const mod = structured.get(key)?.shift();
    if (isActiveAffix(line) && isActiveMod(mod)) {
      const rawLine = /\{tags:/i.test(line) ? undefined : consumeRawTagged(key);
      yield toAffix(rawLine ?? line, mod);
    }
  }
  for (const [key, lines] of structured.entries()) {
    for (const mod of lines) {
      if (isActiveMod(mod)) {
        const rawLine = /\{tags:/i.test(mod.line) ? undefined : consumeRawTagged(key);
        yield toAffix(rawLine ?? mod.line, mod);
      }
    }
  }
  if (!item.modLines?.length && !item.implicits.length && !item.explicits.length) {
    for (const entry of rawEntries) {
      if (!entry.used) {
        entry.used = true;
        yield toAffix(entry.rawLine);
      }
    }
  }
}

export function countAffinityTags(items: readonly Item[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (/^(?:Flask|Charm|Jewel)\b/i.test(item.slotType) ||
      /\b(?:Jewel|Flask|Charm|Diamond|Ruby|Emerald|Sapphire)$/i.test(item.baseName)) continue;
    const tags = new Set<string>();
    for (const { line, mod } of getActivePoe2ItemAffixes(item)) {
      const inlineMatches = [...line.matchAll(/\{tags:([^}]*)\}/gi)];
      const modInlineMatches = inlineMatches.length ? [] : [...(mod?.line.matchAll(/\{tags:([^}]*)\}/gi) ?? [])];
      const inline = [...inlineMatches, ...modInlineMatches].flatMap(m => m[1]!.split(','));
      const metadata = mod?.modTags ?? [];
      if (!metadata.length && !inline.length) inferAffinityTags(affixText(line), item, tags);
      for (const tag of [...metadata, ...inline]) {
        const key = tag.trim().toLowerCase().replace(/\s+/g, '_');
        if (key) tags.add(key);
      }
    }
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}
