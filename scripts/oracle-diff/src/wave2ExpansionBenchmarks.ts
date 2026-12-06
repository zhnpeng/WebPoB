import type { OracleBenchmarkCase } from './benchmarks.js';

/**
 * Wave 2 Layer-2 Golden Snapshot Expansion (56 mechanism-isolated benchmarks:
 * 27 PoE 2 0.5 + 29 PoE 1 3.30).
 *
 * Every benchmark is evaluated by genuine upstream PoB1 / PoB2 LuaJIT (`pnpm oracle:generate`)
 * and locked at <= 0.5% tolerance in `packages/calc/src/oracle.test.ts`.
 */
export const WAVE2_EXPANSION_BENCHMARKS: OracleBenchmarkCase[] = [
  // ============================================================================
  // FAMILY G: PoE 2 0.5 Ascendancies & Core Mechanics (15)
  // ============================================================================
  {
    id: 'poe2_asc_gemling_essence_of_virtue_virtuous_barrier',
    title: 'PoE 2 — Ascendancy: Gemling Legionnaire (Essence of Virtue / Virtuous Barrier Mote Scaling)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="Gemling Legionnaire" ascendancyName="Gemling Legionnaire" mainSocketGroup="1" buildName="Oracle: PoE2 Gemling Virtuous Barrier"/>
  <Tree activeSpec="1">
    <Spec title="Gemling" treeVersion="0_5" classId="4" classInternalId="9" ascendClassId="3" ascendancyInternalId="Mercenary3" nodes="55536,11641,34882"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="EarthshatterPlayer" nameSpec="Earthshatter" variantId="Earthshatter" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Perfect Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemPerfectStrike" skillId="PerfectStrikePlayer" nameSpec="Perfect Strike" variantId="PerfectStrike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill source="Tree:11641" enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Virtuous Barrier">
        <Gem gemId="Metadata/Items/Gems/SkillGemAscendancyVirtuousBarrier" skillId="VirtuousBarrierPlayer" nameSpec="Virtuous Barrier" variantId="AscendancyGemlingVirtuousBarrier" level="20" quality="0" enabled="true" enableGlobal1="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Virtue Maul
Forge Maul
Quality: 20
Implicits: 0
+50 to Strength
    </Item>
    <Item id="2">
Rarity: RARE
Virtue Plate
Full Plate
Quality: 20
Implicits: 0
+120 to maximum Life
+150 to Armour
    </Item>
    <Item id="3">
Rarity: RARE
Virtue Circlet
Feathered Tiara
Quality: 20
Implicits: 0
+100 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Helmet" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_gemling_thaumaturgical_infusion_supports',
    title: 'PoE 2 — Ascendancy: Gemling Legionnaire (Thaumaturgical Infusion Max Res per 3 Supports)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="Gemling Legionnaire" ascendancyName="Gemling Legionnaire" mainSocketGroup="1" buildName="Oracle: PoE2 Gemling Thaumaturgical Infusion"/>
  <Tree activeSpec="1">
    <Spec title="Gemling" treeVersion="0_5" classId="4" classInternalId="9" ascendClassId="3" ascendancyInternalId="Mercenary3" nodes="55536,36728,53762,30996,3084"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" variantId="ControlledDestructionSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemConcentratedEffect" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" variantId="ConcentratedAreaSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemConsideredCasting" skillId="SupportConsideredCastingPlayer" nameSpec="Considered Casting" variantId="ConsideredCastingSupport" level="1" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="EarthshatterPlayer" nameSpec="Earthshatter" variantId="Earthshatter" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemHeft" skillId="SupportHeftPlayer" nameSpec="Heft" variantId="HeftSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutalityPlayer" nameSpec="Brutality I" variantId="BrutalitySupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Res Ring
Prismatic Ring
Implicits: 1
+10% to all Elemental Resistances
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Res Ring Two
Prismatic Ring
Implicits: 1
+10% to all Elemental Resistances
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Ring 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_smith_of_kitava_masterwork_forged_coal',
    title: 'PoE 2 — Ascendancy: Smith of Kitava (Normal Body Armour Tantalum + Support Straps + Coal Stoker + Forged in Flame)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="Smith of Kitava" ascendancyName="Smith of Kitava" mainSocketGroup="1" buildName="Oracle: PoE2 Smith of Kitava"/>
  <Tree activeSpec="1">
    <Spec title="Smith" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="3" ascendancyInternalId="Warrior3" nodes="5852,9988,61039,49340,48537,63401,57959,14960"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="EarthshatterPlayer" nameSpec="Earthshatter" variantId="Earthshatter" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Soldier Cuirass
Quality: 20
Implicits: 0
    </Item>
    <Item id="2">
Rarity: RARE
Smith Maul
Forge Maul
Quality: 20
Implicits: 0
+50 to Strength
    </Item>
    <Item id="3">
Rarity: RARE
Fire Res Ring
Ruby Ring
Implicits: 1
+25% to Fire Resistance
+35% to Fire Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_shaman_sacred_flow_empty_charms',
    title: 'PoE 2 — Ascendancy: Druid Shaman (Sacred Flow +40 Spirit per Empty Charm Slot)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="Shaman" ascendancyName="Shaman" mainSocketGroup="1" buildName="Oracle: PoE2 Shaman Sacred Flow"/>
  <Tree activeSpec="1">
    <Spec title="Shaman" treeVersion="0_5" classId="5" classInternalId="11" ascendClassId="2" ascendancyInternalId="Druid2" nodes="35535,16204,1855"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcano">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcano" skillId="VolcanoPlayer" nameSpec="Volcano" variantId="Volcano" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Charm Belt
Heavy Belt
Charm Slots: 2
Implicits: 2
25% increased Stun Threshold
Has 2 Charm Slots
+80 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_shaman_without_wisdom_bonded_locked',
    title: 'PoE 2 — Ascendancy: Druid Shaman without Wisdom of the Maji (Bonded Modifiers Stay Locked)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="Shaman" ascendancyName="Shaman" mainSocketGroup="1" buildName="Oracle: PoE2 Shaman Bonded Locked"/>
  <Tree activeSpec="1">
    <Spec title="Shaman" treeVersion="0_5" classId="5" classInternalId="11" ascendClassId="2" ascendancyInternalId="Druid2" nodes="35535,33824"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcano">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcano" skillId="VolcanoPlayer" nameSpec="Volcano" variantId="Volcano" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Locked Bonded Robe
Elementalist Robe
Quality: 20
Sockets: S S
Rune: Adept Rune
Rune: Adept Rune
Implicits: 3
{enchant}{rune}+18 to Dexterity
{enchant}{rune}Bonded: +40 to maximum Life
{enchant}{rune}Bonded: +40 to maximum Mana
+50 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_titan_hulking_form_small_passives',
    title: 'PoE 2 — Ascendancy: Warrior Titan (Hulking Form 50% Increased Effect of Small Passives)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="Titan" ascendancyName="Titan" mainSocketGroup="1" buildName="Oracle: PoE2 Titan Hulking Form"/>
  <Tree activeSpec="1">
    <Spec title="Titan" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="1" ascendancyInternalId="Warrior1" nodes="47175,32534,30115,27418,60634,19424,6529,5710,38323,1207,13397,3936,45992,41657,26532,36629,16725,27373,22928"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="EarthshatterPlayer" nameSpec="Earthshatter" variantId="Earthshatter" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Titan Plate
Full Plate
Quality: 20
Implicits: 0
+200 to Armour
+100 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Titan Maul
Forge Maul
Quality: 20
Implicits: 0
100% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_lich_soulless_form',
    title: 'PoE 2 — Ascendancy: Witch Lich (Soulless Form Mana Regen from Maximum Life)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="Lich" ascendancyName="Lich" mainSocketGroup="1" buildName="Oracle: PoE2 Lich Soulless Form"/>
  <Tree activeSpec="1">
    <Spec title="Lich" treeVersion="0_5" classId="6" classInternalId="1" ascendClassId="3" ascendancyInternalId="Witch3" nodes="23710,33570,33141"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Essence Drain">
        <Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrainPlayer" nameSpec="Essence Drain" variantId="EssenceDrain" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Lich Robe
Elementalist Robe
Quality: 20
Implicits: 0
+150 to maximum Life
+120 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_amazon_critical_strike_accuracy',
    title: 'PoE 2 — Ascendancy: Huntress Amazon (Critical Strike Excess Hit Chance -> Base Attack Crit)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="Amazon" ascendancyName="Amazon" mainSocketGroup="1" buildName="Oracle: PoE2 Amazon Critical Strike"/>
  <Tree activeSpec="1">
    <Spec title="Amazon" treeVersion="0_5" classId="2" classInternalId="4" ascendClassId="1" ascendancyInternalId="Huntress1" nodes="41736,9294,46071"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningSpear" skillId="LightningSpearPlayer" nameSpec="Lightning Spear" variantId="LightningSpear" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Amazon Spear
War Spear
Quality: 20
Implicits: 0
100% increased Physical Damage
+350 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: RARE
Accuracy Ring
Gold Ring
Implicits: 0
+250 to Accuracy Rating
+35 to Dexterity
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_asc_warbringer_turtle_charm_block',
    title: 'PoE 2 — Ascendancy: Warrior Warbringer (Turtle Charm + Shield Block)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="Warbringer" ascendancyName="Warbringer" mainSocketGroup="1" buildName="Oracle: PoE2 Warbringer Turtle Charm"/>
  <Tree activeSpec="1">
    <Spec title="Warbringer" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="2" ascendancyInternalId="Warrior2" nodes="33812,52068,10072,23005,25935"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Perfect Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemPerfectStrike" skillId="PerfectStrikePlayer" nameSpec="Perfect Strike" variantId="PerfectStrike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Warbringer Mace
Brigand Mace
Quality: 20
Implicits: 0
80% increased Physical Damage
    </Item>
    <Item id="2">
Rarity: RARE
Warbringer Shield
Bulwark Tower Shield
Quality: 20
Implicits: 0
60% increased Block chance
+150 to Armour
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_keystone_hollow_palm_weapon_set2_unarmed',
    title: 'PoE 2 — Keystone: Hollow Palm Technique on Weapon Set 2 (Unarmed Ignores Set 1 Shield Armour)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Hollow Palm Set 2 Unarmed"/>
  <Tree activeSpec="1">
    <Spec title="HollowPalm" treeVersion="0_5" classId="8" classInternalId="10" ascendClassId="0" nodes="44683,64601,41877,24958,61834,17088,11604,56045,61196,8975,53960,17248,55342,10364"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1" useSecondWeaponSet="true">
    <Item id="1">
Rarity: RARE
Set1 Spear
War Spear
Quality: 20
Implicits: 0
+20 to Dexterity
    </Item>
    <Item id="2">
Rarity: RARE
Set1 Shield
Bulwark Tower Shield
Quality: 20
Implicits: 0
+200 to Armour
+30% to Fire Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Monk Jacket
Sleek Jacket
Quality: 20
Implicits: 0
+250 to Evasion Rating
+120 to maximum Energy Shield
    </Item>
    <ItemSet id="1" useSecondWeaponSet="true">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Weapon 1 Swap" itemId="0"/>
      <Slot name="Weapon 2 Swap" itemId="0"/>
      <Slot name="Body Armour" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_keystone_necromantic_talisman_amulet_redirect',
    title: 'PoE 2 — Keystone: Necromantic Talisman (Amulet Stats Removed from Player -> Minions)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Necromantic Talisman"/>
  <Tree activeSpec="1">
    <Spec title="Talisman" treeVersion="0_5" classId="6" classInternalId="1" ascendClassId="0" nodes="54447,39935,44344,61042,11679,15885,49512,61419,46819,8616,57710,39037,1826,60685,9485,56216,44871"/>
  </Tree>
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
Minion Talisman
Solar Amulet
Implicits: 1
+15 to Spirit
+120 to maximum Life
+150 to maximum Energy Shield
+40% to Fire Resistance
+40% to Cold Resistance
+30 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_notable_unnatural_resilience_red_supports',
    title: 'PoE 2 — Notable: Unnatural Resilience (+2% Max Fire Res with >= 5 Red Support Gems)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Unnatural Resilience"/>
  <Tree activeSpec="1">
    <Spec title="Resilience" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="0" nodes="47175,4547,41414,62518,41363,62498,3446,27082,53719,21387,63114,26725,57703,54811,16725,27373,22928,38323,1207,13397,3936"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="EarthshatterPlayer" nameSpec="Earthshatter" variantId="Earthshatter" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemHeft" skillId="SupportHeftPlayer" nameSpec="Heft" variantId="HeftSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutalityPlayer" nameSpec="Brutality I" variantId="BrutalitySupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Perfect Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemPerfectStrike" skillId="PerfectStrikePlayer" nameSpec="Perfect Strike" variantId="PerfectStrike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemHeft" skillId="SupportHeftPlayer" nameSpec="Heft" variantId="HeftSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutalityPlayer" nameSpec="Brutality I" variantId="BrutalitySupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Fire Ring
Ruby Ring
Implicits: 1
+30% to Fire Resistance
+45% to Fire Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Fire Ring Two
Ruby Ring
Implicits: 1
+30% to Fire Resistance
+45% to Fire Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Warrior Maul
Forge Maul
Quality: 20
Implicits: 0
80% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Ring 2" itemId="2"/>
      <Slot name="Weapon 1" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_keystone_pain_attunement_crit_damage',
    title: 'PoE 2 — Keystone: Pain Attunement (30% more Critical Damage Bonus)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Pain Attunement"/>
  <Tree activeSpec="1">
    <Spec title="PainAttunement" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,55048,33722,47931,39131,11741,26196,49938,28002,32194,49357,6744,10156,59795,3041,53697,47555,18407,22419,4739"/>
  </Tree>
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
Crit Wand
Attuned Wand
Implicits: 0
80% increased Spell Damage
60% increased Critical Hit Chance for Spells
40% increased Critical Damage Bonus
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_keystone_dance_with_death_empty_offhand',
    title: 'PoE 2 — Keystone: Dance with Death (25% more Skill Speed with 1H Martial Weapon & Empty Offhand)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Dance with Death"/>
  <Tree activeSpec="1">
    <Spec title="DanceWithDeath" treeVersion="0_5" classId="2" classInternalId="4" ascendClassId="0" nodes="50459,14226,24287,34015,54984,11825,60735,35901,63888,28050,21280,61312,48401,15507,1140,13828"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningSpear" skillId="LightningSpearPlayer" nameSpec="Lightning Spear" variantId="LightningSpear" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Swift Spear
War Spear
Quality: 20
Implicits: 0
90% increased Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_grafted_limb_caster_arm_slot',
    title: 'PoE 2 — 0.5 Grafted Limb Slot (Arm 1 Caster Arm Cast Speed)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Grafted Caster Arm"/>
  <Tree activeSpec="1">
    <Spec title="GraftedArm" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Caster Arm
Implicits: 1
10% increased Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Arm 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },

  // ============================================================================
  // FAMILY H: PoE 2 0.5 Weapon Classes, Skills & Support Chains (12)
  // ============================================================================
  {
    id: 'poe2_quarterstaff_storm_wave_monk',
    title: 'PoE 2 — Quarterstaff: Storm Wave + Rapid Attacks I + Elemental Armament I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Storm Wave"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="8" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Storm Wave">
        <Gem gemId="Metadata/Items/Gems/SkillGemStormWave" skillId="StormWavePlayer" nameSpec="Storm Wave" variantId="StormWave" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Pillar
Gothic Quarterstaff
Quality: 20
Implicits: 0
110% increased Physical Damage
Adds 25 to 55 Lightning damage
16% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_quarterstaff_falling_thunder_monk',
    title: 'PoE 2 — Quarterstaff: Falling Thunder Lv.20 + Heft + Rapid Attacks I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Falling Thunder"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="8" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Falling Thunder">
        <Gem gemId="Metadata/Items/Gems/SkillGemFallingThunder" skillId="FallingThunderPlayer" nameSpec="Falling Thunder" variantId="FallingThunder" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemHeft" skillId="SupportHeftPlayer" nameSpec="Heft" variantId="HeftSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Thunder Pillar
Gothic Quarterstaff
Quality: 20
Implicits: 0
120% increased Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_spear_lightning_spear_huntress',
    title: 'PoE 2 — Spear: Lightning Spear Lv.20 + Rapid Attacks I + Elemental Armament I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Lightning Spear"/>
  <Tree activeSpec="1">
    <Spec title="Huntress" treeVersion="0_5" classId="2" classInternalId="4" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningSpear" skillId="LightningSpearPlayer" nameSpec="Lightning Spear" variantId="LightningSpear" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Arcing Spear
War Spear
Quality: 20
Implicits: 0
100% increased Physical Damage
Adds 15 to 45 Lightning damage
14% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_mace_earthshatter_warrior',
    title: 'PoE 2 — 2H Mace: Earthshatter Lv.20 + Heft + Brutality I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Earthshatter"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="EarthshatterPlayer" nameSpec="Earthshatter" variantId="Earthshatter" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemHeft" skillId="SupportHeftPlayer" nameSpec="Heft" variantId="HeftSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutalityPlayer" nameSpec="Brutality I" variantId="BrutalitySupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Shatter Maul
Forge Maul
Quality: 20
Implicits: 0
125% increased Physical Damage
Adds 20 to 40 Physical Damage
12% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_mace_perfect_strike_warrior',
    title: 'PoE 2 — 1H Mace: Perfect Strike Lv.20 + Elemental Armament I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Perfect Strike"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="3" classInternalId="6" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Perfect Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemPerfectStrike" skillId="PerfectStrikePlayer" nameSpec="Perfect Strike" variantId="PerfectStrike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Flame Mace
Brigand Mace
Quality: 20
Implicits: 0
100% increased Physical Damage
Adds 15 to 30 Fire Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_crossbow_rapid_shot_mercenary',
    title: 'PoE 2 — Crossbow: Rapid Shot Lv.20 + Rapid Attacks I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Rapid Shot"/>
  <Tree activeSpec="1">
    <Spec title="Mercenary" treeVersion="0_5" classId="4" classInternalId="9" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Rapid Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidShot" skillId="RapidShotPlayer" nameSpec="Rapid Shot" variantId="RapidShot" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Rapid Bow
Dyad Crossbow
Quality: 20
Implicits: 0
110% increased Physical Damage
Adds 20 to 40 Fire Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_crossbow_shockburst_rounds_mercenary',
    title: 'PoE 2 — Crossbow: Shockburst Rounds Lv.20 + Elemental Armament I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Shockburst Rounds"/>
  <Tree activeSpec="1">
    <Spec title="Mercenary" treeVersion="0_5" classId="4" classInternalId="9" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Shockburst Rounds">
        <Gem gemId="Metadata/Items/Gems/SkillGemShockburstRounds" skillId="ShockburstRoundsPlayer" nameSpec="Shockburst Rounds" variantId="ShockburstRounds" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Shock Bow
Dyad Crossbow
Quality: 20
Implicits: 0
100% increased Physical Damage
Adds 15 to 60 Lightning damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_bow_lightning_arrow_ranger',
    title: 'PoE 2 — Bow + Quiver: Lightning Arrow Lv.20 + Rapid Attacks I + Elemental Armament I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Lightning Arrow"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="1" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmament" skillId="SupportElementalArmamentPlayer" nameSpec="Elemental Armament I" variantId="ElementalArmamentSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Bow
Dualstring Bow
Quality: 20
Implicits: 1
Bow Attacks fire an additional Arrow
115% increased Physical Damage
Adds 18 to 50 Lightning damage
14% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Storm Quiver
Primed Quiver
Implicits: 1
10% increased Attack Speed
Adds 10 to 20 Physical Damage to Attacks
25% increased Damage with Bow Skills
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_chaos_dot_essence_drain_witch',
    title: 'PoE 2 — Chaos Spell: Essence Drain Lv.20 + Controlled Destruction',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Essence Drain"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="0_5" classId="6" classInternalId="1" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Essence Drain">
        <Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrainPlayer" nameSpec="Essence Drain" variantId="EssenceDrain" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" variantId="ControlledDestructionSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Chaos Wand
Attuned Wand
Implicits: 0
85% increased Spell Damage
+3 to Level of all Chaos Spell Skills
20% increased Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_spell_comet_considered_casting',
    title: 'PoE 2 — Cold Spell: Comet Lv.20 + Considered Casting + Controlled Destruction',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Comet Supports"/>
  <Tree activeSpec="1">
    <Spec title="Sorc" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Comet">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemConsideredCasting" skillId="SupportConsideredCastingPlayer" nameSpec="Considered Casting" variantId="ConsideredCastingSupport" level="1" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" variantId="ControlledDestructionSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Cold Wand
Attuned Wand
Implicits: 0
90% increased Spell Damage
+4 to Level of all Cold Spell Skills
25% increased Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_spell_flameblast_concentrated_area',
    title: 'PoE 2 — Fire Spell: Flameblast Lv.20 + Concentrated Area',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Flameblast"/>
  <Tree activeSpec="1">
    <Spec title="Sorc" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Flameblast">
        <Gem gemId="Metadata/Items/Gems/SkillGemFlameblast" skillId="FlameblastPlayer" nameSpec="Flameblast" variantId="Flameblast" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemConcentratedEffect" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" variantId="ConcentratedAreaSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Fire Wand
Attuned Wand
Implicits: 0
80% increased Fire Damage
+3 to Level of all Fire Spell Skills
20% increased Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_dual_herald_thunder_ice_spirit_res',
    title: 'PoE 2 — Dual Spirit Heralds: Herald of Thunder (30) + Herald of Ice (30)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Dual Heralds"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="8" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Storm Wave">
        <Gem gemId="Metadata/Items/Gems/SkillGemStormWave" skillId="StormWavePlayer" nameSpec="Storm Wave" variantId="StormWave" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Herald of Thunder">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfThunder" skillId="HeraldOfThunderPlayer" nameSpec="Herald of Thunder" variantId="HeraldOfThunder" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Herald of Ice">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfIce" skillId="HeraldOfIcePlayer" nameSpec="Herald of Ice" variantId="HeraldOfIce" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Monk Staff
Gothic Quarterstaff
Quality: 20
Implicits: 0
100% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },

  // ============================================================================
  // FAMILY I: PoE 1 3.30 Ascendancies (15)
  // ============================================================================
  {
    id: 'poe1_asc_juggernaut_undeniable_unbreakable',
    title: 'PoE 1 — Ascendancy: Juggernaut (Undeniable Str->Acc + Unbreakable Doubled Chest Armour)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1" buildName="Oracle: PoE1 Juggernaut"/>
  <Tree activeSpec="1">
    <Spec title="Jugg" treeVersion="3_30" classId="1" ascendClassId="1" nodes="17765,44297,32115,53816,51998"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Jugg Plate
Glorious Plate
Quality: 20
Implicits: 0
+400 to Armour
100% increased Armour
+100 to maximum Life
+50 to Strength
    </Item>
    <Item id="2">
Rarity: RARE
Jugg Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
120% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_slayer_overwhelm_masterful_form',
    title: 'PoE 1 — Ascendancy: Slayer (Overwhelm 8% Base Weapon Crit + Masterful Form Charges)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="Slayer" mainSocketGroup="1" buildName="Oracle: PoE1 Slayer"/>
  <Tree activeSpec="1">
    <Spec title="Slayer" treeVersion="3_30" classId="4" ascendClassId="1" nodes="33795,17315,61393,16306,50845"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Slayer Axe
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Frenzy Ring
Diamond Ring
Implicits: 1
25% increased Global Critical Strike Chance
+1 to Maximum Frenzy Charges
+70 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="true"/>
      <Input name="useEnduranceCharges" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_chieftain_valako_tasalio',
    title: 'PoE 1 — Ascendancy: Chieftain (Valako Fire Max Res -> Cold/Light Max Res + Tasalio 50% Fire Res)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Chieftain" mainSocketGroup="1" buildName="Oracle: PoE1 Chieftain"/>
  <Tree activeSpec="1">
    <Spec title="Chieftain" treeVersion="3_30" classId="1" ascendClassId="3" nodes="24704,32249,42659,48480,5643"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Purity of Fire">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireResistAura" skillId="PurityOfFire" nameSpec="Purity of Fire" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Fire Ring One
Ruby Ring
Implicits: 1
+30% to Fire Resistance
+48% to Fire Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Fire Ring Two
Ruby Ring
Implicits: 1
+30% to Fire Resistance
+48% to Fire Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Fire Shield
Pinnacle Tower Shield
Quality: 20
Implicits: 0
+3% to maximum Fire Resistance
+45% to Fire Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Ring 2" itemId="2"/>
      <Slot name="Weapon 2" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_trickster_escape_artist',
    title: 'PoE 1 — Ascendancy: Trickster (Escape Artist Chest Evasion -> ES & Helmet ES -> Evasion)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="Trickster" mainSocketGroup="1" buildName="Oracle: PoE1 Trickster Escape Artist"/>
  <Tree activeSpec="1">
    <Spec title="Trickster" treeVersion="3_30" classId="6" ascendClassId="2" nodes="55236,29825,19587"/>
  </Tree>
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
Evasion Chest
Sadist Garb
Quality: 20
Implicits: 0
+400 to Evasion Rating
100% increased Evasion and Energy Shield
    </Item>
    <Item id="2">
Rarity: RARE
ES Helm
Hubris Circlet
Quality: 20
Implicits: 0
+100 to maximum Energy Shield
90% increased Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_berserker_aspect_of_carnage',
    title: 'PoE 1 — Ascendancy: Berserker (Aspect of Carnage 40% more Damage)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Berserker" mainSocketGroup="1" buildName="Oracle: PoE1 Berserker"/>
  <Tree activeSpec="1">
    <Spec title="Berserker" treeVersion="3_30" classId="1" ascendClassId="2" nodes="29294,59920,63673"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Berserk Axe
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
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
    id: 'poe1_asc_inquisitor_inevitable_judgement',
    title: 'PoE 1 — Ascendancy: Inquisitor (Inevitable Judgement Crits Ignore Enemy Ele Resist)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="Inquisitor" mainSocketGroup="1" buildName="Oracle: PoE1 Inquisitor"/>
  <Tree activeSpec="1">
    <Spec title="Inquisitor" treeVersion="3_30" classId="5" ascendClassId="1" nodes="61871,48214,37486,53884,662"/>
  </Tree>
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
Inq Wand
Prophecy Wand
Implicits: 1
36% increased Spell Damage
100% increased Critical Strike Chance for Spells
+35% to Global Critical Strike Multiplier
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_hierophant_sanctuary_of_thought',
    title: 'PoE 1 — Ascendancy: Hierophant (Sanctuary of Thought 10% Max Mana as Extra ES)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="Hierophant" mainSocketGroup="1" buildName="Oracle: PoE1 Hierophant Sanctuary"/>
  <Tree activeSpec="1">
    <Spec title="Hiero" treeVersion="3_30" classId="5" ascendClassId="2" nodes="30940,29026,29994,922,11046"/>
  </Tree>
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
Mana Robe
Vaal Regalia
Quality: 20
Implicits: 0
+150 to maximum Mana
+100 to maximum Energy Shield
100% increased Energy Shield
    </Item>
    <Item id="2">
Rarity: RARE
Mana Ring
Paua Ring
Implicits: 1
+30 to maximum Mana
+80 to maximum Mana
+50 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_hierophant_conviction_of_power',
    title: 'PoE 1 — Ascendancy: Hierophant (Conviction of Power +4 Minimum Endurance & Power Charges)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="Hierophant" mainSocketGroup="1" buildName="Oracle: PoE1 Hierophant Conviction"/>
  <Tree activeSpec="1">
    <Spec title="Hiero" treeVersion="3_30" classId="5" ascendClassId="2" nodes="30940,25651,22637"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_necromancer_commander_of_darkness',
    title: 'PoE 1 — Ascendancy: Necromancer (Commander of Darkness +30% All Ele Res & Aura Scaling)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Necromancer" mainSocketGroup="1" buildName="Oracle: PoE1 Necromancer Commander"/>
  <Tree activeSpec="1">
    <Spec title="Necro" treeVersion="3_30" classId="3" ascendClassId="3" nodes="60791,36017,5415"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemClarity" skillId="Clarity" nameSpec="Clarity" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_occultist_vile_bastion_void_beacon',
    title: 'PoE 1 — Ascendancy: Occultist (Vile Bastion + Void Beacon -20% Enemy Cold & Chaos Resist)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Occultist" mainSocketGroup="1" buildName="Oracle: PoE1 Occultist"/>
  <Tree activeSpec="1">
    <Spec title="Occultist" treeVersion="3_30" classId="3" ascendClassId="1" nodes="18378,37492,48124,27096,32417"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNova" nameSpec="Ice Nova" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Occultist Robe
Vaal Regalia
Quality: 20
Implicits: 0
+120 to maximum Energy Shield
100% increased Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_assassin_opportunistic',
    title: 'PoE 1 — Ascendancy: Assassin (Opportunistic 25% more Damage vs Single Rare/Unique)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" buildName="Oracle: PoE1 Assassin Opportunistic"/>
  <Tree activeSpec="1">
    <Spec title="Assassin" treeVersion="3_30" classId="6" ascendClassId="1" nodes="58229,19083,9014,46676,6064"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_deadeye_gathering_winds_tailwind',
    title: 'PoE 1 — Ascendancy: Deadeye (Gathering Winds Tailwind Action Speed & Evasion)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" buildName="Oracle: PoE1 Deadeye Gathering Winds"/>
  <Tree activeSpec="1">
    <Spec title="Deadeye" treeVersion="3_30" classId="2" ascendClassId="2" nodes="56856,24848,59837"/>
  </Tree>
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
Wind Garb
Assassin's Garb
Quality: 20
Implicits: 1
3% increased Movement Speed
+350 to Evasion Rating
90% increased Evasion Rating
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionTailwind" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_pathfinder_natures_boon_flasks',
    title: 'PoE 1 — Ascendancy: Pathfinder (Nature\'s Boon +30% Magic Utility Flask Effect)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="Pathfinder" mainSocketGroup="1" buildName="Oracle: PoE1 Pathfinder Natures Boon"/>
  <Tree activeSpec="1">
    <Spec title="Pathfinder" treeVersion="3_30" classId="2" ascendClassId="3" nodes="64111,65296,32640"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: MAGIC
Granite Flask
Quality: 20
Implicits: 0
    </Item>
    <Item id="2">
Rarity: MAGIC
Jade Flask
Quality: 20
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Flask 1" itemId="1" active="true"/>
      <Slot name="Flask 2" itemId="2" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_asc_gladiator_gratuitous_violence_bleed',
    title: 'PoE 1 — Ascendancy: Gladiator (Gratuitous Violence + Lacerate Bleeding)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="Gladiator" mainSocketGroup="1" buildName="Oracle: PoE1 Gladiator"/>
  <Tree activeSpec="1">
    <Spec title="Gladiator" treeVersion="3_30" classId="4" ascendClassId="2" nodes="32730,27864,48760"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lacerate">
        <Gem gemId="Metadata/Items/Gems/SkillGemLacerate" skillId="Lacerate" nameSpec="Lacerate" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Bleed Axe
Siege Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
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
    id: 'poe1_asc_saboteur_born_in_the_shadows',
    title: 'PoE 1 — Ascendancy: Saboteur (Born in the Shadows Nearby Blinded Enemies)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="Saboteur" mainSocketGroup="1" buildName="Oracle: PoE1 Saboteur"/>
  <Tree activeSpec="1">
    <Spec title="Saboteur" treeVersion="3_30" classId="6" ascendClassId="3" nodes="18635,5087,64842"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },

  // ============================================================================
  // FAMILY J: PoE 1 3.30 Core Keystones, Auras, Uniques & Combat Mechanics (14)
  // ============================================================================
  {
    id: 'poe1_keystone_pain_attunement_low_life',
    title: 'PoE 1 — Keystone: Pain Attunement (30% more Spell Damage on Low Life)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Pain Attunement"/>
  <Tree activeSpec="1">
    <Spec title="PA" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,31703,37671,27659,8948,32210,21678,57226"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionLowLife" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_eldritch_battery_es',
    title: 'PoE 1 — Keystone: Eldritch Battery (ES Protects Mana)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Eldritch Battery"/>
  <Tree activeSpec="1">
    <Spec title="EB" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,56075,33310,5296,49651,38176,8948,32210,21678,57226"/>
  </Tree>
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
EB Robe
Vaal Regalia
Quality: 20
Implicits: 0
+120 to maximum Energy Shield
100% increased Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_avatar_of_fire_conversion',
    title: 'PoE 1 — Keystone: Avatar of Fire (50% Lightning -> Fire, Deal No Non-Fire)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Avatar of Fire"/>
  <Tree activeSpec="1">
    <Spec title="AoF" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525,44941,10221,50422,50862,2913,44908,35556,39916,20228"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_iron_reflexes_grace',
    title: 'PoE 1 — Keystone: Iron Reflexes + Grace (All Evasion Converted to Armour)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Iron Reflexes"/>
  <Tree activeSpec="1">
    <Spec title="IR" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986,10661,8544,58545,14813,17383,17201,19711,6580,49806,63649,39725"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Grace">
        <Gem gemId="Metadata/Items/Gems/SkillGemGrace" skillId="Grace" nameSpec="Grace" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
IR Garb
Assassin's Garb
Quality: 20
Implicits: 1
3% increased Movement Speed
+350 to Evasion Rating
90% increased Evasion Rating
    </Item>
    <Item id="2">
Rarity: RARE
IR Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
100% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_blood_magic_life_more',
    title: 'PoE 1 — Keystone: Blood Magic (Mana = 0, 10% more Maximum Life)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Blood Magic"/>
  <Tree activeSpec="1">
    <Spec title="BM" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,57279,3644,14930,34400,14056,22703,43374,31080,49412,36543,6981,50904"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
BM Plate
Glorious Plate
Quality: 20
Implicits: 0
+140 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
BM Axe
Vaal Axe
Quality: 20
Implicits: 0
100% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_elemental_overload_crit',
    title: 'PoE 1 — Keystone: Elemental Overload (40% more Ele Hit Damage on Recent Crit, No Crit Multi)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Elemental Overload"/>
  <Tree activeSpec="1">
    <Spec title="EO" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,22088,55332,14021,7938,4397,36542,37569,57264"/>
  </Tree>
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
EO Wand
Prophecy Wand
Implicits: 1
36% increased Spell Damage
+40% to Global Critical Strike Multiplier
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionCritInPast8Sec" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_necromantic_aegis_shield',
    title: 'PoE 1 — Keystone: Necromantic Aegis (Shield Defences & Resists Removed from Player)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Necromantic Aegis"/>
  <Tree activeSpec="1">
    <Spec title="NA" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,45175,10490,47251,7388,60398,31875,4397,36542,37569,57264"/>
  </Tree>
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
Minion Shield
Titanium Spirit Shield
Quality: 20
Implicits: 0
+120 to maximum Energy Shield
100% increased Energy Shield
+40% to Fire Resistance
+40% to Cold Resistance
+40% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 2" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_aura_stack_three_purities',
    title: 'PoE 1 — Triple Purity Auras (Purity of Fire + Ice + Lightning Max Resists)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Triple Purities"/>
  <Tree activeSpec="1">
    <Spec title="Purities" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Purities">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireResistAura" skillId="PurityOfFire" nameSpec="Purity of Fire" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemColdResistAura" skillId="PurityOfIce" nameSpec="Purity of Ice" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningResistAura" skillId="PurityOfLightning" nameSpec="Purity of Lightning" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Res Ring One
Two-Stone Ring
Implicits: 1
+16% to Fire and Cold Resistances
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Res Ring Two
Two-Stone Ring
Implicits: 1
+16% to Cold and Lightning Resistances
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Ring 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_aura_zealotry_wrath_arc',
    title: 'PoE 1 — Offensive Spell Auras: Zealotry + Wrath + Arc Lv.20',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Zealotry Wrath Arc"/>
  <Tree activeSpec="1">
    <Spec title="Auras" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Spell Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpellDamageAura" skillId="Zealotry" nameSpec="Zealotry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_melee_cyclone_impale_brutality',
    title: 'PoE 1 — Melee Impale: Cyclone Lv.20 + Impale Support + Brutality Support',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Cyclone Impale"/>
  <Tree activeSpec="1">
    <Spec title="Cyclone" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemImpale" skillId="SupportImpale" nameSpec="Impale" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Phys Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
Adds 20 to 40 Physical Damage
18% increased Attack Speed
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
    id: 'poe1_spell_storm_brand_power_charges',
    title: 'PoE 1 — Brand Spell: Storm Brand Lv.20 + 3 Power Charges',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Storm Brand"/>
  <Tree activeSpec="1">
    <Spec title="Brand" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Storm Brand">
        <Gem gemId="Metadata/Items/Gems/SkillGemStormBrand" skillId="StormBrand" nameSpec="Storm Brand" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Brand Wand
Prophecy Wand
Implicits: 1
36% increased Spell Damage
70% increased Lightning Damage
20% increased Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="usePowerCharges" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_poison_viper_strike_deadly_ailments',
    title: 'PoE 1 — Poison Melee: Viper Strike Lv.20 + Deadly Ailments Support',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Viper Strike"/>
  <Tree activeSpec="1">
    <Spec title="Poison" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Viper Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemViperStrike" skillId="ViperStrike" nameSpec="Viper Strike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemDeadlyAilments" skillId="SupportDeadlyAilments" nameSpec="Deadly Ailments" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Poison Claw
Imperial Claw
Quality: 20
Implicits: 1
+46 Life gained for each Enemy hit by Attacks
130% increased Physical Damage
Adds 30 to 60 Chaos Damage
16% increased Attack Speed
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
    id: 'poe1_unique_ralakesh_impatience_charges',
    title: 'PoE 1 — Unique: Ralakesh\'s Impatience (Count as Having Max Frenzy/Endurance/Power Charges)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Ralakesh Impatience"/>
  <Tree activeSpec="1">
    <Spec title="Ralakesh" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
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
Ralakesh's Impatience
Riveted Boots
Quality: 20
Implicits: 0
+20% to Cold Resistance
+20% to Chaos Resistance
30% increased Movement Speed
Corrupted Blood cannot be inflicted on you
Count as having maximum number of Endurance Charges
Count as having maximum number of Frenzy Charges
Count as having maximum number of Power Charges
    </Item>
    <ItemSet id="1">
      <Slot name="Boots" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_aura_determination_grace_vitality_clarity',
    title: 'PoE 1 — Defensive Aura Stack: Determination + Grace + Discipline + Vitality',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Defensive Auras"/>
  <Tree activeSpec="1">
    <Spec title="DefAuras" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Def Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemGrace" skillId="Grace" nameSpec="Grace" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemVitality" skillId="Vitality" nameSpec="Vitality" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  // =========================================================================
  // WAVE 2B: PoE 1 Totem / Trap / Mine / Minion / Keystones & PoE 2 Archmage / Bow / Staff
  // =========================================================================
  {
    id: 'poe1_totem_spell_totem_arc',
    title: 'PoE 1 — Spell Totem: Arc Lv.20 + Spell Totem Support + Ancestral Bond',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Spell Totem Arc"/>
  <Tree activeSpec="1">
    <Spec title="Totem" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525,63965,14151,27564,17735,58402,6764,14057,9386,5743,64210,41970"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc Totem">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemSpellTotem" skillId="SupportSpellTotem" nameSpec="Spell Totem" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_trap_ice_trap_support',
    title: 'PoE 1 — Trap: Ice Trap Lv.20 + Trap and Mine Damage Support',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Ice Trap"/>
  <Tree activeSpec="1">
    <Spec title="Trap" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Trap">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceTrap" skillId="IceTrap" nameSpec="Ice Trap" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemTrapAndMineDamage" skillId="SupportTrapAndMineDamage" nameSpec="Trap and Mine Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_mine_pyroclast_high_impact',
    title: 'PoE 1 — Mine: Pyroclast Mine Lv.20 + Trap and Mine Damage Support',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Pyroclast Mine"/>
  <Tree activeSpec="1">
    <Spec title="Mine" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Pyroclast Mine">
        <Gem gemId="Metadata/Items/Gems/SkillGemPyroclastMine" skillId="PyroclastMine" nameSpec="Pyroclast Mine" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemTrapAndMineDamage" skillId="SupportTrapAndMineDamage" nameSpec="Trap and Mine Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_minion_summon_raging_spirit',
    title: 'PoE 1 — Minion: Summon Raging Spirit Lv.20 + Minion Damage Support',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 SRS"/>
  <Tree activeSpec="1">
    <Spec title="SRS" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="SRS">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonRagingSpirit" skillId="SummonRagingSpirit" nameSpec="Summon Raging Spirit" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMinionDamage" skillId="SupportMinionDamage" nameSpec="Minion Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_eb_mom_witch',
    title: 'PoE 1 — Keystones: Eldritch Battery + Mind Over Matter + ES Chest',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 EB MoM"/>
  <Tree activeSpec="1">
    <Spec title="EB_MoM" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,38176,49651,5296,33310,56075,57264,37569,36542,4397,31875,60398,34098"/>
  </Tree>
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
Mind Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+100 to maximum Energy Shield
80% increased Energy Shield
+90 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_glancing_blows_shield',
    title: 'PoE 1 — Keystone: Glancing Blows Doubled Block Chance + Kite Shield',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Glancing Blows"/>
  <Tree activeSpec="1">
    <Spec title="Glancing" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525,20228,39916,35556,44908,31931,15631,39713"/>
  </Tree>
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
Aegis Kite
Archon Kite Shield
Quality: 20
Implicits: 1
+12% to all Elemental Resistances
+80 to maximum Life
+6% Chance to Block
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 2" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_keystone_pain_attunement_low_life_lv90',
    title: 'PoE 1 — Keystone: Pain Attunement Low Life (30% More Spell Damage)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Pain Attunement"/>
  <Tree activeSpec="1">
    <Spec title="PA" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,27659,37671,31703"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionLowLife" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_spell_ice_nova_elemental_focus',
    title: 'PoE 1 — Cold Spell: Ice Nova Lv.20 + Elemental Focus + Controlled Destruction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Ice Nova"/>
  <Tree activeSpec="1">
    <Spec title="IceNova" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNova" nameSpec="Ice Nova" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemElementalFocus" skillId="SupportElementalFocus" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_spell_spark_archmage_mana',
    title: 'PoE 2 — Spirit Buff: Spark Lv.20 + Archmage Lv.20 High-Mana Scaling',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Archmage Spark"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Archmage">
        <Gem gemId="Metadata/Items/Gems/SkillGemArchmage" skillId="ArchmagePlayer" nameSpec="Archmage" variantId="Archmage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Mana Ring
Sapphire Ring
Implicits: 1
+25% to Cold Resistance
+180 to maximum Mana
+30 to Intelligence
    </Item>
    <Item id="2">
Rarity: RARE
Mana Amulet
Amber Amulet
Implicits: 1
+15 to Strength
+200 to maximum Mana
+50 to Spirit
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_bow_poisonburst_arrow_deadly_poison',
    title: 'PoE 2 — Bow Poison: Poisonburst Arrow Lv.20 + Deadly Poison I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Poisonburst Arrow"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="1" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Poisonburst Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemPoisonBurstArrow" skillId="PoisonBurstArrowPlayer" nameSpec="Poisonburst Arrow" variantId="PoisonBurstArrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemDeadlyPoison" skillId="SupportDeadlyPoisonPlayer" nameSpec="Deadly Poison I" variantId="DeadlyPoisonSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Venom Bow
Dualstring Bow
Quality: 20
Implicits: 1
Bow Attacks fire an additional Arrow
120% increased Physical Damage
Adds 25 to 50 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_quarterstaff_tempest_flurry_monk',
    title: 'PoE 2 — Quarterstaff: Tempest Flurry Lv.20 + Rapid Attacks I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Tempest Flurry"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="8" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Tempest Flurry">
        <Gem gemId="Metadata/Items/Gems/SkillGemTempestFlurry" skillId="TempestFlurryPlayer" nameSpec="Tempest Flurry" variantId="TempestFlurry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Quarterstaff
Gothic Quarterstaff
Quality: 20
Implicits: 0
110% increased Physical Damage
Adds 15 to 45 Lightning Damage
14% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_bow_lightning_arrow_ranger_base',
    title: 'PoE 2 — Bow Attack: Lightning Arrow Lv.20 + Rapid Attacks I',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Lightning Arrow"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="1" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMartialTempo" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" variantId="RapidAttacksSupport" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Arc Bow
Dualstring Bow
Quality: 20
Implicits: 1
Bow Attacks fire an additional Arrow
115% increased Physical Damage
Adds 18 to 65 Lightning Damage
12% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
];
