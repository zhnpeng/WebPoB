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
  {
    id: 'poe2_p95_other_twister_whirlwind_and_recent_hits',
    title: 'PoE 2 — Twister uses Whirlwind ailments, recent melee hits, and the persistent attack buff',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" weaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Twister" set1="true" set2="false">
      <Gem gemId="Metadata/Items/Gems/SkillGemTwister" skillId="TwisterPlayer" nameSpec="Twister" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" label="Whirling Slash" slot="Weapon 1 Swap" set1="false" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemWhirlingSlash" skillId="WhirlingSlashPlayer" nameSpec="Whirling Slash" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemBlazingCritical" skillId="SupportBlazingCriticalPlayer" nameSpec="Blazing Critical" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Grand Spear
  </Item><Item id="2">
Rarity: NORMAL
Grand Spear
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 1 Swap" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionHitMeleeRecently" boolean="true"/>
    <Input name="conditionCritRecently" boolean="true"/>
    <Input name="conditionBlazingCritical" boolean="true"/>
    <Input name="whirlwindBuffFire" boolean="true"/>
    <Input name="customMods" string="30% increased Projectile Damage if you've dealt a Melee Hit in the past eight seconds
20% increased Damage for each type of Elemental Ailment on Enemy"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p95_other_mystical_rage',
    title: 'PoE 2 — Mystical Rage scales spell damage with effective Rage',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spark">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="multiplierRage" number="20"/>
    <Input name="customMods" string="Gain 1 Rage on Melee Hit
50% increased Rage Effect
Every Rage also grants 2% increased Spell Damage"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p95_other_blazing_critical_weapon_requirement',
    title: 'PoE 2 — Blazing Critical requires a usable linked skill',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" weaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Twister" set1="true" set2="false">
      <Gem gemId="Metadata/Items/Gems/SkillGemTwister" skillId="TwisterPlayer" nameSpec="Twister" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" label="Devour" set1="true" set2="false">
      <Gem gemId="Metadata/Items/Gems/SkillGemWyvernDevour" skillId="WyvernDevourPlayer" nameSpec="Devour" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemBlazingCritical" skillId="SupportBlazingCriticalPlayer" nameSpec="Blazing Critical" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Grand Spear
  </Item><Item id="2">
Rarity: NORMAL
Grand Spear
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 1 Swap" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionHitMeleeRecently" boolean="true"/>
    <Input name="conditionCritRecently" boolean="true"/>
    <Input name="customMods" string="30% increased Projectile Damage if you've dealt a Melee Hit in the past eight seconds
20% increased Damage for each type of Elemental Ailment on Enemy"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p95_other_gemling_wind_serpent_and_snipers_mark',
    title: 'PoE 2 — Gemling alternate quality applies to Wind Serpent and Sniper Mark',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="Gemling Legionnaire" mainSocketGroup="1" weaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="4" classInternalId="9" ascendClassId="3" ascendancyInternalId="Mercenary3" nodes="50986,55536,34882,11641,45248,14429"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Wind Serpent&apos;s Fury" set1="true" set2="false">
      <Gem gemId="Metadata/Items/Gems/SkillGemWindSerpentsFury" skillId="WindSerpentsFuryPlayer" nameSpec="Wind Serpent&apos;s Fury" level="20" quality="20" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" label="Sniper Mark">
      <Gem gemId="Metadata/Items/Gems/SkillGemSnipersMark" skillId="SnipersMarkPlayer" nameSpec="Sniper&apos;s Mark" level="20" quality="20" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Grand Spear
  </Item><Item id="2">
Rarity: NORMAL
Grand Spear
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 1 Swap" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+10000 to Accuracy Rating
Never deal Critical Hits
100% of Physical Damage Converted to Cold Damage"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
];
