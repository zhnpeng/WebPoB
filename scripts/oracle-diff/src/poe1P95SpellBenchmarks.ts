import type { OracleBenchmarkCase } from './benchmarks.js';

export const POE1_P95_SPELL_BENCHMARKS: OracleBenchmarkCase[] = [
  ...[false, true].map((twoCurses): OracleBenchmarkCase => ({
    id: `poe1_p95_spell_mark_hex_${twoCurses ? 'two' : 'one'}`,
    title: `PoE 1 Arc with ${twoCurses ? 'two curse slots' : 'one curse slot'} and fixed critical multiplier`,
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" slot="Weapon 1"><Gem gemId="Metadata/Items/Gems/SkillGemAssassinsMark" skillId="AssassinsMark" nameSpec="Assassin's Mark" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" slot="Boots"><Gem gemId="Metadata/Items/Gems/SkillGemConductivity" skillId="Conductivity" nameSpec="Conductivity" level="20" quality="0" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Gloves
Deerskin Gloves
Implicits: 0
Your Critical Strike Multiplier is 300%
  </Item><ItemSet id="1"><Slot name="Gloves" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="${twoCurses ? 'You can apply an additional Curse' : ''}"/></ConfigSet></Config>
</PathOfBuilding>`,
  })),
];

POE1_P95_SPELL_BENCHMARKS.push({
  id: 'poe1_p95_spell_enemy_resist_increase',
  title: 'PoE 1 Fireball hit scales enemy resistance with increased resistance',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" slot="Boots"><Gem gemId="Metadata/Items/Gems/SkillGemFlammability" skillId="Flammability" nameSpec="Flammability" level="20" quality="0" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Helmet
Hubris Circlet
Implicits: 0
Nearby Enemies have 50% increased Fire and Cold Resistances
  </Item><ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
});

POE1_P95_SPELL_BENCHMARKS.push({
  id: 'poe1_p95_spell_presence_interval',
  title: 'PoE 1 damage per two seconds of enemy presence',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Deal 1% more Damage with Hits and Ailments to Rare and Unique Enemies for every 2 seconds they've ever been in your Presence, up to a maximum of 50%"/><Input name="enemyMultiplierEnemyPresenceSeconds" number="20"/><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
});

POE1_P95_SPELL_BENCHMARKS.push({
  id: 'poe1_p95_spell_radius_overlap',
  title: 'PoE 1 Light of Meaning and Might of the Meek overlapping passive effects',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Scion" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="0" ascendClassId="0" nodes="58833,48828,33508,36881,31683,15144,918,28221,48768"><Sockets><Socket nodeId="31683" itemId="1"/><Socket nodeId="48768" itemId="2"/></Sockets></Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
The Light of Meaning
Prismatic Jewel
Radius: Large
Implicits: 0
Passive Skills in Radius also grant 6% increased Lightning Damage
  </Item><Item id="2">
Rarity: UNIQUE
Might of the Meek
Crimson Jewel
Radius: Large
Implicits: 0
50% increased Effect of non-Keystone Passive Skills in Radius
Notable Passive Skills in Radius grant nothing
  </Item><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
});

POE1_P95_SPELL_BENCHMARKS.push({
  id: 'poe1_p95_spell_stormblast_mine',
  title: 'PoE 1 Stormblast Mine stacked enemy aura',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" slot="Boots"><Gem gemId="Metadata/Items/Gems/SkillGemStormblastMine" skillId="StormblastMine" nameSpec="Stormblast Mine" level="20" quality="20" enabled="true" skillMineCount="18"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
});

POE1_P95_SPELL_BENCHMARKS.push({
  id: 'poe1_p95_spell_focused_amulet',
  title: 'PoE 1 crafted jewellery explicit magnitude',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Amulet
Focused Amulet
Crafted: true
Implicits: 1
100% increased Explicit Modifier magnitudes
24% increased Cast Speed
30% increased Spell Damage
  </Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
});

POE1_P95_SPELL_BENCHMARKS.push({
  id: 'poe1_p95_spell_curse_specific_less',
  title: 'PoE 1 skill-specific less curse effect',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill>
    <Skill enabled="true" slot="Boots"><Gem gemId="Metadata/Items/Gems/SkillGemPunishment" skillId="Punishment" nameSpec="Punishment" level="20" quality="0" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionEnemyLowLife" boolean="true"/><Input name="customMods" string="Punishment has 50% less curse effect"/></ConfigSet></Config>
</PathOfBuilding>`,
});
