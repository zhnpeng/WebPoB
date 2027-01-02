import type { OracleBenchmarkCase } from '../benchmarks.js';

// Level 90 matrix carriers verified against PoB 2 1c42e596.
function benchmark(key: string, title: string, weapon: string, gems: string,
  unique?: { slot: string; text: string; active?: boolean }): OracleBenchmarkCase {
  const equipment = [
    ...(weapon ? [{ slot: 'Weapon 1', text: `Rarity: NORMAL
${weapon}
Implicits: 0`, active: false }] : []),
    { slot: 'Amulet', text: `Rarity: RARE
Matrix Attributes
Azure Amulet
Implicits: 0
+400 to all Attributes`, active: false },
    ...(unique ? [unique] : []),
  ];
  const items = equipment.map(({ text }, i) => `<Item id="${i + 1}">\n${text}\n</Item>`).join('\n');
  const slots = equipment.map(({ slot, active }, i) =>
    `<Slot name="${slot}" itemId="${i + 1}"${active ? ' active="true"' : ''}/>`).join('');
  return {
    id: 'poe2_r4_' + key, game: 'poe2', title,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,9654,14354,17386,34570,46213,48343,49123,49308,55625"></Spec></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      ${gems}
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    ${items}
    <ItemSet id="1">${slots}</ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"></ConfigSet></Config>
</PathOfBuilding2>`,
  };
}

const spark = '<Gem gemId="Metadata/Items/Gems/SkillGemSpark" variantId="Spark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>';

export const POE2_ROUND4_BENCHMARKS: OracleBenchmarkCase[] = [
  benchmark('arctic_howl', 'Arctic Howl', 'Condemned Talisman',
    `<Gem gemId="Metadata/Items/Gem/SkillGemWolfArcticHowl" variantId="WolfArcticHowl" skillId="WolfArcticHowlPlayer" nameSpec="Arctic Howl" level="20" quality="0" enabled="true"/>`),
  benchmark('bonestorm', 'Bonestorm', 'Giant Maul',
    `<Gem gemId="Metadata/Items/Gem/SkillGemBonestorm" variantId="Bonestorm" skillId="BonestormPlayer" nameSpec="Bonestorm" level="20" quality="0" enabled="true"/>`),
  benchmark('decompose', 'Decompose', 'Giant Maul',
    `<Gem gemId="Metadata/Items/Gems/SkillGemCorpseCloud" variantId="CorpseCloud" skillId="CorpseCloudPlayer" nameSpec="Decompose" level="20" quality="0" enabled="true"/>`),
  benchmark('ruzhan', 'Ruzhan, the Blazing Sword', 'Giant Maul',
    `<Gem gemId="Metadata/Items/Gem/SkillGemAscendancySummonFireDjinn" variantId="AscendancySummonFireDjinn" skillId="SummonFireDjinnPlayer" nameSpec="Ruzhan, the Blazing Sword" level="20" quality="0" enabled="true"/>`),
  benchmark('smithereens', 'Smash to Smithereens', 'Gothic Sword',
    `<Gem gemId="Metadata/Items/Gems/SkillGemSmashToSmithereens" variantId="SmashToSmithereens" skillId="SmashToSmithereensPlayer" nameSpec="Smash to Smithereens" level="20" quality="0" enabled="true"/>`),
  benchmark('starfall', 'Starfall', 'Giant Maul',
    `<Gem skillId="TheStarsAnswerCometPlayer" nameSpec="Starfall" level="20" quality="0" enabled="true"/>`),
  benchmark('unearth', 'Unearth', 'Giant Maul',
    `<Gem gemId="Metadata/Items/Gem/SkillGemUnearth" variantId="Unearth" skillId="UnearthPlayer" nameSpec="Unearth" level="20" quality="0" enabled="true"/>`),
  benchmark('soul_extraction', 'Soul Extraction', 'Giant Maul',
    `<Gem gemId="Metadata/Items/Gems/SkillGemSoulExtraction" variantId="SoulExtraction" skillId="SoulExtractionPlayer" nameSpec="Soul Extraction" level="20" quality="0" enabled="true"/>`),
  benchmark('kinetic_overload', 'Kinetic Overload', 'Esoteric Crossbow',
    `<Gem gemId="Metadata/Items/Gems/SkillGemKineticOverload" variantId="KineticOverload" skillId="KineticOverloadPlayer" nameSpec="Kinetic Overload" level="20" quality="0" enabled="true"/>`),
  benchmark('queens_procession', "Queen's Procession", 'Gothic Sword',
    `<Gem gemId="Metadata/Items/Gem/SkillGemAscendancyQueensProcession" variantId="QueensProcessionReservation" skillId="QueensProcessionReservationPlayer" nameSpec="Queen&apos;s Procession" level="20" quality="0" enabled="true"/>`),
  benchmark('perfect_draw', 'Perfect Draw', 'Gothic Sword',
    `<Gem gemId="Metadata/Items/Gems/SkillGemPerfectDraw" variantId="PerfectDraw" skillId="PerfectDrawPlayer" nameSpec="Perfect Draw" level="20" quality="0" enabled="true"/>`),
  benchmark('perfidy', 'Perfidy', 'Giant Maul', spark, {
    slot: 'Body Armour', text: `Rarity: UNIQUE
Perfidy
Knight Armour
Implicits: 0
{tags:defences,armour,evasion}375% increased Armour and Evasion
{tags:physical}20% chance to Avoid Physical Damage from Hits
{tags:elemental,fire}20% chance to Avoid Fire Damage from Hits
{tags:elemental,cold}20% chance to Avoid Cold Damage from Hits
{tags:elemental,lightning}20% chance to Avoid Lightning Damage from Hits
{tags:chaos}20% chance to Avoid Chaos Damage from Hits
{tags:aura}Enemies in your Presence are Intimidated`,
  }),
  benchmark('waveshaper', 'Waveshaper', 'Giant Maul', spark, {
    slot: 'Body Armour', text: `Rarity: UNIQUE
Waveshaper
Tideseer Mantle
Implicits: 0
{tags:defences,energy_shield}+150 to maximum Energy Shield
+30 to Spirit
{tags:elemental_resistance,fire_resistance,elemental,fire,resistance}+30% to Fire Resistance
{tags:cold_resistance,elemental_resistance,elemental,cold,resistance}+30% to Cold Resistance
{tags:defences,resource,mana}Increases and Reductions to Mana Regeneration Rate also apply to Energy Shield Recharge Rate
{tags:defences,resource,mana}Gain 40% of Maximum Mana as Armour`,
  }),
  benchmark('thunderstep', 'Thunderstep', 'Giant Maul', spark, {
    slot: 'Boots', text: `Rarity: UNIQUE
Thunderstep
Studded Boots
Implicits: 1
Grants Skill: Level 10 Thunderous Impact
{tags:speed}20% increased Movement Speed
{tags:defences,evasion}90% increased Evasion Rating
{tags:elemental_resistance,lightning_resistance,elemental,lightning,resistance}+40% to Lightning Resistance
Skills which leap into the air Trigger Thunderous Impact when you land
+12 to Dexterity`,
  }),
  benchmark('acuity', 'Decree of Acuity', 'Giant Maul', spark, {
    slot: 'Helmet', text: `Rarity: UNIQUE
Decree of Acuity
Ancient Visor
Implicits: 0
{tags:defences,armour,evasion}200% increased Armour and Evasion
{tags:attribute}+30 to Dexterity
{tags:defences,armour,evasion}Gain 22% of Evasion Rating as extra Armour
You are Blind
The Effect of Blind on you is reversed`,
  }),
  benchmark('calgyra', "Calgyra's Arc", 'Bandit Mace', spark, {
    slot: 'Weapon 2', text: `Rarity: UNIQUE
Calgyra&apos;s Arc
Ornate Buckler
Implicits: 1
Grants Skill: Parry
{tags:defences,evasion}80% increased Evasion Rating
{tags:resource,mana}+80 to maximum Mana
{tags:attribute}+15 to Intelligence
{tags:block}Infinite Parry Range
{tags:block}50% increased Parried Debuff Duration`,
  }),
  benchmark('burden', 'The Burden of Shadows', '', spark, {
    slot: 'Weapon 1', text: `Rarity: UNIQUE
The Burden of Shadows
Chiming Staff
Implicits: 1
Grants Skill: Level 10 Sigil of Power
Skills Gain 1% of Damage as Chaos Damage per 3 Life Cost
{tags:caster_speed,caster,speed}25% increased Cast Speed
{tags:resource,life}Skill Mana Costs Converted to Life Costs`,
  }),
  benchmark('sire', 'Sire of Shards', '', spark, {
    slot: 'Weapon 1', text: `Rarity: UNIQUE
Sire of Shards
Chiming Staff
Implicits: 1
Grants Skill: Level 10 Sigil of Power
55% more Spell Damage
{tags:caster_speed,caster,speed}15% increased Cast Speed
{tags:cold_resistance,elemental_resistance,fire_resistance,lightning_resistance,elemental,fire,cold,lightning,resistance}+7% to all Elemental Resistances
20% increased Light Radius
{tags:caster}Spells fire 4 additional Projectiles
{tags:caster}Spells fire Projectiles in a circle`,
  }),
  benchmark('hysseg', "Hysseg's Claw", '', spark, {
    slot: 'Weapon 1', text: `Rarity: UNIQUE
Hysseg&apos;s Claw
Familial Talisman
Implicits: 2
Grants Skill: Level 10 Cackling Companions
{tags:minion_damage,damage,minion}Minions deal 40% increased Damage
{tags:physical_damage,damage,physical,attack}85% increased Physical Damage
{tags:speed}5% increased Movement Speed
{tags:attribute}+11 to Strength
{tags:attribute}+11 to Intelligence
{tags:minion_damage,damage,minion}6% increased Damage per Minion`,
  }),
  benchmark('adonia', "Adonia's Ego", '', spark, {
    slot: 'Weapon 1', text: `Rarity: UNIQUE
Adonia&apos;s Ego
Siphoning Wand
Implicits: 2
Grants Skill: Level 10 Power Siphon
Grants Skill: Pinnacle of Power
{tags:resource,mana}+125 to maximum Mana
{tags:caster,gem}+3 to Level of all Spell Skills
{tags:caster_speed,caster,speed}22% increased Cast Speed
{tags:elemental_resistance,elemental,resistance}-10% to all Elemental Resistances per Power Charge
{tags:power_charge}+0 to Maximum Power Charges`,
  }),
  {
    id: 'poe2_r4_undying_hate_desecrated_grants',
    game: 'poe2',
    title: 'Undying Hate 1_0 Desecrated Attribute and Small Passive Grants',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,15782,46628,40377,46318,32964,34617,344,31238,10452,44213,869,9654,14354,17386,34570,46213,48343,49123,49308,55625">
    <Sockets><Socket nodeId="344" itemId="2"/></Sockets>
  </Spec></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      ${spark}
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Matrix Attributes
Azure Amulet
Implicits: 0
+400 to all Attributes
</Item>
    <Item id="2">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Amanamu
Passives in radius are Conquered by the Abyssals
{desecrated}Conquered Attribute Passive Skills also grant +8 to Strength
{desecrated}Conquered Small Passive Skills also grant 5% increased Spell damage
Historic
</Item>
    <ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"></ConfigSet></Config>
</PathOfBuilding2>`,
  },
];
