import type { OracleBenchmarkCase } from '../benchmarks.js';

export const v1ParityBenchmarks: OracleBenchmarkCase[] = [
  {
    id: 'poe2_v1_heavy_armour_base_str_reqs',
    title: 'PoE 2 1.0 — Heavy Armour derives Str requirements from base items when raw headers omit them',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Heavy Armour Base Str Reqs"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Imperial Greathelm
Implicits: 0
    </Item>
    <Item id="2">
Rarity: NORMAL
Grand Manchettes
Implicits: 0
    </Item>
    <Item id="3">
Rarity: NORMAL
Tasalian Greaves
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
      <Slot name="Boots" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Gain Armour equal to 150% of total Strength Requirements of Equipped Boots, Gloves and Helmet"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_savage_fury_passive_spirit_only',
    title: 'PoE 2 1.0 — Savage Fury passive Spirit reservation (enableGlobal2 unset) does not apply frenzy MORE/Onslaught',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Savage Fury Passive"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="11" classInternalId="11" ascendClassId="0" nodes="61525"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Shred">
        <Gem skillId="WolfShredPlayer" nameSpec="Shred" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" set1="true" set2="true" label="Savage Fury">
        <Gem gemId="Metadata/Items/Gems/SkillGemSavageFury" skillId="SavageFuryPlayer" nameSpec="Savage Fury" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Changeling Talisman
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Your Hits can't be Evaded"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_into_the_breach_unconfigured_zero',
    title: 'PoE 2 1.0 — Into the Breach defaults to 0 purple flames when unconfigured',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="Acolyte of Chayula" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Into the Breach Default"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="10" classInternalId="10" ascendClassId="2" nodes="44683"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Toxic Growth">
        <Gem gemId="Metadata/Items/Gems/SkillGemToxicGrowth" skillId="ToxicGrowthPlayer" nameSpec="Toxic Growth" level="15" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" set1="true" set2="true" label="Into the Breach">
        <Gem gemId="Metadata/Items/Gems/SkillGemIntoTheBreach" skillId="IntoTheBreachPlayer" nameSpec="Into the Breach" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Zealot Bow
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Your Hits can't be Evaded"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_cluster_trap_weapon_speed_scrap_collector',
    title: 'PoE 2 1.0 — Cluster Trap uses Trap weapon attack speed and Scrap Collector reserves 30 Spirit',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Cluster Trap Speed &amp; Scrap Collector"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" classInternalId="4" ascendClassId="0" nodes="61525"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Cluster Trap">
        <Gem gemId="Metadata/Items/Gems/SkillGemClusterTrap" skillId="ClusterTrapPlayer" nameSpec="Cluster Trap" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" set1="true" set2="true" label="Scrap Collector">
        <Gem gemId="Metadata/Items/Gems/SkillGemScrapCollector" skillId="ScrapCollectorPlayer" nameSpec="Scrap Collector" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Amphora Trap
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Your Hits can't be Evaded
52% increased Attack Speed"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_blood_price_presence_life_reservation',
    title: 'PoE 2 1.0 — Blood Price 10% Enemy Life Reservation in Presence scales CombinedDPS',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Blood Price Reservation"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Blood Price
Fierce Greathelm
Implicits: 0
Enemies in your Presence have at least 10% of Life Reserved
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Never deal Critical Hits"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_melee_hit_recently_unconfigured',
    title: 'PoE 2 1.0 — HitWithMeleeAttackRecently stays off when unconfigured in PoE 2',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Melee Hit Recently Off"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Rolling Slam">
        <Gem gemId="Metadata/Items/Gems/SkillGemRollingSlam" skillId="RollingSlamPlayer" nameSpec="Rolling Slam" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Spiked Club
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+1000 to Armour
25% increased Armour if you have Hit an Enemy with a Melee Attack Recently"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_melee_hit_recently_enabled',
    title: 'PoE 2 1.0 — HitWithMeleeAttackRecently activates when explicitly configured',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Melee Hit Recently On"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Rolling Slam">
        <Gem gemId="Metadata/Items/Gems/SkillGemRollingSlam" skillId="RollingSlamPlayer" nameSpec="Rolling Slam" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Spiked Club
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionHitMeleeRecently" boolean="true"/>
      <Input name="customMods" string="+1000 to Armour
25% increased Armour if you have Hit an Enemy with a Melee Attack Recently"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_ancestral_crescendo_normal_strike_no_rakiata',
    title: "PoE 2 1.0 — Ancestral Crescendo does not empower Rakiata's Flow on Ice Strike Normal Strikes",
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Ancestral Crescendo Normal Strike"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Ice Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceStrike" skillId="IceStrikePlayer" nameSpec="Ice Strike" level="20" quality="0" enabled="true" skillPart="1"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCrescendoThree" skillId="SupportCrescendoPlayerThree" nameSpec="Ancestral Crescendo" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemRakiatasFlow" skillId="SupportRakiatasFlowPlayer" nameSpec="Rakiata&apos;s Flow" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Lunar Quarterstaff
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyColdResist" number="50"/>
      <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_ancestral_crescendo_final_strike_rakiata',
    title: "PoE 2 1.0 — Ancestral Crescendo empowers Rakiata's Flow on Ice Strike Final Strike (Part 2)",
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Ancestral Crescendo Final Strike"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Ice Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceStrike" skillId="IceStrikePlayer" nameSpec="Ice Strike" level="20" quality="0" enabled="true" skillPart="2">
          <StatSetIndex grantedEffect="IceStrikePlayer" index="2"/>
          <StatSetCalcsIndex grantedEffect="IceStrikePlayer" index="2"/>
        </Gem>
        <Gem gemId="Metadata/Items/Gems/SupportGemCrescendoThree" skillId="SupportCrescendoPlayerThree" nameSpec="Ancestral Crescendo" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemRakiatasFlow" skillId="SupportRakiatasFlowPlayer" nameSpec="Rakiata&apos;s Flow" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Lunar Quarterstaff
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyColdResist" number="50"/>
      <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_cast_on_elemental_ailment_boss_poise',
    title: 'PoE 2 1.0 — Cast on Elemental Ailment uses EnemyAilmentThreshold and Boss PoiseThreshold freeze rate',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Cast on Elemental Ailment Boss Poise"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Cast on Elemental Ailment">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemCastOnElementalAilment" skillId="MetaCastOnElementalAilmentPlayer" nameSpec="Cast on Elemental Ailment" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" set1="true" set2="true" label="Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNovaPlayer" nameSpec="Ice Nova" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="85"/>
      <Input name="enemyIsBoss" string="Boss"/>
      <Input name="customMods" string="Never deal Critical Hits
100% increased Spell Damage"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
];
