import type { GameId } from '@webpob/core';

export interface CuratedPresetMeta {
  id: string;
  game: GameId;
  versionLabel: string;
  titleZh: string;
  titleZhTw: string;
  titleEn: string;
  roleZh: string;
  roleZhTw: string;
  roleEn: string;
  tagsZh: string[];
  tagsZhTw: string[];
  tagsEn: string[];
}

// ---------------------------------------------------------------------------
// Curated Build Presets (validated against official PoE 1 3.30 / PoE 2 1.0 data)
// ---------------------------------------------------------------------------
export const PRESET_XML: Record<string, string> = {
  'poe1-elementalist-arc': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" className="Witch" ascendClassName="Elementalist" ascendancyName="Elementalist" mainSocketGroup="1" activeWeaponSet="1" bandit="Alira" buildName="Elementalist Arc" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,11420,4184,30225,58604,7938,14021,12379,44183,33296,36774,17579,1957,739,57226,59650,9650,25222,19374,6949,31875,60398,7388,47251,10490,22473,3452,40637,21678,32210,8948,27929,2292,33479,47312,55866,1346,11128,48362,18866,21934,60554,34661,44955,12852,1031,33779,34157,367,64401,55332,7555,55643,22062,13009,34098,39648,46340,60648,36634,45175,18359,45680,14211,60090,27659,38176,11659,38900,7503,32024,27203,7614,63976,45317,44723,16790,8135,27611,44983" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main 6L Arc" slot="Body Armour">
        <Gem gemId="poe1_arc" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_spell_echo" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_lightning_pen" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_inspiration" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_increased_crit_damage" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_faster_casting" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Auras" slot="Helmet">
        <Gem gemId="poe1_wrath" level="20" quality="0" enabled="true" />
        <Gem gemId="poe1_discipline" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Whisper
Prophecy Wand
Quality: 20
Implicits: 1
38% increased Spell Damage
65% increased Spell Damage
18% increased Cast Speed
60% increased Critical Strike Chance for Spells
+48 to maximum Mana
+1 to Level of all Lightning Spell Skill Gems
    </Item>
    <Item id="2">
Rarity: RARE
Spirit Ward
Titanium Spirit Shield
Quality: 20
Implicits: 0
58% increased Spell Damage
+82 to maximum Life
+32% to Fire Resistance
+36% to Cold Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Storm Crown
Hubris Circlet
Quality: 20
Implicits: 0
+95 to maximum Energy Shield
+75 to maximum Life
+40% to Lightning Resistance
+25% to Chaos Resistance
    </Item>
    <Item id="4">
Rarity: UNIQUE
Inpulsa&apos;s Broken Heart
Sadist Garb
Quality: 20
Implicits: 0
+105 to maximum Life
+45% to Lightning Resistance
40% increased Damage if you have Shocked an Enemy Recently
    </Item>
    <Item id="5">
Rarity: RARE
Gale Grip
Fingerless Silk Gloves
Quality: 20
Implicits: 0
+60 to maximum Life
+40% to Cold Resistance
20% increased Cast Speed
    </Item>
    <Item id="6">
Rarity: RARE
Storm Tread
Sorcerer Boots
Quality: 20
Implicits: 0
+80 to maximum Life
+38% to Fire Resistance
30% increased Movement Speed
    </Item>
    <Item id="7">
Rarity: RARE
Arc Pendant
Onyx Amulet
Quality: 20
Implicits: 1
+12 to all Attributes
+45 to maximum Life
+1 to Level of all Lightning Spell Skill Gems
+30% to Critical Strike Multiplier
    </Item>
    <Item id="8">
Rarity: RARE
Conduct Ring
Gold Ring
Quality: 20
Implicits: 1
+12% to Item Rarity
+70 to maximum Life
+42% to Lightning Resistance
+30 to maximum Mana
    </Item>
    <Item id="9">
Rarity: RARE
Volt Ring
Gold Ring
Quality: 20
Implicits: 1
+12% to Item Rarity
+65 to maximum Life
+45% to Cold Resistance
+35% to Fire Resistance
    </Item>
    <Item id="10">
Rarity: RARE
Storm Belt
Leather Belt
Quality: 20
Implicits: 1
+32 to maximum Life
+95 to maximum Life
+45% to Lightning Resistance
+20% to Chaos Resistance
    </Item>
    <Item id="11">
Rarity: MAGIC
Sulphur Flask
Quality: 20
Implicits: 0
40% increased Damage
    </Item>
    <Item id="12">
Rarity: MAGIC
Basalt Flask
Quality: 20
Implicits: 0
20% more Armour
    </Item>
    <Item id="13">
Rarity: MAGIC
Aquamarine Flask
Quality: 20
Implicits: 0
+30% to Cold Resistance
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Weapon 2" itemId="2" />
      <Slot name="Helmet" itemId="3" />
      <Slot name="Body Armour" itemId="4" />
      <Slot name="Gloves" itemId="5" />
      <Slot name="Boots" itemId="6" />
      <Slot name="Amulet" itemId="7" />
      <Slot name="Ring 1" itemId="8" />
      <Slot name="Ring 2" itemId="9" />
      <Slot name="Belt" itemId="10" />
      <Slot name="Flask 1" itemId="11" active="true" />
      <Slot name="Flask 2" itemId="12" active="true" />
      <Slot name="Flask 3" itemId="13" active="true" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
      <Input name="enemyShocked" boolean="true" />
      <Input name="shockValue" number="20" />
    </ConfigSet>
  </Config>
  <Notes>Elementalist Arc endgame preset — Witch / Elementalist Lv.92, 6L Arc + Wrath + Discipline.</Notes>
</PathOfBuilding>`,
  'poe1-berserker-heavy-strike': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Marauder" ascendClassName="Berserker" ascendancyName="Berserker" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Berserker Rage Heavy Strike" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,58449,44606,50862,15405,33740,46910,65034,62021,15073,12702,50904,6981,36543,49412,31080,43374,64816,27140,27301,34959,6884,49178,30733,46578,29292,27718,12809,22627,55485,13714,15868,36047,2913,55913,45646,35192,55002,63048,44908,31931,15064,12536,30693,30691,476,24865,34031,56001,17201,19711,6580,11651,5408,29359,37887,33988,6446,20551,38777,40535,39768,19261,50422,3167,21650,33631,16775,34906,50288,8139,13782,19939,15438,24383,40653,50340,2355" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Heavy Strike" slot="Weapon 1">
        <Gem gemId="poe1_heavystrike" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_supportrage" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_supportmeleephysicaldamage" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_brutality" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_faster_attacks" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_impale" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Auras" slot="Helmet">
        <Gem gemId="poe1_hatred" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Rage Cleaver
Vaal Axe
Quality: 20
Implicits: 1
25% chance to Maim on Hit
160% increased Physical Damage
Adds 35 to 70 Physical Damage
18% increased Attack Speed
+35% to Global Critical Strike Multiplier
    </Item>
    <Item id="2">
Rarity: RARE
Iron Wall
Titanium Spirit Shield
Quality: 20
Implicits: 0
+110 to maximum Life
+45% to Fire Resistance
+30% to Chaos Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Rage Helm
Hubris Circlet
Quality: 20
Implicits: 0
+80 to maximum Life
+45% to Cold Resistance
40% increased Armour
    </Item>
    <Item id="4">
Rarity: RARE
Rage Plate
Glorious Plate
Quality: 20
Implicits: 0
+120 to maximum Life
+45% to Fire Resistance
+45% to Lightning Resistance
110% increased Armour
    </Item>
    <Item id="5">
Rarity: RARE
Rage Grip
Ancient Gauntlets
Quality: 20
Implicits: 0
+70 to maximum Life
+40% to Lightning Resistance
16% increased Attack Speed
    </Item>
    <Item id="6">
Rarity: RARE
Rage Stride
Ancient Greaves
Quality: 20
Implicits: 0
+80 to maximum Life
+38% to Cold Resistance
30% increased Movement Speed
    </Item>
    <Item id="7">
Rarity: RARE
Rage Pendant
Onyx Amulet
Quality: 20
Implicits: 1
+14 to all Attributes
+40 to maximum Life
+35% to Global Critical Strike Multiplier
+30 to Strength
    </Item>
    <Item id="8">
Rarity: RARE
Rage Ring
Gold Ring
Quality: 20
Implicits: 1
+12% to Item Rarity
+70 to maximum Life
+42% to Fire Resistance
+25 to Strength
    </Item>
    <Item id="9">
Rarity: RARE
Fury Ring
Gold Ring
Quality: 20
Implicits: 1
+12% to Item Rarity
+65 to maximum Life
+45% to Cold Resistance
+25 to Strength
    </Item>
    <Item id="10">
Rarity: RARE
Rage Belt
Leather Belt
Quality: 20
Implicits: 1
+34 to maximum Life
+100 to maximum Life
+45% to Lightning Resistance
+25 to Strength
    </Item>
    <Item id="11">
Rarity: MAGIC
Basalt Flask
Quality: 20
Implicits: 0
20% more Armour
    </Item>
    <Item id="12">
Rarity: MAGIC
Stibnite Flask
Quality: 20
Implicits: 0
20% more Evasion Rating
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Weapon 2" itemId="2" />
      <Slot name="Helmet" itemId="3" />
      <Slot name="Body Armour" itemId="4" />
      <Slot name="Gloves" itemId="5" />
      <Slot name="Boots" itemId="6" />
      <Slot name="Amulet" itemId="7" />
      <Slot name="Ring 1" itemId="8" />
      <Slot name="Ring 2" itemId="9" />
      <Slot name="Belt" itemId="10" />
      <Slot name="Flask 1" itemId="11" active="true" />
      <Slot name="Flask 2" itemId="12" active="true" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
      <Input name="multiplierRage" number="30" />
    </ConfigSet>
  </Config>
  <Notes>Berserker 30 Rage Heavy Strike preset — Aspect of Carnage + Crave the Slaughter, Vaal Axe.</Notes>
</PathOfBuilding>`,
  'poe1-trickster-ice-spear': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Shadow" ascendClassName="Trickster" ascendancyName="Trickster" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Trickster Escape Artist Ice Spear" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683,38129,11334,15549,20546,3656,33783,4502,20852,36585,42649,21301,37671,27659,8948,27929,32024,60554,11420,4184,44955,63639,64501,46136,58649,45272,8640,45838,4011,9355,49978,39861,24496,51786,20812,6534,61320,63799,55247,12189,5875,38176,11551,19635,44723,16790,53493,5823,9877,18865,48778,51923,46092,18033,33545,45456,11688,56153,14157,31371,35894,265,58244,27962,24050,42744,46896,62791,1822,49515,32710,6785,57746,31703,27415,127,51517,32210,11659,40637,55643,38900" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Ice Spear" slot="Body Armour">
        <Gem gemId="poe1_icespear" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_elemental_focus" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_supportcoldpenetration" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_supportaddedcolddamage" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_faster_casting" level="20" quality="20" enabled="true" />
        <Gem gemId="poe1_sup_inspiration" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Auras" slot="Helmet">
        <Gem gemId="poe1_hatred" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Frost Whisper
Prophecy Wand
Quality: 20
Implicits: 1
38% increased Spell Damage
70% increased Spell Damage
+1 to Level of all Cold Spell Skill Gems
20% increased Cast Speed
+40 to maximum Mana
    </Item>
    <Item id="2">
Rarity: RARE
Frost Ward
Titanium Spirit Shield
Quality: 20
Implicits: 0
60% increased Spell Damage
+85 to maximum Energy Shield
+35% to Cold Resistance
+30% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Escape Crown
Hubris Circlet
Quality: 20
Implicits: 0
+140 to maximum Energy Shield
+70 to maximum Life
+42% to Cold Resistance
    </Item>
    <Item id="4">
Rarity: RARE
Escape Shroud
Assassin&apos;s Garb
Quality: 20
Implicits: 1
3% increased Movement Speed
+2000 to Evasion Rating
+120 to maximum Life
+45% to Lightning Resistance
+40% to Fire Resistance
    </Item>
    <Item id="5">
Rarity: RARE
Escape Grip
Fingerless Silk Gloves
Quality: 20
Implicits: 0
+70 to maximum Energy Shield
+60 to maximum Life
+38% to Fire Resistance
    </Item>
    <Item id="6">
Rarity: RARE
Escape Stride
Sorcerer Boots
Quality: 20
Implicits: 0
+90 to maximum Energy Shield
+75 to maximum Life
30% increased Movement Speed
    </Item>
    <Item id="7">
Rarity: RARE
Frost Pendant
Onyx Amulet
Quality: 20
Implicits: 1
+13 to all Attributes
+45 to maximum Life
+1 to Level of all Cold Spell Skill Gems
+30% to Critical Strike Multiplier
    </Item>
    <Item id="8">
Rarity: RARE
Frost Ring
Gold Ring
Quality: 20
Implicits: 1
+14% to Item Rarity
+70 to maximum Life
+44% to Cold Resistance
+35 to maximum Energy Shield
    </Item>
    <Item id="9">
Rarity: RARE
Shade Ring
Gold Ring
Quality: 20
Implicits: 1
+14% to Item Rarity
+65 to maximum Life
+45% to Lightning Resistance
+35 to maximum Energy Shield
    </Item>
    <Item id="10">
Rarity: RARE
Escape Belt
Leather Belt
Quality: 20
Implicits: 1
+32 to maximum Life
+95 to maximum Life
+45% to Cold Resistance
+25% to Chaos Resistance
    </Item>
    <Item id="11">
Rarity: MAGIC
Aquamarine Flask
Quality: 20
Implicits: 0
+30% to Cold Resistance
    </Item>
    <Item id="12">
Rarity: MAGIC
Basalt Flask
Quality: 20
Implicits: 0
20% more Armour
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Weapon 2" itemId="2" />
      <Slot name="Helmet" itemId="3" />
      <Slot name="Body Armour" itemId="4" />
      <Slot name="Gloves" itemId="5" />
      <Slot name="Boots" itemId="6" />
      <Slot name="Amulet" itemId="7" />
      <Slot name="Ring 1" itemId="8" />
      <Slot name="Ring 2" itemId="9" />
      <Slot name="Belt" itemId="10" />
      <Slot name="Flask 1" itemId="11" active="true" />
      <Slot name="Flask 2" itemId="12" active="true" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
      <Input name="enemyChilled" boolean="true" />
    </ConfigSet>
  </Config>
  <Notes>Trickster Escape Artist Ice Spear preset — high Evasion body + high ES helmet hybrid defence.</Notes>
</PathOfBuilding>`,
  'poe2-duelist-master-at-arms': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Master at Arms" ascendancyName="Master at Arms" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Master at Arms Cyclone" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="3" ascendClassId="1" classInternalId="3" ascendancyInternalId="Duelist1" nodes="50986,56910,34061,52442,97,59915,44836,38779,44605,59881,42500,7741,38888,9941,28556,50609,14926,43383,43201,29328,7721,54232,16168,25374,45969,28510,61438,42350,59779,48006,55478,53853,36170,49280,28693,41512,43575,17686,58109,49657,54417,35743,14394,59281,62237,1221,11826,17726,33053,10909,16489,35855,37190,26520,7628,28370,10247,56616,13562,23650,17340,62051,21755,48635,63526,58939,30990,26319,14340,62386,50042,34463,2349,635,42459" weaponSet1Nodes="" weaponSet2Nodes="" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Cyclone" slot="Weapon 1" weaponSets="1,2">
        <Gem gemId="poe2_cyclone" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_rapidattackssupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_closecombatsupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_brutalitysupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_executesupport" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spirit Buffs" weaponSets="1,2">
        <Gem gemId="poe2_heraldofash" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_winddancer" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Daresso&apos;s Edge
Ancestral Sword
Quality: 20
Implicits: 0
165% increased Physical Damage
Adds 38 to 72 Physical Damage
22% increased Attack Speed
+35% to Global Critical Strike Multiplier
    </Item>
    <Item id="2">
Rarity: RARE
Arena Helm
Noble Circlet
Quality: 20
Implicits: 0
+110 to maximum Life
+42% to Fire Resistance
+38% to Cold Resistance
+280 to Armour
    </Item>
    <Item id="3">
Rarity: RARE
Gladiator Mail
Feathered Raiment
Quality: 20
Implicits: 0
+150 to maximum Life
+45% to Lightning Resistance
+42% to Fire Resistance
+650 to Armour
    </Item>
    <Item id="4">
Rarity: RARE
Duelist Grips
Adorned Gloves
Quality: 20
Implicits: 0
+85 to maximum Life
18% increased Attack Speed
+38% to Cold Resistance
Adds 12 to 24 Physical Damage to Attacks
    </Item>
    <Item id="5">
Rarity: RARE
Arena Greaves
Bladed Shoes
Quality: 20
Implicits: 0
+90 to maximum Life
30% increased Movement Speed
+40% to Lightning Resistance
    </Item>
    <Item id="6">
Rarity: RARE
Blade Talisman
Amber Amulet
Quality: 20
Implicits: 0
+70 to maximum Life
+2 to Level of all Melee Skills
+35 to Spirit
+30 to Strength
    </Item>
    <Item id="7">
Rarity: RARE
Crimson Band
Amethyst Ring
Quality: 20
Implicits: 0
+75 to maximum Life
Adds 10 to 20 Physical Damage to Attacks
+40% to Fire Resistance
+25% to Chaos Resistance
    </Item>
    <Item id="8">
Rarity: RARE
Steel Loop
Emerald Ring
Quality: 20
Implicits: 0
+70 to maximum Life
+42% to Cold Resistance
+35% to Lightning Resistance
+30 to Dexterity
    </Item>
    <Item id="9">
Rarity: RARE
Warlord Sash
Heavy Belt
Quality: 20
Implicits: 0
+110 to maximum Life
+40% to Fire Resistance
+35 to Strength
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Helmet" itemId="2" />
      <Slot name="Body Armour" itemId="3" />
      <Slot name="Gloves" itemId="4" />
      <Slot name="Boots" itemId="5" />
      <Slot name="Amulet" itemId="6" />
      <Slot name="Ring 1" itemId="7" />
      <Slot name="Ring 2" itemId="8" />
      <Slot name="Belt" itemId="9" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
    </ConfigSet>
  </Config>
  <Notes>PoE 2 1.0 Duelist / Master at Arms Cyclone preset — Ancestral Sword, Manifold Master + Deadly Current.</Notes>
</PathOfBuilding2>`,
  'poe2-shadow-assassin-dagger': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Shadow" ascendClassName="Assassin" ascendancyName="Assassin" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Assassin Shadow Assault" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="4" ascendClassId="1" classInternalId="4" ascendancyInternalId="Shadow1" nodes="44683,34168,4157,49220,53960,17248,55342,10364,62984,21336,63064,65437,48198,29361,17366,18970,52980,2254,60685,42736,4203,30555,53941,62841,56045,61196,8975,17548,630,13419,28992,16460,24825,29479,34136,13411,55276,44343,27176,64643,56360,58329,9642,14666,17973,4748,32664,32681,27671,5188,36931,64056,27910,38676,20916,53698,46782,21746,43691,24647,5702,56493,51522,43877,32701,50469,5162,1053,43404,12799,49159" weaponSet1Nodes="" weaponSet2Nodes="" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Shadow Assault" slot="Weapon 1" weaponSets="1,2">
        <Gem gemId="poe2_shadowassault" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_rapidattackssupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_sup_supercritical" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_ambushsupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_closecombatsupport" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spirit Buffs" weaponSets="1,2">
        <Gem gemId="poe2_ghostdance" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_winddancer" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Nightfang Dirk
Arcane Dirk
Quality: 20
Implicits: 0
155% increased Physical Damage
Adds 24 to 48 Physical Damage
20% increased Attack Speed
+35% to Global Critical Strike Multiplier
    </Item>
    <Item id="2">
Rarity: RARE
Phantom Hood
Druidic Circlet
Quality: 20
Implicits: 0
+110 to maximum Energy Shield
+85 to maximum Life
+42% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Nightveil Jacket
Sacramental Robe
Quality: 20
Implicits: 0
+210 to maximum Energy Shield
+110 to maximum Life
+45% to Cold Resistance
+42% to Fire Resistance
    </Item>
    <Item id="4">
Rarity: RARE
Shade Gloves
Grim Gloves
Quality: 20
Implicits: 0
+85 to maximum Energy Shield
+75 to maximum Life
18% increased Attack Speed
+35% to Fire Resistance
    </Item>
    <Item id="5">
Rarity: RARE
Silent Boots
Quickslip Shoes
Quality: 20
Implicits: 0
+85 to maximum Energy Shield
+80 to maximum Life
30% increased Movement Speed
+38% to Cold Resistance
    </Item>
    <Item id="6">
Rarity: RARE
Shadow Pendant
Amber Amulet
Quality: 20
Implicits: 0
+65 to maximum Life
+35% to Global Critical Strike Multiplier
+30 to Spirit
+30 to Dexterity
    </Item>
    <Item id="7">
Rarity: RARE
Dusk Band
Amethyst Ring
Quality: 20
Implicits: 0
+70 to maximum Life
+42% to Lightning Resistance
+25% to Chaos Resistance
Adds 10 to 20 Physical Damage to Attacks
    </Item>
    <Item id="8">
Rarity: RARE
Eclipse Ring
Emerald Ring
Quality: 20
Implicits: 0
+70 to maximum Life
+42% to Cold Resistance
+35% to Fire Resistance
+30 to Dexterity
    </Item>
    <Item id="9">
Rarity: RARE
Assassin Sash
Fine Belt
Quality: 20
Implicits: 0
+100 to maximum Life
+42% to Lightning Resistance
+25% to Chaos Resistance
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Helmet" itemId="2" />
      <Slot name="Body Armour" itemId="3" />
      <Slot name="Gloves" itemId="4" />
      <Slot name="Boots" itemId="5" />
      <Slot name="Amulet" itemId="6" />
      <Slot name="Ring 1" itemId="7" />
      <Slot name="Ring 2" itemId="8" />
      <Slot name="Belt" itemId="9" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
    </ConfigSet>
  </Config>
  <Notes>PoE 2 1.0 Shadow / Assassin Shadow Assault preset — Arcane Dirk, Prospero's Blade + Reaper's Touch.</Notes>
</PathOfBuilding2>`,
  'poe2-stormweaver-spark': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="Stormweaver" ascendancyName="Stormweaver" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Stormweaver Archmage Spark" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="7" ascendClassId="1" classInternalId="7" ascendancyInternalId="Sorceress1" nodes="54447,44871,56216,9485,60685,1826,39037,57710,8616,46819,42736,4203,30555,53960,8975,61196,56045,24647,43691,21746,32701,29517,65009,60505,28050,21280,30047,18882,26786,64352,4739,18845,1755,41965,30346,34006,15408,29695,43736,2254,22419,18407,47555,53697,3041,59795,10156,28950,12777,32597,49046,8569,46034,41029,25557,55668,29240,31977,10159,3567,19240,46358,30979,44733,1433,15782,53675,59498,54814,6744,49357,32194,28002,49938,51184,29502,47307,40721,2857,49759,8867,64789" weaponSet1Nodes="" weaponSet2Nodes="" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Spark" slot="Weapon 1" weaponSets="1,2">
        <Gem gemId="poe2_spark" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_sup_considered_casting" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_arcanesurgesupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_sup_supercritical" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spirit Buffs" weaponSets="1,2">
        <Gem gemId="poe2_archmage" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Voltaic Focus
Attuned Wand
Quality: 20
Implicits: 1
Grants Skill: Level 20 Mana Drain
+4 to Level of all Lightning Spell Skills
100% increased Spell Damage
25% increased Cast Speed
+120 to maximum Mana
    </Item>
    <Item id="2">
Rarity: RARE
Storm Crown
Noble Circlet
Quality: 20
Implicits: 0
+120 to maximum Energy Shield
+80 to maximum Life
+40% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Archmage Robe
Feathered Raiment
Quality: 20
Implicits: 0
+220 to maximum Energy Shield
+100 to maximum Life
+45% to Cold Resistance
+40% to Fire Resistance
    </Item>
    <Item id="4">
Rarity: RARE
Spark Gloves
Adorned Gloves
Quality: 20
Implicits: 0
+90 to maximum Energy Shield
+60 to maximum Life
+38% to Lightning Resistance
    </Item>
    <Item id="5">
Rarity: RARE
Spark Shoes
Bladed Shoes
Quality: 20
Implicits: 0
+90 to maximum Energy Shield
+70 to maximum Life
30% increased Movement Speed
    </Item>
    <Item id="6">
Rarity: RARE
Mana Amulet
Amber Amulet
Quality: 20
Implicits: 0
+60 to maximum Mana
+45 to maximum Life
+30% to Lightning Resistance
+20 to Spirit
    </Item>
    <Item id="7">
Rarity: RARE
Spark Ring
Amethyst Ring
Quality: 20
Implicits: 0
+70 to maximum Life
+42% to Lightning Resistance
+40 to maximum Mana
    </Item>
    <Item id="8">
Rarity: RARE
Storm Ring
Emerald Ring
Quality: 20
Implicits: 0
+65 to maximum Life
+45% to Cold Resistance
+35 to maximum Mana
    </Item>
    <Item id="9">
Rarity: RARE
Mana Belt
Fine Belt
Quality: 20
Implicits: 0
+100 to maximum Life
+45% to Fire Resistance
+50 to maximum Mana
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Helmet" itemId="2" />
      <Slot name="Body Armour" itemId="3" />
      <Slot name="Gloves" itemId="4" />
      <Slot name="Boots" itemId="5" />
      <Slot name="Amulet" itemId="6" />
      <Slot name="Ring 1" itemId="7" />
      <Slot name="Ring 2" itemId="8" />
      <Slot name="Belt" itemId="9" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
      <Input name="enemyShocked" boolean="true" />
      <Input name="shockValue" number="30" />
    </ConfigSet>
  </Config>
  <Notes>PoE 2 1.0 Stormweaver Archmage Spark preset — +4 Lightning Wand, Strike Twice + Constant Gale.</Notes>
</PathOfBuilding2>`,
  'poe2-ranger-lightning-arrow': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="Deadeye" ascendancyName="Deadeye" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Ranger Lightning Arrow" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="2" ascendClassId="1" classInternalId="2" ascendancyInternalId="Ranger1" nodes="50459,56651,35234,6789,4313,35660,18548,28992,13828,49691,31409,50437,1140,15507,48401,35987,38143,43746,16460,24825,29479,34136,13411,48198,29361,17366,10909,16489,48568,26786,42250,16484,5702,24647,56045,61196,12925,36479,64352,44345,48833,15975,62984,21336,49220,33866,7576,13783,22795,43923,50328,61106,61312,29582,29843,19470,55397,59653,6772,60738,50469,44239,55227,24239,55276,26931,39964,65437,40068,18970,46990,30,3987,5817,39723" weaponSet1Nodes="" weaponSet2Nodes="" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Lightning Arrow" slot="Weapon 1" weaponSets="1,2">
        <Gem gemId="poe2_lightning_arrow" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_elementalfocussupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_rapidattackssupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_starbornonslaught" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Herald" weaponSets="1,2">
        <Gem gemId="poe2_herald_of_thunder" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Stormstring
Dualstring Bow
Quality: 20
Implicits: 1
+50% Surpassing chance to fire an additional Arrow
+3 to Level of all Lightning Skills
150% increased Physical Damage
Adds 45 to 90 Lightning Damage
20% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Ranger Hood
Desert Circlet
Quality: 20
Implicits: 0
+100 to maximum Life
+45% to Lightning Resistance
40% increased Evasion Rating
    </Item>
    <Item id="3">
Rarity: RARE
Ranger Coat
Vile Robe
Quality: 20
Implicits: 0
+180 to maximum Energy Shield
+110 to maximum Life
+45% to Cold Resistance
+40% to Fire Resistance
    </Item>
    <Item id="4">
Rarity: RARE
Swift Gloves
Baroque Gloves
Quality: 20
Implicits: 0
+80 to maximum Life
+40% to Lightning Resistance
16% increased Attack Speed
    </Item>
    <Item id="5">
Rarity: RARE
Swift Boots
Charmed Shoes
Quality: 20
Implicits: 0
+85 to maximum Life
+38% to Cold Resistance
30% increased Movement Speed
    </Item>
    <Item id="6">
Rarity: RARE
Arrow Amulet
Amber Amulet
Quality: 20
Implicits: 0
+50 to maximum Life
+35% to Global Critical Strike Multiplier
+30 to Dexterity
    </Item>
    <Item id="7">
Rarity: RARE
Arrow Ring
Emerald Ring
Quality: 20
Implicits: 0
+70 to maximum Life
+42% to Lightning Resistance
+30 to Dexterity
    </Item>
    <Item id="8">
Rarity: RARE
Gale Ring
Amethyst Ring
Quality: 20
Implicits: 0
+65 to maximum Life
+45% to Cold Resistance
+25% to Chaos Resistance
    </Item>
    <Item id="9">
Rarity: RARE
Fletch Belt
Heavy Belt
Quality: 20
Implicits: 0
+100 to maximum Life
+45% to Fire Resistance
+30 to Strength
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Helmet" itemId="2" />
      <Slot name="Body Armour" itemId="3" />
      <Slot name="Gloves" itemId="4" />
      <Slot name="Boots" itemId="5" />
      <Slot name="Amulet" itemId="6" />
      <Slot name="Ring 1" itemId="7" />
      <Slot name="Ring 2" itemId="8" />
      <Slot name="Belt" itemId="9" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
      <Input name="buffOnslaught" boolean="true" />
    </ConfigSet>
  </Config>
  <Notes>PoE 2 1.0 Ranger / Deadeye Lightning Arrow preset — +3 Bow, Gathering Winds + Mirage Deadeye.</Notes>
</PathOfBuilding2>`,
  'poe2-monk-tempest-flurry': `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="Invoker" ascendancyName="Invoker" mainSocketGroup="1" activeWeaponSet="1" bandit="None" buildName="Invoker Tempest Flurry" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="10" ascendClassId="2" classInternalId="10" ascendancyInternalId="Monk2" nodes="44683,10364,55342,17248,53960,49220,52980,44343,55276,13411,34136,29479,50469,32701,26598,54176,55463,27875,30555,4203,49046,8569,47177,11672,40783,15358,10320,14548,3443,55180,42736,60685,1826,39037,57710,4456,34058,59376,46358,30979,44733,10742,8357,18970,17366,29361,48198,15975,59541,2254,13769,59636,3242,51184,22314,22821,56935,60230,10192,3823,42857,7576,33866,8975,4157,14725,44223,21336,36778,58182,5702,24239,24825,44239,9994,7621,17268,8143,23415" weaponSet1Nodes="" weaponSet2Nodes="" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Main Tempest Flurry" slot="Weapon 1" weaponSets="1,2">
        <Gem gemId="poe2_tempestflurry" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_rapidattackssupport" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_sup_supercritical" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_starbornonslaught" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spirit Buffs" weaponSets="1,2">
        <Gem gemId="poe2_grim_feast" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Stormstaff
Crackling Quarterstaff
Quality: 20
Implicits: 0
Adds 60 to 120 Lightning Damage
180% increased Physical Damage
25% increased Attack Speed
+35% to Global Critical Strike Multiplier
    </Item>
    <Item id="2">
Rarity: RARE
Monk Hood
Druidic Circlet
Quality: 20
Implicits: 0
+100 to maximum Energy Shield
+85 to maximum Life
+42% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Monk Robe
Sacramental Robe
Quality: 20
Implicits: 0
+200 to maximum Energy Shield
+110 to maximum Life
+45% to Cold Resistance
+40% to Fire Resistance
    </Item>
    <Item id="4">
Rarity: RARE
Monk Gloves
Grim Gloves
Quality: 20
Implicits: 0
+90 to maximum Energy Shield
+70 to maximum Life
18% increased Attack Speed
    </Item>
    <Item id="5">
Rarity: RARE
Monk Boots
Quickslip Shoes
Quality: 20
Implicits: 0
+90 to maximum Energy Shield
+80 to maximum Life
30% increased Movement Speed
    </Item>
    <Item id="6">
Rarity: RARE
Monk Amulet
Amber Amulet
Quality: 20
Implicits: 0
+55 to maximum Life
+35% to Global Critical Strike Multiplier
+30 to Dexterity
    </Item>
    <Item id="7">
Rarity: RARE
Monk Ring
Amethyst Ring
Quality: 20
Implicits: 0
+70 to maximum Life
+42% to Lightning Resistance
+30 to maximum Energy Shield
    </Item>
    <Item id="8">
Rarity: RARE
Storm Ring
Emerald Ring
Quality: 20
Implicits: 0
+65 to maximum Life
+45% to Cold Resistance
+30 to maximum Energy Shield
    </Item>
    <Item id="9">
Rarity: RARE
Monk Belt
Fine Belt
Quality: 20
Implicits: 0
+100 to maximum Life
+45% to Fire Resistance
+25% to Chaos Resistance
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1" />
      <Slot name="Helmet" itemId="2" />
      <Slot name="Body Armour" itemId="3" />
      <Slot name="Gloves" itemId="4" />
      <Slot name="Boots" itemId="5" />
      <Slot name="Amulet" itemId="6" />
      <Slot name="Ring 1" itemId="7" />
      <Slot name="Ring 2" itemId="8" />
      <Slot name="Belt" itemId="9" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84" />
      <Input name="enemyIsBoss" string="Guardian" />
      <Input name="buffOnslaught" boolean="true" />
    </ConfigSet>
  </Config>
  <Notes>PoE 2 1.0 Monk / Invoker Tempest Flurry preset — Crackling Quarterstaff, I am the Thunder + Lead me through Grace.</Notes>
</PathOfBuilding2>`,
};

export const CURATED_PRESETS: CuratedPresetMeta[] = [
  {
    id: 'poe2-duelist-master-at-arms',
    game: 'poe2',
    versionLabel: 'PoE 2 · 1.0',
    titleZh: '武器大师 · 旋风斩巨剑',
    titleZhTw: '武器大師 · 旋風斬巨劍',
    titleEn: 'Master at Arms Cyclone',
    roleZh: '决斗者 / 武器大师 · Lv.90',
    roleZhTw: '決鬥者 / 武器大師 · Lv.90',
    roleEn: 'Duelist / Master at Arms · Lv.90',
    tagsZh: ['1.0 新职业', '旋风斩', '先祖之剑', '多面大师'],
    tagsZhTw: ['1.0 新職業', '旋風斬', '先祖之劍', '百藝大師'],
    tagsEn: ['1.0 New Class', 'Cyclone', 'Ancestral Sword', 'Manifold Master'],
  },
  {
    id: 'poe2-shadow-assassin-dagger',
    game: 'poe2',
    versionLabel: 'PoE 2 · 1.0',
    titleZh: '刺客 · 暗影突袭暴击匕首',
    titleZhTw: '刺客 · 潛影突襲暴擊匕首',
    titleEn: 'Assassin Shadow Assault',
    roleZh: '暗影 / 刺客 · Lv.90',
    roleZhTw: '暗影 / 刺客 · Lv.90',
    roleEn: 'Shadow / Assassin · Lv.90',
    tagsZh: ['1.0 新职业', '暗影突袭', '秘术短匕', '死神之触'],
    tagsZhTw: ['1.0 新職業', '潛影突襲', '秘術短匕', '死神之觸'],
    tagsEn: ['1.0 New Class', 'Shadow Assault', 'Arcane Dirk', "Reaper's Touch"],
  },
  {
    id: 'poe2-stormweaver-spark',
    game: 'poe2',
    versionLabel: 'PoE 2 · 1.0',
    titleZh: '风暴编织者 · 大法师电球',
    titleZhTw: '風暴編織者 · 大法師電球',
    titleEn: 'Stormweaver Archmage Spark',
    roleZh: '魔巫 / 风暴编织者 · Lv.90',
    roleZhTw: '魔巫 / 風暴編織者 · Lv.90',
    roleEn: 'Sorceress / Stormweaver · Lv.90',
    tagsZh: ['电球', '大法师', '+4 闪电法杖', '惊霆复至'],
    tagsZhTw: ['電球', '大法師', '+4 閃電法杖', '驚霆復至'],
    tagsEn: ['Spark', 'Archmage', '+4 Lightning Wand', 'Strike Twice'],
  },
  {
    id: 'poe2-ranger-lightning-arrow',
    game: 'poe2',
    versionLabel: 'PoE 2 · 1.0',
    titleZh: '游侠 · 闪电箭矢 +3 弓',
    titleZhTw: '遊俠 · 閃電箭矢 +3 弓',
    titleEn: 'Ranger Lightning Arrow',
    roleZh: '游侠 / 锐眼 · Lv.90',
    roleZhTw: '遊俠 / 銳眼 · Lv.90',
    roleEn: 'Ranger / Deadeye · Lv.90',
    tagsZh: ['闪电箭矢', '+3 弓', '快速攻击 I', '聚风'],
    tagsZhTw: ['閃電箭矢', '+3 弓', '疾速攻擊 I', '聚風'],
    tagsEn: ['Lightning Arrow', '+3 Bow', 'Rapid Attacks I', 'Gathering Winds'],
  },
  {
    id: 'poe2-monk-tempest-flurry',
    game: 'poe2',
    versionLabel: 'PoE 2 · 1.0',
    titleZh: '行者 · 风暴乱舞霹雳节杖',
    titleZhTw: '武僧 · 暴風亂舞霹靂節杖',
    titleEn: 'Invoker Tempest Flurry',
    roleZh: '行者 / 祈求者 · Lv.90',
    roleZhTw: '武僧 / 祈求者 · Lv.90',
    roleEn: 'Monk / Invoker · Lv.90',
    tagsZh: ['风暴乱舞', '霹雳节杖', '我即雷霆', '精魂保留'],
    tagsZhTw: ['暴風亂舞', '霹靂節杖', '我即雷霆', '精魂保留'],
    tagsEn: ['Tempest Flurry', 'Crackling Quarterstaff', 'I am the Thunder', 'Spirit reserve'],
  },
  {
    id: 'poe1-elementalist-arc',
    game: 'poe1',
    versionLabel: 'PoE 1 · 3.30',
    titleZh: '元素使 · 电弧开荒',
    titleZhTw: '元素使 · 電弧開荒',
    titleEn: 'Elementalist Arc',
    roleZh: '女巫 / 元素使 · Lv.92',
    roleZhTw: '女巫 / 元素使 · Lv.92',
    roleEn: 'Witch / Elementalist · Lv.92',
    tagsZh: ['6L 电弧', '雷霆 + 纪律', '元素使升华', '开荒友好'],
    tagsZhTw: ['6L 電弧', '雷霆 + 紀律', '元素使昇華', '開荒友善'],
    tagsEn: ['6L Arc', 'Wrath + Discipline', 'Elementalist', 'League starter'],
  },
  {
    id: 'poe1-berserker-heavy-strike',
    game: 'poe1',
    versionLabel: 'PoE 1 · 3.30',
    titleZh: '暴徒 · 30 怒火重击',
    titleZhTw: '暴徒 · 30 怒火重擊',
    titleEn: 'Berserker Rage Heavy Strike',
    roleZh: '野蛮人 / 暴徒 · Lv.90',
    roleZhTw: '野蠻人 / 暴徒 · Lv.90',
    roleEn: 'Marauder / Berserker · Lv.90',
    tagsZh: ['30 怒火', '瓦尔巨斧', '血肉盛宴', '狂怒屠杀'],
    tagsZhTw: ['30 怒火', '瓦爾巨斧', '血肉盛宴', '狂怒屠殺'],
    tagsEn: ['30 Rage', 'Vaal Axe', 'Aspect of Carnage', 'Crave the Slaughter'],
  },
  {
    id: 'poe1-trickster-ice-spear',
    game: 'poe1',
    versionLabel: 'PoE 1 · 3.30',
    titleZh: '欺诈师 · 逃脱大师冰矛',
    titleZhTw: '詐欺師 · 逃脫大師冰矛',
    titleEn: 'Trickster Escape Artist Ice Spear',
    roleZh: '暗影刺客 / 欺诈师 · Lv.90',
    roleZhTw: '暗影刺客 / 詐欺師 · Lv.90',
    roleEn: 'Shadow / Trickster · Lv.90',
    tagsZh: ['逃脱大师', '高闪避胸甲', '高护盾头盔', '冰矛'],
    tagsZhTw: ['逃脫大師', '高閃避胸甲', '高護盾頭盔', '冰矛'],
    tagsEn: ['Escape Artist', 'High Evasion Body', 'High ES Helmet', 'Ice Spear'],
  },
];
