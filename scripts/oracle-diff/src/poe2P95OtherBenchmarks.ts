import type { OracleBenchmarkCase } from './benchmarks.js';

export const POE2_P95_OTHER_BENCHMARKS: OracleBenchmarkCase[] = [
  {
    id: 'poe2_p95_other_blasphemy_curse_priority',
    title: 'PoE 2 — Blasphemy takes the curse slot before a self-cast hex',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Essence Drain">
      <Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrainPlayer" nameSpec="Essence Drain" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" label="Despair">
      <Gem gemId="Metadata/Items/Gems/SkillGemDespair" skillId="DespairPlayer" nameSpec="Despair" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" label="Blasphemy">
      <Gem gemId="Metadata/Items/Gems/SkillGemBlasphemy" skillId="BlasphemyPlayer" nameSpec="Blasphemy" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemTemporalChains" skillId="TemporalChainsPlayer" nameSpec="Temporal Chains" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Test Robe
Silk Robe
Implicits: 0
+100 to Spirit
  </Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p95_other_spell_added_damage',
    title: 'PoE 2 — Flame Wall adds its full flat damage to a projectile spell',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spark">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" label="Flame Wall">
      <Gem gemId="Metadata/Items/Gems/SkillGemFlameWall" skillId="FlameWallPlayer" nameSpec="Flame Wall" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="flameWallAddedDamage" boolean="true"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
];
