import type { OracleBenchmarkCase } from './benchmarks.js';

/**
 * Layer-2 upstream PathOfBuilding (PoE 1 3.30 @ 5606cc6 & PoE 2 0.5 @ 601768b) LuaJIT
 * golden regression benchmarks covering v0.3.2 calculation accuracy fixes.
 */
export const V032_ORACLE_BENCHMARKS: OracleBenchmarkCase[] = [
  {
    id: "poe1_w8w3_intimidating-average",
    title: "PoE 1 intimidating-average",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemGroundSlam" skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem gemId="Metadata/Items/Gems/SkillGemIntimidatingCry" skillId="IntimidatingCry" nameSpec="Intimidating Cry" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="customMods" string="Your Hits can't be Evaded&#10;Never deal Critical Strikes&#10;" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3_intimidating-max",
    title: "PoE 1 intimidating-max",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemGroundSlam" skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem gemId="Metadata/Items/Gems/SkillGemIntimidatingCry" skillId="IntimidatingCry" nameSpec="Intimidating Cry" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="MAX" /><Input name="customMods" string="Your Hits can't be Evaded&#10;Never deal Critical Strikes&#10;" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3_intimidating-auto",
    title: "PoE 1 intimidating-auto",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemGroundSlam" skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem gemId="Metadata/Items/Gems/SkillGemIntimidatingCry" skillId="IntimidatingCry" nameSpec="Intimidating Cry" level="20" quality="0" enabled="true" /><Gem gemId="Metadata/Items/Gems/SkillGemAutoexertion" skillId="Autoexertion" nameSpec="Autoexertion" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="customMods" string="Your Hits can't be Evaded&#10;Never deal Critical Strikes&#10;" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3_seismic-overexertion-max",
    title: "PoE 1 seismic-overexertion-max",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemGroundSlam" skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem gemId="Metadata/Items/Gems/SupportGemOverexertion" skillId="SupportOverexertion" nameSpec="Overexertion" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem gemId="Metadata/Items/Gems/SkillGemSeismicCry" skillId="SeismicCry" nameSpec="Seismic Cry" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="MAX" /><Input name="customMods" string="Your Hits can't be Evaded&#10;Never deal Critical Strikes&#10;" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_bleed-baseline",
    title: "PoE 1 bleed-baseline",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_ruthless-bleed",
    title: "PoE 1 ruthless-bleed",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportRuthless" nameSpec="Ruthless" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_fist-of-war-average",
    title: "PoE 1 fist-of-war-average",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportFistofWar" nameSpec="Fist of War" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_fist-of-war-max",
    title: "PoE 1 fist-of-war-max",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportFistofWar" nameSpec="Fist of War" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="MAX" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_typed-axe-hit-only",
    title: "PoE 1 typed-axe-hit-only",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="customMods" string="100% increased Physical Damage with Axes" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_two-handed-hits-and-ailments",
    title: "PoE 1 two-handed-hits-and-ailments",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="customMods" string="Attacks with Two Handed Melee Weapons deal 100% increased Damage with Hits and Ailments" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_bleeding-faster",
    title: "PoE 1 bleeding-faster",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="customMods" string="Bleeding you inflict deals Damage 20% Faster" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_bleeding-duration",
    title: "PoE 1 bleeding-duration",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="customMods" string="50% increased Bleeding Duration on Enemies" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_lifetap-unbuffed",
    title: "PoE 1 lifetap-unbuffed",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportLifetap" nameSpec="Lifetap" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_lifetap-buffed",
    title: "PoE 1 lifetap-buffed",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportLifetap" nameSpec="Lifetap" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="buffLifetap" boolean="true" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_phase-run",
    title: "PoE 1 phase-run",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem skillId="PhaseRun" nameSpec="Phase Run" level="10" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_ignore-pdr-average",
    title: "PoE 1 ignore-pdr-average",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="enemyArmour" number="100000" /><Input name="customMods" string="Hits have 50% chance to ignore Enemy Physical Damage Reduction" /><Input name="ChanceToIgnoreEnemyPhysicalDamageReductionMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_ignore-pdr-max",
    title: "PoE 1 ignore-pdr-max",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="enemyArmour" number="100000" /><Input name="customMods" string="Hits have 50% chance to ignore Enemy Physical Damage Reduction" /><Input name="ChanceToIgnoreEnemyPhysicalDamageReductionMode" string="MAX" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_ignore-pdr-min",
    title: "PoE 1 ignore-pdr-min",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="enemyArmour" number="100000" /><Input name="customMods" string="Hits have 50% chance to ignore Enemy Physical Damage Reduction" /><Input name="ChanceToIgnoreEnemyPhysicalDamageReductionMode" string="MIN" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_fist-of-war-armour-average",
    title: "PoE 1 fist-of-war-armour-average",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportFistofWar" nameSpec="Fist of War" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="AVERAGE" /><Input name="enemyArmour" number="1000" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w8w3b_fist-of-war-armour-max",
    title: "PoE 1 fist-of-war-armour-max",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /><Gem skillId="SupportFistofWar" nameSpec="Fist of War" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="warcryMode" string="MAX" /><Input name="enemyArmour" number="1000" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_trauma-default",
    title: "PoE 1 trauma-default",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="BoneshatterAltX" nameSpec="Boneshatter of Complex Trauma" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

100% increased Attack Speed
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_trauma-quality20",
    title: "PoE 1 trauma-quality20",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="BoneshatterAltX" nameSpec="Boneshatter of Complex Trauma" level="20" quality="20" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

100% increased Attack Speed
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_trauma-quality30",
    title: "PoE 1 trauma-quality30",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="BoneshatterAltX" nameSpec="Boneshatter of Complex Trauma" level="20" quality="30" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

100% increased Attack Speed
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_life-cost",
    title: "PoE 1 life-cost",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportLifetap" nameSpec="Lifetap" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="customMods" string="40% increased Damage with Skills that Cost Life" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_berserker-name",
    title: "PoE 1 berserker-name",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem skillId="Berserk" nameSpec="Berserk" level="10" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    <Slot name="Gloves" itemId="2" /></ItemSet>
  <Item id="2">
Rarity: RARE
Will of the Berserker
Iron Gauntlets
Implicits: 0
50% increased Rage Effect
Gain 1 Rage on Melee Hit
</Item></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="multiplierRage" number="8" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_cry-matching",
    title: "PoE 1 cry-matching",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem skillId="IntimidatingCry" nameSpec="Intimidating Cry" level="20" quality="0" enabled="true" /><Gem skillId="Autoexertion" nameSpec="Autoexertion" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    <Slot name="Body Armour" itemId="2" /></ItemSet>
  <Item id="2">
Rarity: RARE
Synthetic Plate
Titan Plate
Sockets: R-R
Implicits: 0
</Item></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w9w3_cry-white",
    title: "PoE 1 cry-white",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem skillId="IntimidatingCry" nameSpec="Intimidating Cry" level="20" quality="0" enabled="true" /><Gem skillId="Autoexertion" nameSpec="Autoexertion" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    <Slot name="Body Armour" itemId="2" /></ItemSet>
  <Item id="2">
Rarity: RARE
Synthetic Plate
Titan Plate
Sockets: W-W
Implicits: 0
</Item></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="warcryMode" string="AVERAGE" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_overleech",
    title: "PoE 1 overleech",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

Life Leech effects are not removed when Unreserved Life is Filled
68% increased Damage while Leeching
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_partial-life-cost",
    title: "PoE 1 partial-life-cost",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

Attack Skills Cost Life instead of 10% of Mana Cost
40% increased Damage with Skills that Cost Life
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_trauma-action-speed",
    title: "PoE 1 trauma-action-speed",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="Boneshatter" nameSpec="Boneshatter" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

100% increased Action Speed
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_infusion-off",
    title: "PoE 1 infusion-off",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true" /><Gem skillId="SupportInfusedChannelling" nameSpec="Infused Channelling" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="infusedChannellingInfusion" boolean="false" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_infusion-on",
    title: "PoE 1 infusion-on",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true" /><Gem skillId="SupportInfusedChannelling" nameSpec="Infused Channelling" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="infusedChannellingInfusion" boolean="true" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_bow-ground-base",
    title: "PoE 1 bow-ground-base",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="CausticArrow" nameSpec="Caustic Arrow" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Imperial Bow
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_bow-ground-attack",
    title: "PoE 1 bow-ground-attack",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="CausticArrow" nameSpec="Caustic Arrow" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Imperial Bow
Quality: 20
Implicits: 0
150% increased Physical Damage

12% increased Damage with Bows
Bow Attacks deal 20% increased Damage
12% increased Damage with Ailments from Attack Skills
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_bow-ground-dot",
    title: "PoE 1 bow-ground-dot",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="CausticArrow" nameSpec="Caustic Arrow" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Imperial Bow
Quality: 20
Implicits: 0
150% increased Physical Damage

12% increased Damage Over Time with Bow Skills
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_smite-buff",
    title: "PoE 1 smite-buff",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="Smite" nameSpec="Smite" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Karui Maul
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_shield-distance",
    title: "PoE 1 shield-distance",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="ShieldCharge" nameSpec="Shield Charge" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Driftwood Club
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    <Slot name="Weapon 2" itemId="2" /></ItemSet>
  <Item id="2">
Rarity: RARE
Synthetic Shield
Twig Spirit Shield
Implicits: 0
</Item></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="enemyDistance" number="15" /><Input name="customMods" string="Adds 10000 to 10000 Physical Damage to Attacks" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_conduit_q0",
    title: "PoE 1 Lightning Conduit additive shock quality",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="LightningConduit" nameSpec="Lightning Conduit" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionEnemyShocked" boolean="true" /><Input name="conditionShockEffect" number="55" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_conduit_q20",
    title: "PoE 1 Lightning Conduit additive shock quality",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="LightningConduit" nameSpec="Lightning Conduit" level="20" quality="20" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionEnemyShocked" boolean="true" /><Input name="conditionShockEffect" number="55" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w11w3_conduit_q30",
    title: "PoE 1 Lightning Conduit additive shock quality",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="LightningConduit" nameSpec="Lightning Conduit" level="20" quality="30" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionEnemyShocked" boolean="true" /><Input name="conditionShockEffect" number="55" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_bleed-multistrike",
    title: "PoE 1 bleed-multistrike",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportMultistrike" nameSpec="Multistrike" level="20" quality="0" enabled="true" /><Gem skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_bleed-count-two",
    title: "PoE 1 bleed-count-two",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage



100% chance to cause Bleeding
You can inflict Bleeding on an Enemy up to 8 times
Your Bleeding does not deal extra Damage while the Enemy is moving and cannot be Aggravated
50% less Damage with Bleeding
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="multiplierBleedsOnEnemy" number="2" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_admonisher",
    title: "PoE 1 admonisher",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

15% increased Damage for each time you've Warcried Recently
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="multiplierWarcryUsedRecently" number="5" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_rage-no-gain",
    title: "PoE 1 rage-no-gain",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage


</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="multiplierRage" number="30" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_rage-gain",
    title: "PoE 1 rage-gain",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

Gain 1 Rage on Melee Hit
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="multiplierRage" number="30" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_distiller-bismuth",
    title: "PoE 1 distiller-bismuth",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

If Bismuth Flask Charges are consumed, Penetrate 30% Elemental Resistances
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    <Slot name="Flask 1" itemId="2" active="true" /></ItemSet>
  <Item id="2">
Rarity: NORMAL
Bismuth Flask
</Item></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w12w3_distiller-no-flask",
    title: "PoE 1 distiller-no-flask",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

If Bismuth Flask Charges are consumed, Penetrate 30% Elemental Resistances
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w13w3_crit-ailments-disabled",
    title: "PoE 1 crit-ailments-disabled",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

Adds 10000 to 10000 Physical Damage

100% chance to cause Bleeding

Never deal Critical Strikes
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="ailmentMode" string="CRIT" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w13w3_crit-ailments-enabled",
    title: "PoE 1 crit-ailments-enabled",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

Adds 10000 to 10000 Physical Damage

100% chance to cause Bleeding

Hits can't be Evaded
100% increased Critical Strike Chance
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /><Input name="ailmentMode" string="CRIT" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_w13w3_ruthless-self",
    title: "PoE 1 ruthless-self",
    game: "poe1",
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone" />
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true" /><Gem skillId="SupportRuthless" nameSpec="Ruthless" level="20" quality="0" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage

Adds 10000 to 10000 Physical Damage

100% chance to cause Bleeding
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0" /></ConfigSet></Config>
  <Notes />
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_awakened_spell_echo_dd",
    title: "PoE 1 \u2014 Awakened Spell Echo Lv.5 RepeatFinalDoubleDamageChance (Arc)",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Awakened Spell Echo DD"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemSpellEchoPlus" skillId="SupportAwakenedSpellEcho" variantId="SupportAwakenedSpellEcho" nameSpec="Awakened Spell Echo" level="5" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_awakened_added_fire_phys_lvl",
    title: "PoE 1 \u2014 Awakened Added Fire Damage Lv.5 (+1 Physical Gem Level on Ethereal Knives)",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Awakened Added Fire +1 Phys"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="EK">
        <Gem gemId="Metadata/Items/Gems/SkillGemEtherealKnives" skillId="EtherealKnives" nameSpec="Ethereal Knives" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemAddedFireDamagePlus" skillId="SupportAwakenedAddedFireDamage" variantId="SupportAwakenedAddedFireDamage" nameSpec="Awakened Added Fire Damage" level="5" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_socketed_low_life_more",
    title: "PoE 1 \u2014 Helmet Socketed Gems deal 30% more Damage while on Low Life",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Socketed Low Life More"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Crown
Hubris Circlet
Quality: 0
Implicits: 0
Socketed Gems deal 30% more Damage while on Low Life
    </Item>
    <ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"><Input name="conditionLowLife" boolean="true"/></ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_plague_bearer_infecting",
    title: "PoE 1 \u2014 Plague Bearer Infecting (No Poison Multiplier) w/ Viper Strike",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Plague Bearer Infecting"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Viper Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemViperStrike" skillId="ViperStrike" nameSpec="Viper Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Boots" label="Plague Bearer">
        <Gem gemId="Metadata/Items/Gems/SkillGemCorrosiveShroud" skillId="CorrosiveShroud" nameSpec="Plague Bearer" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Claw
Imperial Claw
Quality: 0
Implicits: 0
50% increased Physical Damage
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"><Input name="plagueBearerState" string="INF"/></ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_replica_nebulis_missing_res",
    title: "PoE 1 \u2014 Replica Nebulis Missing Fire Resistance Scaling (Arc)",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Replica Nebulis"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Replica Nebulis
Void Sceptre
Quality: 0
Implicits: 1
40% increased Elemental Damage
15% increased Fire Damage per 1% Missing Fire Resistance, up to a maximum of 300%
15% increased Lightning Damage per 1% Missing Cold Resistance, up to a maximum of 300%
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe2_v032_spark_rune_cast_speed",
    title: "PoE 2 \u2014 Spark w/ Wand Rune Cast Speed (Bare Socketed Items Does Not Double)",
    game: "poe2",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Spark Rune"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Wand
Attuned Wand
Quality: 0
Sockets: S
Rune: Greater Iron Rune
Implicits: 0
40% increased Spell Damage
15% increased Cast Speed
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: "poe2_v032_exposure_presence_boss",
    title: "PoE 2 \u2014 Spark w/ Fire/Lightning Exposure Boss Scaling Once",
    game: "poe2",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Exposure Boss"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="conditionEnemyLightningExposure" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: "poe1_v032_ir_basalt_stibnite_flasks",
    title: "PoE 1 \u2014 Iron Reflexes w/ Independent Basalt & Stibnite Flask Provenance",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: IR Basalt + Stibnite"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Vest
Zodiac Leather
Quality: 0
Implicits: 0
+200 to Evasion Rating
    </Item>
    <Item id="2">
Rarity: RARE
Test Helm
Royal Burgonet
Quality: 0
Implicits: 0
+200 to Armour
    </Item>
    <Item id="3">
Rarity: MAGIC
Basalt Flask
Quality: 0
Implicits: 0
    </Item>
    <Item id="4">
Rarity: MAGIC
Stibnite Flask
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
      <Slot name="Flask 1" itemId="3" active="true"/>
      <Slot name="Flask 2" itemId="4" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"><Input name="customMods" string="Iron Reflexes"/></ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_plague_bearer_incubating",
    title: "PoE 1 \u2014 Plague Bearer Incubating (-20% less Poison) w/ Viper Strike",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Plague Bearer Incubating"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Viper Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemViperStrike" skillId="ViperStrike" nameSpec="Viper Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Boots" label="Plague Bearer">
        <Gem gemId="Metadata/Items/Gems/SkillGemCorrosiveShroud" skillId="CorrosiveShroud" nameSpec="Plague Bearer" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Claw
Imperial Claw
Quality: 0
Implicits: 0
50% increased Physical Damage
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"><Input name="plagueBearerState" string="INC"/></ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v032_shaper_of_storms_unshocked",
    title: "PoE 1 \u2014 Elementalist Shaper of Storms (enemyShocked=false does not inject DamageTaken)",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1" buildName="Oracle: Shaper of Storms Unshocked"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="3" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"><Input name="customMods" string="Hits always Shock&#10;Shocks from your Hits always increase Damage taken by at least 25%"/></ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe2_v032_persistent_support_extra_spirit",
    title: "PoE 2 \u2014 Persistent Buff Extra Spirit Supports (Time of Need + Cannibalism I + Clarity II)",
    game: "poe2",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Support Extra Spirit"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Time of Need">
        <Gem gemId="Metadata/Items/Gems/SkillGemTimeOfNeed" skillId="TimeOfNeedPlayer" nameSpec="Time of Need" variantId="TimeOfNeed" level="17" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCannibalism" skillId="SupportCannibalismPlayer" nameSpec="Cannibalism I" variantId="CannibalismSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemClarityTwo" skillId="SupportClarityPlayerTwo" nameSpec="Clarity II" variantId="ClaritySupportTwo" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: "poe1_v033_diamond_shrine_no_flasks",
    title: "PoE 1 \u2014 Diamond Shrine Buff While Affected by No Flasks (100% Crit Chance)",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Diamond Shrine No Flasks"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"><Input name="customMods" string="You have Diamond Shrine Buff while affected by no Flasks"/></ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_v033_enmity_overcap_fire_pen",
    title: "PoE 1 \u2014 Enmity's Embrace Overcapped Fire Resistance Penetration (Single Exact Application)",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Enmity Overcap Fire Pen"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Enmity's Embrace
Ruby Ring
Implicits: 1
+30% to Fire Resistance
+125% to Fire Resistance
Damage Penetrates Fire Resistance equal to your Overcapped Fire Resistance, up to a maximum of 200%
    </Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe2_v033_mace_strike_default_skill",
    title: "PoE 2 \u2014 Default Weapon Skill Mace Strike (Melee1HMacePlayer Level Scaling Without Synthetic gemId)",
    game: "poe2",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Mace Strike Default Skill"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" set1="true" set2="true" label="Mace Strike">
        <Gem skillId="Melee1HMacePlayer" nameSpec="Mace Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Crusher
Wooden Club
Quality: 0
Implicits: 0
+100 to Strength
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: "poe2_v033_omen_sceptre_local_spirit",
    title: "PoE 2 \u2014 Omen Sceptre Local Percentage Spirit Scaling (+53% Local Spirit = 153 Spirit)",
    game: "poe2",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Omen Sceptre Local Spirit"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Sceptre
Omen Sceptre
Quality: 0
Implicits: 0
53% increased Spirit
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_trinity_resonance_255_q20',
    title: 'PoE 2 — Trinity Lv20 Q20 regression',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" skillPart="1" skillPartCalcs="1" statSetIndex="1" statSetIndexCalcs="1"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemTrinity" skillId="TrinityPlayer" nameSpec="Trinity" level="20" quality="20" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="configResonanceCount" number="255"/><Input name="customMods" string="+100 to Spirit"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_elemental_conflux_lightning_q20',
    title: 'PoE 2 — Elemental Conflux Lv20 Q20 regression',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" skillPart="1" skillPartCalcs="1" statSetIndex="1" statSetIndexCalcs="1"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemElementalConflux" skillId="ElementalConfluxPlayer" nameSpec="Elemental Conflux" level="20" quality="20" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="elementalConfluxElement" number="2"/><Input name="customMods" string="+100 to Spirit"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_falling_thunder_projectile_5pc_q20',
    title: 'PoE 2 — Falling Thunder Lv20 Q20 regression',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" skillPart="2" skillPartCalcs="2" statSetIndex="2" statSetIndexCalcs="2"><Gem gemId="Metadata/Items/Gems/SkillGemFallingThunder" skillId="FallingThunderPlayer" nameSpec="Falling Thunder" level="20" quality="20" enabled="true" variantId="FallingThunder" statSetIndex="2" statSetIndexCalcs="2"><StatSetIndex grantedEffect="FallingThunderPlayer" index="2"/><StatSetCalcsIndex grantedEffect="FallingThunderPlayer" index="2"/></Gem></Skill>

  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Staff
Gothic Quarterstaff
Quality: 0
Implicits: 0
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="usePowerCharges" boolean="true"/><Input name="overridePowerCharges" number="5"/><Input name="customMods" string="+2 to Maximum Power Charges
Your hits can't be Evaded
Never deal Critical Hits"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_spirit_quality_support_efficiency',
    title: 'PoE 2 Spirit: quality, support multipliers and Spirit efficiency',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" set1="true" set2="true" ><Gem nameSpec="Ghost Dance" skillId="GhostDancePlayer" level="20" quality="20" enabled="true" /><Gem nameSpec="Dialla's Desire" skillId="SupportDiallasDesirePlayer" level="1" quality="0" enabled="true" /></Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+300 to Spirit
18% increased Spirit Reservation Efficiency"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_spirit_minion_unit_rounding_free_count',
    title: 'PoE 2 Spirit: per-minion rounding and free Skeletal Warriors',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" set1="true" set2="true" ><Gem nameSpec="Skeletal Storm Mage" skillId="SummonSkeletalStormMagesPlayer" level="20" quality="0" enabled="true" count="11"/></Skill><Skill enabled="true" set1="true" set2="true" ><Gem nameSpec="Skeletal Warrior" skillId="SummonSkeletalWarriorsPlayer" level="20" quality="0" enabled="true" count="5"/></Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+1000 to Spirit
18% increased Spirit Reservation Efficiency"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_spirit_inactive_sceptre_supports',
    title: 'PoE 2 Spirit: inactive Sceptre grants with ExtraSpirit supports',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" set1="true" set2="true" slot="Weapon 1 Swap" source="Item:1:Synthetic Sceptre, Omen Sceptre"><Gem nameSpec="Malice" skillId="MalicePlayer" level="20" quality="0" enabled="true" /><Gem nameSpec="Vitality II" skillId="SupportVitalityPlayerTwo" level="1" quality="0" enabled="true" /></Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Sceptre
Omen Sceptre
Quality: 20
Implicits: 1
Grants Skill: Level 20 Malice
</Item><ItemSet id="1"><Slot name="Weapon 1 Swap" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string=""/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_spirit_companion_ancestral_bond',
    title: 'PoE 2 Spirit: Companion percent and Ancestral Bond totems',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"><BeastCompanion id="Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre"/></Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true" /></Skill><Skill enabled="true" set1="true" set2="true" ><Gem gemId="Metadata/Items/Gems/SkillGemSummonBeast" variantId="SummonBeast" nameSpec="Companion: Lightless Abomination" skillId="SummonBeastPlayer" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre" skillMinionCalcs="Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre"/></Skill><Skill enabled="true" set1="true" set2="true" ><Gem nameSpec="Dark Effigy" skillId="DarkEffigyPlayer" level="20" quality="0" enabled="true" count="2"/></Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+1000 to Spirit
Your Totem Limit is doubled
Totems reserve 75 Spirit each"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v034_spirit_sceptre_stale_header_rune',
    title: 'PoE 2 Spirit: recompute Sceptre local modifiers and Rune without weapon Quality',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Sceptre
Stoic Sceptre
Spirit: 176
Quality: 20
Sockets: S
Rune: Rabbit Idol
Implicits: 2
{enchant}{rune}10% increased Spirit
25% increased Spirit
22% increased Spirit
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_v054_allies_res_purity_hatred_res',
    title: 'PoE 1 — Allies-within-6m Elemental Res + Purity of Fire Q20 AuraEffect + Hatred 50% increased Reservation',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Allies Res Purity Hatred Res"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459,39821,52904,444"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemPurityOfFire" skillId="FireResistAura" nameSpec="Purity of Fire" level="21" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHatred" skillId="Hatred" nameSpec="Hatred" level="21" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfPurity" skillId="HeraldOfLight" nameSpec="Herald of Purity" level="21" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemAdditionalXPPlus" skillId="SupportEnlightenPlus" nameSpec="Awakened Enlighten" level="5" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Reservation Bow
Spine Bow
Quality: 20
Implicits: 0
200% increased Physical Damage
Adds 30 to 60 Physical Damage
Hatred has 50% increased Reservation
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="You and Allies within 6 metres have +19% to Elemental Resistances
6% increased effect of Non-Curse Auras from your Skills
42% increased Mana Reservation Efficiency of Skills
Hatred has 100% increased Mana Reservation Efficiency"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_tempered_bow_momentum_shock_cond',
    title: 'PoE 1 — Baked Tempering Orb Bow + Multi-Link Gloves + Momentum Avg Stacks + Shocked Condition (0% Effect)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Tempered Bow Momentum Shocked"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459,39821,52904"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMomentum" skillId="SupportMomentum" nameSpec="Momentum" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Tempered Bow
Spine Bow
Quality: 30
Implicits: 2
25% reduced Explicit Critical Modifier magnitudes
10% increased Explicit Physical Modifier magnitudes
300% increased Physical Damage
Adds 50 to 100 Physical Damage
23% increased Critical Strike Chance
15% less Global Damage
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Multi Link Gloves
Gripped Gloves
Quality: 20
Implicits: 0
Socketed Gems are Supported by Level 25 Faster Attacks Support
Socketed Gems are Supported by Level 25 Slower Projectiles Support
Socketed Attacks have +90% to Critical Strike Multiplier
Socketed Gems have 16% more Attack and Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionEnemyShocked" boolean="true"/>
      <Input name="customMods" string="42% increased Critical Strike Chance against Shocked Enemies"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_tattoo_dn_override_snipers_mark',
    title: 'PoE 1 — Self-Closing Tattoo <Override dn="..."> Hydration (3x Tasalio Scout) + Deadeye Focal Point + Sniper\'s Mark',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" buildName="Oracle: Tattoo Overrides Snipers Mark"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="2" nodes="50459,39821,52904,444,45035,59370,56856,53086,5443">
      <Overrides>
        <Override nodeId="52904" dn="Tattoo of the Tasalio Scout"/>
        <Override nodeId="444" dn="Tattoo of the Tasalio Scout"/>
        <Override nodeId="59370" dn="Tattoo of the Tasalio Scout"/>
      </Overrides>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Mark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSnipersMark" skillId="SnipersMark" nameSpec="Sniper&apos;s Mark" level="21" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Bow
Spine Bow
Quality: 20
Implicits: 0
200% increased Physical Damage
Adds 30 to 60 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="pantheonMajorGod" string="TheBrineKing"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_shakari_respen_purity_we',
    title: 'PoE 1 — Soul of Shakari + resistancePenalty(-30) + Purity of Elements Watcher\'s Eye + Veteran\'s Awareness + Rallying Icon',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" pantheonMinorGod="Shakari" mainSocketGroup="1" buildName="Oracle: Shakari ResPen Purity WE"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Purity of Elements">
        <Gem gemId="Metadata/Items/Gems/SkillGemPurity" skillId="PurityOfElements" nameSpec="Purity of Elements" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Steelskin">
        <Gem gemId="Metadata/Items/Gems/SkillGemSteelskin" skillId="QuickGuard" nameSpec="Steelskin" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="War Banner">
        <Gem gemId="Metadata/Items/Gems/SkillGemWarBanner" skillId="WarBanner" nameSpec="War Banner" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="pantheonMinorGod" string="Shakari"/>
      <Input name="resistancePenalty" number="-30"/>
      <Input name="bannerPlanted" boolean="true"/>
      <Input name="bannerValour" number="50"/>
      <Input name="customMods" string="+40% to Chaos Resistance while affected by Purity of Elements
+10% to all Elemental Resistances and maximum Elemental Resistances while affected by a Non-Vaal Guard Skill
Banners also grant +5% to all Elemental Resistances to you and Allies"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_block_gates_retaliation_cdr',
    title: 'PoE 1 — Conditional Shield/DW Block & EleRes + Cannot Block Attack Damage + Off-Hand Gating + Swordstorm Retaliation CDR',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Block Gates Retaliation CDR"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Swordstorm">
        <Gem gemId="Metadata/Items/Gems/SkillGemSwordstorm" skillId="Swordstorm" nameSpec="Swordstorm" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Main Sword
Jewelled Foil
Quality: 20
Implicits: 0
120% increased Physical Damage
Adds 20 to 40 Physical Damage
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Offhand Sword
Jewelled Foil
Quality: 20
Implicits: 0
120% increased Physical Damage
Adds 20 to 40 Physical Damage
+15% to all Elemental Resistances while in Off Hand
+12% to Fire Resistance while in Main Hand
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+10% to all Elemental Resistances while holding a Shield
+8% Chance to Block Attack Damage while Dual Wielding
Retaliation Skills have 60% increased Cooldown Recovery Rate"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_ea_fuses_and_gates',
    title: 'PoE 1 — Explosive Arrow Part 2 Sustainable Fuses + Daresso Endurance Gate + Brittle Ground Gear Gate',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: EA Sustainable Fuses and Gates"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Explosive Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemExplosiveArrow" skillId="ExplosiveArrow" nameSpec="Explosive Arrow" level="20" quality="0" skillPart="2" skillPartCalcs="2" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic EA Bow
Short Bow
Quality: 20
Implicits: 0
20% increased Attack Speed
Hits can't be Evaded
Adds 15 to 30 Cold Damage
    </Item>
    <Item id="2">
Rarity: UNIQUE
Daresso's Defiance
Full Dragonscale
Quality: 0
Implicits: 0
You gain Onslaught for 5 seconds per Endurance Charge when Hit
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionBeenHitRecently" boolean="true"/>
      <Input name="conditionEnemyOnBrittleGround" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_ir_shrine_spellslinger_deathmarked',
    title: 'PoE 1 — Iron Reflexes + Impenetrable Shrine + Spellslinger Volatile Dead + Assassin Deathmarked',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="Assassin" mainSocketGroup="2" buildName="Oracle: IR Shrine Spellslinger Deathmarked"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="6" ascendClassId="1" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Frenzy">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrenzy" skillId="Frenzy" nameSpec="Frenzy" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" label="Spellslinger VD">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpellslinger" skillId="Spellslinger" nameSpec="Spellslinger" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemVolatileDead" skillId="VolatileDead" nameSpec="Volatile Dead" level="20" quality="20" skillPart="1" skillPartCalcs="1" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Assassin's Mark">
        <Gem gemId="Metadata/Items/Gems/SkillGemAssassinsMark" skillId="AssassinsMark" nameSpec="Assassin's Mark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Spellslinger Wand
Prophecy Wand
Quality: 20
Implicits: 0
100% increased Physical Damage
Adds 20 to 40 Fire Damage
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Evasion Chest
Assassin's Garb
Quality: 0
Implicits: 0
    </Item>
    <Item id="3">
Rarity: UNIQUE
The Gull
Raven Mask
Quality: 0
Implicits: 0
Trigger Level 1 Create Lesser Shrine when you Kill an Enemy
50% increased Effect of Shrine Buffs on you
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Helmet" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="usePowerCharges" boolean="true"/>
      <Input name="buffLesserImpenetrableShrine" boolean="true"/>
      <Input name="customMods" string="Converts all Evasion Rating to Armour. Dexterity provides no bonus to Evasion Rating
+3 to Maximum Power Charges
10% increased Effect of your Marks per maximum Power Charge"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_runegraft_bound_orphaned_abyss_totem',
    title: 'PoE 1 — Runegraft of the Bound (+20% Gloves / -20% Boots) + Orphaned Belt Abyssal Socket + Shockwave Totem Conjoined Spire',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Runegraft Bound Orphaned Abyss Totem"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Shockwave Totem">
        <Gem gemId="Metadata/Items/Gems/SkillGemShockwaveTotem" skillId="ShockwaveTotemAltX" variantId="ShockwaveTotemAltX" nameSpec="Shockwave Totem of Authority" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Bound Gloves
Titan Gauntlets
Quality: 0
Implicits: 0
+35% to Chaos Resistance
+60 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Bound Boots
Titan Greaves
Quality: 0
Implicits: 0
+30% to Fire Resistance
+50 to maximum Life
    </Item>
    <Item id="3">
Rarity: RARE
Synthetic Plain Belt
Heavy Belt
Quality: 0
Implicits: 1
+30 to Strength
    </Item>
    <Item id="4">
Rarity: RARE
Orphaned Abyss Jewel
Hypnotic Eye Jewel
Implicits: 0
+20 to Intelligence
+12% to all Elemental Resistances
    </Item>
    <ItemSet id="1">
      <Slot name="Gloves" itemId="1"/>
      <Slot name="Boots" itemId="2"/>
      <Slot name="Belt" itemId="3"/>
      <Slot name="Belt Abyssal Socket 1" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="20% increased bonuses gained from Equipped Gloves
20% reduced bonuses gained from Equipped Boots
Skills used by Totems deal 80% more Damage per maximum number of Summoned Totems"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_b1_rf_full_dps_zero_cost',
    title: 'PoE 1 — Righteous Fire Normal Player Path FullDPS & Zero Mana Cost',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: RF FullDPS Zero Cost"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Righteous Fire">
        <Gem gemId="Metadata/Items/Gems/SkillGemRighteousFire" skillId="RighteousFire" nameSpec="Righteous Fire" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_b2_mana_cost_totem_pen_flat',
    title: 'PoE 1 — Frostbolt + Spell Totem + Cold Penetration + Flat Mana Cost Reduction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Frostbolt Totem Pen Flat Cost"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Frostbolt Totem">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostbolt" skillId="Frostbolt" nameSpec="Frostbolt" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemSpellTotem" skillId="SupportSpellTotem" nameSpec="Spell Totem" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemColdPenetration" skillId="SupportColdPenetration" nameSpec="Cold Penetration" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Non-Channelling Skills have -7 to Total Mana Cost"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_b3_regen_rate_recovery',
    title: 'PoE 1 — Life/Mana/ES Regen Rate & Recovery Rate Mod Contract',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Regen Rate &amp; Recovery Rate"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Circlet
Hubris Circlet
Quality: 0
Implicits: 0
+100 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Regenerate 100 Life per second
100% increased Life Regeneration rate
20% increased Life Recovery rate
Regenerate 50 Mana per second
50% increased Mana Regeneration rate
Regenerate 40 Energy Shield per second
50% increased Energy Shield Regeneration rate"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_b3_zealots_oath_es_regen',
    title: 'PoE 1 — Zealot\'s Oath Life Regen Transfer to Energy Shield Regen',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Zealot's Oath ES Regen"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Circlet
Hubris Circlet
Quality: 0
Implicits: 0
+200 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Life Regeneration is applied to Energy Shield instead
Regenerate 80 Life per second
Regenerate 2% of Life per second
25% increased Energy Shield Recovery rate"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_b4_pantheon_tukohama_stationary',
    title: 'PoE 1 — Build Pantheon Minor Tukohama Stationary PDR & Life Regen',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" pantheonMajorGod="None" pantheonMinorGod="Tukohama" mainSocketGroup="1" buildName="Oracle: Pantheon Tukohama Stationary"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="pantheonMinorGod" string="Tukohama"/>
      <Input name="conditionStationary" number="3"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m1_ea_barrage_part1_explosion',
    title: 'PoE 1 — Explosive Arrow Part 1 (20 Fuses) + Barrage Support (No Multi-Proj Explosion Double Count)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: EA Part 1 + Barrage"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="EA Barrage">
        <Gem gemId="Metadata/Items/Gems/SkillGemExplosiveArrow" skillId="ExplosiveArrow" nameSpec="Explosive Arrow" level="20" quality="0" skillPart="1" skillStageCount="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBarrage" skillId="SupportBarrage" nameSpec="Barrage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Short Bow
Short Bow
Quality: 0
Implicits: 0
Adds 10 to 20 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m2_runegraft_omeyocan_per_stat',
    title: 'PoE 1 — Runegraft of the Bound Boots -20% Preserves PerStat Div on Omeyocan Evasion per 500 Mana',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Runegraft Omeyocan PerStat"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Omeyocan Boots
Carnal Boots
Quality: 0
Implicits: 0
20% increased Evasion Rating per 500 Maximum Mana
+30% to Lightning Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Chest
Zodiac Leather
Quality: 0
Implicits: 0
+500 to maximum Mana
    </Item>
    <ItemSet id="1">
      <Slot name="Boots" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="20% reduced bonuses gained from Equipped Boots"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m3_exsanguinate_lvl30_life_cost',
    title: 'PoE 1 — Exsanguinate Lv.30 + Controlled Destruction Per-Level Native LifeCost & Added Chaos',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Exsanguinate Lv30 LifeCost"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Exsanguinate">
        <Gem gemId="Metadata/Items/Gems/SkillGemExsanguinate" skillId="Exsanguinate" nameSpec="Exsanguinate" level="30" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Skills gain Added Chaos Damage equal to 25% of Life Cost, if Life Cost is not higher than the maximum you could spend"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m3_exsanguinate_lvl1_life_cost',
    title: 'PoE 1 — Exsanguinate Lv.1 Per-Level Native LifeCost (16, not Lv.20 46)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Exsanguinate Lv1 LifeCost"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Exsanguinate Lv1">
        <Gem gemId="Metadata/Items/Gems/SkillGemExsanguinate" skillId="Exsanguinate" nameSpec="Exsanguinate" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m4_mirage_poison_dot_cap_cull',
    title: 'PoE 1 — Mirage Archer Poison + Culling Strike Unified 35.79M DoT Cap Before Cull Multiplier',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Mirage Poison DoT Cap + Cull"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Poison Split Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemSplitArrow" skillId="SplitArrow" nameSpec="Split Arrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMirageArcher" skillId="SupportMirageArcher" nameSpec="Mirage Archer" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCullingStrike" skillId="SupportCullingStrike" nameSpec="Culling Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Poison Bow
Imperial Bow
Quality: 0
Implicits: 0
Adds 200 to 300 Chaos Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="100% chance to Poison on Hit
10000000% increased Damage with Poison
Your Hits can't be Evaded"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m2_gloves_more_and_regen_pos',
    title: 'PoE 1 — Gloves +20% Bonus Effect Merges MORE (2.20x * 1.30x Amulet) & 1/2-Decimal Regen Precision',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Gloves +20% MORE &amp; Precision"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic More Gloves
Silk Gloves
Quality: 0
Implicits: 0
100% more Damage
Regenerate 12.7 Life per second
Regenerate 1.77% of Life per second
    </Item>
    <Item id="2">
Rarity: RARE
Independent More Amulet
Paua Amulet
Quality: 0
Implicits: 0
30% more Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Gloves" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="20% increased bonuses gained from Equipped Gloves"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_m2_boots_more_and_regen_neg',
    title: 'PoE 1 — Boots -20% Bonus Effect Merges MORE (1.80x * 1.30x Amulet) & Negative 1/2-Decimal Regen Floor',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Boots -20% MORE &amp; Negative Floor"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic More Boots
Wool Shoes
Quality: 0
Implicits: 0
100% more Damage
Regenerate 12.7 Life per second
Regenerate 1.77% of Life per second
    </Item>
    <Item id="2">
Rarity: RARE
Independent More Amulet
Paua Amulet
Quality: 0
Implicits: 0
30% more Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Boots" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="20% reduced bonuses gained from Equipped Boots"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_p90_tincture_shrine_pen_shock_cond',
    title: 'PoE 1 — Tincture Excludes UsingFlask (Greater Shocking Shrine) + Unclamped Pen Floor + Condition-Only Shock & Unsupported Intimidate Chance',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Tincture Shrine Pen Shock Cond"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Static Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemStaticStrike" skillId="StaticStrike" nameSpec="Static Strike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPhysicalToLightning" skillId="SupportPhysicalToLightning" nameSpec="Physical to Lightning" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Phys Axe
Despot Axe
Quality: 20
Implicits: 0
160% increased Physical Damage
Adds 40 to 80 Physical Damage
Hits can't be Evaded
    </Item>
    <Item id="2">
Rarity: UNIQUE
Sap of the Seasons
Prismatic Tincture
Quality: 0
Implicits: 0
Melee Weapon Damage Penetrates 1% Elemental Resistances per Mana Burn, up to a maximum of 200%
    </Item>
    <Item id="3">
Rarity: RARE
Synthetic Shrine Belt
Leather Belt
Quality: 0
Implicits: 0
You have Greater Shocking Shrine Buff while affected by no Flasks
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Belt" itemId="3"/>
      <Slot name="Flask 1" itemId="2" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="conditionEnemyShocked" boolean="true"/>
      <Input name="multiplierManaBurnStacks" number="200"/>
      <Input name="customMods" string="160% increased Effect of Shrine Buffs on you
Hits have 15% chance to treat Enemy Monster Elemental Resistance values as inverted
15% chance to Intimidate Enemies for 4 seconds on Hit with Attacks"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_p90_consec_ground_blasphemy_hexblast_highest',
    title: 'PoE 1 — Consecrated Ground DamageTaken on Ignite + Blasphemy 25% Less CurseEffect + Hexblast of Contradiction Highest Resistance',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Consec Ground Blasphemy Hexblast Highest"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Hexblast">
        <Gem gemId="Metadata/Items/Gems/SkillGemHexblast" skillId="HexblastAltX" variantId="HexblastAltX" nameSpec="Hexblast of Contradiction" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemSpellblade" skillId="SupportSpellblade" nameSpec="Spellblade" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Blasphemy Flammability">
        <Gem gemId="Metadata/Items/Gems/SupportGemBlasphemy" skillId="SupportBlasphemy" nameSpec="Blasphemy" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemFlammability" skillId="Flammability" nameSpec="Flammability" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Spellblade Sword
Jewelled Foil
Quality: 0
Implicits: 0
Adds 60 to 120 Fire Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="conditionEnemyOnConsecratedGround" boolean="true"/>
      <Input name="conditionEnemyCursed" boolean="true"/>
      <Input name="conditionEnemyShocked" boolean="true"/>
      <Input name="customMods" string="Consecrated Ground you create applies 15% increased Damage taken to Enemies
75% increased Effect of Consecrated Ground you create
100% chance to Ignite"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_p90_runegraft_local_ward_percentstat',
    title: 'PoE 1 — Runegraft Bound Skips Local Ward + Nightgrip PercentStat(Ward,12%) + Ynda Fractional Ward Floor',
    game: 'poe1',
    xml: `<PathOfBuilding><Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" /><Tree activeSpec="1"><Spec treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459" /></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="1" quality="0" enabled="true" /></Skill></SkillSet></Skills><Items activeItemSet="1"><Item id="8">
Rarity: UNIQUE
Nightgrip
Runic Gages
Ward: 104
WardBasePercentile: 0.6935
Quality: 20
Implicits: 0
27% increased Ward
+23% to Chaos Resistance
Gain Added Chaos Damage equal to 12% of Ward
76% of Damage taken bypasses Ward
Corrupted
</Item><Item id="11">
Rarity: RARE
Gale Sole
Runic Sabatons
Ward: 132
WardBasePercentile: 0.5333
Quality: 20
Implicits: 2
Ignites you inflict deal Damage 5% faster
+1% to maximum Fire Resistance
+113 to maximum Life
+39% to Fire Resistance
+34% to Cold Resistance
+47% to Lightning Resistance
10% increased Movement Speed
</Item><Item id="13">
Rarity: RARE
Bramble Jack
Conquest Lamellar
Armour: 3359
ArmourBasePercentile: 0.843
Evasion: 3400
EvasionBasePercentile: 0.844
Quality: 28
Implicits: 3
{crafted}8% increased Explicit Defence Modifier magnitudes
11% increased maximum Energy Shield
+2% to maximum Fire Resistance
+54 to Dexterity
+342 to Armour
+356 to Evasion Rating
127% increased Armour and Evasion
+46% to Lightning Resistance
10% increased Stun and Block Recovery
{crafted}6% increased Attributes
</Item><Item id="17">
Rarity: RELIC
Ynda's Stand
Studded Belt
Implicits: 1
23% increased Stun Duration on Enemies
Regenerate 37.7 Life per second
+22% to Fire Resistance
+29% to Cold Resistance
Gain Ward instead of 60% of Armour and Evasion Rating from Equipped Body Armour
</Item><ItemSet id="1"><Slot name="Gloves" itemId="8" /><Slot name="Boots" itemId="11" /><Slot name="Body Armour" itemId="13" /><Slot name="Belt" itemId="17" /></ItemSet></Items><Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="20% increased bonuses gained from Equipped Gloves
20% reduced bonuses gained from Equipped Boots" /></ConfigSet></Config><Notes /></PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_p90_eviscerate_enemy_state_shield_bleed',
    title: 'PoE 1 — Eviscerate Unconfigured Intimidate/Maim/Crush Gating + Attack Skills Shield Damage KeywordFlag.Attack Bleed',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Eviscerate State Gating Shield Bleed"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Eviscerate">
        <Gem gemId="Metadata/Items/Gems/SkillGemEviscerate" skillId="Eviscerate" nameSpec="Eviscerate" level="20" quality="0" skillPart="2" skillPartCalcs="2" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemVolatility" skillId="SupportVolatility" nameSpec="Volatility" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCruelty" skillId="SupportCruelty" nameSpec="Cruelty" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Secondary Maim">
        <Gem gemId="Metadata/Items/Gems/SkillGemBladestorm" skillId="Bladestorm" nameSpec="Bladestorm" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMaim" skillId="SupportMaim" nameSpec="Maim" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Bleed Axe
Vaal Hatchet
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 30 to 60 Physical Damage
Hits can't be Evaded
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Plain Shield
Colossal Tower Shield
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="customMods" string="15% chance to Intimidate Enemies for 4 seconds on Hit with Attacks
Crush Enemies for 4 seconds when you Hit them while they are on Full Life
Attack Skills deal 36% increased Damage while holding a Shield
100% chance to cause Bleeding on Hit
Retaliation Skills have 50% increased Cooldown Recovery Rate"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_p90_crushing_fist_exposure_skitter_fow',
    title: 'PoE 1 — Strongest Exposure Dedup + Skitterbots Unbound Compiled Effect + Matching Socket Quality + PercentLife Ceil + Exact Fist of War Ignite',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Crushing Fist Exposure Skitterbots FoW"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Crushing Fist">
        <Gem gemId="Metadata/Items/Gems/SkillGemCrushingFist" skillId="CrushingFist" nameSpec="Crushing Fist" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemFistOfWar" skillId="SupportFistOfWar" nameSpec="Fist of War" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCruelty" skillId="SupportCruelty" nameSpec="Cruelty" level="1" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Pyroclast Mine">
        <Gem gemId="Metadata/Items/Gems/SkillGemPyroclastMine" skillId="PyroclastMineAltX" variantId="PyroclastMineAltX" nameSpec="Pyroclast Mine of Sabotage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Skitterbots">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonSkitterbots" skillId="SummonSkitterbots" nameSpec="Summon Skitterbots" level="17" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemUnboundAilments" skillId="SupportUnboundAilments" nameSpec="Unbound Ailments" level="18" quality="20" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Flame Golem">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonFlameGolem" skillId="SummonFlameGolem" nameSpec="Summon Flame Golem" level="18" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Life Fire Axe
Spectral Axe
Sockets: R
Quality: 0
Implicits: 0
Attacks with this Weapon have Added Fire Damage equal to 15% of Player's Maximum Life
Hits can't be Evaded
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Plain Shield
Colossal Tower Shield
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyArmour" number="0"/>
      <Input name="enemyFireResist" number="50"/>
      <Input name="conditionEnemyIgnited" boolean="true"/>
      <Input name="customMods" string="+1000 to maximum Life
+10% to Quality of Socketed Gems of matching Colour
Inflict Fire Exposure on Hit, applying -10% to Fire Resistance
100% chance to Ignite
Retaliation Skills have 50% increased Cooldown Recovery Rate"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_v054_p90_cf_native_lifecost_phys_dot_scope',
    title: 'PoE 1 — Corrupting Fever Lv.34 Exact DoT + Item-Granted Vulnerability Level Gate + Pride DebuffEffect + PhysicalDamage MORE Scope',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1" bandit="None" buildName="Oracle: Native Life-Cost Physical DoT" />
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447" /></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" includeInFullDPS="true" slot="Body Armour">
      <Gem skillId="CorruptingFever" nameSpec="Corrupting Fever" level="26" quality="0" enabled="true" />
      <Gem skillId="SupportBrutalityPlus" nameSpec="Awakened Brutality" level="5" quality="0" enabled="true" />
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" slot="Helmet"><Gem skillId="Pride" nameSpec="Pride" level="20" quality="0" enabled="true" /></Skill>
    <Skill enabled="true" mainActiveSkill="1" slot="Boots"><Gem skillId="HeraldOfPurity" nameSpec="Herald of Purity" level="20" quality="0" enabled="true" /></Skill>
    <Skill enabled="true" mainActiveSkill="1" slot="Weapon 1">
      <Gem skillId="WhirlingBlades" nameSpec="Whirling Blades" level="20" quality="0" enabled="true" />
      <Gem skillId="SupportMaim" nameSpec="Maim" level="20" quality="0" enabled="true" />
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE
Synthetic Curse Gloves
Wool Gloves
Implicits: 0
Curse Enemies with Vulnerability on Hit
</Item>
    <ItemSet id="1"><Slot name="Gloves" itemId="1" /></ItemSet>
  </Items>
  <Config>
    <Input name="enemyIsBoss" string="None" />
    <Input name="customMods" string="+8 to Level of all Physical Spell Skill Gems
54% increased Damage with Skills that Cost Life
40% increased Physical Damage with Skills that Cost Life
15% increased Effect of Non-Curse Auras from your Skills on Enemies
10% increased Effect of Auras on you" />
  </Config>
</PathOfBuilding>`,
  },
];
