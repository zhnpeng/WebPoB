import type { OracleBenchmarkCase } from './benchmarks.js';

export const POE1_TAIL_BENCHMARKS: OracleBenchmarkCase[] = [{
  id: 'poe1_tail_generals_cry_ground_slam',
  title: 'PoE 1 General’s Cry — direct mirage warrior DPS',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Marauder" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour">
    <Gem gemId="Metadata/Items/Gems/SkillGemGroundSlam" skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true"/>
    <Gem gemId="Metadata/Items/Gems/SkillGemGeneralsCry" skillId="GeneralsCry" nameSpec="General's Cry" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Axe
Vaal Axe
Quality: 0
Implicits: 0
Hits can't be Evaded
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
}];
