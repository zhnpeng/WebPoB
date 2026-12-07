import type { OracleBenchmarkCase } from './benchmarks.js';

export const POE2_TAIL_BENCHMARKS: OracleBenchmarkCase[] = [
  {
    id: 'poe2_tail_iron_grip_spell_to_attack',
    title: 'PoE 2 — Iron Grip Strength damage transfers to attacks',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemPerfectStrike" skillId="PerfectStrikePlayer" nameSpec="Perfect Strike" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Wooden Club
    </Item>
    <Item id="2">
Rarity: RARE
Test Plate
Vagabond Armour
Implicits: 0
+100 to Strength
Iron Grip
Iron Will
Increases and Reductions to Spell Damage also apply to Attacks
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Body Armour" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_tail_fixed_life_reservation',
    title: 'PoE 2 — Fixed life reservation activates low-life critical damage',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Crown
Spiritbone Crown
Implicits: 0
Reserves 75% of Life
30% more Critical Damage Bonus when on Low Life
    </Item>
    <ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_tail_enemy_low_life_in_presence',
    title: 'PoE 2 — Enemies in Presence enable low-life hit modifiers',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Helmet
Spiritbone Crown
Implicits: 0
Enemies in your Presence count as being on Low Life
120% increased Damage with Hits against Enemies that are on Low Life
    </Item>
    <ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyDistance" number="20"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_tail_incinerate_stage_interval',
    title: 'PoE 2 — Incinerate uses its cast rate for hit DPS',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemIncinerate" skillId="IncineratePlayer" nameSpec="Incinerate" variantId="Incinerate" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="50% increased Cast Speed"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_tail_temper_weapon_combust',
    title: 'PoE 2 — Temper Weapon Combust reports its triggered hit',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gem/SkillGemAscendancyTemperWeapon" skillId="TemperWeaponPlayer" nameSpec="Temper Weapon" variantId="TemperWeapon" level="20" quality="0" enabled="true" enableGlobal1="true" enableGlobal2="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Wooden Club
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
];
