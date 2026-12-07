import type { OracleBenchmarkCase } from './benchmarks.js';

export const POE1_P95_MELEE_BENCHMARKS: OracleBenchmarkCase[] = [{
  id: 'poe1_p95_minimum_endurance_onslaught',
  title: 'PoE 1 minimum Endurance Charges cannot grant on-hit Onslaught',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour">
    <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionBeenHitRecently" boolean="true"/><Input name="customMods" string="+3 to Minimum Endurance Charges
You gain Onslaught for 5 seconds per Endurance Charge when Hit"/></ConfigSet></Config>
</PathOfBuilding>`,
}];
