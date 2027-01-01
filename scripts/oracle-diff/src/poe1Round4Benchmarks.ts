import type { OracleBenchmarkCase } from './benchmarks.js';

// Level 90 matrix carriers verified against PoB 1 55021d35.
function benchmark(key: string, title: string, weapon: string, gems: string,
  unique?: { slot: string; text: string; active?: boolean }): OracleBenchmarkCase {
  const equipment = [
    ...(weapon ? [{ slot: 'Weapon 1', text: `Rarity: NORMAL
${weapon}
Implicits: 0`, active: false }] : []),
    { slot: 'Amulet', text: `Rarity: RARE
Matrix Attributes
Paua Amulet
Implicits: 0
+400 to all Attributes`, active: false },
    ...(unique ? [unique] : []),
  ];
  const items = equipment.map(({ text }, i) => `<Item id="${i + 1}">\n${text}\n</Item>`).join('\n');
  const slots = equipment.map(({ slot, active }, i) =>
    `<Slot name="${slot}" itemId="${i + 1}"${active ? ' active="true"' : ''}/>`).join('');
  return {
    id: 'poe1_r4_' + key, game: 'poe1', title,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3"  ascendClassId="0" nodes="54447"></Spec></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      ${gems}
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    ${items}
    <ItemSet id="1">${slots}</ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"></ConfigSet></Config>
</PathOfBuilding>`,
  };
}

function jewelControl(ring: boolean, helmet: boolean): OracleBenchmarkCase {
  const slots = (ring ? '<Slot name="Ring 1" itemId="2"/>' : '') + (helmet ? '<Slot name="Helmet" itemId="3"/>' : '');
  const key = ring ? (helmet ? 'both' : 'ring') : helmet ? 'helmet' : 'neither';
  return {
    id: 'poe1_r4_jewels_' + key, game: 'poe1', title: 'Vivinsect and Glimpse of Chaos with two tree jewels (' + key + ')',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Templar" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525,26196,10575,15064,494,6712,11730,13164,19732,37999,29199,31931,44908,35556,39916,20228,58402,17735,27564,14151,63965,63306,15631,36949,10031,40766,41251,55993,29061,60472,23027,26270,46897,35958,40508,64210,7444,36678,39841,63447,44184,4367,19501,5296,33310,49605,22618,21033,21984,65888,65890,65893,65895,65894,65898,64583,13170"><Sockets><Socket nodeId="26196" itemId="1"/><Socket nodeId="21984" itemId="4"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Militant Faith
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Carved to glorify 4096 new faithful converted by High Templar Dominus
+2% to all Elemental Resistances per 10 Devotion
4% increased Elemental Damage per 10 Devotion
Passives in radius are Conquered by the Templars
Historic
</Item><Item id="2">
Rarity: UNIQUE
Vivinsect
Unset Ring
Implicits: 1
Has 1 Socket
+5 to Level of Socketed Aura Gems
Socketed Gems have 20% reduced Reservation Efficiency
{tags:attribute}+20 to all Attributes
+1 to Minimum Endurance Charges
3% chance to gain an Endurance Charge on Kill
{tags:resource}Regenerate 15 Life per second for each Uncorrupted Item Equipped
{tags:resource}-2 to Total Mana Cost of Skills for each Corrupted Item Equipped
</Item>
<Item id="3">
Rarity: UNIQUE
Glimpse of Chaos
Vaal Mask
Implicits: 0
Can be modified while Corrupted
Can have up to 5 Implicit Modifiers while Item has this Modifier
35% increased maximum Life and reduced Fire Resistance
35% increased maximum Mana and reduced Cold Resistance
35% increased Global maximum Energy Shield and reduced Lightning Resistance
6% increased Quantity of Items found
Chaos Resistance is Zero
</Item>
<Item id="4">
Rarity: RARE
Storm Cluster
Large Cluster Jewel
Implicits: 3
Adds 8 Passive Skills
2 Added Passive Skills are Jewel Sockets
Added Small Passive Skills grant: 12% increased Lightning Damage
1 Added Passive Skill is Storm Drinker
1 Added Passive Skill is Prismatic Heart
    </Item>
<ItemSet id="1">${slots}</ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+100 to Dexterity"/></ConfigSet></Config></PathOfBuilding>`,
  };
}

const arrow = '<Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" variantId="LightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>';

export const POE1_ROUND4_BENCHMARKS: OracleBenchmarkCase[] = [
  benchmark('bear_trap', 'Bear Trap of Skewers', 'Kinetic Wand',
    `<Gem gemId="Metadata/Items/Gems/SkillGemBearTrap" variantId="BearTrapAltX" skillId="BearTrapAltX" nameSpec="Bear Trap of Skewers" level="20" quality="0" enabled="true"/>`),
  benchmark('bladefall', 'Bladefall of Impaling', 'Kinetic Wand',
    `<Gem gemId="Metadata/Items/Gems/SkillGemBladefall" variantId="BladefallAltY" skillId="BladefallAltY" nameSpec="Bladefall of Impaling" level="20" quality="0" enabled="true"/>`),
  benchmark('flames_of_judgement', 'Flames of Judgement', 'Kinetic Wand',
    `<Gem skillId="AtziriUniqueStaffFlameblast" nameSpec="Flames of Judgement" level="20" quality="0" enabled="true"/>`),
  benchmark('icicle_burst', 'Icicle Burst', 'Gladius',
    `<Gem skillId="IcicleBurst" nameSpec="Icicle Burst" level="20" quality="0" enabled="true"/>`),
  benchmark('icicle_mine', 'Icicle Mine', 'Kinetic Wand',
    `<Gem gemId="Metadata/Items/Gems/SkillGemFreezeMine" variantId="IcicleMine" skillId="IcicleMine" nameSpec="Icicle Mine" level="20" quality="0" enabled="true"/>`),
  benchmark('icicle_fanning', 'Icicle Mine of Fanning', 'Kinetic Wand',
    `<Gem gemId="Metadata/Items/Gems/SkillGemFreezeMine" variantId="IcicleMineAltX" skillId="IcicleMineAltX" nameSpec="Icicle Mine of Fanning" level="20" quality="0" enabled="true"/>`),
  benchmark('icicle_sabotage', 'Icicle Mine of Sabotage', 'Kinetic Wand',
    `<Gem gemId="Metadata/Items/Gems/SkillGemFreezeMine" variantId="IcicleMineAltY" skillId="IcicleMineAltY" nameSpec="Icicle Mine of Sabotage" level="20" quality="0" enabled="true"/>`),
  benchmark('leap_slam', 'Leap Slam of Groundbreaking', 'Gladius',
    `<Gem gemId="Metadata/Items/Gems/SkillGemLeapSlam" variantId="LeapSlamAltX" skillId="LeapSlamAltX" nameSpec="Leap Slam of Groundbreaking" level="20" quality="0" enabled="true"/>`),
  benchmark('molten_burst', 'Molten Burst', 'Gladius',
    `<Gem skillId="TriggeredMoltenStrike" nameSpec="Molten Burst" level="20" quality="0" enabled="true"/>`),
  benchmark('stalking_pustule', 'Stalking Pustule', 'Kinetic Wand',
    `<Gem skillId="StalkingPustule" nameSpec="Stalking Pustule" level="20" quality="0" enabled="true"/>`),
  benchmark('storm_of_judgement', 'Storm of Judgement', 'Kinetic Wand',
    `<Gem skillId="AtziriUniqueStaffStormCall" nameSpec="Storm of Judgement" level="20" quality="0" enabled="true"/>`),
  benchmark('volatile_anomaly', 'Summon Volatile Anomaly', 'Kinetic Wand',
    `<Gem skillId="VolatileAnomaly" nameSpec="Summon Volatile Anomaly" level="20" quality="0" enabled="true"/>`),
  benchmark('twister', 'Twister', 'Kinetic Wand',
    `<Gem skillId="Twister" nameSpec="Twister" level="20" quality="0" enabled="true"/>`),
  benchmark('voidstorm', 'Voidstorm', 'Ranger Bow',
    `<Gem skillId="TriggeredSupportVoidstorm" nameSpec="Voidstorm" level="20" quality="0" enabled="true"/>`),
  benchmark('concentrated_effect', 'Lightning Arrow with Concentrated Effect', 'Ranger Bow',
    `<Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" variantId="LightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SupportGemConcentratedEffect" variantId="SupportConcentratedEffect" skillId="SupportConcentratedEffect" nameSpec="Concentrated Effect" level="20" quality="0" enabled="true"/>`),
  benchmark('awakened_area', 'Lightning Arrow with Awakened Increased Area of Effect', 'Ranger Bow',
    `<Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" variantId="LightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SupportGemIncreasedAreaOfEffectPlus" variantId="SupportAwakenedIncreasedAreaofEffect" skillId="SupportAwakenedIncreasedAreaofEffect" nameSpec="Awakened Increased Area of Effect" level="5" quality="0" enabled="true"/>`),
  benchmark('iron_grip', 'Lightning Arrow with Iron Grip', 'Ranger Bow',
    `<Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" variantId="LightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SupportGemIronGrip" variantId="SupportIronGrip" skillId="SupportIronGrip" nameSpec="Iron Grip" level="20" quality="0" enabled="true"/>`),
  benchmark('iron_will', 'Fireball with Iron Will', 'Kinetic Wand',
    `<Gem gemId="Metadata/Items/Gems/SkillGemFireball" variantId="Fireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SupportGemIronWill" variantId="SupportIronWill" skillId="SupportIronWill" nameSpec="Iron Will" level="20" quality="0" enabled="true"/>`),
  benchmark('vinktar', 'Vessel of Vinktar', 'Ranger Bow', arrow, {
    slot: 'Flask 1', active: true, text: `Rarity: UNIQUE
Vessel of Vinktar
Topaz Flask
Implicits: 0
137% increased Charges per use
Shocks Enemies within 3 metres during Effect, causing 10% increased Damage taken
You are Shocked during Effect, causing 50% increased Damage taken
Adds 12 to 60 Lightning Damage to Attacks during Effect
20% of Lightning Damage Leeched as Life during Effect`,
  }),
  jewelControl(false, false), jewelControl(true, false), jewelControl(false, true), jewelControl(true, true),
  {
    id: 'poe1_r4_vivinsect_viscera_excluded',
    game: 'poe1',
    title: 'Vivinsect excludes Wickerman Viscera from Uncorrupted Item counts while applying Viscera Life',
    xml: jewelControl(true, true).xml
      .replace('<ItemSet ', `<Item id="5">\nRarity: NORMAL\nScorched Arm\nImplicits: 0\n+20 to maximum Life\n</Item>\n<ItemSet `)
      .replace('</ItemSet>', '<Slot name="Arm" itemId="5"/></ItemSet>'),
  },
  {
    id: 'poe1_r4_ci_glimpse_foulborn_saffells',
    game: 'poe1',
    title: 'Chaos Inoculation with Glimpse of Chaos and Foulborn Saffell Frame scales ES by sheet 0% ChaosResist',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Shadow" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683,38129,11334,15549,20546,3656,33783,4502,32710,49605,60440,11455"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: RARE
Matrix Attributes
Paua Amulet
Implicits: 0
+400 to all Attributes
</Item><Item id="2">
Rarity: NORMAL
Vaal Regalia
Implicits: 0
</Item><Item id="3">
Rarity: UNIQUE
Saffell's Frame
Branded Kite Shield
Implicits: 0
+4% to all maximum Resistances
Maximum Energy Shield is increased by Chaos Resistance
</Item><Item id="4">
Rarity: UNIQUE
Glimpse of Chaos
Vaal Mask
Implicits: 0
Can be modified while Corrupted
Can have up to 5 Implicit Modifiers while Item has this Modifier
35% increased maximum Life and reduced Fire Resistance
35% increased maximum Mana and reduced Cold Resistance
35% increased Global maximum Energy Shield and reduced Lightning Resistance
6% increased Quantity of Items found
Chaos Resistance is Zero
</Item>
<ItemSet id="1"><Slot name="Amulet" itemId="1"/><Slot name="Body Armour" itemId="2"/><Slot name="Weapon 2" itemId="3"/><Slot name="Helmet" itemId="4"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
];
